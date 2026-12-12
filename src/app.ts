import { loadConfig, loadKeyFile, type ResolvedKeys, resolveKeys, type UnbannedConfig } from './config.js';
import { AnthropicNativeProvider, OpenAICompatProvider, resolveBaseUrl } from './providers/base.js';
import { findLocal, findProvider, loadRegistry, type Registry, readDataJson } from './providers/registry.js';
import { HealthTracker } from './routing/health.js';
import { type Route, Router, type RouterEvent } from './routing/router.js';
import type { StateStore } from './routing/state.js';
import { Ledger, type Prices, type Slot } from './savings/ledger.js';
import { log } from './util/log.js';
import { registerSecret } from './util/redact.js';

export interface AppEvent {
  time: number;
  kind: 'request' | 'failover' | 'failure' | 'exhausted' | 'info';
  text: string;
}

export interface App {
  registry: Registry;
  config: UnbannedConfig;
  keys: ResolvedKeys;
  prices: Prices;
  health: HealthTracker;
  ledger: Ledger;
  router: Router;
  startedAt: number;
  openai(providerId: string): OpenAICompatProvider | undefined;
  anthropic(providerId: string): AnthropicNativeProvider | undefined;
  recordSuccess(route: Route, slot: Slot, inputTokens: number, outputTokens: number): void;
  events: AppEvent[];
  onEvent: Set<(e: AppEvent) => void>;
  /** Refresh local-runtime reachability (call periodically). */
  refreshLocal(): Promise<void>;
  persist(): void;
  close(): void;
}

export interface CreateAppOptions {
  registry?: Registry;
  config?: UnbannedConfig;
  keys?: ResolvedKeys;
  prices?: Prices;
  /** Persist health + ledger to this state store (omit for in-memory). */
  state?: StateStore;
  clock?: () => number;
}

const MAX_EVENTS = 50;

export function createApp(opts: CreateAppOptions = {}): App {
  const clock = opts.clock ?? Date.now;
  const registry = opts.registry ?? loadRegistry();
  const config = opts.config ?? loadConfig();
  const keys = opts.keys ?? resolveKeys(registry, loadKeyFile());
  const prices = opts.prices ?? (readDataJson('prices.json') as Prices);
  for (const key of keys.keys.values()) registerSecret(key);
  registerSecret(config.token);

  const health = new HealthTracker(clock);
  const ledger = new Ledger(clock);
  const state = opts.state;
  if (state) {
    const saved = state.load();
    health.load(saved.health);
    ledger.load(saved.ledger);
  }

  const localOk = new Map<string, boolean>();
  const events: AppEvent[] = [];
  const listeners = new Set<(e: AppEvent) => void>();
  const push = (kind: AppEvent['kind'], text: string) => {
    const e: AppEvent = { time: clock(), kind, text };
    events.push(e);
    if (events.length > MAX_EVENTS) events.shift();
    for (const l of listeners) l(e);
  };

  const onRouterEvent = (e: RouterEvent) => {
    const name = (r: Route) => `${r.provider}/${r.model}`;
    switch (e.type) {
      case 'success':
        push('request', `${e.tier ?? 'pinned'} -> ${name(e.route)} ${e.latencyMs}ms`);
        break;
      case 'failure':
        ledger.recordFailure(e.route.provider);
        push('failure', `${name(e.route)} ${e.failure.kind}${e.failure.status ? ` ${e.failure.status}` : ''}`);
        log.debug(e.failure.message);
        break;
      case 'failover':
        ledger.recordFailover();
        push('failover', `failover from ${name(e.from)}`);
        break;
      case 'exhausted':
        ledger.recordExhausted();
        push('exhausted', `${e.tier ?? 'pinned'}: all routes exhausted, retry-after ${e.retryAfterSec}s`);
        break;
      case 'skip':
        log.debug(`skip ${name(e.route)}: ${e.reason}`);
        break;
      case 'attempt':
        log.debug(`attempt ${name(e.route)}${e.safeMode ? ' (safe mode)' : ''}`);
        break;
    }
  };

  const router = new Router({
    registry,
    config,
    keys,
    health,
    localReachable: (id) => localOk.get(id) === true,
    onEvent: onRouterEvent,
    clock,
  });

  const snapshot = () => ({ version: 1 as const, health: health.toJSON(), ledger: ledger.toJSON() });
  if (state) {
    health.onChange = () => state.scheduleSave(snapshot);
    ledger.onChange = () => state.scheduleSave(snapshot);
  }

  const openaiCache = new Map<string, OpenAICompatProvider | undefined>();
  const anthropicCache = new Map<string, AnthropicNativeProvider | undefined>();

  const app: App = {
    registry,
    config,
    keys,
    prices,
    health,
    ledger,
    router,
    startedAt: clock(),
    events,
    onEvent: listeners,
    openai(providerId) {
      if (openaiCache.has(providerId)) return openaiCache.get(providerId);
      const p = findProvider(registry, providerId);
      const key = keys.keys.get(providerId);
      const template = p?.protocols.openai;
      const base = template ? resolveBaseUrl(template, keys.vars) : undefined;
      const provider = p && key && base ? new OpenAICompatProvider(providerId, base, key) : undefined;
      openaiCache.set(providerId, provider);
      return provider;
    },
    anthropic(providerId) {
      if (anthropicCache.has(providerId)) return anthropicCache.get(providerId);
      let provider: AnthropicNativeProvider | undefined;
      const local = findLocal(registry, providerId);
      if (local) provider = new AnthropicNativeProvider(providerId, local.protocols.anthropic, local.authToken);
      const p = findProvider(registry, providerId);
      const key = keys.keys.get(providerId);
      if (p?.protocols.anthropic && key) provider = new AnthropicNativeProvider(providerId, p.protocols.anthropic, key);
      anthropicCache.set(providerId, provider);
      return provider;
    },
    recordSuccess(route, slot, inputTokens, outputTokens) {
      ledger.recordSuccess(route.provider, slot, inputTokens, outputTokens);
      health.recordTokens(route.buckets, outputTokens);
    },
    async refreshLocal() {
      for (const l of registry.local) {
        const configured = (config.local as Record<string, { model?: string } | undefined>)[l.id]?.model;
        if (!configured) continue;
        const p = app.anthropic(l.id);
        localOk.set(l.id, p ? await p.reachable() : false);
      }
    },
    persist() {
      if (!state) return;
      state.scheduleSave(snapshot);
      state.flush();
    },
    close() {
      app.persist();
    },
  };
  return app;
}
