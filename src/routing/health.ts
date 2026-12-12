import type { Failure } from './failure.js';
import { type BucketSpec, nextDailyReset } from './limits.js';

export const COOLDOWN_429_BASE_MS = 15_000;
export const COOLDOWN_429_MAX_MS = 15 * 60_000;
export const SERVER_COOLDOWN_STEP_MS = 10_000;
export const SERVER_COOLDOWN_MAX_MS = 30_000;
export const CIRCUIT_THRESHOLD = 3;
export const CIRCUIT_PROBE_AFTER_MS = 60_000;
export const HARD_FAILURE_COOLDOWN_MS = 60 * 60_000;

export interface RouteHealth {
  cooldownUntil: number;
  consecutive429: number;
  consecutiveFailures: number;
  circuit: 'closed' | 'open' | 'half-open';
  circuitOpenedAt: number;
  disabled?: string;
  lastError?: string;
}

interface BucketState {
  minute: Array<[number, number]>; // [timestamp, tokens]
  day: string;
  dayRequests: number;
  dayTokens: number;
  month: string;
  monthRequests: number;
  /** From live x-ratelimit headers: blocked until this time. */
  headerBlockedUntil: number;
}

export type RouteStatus =
  | { state: 'ok'; rpmUsed?: number; rpmLimit?: number }
  | { state: 'cooldown'; seconds: number; reason?: string }
  | { state: 'circuit-open'; seconds: number }
  | { state: 'disabled'; reason: string };

export type CheckResult = { ok: true } | { ok: false; reason: string; retryAt: number };

export interface HealthJson {
  routes: Record<string, RouteHealth>;
  buckets: Record<string, BucketState>;
}

/**
 * Per-route health: cooldowns, circuit breaker and token buckets built from
 * published limits plus live rate-limit headers. Clock is injectable for tests.
 */
export class HealthTracker {
  private routes = new Map<string, RouteHealth>();
  private buckets = new Map<string, BucketState>();
  onChange: (() => void) | undefined;

  constructor(private readonly clock: () => number = Date.now) {}

  private route(key: string): RouteHealth {
    let r = this.routes.get(key);
    if (!r) {
      r = { cooldownUntil: 0, consecutive429: 0, consecutiveFailures: 0, circuit: 'closed', circuitOpenedAt: 0 };
      this.routes.set(key, r);
    }
    return r;
  }

  private bucket(key: string): BucketState {
    const now = this.clock();
    let b = this.buckets.get(key);
    const day = utcDay(now);
    const month = day.slice(0, 7);
    if (!b) {
      b = { minute: [], day, dayRequests: 0, dayTokens: 0, month, monthRequests: 0, headerBlockedUntil: 0 };
      this.buckets.set(key, b);
    }
    if (b.day !== day) {
      b.day = day;
      b.dayRequests = 0;
      b.dayTokens = 0;
    }
    if (b.month !== month) {
      b.month = month;
      b.monthRequests = 0;
    }
    b.minute = b.minute.filter(([t]) => now - t < 60_000);
    return b;
  }

