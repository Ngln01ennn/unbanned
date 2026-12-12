import type { IncomingMessage, ServerResponse } from 'node:http';

export class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

export async function readBody(req: IncomingMessage, limitBytes = 32 * 1024 * 1024): Promise<string> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    const buf = typeof chunk === 'string' ? Buffer.from(chunk) : (chunk as Buffer);
    size += buf.length;
    if (size > limitBytes) throw new HttpError(413, 'request body too large');
    chunks.push(buf);
  }
  return Buffer.concat(chunks).toString('utf8');
}

export async function readJson(req: IncomingMessage): Promise<unknown> {
  const text = await readBody(req);
  if (text.trim() === '') throw new HttpError(400, 'empty request body');
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new HttpError(400, 'request body is not valid JSON');
  }
}

export function sendJson(res: ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}): void {
  const text = JSON.stringify(body);
  res.writeHead(status, {
    'content-type': 'application/json',
    'content-length': Buffer.byteLength(text).toString(),
    ...headers,
  });
  res.end(text);
}

export interface TimedFetchOptions {
  firstByteMs: number;
  totalMs: number;
  signal?: AbortSignal;
}

export class UpstreamTimeoutError extends Error {
  constructor(readonly phase: 'first-byte' | 'total') {
    super(`upstream timeout (${phase})`);
  }
}

/**
 * fetch() with a first-byte timeout (cleared when headers arrive) and a total
 * timeout covering the body. Call `done()` once the body has been consumed.
 */
export async function timedFetch(
  url: string,
  init: RequestInit,
  opts: TimedFetchOptions,
): Promise<{ response: Response; done: () => void }> {
  const controller = new AbortController();
  let phase: 'first-byte' | 'total' | undefined;
  const abort = (p: 'first-byte' | 'total') => {
    phase = p;
    controller.abort();
  };
  const firstTimer = setTimeout(() => abort('first-byte'), opts.firstByteMs);
  const totalTimer = setTimeout(() => abort('total'), opts.totalMs);
  const onOuterAbort = () => controller.abort();
  opts.signal?.addEventListener('abort', onOuterAbort, { once: true });
  const done = () => {
    clearTimeout(firstTimer);
    clearTimeout(totalTimer);
    opts.signal?.removeEventListener('abort', onOuterAbort);
  };
  try {
    const response = await fetch(url, { ...init, signal: controller.signal });
    clearTimeout(firstTimer);
    return { response, done };
  } catch (err) {
    done();
    if (phase) throw new UpstreamTimeoutError(phase);
    throw err;
  }
}

/** Join a base URL and a path without doubling or dropping slashes. */
export function joinUrl(base: string, path: string): string {
  return `${base.replace(/\/+$/, '')}/${path.replace(/^\/+/, '')}`;
}

export function headerRecord(headers: Headers): Record<string, string> {
  const out: Record<string, string> = {};
  headers.forEach((v, k) => {
    out[k.toLowerCase()] = v;
  });
  return out;
}
