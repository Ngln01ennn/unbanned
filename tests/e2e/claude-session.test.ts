import assert from 'node:assert/strict';
import { after, before, beforeEach, describe, it } from 'node:test';
import { loadRegistry, type Registry } from '../../src/providers/registry.js';
import { authHeaders, parseSseBody, startTestRouter, type TestRouter } from '../helpers/app.js';
import { MockUpstream } from './mock-upstream.js';

/** Registry copy whose Gemini and Groq base URLs point at the mock. */
function mockRegistry(mockUrl: string): Registry {
  const reg = JSON.parse(JSON.stringify(loadRegistry())) as Registry;
  for (const p of reg.providers) {
    if (p.id === 'gemini' || p.id === 'groq') p.protocols.openai = `${mockUrl}/${p.id}/v1`;
  }
  return reg;
}

const TOOLS = [
  {
    name: 'Read',
    description: 'Read a file',
    input_schema: {
      $schema: 'http://json-schema.org/draft-07/schema#',
      type: 'object',
      properties: { file_path: { type: 'string' } },
      required: ['file_path'],
    },
  },
];

async function messages(r: TestRouter, body: unknown) {
  return fetch(`${r.url}/v1/messages?beta=true`, {
    method: 'POST',
    headers: authHeaders({ 'anthropic-version': '2023-06-01' }),
    body: JSON.stringify(body),
  });
}

