import type { ServerResponse } from 'node:http';
import type { App } from '../app.js';
import { quirksFor } from '../providers/quirks.js';
import { classifyHttpFailure, classifyThrown, type Failure } from '../routing/failure.js';
import type { AttemptContext, AttemptResult, Plan, Route, RunOutcome } from '../routing/router.js';
import { resolveModel } from '../routing/tiers.js';
import { estimateAnthropicRequest } from '../tokens/estimate.js';
import { isClientTool, toOpenAIRequest } from '../translate/anthropic-to-openai.js';
import { toAnthropicResponse } from '../translate/openai-to-anthropic.js';
import { AnthropicStreamTranslator } from '../translate/openai-to-anthropic-stream.js';
import type { AnthropicRequest, AnthropicResponse } from '../types.js';
import { sendJson } from '../util/http.js';
import { log } from '../util/log.js';
import { readSse, SseWriter } from '../util/sse.js';
import { callChat, clientAbortSignal, fetchOptions, midStreamFailure } from './upstream.js';

const PING = 'event: ping\ndata: {"type":"ping"}\n\n';
const PING_MS = 12_000;

export interface AnthropicErrorOptions {
  retryAfterSec?: number;
  shouldRetry: boolean;
}

export function sendAnthropicError(res: ServerResponse, status: number, type: string, message: string, opts: AnthropicErrorOptions): void {
  const headers: Record<string, string> = { 'x-should-retry': String(opts.shouldRetry) };
  if (opts.retryAfterSec !== undefined) headers['retry-after'] = String(opts.retryAfterSec);
  sendJson(res, status, { type: 'error', error: { type, message } }, headers);
}

function validate(body: unknown): body is AnthropicRequest {
  return typeof body === 'object' && body !== null && Array.isArray((body as { messages?: unknown }).messages);
}

type Delivered = { inputTokens: number; outputTokens: number; json?: AnthropicResponse | unknown };

export async function handleMessages(app: App, body: unknown, res: ServerResponse, clientHeaders: Record<string, string>): Promise<void> {
  if (!validate(body)) {
    sendAnthropicError(res, 400, 'invalid_request_error', 'messages: field required (array)', { shouldRetry: false });
    return;
  }
  const req = body;
  const resolution = resolveModel(req.model, app.registry);
  const inputTokens = estimateAnthropicRequest(req);
  const toolCount = (req.tools ?? []).filter(isClientTool).length;
  const plan = app.router.plan(resolution, 'anthropic', { toolCount, inputTokens });
  if (plan.routes.length === 0) {
    sendAnthropicError(res, 503, 'api_error', noRoutesMessage(resolution.requested), { shouldRetry: false });
    return;
  }
  const abort = clientAbortSignal(res);
  const attempt = (route: Route, ctx: AttemptContext): Promise<AttemptResult<Delivered>> =>
    route.protocol === 'anthropic'
      ? nativeAttempt(app, req, route, plan, res, clientHeaders, abort.signal, inputTokens)
      : translatedAttempt(app, req, route, plan, ctx, res, abort.signal, inputTokens);

  const outcome = await app.router.run(plan, inputTokens, attempt);
  finishOutcome(app, plan, outcome, res, req.stream === true);
}

function finishOutcome(app: App, plan: Plan, outcome: RunOutcome<Delivered>, res: ServerResponse, stream: boolean): void {
  if (outcome.ok) {
    app.recordSuccess(outcome.route, plan.slot, outcome.value.inputTokens, outcome.value.outputTokens);
    if (!stream && !res.headersSent) sendJson(res, 200, outcome.value.json);
    return;
  }
  if (outcome.committed) return; // error event already written
  const last = outcome.lastFailure;
  if (last && (last.kind === 'schema' || last.kind === 'client')) {
    sendAnthropicError(res, 400, 'invalid_request_error', `upstream rejected the request: ${last.message}`, { shouldRetry: false });
    return;
  }
  sendAnthropicError(
    res,
    529,
    'overloaded_error',
    `unbanned: all free routes are cooling down or failed (${outcome.tried} tried)${last ? `; last: ${last.message}` : ''}`,
    { shouldRetry: true, retryAfterSec: outcome.retryAfterSec },
  );
}

export function noRoutesMessage(model: string): string {
  return `unbanned: no usable route for model "${model}". Add provider keys with \`unbanned setup\` and check \`unbanned doctor\`.`;
}

