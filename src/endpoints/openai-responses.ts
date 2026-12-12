import type { ServerResponse } from 'node:http';
import type { App } from '../app.js';
import { classifyThrown } from '../routing/failure.js';
import type { AttemptContext, AttemptResult, Route } from '../routing/router.js';
import { resolveModel } from '../routing/tiers.js';
import { estimateOpenAIRequest } from '../tokens/estimate.js';
import { chatToResponse, ResponsesStreamTranslator, responsesToChat } from '../translate/responses-bridge.js';
import type { ResponsesRequest } from '../types.js';
import { sendJson } from '../util/http.js';
import { SseWriter } from '../util/sse.js';
import { noRoutesMessage } from './anthropic-messages.js';
import { sendOpenAIError, sendRunFailure } from './openai-chat.js';
import { callChat, clientAbortSignal, midStreamFailure, prepareChatForRoute } from './upstream.js';

type Delivered = { inputTokens: number; outputTokens: number; json?: unknown };

export async function handleResponses(app: App, body: unknown, res: ServerResponse): Promise<void> {
  if (typeof body !== 'object' || body === null || !('input' in body)) {
    sendOpenAIError(res, 400, 'invalid_request_error', 'input: field required');
    return;
  }
  const req = body as ResponsesRequest;
  const chatReq = responsesToChat(req);
  const resolution = resolveModel(req.model, app.registry);
  const inputTokens = estimateOpenAIRequest(chatReq);
  const plan = app.router.plan(resolution, 'openai', { toolCount: chatReq.tools?.length ?? 0, inputTokens });
  if (plan.routes.length === 0) {
    sendOpenAIError(res, 503, 'server_error', noRoutesMessage(resolution.requested));
    return;
  }
  const abort = clientAbortSignal(res);
  const model = req.model ?? plan.tier ?? 'unbanned';

  const attempt = async (route: Route, ctx: AttemptContext): Promise<AttemptResult<Delivered>> => {
    const chat = prepareChatForRoute(app, chatReq, route, ctx.safeMode);
    const result = await callChat(app, route, chat, abort.signal);
    if (!result.ok) return result;
    if (result.value.kind === 'json') {
      const json = chatToResponse(result.value.json, model, inputTokens);
      const usage = json.usage as { input_tokens: number; output_tokens: number };
      return { ok: true, value: { inputTokens: usage.input_tokens, outputTokens: usage.output_tokens, json } };
    }
    const { first, rest, done } = result.value.stream;
    const translator = new ResponsesStreamTranslator(model, inputTokens);
    const writer = new SseWriter(res, { pingMs: 0 });
    writer.open();
    const write = (events: ReturnType<ResponsesStreamTranslator['push']>) => {
      for (const e of events) writer.write(e.event, e.data);
    };
    try {
      if (first) write(translator.push(first));
      for await (const chunk of rest) {
        if (chunk.error) {
          const failure = midStreamFailure(route, chunk.error);
          write(translator.error(failure.message));
          writer.end();
          return { ok: false, failure, committed: true };
        }
        write(translator.push(chunk));
      }
      write(translator.finish());
      writer.end();
      const u = translator.usage();
      return { ok: true, value: { inputTokens: u.input, outputTokens: u.output } };
    } catch (err) {
      const failure = classifyThrown(route.provider, err);
      write(translator.error(failure.message));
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
