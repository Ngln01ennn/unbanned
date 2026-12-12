import { joinUrl, type TimedFetchOptions, timedFetch } from '../util/http.js';

export type Protocol = 'openai' | 'anthropic';

export interface UpstreamCall {
  response: Response;
  /** Clear timers once the body has been fully consumed. */
  done: () => void;
}

/** OpenAI Chat Completions upstream. */
export class OpenAICompatProvider {
  readonly protocol = 'openai' as const;

  constructor(
    readonly id: string,
    readonly baseUrl: string,
    private readonly apiKey: string,
  ) {}

  private headers(): Record<string, string> {
    return { 'content-type': 'application/json', authorization: `Bearer ${this.apiKey}` };
  }

  chat(body: unknown, opts: TimedFetchOptions): Promise<UpstreamCall> {
    return timedFetch(
      joinUrl(this.baseUrl, 'chat/completions'),
      { method: 'POST', headers: this.headers(), body: JSON.stringify(body) },
      opts,
    );
  }

  models(opts: TimedFetchOptions): Promise<UpstreamCall> {
    return timedFetch(joinUrl(this.baseUrl, 'models'), { method: 'GET', headers: this.headers() }, opts);
  }
}

/** Anthropic Messages upstream (OpenRouter /api, Ollama, LM Studio, Z.ai opt-in). */
export class AnthropicNativeProvider {
  readonly protocol = 'anthropic' as const;

  constructor(
    readonly id: string,
    readonly baseUrl: string,
    private readonly apiKey: string,
  ) {}

  messages(body: unknown, clientHeaders: Record<string, string>, opts: TimedFetchOptions): Promise<UpstreamCall> {
    const headers: Record<string, string> = {
      'content-type': 'application/json',
      authorization: `Bearer ${this.apiKey}`,
      'anthropic-version': clientHeaders['anthropic-version'] ?? '2023-06-01',
    };
    const beta = clientHeaders['anthropic-beta'];
    if (beta) headers['anthropic-beta'] = beta;
    return timedFetch(joinUrl(this.baseUrl, 'v1/messages'), { method: 'POST', headers, body: JSON.stringify(body) }, opts);
  }

  /** Cheap reachability probe for local runtimes. */
  async reachable(timeoutMs = 800): Promise<boolean> {
    try {
      const { response, done } = await timedFetch(this.baseUrl, { method: 'GET' }, { firstByteMs: timeoutMs, totalMs: timeoutMs * 2 });
      done();
      await response.body?.cancel();
      return true;
    } catch {
      return false;
    }
  }
}

/** Fill `{ACCOUNT_ID}`-style placeholders; undefined if a value is missing. */
export function resolveBaseUrl(template: string, vars: Record<string, string | undefined>): string | undefined {
  let missing = false;
  const url = template.replace(/\{([A-Z_]+)\}/g, (_m, name: string) => {
    const v = vars[name];
    if (!v) {
      missing = true;
      return '';
    }
    return encodeURIComponent(v);
  });
  return missing ? undefined : url;
}
