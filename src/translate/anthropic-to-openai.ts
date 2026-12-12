import type {
  AnthropicContentBlock,
  AnthropicImageBlock,
  AnthropicMessage,
  AnthropicRequest,
  AnthropicTool,
  AnthropicToolChoice,
  AnthropicToolResultBlock,
  OpenAIChatRequest,
  OpenAIContentPart,
  OpenAIMessage,
  OpenAITool,
  OpenAIToolCall,
  OpenAIToolChoice,
} from '../types.js';
import { type SchemaMode, sanitizeSchema } from './schema-sanitizer.js';

export interface ToOpenAIOptions {
  /** Upstream model id. */
  model: string;
  /** Route max output cap; the request's max_tokens is clamped to it. */
  maxTokensCap: number;
  /** Model accepts image parts. */
  vision: boolean;
  /** Provider rejects system messages after the first turn. */
  noLateSystem: boolean;
  /** Provider accepts `reasoning_effort`. */
  reasoningEffort: boolean;
  /** Add stream_options.include_usage on streaming requests. */
  streamUsage: boolean;
  schemaMode: SchemaMode;
  /** Safe mode after a 400: max sanitizer, no images. */
  safeMode: boolean;
}

export const IMAGE_OMITTED = '[image omitted]';

export function toOpenAIRequest(req: AnthropicRequest, opts: ToOpenAIOptions): OpenAIChatRequest {
  const messages: OpenAIMessage[] = [];
  const system = systemText(req.system);
  if (system) messages.push({ role: 'system', content: system });

  for (const msg of req.messages) messages.push(...convertMessage(msg, opts));

  const out: OpenAIChatRequest = {
    model: opts.model,
    messages,
    max_tokens: Math.min(req.max_tokens ?? opts.maxTokensCap, opts.maxTokensCap),
  };
  if (typeof req.temperature === 'number') out.temperature = req.temperature;
  if (typeof req.top_p === 'number') out.top_p = req.top_p;
  if (req.stop_sequences && req.stop_sequences.length > 0) out.stop = req.stop_sequences;

  const tools = convertTools(req.tools, opts);
  if (tools.length > 0) {
    out.tools = tools;
    const choice = convertToolChoice(req.tool_choice);
    if (choice !== undefined) out.tool_choice = choice;
    if (req.tool_choice && 'disable_parallel_tool_use' in req.tool_choice && req.tool_choice.disable_parallel_tool_use) {
      out.parallel_tool_calls = false;
    }
  }

  const effort = reasoningEffortFor(req.thinking);
  if (effort && opts.reasoningEffort) out.reasoning_effort = effort;

  if (req.stream) {
    out.stream = true;
    if (opts.streamUsage) out.stream_options = { include_usage: true };
  }
  return out;
}

export function systemText(system: AnthropicRequest['system']): string {
  if (system === undefined) return '';
  if (typeof system === 'string') return system;
  return system
    .filter((b) => b.type === 'text' && typeof b.text === 'string')
    .map((b) => b.text)
    .join('\n\n');
}

function convertMessage(msg: AnthropicMessage, opts: ToOpenAIOptions): OpenAIMessage[] {
  if (msg.role === 'system') {
    const text = blocksToText(msg.content);
    if (!text) return [];
    return opts.noLateSystem ? [{ role: 'user', content: `[system] ${text}` }] : [{ role: 'system', content: text }];
  }
  if (msg.role === 'assistant') return convertAssistant(msg.content);
  return convertUser(msg.content, opts);
}

function convertAssistant(content: AnthropicMessage['content']): OpenAIMessage[] {
  if (typeof content === 'string') return content ? [{ role: 'assistant', content }] : [];
  const texts: string[] = [];
  const toolCalls: OpenAIToolCall[] = [];
  for (const block of content) {
    if (block.type === 'text' && typeof block.text === 'string') {
      if (block.text) texts.push(block.text);
    } else if (block.type === 'tool_use') {
      const b = block as Extract<AnthropicContentBlock, { type: 'tool_use' }>;
      toolCalls.push({
        id: b.id,
        type: 'function',
        function: { name: b.name, arguments: JSON.stringify(b.input ?? {}) },
      });
    }
    // thinking / redacted_thinking and unknown blocks are dropped.
  }
  if (texts.length === 0 && toolCalls.length === 0) return [];
  const msg: OpenAIMessage = { role: 'assistant', content: texts.length > 0 ? texts.join('\n\n') : null };
  if (toolCalls.length > 0) msg.tool_calls = toolCalls;
  return [msg];
}

