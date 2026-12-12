import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { reasoningEffortFor, type ToOpenAIOptions, toOpenAIRequest } from '../src/translate/anthropic-to-openai.js';
import { sanitizeSchema } from '../src/translate/schema-sanitizer.js';
import type { AnthropicRequest, OpenAIMessage } from '../src/types.js';
import { fixtureJson } from './helpers/sse.js';

const OPTS: ToOpenAIOptions = {
  model: 'up-model',
  maxTokensCap: 8192,
  vision: false,
  noLateSystem: false,
  reasoningEffort: false,
  streamUsage: true,
  schemaMode: 'default',
  safeMode: false,
};

const fixture = () => fixtureJson<AnthropicRequest>('claude-code-request.json');

describe('anthropic -> openai request', () => {
  it('joins a system block array with a blank line and drops cache_control', () => {
    const out = toOpenAIRequest(fixture(), OPTS);
    assert.deepEqual(out.messages[0], { role: 'system', content: 'You are a coding agent.\n\nWork in the current repository.' });
    assert.ok(!JSON.stringify(out).includes('cache_control'));
  });

  it('rewrites model, clamps max_tokens, adds stream_options, drops unsupported fields', () => {
    const out = toOpenAIRequest(fixture(), OPTS);
    assert.equal(out.model, 'up-model');
    assert.equal(out.max_tokens, 8192);
    assert.equal(out.stream, true);
    assert.deepEqual(out.stream_options, { include_usage: true });
    for (const k of ['metadata', 'thinking', 'top_k', 'system', 'context_management', 'output_config']) assert.ok(!(k in out), k);
  });

  it('keeps a smaller max_tokens and maps stop_sequences, temperature, top_p', () => {
    const out = toOpenAIRequest(
      {
        model: 'x',
        max_tokens: 100,
        top_k: 5,
        temperature: 0.2,
        top_p: 0.9,
        stop_sequences: ['END'],
        messages: [{ role: 'user', content: 'hi' }],
      },
      OPTS,
    );
    assert.equal(out.max_tokens, 100);
    assert.deepEqual(out.stop, ['END']);
    assert.equal(out.temperature, 0.2);
    assert.equal(out.top_p, 0.9);
    assert.ok(!('top_k' in out));
  });

  it('round-trips tool_use / tool_result and emits tool messages before user text', () => {
    const out = toOpenAIRequest(fixture(), OPTS);
    const roles = out.messages.map((m) => m.role);
    assert.deepEqual(roles, ['system', 'user', 'assistant', 'tool', 'user']);
    const assistant = out.messages[2] as Extract<OpenAIMessage, { role: 'assistant' }>;
    assert.equal(assistant.content, 'Reading it now.');
    assert.deepEqual(assistant.tool_calls, [
      { id: 'toolu_01', type: 'function', function: { name: 'Read', arguments: '{"file_path":"README.md"}' } },
    ]);
    assert.deepEqual(out.messages[3], { role: 'tool', tool_call_id: 'toolu_01', content: '# hello' });
    assert.deepEqual(out.messages[4], { role: 'user', content: 'Also summarise it.' });
  });

  it('drops thinking blocks from history', () => {
    const out = toOpenAIRequest(fixture(), OPTS);
    assert.ok(!JSON.stringify(out.messages).includes('I should read it'));
  });

  it('converts parallel tool calls and their results in order', () => {
    const req: AnthropicRequest = {
      model: 'x',
      messages: [
        {
          role: 'assistant',
          content: [
            { type: 'tool_use', id: 't1', name: 'A', input: {} },
            { type: 'tool_use', id: 't2', name: 'B', input: { n: 1 } },
          ],
        },
        {
          role: 'user',
          content: [
            { type: 'tool_result', tool_use_id: 't1', content: 'one' },
            { type: 'tool_result', tool_use_id: 't2', content: 'boom', is_error: true },
          ],
        },
      ],
    };
    const out = toOpenAIRequest(req, OPTS);
    const a = out.messages[0] as Extract<OpenAIMessage, { role: 'assistant' }>;
    assert.equal(a.content, null);
    assert.deepEqual(
      a.tool_calls?.map((t) => t.id),
      ['t1', 't2'],
    );
    assert.deepEqual(out.messages.slice(1), [
      { role: 'tool', tool_call_id: 't1', content: 'one' },
      { role: 'tool', tool_call_id: 't2', content: '[error] boom' },
    ]);
  });

  it('omits images for non-vision models and in safe mode, keeps them for vision models', () => {
    const req: AnthropicRequest = {
      model: 'x',
      messages: [
        {
          role: 'user',
          content: [
            { type: 'text', text: 'look' },
            { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'AAAA' } },
          ],
        },
      ],
    };
    assert.deepEqual(toOpenAIRequest(req, OPTS).messages[0], { role: 'user', content: 'look\n\n[image omitted]' });
    const vision = toOpenAIRequest(req, { ...OPTS, vision: true }).messages[0] as { content: unknown };
    assert.deepEqual(vision.content, [
      { type: 'text', text: 'look' },
      { type: 'image_url', image_url: { url: 'data:image/png;base64,AAAA' } },
    ]);
    const safe = toOpenAIRequest(req, { ...OPTS, vision: true, safeMode: true }).messages[0] as { content: unknown };
    assert.equal(safe.content, 'look\n\n[image omitted]');
  });

  it('maps tool_choice and parallel flag', () => {
    const base: AnthropicRequest = {
      model: 'x',
      messages: [{ role: 'user', content: 'x' }],
      tools: [{ name: 'T', input_schema: { type: 'object' } }],
    };
    assert.equal(toOpenAIRequest({ ...base, tool_choice: { type: 'auto' } }, OPTS).tool_choice, 'auto');
    assert.equal(toOpenAIRequest({ ...base, tool_choice: { type: 'any' } }, OPTS).tool_choice, 'required');
    assert.equal(toOpenAIRequest({ ...base, tool_choice: { type: 'none' } }, OPTS).tool_choice, 'none');
    assert.deepEqual(toOpenAIRequest({ ...base, tool_choice: { type: 'tool', name: 'T' } }, OPTS).tool_choice, {
      type: 'function',
      function: { name: 'T' },
    });
    const p = toOpenAIRequest({ ...base, tool_choice: { type: 'auto', disable_parallel_tool_use: true } }, OPTS);
    assert.equal(p.parallel_tool_calls, false);
  });

  it('drops Anthropic server tools and sanitizes client tool schemas', () => {
    const out = toOpenAIRequest(fixture(), OPTS);
    assert.equal(out.tools?.length, 1);
    const params = out.tools?.[0]?.function.parameters as Record<string, unknown>;
    assert.ok(!('$schema' in params));
    assert.equal(params.additionalProperties, false);
  });

  it('thinking -> reasoning_effort only where supported', () => {
    assert.equal(toOpenAIRequest(fixture(), OPTS).reasoning_effort, undefined);
    assert.equal(toOpenAIRequest(fixture(), { ...OPTS, reasoningEffort: true }).reasoning_effort, 'medium');
    assert.equal(reasoningEffortFor({ type: 'enabled', budget_tokens: 1024 }), 'low');
    assert.equal(reasoningEffortFor({ type: 'enabled', budget_tokens: 32000 }), 'high');
    assert.equal(reasoningEffortFor({ type: 'disabled' }), undefined);
  });

  it('mid-conversation system -> system message, or [system] user message when flagged', () => {
    const req: AnthropicRequest = {
      model: 'x',
      messages: [
        { role: 'user', content: 'a' },
        { role: 'system', content: 'be brief' },
      ],
    };
    assert.deepEqual(toOpenAIRequest(req, OPTS).messages[1], { role: 'system', content: 'be brief' });
    assert.deepEqual(toOpenAIRequest(req, { ...OPTS, noLateSystem: true }).messages[1], { role: 'user', content: '[system] be brief' });
  });

  it('omits stream_options when the provider quirk disables usage', () => {
    const out = toOpenAIRequest(fixture(), { ...OPTS, streamUsage: false });
    assert.equal(out.stream_options, undefined);
  });
});

