import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { chatToResponse, isResponsesShaped, ResponsesStreamTranslator, responsesToChat } from '../src/translate/responses-bridge.js';
import type { ResponsesRequest } from '../src/types.js';
import { chunksFromSse, readFixture } from './helpers/sse.js';

describe('responses -> chat request', () => {
  it('maps instructions, input items, function calls and outputs', () => {
    const req: ResponsesRequest = {
      model: 'free-balanced',
      instructions: 'You are Codex.',
      max_output_tokens: 500,
      reasoning: { effort: 'high' },
      input: [
        { type: 'message', role: 'developer', content: [{ type: 'input_text', text: 'dev note' }] },
        { role: 'user', content: [{ type: 'input_text', text: 'list files' }] },
        { type: 'reasoning', summary: [] },
        { type: 'function_call', call_id: 'call_1', name: 'shell', arguments: '{"cmd":"ls"}' },
        { type: 'function_call', call_id: 'call_2', name: 'shell', arguments: '{"cmd":"pwd"}' },
        { type: 'function_call_output', call_id: 'call_1', output: 'a.ts' },
        { type: 'function_call_output', call_id: 'call_2', output: '/repo' },
      ],
      tools: [
        { type: 'function', name: 'shell', description: 'run', parameters: { type: 'object', properties: {} } },
        { type: 'web_search' },
      ],
      tool_choice: 'auto',
      stream: true,
    };
    const chat = responsesToChat(req);
    assert.deepEqual(chat.messages, [
      { role: 'system', content: 'You are Codex.' },
      { role: 'system', content: 'dev note' },
      { role: 'user', content: 'list files' },
      {
        role: 'assistant',
        content: null,
        tool_calls: [
          { id: 'call_1', type: 'function', function: { name: 'shell', arguments: '{"cmd":"ls"}' } },
          { id: 'call_2', type: 'function', function: { name: 'shell', arguments: '{"cmd":"pwd"}' } },
        ],
      },
      { role: 'tool', tool_call_id: 'call_1', content: 'a.ts' },
      { role: 'tool', tool_call_id: 'call_2', content: '/repo' },
    ]);
    assert.equal(chat.max_tokens, 500);
    assert.equal(chat.reasoning_effort, 'high');
    assert.equal(chat.tools?.length, 1);
    assert.equal(chat.tools?.[0]?.function.name, 'shell');
    assert.equal(chat.tool_choice, 'auto');
    assert.equal(chat.stream, true);
  });

  it('accepts a plain string input and detects Responses-shaped bodies', () => {
    const chat = responsesToChat({ model: 'x', input: 'hi' });
    assert.deepEqual(chat.messages, [{ role: 'user', content: 'hi' }]);
    assert.ok(isResponsesShaped({ model: 'x', input: 'hi' }));
    assert.ok(!isResponsesShaped({ model: 'x', messages: [] }));
  });
});

describe('chat -> responses', () => {
  it('non-stream response object with text, function call and usage', () => {
    const r = chatToResponse(
      {
        choices: [
          { message: { content: 'Done', tool_calls: [{ id: 'c1', type: 'function', function: { name: 'f', arguments: '{"a":1,}' } }] } },
        ],
        usage: { prompt_tokens: 3, completion_tokens: 4 },
      },
      'free-fast',
      1,
    ) as any;
    assert.equal(r.object, 'response');
    assert.equal(r.status, 'completed');
    assert.equal(r.output[0].type, 'message');
    assert.equal(r.output[0].content[0].text, 'Done');
    assert.equal(r.output[1].type, 'function_call');
    assert.equal(r.output[1].call_id, 'c1');
    assert.equal(r.output[1].arguments, '{"a":1}');
    assert.deepEqual(r.usage, { input_tokens: 3, output_tokens: 4, total_tokens: 7 });
  });

  it('stream: text events in order and response.completed with usage', () => {
    const t = new ResponsesStreamTranslator('free-fast', 5);
    const events = [...chunksFromSse(readFixture('groq-text.sse')).flatMap((c) => t.push(c)), ...t.finish()];
    assert.deepEqual(
      events.map((e) => e.event),
      [
        'response.created',
        'response.in_progress',
        'response.output_item.added',
        'response.content_part.added',
        'response.output_text.delta',
        'response.output_text.delta',
        'response.output_text.done',
        'response.content_part.done',
        'response.output_item.done',
        'response.completed',
      ],
    );
    const done = events.find((e) => e.event === 'response.output_text.done')?.data as any;
    assert.equal(done.text, 'Hello, world');
    const completed = events.at(-1)?.data as any;
    assert.deepEqual(completed.response.usage, { input_tokens: 42, output_tokens: 7, total_tokens: 49 });
    const seqs = events.map((e) => e.data.sequence_number as number);
    assert.deepEqual(
      seqs,
      [...seqs].sort((a, b) => a - b),
    );
  });

  it('stream: function call arguments delta + repaired done', () => {
    const t = new ResponsesStreamTranslator('m', 1);
    const events = [...chunksFromSse(readFixture('mixed-text-then-tool.sse')).flatMap((c) => t.push(c)), ...t.finish()];
    const types = events.map((e) => e.event);
    assert.ok(types.indexOf('response.output_item.done') < types.indexOf('response.function_call_arguments.delta'));
    const argsDone = events.find((e) => e.event === 'response.function_call_arguments.done')?.data as any;
    assert.equal(argsDone.arguments, '{"command":"ls"}');
    const completed = events.at(-1)?.data as any;
    assert.deepEqual(
      completed.response.output.map((o: any) => o.type),
      ['message', 'function_call'],
    );
  });

  it('stream error -> error + response.failed', () => {
    const t = new ResponsesStreamTranslator('m', 1);
    t.push({ choices: [{ delta: { content: 'x' } }] });
    assert.deepEqual(
      t.error('boom').map((e) => e.event),
      ['error', 'response.failed'],
    );
  });
});
