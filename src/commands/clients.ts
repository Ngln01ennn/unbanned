/** Pure builders for client configuration. No I/O here (tests cover these). */

export const CLAUDE_ENV_KEYS = [
  'ANTHROPIC_BASE_URL',
  'ANTHROPIC_AUTH_TOKEN',
  'ANTHROPIC_API_KEY',
  'ANTHROPIC_DEFAULT_OPUS_MODEL',
  'ANTHROPIC_DEFAULT_SONNET_MODEL',
  'ANTHROPIC_DEFAULT_HAIKU_MODEL',
  'CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC',
  'CLAUDE_CODE_DISABLE_EXPERIMENTAL_BETAS',
  'CLAUDE_CODE_ATTRIBUTION_HEADER',
  'CLAUDE_CODE_MAX_OUTPUT_TOKENS',
  'API_TIMEOUT_MS',
] as const;

export function baseUrl(port: number): string {
  return `http://127.0.0.1:${port}`;
}

/** Env block for ~/.claude/settings.json (verified Claude Code env vars). */
export function claudeEnvBlock(token: string, port: number, maxOutputTokens: number): Record<string, string> {
  return {
    ANTHROPIC_BASE_URL: baseUrl(port),
    ANTHROPIC_AUTH_TOKEN: token,
    ANTHROPIC_API_KEY: '',
    ANTHROPIC_DEFAULT_OPUS_MODEL: 'free-strong',
    ANTHROPIC_DEFAULT_SONNET_MODEL: 'free-balanced',
    ANTHROPIC_DEFAULT_HAIKU_MODEL: 'free-fast',
    CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
    CLAUDE_CODE_DISABLE_EXPERIMENTAL_BETAS: '1',
    CLAUDE_CODE_ATTRIBUTION_HEADER: '0',
    CLAUDE_CODE_MAX_OUTPUT_TOKENS: String(maxOutputTokens),
    API_TIMEOUT_MS: '3000000',
  };
}

/** Merge the env block into existing settings, preserving every other key. */
export function mergeClaudeSettings(existing: Record<string, unknown>, env: Record<string, string>): Record<string, unknown> {
  const prevEnv = typeof existing.env === 'object' && existing.env !== null ? (existing.env as Record<string, unknown>) : {};
  const nextEnv: Record<string, unknown> = { ...prevEnv, ...env };
  // Deprecated; never leave it pointing somewhere else.
  delete nextEnv.ANTHROPIC_SMALL_FAST_MODEL;
  return { ...existing, env: nextEnv };
}

/** Remove only the keys unbanned writes. */
export function removeClaudeEnv(existing: Record<string, unknown>): Record<string, unknown> {
  if (typeof existing.env !== 'object' || existing.env === null) return existing;
  const env = { ...(existing.env as Record<string, unknown>) };
  for (const k of CLAUDE_ENV_KEYS) delete env[k];
  const out: Record<string, unknown> = { ...existing };
  if (Object.keys(env).length === 0) delete out.env;
  else out.env = env;
  return out;
}

export function backupName(file: string, label: string, now = new Date()): string {
  const stamp = now.toISOString().replace(/[:.]/g, '-');
  return `${file}.${label}-${stamp}`;
}

const CODEX_SECTION = 'model_providers.unbanned';

export function codexSnippet(port: number): string {
  return [
    'model_provider = "unbanned"',
    'model = "free-balanced"',
    '',
    `[${CODEX_SECTION}]`,
    'name = "unbanned"',
    `base_url = "${baseUrl(port)}/v1"`,
    'wire_api = "responses"',
    'env_key = "UNBANNED_TOKEN"',
    '',
  ].join('\n');
}

/**
 * Merge into an existing config.toml without a TOML parser: drop our old
 * table and the top-level model/model_provider keys, then re-add ours.
 * Top-level keys must precede the first table, so they are prepended.
 */
export function mergeCodexToml(existing: string, port: number): string {
  const lines = existing.replace(/\r\n/g, '\n').split('\n');
  const out: string[] = [];
  let inTable = false;
  let skipping = false;
  for (const line of lines) {
    const header = /^\s*\[\[?\s*([^\]]+?)\s*\]\]?\s*(#.*)?$/.exec(line);
    if (header) {
      inTable = true;
      skipping = header[1] === CODEX_SECTION;
      if (skipping) continue;
    }
    if (skipping) continue;
    if (!inTable && /^\s*(model|model_provider)\s*=/.test(line)) continue;
    out.push(line);
  }
  const body = out.join('\n').replace(/^\n+/, '').replace(/\n+$/, '');
  const [top, table] = codexSnippet(port).split(`[${CODEX_SECTION}]`);
  const parts = [top?.trimEnd() ?? ''];
  if (body) parts.push('', body);
  parts.push('', `[${CODEX_SECTION}]${table ?? ''}`.trimEnd(), '');
  return parts.join('\n');
}

export function opencodeSnippet(port: number): string {
  return JSON.stringify(
    {
      provider: {
        unbanned: {
          npm: '@ai-sdk/openai-compatible',
          name: 'unbanned',
          options: { baseURL: `${baseUrl(port)}/v1`, apiKey: '{env:UNBANNED_TOKEN}' },
          models: { 'free-strong': {}, 'free-balanced': {}, 'free-fast': {} },
        },
      },
    },
    null,
    2,
  );
}

export function clineText(port: number): string {
  return [
    'Cline -> Settings -> API Provider: "OpenAI Compatible"',
    `  Base URL : ${baseUrl(port)}/v1`,
    '  API Key  : your unbanned router token (see ~/.unbanned/config.json, field "token")',
    '  Model ID : free-balanced   (or free-strong / free-fast)',
  ].join('\n');
}

export function cursorText(port: number): string {
  return [
    'Cursor -> Settings -> Models -> "Override OpenAI Base URL"',
    '  1. Cursor calls custom endpoints from its own servers, so 127.0.0.1 is NOT reachable.',
    '     You need a public HTTPS URL, for example (optional):',
    `       cloudflared tunnel --url ${baseUrl(port)}`,
    '  2. Base URL: https://<your-tunnel-host>/v1',
    '  3. API key: your unbanned router token (mandatory; it is the only thing protecting the router).',
    '  4. Add the model names free-strong / free-balanced / free-fast.',
    '',
    'WARNING: exposing the router to the internet is at your own risk. Anyone with the URL',
    'and the token can spend your free quotas. Stop the tunnel when you are done.',
  ].join('\n');
}
