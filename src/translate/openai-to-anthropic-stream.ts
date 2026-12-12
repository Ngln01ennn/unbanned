import type { AnthropicEvent, AnthropicStopReason, OpenAIChatChunk, OpenAIToolCallDelta } from '../types.js';
import { makeId } from '../util/ids.js';
import { malformedToolText, mapFinishReason } from './openai-to-anthropic.js';
import { repairToolInput } from './tool-json-repair.js';

export interface StreamTranslatorOptions {
  /** Model name echoed to the client. */
  model: string;
  inputTokensEstimate: number;
  /** Stream input_json_delta fragments live (provider has reliable tool JSON). */
  reliableToolJson: boolean;
  showThinking: boolean;
  onWarning?: (message: string) => void;
}

interface ToolState {
  id: string;
  name: string;
  args: string;
  /** Anthropic block index once started; undefined while buffered. */
  blockIndex: number | undefined;
  closed: boolean;
}

type OpenBlock = { kind: 'text' | 'thinking'; index: number } | { kind: 'tool'; index: number; key: number };

export interface StreamResult {
  stopReason: AnthropicStopReason;
  inputTokens: number;
  outputTokens: number;
}

/**
 * Stateful OpenAI chat-chunk -> Anthropic SSE translator.
 * Text events are emitted immediately. Tool arguments are streamed live only
 * for reliable providers; otherwise each tool block is emitted whole, with
 * repaired JSON, when the call is complete.
 */
export class AnthropicStreamTranslator {
  private started = false;
  private finished = false;
  private nextIndex = 0;
  private open: OpenBlock | undefined;
  private readonly tools = new Map<number, ToolState>();
  private readonly toolOrder: number[] = [];
  private finishReason: string | null | undefined;
  private inputTokens: number | undefined;
  private outputTokens: number | undefined;
  private emittedChars = 0;
  private malformed = false;
  private emittedToolUse = false;

  constructor(private readonly opts: StreamTranslatorOptions) {}

  get hasStarted(): boolean {
    return this.started;
  }

  push(chunk: OpenAIChatChunk): AnthropicEvent[] {
    const out: AnthropicEvent[] = [];
    if (this.finished) return out;
    if (chunk.usage) {
      if (typeof chunk.usage.prompt_tokens === 'number') this.inputTokens = chunk.usage.prompt_tokens;
      if (typeof chunk.usage.completion_tokens === 'number') this.outputTokens = chunk.usage.completion_tokens;
    }
    this.ensureStarted(out);

    const choice = chunk.choices?.[0];
    if (!choice) return out;
    const delta = choice.delta ?? {};

    const reasoning = delta.reasoning_content ?? delta.reasoning;
    if (reasoning && this.opts.showThinking) {
      this.openSimple('thinking', out);
      out.push(this.delta({ type: 'thinking_delta', thinking: reasoning }));
      this.emittedChars += reasoning.length;
    }

    if (typeof delta.content === 'string' && delta.content.length > 0) {
      this.openSimple('text', out);
      out.push(this.delta({ type: 'text_delta', text: delta.content }));
      this.emittedChars += delta.content.length;
    }

    if (delta.tool_calls) {
      delta.tool_calls.forEach((tc, position) => {
        this.toolDelta(tc, position, out);
      });
    }

    if (choice.finish_reason) this.finishReason = choice.finish_reason;
    return out;
  }

  /** Upstream ended normally: close blocks, emit message_delta + message_stop. */
  finish(): AnthropicEvent[] {
    const out: AnthropicEvent[] = [];
    if (this.finished) return out;
    this.ensureStarted(out);
    this.closeOpen(out);
    for (const key of this.toolOrder) {
      const tool = this.tools.get(key);
      if (tool && !tool.closed) this.closeTool(key, tool, out);
    }
    if (this.malformed) {
      // Explain the dropped call instead of handing over invalid JSON.
      this.closeOpen(out);
      this.openSimple('text', out);
      out.push(this.delta({ type: 'text_delta', text: this.explanation }));
      this.closeOpen(out);
    }

    const mapped = mapFinishReason(this.finishReason);
    if (mapped.warning) this.opts.onWarning?.(mapped.warning);
    let stopReason = mapped.stopReason;
    if (this.emittedToolUse) stopReason = 'tool_use';
    else if (stopReason === 'tool_use') stopReason = 'end_turn';

    out.push({
      event: 'message_delta',
      data: {
        type: 'message_delta',
        delta: { stop_reason: stopReason, stop_sequence: null },
        usage: { output_tokens: this.result().outputTokens },
      },
    });
    out.push({ event: 'message_stop', data: { type: 'message_stop' } });
    this.finished = true;
    this.lastStop = stopReason;
    return out;
  }

  /** Mid-stream upstream failure. */
  error(message: string): AnthropicEvent[] {
    this.finished = true;
    return [{ event: 'error', data: { type: 'error', error: { type: 'overloaded_error', message } } }];
  }

  private lastStop: AnthropicStopReason = 'end_turn';

  result(): StreamResult {
    return {
      stopReason: this.lastStop,
      inputTokens: this.inputTokens ?? this.opts.inputTokensEstimate,
      outputTokens: this.outputTokens ?? Math.ceil(this.emittedChars / 3.5),
    };
  }

  // ---- internals ----