describe('schema sanitizer', () => {
  const schema = {
    $schema: 'x',
    type: 'object',
    additionalProperties: false,
    strict: true,
    properties: {
      when: { type: 'string', format: 'date-time' },
      url: { type: 'string', format: 'uri' },
      format: { type: 'string' },
      nested: { type: 'object', additionalProperties: { type: 'string' }, properties: { x: { type: 'string', cache_control: {} } } },
      list: { type: 'array', items: { anyOf: [{ type: 'string', format: 'email' }, { type: 'number' }] } },
    },
  };

  it('default mode strips only the always-strip keys', () => {
    const out = sanitizeSchema(schema, { mode: 'default' }) as Record<string, any>;
    assert.ok(!('$schema' in out) && !('strict' in out));
    assert.equal(out.additionalProperties, false);
    assert.equal(out.properties.url.format, 'uri');
    assert.ok(!('cache_control' in out.properties.nested.properties.x));
  });

  it('gemini mode strips additionalProperties and unsupported formats but keeps a property named format', () => {
    const out = sanitizeSchema(schema, { mode: 'gemini' }) as Record<string, any>;
    assert.ok(!('additionalProperties' in out));
    assert.ok(!('additionalProperties' in out.properties.nested));
    assert.equal(out.properties.when.format, 'date-time');
    assert.ok(!('format' in out.properties.url));
    assert.deepEqual(out.properties.format, { type: 'string' });
    assert.ok(!('format' in out.properties.list.items.anyOf[0]));
  });

  it('safe mode removes every format and additionalProperties', () => {
    const out = sanitizeSchema(schema, { mode: 'default', safe: true }) as Record<string, any>;
    assert.ok(!('format' in out.properties.when));
    assert.ok(!('additionalProperties' in out));
  });

  it('turns an empty schema into an empty object schema', () => {
    assert.deepEqual(sanitizeSchema(undefined, { mode: 'default' }), { type: 'object', properties: {} });
    assert.deepEqual(sanitizeSchema({ type: 'object' }, { mode: 'gemini' }), { type: 'object', properties: {} });
  });
});
