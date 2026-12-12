import { utcDay } from '../routing/health.js';

export type Slot = 'opus' | 'sonnet' | 'haiku';

export interface Prices {
  estimate: boolean;
  checkedAt: string;
  source: string;
  slots: Record<Slot, { model: string; input: number; output: number }>;
  subscriptionReference: { name: string; usdPerMonth: number; source: string };
}

export interface ProviderDay {
  requests: number;
  inputTokens: number;
  outputTokens: number;
  failures: number;
}

export interface DayLedger {
  date: string;
  requests: number;
  failovers: number;
  exhausted: number;
  providers: Record<string, ProviderDay>;
  /** Tokens per Claude slot, for the savings estimate. */
  slots: Record<Slot, { inputTokens: number; outputTokens: number }>;
}

export interface LedgerJson {
  days: DayLedger[];
}

const KEEP_DAYS = 31;

function emptyDay(date: string): DayLedger {
  return {
    date,
    requests: 0,
    failovers: 0,
    exhausted: 0,
    providers: {},
    slots: {
      opus: { inputTokens: 0, outputTokens: 0 },
      sonnet: { inputTokens: 0, outputTokens: 0 },
      haiku: { inputTokens: 0, outputTokens: 0 },
    },
  };
}

/** Tokens per provider per day + estimated $ saved. */
export class Ledger {
  private days: DayLedger[] = [];
  onChange: (() => void) | undefined;

  constructor(private readonly clock: () => number = Date.now) {}

  today(): DayLedger {
    const date = utcDay(this.clock());
    let day = this.days.find((d) => d.date === date);
    if (!day) {
      day = emptyDay(date);
      this.days.push(day);
      this.days = this.days.slice(-KEEP_DAYS);
    }
    return day;
  }

  private provider(id: string): ProviderDay {
    const day = this.today();
    day.providers[id] ??= { requests: 0, inputTokens: 0, outputTokens: 0, failures: 0 };
    return day.providers[id];
  }

  recordSuccess(providerId: string, slot: Slot, inputTokens: number, outputTokens: number): void {
    const day = this.today();
    day.requests++;
    const p = this.provider(providerId);
    p.requests++;
    p.inputTokens += inputTokens;
    p.outputTokens += outputTokens;
    day.slots[slot].inputTokens += inputTokens;
    day.slots[slot].outputTokens += outputTokens;
    this.onChange?.();
  }

  recordFailure(providerId: string): void {
    this.provider(providerId).failures++;
    this.onChange?.();
  }

  recordFailover(): void {
    this.today().failovers++;
    this.onChange?.();
  }

  recordExhausted(): void {
    this.today().exhausted++;
    this.onChange?.();
  }

  toJSON(): LedgerJson {
    return { days: this.days };
  }

  load(json: LedgerJson | undefined): void {
    this.days = Array.isArray(json?.days) ? json.days.slice(-KEEP_DAYS) : [];
  }
}

/** Estimated list-price cost of a day's traffic, in USD. */
export function estimateSavedUsd(day: DayLedger, prices: Prices): number {
  let usd = 0;
  for (const slot of ['opus', 'sonnet', 'haiku'] as const) {
    const t = day.slots[slot];
    const p = prices.slots[slot];
    usd += (t.inputTokens / 1_000_000) * p.input + (t.outputTokens / 1_000_000) * p.output;
  }
  return usd;
}
