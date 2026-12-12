import type { App } from '../app.js';
import { applyQuirks, quirksFor } from '../providers/quirks.js';
import { classifyHttpFailure, classifyStreamError, classifyThrown, type Failure } from '../routing/failure.js';
import type { AttemptResult, Route } from '../routing/router.js';
import { IMAGE_OMITTED } from '../translate/anthropic-to-openai.js';
import { sanitizeSchema } from '../translate/schema-sanitizer.js';
import type { OpenAIChatChunk, OpenAIChatRequest, OpenAIChatResponse, OpenAIMessage } from '../types.js';
import type { TimedFetchOptions } from '../util/http.js';
import { readSse, type SseMessage } from '../util/sse.js';

export function fetchOptions(app: App, signal?: AbortSignal): TimedFetchOptions {
  return {
    firstByteMs: app.config.firstByteTimeoutMs,
    totalMs: app.config.totalTimeoutMs,
    ...(signal ? { signal } : {}),
  };
}

/** Adapt an OpenAI chat request (from any client) to one route. */
export function prepareChatForRoute(app: App, chat: OpenAIChatRequest, route: Route, safeMode: boolean): OpenAIChatRequest {
  const q = quirksFor(route.provider);
  const vision = q.vision(route.model) && !safeMode;
  const out: OpenAIChatRequest = { ...chat, model: route.model };
  out.messages = chat.messages.map((m) => (vision ? m : stripImages(m)));
  if (chat.tools) {
    out.tools = chat.tools.map((t) => ({
      type: 'function',
      function: {
        ...t.function,
        parameters: sanitizeSchema(t.function.parameters ?? {}, { mode: q.schemaMode, safe: safeMode }),
      },
    }));
    for (const t of out.tools) delete t.function.strict;
  }
  if (out.reasoning_effort && !q.reasoningEffort(route.model)) delete out.reasoning_effort;
  if (out.stream && q.streamUsage) out.stream_options = { include_usage: true };
  return applyQuirks(out, q, app.config.maxOutputTokens);
}

function stripImages(m: OpenAIMessage): OpenAIMessage {
  if (m.role !== 'user' || typeof m.content === 'string') return m;
  const text = m.content.map((p) => (p.type === 'text' ? p.text : IMAGE_OMITTED)).join('\n\n');
  return { role: 'user', content: text };
}

export interface ChatStream {
  /** First chunk (already read, so failures before commit can fail over). */
  first: OpenAIChatChunk | undefined;
  rest: AsyncGenerator<OpenAIChatChunk>;
  done: () => void;
}

export type ChatCall = { kind: 'json'; json: OpenAIChatResponse } | { kind: 'stream'; stream: ChatStream };

async function* chunksFrom(messages: AsyncGenerator<SseMessage>): AsyncGenerator<OpenAIChatChunk> {
  for await (const m of messages) {
    const data = m.data.trim();
    if (data === '[DONE]') return;
    if (data === '') continue;
    try {
      yield JSON.parse(data) as OpenAIChatChunk;
    } catch {
      // ignore keep-alive garbage
    }
  }
}

/** POST chat/completions to one route. Stream calls return after the first chunk. */
export async function callChat(app: App, route: Route, body: OpenAIChatRequest, signal?: AbortSignal): Promise<AttemptResult<ChatCall>> {
  const provider = app.openai(route.provider);
  if (!provider) return { ok: false, failure: { kind: 'auth', message: `${route.provider}: no key or base URL` } };
  const q = quirksFor(route.provider);
  let call: Awaited<ReturnType<typeof provider.chat>>;
  try {
    call = await provider.chat(body, fetchOptions(app, signal));
  } catch (err) {
    return { ok: false, failure: classifyThrown(route.provider, err) };
  }
  const { response, done } = call;
  app.health.ingestHeaders(route.buckets, response.headers, route.key);

  if (!response.ok) {
    const text = await response.text().catch(() => '');
    done();
    return { ok: false, failure: classifyHttpFailure(route.provider, response.status, response.headers, text, q) };
  }

  if (!body.stream) {
    try {
      const json = (await response.json()) as OpenAIChatResponse & { error?: unknown };
      done();
      if (json.error) return { ok: false, failure: classifyStreamError(route.provider, json.error, q) };
      if (!Array.isArray(json.choices))
        return { ok: false, failure: { kind: 'server', message: `${route.provider}: no choices in response` } };
      return { ok: true, value: { kind: 'json', json } };
    } catch (err) {
      done();
      return { ok: false, failure: classifyThrown(route.provider, err) };
    }
  }

  if (!response.body) {
    done();
    return { ok: false, failure: { kind: 'server', message: `${route.provider}: empty stream body` } };
  }
  const rest = chunksFrom(readSse(response.body));
  let first: OpenAIChatChunk | undefined;
  try {
    const r = await rest.next();
    first = r.done ? undefined : r.value;
  } catch (err) {
    done();
    return { ok: false, failure: classifyThrown(route.provider, err) };
  }
  if (first?.error) {
    done();
    await rest.return(undefined);
    return { ok: false, failure: classifyStreamError(route.provider, first.error, q) };
  }
  return { ok: true, value: { kind: 'stream', stream: { first, rest, done } } };
}

/** Failure for an error object seen mid-stream. */
export function midStreamFailure(route: Route, error: unknown): Failure {
  return classifyStreamError(route.provider, error, quirksFor(route.provider));
}

/** Abort upstream work when the client disconnects. */
export function clientAbortSignal(res: import('node:http').ServerResponse): AbortController {
  const controller = new AbortController();
  res.on('close', () => {
    if (!res.writableFinished) controller.abort();
  });
  return controller;
}
