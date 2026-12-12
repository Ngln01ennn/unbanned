import { randomBytes } from 'node:crypto';

/** Random lowercase hex string of `bytes` bytes. */
export function randomHex(bytes: number): string {
  return randomBytes(bytes).toString('hex');
}

/** Anthropic-style id, e.g. `msg_…`, `toolu_…`. */
export function makeId(prefix: string, bytes = 12): string {
  return `${prefix}_${randomHex(bytes)}`;
}

/** 32-byte hex router token. */
export function makeRouterToken(): string {
  return randomHex(32);
}
