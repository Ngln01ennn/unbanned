import type {
  AnthropicResponse,
  AnthropicStopReason,
  AnthropicTextBlock,
  AnthropicThinkingBlock,
  AnthropicToolUseBlock,
  OpenAIChatResponse,
} from '../types.js';
import { makeId } from '../util/ids.js';
import { repairToolInput } from './tool-json-repair.js';

export interface FinishMapping {
  stopReason: AnthropicStopReason;
  warning?: string;
}

export function mapFinishReason(reason: string | null | undefined): FinishMapping {
  switch (reason) {
    case 'tool_calls':
    case 'function_call':
      return { stopReason: 'tool_use' };
    case 'length':
      return { stopReason: 'max_tokens' };
    case 'content_filter':
      return { stopReason: 'end_turn', warning: 'upstream stopped with content_filter' };
    default:
      return { stopReason: 'end_turn' };
  }
}

export function malformedToolText(name: string): string {
  return `[unbanned] The model produced a malformed call to tool "${name}" (arguments were not valid JSON and could not be repaired). The call was not executed. Please retry.`;
}

export interface ToAnthropicOptions {
  /** Model name echoed to the client (usually the requested alias). */
  model: string;
  inputTokensEstimate: number;
  showThinking: boolean;
  onWarning?: (message: string) => void;
}

export function toAnthropicResponse(chat: OpenAIChatResponse, opts: ToAnthropicOptions): AnthropicResponse {
  const choice = chat.choices[0];
  const message = choice?.message ?? {};
  const content: Array<AnthropicTextBlock | AnthropicToolUseBlock | AnthropicThinkingBlock> = [];

  const reasoning = message.reasoning_content ?? message.reasoning;
  if (opts.showThinking && reasoning) content.push({ type: 'thinking', thinking: reasoning, signature: '' });
  if (message.content) content.push({ type: 'text', text: message.content });

  let malformed = false;
  for (const call of message.tool_calls ?? []) {
    const repaired = repairToolInput(call.function?.arguments ?? '');
    if (repaired.ok) {
      content.push({
        type: 'tool_use',
        id: call.id || makeId('toolu'),
        name: call.function.name,
        input: repaired.value,
      });
    } else {
      malformed = true;
      content.push({ type: 'text', text: malformedToolText(call.function?.name ?? 'unknown') });
    }
  }

  const mapped = mapFinishReason(choice?.finish_reason);
  if (mapped.warning) opts.onWarning?.(mapped.warning);
  let stopReason = mapped.stopReason;
  const hasToolUse = content.some((b) => b.type === 'tool_use');
  if (malformed && !hasToolUse) stopReason = 'end_turn';
  else if (hasToolUse) stopReason = 'tool_use';
  else if (stopReason === 'tool_use') stopReason = 'end_turn';

  if (content.length === 0) content.push({ type: 'text', text: '' });

  return {
    id: makeId('msg'),
    type: 'message',
    role: 'assistant',
    model: opts.model,
    content,
    stop_reason: stopReason,
    stop_sequence: null,
    usage: {
      input_tokens: chat.usage?.prompt_tokens ?? opts.inputTokensEstimate,
      output_tokens: chat.usage?.completion_tokens ?? 0,
    },
  };
}
