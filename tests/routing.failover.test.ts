import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { DEFAULT_CONFIG, resolveKeys } from '../src/config.js';
import { loadRegistry } from '../src/providers/registry.js';
import { HealthTracker } from '../src/routing/health.js';
import { type AttemptResult, type Route, Router, type RouterEvent } from '../src/routing/router.js';
import { resolveModel, smartUpgrade } from '../src/routing/tiers.js';

const reg = loadRegistry();
const sig = { toolCount: 0, inputTokens: 100 };
const balanced = { kind: 'tier' as const, tier: 'free-balanced', requested: 'x' };

function makeRouter(keys: Record<string, string>, clock = () => 1_000_000) {
  const events: RouterEvent[] = [];
  const health = new HealthTracker(clock);
  const router = new Router({
    registry: reg,
    config: { ...DEFAULT_CONFIG, nativeAnthropic: { openrouter: false, zai: false } },
    keys: resolveKeys(reg, keys, {}),
    health,
    localReachable: () => false,
    onEvent: (e) => events.push(e),
    clock,
  });
  return { router, health, events };
}

describe('tier mapping', () => {
  it('maps claude model names to tiers by slot', () => {
    assert.deepEqual(resolveModel('claude-opus-4-1', reg), { kind: 'tier', tier: 'free-strong', requested: 'claude-opus-4-1' });
    assert.equal((resolveModel('claude-sonnet-4-5-20250929', reg) as { tier: string }).tier, 'free-balanced');
    assert.equal((resolveModel('claude-3-5-haiku-latest', reg) as { tier: string }).tier, 'free-fast');
  });

  it('passes tier aliases through and sends unknown names to balanced', () => {
    assert.equal((resolveModel('free-fast', reg) as { tier: string }).tier, 'free-fast');
    assert.equal((resolveModel('gpt-4o', reg) as { tier: string }).tier, 'free-balanced');
    assert.equal((resolveModel(undefined, reg) as { tier: string }).tier, 'free-balanced');
  });

  it('pins provider/model only for known providers', () => {
    assert.deepEqual(resolveModel('groq/openai/gpt-oss-120b', reg), {
      kind: 'pin',
      provider: 'groq',
      model: 'openai/gpt-oss-120b',
      requested: 'groq/openai/gpt-oss-120b',
    });
    assert.equal(resolveModel('openai/gpt-oss-120b', reg).kind, 'tier');
  });

  it('upgrades fast -> balanced for many tools or large input', () => {
    assert.equal(smartUpgrade('free-fast', reg, { toolCount: 9, inputTokens: 10 }), 'free-balanced');
    assert.equal(smartUpgrade('free-fast', reg, { toolCount: 0, inputTokens: 12_001 }), 'free-balanced');
    assert.equal(smartUpgrade('free-fast', reg, { toolCount: 8, inputTokens: 12_000 }), 'free-fast');
    assert.equal(smartUpgrade('free-strong', reg, { toolCount: 50, inputTokens: 1 }), 'free-strong');
  });
});