  private ensureStarted(out: AnthropicEvent[]): void {
    if (this.started) return;
    this.started = true;
    out.push({
      event: 'message_start',
      data: {
        type: 'message_start',
        message: {
          id: makeId('msg'),
          type: 'message',
          role: 'assistant',
          model: this.opts.model,
          content: [],
          stop_reason: null,
          stop_sequence: null,
          usage: { input_tokens: this.inputTokens ?? this.opts.inputTokensEstimate, output_tokens: 0 },
        },
      },
    });
  }

  private openSimple(kind: 'text' | 'thinking', out: AnthropicEvent[]): void {
    if (this.open?.kind === kind) return;
    this.closeOpen(out);
    const index = this.nextIndex++;
    this.open = { kind, index };
    const block = kind === 'text' ? { type: 'text', text: '' } : { type: 'thinking', thinking: '', signature: '' };
    out.push({ event: 'content_block_start', data: { type: 'content_block_start', index, content_block: block } });
  }

  /** Explanation text for tool calls that could not be repaired. */
  private explanation = '';

  private delta(delta: Record<string, unknown>): AnthropicEvent {
    const index = this.open?.index ?? 0;
    return { event: 'content_block_delta', data: { type: 'content_block_delta', index, delta } };
  }

  private closeOpen(out: AnthropicEvent[]): void {
    if (!this.open) return;
    const open = this.open;
    if (open.kind === 'tool') {
      const tool = this.tools.get(open.key);
      if (tool && !tool.closed) {
        this.closeTool(open.key, tool, out);
        return;
      }
    }
    out.push({ event: 'content_block_stop', data: { type: 'content_block_stop', index: open.index } });
    this.open = undefined;
  }

  private toolDelta(tc: OpenAIToolCallDelta, position: number, out: AnthropicEvent[]): void {
    const key = this.toolKey(tc, position);
    let tool = this.tools.get(key);
    if (!tool) {
      // A new tool call closes whatever block is open.
      if (this.open) this.closeOpen(out);
      tool = { id: tc.id || makeId('toolu'), name: '', args: '', blockIndex: undefined, closed: false };
      this.tools.set(key, tool);
      this.toolOrder.push(key);
    }
    if (tool.closed) return;
    const name = tc.function?.name;
    if (name && tool.name !== name) {
      // Some providers repeat the name on every chunk; only take the first.
      if (tool.name === '') tool.name = name;
    }
    const fragment = tc.function?.arguments ?? '';

    if (this.opts.reliableToolJson) {
      if (tool.blockIndex === undefined && tool.name) this.startTool(key, tool, out);
      if (tool.blockIndex === undefined) {
        tool.args += fragment;
        return;
      }
      if (fragment) {
        tool.args += fragment;
        out.push({
          event: 'content_block_delta',
          data: { type: 'content_block_delta', index: tool.blockIndex, delta: { type: 'input_json_delta', partial_json: fragment } },
        });
      }
      return;
    }
    tool.args += fragment;
  }

  private toolKey(tc: OpenAIToolCallDelta, position: number): number {
    if (typeof tc.index === 'number') return tc.index;
    if (tc.id) {
      for (const [k, t] of this.tools) if (t.id === tc.id) return k;
      return this.tools.size;
    }
    return position;
  }

  private startTool(key: number, tool: ToolState, out: AnthropicEvent[]): void {
    if (this.open) this.closeOpen(out);
    const index = this.nextIndex++;
    tool.blockIndex = index;
    this.open = { kind: 'tool', index, key };
    out.push({
      event: 'content_block_start',
      data: { type: 'content_block_start', index, content_block: { type: 'tool_use', id: tool.id, name: tool.name, input: {} } },
    });
    if (tool.args) {
      out.push({
        event: 'content_block_delta',
        data: { type: 'content_block_delta', index, delta: { type: 'input_json_delta', partial_json: tool.args } },
      });
    }
  }

  private closeTool(key: number, tool: ToolState, out: AnthropicEvent[]): void {
    tool.closed = true;
    if (this.opts.reliableToolJson && tool.blockIndex !== undefined) {
      out.push({ event: 'content_block_stop', data: { type: 'content_block_stop', index: tool.blockIndex } });
      this.emittedToolUse = true;
      if (this.open?.kind === 'tool' && this.open.key === key) this.open = undefined;
      return;
    }
    // Buffered mode: validate/repair, then emit the whole block at once.
    const repaired = repairToolInput(tool.args);
    if (!repaired.ok || !tool.name) {
      this.malformed = true;
      this.explanation += (this.explanation ? '\n' : '') + malformedToolText(tool.name || 'unknown');
      if (this.open?.kind === 'tool' && this.open.key === key) this.open = undefined;
      return;
    }
    if (this.open && !(this.open.kind === 'tool' && this.open.key === key)) this.closeOpen(out);
    const index = this.nextIndex++;
    tool.blockIndex = index;
    out.push({
      event: 'content_block_start',
      data: { type: 'content_block_start', index, content_block: { type: 'tool_use', id: tool.id, name: tool.name, input: {} } },
    });
    out.push({
      event: 'content_block_delta',
      data: { type: 'content_block_delta', index, delta: { type: 'input_json_delta', partial_json: JSON.stringify(repaired.value) } },
    });
    out.push({ event: 'content_block_stop', data: { type: 'content_block_stop', index } });
    this.emittedToolUse = true;
    this.open = undefined;
  }
}
