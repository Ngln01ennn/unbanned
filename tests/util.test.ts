import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { resolveBaseUrl } from '../src/providers/base.js';
import { readDataJson } from '../src/providers/registry.js';
import { estimateSavedUsd, Ledger, type Prices } from '../src/savings/ledger.js';
import { estimateAnthropicRequest, estimateText } from '../src/tokens/estimate.js';
import { type DashboardSnapshot, renderDashboard } from '../src/tui/dashboard.js';
import { joinUrl } from '../src/util/http.js';
import { SseParser } from '../src/util/sse.js';

describe('sse parser', () => {
  it('handles split chunks, CRLF, comments and multi-line data', () => {
    const p = new SseParser();
    const out = [
      ...p.push('event: a\r\ndata: {"x"'),
      ...p.push(':1}\r\n\r\n: keep-alive\n\ndata: line1\ndata: line2\n\n'),
      ...p.push('data: tail'),
      ...p.end(),
    ];
    assert.deepEqual(out, [{ event: 'a', data: '{"x":1}' }, { data: 'line1\nline2' }, { data: 'tail' }]);
  });
});

describe('token estimate', () => {
  it('chars / 3.5 plus per-message overhead', () => {
    assert.equal(estimateText('1234567'), 2);
    const n = estimateAnthropicRequest({ system: 'abcdefg', messages: [{ role: 'user', content: 'abcdefg' }] });
    assert.equal(n, 4 + 4);
  });
});

describe('ledger', () => {
  it('records per provider/day and estimates savings from prices.json', () => {
    const prices = readDataJson('prices.json') as Prices;
    const l = new Ledger(() => Date.UTC(2026, 11, 12, 10));
    l.recordSuccess('groq', 'sonnet', 1_000_000, 100_000);
    l.recordFailover();
    l.recordFailure('gemini');
    const day = l.today();
    assert.equal(day.date, '2026-12-12');
    assert.equal(day.requests, 1);
    assert.equal(day.failovers, 1);
    assert.equal(day.providers.gemini?.failures, 1);
    const expected = prices.slots.sonnet.input + 0.1 * prices.slots.sonnet.output;
    assert.ok(Math.abs(estimateSavedUsd(day, prices) - expected) < 1e-9);
    const copy = new Ledger(() => Date.UTC(2026, 11, 12, 23));
    copy.load(JSON.parse(JSON.stringify(l.toJSON())));
    assert.equal(copy.today().requests, 1);
  });
});

describe('urls', () => {
  it('fills the Cloudflare account placeholder or reports it missing', () => {
    const t = 'https://api.cloudflare.com/client/v4/accounts/{ACCOUNT_ID}/ai/v1';
    assert.equal(resolveBaseUrl(t, { ACCOUNT_ID: 'abc' }), 'https://api.cloudflare.com/client/v4/accounts/abc/ai/v1');
    assert.equal(resolveBaseUrl(t, {}), undefined);
    assert.equal(joinUrl('https://x/v1beta/openai/', '/chat/completions'), 'https://x/v1beta/openai/chat/completions');
  });
});

describe('dashboard', () => {
  it('renders header, routes, events and the savings footer without colour', () => {
    const snap: DashboardSnapshot = {
      address: 'http://127.0.0.1:8787',
      uptimeSec: 75,
      tokenOk: true,
      routes: [
        {
          tier: 'free-fast',
          provider: 'groq',
          model: 'openai/gpt-oss-20b',
          hasKey: true,
          status: { state: 'ok', rpmUsed: 3, rpmLimit: 30 },
        },
        { tier: 'free-fast', provider: 'gemini', model: 'gemini-3.5-flash-lite', hasKey: true, status: { state: 'cooldown', seconds: 12 } },
        { tier: 'free-fast', provider: 'openrouter', model: 'x', hasKey: false, status: { state: 'ok' } },
      ],
      events: [{ time: Date.UTC(2026, 11, 12, 10, 0, 0), kind: 'failover', text: 'failover from gemini/gemini-3.5-flash-lite' }],
      requests: 4,
      failovers: 1,
      inputTokens: 12_345,
      outputTokens: 678,
      savedUsd: 0.42,
      maxRef: 200,
      width: 100,
    };
    const out = renderDashboard(snap, false).join('\n');
    assert.match(out, /unbanned {2}http:\/\/127\.0\.0\.1:8787 {2}up 1m15s {2}token ok/);
    assert.match(out, /ok 3\/30 rpm/);
    assert.match(out, /cooldown 12s/);
    assert.match(out, /no key/);
    assert.match(out, /10:00:00 failover from gemini/);
    assert.match(out, /est\. saved \$0\.42/);
    assert.match(out, /Claude Max ref \$200\/mo/);
    assert.ok(!out.includes('\x1b['));
  });
});
