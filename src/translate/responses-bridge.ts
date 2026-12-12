import type {
  JsonObject,
  OpenAIChatChunk,
  OpenAIChatRequest,
  OpenAIChatResponse,
  OpenAIContentPart,
  OpenAIMessage,
  OpenAITool,
  OpenAIToolCall,
  OpenAIToolChoice,
  ResponsesInputContent,
  ResponsesInputItem,
  ResponsesRequest,
} from '../types.js';
import { makeId } from '../util/ids.js';
import { repairToolInput } from './tool-json-repair.js';

// ---------------- request: Responses -> Chat ----------------

export function isResponsesShaped(body: unknown): body is ResponsesRequest {
  return typeof body === 'object' && body !== null && 'input' in body && !('messages' in body);
}

export function responsesToChat(req: ResponsesRequest): OpenAIChatRequest {
  const messages: OpenAIMessage[] = [];
  if (req.instructions) messages.push({ role: 'system', content: req.instructions });

  const items: ResponsesInputItem[] = typeof req.input === 'string' ? [{ type: 'message', role: 'user', content: req.input }] : req.input;

  let pendingCalls: OpenAIToolCall[] = [];
  const flushCalls = () => {
    if (pendingCalls.length === 0) return;
    const last = messages[messages.length - 1];
    if (last && last.role === 'assistant' && !last.tool_calls) {
      last.tool_calls = pendingCalls;
    } else {
      messages.push({ role: 'assistant', content: null, tool_calls: pendingCalls });
    }
    pendingCalls = [];
  };

  for (const item of items) {
    const type = item.type ?? 'message';
    if (type === 'function_call') {
      const fc = item as Extract<ResponsesInputItem, { type: 'function_call' }>;
      pendingCalls.push({ id: fc.call_id, type: 'function', function: { name: fc.name, arguments: fc.arguments || '{}' } });
      continue;
    }
    flushCalls();
    if (type === 'function_call_output') {
      const out = item as Extract<ResponsesInputItem, { type: 'function_call_output' }>;
      messages.push({ role: 'tool', tool_call_id: out.call_id, content: contentText(out.output) });
    } else if (type === 'message' && 'role' in item) {
      const msg = item as Extract<ResponsesInputItem, { role: string }>;
      const role = msg.role;
      if (role === 'system' || role === 'developer') {
        messages.push({ role: 'system', content: contentText(msg.content) });
      } else if (role === 'assistant') {
        messages.push({ role: 'assistant', content: contentText(msg.content) });
      } else {
        messages.push({ role: 'user', content: userContent(msg.content) });
      }
    }
    // reasoning items and unknown types are dropped
  }
  flushCalls();

  const out: OpenAIChatRequest = { model: req.model, messages };
  if (typeof req.max_output_tokens === 'number') out.max_tokens = req.max_output_tokens;
  if (typeof req.temperature === 'number') out.temperature = req.temperature;
  if (typeof req.top_p === 'number') out.top_p = req.top_p;
  if (req.stream) out.stream = true;
  if (typeof req.parallel_tool_calls === 'boolean') out.parallel_tool_calls = req.parallel_tool_calls;

  const tools: OpenAITool[] = [];
  for (const t of req.tools ?? []) {
    if (t.type !== 'function' || !t.name) continue;
    const fn: OpenAITool['function'] = { name: t.name, parameters: t.parameters ?? { type: 'object', properties: {} } };
    if (t.description) fn.description = t.description;
    tools.push({ type: 'function', function: fn });
  }
  if (tools.length > 0) {
    out.tools = tools;
    const choice = responsesToolChoice(req.tool_choice);
    if (choice !== undefined) out.tool_choice = choice;
  }
  const effort = req.reasoning?.effort;
  if (effort === 'low' || effort === 'medium' || effort === 'high') out.reasoning_effort = effort;
  return out;
}

function responsesToolChoice(choice: ResponsesRequest['tool_choice']): OpenAIToolChoice | undefined {
  if (choice === undefined) return undefined;
  if (typeof choice === 'string') return choice;
  if (choice.type === 'function' && choice.name) return { type: 'function', function: { name: choice.name } };
  return undefined;
}

function contentText(content: string | ResponsesInputContent[] | undefined): string {
  if (content === undefined) return '';
  if (typeof content === 'string') return content;
  return content
    .map((c) => (typeof (c as { text?: unknown }).text === 'string' ? (c as { text: string }).text : ''))
    .filter((t) => t !== '')
    .join('\n\n');
}

