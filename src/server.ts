import { timingSafeEqual } from 'node:crypto';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { App } from './app.js';
import { handleCountTokens, handleMessages, modelList, sendAnthropicError } from './endpoints/anthropic-messages.js';
import { handleChat } from './endpoints/openai-chat.js';
import { handleResponses } from './endpoints/openai-responses.js';
import { HttpError, readJson, sendJson } from './util/http.js';
import { isDebug, log } from './util/log.js';

export const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '::1']);

export function isLoopback(host: string): boolean {
  return LOOPBACK_HOSTS.has(host);
}

/** Constant-time token check against `Authorization: Bearer` or `x-api-key`. */
export function checkAuth(headers: IncomingMessage['headers'], token: string | undefined): boolean {
  if (!token) return false;
  const auth = headers.authorization;
  const bearer = typeof auth === 'string' && /^bearer\s+/i.test(auth) ? auth.replace(/^bearer\s+/i, '').trim() : undefined;
  const apiKey = typeof headers['x-api-key'] === 'string' ? headers['x-api-key'].trim() : undefined;
  return [bearer, apiKey].some((candidate) => candidate !== undefined && safeEqual(candidate, token));
}

function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  if (ab.length !== bb.length) {
    // Compare against itself to keep timing flat, then fail.
    timingSafeEqual(bb, bb);
    return false;
  }
  return timingSafeEqual(ab, bb);
}

function clientHeaders(req: IncomingMessage): Record<string, string> {
  const out: Record<string, string> = {};
  for (const name of ['anthropic-version', 'anthropic-beta']) {
    const v = req.headers[name];
    if (typeof v === 'string') out[name] = v;
  }
  return out;
}

export function createRequestHandler(app: App) {
  return async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    const method = req.method ?? 'GET';
    // Match on the path only: Claude Code sends /v1/messages?beta=true.
    const path = (req.url ?? '/').split('?')[0]?.replace(/\/+$/, '') || '/';
    const started = Date.now();
    try {
      if (method === 'HEAD' && path === '/api/hello') {
        res.writeHead(200);
        res.end();
        return;
      }
      if (!checkAuth(req.headers, app.config.token)) {
        sendAnthropicError(res, 401, 'authentication_error', 'invalid or missing unbanned router token', { shouldRetry: false });
        return;
      }
      if (method === 'GET' && path === '/v1/models') {
        sendJson(res, 200, modelList(app));
        return;
      }
      if (method !== 'POST') {
        sendAnthropicError(res, 404, 'not_found_error', `no route for ${method} ${path}`, { shouldRetry: false });
        return;
      }
      const body = await readJson(req);
      if (isDebug()) log.debug(`${method} ${path} body: ${JSON.stringify(body).slice(0, 4000)}`);
      switch (path) {
        case '/v1/messages':
          await handleMessages(app, body, res, clientHeaders(req));
          break;
        case '/v1/messages/count_tokens':
          handleCountTokens(body, res);
          break;
        case '/v1/chat/completions':
          await handleChat(app, body, res);
          break;
        case '/v1/responses':
          await handleResponses(app, body, res);
          break;
        default:
          sendAnthropicError(res, 404, 'not_found_error', `no route for ${method} ${path}`, { shouldRetry: false });
      }
    } catch (err) {
      const status = err instanceof HttpError ? err.status : 500;
      log.error(`${method} ${path}: ${(err as Error).message}`);
      if (!res.headersSent) {
        sendAnthropicError(res, status, status >= 500 ? 'api_error' : 'invalid_request_error', (err as Error).message, {
          shouldRetry: status >= 500,
        });
      } else if (!res.writableEnded) {
        res.end();
      }
    } finally {
      log.debug(`${method} ${path} ${res.statusCode} ${Date.now() - started}ms`);
    }
  };
}

export interface ListenOptions {
  host: string;
  port: number;
}

export function startServer(app: App, opts: ListenOptions): Promise<Server> {
  const handler = createRequestHandler(app);
  const server = createServer((req, res) => {
    void handler(req, res);
  });
  server.keepAliveTimeout = 65_000;
  server.requestTimeout = 0; // long streams
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(opts.port, opts.host, () => {
      server.off('error', reject);
      resolve(server);
    });
  });
}