function convertUser(content: AnthropicMessage['content'], opts: ToOpenAIOptions): OpenAIMessage[] {
  if (typeof content === 'string') return [{ role: 'user', content }];
  const toolMessages: OpenAIMessage[] = [];
  const parts: OpenAIContentPart[] = [];
  for (const block of content) {
    if (block.type === 'tool_result') {
      const b = block as AnthropicToolResultBlock;
      const text = toolResultText(b);
      toolMessages.push({ role: 'tool', tool_call_id: b.tool_use_id, content: b.is_error ? `[error] ${text}` : text });
    } else if (block.type === 'text' && typeof block.text === 'string') {
      parts.push({ type: 'text', text: block.text });
    } else if (block.type === 'image') {
      parts.push(imagePart(block as AnthropicImageBlock, opts));
    } else if (block.type === 'document') {
      parts.push({ type: 'text', text: '[document omitted]' });
    }
  }
  // Tool results first, then the user's own text from the same turn.
  const out: OpenAIMessage[] = [...toolMessages];
  if (parts.length > 0) {
    const allText = parts.every((p) => p.type === 'text');
    out.push({
      role: 'user',
      content: allText ? parts.map((p) => (p.type === 'text' ? p.text : '')).join('\n\n') : parts,
    });
  }
  return out;
}

function imagePart(block: AnthropicImageBlock, opts: ToOpenAIOptions): OpenAIContentPart {
  if (!opts.vision || opts.safeMode) return { type: 'text', text: IMAGE_OMITTED };
  const src = block.source;
  if (src.type === 'base64') return { type: 'image_url', image_url: { url: `data:${src.media_type};base64,${src.data}` } };
  if (src.type === 'url') return { type: 'image_url', image_url: { url: src.url } };
  return { type: 'text', text: IMAGE_OMITTED };
}

function toolResultText(block: AnthropicToolResultBlock): string {
  const c = block.content;
  if (c === undefined) return '';
  if (typeof c === 'string') return c;
  return c.map((part) => (part.type === 'text' ? part.text : IMAGE_OMITTED)).join('\n');
}

function blocksToText(content: AnthropicMessage['content']): string {
  if (typeof content === 'string') return content;
  return content
    .filter((b): b is Extract<AnthropicContentBlock, { type: 'text' }> => b.type === 'text')
    .map((b) => b.text)
    .join('\n\n');
}

/** Client-side tools only; Anthropic server tools cannot run on other providers. */
export function isClientTool(tool: AnthropicTool): boolean {
  if (typeof tool.name !== 'string' || tool.name === '') return false;
  return tool.type === undefined || tool.type === 'custom' || tool.input_schema !== undefined;
}

function convertTools(tools: AnthropicTool[] | undefined, opts: ToOpenAIOptions): OpenAITool[] {
  if (!tools) return [];
  return tools.filter(isClientTool).map((t) => {
    const fn: OpenAITool['function'] = {
      name: t.name,
      parameters: sanitizeSchema(t.input_schema ?? {}, { mode: opts.schemaMode, safe: opts.safeMode }),
    };
    if (t.description) fn.description = t.description;
    return { type: 'function', function: fn };
  });
}

export function convertToolChoice(choice: AnthropicToolChoice | undefined): OpenAIToolChoice | undefined {
  if (!choice) return undefined;
  switch (choice.type) {
    case 'auto':
      return 'auto';
    case 'any':
      return 'required';
    case 'none':
      return 'none';
    case 'tool':
      return { type: 'function', function: { name: choice.name } };
    default:
      return undefined;
  }
}

/** Anthropic thinking budget -> OpenAI reasoning_effort. */
export function reasoningEffortFor(thinking: AnthropicRequest['thinking']): 'low' | 'medium' | 'high' | undefined {
  if (!thinking || (thinking.type !== 'enabled' && thinking.type !== 'adaptive')) return undefined;
  const budget = thinking.budget_tokens;
  if (typeof budget !== 'number') return 'medium';
  if (budget < 4096) return 'low';
  if (budget < 16384) return 'medium';
  return 'high';
}
