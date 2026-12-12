import { copyFileSync, existsSync, readFileSync } from 'node:fs';
import { type KeyFile, loadConfig, loadKeyFile, saveConfig, saveKeyFile, type UnbannedConfig } from '../config.js';
import { displayPath, paths } from '../paths.js';
import { loadRegistry } from '../providers/registry.js';
import { readJsonFile, writeFileAtomic } from '../util/fs.js';
import { makeRouterToken } from '../util/ids.js';
import { ask, askSecret } from '../util/prompt.js';
import { maskKey } from '../util/redact.js';
import { c } from '../util/term.js';
import {
  backupName,
  claudeEnvBlock,
  clineText,
  codexSnippet,
  cursorText,
  mergeClaudeSettings,
  mergeCodexToml,
  opencodeSnippet,
} from './clients.js';

export const CLIENTS = ['claude', 'codex', 'cline', 'opencode', 'cursor'] as const;
export type Client = (typeof CLIENTS)[number];

/** Load config and make sure a router token exists (saved on first use). */
export function ensureToken(): UnbannedConfig {
  const config = loadConfig();
  if (!config.token) {
    config.token = makeRouterToken();
    const stored = readJsonFile<Record<string, unknown>>(paths.config()) ?? {};
    saveConfig({ ...stored, token: config.token });
    console.log(`Generated a router token in ${displayPath(paths.config())}`);
  }
  return config;
}

export async function setupCommand(positionals: string[], flags: Record<string, string | boolean>): Promise<number> {
  const target = positionals[0];
  const print = flags.print === true;
  if (target) {
    if (!(CLIENTS as readonly string[]).includes(target)) {
      console.error(`Unknown client "${target}". Use one of: ${CLIENTS.join(', ')}`);
      return 1;
    }
    return configureClient(target as Client, print);
  }
  return wizard();
}

async function wizard(): Promise<number> {
  ensureToken();
  if (!process.stdin.isTTY) {
    console.log('setup needs an interactive terminal to read keys.');
    console.log(`Alternatively set the env vars listed in .env.example, or edit ${displayPath(paths.keys())}.`);
    return 0;
  }
  const reg = loadRegistry();
  const keys: KeyFile = loadKeyFile();
  console.log(c.bold('unbanned setup'));
  console.log('One key per provider, official free tiers only. Press Enter to skip or keep.\n');

  for (const p of reg.providers) {
    const label = p.label ? ` (${p.label})` : '';
    console.log(`${c.bold(p.name)}${label}`);
    console.log(`  signup : ${p.signupUrl}`);
    console.log(`  card   : ${p.cardNote}`);
    const fromEnv = process.env[p.envKey];
    if (fromEnv) console.log(`  ${c.green('set via')} ${p.envKey} (env overrides keys.json)`);
    else if (keys[p.id]) console.log(`  ${c.green('saved')}: ${maskKey(keys[p.id] ?? '')}`);
    const key = await askSecret(`  ${p.envKey}: `);
    if (key) keys[p.id] = key;
    for (const extra of p.extraEnv ?? []) {
      const current = process.env[extra] ?? keys[extra];
      const v = await ask(`  ${extra}${current ? ` [${current}]` : ''}: `);
      if (v) keys[extra] = v;
    }
    console.log('');
  }
  saveKeyFile(keys);
  console.log(`Saved keys to ${displayPath(paths.keys())}${process.platform === 'win32' ? '' : ' (mode 0600)'}.`);

  const answer = await ask(`Configure which clients? (${CLIENTS.join(',')}; Enter = claude, "none" = skip): `);
  const chosen = answer === '' ? ['claude'] : answer.toLowerCase() === 'none' ? [] : answer.split(/[\s,]+/).filter(Boolean);
  for (const client of chosen) {
    if ((CLIENTS as readonly string[]).includes(client)) await configureClient(client as Client, false);
    else console.log(c.yellow(`skipping unknown client "${client}"`));
  }
  console.log(`\nNext: ${c.cyan('npx unbanned doctor')} then ${c.cyan('npx unbanned start')}`);
  return 0;
}

export async function configureClient(client: Client, print: boolean): Promise<number> {
  const config = ensureToken();
  const token = config.token ?? '';
  switch (client) {
    case 'claude':
      return setupClaude(config, token, print);
    case 'codex':
      return setupCodex(config, print);
    case 'cline':
      console.log(clineText(config.port));
      return 0;
    case 'opencode':
      console.log('Add this to opencode.json and export UNBANNED_TOKEN=<router token>:\n');
      console.log(opencodeSnippet(config.port));
      console.log('\nOpenCode Zen free models must be used inside OpenCode directly. Never proxy them through unbanned.');
      return 0;
    case 'cursor':
      console.log(cursorText(config.port));
      return 0;
  }
}

function setupClaude(config: UnbannedConfig, token: string, print: boolean): number {
  const env = claudeEnvBlock(token, config.port, config.maxOutputTokens);
  const file = paths.claudeSettings();
  if (print) {
    console.log(JSON.stringify({ env: { ...env, ANTHROPIC_AUTH_TOKEN: '<local-router-token>' } }, null, 2));
    console.log(`\nYour token is the "token" field in ${displayPath(paths.config())}.`);
    return 0;
  }
  let existing: Record<string, unknown> = {};
  if (existsSync(file)) {
    try {
      existing = JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>;
    } catch {
      console.error(`${displayPath(file)} is not valid JSON; not touching it. Fix it or use --print.`);
      return 1;
    }
    const backup = backupName(file, 'unbanned-backup');
    copyFileSync(file, backup);
    console.log(`Backed up ${displayPath(file)} -> ${displayPath(backup)}`);
  }
  writeFileAtomic(file, `${JSON.stringify(mergeClaudeSettings(existing, env), null, 2)}\n`);
  console.log(`Wrote the unbanned env block to ${displayPath(file)}. Start the router, then run: claude`);
  return 0;
}

function setupCodex(config: UnbannedConfig, print: boolean): number {
  if (print) {
    console.log(codexSnippet(config.port));
  } else {
    const file = paths.codexConfig();
    const existing = existsSync(file) ? readFileSync(file, 'utf8') : '';
    if (existing) {
      const backup = backupName(file, 'unbanned-backup');
      copyFileSync(file, backup);
      console.log(`Backed up ${displayPath(file)} -> ${displayPath(backup)}`);
    }
    writeFileAtomic(file, mergeCodexToml(existing, config.port));
    console.log(`Wrote [model_providers.unbanned] to ${displayPath(file)}.`);
  }
  console.log('Codex reads the key from UNBANNED_TOKEN: export it with your router token');
  console.log(`(the "token" field in ${displayPath(paths.config())}). Project-local config can't set openai_base_url.`);
  return 0;
}
