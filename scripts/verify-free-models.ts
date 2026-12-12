// Diff OpenRouter's live ":free" model list against data/providers.json.
// Usage: npm run check:free   (daily CI; public endpoint, no key needed)
import { findProvider, loadRegistry } from '../src/providers/registry.js';

const reg = loadRegistry();
const registered = new Set(findProvider(reg, 'openrouter')?.freeModels ?? []);

const res = await fetch('https://openrouter.ai/api/v1/models', { signal: AbortSignal.timeout(30_000) });
if (!res.ok) {
  console.error(`OpenRouter /models returned ${res.status}`);
  process.exit(1);
}
const body = (await res.json()) as { data?: Array<{ id: string; supported_parameters?: string[] }> };
const live = new Map<string, boolean>();
for (const m of body.data ?? []) if (m.id.endsWith(':free')) live.set(m.id, (m.supported_parameters ?? []).includes('tools'));

const added = [...live.keys()].filter((id) => !registered.has(id)).sort();
const removed = [...registered].filter((id) => !live.has(id)).sort();
const noTools = [...registered].filter((id) => live.get(id) === false).sort();

console.log(`live :free models: ${live.size}, registry: ${registered.size}`);
for (const id of added) console.log(`+ ${id}${live.get(id) ? '' : ' (no tools)'}`);
for (const id of removed) console.log(`- ${id}`);
for (const id of noTools) console.log(`! ${id} no longer advertises tools`);

if (added.length || removed.length || noTools.length) {
  console.log('\nRegistry differs from the live list. Update data/providers.json with a source and verifiedAt.');
  process.exit(1);
}
console.log('registry matches the live list');