function userContent(content: string | ResponsesInputContent[]): string | OpenAIContentPart[] {
  if (typeof content === 'string') return content;
  const parts: OpenAIContentPart[] = [];
  for (const c of content) {
    if (c.type === 'input_image' && typeof (c as { image_url?: unknown }).image_url === 'string') {
      parts.push({ type: 'image_url', image_url: { url: (c as { image_url: string }).image_url } });
    } else if (typeof (c as { text?: unknown }).text === 'string') {
      parts.push({ type: 'text', text: (c as { text: string }).text });
    }
  }
  if (parts.every((p) => p.type === 'text')) return parts.map((p) => (p.type === 'text' ? p.text : '')).join('\n\n');
  return parts;
}

// ---------------- response: Chat -> Responses ----------------

interface OutputMessage {
  id: string;
  type: 'message';
  role: 'assistant';
  status: 'in_progress' | 'completed';
  content: Array<{ type: 'output_text'; text: string; annotations: unknown[] }>;
}

interface OutputFunctionCall {
  id: string;
  type: 'function_call';
  status: 'in_progress' | 'completed';
  call_id: string;
  name: string;
  arguments: string;
}

type OutputItem = OutputMessage | OutputFunctionCall;

function responseObject(
  id: string,
  model: string,
  status: 'in_progress' | 'completed' | 'failed',
  output: OutputItem[],
  usage?: { input: number; output: number },
): JsonObject {
  const obj: JsonObject = {
    id,
    object: 'response',
    created_at: Math.floor(Date.now() / 1000),
    status,
    model,
    output,
  };
  if (usage) {
    obj.usage = { input_tokens: usage.input, output_tokens: usage.output, total_tokens: usage.input + usage.output };
  }
  return obj;
}

function finalArguments(raw: string): string {
  const repaired = repairToolInput(raw);
  return repaired.ok ? JSON.stringify(repaired.value) : '{}';
}

export function chatToResponse(chat: OpenAIChatResponse, model: string, inputEstimate: number): JsonObject {
  const msg = chat.choices[0]?.message;
  const output: OutputItem[] = [];
  if (msg?.content) {
    output.push({
      id: makeId('msg'),
      type: 'message',
      role: 'assistant',
      status: 'completed',
      content: [{ type: 'output_text', text: msg.content, annotations: [] }],
    });
  }
  for (const call of msg?.tool_calls ?? []) {
    output.push({
      id: makeId('fc'),
      type: 'function_call',
      status: 'completed',
      call_id: call.id || makeId('call'),
      name: call.function.name,
      arguments: finalArguments(call.function.arguments),
    });
  }
  return responseObject(makeId('resp'), model, 'completed', output, {
    input: chat.usage?.prompt_tokens ?? inputEstimate,
    output: chat.usage?.completion_tokens ?? 0,
  });
}

export interface ResponsesEvent {
  event: string;
  data: JsonObject;
}

/** Chat chunks -> Responses SSE events. */
export class ResponsesStreamTranslator {
  private readonly id = makeId('resp');
  private seq = 0;
  private started = false;
  private finished = false;
  private readonly output: OutputItem[] = [];
  private message: { item: OutputMessage; index: number } | undefined;
  private readonly calls = new Map<number, { item: OutputFunctionCall; index: number; done: boolean }>();
  private inputTokens: number | undefined;
  private outputTokens: number | undefined;
  private chars = 0;

  constructor(
    private readonly model: string,
    private readonly inputEstimate: number,
  ) {}

  get hasStarted(): boolean {
    return this.started;
  }

