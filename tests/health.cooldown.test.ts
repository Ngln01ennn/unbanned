import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { findProvider, loadRegistry } from '../src/providers/registry.js';
import { classifyHttpFailure, clientRetryAfter, parseRetryAfter } from '../src/routing/failure.js';
import { HealthTracker, parseResetDuration } from '../src/routing/health.js';
import { bucketsFor, nextDailyReset, nextMidnightIn } from '../src/routing/limits.js';

const reg = loadRegistry();
const K = 'p:m';
const NOON = Date.UTC(2026, 11, 12, 12, 0, 0);

function tracker(start = NOON) {
  let now = start;
  const h = new HealthTracker(() => now);
  return {
    h,
    advance: (ms: number) => {
      now += ms;
    },
    now: () => now,
  };
}

describe('retry-after', () => {
  it('parses integer seconds and HTTP dates', () => {
    assert.equal(parseRetryAfter('12'), 12);
    assert.equal(parseRetryAfter('1.2'), 2);
    const now = Date.UTC(2026, 0, 1, 0, 0, 0);
    assert.equal(parseRetryAfter(new Date(now + 45_000).toUTCString(), now), 45);
    assert.equal(parseRetryAfter('soon'), undefined);
    assert.equal(parseRetryAfter(null), undefined);
  });

  it('client value is an integer capped at 60', () => {
    assert.equal(clientRetryAfter(500), 60);
    assert.equal(clientRetryAfter(0.2), 1);
    assert.equal(clientRetryAfter(12.1), 13);
    assert.equal(clientRetryAfter(undefined), 1);
  });
});

describe('cooldowns', () => {
  it('429 without retry-after: exponential 15s -> 30s -> 60s ... capped at 15 min', () => {
    const { h, now } = tracker();
    const got: number[] = [];
    for (let i = 0; i < 8; i++) got.push((h.onFailure(K, 'groq', { kind: 'rate-limit', message: '' }) - now()) / 1000);
    assert.deepEqual(got, [15, 30, 60, 120, 240, 480, 900, 900]);
  });

  it('429 with retry-after uses it; success resets the backoff', () => {
    const { h, now } = tracker();
    assert.equal(h.onFailure(K, 'groq', { kind: 'rate-limit', retryAfterSec: 7, message: '' }) - now(), 7000);
    h.onSuccess(K);
    assert.equal(h.onFailure(K, 'groq', { kind: 'rate-limit', message: '' }) - now(), 15_000);
  });

  it('Z.ai error 1302 is classified as a rate limit', () => {
    const f = classifyHttpFailure('zai', 400, new Headers(), '{"error":{"code":"1302","message":"rate"}}', { rateLimitCodes: ['1302'] });
    assert.equal(f.kind, 'rate-limit');
  });

  it('classifies HTTP statuses', () => {
    const q = { rateLimitCodes: [] };
    assert.equal(classifyHttpFailure('groq', 429, new Headers({ 'retry-after': '3' }), '', q).retryAfterSec, 3);
    const daily = 'Quota exceeded for metric: generate_content_free_tier_requests, limit: PerDay';
    assert.equal(classifyHttpFailure('gemini', 429, new Headers(), daily, q).kind, 'quota');
    assert.equal(classifyHttpFailure('openrouter', 402, new Headers(), '', q).kind, 'negative-balance');
    assert.equal(classifyHttpFailure('groq', 402, new Headers(), '', q).kind, 'quota');
    assert.equal(classifyHttpFailure('groq', 503, new Headers(), '', q).kind, 'server');
    assert.equal(classifyHttpFailure('groq', 400, new Headers(), '', q).kind, 'schema');
    assert.equal(classifyHttpFailure('groq', 401, new Headers(), '', q).kind, 'auth');
  });
});

describe('circuit breaker', () => {
  it('5xx: 10s, 20s cooldowns, opens after 3 consecutive failures, half-open probe after 60s', () => {
    const { h, advance, now } = tracker();
    assert.equal(h.onFailure(K, 'groq', { kind: 'server', message: '' }) - now(), 10_000);
    assert.equal(h.onFailure(K, 'groq', { kind: 'timeout', message: '' }) - now(), 20_000);
    h.onFailure(K, 'groq', { kind: 'network', message: '' });
    assert.equal(h.status(K).state, 'circuit-open');
    assert.equal(h.check(K, [], 1).ok, false);
    advance(60_000);
    assert.equal(h.check(K, [], 1).ok, true); // half-open probe allowed
    h.onFailure(K, 'groq', { kind: 'server', message: '' }); // probe failed: open again
    assert.equal(h.status(K).state, 'circuit-open');
    advance(60_000);
    assert.equal(h.check(K, [], 1).ok, true);
    h.onSuccess(K);
    assert.equal(h.status(K).state, 'ok');
  });
});

