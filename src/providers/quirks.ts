import type { SchemaMode } from '../translate/schema-sanitizer.js';
import type { OpenAIChatRequest } from '../types.js';

/**
 * Per-provider request quirks. Only documented behaviour lives here; anything
 * else is left to the doctor probes and the 400 "safe mode" retry.
 */
export interface ProviderQuirks {
  schemaMode: SchemaMode;
  /** Top-level request fields the provider rejects. */
  stripFields: readonly string[];
  /** Strip `name` from messages. */
  stripMessageName: boolean;
  /** Provider rejects system messages after the first turn. */
  noLateSystem: boolean;
  /** stream_options.include_usage is supported. */
  streamUsage: boolean;
  /** Provider estimates TPM from max_tokens, so always send a clamped value. */
  clampMaxTokens: boolean;
  /** Error codes in the body that mean "rate limited" (treated like 429). */
  rateLimitCodes: readonly string[];
  /** Model accepts image input. */
  vision: (model: string) => boolean;
  /** Model accepts reasoning_effort. */
  reasoningEffort: (model: string) => boolean;
}

const NONE = (_m: string) => false;

const DEFAULT: ProviderQuirks = {
  schemaMode: 'default',
  stripFields: [],
  stripMessageName: false,
  noLateSystem: false,
  streamUsage: true,
  clampMaxTokens: false,
  rateLimitCodes: [],
  vision: NONE,
  reasoningEffort: NONE,
};

const QUIRKS: Record<string, Partial<ProviderQuirks>> = {
  // Gemini OpenAI-compat: strict schema subset; reasoning_effort maps to thinking level.
  gemini: { schemaMode: 'gemini', vision: () => true, reasoningEffort: () => true },
  // Groq returns 400 for some OpenAI fields (docs/openai).
  groq: {
    stripFields: ['logprobs', 'top_logprobs', 'logit_bias', 'n', 'service_tier', 'store', 'metadata'],
    stripMessageName: true,
    reasoningEffort: (m) => m.startsWith('openai/gpt-oss'),
  },
  // Cerebras estimates TPM from max_tokens.
  cerebras: { clampMaxTokens: true },
  // Z.ai: error code 1302 = rate limited.
  zai: { rateLimitCodes: ['1302'] },
};

export function quirksFor(providerId: string): ProviderQuirks {
  return { ...DEFAULT, ...(QUIRKS[providerId] ?? {}) };
}

/** Apply field stripping and max_tokens clamping to an outgoing chat request. */
export function applyQuirks(req: OpenAIChatRequest, q: ProviderQuirks, maxTokensCap: number): OpenAIChatRequest {
  const out: OpenAIChatRequest = { ...req };
  for (const field of q.stripFields) delete out[field];
  if (q.stripMessageName) {
    out.messages = out.messages.map((m) => {
      if (!('name' in m)) return m;
      const { name: _drop, ...rest } = m as typeof m & { name?: string };
      return rest as typeof m;
    });
  }
  if (!q.streamUsage) delete out.stream_options;
  const requested = out.max_tokens ?? out.max_completion_tokens;
  if (typeof requested === 'number' || q.clampMaxTokens) {
    out.max_tokens = Math.min(requested ?? maxTokensCap, maxTokensCap);
    delete out.max_completion_tokens;
  }
  return out;
}
