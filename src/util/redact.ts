/**
 * Key redaction. Every log line goes through `redact()`.
 * Known secrets (registered at startup) are replaced verbatim; common key
 * shapes and auth headers are masked by pattern as a second line of defence.
 */
const registered = new Set<string>();

export function registerSecret(secret: string | undefined | null): void {
  if (secret && secret.length >= 8) registered.add(secret);
}

export function clearSecrets(): void {
  registered.clear();
}

const PATTERNS: ReadonlyArray<[RegExp, string]> = [
  [/(authorization\s*[:=]\s*"?bearer\s+)[^\s",]+/gi, '$1[REDACTED]'],
  [/(x-api-key\s*[:=]\s*"?)[^\s",]+/gi, '$1[REDACTED]'],
  [/(api[_-]?key\s*[:=]\s*"?)[^\s",]+/gi, '$1[REDACTED]'],
  [/\b(sk-or-v1-|sk-ant-|sk-|gsk_|nvapi-|csk-)[A-Za-z0-9_-]{8,}/g, '$1[REDACTED]'],
  [/\bAIza[0-9A-Za-z_-]{20,}/g, 'AIza[REDACTED]'],
  [/([?&]key=)[^&\s]+/g, '$1[REDACTED]'],
];

export function redact(text: string): string {
  let out = text;
  for (const secret of registered) {
    out = out.split(secret).join('[REDACTED]');
  }
  for (const [re, repl] of PATTERNS) out = out.replace(re, repl);
  return out;
}

/** Mask a key for display: first 4 chars + length. */
export function maskKey(key: string): string {
  if (key.length <= 8) return '****';
  return `${key.slice(0, 4)}…(${key.length} chars)`;
}
