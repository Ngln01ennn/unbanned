import { isKnownProvider, type Registry } from '../providers/registry.js';

export type Resolution =
  | { kind: 'tier'; tier: string; requested: string }
  | { kind: 'pin'; provider: string; model: string; requested: string };

export const DEFAULT_TIER = 'free-balanced';
export const UPGRADE_TOOL_COUNT = 8;
export const UPGRADE_INPUT_TOKENS = 12_000;

export function tierForSlot(reg: Registry, slot: 'opus' | 'sonnet' | 'haiku'): string | undefined {
  return Object.entries(reg.tiers).find(([, def]) => def.claudeSlot === slot)?.[0];
}

/**
 * Incoming model name -> tier or pinned route.
 * opus/sonnet/haiku -> tier by slot; tier aliases pass through;
 * `<provider>/<model>` pins (the provider must be known); anything else -> balanced.
 */
export function resolveModel(model: string | undefined, reg: Registry): Resolution {
  const requested = model ?? '';
  const name = requested.trim();
  if (name in reg.tiers) return { kind: 'tier', tier: name, requested };

  const slash = name.indexOf('/');
  if (slash > 0) {
    const provider = name.slice(0, slash);
    const rest = name.slice(slash + 1);
    if (rest && isKnownProvider(reg, provider)) return { kind: 'pin', provider, model: rest, requested };
  }

  const lower = name.toLowerCase();
  for (const slot of ['opus', 'sonnet', 'haiku'] as const) {
    if (lower.includes(slot)) {
      const tier = tierForSlot(reg, slot);
      if (tier) return { kind: 'tier', tier, requested };
    }
  }
  return { kind: 'tier', tier: reg.tiers[DEFAULT_TIER] ? DEFAULT_TIER : (Object.keys(reg.tiers)[0] ?? DEFAULT_TIER), requested };
}

/** Upgrade the fast tier to balanced for heavy requests. */
export function smartUpgrade(tier: string, reg: Registry, signals: { toolCount: number; inputTokens: number }): string {
  if (reg.tiers[tier]?.claudeSlot !== 'haiku') return tier;
  if (signals.toolCount > UPGRADE_TOOL_COUNT || signals.inputTokens > UPGRADE_INPUT_TOKENS) {
    return tierForSlot(reg, 'sonnet') ?? tier;
  }
  return tier;
}
