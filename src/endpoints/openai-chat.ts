import type { ServerResponse } from 'node:http';
import type { App } from '../app.js';
import { classifyThrown } from '../routing/failure.js';
import type { AttemptContext, AttemptResult, Route, RunOutcome } from '../routing/router.js';
import { resolveModel } from '../routing/tiers.js';
import { estimateOpenAIRequest } from '../tokens/estimate.js';
import { isResponsesShaped } from '../translate/responses-bridge.js';
import type { OpenAIChatRequest } from '../types.js';
import { sendJson } from '../util/http.js';
import { SseWriter } from '../util/sse.js';
import { noRoutesMessage } from './anthropic-messages.js';
import { handleResponses } from './openai-responses.js';
import { callChat, clientAbortSignal, midStreamFailure, prepareChatForRoute } from './upstream.js';

export function sendOpenAIError(res: ServerResponse, status: number, type: string, message: string, retryAfterSec?: number): void {
  const headers: Record<string, string> = {};
  if (retryAfterSec !== undefined) headers['retry-after'] = String(retryAfterSec);
  sendJson(res, status, { error: { message, type, code: type } }, headers);
}

/** Map a failed run to an OpenAI-style error response. */
export function sendRunFailure(res: ServerResponse, outcome: Extract<RunOutcome<unknown>, { ok: false; committed: false }>): void {
  const last = outcome.lastFailure;
  if (last && (last.kind === 'schema' || last.kind === 'client')) {
    sendOpenAIError(res, 400, 'invalid_request_error', `upstream rejected the request: ${last.message}`);
    return;
  }
  sendOpenAIError(
    res,
    503,
    'server_error',
    `unbanned: all free routes are cooling down or failed${last ? `; last: ${last.message}` : ''}`,
    outcome.retryAfterSec,
  );
}

type Delivered = { inputTokens: number; outputTokens: number; json?: unknown };

export async function handleChat(app: App, body: unknown, res: ServerResponse): Promise<void> {
  // Cursor agent mode sends Responses-shaped bodies to the chat URL.
  if (isResponsesShaped(body)) return handleResponses(app, body, res);
  if (typeof body !== 'object' || body === null || !Array.isArray((body as { messages?: unknown }).messages)) {
    sendOpenAIError(res, 400, 'invalid_request_error', 'messages: field required (array)');
    return;
  }
  const req = body as OpenAIChatRequest;
  const resolution = resolveModel(req.model, app.registry);
  const inputTokens = estimateOpenAIRequest(req);
  const plan = app.router.plan(resolution, 'openai', { toolCount: req.tools?.length ?? 0, inputTokens });
  if (plan.routes.length === 0) {
    sendOpenAIError(res, 503, 'server_error', noRoutesMessage(resolution.requested));
    return;
  }
  const abort = clientAbortSignal(res);
  const model = req.model ?? plan.tier ?? 'unbanned';

  const attempt = async (route: Route, ctx: AttemptContext): Promise<AttemptResult<Delivered>> => {
    const chat = prepareChatForRoute(app, req, route, ctx.safeMode);
    const result = await callChat(app, route, chat, abort.signal);
    if (!result.ok) return result;
    if (result.value.kind === 'json') {
      const json = { ...result.value.json, model };
      return {
        ok: true,
        value: { inputTokens: json.usage?.prompt_tokens ?? inputTokens, outputTokens: json.usage?.completion_tokens ?? 0, json },
      };
    }
    const { first, rest, done } = result.value.stream;
    const writer = new SseWriter(res, { pingMs: 0 });
    writer.open();
    let usageIn = inputTokens;
    let usageOut = 0;
    let chars = 0;
    try {
      const forward = (chunk: typeof first) => {
        if (!chunk) return;
        if (chunk.usage?.prompt_tokens) usageIn = chunk.usage.prompt_tokens;
        if (chunk.usage?.completion_tokens) usageOut = chunk.usage.completion_tokens;
        chars += chunk.choices?.[0]?.delta?.content?.length ?? 0;
        writer.write(undefined, { ...chunk, model });
      };
      forward(first);
      for await (const chunk of rest) {
        if (chunk.error) {
          const failure = midStreamFailure(route, chunk.error);
          writer.write(undefined, { error: { message: failure.message, type: 'server_error' } });
          writer.end();
          return { ok: false, failure, committed: true };
        }
        forward(chunk);
      }
      writer.writeRaw('data: [DONE]\n\n');
      writer.end();
      return { ok: true, value: { inputTokens: usageIn, outputTokens: usageOut || Math.ceil(chars / 3.5) } };
    } catch (err) {
      const failure = classifyThrown(route.provider, err);
      writer.write(undefined, { error: { message: failure.message, type: 'server_error' } });
      writer.end();
      return { ok: false, failure, committed: true };
    } finally {
      done();
    }
  };

  const outcome = await app.router.run(plan, inputTokens, attempt);
  if (outcome.ok) {
    app.recordSuccess(outcome.route, plan.slot, outcome.value.inputTokens, outcome.value.outputTokens);
    if (!req.stream && !res.headersSent) sendJson(res, 200, outcome.value.json);
    return;
  }
  if (!outcome.committed) sendRunFailure(res, outcome);
}
