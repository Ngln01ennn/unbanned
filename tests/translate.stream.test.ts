import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { toAnthropicResponse } from '../src/translate/openai-to-anthropic.js';
import { AnthropicStreamTranslator, type StreamTranslatorOptions } from '../src/translate/openai-to-anthropic-stream.js';
import type { AnthropicEvent, OpenAIChatChunk } from '../src/types.js';
import { chunksFromSse, eventNames, readFixture } from './helpers/sse.js';

const OPTS: StreamTranslatorOptions = { model: 'free-balanced', inputTokensEstimate: 10, reliableToolJson: false, showThinking: false };

function run(chunks: OpenAIChatChunk[], opts: Partial<StreamTranslatorOptions> = {}) {
  const t = new AnthropicStreamTranslator({ ...OPTS, ...opts });
  const events: AnthropicEvent[] = [];
  for (const c of chunks) events.push(...t.push(c));
  events.push(...t.finish());
  return { events, t };
}

const deltaOf = (events: AnthropicEvent[]) => events.filter((e) => e.event === 'message_delta')[0]?.data as any;
const toolJson = (events: AnthropicEvent[]) =>
  events
    .filter((e) => e.event === 'content_block_delta' && (e.data.delta as any).type === 'input_json_delta')
    .map((e) => (e.data.delta as any).partial_json)
    .join('');

describe('openai -> anthropic stream', () => {
  it('text-only stream: correct order, usage in message_start/message_delta', () => {
    const { events } = run(chunksFromSse(readFixture('groq-text.sse')));
    assert.deepEqual(eventNames(events), [
      'message_start',
      'start:text',
      'delta:text_delta',
      'delta:text_delta',
      'stop',
      'message_delta',
      'message_stop',
    ]);
    const text = events
      .filter((e) => e.event === 'content_block_delta')
      .map((e) => (e.data.delta as any).text)
      .join('');
    assert.equal(text, 'Hello, world');
    assert.equal(deltaOf(events).delta.stop_reason, 'end_turn');
    assert.equal(deltaOf(events).usage.output_tokens, 7);
  });

  it('emits text deltas immediately (never delayed)', () => {
    const t = new AnthropicStreamTranslator(OPTS);
    const first = t.push({ choices: [{ delta: { content: 'Hi' } }] });
    assert.deepEqual(eventNames(first), ['message_start', 'start:text', 'delta:text_delta']);
  });

  it('tool-only fragments (buffered): one repaired input_json_delta before stop, stop_reason tool_use', () => {
    const { events } = run(chunksFromSse(readFixture('openrouter-tool-fragments.sse')));
    assert.deepEqual(eventNames(events), [
      'message_start',
      'start:tool_use',
      'delta:input_json_delta',
      'stop',
      'message_delta',
      'message_stop',
    ]);
    const start = events[1]?.data.content_block as any;
    assert.equal(start.id, 'call_abc');
    assert.equal(start.name, 'Read');
    assert.deepEqual(JSON.parse(toolJson(events)), { file_path: 'a.ts' });
    assert.equal(deltaOf(events).delta.stop_reason, 'tool_use');
    assert.equal(deltaOf(events).usage.output_tokens, 12);
  });

  it('tool fragments (reliable provider): streams partial_json live; repeated name ignored', () => {
    const { events } = run(chunksFromSse(readFixture('openrouter-tool-fragments.sse')), { reliableToolJson: true });
    const names = eventNames(events);
    assert.deepEqual(names, [
      'message_start',
      'start:tool_use',
      'delta:input_json_delta',
      'delta:input_json_delta',
      'stop',
      'message_delta',
      'message_stop',
    ]);
    assert.equal((events[1]?.data.content_block as { name?: string } | undefined)?.name, 'Read');
    assert.deepEqual(JSON.parse(toolJson(events)), { file_path: 'a.ts' });
  });

  it('whole arguments in one chunk, parallel calls without index', () => {
    const { events } = run(chunksFromSse(readFixture('gemini-tool-whole-args.sse')));
    const starts = events.filter((e) => e.event === 'content_block_start').map((e) => e.data.content_block as any);
    assert.deepEqual(
      starts.map((s) => s.id),
      ['function-call-1', 'function-call-2'],
    );
    const deltas = events.filter((e) => e.event === 'content_block_delta').map((e) => JSON.parse((e.data.delta as any).partial_json));
    assert.deepEqual(deltas, [{ timezone: 'UTC' }, { timezone: 'Europe/Berlin' }]);
    const indexes = events.filter((e) => e.event === 'content_block_start').map((e) => e.data.index);
    assert.deepEqual(indexes, [0, 1]);
    assert.equal(deltaOf(events).delta.stop_reason, 'tool_use');
  });

  it('mixed text then tool: closes the text block, repairs trailing comma', () => {
    const { events } = run(chunksFromSse(readFixture('mixed-text-then-tool.sse')));
    assert.deepEqual(eventNames(events), [
      'message_start',
      'start:text',
      'delta:text_delta',
      'stop',
      'start:tool_use',
      'delta:input_json_delta',
      'stop',
      'message_delta',
      'message_stop',
    ]);
    assert.deepEqual(JSON.parse(toolJson(events)), { command: 'ls' });
  });

  it('unrepairable tool JSON -> explanatory text block and end_turn, never invalid JSON', () => {
    const { events } = run([
      { choices: [{ delta: { tool_calls: [{ index: 0, id: 'c', function: { name: 'Write', arguments: '{"a": [1, 2' } }] } }] },
      { choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: '}}}}' } }] }, finish_reason: 'tool_calls' }] },
    ]);
    assert.ok(!eventNames(events).includes('start:tool_use'));
    const text = events
      .filter((e) => e.event === 'content_block_delta')
      .map((e) => (e.data.delta as any).text)
      .join('');
    assert.match(text, /malformed call to tool "Write"/);
    assert.equal(deltaOf(events).delta.stop_reason, 'end_turn');
  });

  it('maps finish reasons: length -> max_tokens, content_filter -> end_turn with a warning', () => {
    assert.equal(
      deltaOf(run([{ choices: [{ delta: { content: 'x' }, finish_reason: 'length' }] }]).events).delta.stop_reason,
      'max_tokens',
    );
    const warnings: string[] = [];
    const r = run([{ choices: [{ delta: { content: 'x' }, finish_reason: 'content_filter' }] }], { onWarning: (w) => warnings.push(w) });
    assert.equal(deltaOf(r.events).delta.stop_reason, 'end_turn');
    assert.equal(warnings.length, 1);
  });

  it('message_start uses upstream prompt_tokens when the first chunk has usage, else the estimate', () => {
    const a = run([{ choices: [{ delta: { content: 'x' } }], usage: { prompt_tokens: 99 } }]).events[0]?.data as any;
    assert.equal(a.message.usage.input_tokens, 99);
    const b = run([{ choices: [{ delta: { content: 'x' } }] }]).events[0]?.data as any;
    assert.equal(b.message.usage.input_tokens, 10);
  });

  it('reasoning deltas are hidden by default and become a thinking block with showThinking', () => {
    const chunks: OpenAIChatChunk[] = [{ choices: [{ delta: { reasoning_content: 'hmm' } }] }, { choices: [{ delta: { content: 'ok' } }] }];
    assert.ok(!eventNames(run(chunks).events).includes('start:thinking'));
    const names = eventNames(run(chunks, { showThinking: true }).events);
    assert.deepEqual(names.slice(0, 6), [
      'message_start',
      'start:thinking',
      'delta:thinking_delta',
      'stop',
      'start:text',
      'delta:text_delta',
    ]);
  });

  it('mid-stream error -> event: error with overloaded_error', () => {
    const t = new AnthropicStreamTranslator(OPTS);
    t.push({ choices: [{ delta: { content: 'partial' } }] });
    const [err] = t.error('upstream died');
    assert.equal(err?.event, 'error');
    assert.deepEqual(err?.data, { type: 'error', error: { type: 'overloaded_error', message: 'upstream died' } });
    assert.deepEqual(t.finish(), []);
  });

  it('empty upstream stream still produces a complete message', () => {
    const { events } = run([]);
    assert.deepEqual(eventNames(events), ['message_start', 'message_delta', 'message_stop']);
  });
});