// ---------- OpenAI-compatible upstream (translated) ----------

async function translatedAttempt(
  app: App,
  req: AnthropicRequest,
  route: Route,
  plan: Plan,
  ctx: AttemptContext,
  res: ServerResponse,
  signal: AbortSignal,
  inputEstimate: number,
): Promise<AttemptResult<Delivered>> {
  const q = quirksFor(route.provider);
  const chat = toOpenAIRequest(req, {
    model: route.model,
    maxTokensCap: app.config.maxOutputTokens,
    vision: q.vision(route.model),
    noLateSystem: q.noLateSystem,
    reasoningEffort: q.reasoningEffort(route.model),
    streamUsage: q.streamUsage,
    schemaMode: q.schemaMode,
    safeMode: ctx.safeMode,
  });
  const result = await callChat(app, route, chat, signal);
  if (!result.ok) return result;
  const onWarning = (m: string) => log.warn(`${route.provider}/${route.model}: ${m}`);
  const model = req.model ?? plan.tier ?? route.model;

  if (result.value.kind === 'json') {
    const json = toAnthropicResponse(result.value.json, {
      model,
      inputTokensEstimate: inputEstimate,
      showThinking: app.config.showThinking,
      onWarning,
    });
    return { ok: true, value: { inputTokens: json.usage.input_tokens, outputTokens: json.usage.output_tokens, json } };
  }

  const { first, rest, done } = result.value.stream;
  const translator = new AnthropicStreamTranslator({
    model,
    inputTokensEstimate: inputEstimate,
    reliableToolJson: app.config.reliableToolJson.includes(route.provider),
    showThinking: app.config.showThinking,
    onWarning,
  });
  const writer = new SseWriter(res, { pingMs: PING_MS, pingEvent: () => PING });
  writer.open();
  const write = (events: ReturnType<AnthropicStreamTranslator['push']>) => {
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
    const r = translator.result();
    return { ok: true, value: { inputTokens: r.inputTokens, outputTokens: r.outputTokens } };
  } catch (err) {
    const failure = classifyThrown(route.provider, err);
    write(translator.error(`upstream ${route.provider} failed mid-stream: ${failure.message}`));
    writer.end();
    return { ok: false, failure, committed: true };
  } finally {
    done();
  }
}

// ---------- Anthropic-native passthrough ----------

/** Fields the target documents as unsupported. */
function nativeBody(req: AnthropicRequest, route: Route): Record<string, unknown> {
  const body: Record<string, unknown> = { ...req, model: route.model };
  if (route.provider === 'ollama') {
    delete body.tool_choice;
    if (Array.isArray(req.tools)) {
      body.tools = req.tools.filter((t) => t.defer_loading !== true).map(({ defer_loading: _d, ...t }) => t);
    }
  }
  return body;
}

