import { paths } from './paths.js';
import type { Registry } from './providers/registry.js';
import { readJsonFile, writeFileAtomic } from './util/fs.js';

export interface LocalModelConfig {
  model: string;
}

export interface UnbannedConfig {
  /** Local router token (32-byte hex). */
  token?: string;
  port: number;
  host: string;
  /** Route output cap; matches CLAUDE_CODE_MAX_OUTPUT_TOKENS written by setup. */
  maxOutputTokens: number;
  firstByteTimeoutMs: number;
  totalTimeoutMs: number;
  /** You bought >= $10 OpenRouter credits: 1,000 RPD instead of 50. */
  openrouterCredits10: boolean;
  showThinking: boolean;
  /** Use the Anthropic-native endpoint for /v1/messages where a provider has one. */
  nativeAnthropic: { openrouter: boolean; zai: boolean };
  /** Providers whose streaming tool JSON is trusted (input_json_delta streamed live). */
  reliableToolJson: string[];
  /** Local runtimes; used only when a model is set. */
  local: { ollama?: LocalModelConfig; lmstudio?: LocalModelConfig };
  preferLocal: boolean;
}

export const DEFAULT_CONFIG: UnbannedConfig = {
  port: 8787,
  host: '127.0.0.1',
  maxOutputTokens: 8192,
  firstByteTimeoutMs: 60_000,
  totalTimeoutMs: 600_000,
  openrouterCredits10: false,
  showThinking: false,
  nativeAnthropic: { openrouter: true, zai: false },
  reliableToolJson: [],
  local: {},
  preferLocal: false,
};

export function mergeConfig(partial: Partial<UnbannedConfig> | undefined): UnbannedConfig {
  const p = partial ?? {};
  return {
    ...DEFAULT_CONFIG,
    ...p,
    nativeAnthropic: { ...DEFAULT_CONFIG.nativeAnthropic, ...(p.nativeAnthropic ?? {}) },
    local: { ...(p.local ?? {}) },
    reliableToolJson: [...(p.reliableToolJson ?? [])],
  };
}

export function loadConfig(path = paths.config()): UnbannedConfig {
  return mergeConfig(readJsonFile<Partial<UnbannedConfig>>(path));
}

export function saveConfig(config: Partial<UnbannedConfig>, path = paths.config()): void {
  writeFileAtomic(path, `${JSON.stringify(config, null, 2)}\n`, 0o600);
}

/** keys.json: provider id -> key, plus extra env-style values (CLOUDFLARE_ACCOUNT_ID). */
export type KeyFile = Record<string, string>;

export function loadKeyFile(path = paths.keys()): KeyFile {
  return readJsonFile<KeyFile>(path) ?? {};
}

export function saveKeyFile(keys: KeyFile, path = paths.keys()): void {
  writeFileAtomic(path, `${JSON.stringify(keys, null, 2)}\n`, 0o600);
}

export interface ResolvedKeys {
  /** provider id -> key */
  keys: Map<string, string>;
  /** where each key came from */
  source: Map<string, 'env' | 'file'>;
  /** extra variables such as CLOUDFLARE_ACCOUNT_ID */
  vars: Record<string, string | undefined>;
}

/** Env vars (`envKey`) override keys.json. */
export function resolveKeys(reg: Registry, file: KeyFile, env: NodeJS.ProcessEnv = process.env): ResolvedKeys {
  const keys = new Map<string, string>();
  const source = new Map<string, 'env' | 'file'>();
  const vars: Record<string, string | undefined> = {};
  for (const p of reg.providers) {
    const fromEnv = env[p.envKey];
    const fromFile = file[p.id];
    if (fromEnv && fromEnv.trim() !== '') {
      keys.set(p.id, fromEnv.trim());
      source.set(p.id, 'env');
    } else if (fromFile && fromFile.trim() !== '') {
      keys.set(p.id, fromFile.trim());
      source.set(p.id, 'file');
    }
    for (const extra of p.extraEnv ?? []) {
      vars[extra] = env[extra] ?? file[extra];
    }
  }
  return { keys, source, vars };
}