  /** May this route be attempted now with roughly `estTokens` input? */
  check(routeKey: string, specs: BucketSpec[], estTokens: number): CheckResult {
    const now = this.clock();
    const r = this.route(routeKey);
    if (r.disabled) return { ok: false, reason: `disabled: ${r.disabled}`, retryAt: Number.POSITIVE_INFINITY };
    if (r.circuit === 'open') {
      const probeAt = r.circuitOpenedAt + CIRCUIT_PROBE_AFTER_MS;
      if (now < probeAt) return { ok: false, reason: 'circuit open', retryAt: probeAt };
      r.circuit = 'half-open';
    }
    if (now < r.cooldownUntil) return { ok: false, reason: 'cooldown', retryAt: r.cooldownUntil };

    for (const spec of specs) {
      const b = this.bucket(spec.key);
      if (now < b.headerBlockedUntil) return { ok: false, reason: 'rate limit (headers)', retryAt: b.headerBlockedUntil };
      if (spec.tpm !== undefined && estTokens > spec.tpm) {
        return { ok: false, reason: `input ~${estTokens} tokens exceeds ${spec.tpm} TPM`, retryAt: Number.POSITIVE_INFINITY };
      }
      const oldest = b.minute[0]?.[0] ?? now;
      if (spec.rpm !== undefined && b.minute.length >= spec.rpm) return { ok: false, reason: 'RPM budget', retryAt: oldest + 60_000 };
      const minuteTokens = b.minute.reduce((s, [, t]) => s + t, 0);
      if (spec.tpm !== undefined && minuteTokens + estTokens > spec.tpm) {
        return { ok: false, reason: 'TPM budget', retryAt: oldest + 60_000 };
      }
      const tomorrow = Date.parse(`${b.day}T00:00:00Z`) + 86_400_000;
      if (spec.rpd !== undefined && b.dayRequests >= spec.rpd) return { ok: false, reason: 'RPD budget', retryAt: tomorrow };
      if (spec.tpd !== undefined && b.dayTokens + estTokens > spec.tpd) return { ok: false, reason: 'TPD budget', retryAt: tomorrow };
      if (spec.perMonth !== undefined && b.monthRequests >= spec.perMonth) {
        return { ok: false, reason: 'monthly budget', retryAt: Number.POSITIVE_INFINITY };
      }
    }
    return { ok: true };
  }

  /** Count a request against the buckets (call when an attempt is made). */
  recordAttempt(specs: BucketSpec[], tokens: number): void {
    const now = this.clock();
    const seen = new Set<string>();
    for (const spec of specs) {
      if (seen.has(spec.key)) continue;
      seen.add(spec.key);
      const b = this.bucket(spec.key);
      b.minute.push([now, tokens]);
      b.dayRequests++;
      b.dayTokens += tokens;
      b.monthRequests++;
    }
    this.changed();
  }

  /** Add output tokens once known. */
  recordTokens(specs: BucketSpec[], tokens: number): void {
    const seen = new Set<string>();
    for (const spec of specs) {
      if (seen.has(spec.key)) continue;
      seen.add(spec.key);
      this.bucket(spec.key).dayTokens += tokens;
    }
  }

  onSuccess(routeKey: string): void {
    const r = this.route(routeKey);
    r.consecutive429 = 0;
    r.consecutiveFailures = 0;
    r.circuit = 'closed';
    r.cooldownUntil = 0;
    delete r.lastError;
    this.changed();
  }

  /** Apply a failure; returns the cooldown end (epoch ms). */
  onFailure(routeKey: string, providerId: string, failure: Failure): number {
    const now = this.clock();
    const r = this.route(routeKey);
    r.lastError = failure.message.slice(0, 200);
    switch (failure.kind) {
      case 'rate-limit': {
        r.consecutive429++;
        const backoff = Math.min(COOLDOWN_429_BASE_MS * 2 ** (r.consecutive429 - 1), COOLDOWN_429_MAX_MS);
        const ms = failure.retryAfterSec !== undefined ? failure.retryAfterSec * 1000 : backoff;
        r.cooldownUntil = now + Math.min(ms, COOLDOWN_429_MAX_MS);
        break;
      }
      case 'quota':
        r.cooldownUntil = nextDailyReset(providerId, now);
        break;
      case 'negative-balance':
        r.disabled = 'negative balance (HTTP 402): top up or clear the balance on openrouter.ai';
        break;
      case 'server':
      case 'timeout':
      case 'network': {
        r.consecutiveFailures++;
        if (r.circuit === 'half-open' || r.consecutiveFailures >= CIRCUIT_THRESHOLD) {
          r.circuit = 'open';
          r.circuitOpenedAt = now;
          r.cooldownUntil = now + CIRCUIT_PROBE_AFTER_MS;
        } else {
          r.cooldownUntil = now + Math.min(SERVER_COOLDOWN_STEP_MS * r.consecutiveFailures, SERVER_COOLDOWN_MAX_MS);
        }
        break;
      }
      case 'auth':
      case 'not-found':
        r.cooldownUntil = now + HARD_FAILURE_COOLDOWN_MS;
        break;
      case 'schema':
      case 'client':
        // Request-specific: no cooldown.
        break;
    }
    this.changed();
    return r.cooldownUntil;
  }