describe('openai -> anthropic non-stream', () => {
  it('converts text + tool calls and usage', () => {
    const r = toAnthropicResponse(
      {
        choices: [
          {
            message: { content: 'Sure.', tool_calls: [{ id: 'c1', type: 'function', function: { name: 'Read', arguments: '{"p":1,}' } }] },
            finish_reason: 'tool_calls',
          },
        ],
        usage: { prompt_tokens: 5, completion_tokens: 3 },
      },
      { model: 'free-strong', inputTokensEstimate: 1, showThinking: false },
    );
    assert.equal(r.model, 'free-strong');
    assert.equal(r.stop_reason, 'tool_use');
    assert.deepEqual(r.content, [
      { type: 'text', text: 'Sure.' },
      { type: 'tool_use', id: 'c1', name: 'Read', input: { p: 1 } },
    ]);
    assert.deepEqual(r.usage, { input_tokens: 5, output_tokens: 3 });
  });

  it('malformed tool call -> text explanation and end_turn', () => {
    const r = toAnthropicResponse(
      {
        choices: [
          {
            message: { content: null, tool_calls: [{ id: 'c', type: 'function', function: { name: 'X', arguments: '{{{' } }] },
            finish_reason: 'tool_calls',
          },
        ],
      },
      { model: 'm', inputTokensEstimate: 1, showThinking: false },
    );
    assert.equal(r.stop_reason, 'end_turn');
    assert.equal(r.content[0]?.type, 'text');
  });
});
