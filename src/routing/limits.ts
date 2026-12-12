import type { CloudProvider } from '../providers/registry.js';

/** A token bucket derived only from published limits in the registry. */
export interface BucketSpec {
  /** Bucket key: per route (`provider:model`) or per provider. */
  key: string;
  rpm?: number;
  rpd?: number;
  tpm?: number;
  tpd?: number;
  perMonth?: number;
}

export function routeKey(provider: string, model: string): string {
  return `${provider}:${model}`;
}

/**
 * Published limits -> buckets. Providers with `limits.published: false`
 * (Gemini, Z.ai, NVIDIA) get none and react to 429s only.
 */
export function bucketsFor(provider: CloudProvider | undefined, model: string, opts: { openrouterCredits10: boolean }): BucketSpec[] {
  if (!provider?.limits.published) return [];
  const l = provider.limits;
  const rk = routeKey(provider.id, model);
  const out: BucketSpec[] = [];

  if (l.perModel) out.push({ key: rk, ...defined(l.perModel) });

  if (l.trial) {
    const t = l.trial[model];
    if (t) {
      const spec: BucketSpec = { key: rk };
      if (typeof t.rpm === 'number') spec.rpm = t.rpm;
      if (typeof t.uncachedTpm === 'number') spec.tpm = t.uncachedTpm;
      if (typeof t.tpd === 'number') spec.tpd = t.tpd;
      out.push(spec);
    }
  }

  if (typeof l.rpmPerModel === 'number') out.push({ key: rk, rpm: l.rpmPerModel });
  if (typeof l.callsPerMonth === 'number') out.push({ key: provider.id, perMonth: l.callsPerMonth });

  if (typeof l.rpm === 'number' || l.rpd !== undefined) {
    const spec: BucketSpec = { key: provider.id };
    if (typeof l.rpm === 'number') spec.rpm = l.rpm;
    if (typeof l.rpd === 'number') spec.rpd = l.rpd;
    else if (l.rpd) spec.rpd = opts.openrouterCredits10 ? l.rpd.atLeast10UsdPurchased : l.rpd.under10UsdPurchasedAllTime;
    out.push(spec);
  }
  return out;
}

function defined(o: { rpm?: number; rpd?: number; tpm?: number; tpd?: number }): Omit<BucketSpec, 'key'> {
  const out: Omit<BucketSpec, 'key'> = {};
  if (typeof o.rpm === 'number') out.rpm = o.rpm;
  if (typeof o.rpd === 'number') out.rpd = o.rpd;
  if (typeof o.tpm === 'number') out.tpm = o.tpm;
  if (typeof o.tpd === 'number') out.tpd = o.tpd;
  return out;
}

/** Next daily reset for a provider, as epoch ms. */
export function nextDailyReset(providerId: string, now: number): number {
  if (providerId === 'gemini') return nextMidnightIn('America/Los_Angeles', now);
  if (providerId === 'cloudflare') return nextMidnightIn('UTC', now);
  return now + 60 * 60 * 1000;
}

/** Epoch ms of the next 00:00 wall-clock time in `timeZone`. */
export function nextMidnightIn(timeZone: string, now: number): number {
  const fmt = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hour12: false,
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
  const parts = Object.fromEntries(fmt.formatToParts(new Date(now)).map((p) => [p.type, p.value]));
  const h = Number(parts.hour) % 24;
  const m = Number(parts.minute);
  const s = Number(parts.second);
  const msIntoDay = ((h * 60 + m) * 60 + s) * 1000 + (now % 1000);
  return now + (24 * 3600 * 1000 - msIntoDay);
}
