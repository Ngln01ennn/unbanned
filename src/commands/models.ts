import { createApp } from '../app.js';
import type { RouteStatus } from '../routing/health.js';
import { routeKey } from '../routing/limits.js';
import { StateStore } from '../routing/state.js';
import { c, table } from '../util/term.js';

function statusLabel(st: RouteStatus): string {
  switch (st.state) {
    case 'ok':
      return c.green('ok');
    case 'cooldown':
      return c.yellow(`cooldown ${st.seconds}s`);
    case 'circuit-open':
      return c.red(`circuit open ${st.seconds}s`);
    case 'disabled':
      return c.red(`disabled: ${st.reason}`);
  }
}

export function modelsCommand(): number {
  // Read-only view: the state is loaded, never written.
  const app = createApp({ state: new StateStore(undefined, 60_000) });
  const rows = [['tier', 'slot', 'provider', 'model', 'key', 'status']];
  for (const [tier, def] of Object.entries(app.registry.tiers)) {
    for (const [provider, model] of def.routes) {
      const hasKey = app.keys.keys.has(provider);
      const route = app.router.makeRoute(provider, model, 'anthropic');
      const st = app.health.status(routeKey(provider, model), route?.buckets ?? []);
      rows.push([tier, def.claudeSlot, provider, model, hasKey ? c.green('yes') : c.gray('no'), hasKey ? statusLabel(st) : c.gray('-')]);
    }
  }
  console.log(table(rows));
  console.log(c.gray('\nPin a route with model "<provider>/<model>", e.g. groq/openai/gpt-oss-120b.'));
  return 0;
}
