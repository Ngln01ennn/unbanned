import type { ProviderQuirks } from '../providers/quirks.js';
import { UpstreamTimeoutError } from '../util/http.js';

export type FailureKind =
  | 'rate-limit'
  | 'quota'
  | 'negative-balance'
  | 'server'
  | 'timeout'
  | 'network'
  | 'schema'
  | 'auth'
  | 'not-found'
  | 'client';

export interface Failure {
  kind: FailureKind;
  status?: number;
  retryAfterSec?: number;
  message: string;
}

/** Parse `retry-after` (seconds or HTTP date) into seconds; undefined if absent/invalid. */
export function parseRetryAfter(value: string | null | undefined, now = Date.now()): number | undefined {
  if (value === null || value === undefined) return undefined;
  const v = value.trim();
  if (v === '') return undefined;
  if (/^\d+(\.\d+)?$/.test(v)) return Math.max(0, Math.ceil(Number(v)));
  const date = Date.parse(v);
  if (Number.isNaN(date)) return undefined;
  return Math.max(0, Math.ceil((date - now) / 1000));
}

/** Value sent to clients: integer seconds, 1..60 (Claude Code stops retrying above 60). */
export function clientRetryAfter(seconds: number | undefined): number {
  if (seconds === undefined || !Number.isFinite(seconds)) return 1;
  return Math.min(60, Math.max(1, Math.ceil(seconds)));
}

const DAILY_RE = /per[\s_-]?day|daily|requests per day|rpd|perday/i;

function bodyErrorCode(body: string): string | undefined {
  try {
    const j = JSON.parse(body) as { error?: { code?: unknown }; code?: unknown };
    const code = j.error?.code ?? j.code;
    return code === undefined || code === null ? undefined : String(code);
  } catch {
    return undefined;
  }
}

export function classifyHttpFailure(
  providerId: string,
  status: number,
  headers: Headers,
  body: string,
  quirks: Pick<ProviderQuirks, 'rateLimitCodes'>,
  now = Date.now(),
): Failure {
  const retryAfterSec = parseRetryAfter(headers.get('retry-after'), now);
  const message = `${providerId} HTTP ${status}: ${body.slice(0, 300)}`;
  const code = bodyErrorCode(body);
  const base = { status, message, ...(retryAfterSec !== undefined ? { retryAfterSec } : {}) };

  if (code && quirks.rateLimitCodes.includes(code)) return { kind: 'rate-limit', ...base };
  if (status === 402) {
    return providerId === 'openrouter' ? { kind: 'negative-balance', ...base } : { kind: 'quota', ...base };
  }
  if (status === 429) return DAILY_RE.test(body) ? { kind: 'quota', ...base } : { kind: 'rate-limit', ...base };
  if (status === 401 || status === 403) return { kind: 'auth', ...base };
  if (status === 404) return { kind: 'not-found', ...base };
  if (status === 400 || status === 422) return { kind: 'schema', ...base };
  if (status === 408) return { kind: 'timeout', ...base };
  if (status >= 500) return { kind: 'server', ...base };
  return { kind: 'client', ...base };
}

export function classifyThrown(providerId: string, err: unknown): Failure {
  if (err instanceof UpstreamTimeoutError) return { kind: 'timeout', message: `${providerId}: ${err.message}` };
  const msg = err instanceof Error ? err.message : String(err);
  return { kind: 'network', message: `${providerId}: ${msg}` };
}

/** An error object inside a 200 stream (e.g. OpenRouter mid-stream errors). */
export function classifyStreamError(providerId: string, error: unknown, quirks: Pick<ProviderQuirks, 'rateLimitCodes'>): Failure {
  const e = (typeof error === 'object' && error !== null ? error : { message: String(error) }) as {
    code?: unknown;
    message?: unknown;
    status?: unknown;
  };
  const code = e.code === undefined ? undefined : String(e.code);
  const message = `${providerId} stream error: ${typeof e.message === 'string' ? e.message : JSON.stringify(error)}`;
  if (code === '429' || (code && quirks.rateLimitCodes.includes(code))) return { kind: 'rate-limit', message };
  if (code === '402') return providerId === 'openrouter' ? { kind: 'negative-balance', message } : { kind: 'quota', message };
  return { kind: 'server', message };
}
