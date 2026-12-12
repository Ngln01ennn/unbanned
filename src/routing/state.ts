import { paths } from '../paths.js';
import type { LedgerJson } from '../savings/ledger.js';
import { readJsonFile, writeFileAtomic } from '../util/fs.js';
import { log } from '../util/log.js';
import type { HealthJson } from './health.js';

export interface PersistedState {
  version: 1;
  health?: HealthJson;
  ledger?: LedgerJson;
}

/** ~/.unbanned/state.json with debounced atomic writes. */
export class StateStore {
  private timer: NodeJS.Timeout | undefined;
  private pending: (() => PersistedState) | undefined;

  constructor(
    readonly path: string = paths.state(),
    private readonly debounceMs = 1000,
  ) {}

  load(): PersistedState {
    try {
      const s = readJsonFile<PersistedState>(this.path);
      if (s && s.version === 1) return s;
    } catch (err) {
      log.warn(`state file unreadable, starting fresh: ${(err as Error).message}`);
    }
    return { version: 1 };
  }

  /** Schedule a save; `snapshot` is read when the write happens. */
  scheduleSave(snapshot: () => PersistedState): void {
    this.pending = snapshot;
    if (this.timer) return;
    this.timer = setTimeout(() => {
      this.timer = undefined;
      this.flush();
    }, this.debounceMs);
    this.timer.unref();
  }

  flush(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = undefined;
    const snap = this.pending;
    this.pending = undefined;
    if (!snap) return;
    try {
      writeFileAtomic(this.path, `${JSON.stringify(snap())}\n`, 0o600);
    } catch (err) {
      log.warn(`could not write state: ${(err as Error).message}`);
    }
  }
}
