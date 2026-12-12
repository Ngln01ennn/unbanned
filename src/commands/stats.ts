import { readDataJson } from '../providers/registry.js';
import { StateStore } from '../routing/state.js';
import { estimateSavedUsd, Ledger, type Prices } from '../savings/ledger.js';
import { c, formatTokens, formatUsd, table } from '../util/term.js';

export function statsCommand(flags: Record<string, string | boolean>): number {
  const saved = new StateStore().load();
  const ledger = new Ledger();
  ledger.load(saved.ledger);
  const day = ledger.today();
  const prices = readDataJson('prices.json') as Prices;
  const savedUsd = estimateSavedUsd(day, prices);

  if (flags.json === true) {
    const out = {
      date: day.date,
      requests: day.requests,
      failovers: day.failovers,
      exhausted: day.exhausted,
      providers: day.providers,
      estimatedSavedUsd: Number(savedUsd.toFixed(4)),
      estimate: true,
      pricesCheckedAt: prices.checkedAt,
      pricesSource: prices.source,
      subscriptionReference: prices.subscriptionReference,
    };
    console.log(JSON.stringify(out, null, 2));
    return 0;
  }

  console.log(`${c.bold('unbanned stats')}  ${day.date} (UTC)`);
  const providers = Object.entries(day.providers);
  if (day.requests === 0 && providers.length === 0) {
    console.log('no requests yet');
  } else {
    const rows = [['provider', 'requests', 'input', 'output', 'failures']];
    for (const [id, p] of providers) {
      rows.push([id, String(p.requests), formatTokens(p.inputTokens), formatTokens(p.outputTokens), String(p.failures)]);
    }
    console.log(table(rows));
    console.log(`\nrequests ${day.requests} · failovers ${day.failovers} · exhausted ${day.exhausted}`);
  }
  console.log(
    `est. saved today: ${c.green(formatUsd(savedUsd))} at Anthropic list prices (estimate; prices checked ${prices.checkedAt}, ${prices.source})`,
  );
  console.log(`reference: ${prices.subscriptionReference.name} $${prices.subscriptionReference.usdPerMonth}/mo`);
  return 0;
}
