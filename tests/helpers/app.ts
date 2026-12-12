import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { type App, createApp } from '../../src/app.js';
import { DEFAULT_CONFIG, resolveKeys, type UnbannedConfig } from '../../src/config.js';
import { loadRegistry, type Registry } from '../../src/providers/registry.js';
import { startServer } from '../../src/server.js';

export const TEST_TOKEN = 'a'.repeat(64);

export interface TestRouter {
  app: App;
  server: Server;
  url: string;
  close: () => Promise<void>;
}

/** Start a router on 127.0.0.1:<random> with an in-memory state. */
export async function startTestRouter(
  opts: { keys?: Record<string, string>; registry?: Registry; config?: Partial<UnbannedConfig> } = {},
): Promise<TestRouter> {
  const registry = opts.registry ?? loadRegistry();
  const config: UnbannedConfig = {
    ...DEFAULT_CONFIG,
    token: TEST_TOKEN,
    nativeAnthropic: { openrouter: false, zai: false },
    firstByteTimeoutMs: 5000,
    totalTimeoutMs: 10000,
    ...opts.config,
  };
  const app = createApp({ registry, config, keys: resolveKeys(registry, opts.keys ?? {}, {}) });
  const server = await startServer(app, { host: '127.0.0.1', port: 0 });
  const { port } = server.address() as AddressInfo;
  return {
    app,
    server,
    url: `http://127.0.0.1:${port}`,
    close: () =>
      new Promise((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}

export function authHeaders(extra: Record<string, string> = {}): Record<string, string> {
  return { authorization: `Bearer ${TEST_TOKEN}`, 'content-type': 'application/json', ...extra };
}

/** Parse an SSE body into [event, data] pairs. */
export function parseSseBody(text: string): Array<{ event: string | undefined; data: any }> {
  return text
    .split(/\n\n/)
    .map((block) => block.trim())
    .filter(Boolean)
    .map((block) => {
      let event: string | undefined;
      const data: string[] = [];
      for (const line of block.split('\n')) {
        if (line.startsWith('event: ')) event = line.slice(7);
        else if (line.startsWith('data: ')) data.push(line.slice(6));
      }
      const raw = data.join('\n');
      let parsed: unknown = raw;
      try {
        parsed = JSON.parse(raw);
      } catch {
        // [DONE]
      }
      return { event, data: parsed };
    });
}
