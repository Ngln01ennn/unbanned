import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { parseArgs } from '../src/cli-args.js';
import {
  backupName,
  CLAUDE_ENV_KEYS,
  claudeEnvBlock,
  codexSnippet,
  mergeClaudeSettings,
  mergeCodexToml,
  opencodeSnippet,
  removeClaudeEnv,
} from '../src/commands/clients.js';

describe('setup claude', () => {
  const env = claudeEnvBlock('tok', 8787, 8192);

  it('writes exactly the documented env block (no /v1 on the base URL)', () => {
    assert.deepEqual(env, {
      ANTHROPIC_BASE_URL: 'http://127.0.0.1:8787',
      ANTHROPIC_AUTH_TOKEN: 'tok',
      ANTHROPIC_API_KEY: '',
      ANTHROPIC_DEFAULT_OPUS_MODEL: 'free-strong',
      ANTHROPIC_DEFAULT_SONNET_MODEL: 'free-balanced',
      ANTHROPIC_DEFAULT_HAIKU_MODEL: 'free-fast',
      CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
      CLAUDE_CODE_DISABLE_EXPERIMENTAL_BETAS: '1',
      CLAUDE_CODE_ATTRIBUTION_HEADER: '0',
      CLAUDE_CODE_MAX_OUTPUT_TOKENS: '8192',
      API_TIMEOUT_MS: '3000000',
    });
    assert.deepEqual(Object.keys(env).sort(), [...CLAUDE_ENV_KEYS].sort());
  });

  it('merges into existing settings, preserving other keys, and drops the deprecated small-fast var', () => {
    const merged = mergeClaudeSettings(
      { theme: 'dark', permissions: { allow: ['Bash(ls)'] }, env: { FOO: '1', ANTHROPIC_SMALL_FAST_MODEL: 'x' } },
      env,
    ) as any;
    assert.equal(merged.theme, 'dark');
    assert.deepEqual(merged.permissions, { allow: ['Bash(ls)'] });
    assert.equal(merged.env.FOO, '1');
    assert.equal(merged.env.ANTHROPIC_BASE_URL, 'http://127.0.0.1:8787');
    assert.ok(!('ANTHROPIC_SMALL_FAST_MODEL' in merged.env));
  });

  it('removeClaudeEnv removes only our keys', () => {
    const merged = mergeClaudeSettings({ env: { FOO: '1' } }, env);
    assert.deepEqual(removeClaudeEnv(merged), { env: { FOO: '1' } });
    assert.deepEqual(removeClaudeEnv(mergeClaudeSettings({ a: 1 }, env)), { a: 1 });
  });

  it('backup names are timestamped and filesystem-safe', () => {
    const name = backupName('settings.json', 'unbanned-backup', new Date(Date.UTC(2026, 11, 12, 10, 30, 0)));
    assert.equal(name, 'settings.json.unbanned-backup-2026-12-12T10-30-00-000Z');
  });
});

describe('setup codex', () => {
  it('snippet uses the Responses wire API and UNBANNED_TOKEN', () => {
    const s = codexSnippet(8787);
    assert.match(s, /wire_api = "responses"/);
    assert.match(s, /base_url = "http:\/\/127\.0\.0\.1:8787\/v1"/);
    assert.match(s, /env_key = "UNBANNED_TOKEN"/);
  });

  it('merges into an existing config.toml without duplicating keys or tables', () => {
    const existing = [
      'model = "o3"',
      'approval_policy = "on-request"',
      '',
      '[model_providers.unbanned]',
      'base_url = "old"',
      '',
      '[profiles.x]',
      'model = "keep-me"',
      '',
    ].join('\n');
    const merged = mergeCodexToml(existing, 9000);
    assert.equal(merged.match(/\[model_providers\.unbanned\]/g)?.length, 1);
    assert.ok(merged.startsWith('model_provider = "unbanned"\nmodel = "free-balanced"'));
    assert.ok(merged.includes('approval_policy = "on-request"'));
    assert.ok(merged.includes('[profiles.x]\nmodel = "keep-me"'));
    assert.ok(!merged.includes('base_url = "old"'));
    assert.ok(merged.includes('base_url = "http://127.0.0.1:9000/v1"'));
    assert.equal(mergeCodexToml(merged, 9000), merged, 'idempotent');
  });

  it('works on an empty file', () => {
    assert.equal(mergeCodexToml('', 8787), codexSnippet(8787));
  });
});

describe('setup opencode', () => {
  it('uses @ai-sdk/openai-compatible and the env token', () => {
    const j = JSON.parse(opencodeSnippet(8787));
    assert.equal(j.provider.unbanned.npm, '@ai-sdk/openai-compatible');
    assert.equal(j.provider.unbanned.options.baseURL, 'http://127.0.0.1:8787/v1');
    assert.equal(j.provider.unbanned.options.apiKey, '{env:UNBANNED_TOKEN}');
  });
});

describe('cli args', () => {
  it('defaults to start and parses flags', () => {
    assert.deepEqual(parseArgs([]), { command: 'start', positionals: [], flags: {} });
    assert.deepEqual(parseArgs(['start', '--port', '9000', '--no-tui']), {
      command: 'start',
      positionals: [],
      flags: { port: '9000', 'no-tui': true },
    });
    assert.deepEqual(parseArgs(['setup', 'claude', '--print']), { command: 'setup', positionals: ['claude'], flags: { print: true } });
    assert.deepEqual(parseArgs(['doctor', '--dry-run']).flags, { 'dry-run': true });
    assert.deepEqual(parseArgs(['--host=0.0.0.0']).flags, { host: '0.0.0.0' });
    assert.equal(parseArgs(['-h']).flags.help, true);
    assert.equal(parseArgs(['-v']).flags.version, true);
  });
});