  /** Live `x-ratelimit-remaining-*` headers: block the bucket when exhausted. */
  ingestHeaders(specs: BucketSpec[], headers: Headers, fallbackKey: string): void {
    const now = this.clock();
    const keys = specs.length > 0 ? specs.map((s) => s.key) : [fallbackKey];
    for (const kind of ['requests', 'tokens']) {
      const remaining = headers.get(`x-ratelimit-remaining-${kind}`);
      if (remaining === null || Number(remaining) > 0) continue;
      const resetMs = parseResetDuration(headers.get(`x-ratelimit-reset-${kind}`)) ?? 60_000;
      for (const key of keys) {
        const b = this.bucket(key);
        b.headerBlockedUntil = Math.max(b.headerBlockedUntil, now + resetMs);
      }
    }
  }

  status(routeKey: string, specs: BucketSpec[] = []): RouteStatus {
    const now = this.clock();
    const r = this.routes.get(routeKey);
    if (r?.disabled) return { state: 'disabled', reason: r.disabled };
    if (r?.circuit === 'open' && now < r.circuitOpenedAt + CIRCUIT_PROBE_AFTER_MS) {
      return { state: 'circuit-open', seconds: Math.ceil((r.circuitOpenedAt + CIRCUIT_PROBE_AFTER_MS - now) / 1000) };
    }
    if (r && now < r.cooldownUntil) {
      return { state: 'cooldown', seconds: Math.ceil((r.cooldownUntil - now) / 1000), ...(r.lastError ? { reason: r.lastError } : {}) };
    }
    const rpmSpec = specs.find((s) => s.rpm !== undefined);
    if (rpmSpec?.rpm !== undefined) return { state: 'ok', rpmUsed: this.bucket(rpmSpec.key).minute.length, rpmLimit: rpmSpec.rpm };
    return { state: 'ok' };
  }

  /** Earliest time any of these routes becomes usable again. */
  soonestRetry(routeKeys: string[]): number | undefined {
    let soonest: number | undefined;
    for (const key of routeKeys) {
      const r = this.routes.get(key);
      if (!r || r.disabled) continue;
      const t = r.circuit === 'open' ? r.circuitOpenedAt + CIRCUIT_PROBE_AFTER_MS : r.cooldownUntil;
      if (t > this.clock() && (soonest === undefined || t < soonest)) soonest = t;
    }
    return soonest;
  }

  toJSON(): HealthJson {
    return { routes: Object.fromEntries(this.routes), buckets: Object.fromEntries(this.buckets) };
  }

  load(json: HealthJson | undefined): void {
    if (!json) return;
    this.routes = new Map(Object.entries(json.routes ?? {}));
    this.buckets = new Map(Object.entries(json.buckets ?? {}));
    // OpenRouter balance may have been fixed since; re-enable on restart.
    for (const r of this.routes.values()) delete r.disabled;
  }

  private changed(): void {
    this.onChange?.();
  }
}

export function utcDay(now: number): string {
  return new Date(now).toISOString().slice(0, 10);
}

/** Parse Groq-style reset durations: "2m59.56s", "7.66s", "120ms", or plain seconds. */
export function parseResetDuration(v: string | null): number | undefined {
  if (!v) return undefined;
  if (/^\d+(\.\d+)?$/.test(v)) return Math.ceil(Number(v) * 1000);
  let ms = 0;
  let matched = false;
  for (const m of v.matchAll(/(\d+(?:\.\d+)?)(ms|h|m|s)/g)) {
    matched = true;
    const n = Number(m[1]);
    const unit = m[2];
    ms += unit === 'h' ? n * 3_600_000 : unit === 'm' ? n * 60_000 : unit === 's' ? n * 1000 : n;
  }
  return matched ? Math.ceil(ms) : undefined;
}