describe('e2e: scripted Claude Code session against a mock upstream', () => {
  const mock = new MockUpstream();
  let r: TestRouter;

  before(async () => {
    await mock.start();
    r = await startTestRouter({
      registry: mockRegistry(mock.url),
      keys: { gemini: 'gemini-test-key-0001', groq: 'gsk_test_key_0002' },
    });
  });
  after(async () => {
    await r.close();
    await mock.stop();
  });
  beforeEach(() => {
    mock.requests.length = 0;
    for (const k of Object.keys(mock.behaviors)) delete mock.behaviors[k];
    // Fresh health per test.
    r.app.health.load({ routes: {}, buckets: {} });
  });

  it('turn 1: Gemini 429 -> failover to Groq; streamed tool_use; turn 2: tool_result -> text', async () => {
    mock.behaviors.gemini = 'rate-limit';
    const res = await messages(r, {
      model: 'claude-sonnet-4-5',
      max_tokens: 32000,
      stream: true,
      system: [{ type: 'text', text: 'You are a coding agent.', cache_control: { type: 'ephemeral' } }],
      tools: TOOLS,
      messages: [{ role: 'user', content: 'Read the readme' }],
    });
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('content-type'), 'text/event-stream');
    const events = parseSseBody(await res.text());
    const names = events.map((e) => e.event);
    assert.equal(names[0], 'message_start');
    assert.deepEqual(names.slice(-2), ['message_delta', 'message_stop']);
    const toolStart = events.find((e) => e.event === 'content_block_start' && e.data.content_block.type === 'tool_use');
    assert.equal(toolStart?.data.content_block.name, 'Read');
    const json = events
      .filter((e) => e.event === 'content_block_delta' && e.data.delta.type === 'input_json_delta')
      .map((e) => e.data.delta.partial_json)
      .join('');
    assert.deepEqual(JSON.parse(json), { file_path: 'README.md' });
    const delta = events.find((e) => e.event === 'message_delta');
    assert.equal(delta?.data.delta.stop_reason, 'tool_use');
    assert.equal(delta?.data.usage.output_tokens, 9);
    assert.equal(events[0]?.data.message.model, 'claude-sonnet-4-5');

    // Upstream saw: gemini (429) then groq, translated and sanitized.
    assert.deepEqual(
      mock.requests.map((q) => q.provider),
      ['gemini', 'groq'],
    );
    const groqReq = mock.requests[1];
    assert.equal(groqReq?.auth, 'Bearer gsk_test_key_0002');
    assert.equal(groqReq?.body.model, 'qwen/qwen3.8-27b');
    assert.equal(groqReq?.body.max_tokens, 8192);
    assert.deepEqual(groqReq?.body.stream_options, { include_usage: true });
    assert.ok(!JSON.stringify(groqReq?.body).includes('$schema'));
    assert.ok(!JSON.stringify(groqReq?.body).includes('cache_control'));

    // Turn 2: Claude Code sends the tool result. Gemini is cooling down, so it goes straight to Groq.
    mock.requests.length = 0;
    const res2 = await messages(r, {
      model: 'claude-sonnet-4-5',
      max_tokens: 1000,
      stream: true,
      tools: TOOLS,
      messages: [
        { role: 'user', content: 'Read the readme' },
        {
          role: 'assistant',
          content: [
            { type: 'text', text: 'Reading.' },
            { type: 'tool_use', id: toolStart?.data.content_block.id, name: 'Read', input: { file_path: 'README.md' } },
          ],
        },
        { role: 'user', content: [{ type: 'tool_result', tool_use_id: toolStart?.data.content_block.id, content: 'hello' }] },
      ],
    });
    const events2 = parseSseBody(await res2.text());
    const text = events2
      .filter((e) => e.event === 'content_block_delta' && e.data.delta.type === 'text_delta')
      .map((e) => e.data.delta.text)
      .join('');
    assert.equal(text, 'The file says hello.');
    assert.equal(events2.find((e) => e.event === 'message_delta')?.data.delta.stop_reason, 'end_turn');
    assert.deepEqual(
      mock.requests.map((q) => q.provider),
      ['groq'],
    );
    const sent = mock.requests[0]?.body.messages ?? [];
    assert.equal(sent.at(-1)?.role, 'tool');

    // The ledger counted both successful turns.
    const day = r.app.ledger.today();
    assert.equal(day.providers.groq?.requests, 2);
    assert.equal(day.failovers, 1);
  });

  it('non-stream request returns an Anthropic message', async () => {
    const res = await messages(r, { model: 'claude-3-5-haiku', max_tokens: 100, messages: [{ role: 'user', content: 'hi' }] });
    assert.equal(res.status, 200);
    const body = (await res.json()) as any;
    assert.equal(body.type, 'message');
    assert.equal(body.content[0].text, 'The file says hello.');
    assert.deepEqual(body.usage, { input_tokens: 50, output_tokens: 9 });
  });

  it('error object in the first chunk fails over before anything is streamed', async () => {
    mock.behaviors.gemini = 'error-chunk';
    const res = await messages(r, {
      model: 'claude-sonnet-4-5',
      max_tokens: 100,
      stream: true,
      messages: [{ role: 'user', content: 'hi' }],
    });
    const events = parseSseBody(await res.text());
    assert.ok(!events.some((e) => e.event === 'error'));
    assert.deepEqual(
      mock.requests.map((q) => q.provider),
      ['gemini', 'groq'],
    );
  });

  it('mid-stream upstream failure -> event: error (overloaded_error), no silent close', async () => {
    mock.behaviors.gemini = 'midstream-error';
    const res = await messages(r, {
      model: 'claude-sonnet-4-5',
      max_tokens: 100,
      stream: true,
      messages: [{ role: 'user', content: 'hi' }],
    });
    const events = parseSseBody(await res.text());
    const last = events.at(-1);
    assert.equal(last?.event, 'error');
    assert.equal(last?.data.error.type, 'overloaded_error');
    assert.deepEqual(
      mock.requests.map((q) => q.provider),
      ['gemini'],
    );
  });

  it('all routes exhausted -> 529 overloaded_error with integer retry-after <= 60', async () => {
    mock.behaviors.gemini = 'rate-limit';
    mock.behaviors.groq = 'server-error';
    const res = await messages(r, { model: 'claude-sonnet-4-5', max_tokens: 100, messages: [{ role: 'user', content: 'hi' }] });
    assert.equal(res.status, 529);
    assert.equal(res.headers.get('x-should-retry'), 'true');
    const ra = Number(res.headers.get('retry-after'));
    assert.ok(Number.isInteger(ra) && ra >= 1 && ra <= 60, `retry-after ${ra}`);
    const body = (await res.json()) as any;
    assert.equal(body.error.type, 'overloaded_error');
  });

  it('OpenAI chat endpoint streams chunks and [DONE]', async () => {
    const res = await fetch(`${r.url}/v1/chat/completions`, {
      method: 'POST',
      headers: authHeaders(),
      body: JSON.stringify({ model: 'free-fast', stream: true, messages: [{ role: 'user', content: 'hi' }] }),
    });
    const events = parseSseBody(await res.text());
    assert.equal(events.at(-1)?.data, '[DONE]');
    const text = events
      .slice(0, -1)
      .map((e) => e.data.choices?.[0]?.delta?.content ?? '')
      .join('');
    assert.equal(text, 'The file says hello.');
    assert.equal(events[0]?.data.model, 'free-fast');
  });

  it('Responses endpoint (Codex) streams Responses events; Responses-shaped bodies on /chat/completions are bridged', async () => {
    for (const path of ['/v1/responses', '/v1/chat/completions']) {
      const res = await fetch(`${r.url}${path}`, {
        method: 'POST',
        headers: authHeaders(),
        body: JSON.stringify({ model: 'free-balanced', stream: true, instructions: 'Be brief.', input: [{ role: 'user', content: 'hi' }] }),
      });
      const events = parseSseBody(await res.text());
      assert.equal(events[0]?.event, 'response.created');
      assert.equal(events.at(-1)?.event, 'response.completed');
      assert.equal(events.at(-1)?.data.response.output[0].content[0].text, 'The file says hello.');
    }
  });
});