describe('router', () => {
  it('skips routes without keys silently, in registry order', () => {
    const { router } = makeRouter({ groq: 'k1', openrouter: 'k2' });
    const plan = router.plan(balanced, 'anthropic', sig);
    assert.deepEqual(
      plan.routes.map((r) => r.provider),
      ['groq', 'openrouter'],
    );
    assert.equal(plan.slot, 'sonnet');
  });

  it('429 on the first route -> failover -> second route succeeds in the same request', async () => {
    const { router, health, events } = makeRouter({ gemini: 'a', groq: 'b' });
    const plan = router.plan(balanced, 'anthropic', sig);
    const calls: string[] = [];
    const out = await router.run(plan, 100, async (route: Route): Promise<AttemptResult<string>> => {
      calls.push(route.provider);
      if (route.provider === 'gemini')
        return { ok: false, failure: { kind: 'rate-limit', status: 429, retryAfterSec: 20, message: '429' } };
      return { ok: true, value: 'hello' };
    });
    assert.deepEqual(calls, ['gemini', 'groq']);
    assert.ok(out.ok && out.value === 'hello' && out.route.provider === 'groq');
    assert.equal(events.filter((e) => e.type === 'failover').length, 1);
    assert.equal(health.status('gemini:gemini-3.8-flash').state, 'cooldown');
    // The next request skips the cooling route without calling it.
    calls.length = 0;
    await router.run(plan, 100, async (route) => {
      calls.push(route.provider);
      return { ok: true, value: 'x' };
    });
    assert.deepEqual(calls, ['groq']);
  });

  it('400 schema error -> one safe-mode retry on the same route, then fail over', async () => {
    const { router } = makeRouter({ gemini: 'a', groq: 'b' });
    const plan = router.plan(balanced, 'anthropic', sig);
    const calls: string[] = [];
    const out = await router.run(plan, 100, async (route, ctx) => {
      calls.push(`${route.provider}:${ctx.safeMode}`);
      if (route.provider === 'gemini') return { ok: false, failure: { kind: 'schema', status: 400, message: 'bad schema' } };
      return { ok: true, value: 1 };
    });
    assert.deepEqual(calls, ['gemini:false', 'gemini:true', 'groq:false']);
    assert.ok(out.ok);
  });

  it('committed failures do not fail over', async () => {
    const { router } = makeRouter({ gemini: 'a', groq: 'b' });
    const plan = router.plan(balanced, 'anthropic', sig);
    const calls: string[] = [];
    const out = await router.run(plan, 100, async (route) => {
      calls.push(route.provider);
      return { ok: false, failure: { kind: 'server', message: 'mid-stream' }, committed: true };
    });
    assert.deepEqual(calls, ['gemini']);
    assert.ok(!out.ok && out.committed);
  });

  it('all routes exhausted -> retry-after = soonest cooldown, capped at 60', async () => {
    let now = 1_000_000;
    const { router, events } = makeRouter({ gemini: 'a', groq: 'b' }, () => now);
    const plan = router.plan(balanced, 'anthropic', sig);
    const out = await router.run(plan, 100, async (route) => ({
      ok: false,
      failure: { kind: 'rate-limit', retryAfterSec: route.provider === 'gemini' ? 30 : 600, message: '429' },
    }));
    assert.ok(!out.ok && !out.committed);
    if (!out.ok && !out.committed) assert.equal(out.retryAfterSec, 30);
    assert.equal(events.at(-1)?.type, 'exhausted');
    now += 31_000;
    const out2 = await router.run(plan, 100, async () => ({ ok: false, failure: { kind: 'rate-limit', retryAfterSec: 900, message: '' } }));
    assert.ok(!out2.ok && !out2.committed);
    if (!out2.ok && !out2.committed) assert.equal(out2.retryAfterSec, 60);
  });

  it('pinned routes use only that provider; a missing key gives no routes', () => {
    const { router } = makeRouter({ groq: 'k' });
    const pin = router.plan({ kind: 'pin', provider: 'groq', model: 'openai/gpt-oss-20b', requested: '' }, 'openai', sig);
    assert.deepEqual(
      pin.routes.map((r) => `${r.provider}/${r.model}`),
      ['groq/openai/gpt-oss-20b'],
    );
    const none = router.plan({ kind: 'pin', provider: 'gemini', model: 'gemini-3.8-flash', requested: '' }, 'openai', sig);
    assert.equal(none.routes.length, 0);
  });

  it('uses the Anthropic-native protocol for OpenRouter only when enabled and the client speaks Anthropic', () => {
    const health = new HealthTracker();
    const mk = (native: boolean) =>
      new Router({
        registry: reg,
        config: { ...DEFAULT_CONFIG, nativeAnthropic: { openrouter: native, zai: false } },
        keys: resolveKeys(reg, { openrouter: 'k' }, {}),
        health,
        localReachable: () => false,
      });
    const model = 'google/gemma-4-31b-it:free';
    assert.equal(mk(true).makeRoute('openrouter', model, 'anthropic')?.protocol, 'anthropic');
    assert.equal(mk(true).makeRoute('openrouter', model, 'openai')?.protocol, 'openai');
    assert.equal(mk(false).makeRoute('openrouter', model, 'anthropic')?.protocol, 'openai');
  });

  it('pre-flight skips a route whose published TPM is smaller than the input', async () => {
    const { router, events } = makeRouter({ groq: 'b' });
    const plan = router.plan({ kind: 'tier', tier: 'free-fast', requested: 'x' }, 'anthropic', { toolCount: 0, inputTokens: 9000 });
    // Groq gpt-oss-20b publishes 8,000 TPM.
    const out = await router.run(plan, 9000, async () => ({ ok: true, value: 1 }));
    assert.ok(!out.ok);
    assert.ok(events.some((e) => e.type === 'skip' && /TPM/.test(e.reason)));
  });

  it('env keys override keys.json', () => {
    const keys = resolveKeys(reg, { groq: 'from-file' }, { GROQ_API_KEY: 'from-env' });
    assert.equal(keys.keys.get('groq'), 'from-env');
    assert.equal(keys.source.get('groq'), 'env');
  });
});
