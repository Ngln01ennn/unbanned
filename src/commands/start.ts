import { createApp } from '../app.js';
import { flagPort, flagString } from '../cli-args.js';
import { loadConfig } from '../config.js';
import { displayPath, paths } from '../paths.js';
import { StateStore } from '../routing/state.js';
import { isLoopback, startServer } from '../server.js';
import { Dashboard } from '../tui/dashboard.js';
import { log, setLogLevel, setLogSink } from '../util/log.js';
import { c } from '../util/term.js';

export async function startCommand(flags: Record<string, string | boolean>): Promise<number> {
  const config = loadConfig();
  if (!config.token) {
    console.error(`No router token in ${displayPath(paths.config())}. Run: npx unbanned setup`);
    return 1;
  }
  const port = flagPort(flags, config.port);
  const explicitHost = flagString(flags, 'host');
  const host = explicitHost ?? config.host;
  if (!isLoopback(host)) {
    if (!explicitHost) {
      console.error(`Refusing to bind ${host}: pass --host ${host} explicitly to expose the router.`);
      return 1;
    }
    console.error(c.yellow(`WARNING: binding ${host}. Anyone who can reach this address and has the token can use your keys.`));
  }
  if (flags.debug === true) setLogLevel('debug');
  if (flags.local === true) config.preferLocal = true;
  if (flags['show-thinking'] === true) config.showThinking = true;

  const state = new StateStore();
  const app = createApp({ config, state });
  if (app.keys.keys.size === 0) {
    console.error(c.yellow('No provider keys found. Run `npx unbanned setup` (local runtimes only until then).'));
  }
  await app.refreshLocal();
  const localTimer = setInterval(() => void app.refreshLocal(), 30_000);
  localTimer.unref();

  let server: Awaited<ReturnType<typeof startServer>>;
  try {
    server = await startServer(app, { host, port });
  } catch (err) {
    const e = err as NodeJS.ErrnoException;
    console.error(e.code === 'EADDRINUSE' ? `Port ${port} is in use. Try --port <n>.` : `Could not start: ${e.message}`);
    return 1;
  }
  const address = `http://${host.includes(':') ? `[${host}]` : host}:${port}`;

  const useTui = flags['no-tui'] !== true && flags.debug !== true && Dashboard.supported();
  const dashboard = useTui ? new Dashboard(app, address) : undefined;
  if (dashboard) {
    setLogSink(() => {}); // the dashboard shows events; keep the screen clean
    dashboard.start();
  } else {
    log.info(`unbanned listening on ${address} (${app.keys.keys.size} provider keys)`);
    app.onEvent.add((e) => log.info(`[${e.kind}] ${e.text}`));
  }

  return new Promise<number>((resolve) => {
    let stopping = false;
    const stop = () => {
      if (stopping) return;
      stopping = true;
      dashboard?.stop();
      app.close();
      server.close(() => resolve(0));
      server.closeAllConnections();
      setTimeout(() => resolve(0), 2000).unref();
    };
    process.once('SIGINT', stop);
    process.once('SIGTERM', stop);
    process.once('exit', () => dashboard?.stop());
  });
}