  push(chunk: OpenAIChatChunk): ResponsesEvent[] {
    const out: ResponsesEvent[] = [];
    if (this.finished) return out;
    this.start(out);
    if (chunk.usage) {
      if (typeof chunk.usage.prompt_tokens === 'number') this.inputTokens = chunk.usage.prompt_tokens;
      if (typeof chunk.usage.completion_tokens === 'number') this.outputTokens = chunk.usage.completion_tokens;
    }
    const delta = chunk.choices?.[0]?.delta;
    if (!delta) return out;

    if (typeof delta.content === 'string' && delta.content.length > 0) {
      const m = this.ensureMessage(out);
      const part = m.item.content[0];
      if (part) part.text += delta.content;
      this.chars += delta.content.length;
      out.push(
        this.ev('response.output_text.delta', { item_id: m.item.id, output_index: m.index, content_index: 0, delta: delta.content }),
      );
    }

    delta.tool_calls?.forEach((tc, position) => {
      const key = typeof tc.index === 'number' ? tc.index : position;
      let call = this.calls.get(key);
      if (!call) {
        this.closeMessage(out);
        const item: OutputFunctionCall = {
          id: makeId('fc'),
          type: 'function_call',
          status: 'in_progress',
          call_id: tc.id || makeId('call'),
          name: tc.function?.name ?? '',
          arguments: '',
        };
        call = { item, index: this.output.length, done: false };
        this.output.push(item);
        this.calls.set(key, call);
        out.push(this.ev('response.output_item.added', { output_index: call.index, item: { ...item } }));
      } else if (!call.item.name && tc.function?.name) {
        call.item.name = tc.function.name;
      }
      const frag = tc.function?.arguments ?? '';
      if (frag) {
        call.item.arguments += frag;
        out.push(this.ev('response.function_call_arguments.delta', { item_id: call.item.id, output_index: call.index, delta: frag }));
      }
    });
    return out;
  }

  finish(): ResponsesEvent[] {
    const out: ResponsesEvent[] = [];
    if (this.finished) return out;
    this.start(out);
    this.closeMessage(out);
    for (const call of this.calls.values()) {
      if (call.done) continue;
      call.done = true;
      call.item.arguments = finalArguments(call.item.arguments);
      call.item.status = 'completed';
      out.push(
        this.ev('response.function_call_arguments.done', {
          item_id: call.item.id,
          output_index: call.index,
          arguments: call.item.arguments,
        }),
      );
      out.push(this.ev('response.output_item.done', { output_index: call.index, item: { ...call.item } }));
    }
    const usage = this.usage();
    out.push(this.ev('response.completed', { response: responseObject(this.id, this.model, 'completed', this.output, usage) }));
    this.finished = true;
    return out;
  }

  error(message: string): ResponsesEvent[] {
    this.finished = true;
    return [
      this.ev('error', { code: 'overloaded_error', message }),
      this.ev('response.failed', {
        response: { ...responseObject(this.id, this.model, 'failed', this.output), error: { code: 'server_error', message } },
      }),
    ];
  }

  usage(): { input: number; output: number } {
    return { input: this.inputTokens ?? this.inputEstimate, output: this.outputTokens ?? Math.ceil(this.chars / 3.5) };
  }

  private start(out: ResponsesEvent[]): void {
    if (this.started) return;
    this.started = true;
    const resp = responseObject(this.id, this.model, 'in_progress', []);
    out.push(this.ev('response.created', { response: resp }));
    out.push(this.ev('response.in_progress', { response: resp }));
  }

  private ensureMessage(out: ResponsesEvent[]): { item: OutputMessage; index: number } {
    if (this.message) return this.message;
    const item: OutputMessage = {
      id: makeId('msg'),
      type: 'message',
      role: 'assistant',
      status: 'in_progress',
      content: [{ type: 'output_text', text: '', annotations: [] }],
    };
    this.message = { item, index: this.output.length };
    this.output.push(item);
    out.push(this.ev('response.output_item.added', { output_index: this.message.index, item: { ...item, content: [] } }));
    out.push(
      this.ev('response.content_part.added', {
        item_id: item.id,
        output_index: this.message.index,
        content_index: 0,
        part: { type: 'output_text', text: '', annotations: [] },
      }),
    );
    return this.message;
  }

  private closeMessage(out: ResponsesEvent[]): void {
    const m = this.message;
    if (!m || m.item.status === 'completed') return;
    m.item.status = 'completed';
    const text = m.item.content[0]?.text ?? '';
    out.push(this.ev('response.output_text.done', { item_id: m.item.id, output_index: m.index, content_index: 0, text }));
    out.push(
      this.ev('response.content_part.done', {
        item_id: m.item.id,
        output_index: m.index,
        content_index: 0,
        part: { type: 'output_text', text, annotations: [] },
      }),
    );
    out.push(this.ev('response.output_item.done', { output_index: m.index, item: { ...m.item } }));
  }

  private ev(type: string, payload: JsonObject): ResponsesEvent {
    return { event: type, data: { type, sequence_number: this.seq++, ...payload } };
  }
}
