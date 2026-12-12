import type { ResolvedKeys, UnbannedConfig } from '../config.js';
import type { Protocol } from '../providers/base.js';
import { findLocal, findProvider, type Registry } from '../providers/registry.js';
import type { Slot } from '../savings/ledger.js';
import { clientRetryAfter, type Failure } from './failure.js';
import type { HealthTracker } from './health.js';
import { type BucketSpec, bucketsFor, routeKey } from './limits.js';
import { type Resolution, smartUpgrade } from './tiers.js';

export interface Route {
  provider: string;
  model: string;
  protocol: Protocol;
  local: boolean;
  key: string;
  buckets: BucketSpec[];
}

export type ClientProtocol = 'anthropic' | 'openai';

export interface Plan {
  tier: string | undefined;
  slot: Slot;
  routes: Route[];
}

export type AttemptResult<T> =
  | { ok: true; value: T }
  /** committed: bytes already reached the client, so no failover is possible. */
  | { ok: false; failure: Failure; committed?: boolean };

export interface AttemptContext {
  safeMode: boolean;
}

export type RouterEvent =
  | { type: 'attempt'; tier: string | undefined; route: Route; safeMode: boolean }
  | { type: 'skip'; route: Route; reason: string }
  | { type: 'failure'; route: Route; failure: Failure; cooldownUntil: number }
  | { type: 'failover'; from: Route }
  | { type: 'success'; tier: string | undefined; route: Route; latencyMs: number }
  | { type: 'exhausted'; tier: string | undefined; retryAfterSec: number };

export type RunOutcome<T> =
  | { ok: true; value: T; route: Route }
  | { ok: false; committed: true; failure: Failure; route: Route }
  | { ok: false; committed: false; retryAfterSec: number; lastFailure?: Failure; tried: number };

export interface RouterDeps {
  registry: Registry;
  config: UnbannedConfig;
  keys: ResolvedKeys;
  health: HealthTracker;
  /** Local runtime reachability (cached by the caller). */
  localReachable: (id: string) => boolean;
  onEvent?: (e: RouterEvent) => void;
  clock?: () => number;
}

/** Ordered failover over the routes of a tier. */
export class Router {
  constructor(private readonly deps: RouterDeps) {}

  plan(resolution: Resolution, client: ClientProtocol, signals: { toolCount: number; inputTokens: number }): Plan {
    const { registry } = this.deps;
    if (resolution.kind === 'pin') {
      const route = this.makeRoute(resolution.provider, resolution.model, client);
      return { tier: undefined, slot: 'sonnet', routes: route ? [route] : [] };
    }
    const tier = smartUpgrade(resolution.tier, registry, signals);
    const def = registry.tiers[tier];
    const slot: Slot = def?.claudeSlot ?? 'sonnet';
    const cloud: Route[] = [];
    for (const [pid, model] of def?.routes ?? []) {
      const r = this.makeRoute(pid, model, client);
      if (r) cloud.push(r);
    }
    const local = this.localRoutes(client);
    const routes = this.deps.config.preferLocal ? [...local, ...cloud] : [...cloud, ...local];
    return { tier, slot, routes };
  }

  /** null when the provider has no key, no usable protocol, or no local model. */
  makeRoute(providerId: string, model: string, client: ClientProtocol): Route | null {
    const { registry, config, keys } = this.deps;
    const cloud = findProvider(registry, providerId);
    if (cloud) {
      if (!keys.keys.has(providerId)) return null;
      const native =
        client === 'anthropic' &&
        cloud.protocols.anthropic !== undefined &&
        (config.nativeAnthropic as Record<string, boolean>)[providerId] === true;
      const protocol: Protocol = native ? 'anthropic' : 'openai';
      if (protocol === 'openai' && !cloud.protocols.openai) return null;
      return {
        provider: providerId,
        model,
        protocol,
        local: false,
        key: routeKey(providerId, model),
        buckets: bucketsFor(cloud, model, { openrouterCredits10: config.openrouterCredits10 }),
      };
    }
    const local = findLocal(registry, providerId);
    if (local && client === 'anthropic') {
      return { provider: providerId, model, protocol: 'anthropic', local: true, key: routeKey(providerId, model), buckets: [] };
    }
    return null;
  }

  private localRoutes(client: ClientProtocol): Route[] {
    const out: Route[] = [];
    for (const l of this.deps.registry.local) {
      const model = (this.deps.config.local as Record<string, { model?: string } | undefined>)[l.id]?.model;
      if (!model || !this.deps.localReachable(l.id)) continue;
      const r = this.makeRoute(l.id, model, client);
      if (r) out.push(r);
    }
    return out;
  }

  async run<T>(
    plan: Plan,
    estTokens: number,
    attempt: (route: Route, ctx: AttemptContext) => Promise<AttemptResult<T>>,
  ): Promise<RunOutcome<T>> {
    const { health } = this.deps;
    const clock = this.deps.clock ?? Date.now;
    const emit = (e: RouterEvent) => this.deps.onEvent?.(e);
    let lastFailure: Failure | undefined;
    let tried = 0;
    let lastFailureRoute: Route | undefined;

    for (const route of plan.routes) {
      const check = health.check(route.key, route.buckets, estTokens);
      if (!check.ok) {
        emit({ type: 'skip', route, reason: check.reason });
        continue;
      }
      if (lastFailureRoute) emit({ type: 'failover', from: lastFailureRoute });
      let safeMode = false;
      for (;;) {
        tried++;
        emit({ type: 'attempt', tier: plan.tier, route, safeMode });
        health.recordAttempt(route.buckets, estTokens);
        const started = clock();
        let result: AttemptResult<T>;
        try {
          result = await attempt(route, { safeMode });
        } catch (err) {
          result = { ok: false, failure: { kind: 'network', message: (err as Error).message ?? String(err) } };
        }
        if (result.ok) {
          health.onSuccess(route.key);
          emit({ type: 'success', tier: plan.tier, route, latencyMs: clock() - started });
          return { ok: true, value: result.value, route };
        }
        lastFailure = result.failure;
        lastFailureRoute = route;
        const cooldownUntil = health.onFailure(route.key, route.provider, result.failure);
        emit({ type: 'failure', route, failure: result.failure, cooldownUntil });
        if (result.committed) return { ok: false, committed: true, failure: result.failure, route };
        // 400 schema error: retry once on the same route in safe mode.
        if (result.failure.kind === 'schema' && !safeMode) {
          safeMode = true;
          continue;
        }
        break;
      }
    }

    const soonest = health.soonestRetry(plan.routes.map((r) => r.key));
    const retryAfterSec = clientRetryAfter(soonest === undefined ? undefined : (soonest - clock()) / 1000);
    emit({ type: 'exhausted', tier: plan.tier, retryAfterSec });
    return { ok: false, committed: false, retryAfterSec, ...(lastFailure ? { lastFailure } : {}), tried };
  }
}
