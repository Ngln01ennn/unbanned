import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { after, before, describe, it } from 'node:test';
import { checkAuth, isLoopback } from '../src/server.js';
import { authHeaders, startTestRouter, TEST_TOKEN, type TestRouter } from './helpers/app.js';

describe('server auth and routes', () => {
  let r: TestRouter;
  before(async () => {
    r = await startTestRouter({ keys: { groq: 'gsk_test_key_123456' } });
  });
  after(async () => {
    await r.close();
  });

  it('binds 127.0.0.1 only', () => {
    assert.equal((r.server.address() as AddressInfo).address, '127.0.0.1');
    assert.ok(isLoopback('127.0.0.1') && isLoopback('localhost') && isLoopback('::1'));
    assert.ok(!isLoopback('0.0.0.0'));
  });

  it('HEAD /api/hello answers 200 without auth', async () => {
    const res = await fetch(`${r.url}/api/hello`, { method: 'HEAD' });
    assert.equal(res.status, 200);
  });

  it('missing token -> 401 in Anthropic error shape, no CORS headers', async () => {
    const res = await fetch(`${r.url}/v1/models`);
    assert.equal(res.status, 401);
    assert.equal(res.headers.get('access-control-allow-origin'), null);
    assert.equal(res.headers.get('x-should-retry'), 'false');
    const body = (await res.json()) as any;
    assert.equal(body.type, 'error');
    assert.equal(body.error.type, 'authentication_error');
  });

  it('wrong token -> 401', async () => {
    const res = await fetch(`${r.url}/v1/models`, { headers: { authorization: 'Bearer nope' } });
    assert.equal(res.status, 401);
    const res2 = await fetch(`${r.url}/v1/models`, { headers: { 'x-api-key': `${TEST_TOKEN}x` } });
    assert.equal(res2.status, 401);
  });

  it('Bearer token or x-api-key -> /v1/models lists tiers and keyed routes', async () => {
    const variants: Array<Record<string, string>> = [{ authorization: `Bearer ${TEST_TOKEN}` }, { 'x-api-key': TEST_TOKEN }];
    for (const headers of variants) {
      const res = await fetch(`${r.url}/v1/models?limit=1000`, { headers });
      assert.equal(res.status, 200);
      const body = (await res.json()) as any;
      assert.equal(body.object, 'list');
      assert.equal(body.has_more, false);
      const ids = body.data.map((m: any) => m.id);
      assert.ok(ids.includes('free-strong') && ids.includes('free-balanced') && ids.includes('free-fast'));
      assert.ok(ids.includes('groq/openai/gpt-oss-120b'));
      assert.ok(!ids.some((id: string) => id.startsWith('gemini/')), 'routes without keys are hidden');
    }
  });

  it('count_tokens matches the path with a query string and returns an estimate', async () => {
    const res = await fetch(`${r.url}/v1/messages/count_tokens?beta=true`, {
      method: 'POST',
      headers: authHeaders(),
      body: JSON.stringify({ model: 'claude-sonnet-4-5', messages: [{ role: 'user', content: 'hello world, how are you?' }] }),
    });
    assert.equal(res.status, 200);
    const body = (await res.json()) as any;
    assert.ok(Number.isInteger(body.input_tokens) && body.input_tokens > 0);
  });

  it('invalid JSON -> 400; unknown path -> 404', async () => {
    const bad = await fetch(`${r.url}/v1/messages`, { method: 'POST', headers: authHeaders(), body: '{nope' });
    assert.equal(bad.status, 400);
    const missing = await fetch(`${r.url}/v1/nothing`, { method: 'POST', headers: authHeaders(), body: '{}' });
    assert.equal(missing.status, 404);
  });

  it('no usable route -> clear error, no retry storm', async () => {
    const res = await fetch(`${r.url}/v1/messages`, {
      method: 'POST',
      headers: authHeaders(),
      body: JSON.stringify({ model: 'gemini/gemini-3.8-flash', max_tokens: 10, messages: [{ role: 'user', content: 'hi' }] }),
    });
    assert.equal(res.status, 503);
    assert.equal(res.headers.get('x-should-retry'), 'false');
    assert.match(((await res.json()) as any).error.message, /unbanned setup/);
  });

  it('checkAuth rejects when no token is configured', () => {
    assert.equal(checkAuth({ authorization: 'Bearer x' }, undefined), false);
    assert.equal(checkAuth({ authorization: `bearer ${TEST_TOKEN}` }, TEST_TOKEN), true);
  });
});
