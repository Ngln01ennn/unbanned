import type { App, AppEvent } from '../app.js';
import type { RouteStatus } from '../routing/health.js';
import { routeKey } from '../routing/limits.js';
import { estimateSavedUsd } from '../savings/ledger.js';
import { c, formatTokens, formatUsd, pad, truncate } from '../util/term.js';

export interface DashboardRoute {
  tier: string;
  provider: string;
  model: string;
  hasKey: boolean;
  status: RouteStatus;
}

export interface DashboardSnapshot {
  address: string;
  uptimeSec: number;
  tokenOk: boolean;
  routes: DashboardRoute[];
  events: AppEvent[];
  requests: number;
  failovers: number;
  inputTokens: number;
  outputTokens: number;
  savedUsd: number;
  maxRef: number;
  width: number;
}

export function buildSnapshot(app: App, address: string, width: number): DashboardSnapshot {
  const day = app.ledger.today();
  let input = 0;
  let output = 0;
  for (const p of Object.values(day.providers)) {
    input += p.inputTokens;
    output += p.outputTokens;
  }
  const routes: DashboardRoute[] = [];
  for (const [tier, def] of Object.entries(app.registry.tiers)) {
    for (const [provider, model] of def.routes) {
      const route = app.router.makeRoute(provider, model, 'anthropic');
      routes.push({
        tier,
        provider,
        model,
        hasKey: app.keys.keys.has(provider),
        status: app.health.status(routeKey(provider, model), route?.buckets ?? []),
      });
    }
  }
  return {
    address,
    uptimeSec: Math.floor((Date.now() - app.startedAt) / 1000),
    tokenOk: Boolean(app.config.token),
    routes,
    events: app.events.slice(-8),
    requests: day.requests,
    failovers: day.failovers,
    inputTokens: input,
    outputTokens: output,
    savedUsd: estimateSavedUsd(day, app.prices),
    maxRef: app.prices.subscriptionReference.usdPerMonth,
    width,
  };
}

function statusText(r: DashboardRoute, color: boolean): string {
  if (!r.hasKey) return c.gray('no key', color);
  const s = r.status;
  switch (s.state) {
    case 'ok':
      return c.green(s.rpmLimit !== undefined ? `ok ${s.rpmUsed ?? 0}/${s.rpmLimit} rpm` : 'ok', color);
    case 'cooldown':
      return c.yellow(`cooldown ${s.seconds}s`, color);
    case 'circuit-open':
      return c.red(`circuit open ${s.seconds}s`, color);
    case 'disabled':
      return c.red('disabled', color);
  }
}

function uptime(sec: number): string {
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  return h > 0 ? `${h}h${String(m).padStart(2, '0')}m` : `${m}m${String(s).padStart(2, '0')}s`;
}

/** Pure render: snapshot -> lines (testable without a terminal). */
export function renderDashboard(s: DashboardSnapshot, color = true): string[] {
  const w = Math.max(60, s.width);
  const rule = c.gray('-'.repeat(w), color);
  const lines: string[] = [];
  lines.push(
    `${c.bold('unbanned', color)}  ${c.cyan(s.address, color)}  up ${uptime(s.uptimeSec)}  token ${s.tokenOk ? c.green('ok', color) : c.red('missing', color)}`,
  );
  lines.push(rule);
  lines.push(c.dim(`${pad('tier', 15)}${pad('provider', 12)}${pad('model', 42)}status`, color));
  for (const r of s.routes) {
    lines.push(`${pad(r.tier, 15)}${pad(r.provider, 12)}${pad(truncate(r.model, 40), 42)}${statusText(r, color)}`);
  }
  lines.push(rule);
  if (s.events.length === 0) lines.push(c.gray('no requests yet', color));
  for (const e of s.events) {
    const t = new Date(e.time).toISOString().slice(11, 19);
    const text = truncate(e.text, w - 10);
    const painted =
      e.kind === 'failover' || e.kind === 'failure' ? c.yellow(text, color) : e.kind === 'exhausted' ? c.red(text, color) : text;
    lines.push(`${c.gray(t, color)} ${painted}`);
  }
  lines.push(rule);
  lines.push(
    `today ${s.requests} req · ${s.failovers} failovers · in ${formatTokens(s.inputTokens)} / out ${formatTokens(s.outputTokens)} · est. saved ${c.green(formatUsd(s.savedUsd), color)} ${c.gray(`(list-price estimate; Claude Max ref $${s.maxRef}/mo)`, color)}`,
  );
  lines.push(c.gray('Ctrl+C to stop', color));
  return lines;
}

/** Live dashboard on the alternate screen; restores the terminal on exit. */
export class Dashboard {
  private timer: NodeJS.Timeout | undefined;
  private dirty = true;
  private active = false;

  constructor(
    private readonly app: App,
    private readonly address: string,
    private readonly out: NodeJS.WriteStream = process.stdout,
  ) {}

  static supported(out: NodeJS.WriteStream = process.stdout): boolean {
    return Boolean(out.isTTY) && !('NO_COLOR' in process.env);
  }

  start(): void {
    this.active = true;
    this.out.write('\x1b[?1049h\x1b[?25l');
    this.app.onEvent.add(this.markDirty);
    this.out.on('resize', this.markDirty);
    // Redraw at most 4x per second; refresh once a second for countdowns.
    let ticks = 0;
    this.timer = setInterval(() => {
      ticks++;
      if (this.dirty || ticks % 4 === 0) this.draw();
    }, 250);
    this.draw();
  }

  stop(): void {
    if (!this.active) return;
    this.active = false;
    if (this.timer) clearInterval(this.timer);
    this.app.onEvent.delete(this.markDirty);
    this.out.off('resize', this.markDirty);
    this.out.write('\x1b[?25h\x1b[?1049l');
  }

  private markDirty = () => {
    this.dirty = true;
  };

  private draw(): void {
    this.dirty = false;
    const width = (this.out.columns ?? 100) - 1;
    const lines = renderDashboard(buildSnapshot(this.app, this.address, width), true);
    this.out.write(`\x1b[H\x1b[2J${lines.join('\n')}\n`);
  }
}
