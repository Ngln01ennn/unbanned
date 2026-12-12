import { existsSync } from 'node:fs';
import { createApp } from '../app.js';
import { loadConfig, loadKeyFile, resolveKeys } from '../config.js';
import { displayPath, paths } from '../paths.js';
import type { OpenAICompatProvider } from '../providers/base.js';
import { type CloudProvider, checkRegistryConsistency, loadRegistry, type Registry, readDataJson } from '../providers/registry.js';
import { repairToolInput } from '../translate/tool-json-repair.js';
import type { OpenAIChatChunk, OpenAIChatResponse } from '../types.js';
import { type Schema, validateSchema } from '../util/json-schema.js';
import { readSse } from '../util/sse.js';
import { c, table } from '../util/term.js';

const PROBE_TIMEOUT = { firstByteMs: 20_000, totalMs: 45_000 };

/** Items the registry marks UNVERIFIED; doctor probes or reports each. */
export function unverifiedItems(reg: Registry): string[] {
  const items: string[] = [];
  for (const p of reg.providers) {
    if (p.cardRequired === null || /UNVERIFIED/i.test(p.cardNote)) items.push(`${p.id}: card/phone requirement (${p.cardNote})`);
    if (p.protocolNotes && /UNVERIFIED/i.test(p.protocolNotes)) items.push(`${p.id}: ${p.protocolNotes}`);
    if (p.freeModelsNote && /UNVERIFIED/i.test(p.freeModelsNote)) items.push(`${p.id}: ${p.freeModelsNote}`);
    if (/UNVERIFIED|doctor must confirm/i.test(p.limits.note ?? '')) items.push(`${p.id}: ${p.limits.note}`);
    if (!p.limits.published) items.push(`${p.id}: limits not published; doctor prints live rate-limit headers`);
  }
  return items;
}

export function validateRegistryFiles(): { registry: Registry | undefined; errors: string[] } {
  const errors: string[] = [];
  let registry: Registry | undefined;
  try {
    registry = loadRegistry();
  } catch (err) {
    return { registry: undefined, errors: [`data/providers.json: ${(err as Error).message}`] };
  }
  try {
    const schema = readDataJson('providers.schema.json') as Schema;
    for (const e of validateSchema(registry, schema)) errors.push(`schema ${e.path}: ${e.message}`);
  } catch (err) {
    errors.push(`data/providers.schema.json: ${(err as Error).message}`);
  }
  errors.push(...checkRegistryConsistency(registry));
  try {
    const prices = readDataJson('prices.json') as { source?: string; checkedAt?: string; estimate?: boolean };
    if (!prices.source || !prices.checkedAt || prices.estimate !== true)
      errors.push('data/prices.json: needs source, checkedAt and estimate: true');
  } catch (err) {
    errors.push(`data/prices.json: ${(err as Error).message}`);
  }
  return { registry, errors };
}

