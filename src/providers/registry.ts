import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

/** Types mirroring data/providers.json. */
export interface ProviderLimits {
  published: boolean;
  note?: string;
  rpdReset?: string;
  reset?: string;
  perModel?: { rpm?: number; rpd?: number; tpm?: number; tpd?: number };
  rpm?: number;
  rpd?: number | { under10UsdPurchasedAllTime: number; atLeast10UsdPurchased: number };
  rpmPerModel?: number;
  callsPerMonth?: number;
  neuronsPerDay?: number;
  trial?: Record<string, { rpm?: number; uncachedTpm?: number; tpd?: number; dailyCap?: number | null }>;
  headers?: string[];
}

export interface CloudProvider {
  id: string;
  name: string;
  tier: 'A' | 'B';
  status: string;
  label?: string;
  signupUrl: string;
  envKey: string;
  extraEnv?: string[];
  cardRequired: boolean | null;
  cardNote: string;
  protocols: { openai?: string; anthropic?: string };
  protocolNotes?: string;
  freeModels: string[];
  freeModelsNote?: string;
  notFree?: string[];
  limits: ProviderLimits;
  toolsStreaming: string;
  caveats: string[];
  sources: string[];
  verifiedAt: string;
}

export interface LocalRuntime {
  id: string;
  name: string;
  status: string;
  anthropicBaseUrl: string;
  authToken: string;
  protocols: { anthropic: string };
  notes: string;
  sources: string[];
  verifiedAt: string;
}

export interface GraveyardEntry {
  name: string;
  status: string;
  detail: string;
  source: string | null;
}

export interface TierDef {
  claudeSlot: 'opus' | 'sonnet' | 'haiku';
  routes: Array<[string, string]>;
}

export interface Registry {
  verifiedAt: string;
  tiers: Record<string, TierDef>;
  providers: CloudProvider[];
  local: LocalRuntime[];
  graveyard: GraveyardEntry[];
}

export function dataPath(file: string): string {
  // Same relative depth from src/providers and dist/providers.
  return fileURLToPath(new URL(`../../data/${file}`, import.meta.url));
}

export function readDataJson(file: string): unknown {
  return JSON.parse(readFileSync(dataPath(file), 'utf8')) as unknown;
}

export function loadRegistry(path = dataPath('providers.json')): Registry {
  return JSON.parse(readFileSync(path, 'utf8')) as Registry;
}

export function findProvider(reg: Registry, id: string): CloudProvider | undefined {
  return reg.providers.find((p) => p.id === id);
}

export function findLocal(reg: Registry, id: string): LocalRuntime | undefined {
  return reg.local.find((l) => l.id === id);
}

export function isKnownProvider(reg: Registry, id: string): boolean {
  return findProvider(reg, id) !== undefined || findLocal(reg, id) !== undefined;
}

/** Semantic checks beyond the JSON schema: tiers must point at free models of known providers. */
export function checkRegistryConsistency(reg: Registry): string[] {
  const problems: string[] = [];
  for (const [tier, def] of Object.entries(reg.tiers)) {
    for (const [pid, model] of def.routes) {
      const p = findProvider(reg, pid);
      if (!p) problems.push(`tier ${tier}: unknown provider "${pid}"`);
      else if (!p.freeModels.includes(model)) problems.push(`tier ${tier}: "${model}" is not in ${pid}.freeModels`);
    }
  }
  const ids = new Set<string>();
  for (const p of [...reg.providers, ...reg.local]) {
    if (ids.has(p.id)) problems.push(`duplicate provider id "${p.id}"`);
    ids.add(p.id);
  }
  return problems;
}