async function nativeAttempt(
  app: App,
  req: AnthropicRequest,
  route: Route,
  plan: Plan,
  res: ServerResponse,
  clientHeaders: Record<string, string>,
  signal: AbortSignal,
  inputEstimate: number,
): Promise<AttemptResult<Delivered>> {
  const provider = app.anthropic(route.provider);
  if (!provider) return { ok: false, failure: { kind: 'auth', message: `${route.provider}: not configured` } };
  let call: Awaited<ReturnType<typeof provider.messages>>;
  try {
    call = await provider.messages(nativeBody(req, route), clientHeaders, fetchOptions(app, signal));
  } catch (err) {
    return { ok: false, failure: classifyThrown(route.provider, err) };
  }
  const { response, done } = call;
  app.health.ingestHeaders(route.buckets, response.headers, route.key);
  if (!response.ok) {
    const text = await response.text().catch(() => '');
    done();
    return { ok: false, failure: classifyHttpFailure(route.provider, response.status, response.headers, text, quirksFor(route.provider)) };
  }

  if (!req.stream) {
    try {
      const json = (await response.json()) as AnthropicResponse;
      done();
      const echoed = { ...json, model: req.model ?? plan.tier ?? json.model };
      return {
        ok: true,
        value: { inputTokens: json.usage?.input_tokens ?? inputEstimate, outputTokens: json.usage?.output_tokens ?? 0, json: echoed },
      };
    } catch (err) {
      done();
      return { ok: false, failure: classifyThrown(route.provider, err) };
    }
  }

  if (!response.body) {
    done();
    return { ok: false, failure: { kind: 'server', message: `${route.provider}: empty stream body` } };
  }
  const messages = readSse(response.body);
  let firstMsg: Awaited<ReturnType<typeof messages.next>>;
  try {
    firstMsg = await messages.next();
  } catch (err) {
    done();
    return { ok: false, failure: classifyThrown(route.provider, err) };
  }
  if (!firstMsg.done && firstMsg.value.event === 'error') {
    done();
    await messages.return(undefined);
    const failure: Failure = { kind: 'server', message: `${route.provider} stream error: ${firstMsg.value.data.slice(0, 300)}` };
    if (/rate|429|overloaded/i.test(firstMsg.value.data)) failure.kind = 'rate-limit';
    return { ok: false, failure };
  }

  const writer = new SseWriter(res, { pingMs: PING_MS, pingEvent: () => PING });
  writer.open();
  let inputTokens = inputEstimate;
  let outputTokens = 0;
  let sawStop = false;
  const forward = (m: { event?: string; data: string }) => {
    const usage = extractUsage(m.data);
    if (usage.input !== undefined) inputTokens = usage.input;
    if (usage.output !== undefined) outputTokens = usage.output;
    if (m.event === 'message_stop') sawStop = true;
    writer.writeRaw(`${m.event ? `event: ${m.event}\n` : ''}data: ${m.data}\n\n`);
  };
  try {
    if (!firstMsg.done) forward(firstMsg.value);
    for await (const m of messages) forward(m);
    if (!sawStop) {
      const failure: Failure = { kind: 'server', message: `${route.provider}: stream ended before message_stop` };
      writer.write('error', { type: 'error', error: { type: 'overloaded_error', message: failure.message } });
      writer.end();
      return { ok: false, failure, committed: true };
    }
    writer.end();
    return { ok: true, value: { inputTokens, outputTokens } };
  } catch (err) {
    const failure = classifyThrown(route.provider, err);
    writer.write('error', { type: 'error', error: { type: 'overloaded_error', message: failure.message } });
    writer.end();
    return { ok: false, failure, committed: true };
  } finally {
    done();
  }
}

function extractUsage(data: string): { input?: number; output?: number } {
  if (!data.includes('usage')) return {};
  try {
    const j = JSON.parse(data) as {
      message?: { usage?: { input_tokens?: number; output_tokens?: number } };
      usage?: { input_tokens?: number; output_tokens?: number };
    };
    const u = j.message?.usage ?? j.usage;
    const out: { input?: number; output?: number } = {};
    if (typeof u?.input_tokens === 'number' && u.input_tokens > 0) out.input = u.input_tokens;
    if (typeof u?.output_tokens === 'number' && u.output_tokens > 0) out.output = u.output_tokens;
    return out;
  } catch {
    return {};
  }
}

// ---------- count_tokens / models ----------

export function handleCountTokens(body: unknown, res: ServerResponse): void {
  if (!validate(body)) {
    sendAnthropicError(res, 400, 'invalid_request_error', 'messages: field required (array)', { shouldRetry: false });
    return;
  }
  sendJson(res, 200, { input_tokens: estimateAnthropicRequest(body) });
}

/** Tier aliases + concrete provider/model routes; shape accepted by Anthropic and OpenAI clients. */
export function modelList(app: App): { object: 'list'; data: unknown[]; has_more: false } {
  const created = Math.floor(app.startedAt / 1000);
  const createdAt = new Date(app.startedAt).toISOString();
  const entry = (id: string, display: string) => ({
    id,
    type: 'model',
    object: 'model',
    display_name: display,
    created_at: createdAt,
    created,
    owned_by: 'unbanned',
  });
  const data: unknown[] = [];
  for (const [tier, def] of Object.entries(app.registry.tiers)) data.push(entry(tier, `${tier} (${def.claudeSlot} slot)`));
  const seen = new Set<string>();
  for (const def of Object.values(app.registry.tiers)) {
    for (const [pid, model] of def.routes) {
      const id = `${pid}/${model}`;
      if (seen.has(id) || !app.keys.keys.has(pid)) continue;
      seen.add(id);
      data.push(entry(id, id));
    }
  }
  return { object: 'list', data, has_more: false };
}