export async function doctorCommand(flags: Record<string, string | boolean>): Promise<number> {
  const { registry, errors } = validateRegistryFiles();
  console.log(c.bold('unbanned doctor') + (flags['dry-run'] === true ? c.gray(' (dry run, no network)') : ''));
  if (!registry || errors.length > 0) {
    console.log(c.red('registry: FAIL'));
    for (const e of errors) console.log(`  - ${e}`);
    return 1;
  }
  const tierRoutes = Object.values(registry.tiers).reduce((n, t) => n + t.routes.length, 0);
  console.log(
    `${c.green('registry: ok')}  ${registry.providers.length} providers, ${registry.local.length} local runtimes, ${Object.keys(registry.tiers).length} tiers / ${tierRoutes} routes, verified ${registry.verifiedAt}`,
  );

  const config = loadConfig();
  const keys = resolveKeys(registry, loadKeyFile());
  console.log(
    `config  : ${existsSync(paths.config()) ? 'found' : c.yellow('missing (run `unbanned setup`)')}  ${displayPath(paths.config())}`,
  );
  console.log(`token   : ${config.token ? c.green('present') : c.yellow('missing (run `unbanned setup`)')}`);
  console.log(`router  : http://${config.host}:${config.port}`);
  console.log(`keys    : ${keys.keys.size}/${registry.providers.length} providers  ${displayPath(paths.keys())}`);
  for (const p of registry.providers) {
    const src = keys.source.get(p.id);
    console.log(`  ${p.id.padEnd(11)} ${src ? c.green(`set (${src === 'env' ? p.envKey : 'keys.json'})`) : c.gray('not set')}`);
  }
  console.log(`claude  : ${existsSync(paths.claudeSettings()) ? 'found' : 'not found'}  ${displayPath(paths.claudeSettings())}`);
  console.log(`codex   : ${existsSync(paths.codexConfig()) ? 'found' : 'not found'}  ${displayPath(paths.codexConfig())}`);
  console.log(`state   : ${existsSync(paths.state()) ? 'found' : 'none yet'}  ${displayPath(paths.state())}`);

  if (flags['dry-run'] === true) {
    console.log(`\n${c.bold('plan')} (live run probes each configured provider):`);
    for (const p of registry.providers) {
      const model = probeModel(registry, p);
      const mark = keys.keys.has(p.id) ? c.green('will probe') : c.gray('skip (no key)');
      console.log(
        `  ${p.id.padEnd(11)} ${mark}  /models -> 1-token chat${model ? ` (${model})` : ''} -> streaming get_time tool call -> rate-limit headers`,
      );
    }
    console.log(
      `  ${'zai'.padEnd(11)} ${keys.keys.has('zai') ? c.green('will probe') : c.gray('skip (no key)')}  Anthropic endpoint with a free key (UNVERIFIED)`,
    );
    for (const l of registry.local) console.log(`  ${l.id.padEnd(11)} reachability of ${l.anthropicBaseUrl}`);
    console.log(`\n${c.bold('unverified')} (probed live or check your dashboard):`);
    for (const item of unverifiedItems(registry)) console.log(`  - ${item}`);
    return 0;
  }

  if (keys.keys.size === 0) {
    console.log(c.yellow('\nNo provider keys configured. Run `npx unbanned setup` first.'));
    return 1;
  }
  return live(registry);
}

function probeModel(reg: Registry, p: CloudProvider): string | undefined {
  for (const def of Object.values(reg.tiers)) {
    const hit = def.routes.find(([pid]) => pid === p.id);
    if (hit) return hit[1];
  }
  return p.freeModels[0];
}

interface ProbeRow {
  provider: string;
  auth: string;
  chat: string;
  tools: string;
  headers: string;
  failed: boolean;
}

async function live(registry: Registry): Promise<number> {
  const app = createApp({ registry });
  const rows: ProbeRow[] = [];
  for (const p of registry.providers) {
    if (!app.keys.keys.has(p.id)) continue;
    process.stdout.write(c.gray(`probing ${p.id}...\n`));
    const provider = app.openai(p.id);
    if (!provider) {
      rows.push({ provider: p.id, auth: c.red('no base URL (missing extra env?)'), chat: '-', tools: '-', headers: '-', failed: true });
      continue;
    }
    rows.push(await probeProvider(registry, p, provider));
  }

  console.log('');
  console.log(
    table([
      ['provider', 'auth /models', 'chat', 'stream tool call', 'rate-limit headers'],
      ...rows.map((r) => [r.provider, r.auth, r.chat, r.tools, r.headers]),
    ]),
  );

  if (app.keys.keys.has('zai')) console.log(`\nzai Anthropic endpoint (UNVERIFIED for free keys): ${await probeZaiAnthropic(app)}`);
  for (const l of registry.local) {
    const ok = await app.anthropic(l.id)?.reachable();
    console.log(`${l.id}: ${ok ? c.green('reachable') : c.gray('not running')} (${l.anthropicBaseUrl})`);
  }
  const failed = rows.filter((r) => r.failed).length;
  console.log(failed === 0 ? c.green('\nall configured providers passed') : c.red(`\n${failed} provider(s) failed`));
  return failed === 0 ? 0 : 1;
}

