// HEAD/GET every signup and source URL in the registry. Exit 1 on failures.
// Usage: npm run check:links   (runs in the daily CI job; no secrets needed)
import { loadRegistry } from '../src/providers/registry.js';

const reg = loadRegistry();
const urls = new Set<string>();
for (const p of reg.providers) {
  urls.add(p.signupUrl);
  for (const s of p.sources) urls.add(s);
}
for (const l of reg.local) for (const s of l.sources) urls.add(s);
for (const g of reg.graveyard) if (g.source) urls.add(g.source);

// API endpoints that need auth answer 401/403 without a key: that still proves they exist.
const OK_STATUSES = new Set([200, 201, 204, 301, 302, 303, 307, 308, 401, 403, 405]);

async function check(url: string): Promise<string | undefined> {
  for (const method of ['HEAD', 'GET']) {
    try {
      const res = await fetch(url, {
        method,
        redirect: 'follow',
        signal: AbortSignal.timeout(20_000),
        headers: { 'user-agent': 'unbanned-link-check' },
      });
      await res.body?.cancel();
      if (OK_STATUSES.has(res.status)) return undefined;
      if (method === 'GET') return `${res.status}`;
    } catch (err) {
      if (method === 'GET') return (err as Error).message;
    }
  }
  return 'unreachable';
}

const failures: string[] = [];
for (const url of urls) {
  const problem = await check(url);
  console.log(`${problem ? 'FAIL' : 'ok  '} ${url}${problem ? ` (${problem})` : ''}`);
  if (problem) failures.push(`${url}: ${problem}`);
}
if (failures.length > 0) {
  console.log(`\n${failures.length} of ${urls.size} links failed`);
  process.exit(1);
}
console.log(`\nall ${urls.size} links ok`);
