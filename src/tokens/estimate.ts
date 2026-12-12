import type { AnthropicRequest, OpenAIChatRequest } from '../types.js';

/** Heuristic, tokenizer-free estimate: chars / 3.5, plus per-message overhead. */
export const CHARS_PER_TOKEN = 3.5;
export const MESSAGE_OVERHEAD = 4;

export function estimateText(text: string): number {
  return Math.ceil(text.length / CHARS_PER_TOKEN);
}

function contentChars(content: unknown): number {
  if (typeof content === 'string') return content.length;
  if (Array.isArray(content)) {
    let n = 0;
    for (const part of content) {
      if (typeof part !== 'object' || part === null) continue;
      const p = part as Record<string, unknown>;
      if (typeof p.text === 'string') n += p.text.length;
      else if (p.type === 'image' || p.type === 'image_url' || p.type === 'input_image') n += 1600 * CHARS_PER_TOKEN;
      else if (p.type === 'tool_use') n += JSON.stringify(p.input ?? {}).length + String(p.name ?? '').length;
      else if (p.type === 'tool_result') n += contentChars(p.content);
      else if (typeof p.thinking === 'string') n += p.thinking.length;
    }
    return n;
  }
  return 0;
}

export function estimateAnthropicRequest(req: Pick<AnthropicRequest, 'system' | 'messages' | 'tools'>): number {
  let chars = 0;
  if (typeof req.system === 'string') chars += req.system.length;
  else if (Array.isArray(req.system)) for (const b of req.system) chars += b.text?.length ?? 0;
  let tokens = 0;
  for (const m of req.messages ?? []) {
    chars += contentChars(m.content);
    tokens += MESSAGE_OVERHEAD;
  }
  if (req.tools) chars += JSON.stringify(req.tools).length;
  return tokens + Math.ceil(chars / CHARS_PER_TOKEN);
}

export function estimateOpenAIRequest(req: Pick<OpenAIChatRequest, 'messages' | 'tools'>): number {
  let chars = 0;
  let tokens = 0;
  for (const m of req.messages ?? []) {
    chars += contentChars(m.content);
    if ('tool_calls' in m && m.tool_calls) chars += JSON.stringify(m.tool_calls).length;
    tokens += MESSAGE_OVERHEAD;
  }
  if (req.tools) chars += JSON.stringify(req.tools).length;
  return tokens + Math.ceil(chars / CHARS_PER_TOKEN);
}