async function probeProvider(registry: Registry, p: CloudProvider, provider: OpenAICompatProvider): Promise<ProbeRow> {
  const row: ProbeRow = { provider: p.id, auth: '', chat: '-', tools: '-', headers: '-', failed: false };
  let modelIds: string[] = [];
  try {
    const { response, done } = await provider.models(PROBE_TIMEOUT);
    const text = await response.text();
    done();
    if (!response.ok) {
      row.auth = c.red(`FAIL ${response.status}`);
      row.failed = true;
      return row;
    }
    try {
      const j = JSON.parse(text) as { data?: Array<{ id?: string }> };
      modelIds = (j.data ?? []).map((m) => m.id ?? '').filter(Boolean);
    } catch {
      // some providers return a non-list body; auth still passed
    }
    row.auth = c.green(`ok (${modelIds.length} models)`);
  } catch (err) {
    row.auth = c.red(`FAIL ${(err as Error).message}`);
    row.failed = true;
    return row;
  }

  let model = probeModel(registry, p);
  let unverifiedModel = false;
  if (!model && modelIds.length > 0) {
    model = modelIds[0];
    unverifiedModel = true; // e.g. Cohere: IDs UNVERIFIED in the registry
  }
  if (!model) return row;
  if (unverifiedModel) row.auth += c.yellow(` [model from /models: ${model}, unverified]`);
  if (modelIds.length > 0 && !modelIds.includes(model)) row.auth += c.yellow(` [${model} not in /models]`);

  try {
    const body = { model, messages: [{ role: 'user', content: 'Reply with: ok' }], max_tokens: 1 };
    const { response, done } = await provider.chat(body, PROBE_TIMEOUT);
    const text = await response.text();
    done();
    const rl: string[] = [];
    response.headers.forEach((v, k) => {
      if (/ratelimit|retry-after/i.test(k)) rl.push(`${k.replace('x-ratelimit-', '')}=${v}`);
    });
    row.headers = rl.length > 0 ? rl.join(' ') : c.gray('none sent');
    if (response.ok) {
      const j = JSON.parse(text) as OpenAIChatResponse;
      row.chat = Array.isArray(j.choices) ? c.green('ok') : c.yellow('ok (no choices)');
    } else {
      row.chat = c.red(`FAIL ${response.status}`);
      row.failed = true;
      return row;
    }
  } catch (err) {
    row.chat = c.red(`FAIL ${(err as Error).message}`);
    row.failed = true;
    return row;
  }

  row.tools = await probeStreamingTool(provider, model);
  return row;
}

/** Streaming tool-call probe: a tiny get_time tool must come back as tool_calls. */
async function probeStreamingTool(provider: OpenAICompatProvider, model: string): Promise<string> {
  const body = {
    model,
    stream: true,
    max_tokens: 256,
    messages: [
      { role: 'system', content: 'You must call the get_time tool. Do not answer in text.' },
      { role: 'user', content: 'What time is it in UTC? Use the tool.' },
    ],
    tools: [
      {
        type: 'function',
        function: {
          name: 'get_time',
          description: 'Get the current time in a timezone.',
          parameters: { type: 'object', properties: { timezone: { type: 'string' } }, required: ['timezone'] },
        },
      },
    ],
    tool_choice: 'auto',
  };
  try {
    const { response, done } = await provider.chat(body, PROBE_TIMEOUT);
    if (!response.ok || !response.body) {
      done();
      return c.red(`FAIL ${response.status}`);
    }
    let name = '';
    let args = '';
    for await (const m of readSse(response.body)) {
      if (m.data.trim() === '[DONE]') break;
      let chunk: OpenAIChatChunk;
      try {
        chunk = JSON.parse(m.data) as OpenAIChatChunk;
      } catch {
        continue;
      }
      for (const tc of chunk.choices?.[0]?.delta?.tool_calls ?? []) {
        if (tc.function?.name && !name) name = tc.function.name;
        args += tc.function?.arguments ?? '';
      }
    }
    done();
    if (name !== 'get_time') return c.red(name ? `FAIL (called ${name})` : 'FAIL (no tool call)');
    return repairToolInput(args).ok ? c.green('ok') : c.yellow('tool call, bad JSON (repair failed)');
  } catch (err) {
    return c.red(`FAIL ${(err as Error).message}`);
  }
}

async function probeZaiAnthropic(app: ReturnType<typeof createApp>): Promise<string> {
  const provider = app.anthropic('zai');
  if (!provider) return c.gray('no key');
  try {
    const { response, done } = await provider.messages(
      { model: 'GLM-4.7-Flash', max_tokens: 1, messages: [{ role: 'user', content: 'ok' }] },
      {},
      PROBE_TIMEOUT,
    );
    await response.text();
    done();
    return response.ok
      ? c.green('works with your key (set nativeAnthropic.zai: true in config.json to use it)')
      : c.yellow(`HTTP ${response.status}: not available to your key; the OpenAI endpoint stays the default`);
  } catch (err) {
    return c.red(`FAIL ${(err as Error).message}`);
  }
}