describe('daily resets (402 / quota)', () => {
  it('Gemini resets at midnight America/Los_Angeles', () => {
    // 12:00 UTC = 04:00 PST; next PST midnight = 2026-12-13 08:00 UTC
    assert.equal(nextDailyReset('gemini', NOON), Date.UTC(2026, 11, 13, 8, 0, 0));
  });

  it('Cloudflare resets at 00:00 UTC', () => {
    assert.equal(nextDailyReset('cloudflare', Date.UTC(2026, 11, 12, 22, 30)), Date.UTC(2026, 11, 13, 0, 0));
  });

  it('other providers: one hour', () => {
    const now = Date.UTC(2026, 11, 12, 22, 30);
    assert.equal(nextDailyReset('groq', now), now + 3_600_000);
  });

  it('handles summer time', () => {
    // 12:00 UTC = 05:00 PDT; next PDT midnight = 07:00 UTC
    assert.equal(nextMidnightIn('America/Los_Angeles', Date.UTC(2026, 6, 1, 12)), Date.UTC(2026, 6, 2, 7));
  });

  it('quota failures cool down until the reset; OpenRouter 402 disables the route', () => {
    const { h } = tracker();
    assert.equal(h.onFailure('gemini:x', 'gemini', { kind: 'quota', message: '' }), Date.UTC(2026, 11, 13, 8));
    h.onFailure('openrouter:x', 'openrouter', { kind: 'negative-balance', message: '' });
    assert.equal(h.status('openrouter:x').state, 'disabled');
    assert.equal(h.check('openrouter:x', [], 1).ok, false);
  });
});

describe('token buckets from published limits', () => {
  const opts = { openrouterCredits10: false };

  it('builds buckets only from the registry', () => {
    assert.deepEqual(bucketsFor(findProvider(reg, 'groq'), 'openai/gpt-oss-20b', opts), [
      { key: 'groq:openai/gpt-oss-20b', rpm: 30, rpd: 1000, tpm: 8000, tpd: 200000 },
    ]);
    assert.deepEqual(bucketsFor(findProvider(reg, 'openrouter'), 'x:free', opts), [{ key: 'openrouter', rpm: 20, rpd: 50 }]);
    assert.equal(bucketsFor(findProvider(reg, 'openrouter'), 'x:free', { openrouterCredits10: true })[0]?.rpd, 1000);
    assert.deepEqual(bucketsFor(findProvider(reg, 'gemini'), 'gemini-3.8-flash', opts), []);
    assert.deepEqual(bucketsFor(findProvider(reg, 'zai'), 'GLM-4.7-Flash', opts), []);
    assert.deepEqual(bucketsFor(findProvider(reg, 'cerebras'), 'gpt-oss-120b', opts), [
      { key: 'cerebras:gpt-oss-120b', rpm: 5, tpm: 30000, tpd: 1000000 },
    ]);
    assert.deepEqual(bucketsFor(findProvider(reg, 'sambanova'), 'gpt-oss-120b', opts), [
      { key: 'sambanova:gpt-oss-120b', rpm: 20, rpd: 20, tpd: 200000 },
    ]);
    assert.deepEqual(bucketsFor(findProvider(reg, 'cohere'), 'm', opts), [
      { key: 'cohere:m', rpm: 20 },
      { key: 'cohere', perMonth: 1000 },
    ]);
  });

  it('the RPM bucket blocks the 21st request within a minute', () => {
    const { h, advance } = tracker();
    const specs = [{ key: 'openrouter', rpm: 20, rpd: 50 }];
    for (let i = 0; i < 20; i++) {
      assert.equal(h.check(K, specs, 10).ok, true);
      h.recordAttempt(specs, 10);
    }
    assert.equal(h.check(K, specs, 10).ok, false);
    advance(60_001);
    assert.equal(h.check(K, specs, 10).ok, true);
  });

  it('ingests x-ratelimit-remaining headers', () => {
    const { h } = tracker();
    const specs = [{ key: 'groq:m', rpm: 30 }];
    h.ingestHeaders(specs, new Headers({ 'x-ratelimit-remaining-requests': '0', 'x-ratelimit-reset-requests': '2m30s' }), K);
    assert.equal(h.check(K, specs, 1).ok, false);
    assert.equal(parseResetDuration('2m59.56s'), 179_560);
    assert.equal(parseResetDuration('120ms'), 120);
    assert.equal(parseResetDuration('7'), 7000);
  });

  it('survives a JSON round trip (state persistence)', () => {
    const { h } = tracker();
    h.onFailure(K, 'groq', { kind: 'rate-limit', retryAfterSec: 30, message: '' });
    const copy = new HealthTracker(() => NOON);
    copy.load(JSON.parse(JSON.stringify(h.toJSON())));
    assert.equal(copy.status(K).state, 'cooldown');
  });
});
