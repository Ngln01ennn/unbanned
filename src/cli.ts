#!/usr/bin/env node
import { readFileSync } from 'node:fs';
import { parseArgs } from './cli-args.js';
import { doctorCommand } from './commands/doctor.js';
import { modelsCommand } from './commands/models.js';
import { setupCommand } from './commands/setup.js';
import { startCommand } from './commands/start.js';
import { statsCommand } from './commands/stats.js';
import { uninstallCommand } from './commands/uninstall.js';
import { log } from './util/log.js';

function version(): string {
  try {
    const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as { version?: string };
    return pkg.version ?? '0.0.0';
  } catch {
    return '0.0.0';
  }
}

const HELP = `unbanned: run Claude Code, Codex, Cline & OpenCode on free AI APIs.
One command. Auto-failover. $0.

Usage: unbanned [command] [flags]

Commands:
  start               Router + live dashboard (default)
                        --no-tui  --port <n>  --host <h>  --local  --debug  --show-thinking
  setup               Interactive key wizard (keys -> ~/.unbanned/keys.json)
  setup <client>      Configure a client: claude | codex | cline | opencode | cursor
                        --print   only print the config, write nothing
  doctor              Live checks per provider: auth, chat, streaming tool call, rate-limit headers
                        --dry-run no network: validate registry, config, token and paths
  stats               Today's requests, tokens and estimated $ saved   --json
  models              Tiers and routes with key / cooldown status
  uninstall           Restore the latest ~/.claude/settings.json backup

Flags:
  -h, --help          Show help
  -v, --version       Show version

Official free tiers only, one key per provider. Docs: https://github.com/Ngln01ennn/unbanned`;

const COMMAND_HELP: Record<string, string> = {
  start:
    'unbanned start [--no-tui] [--port <n>] [--host <h>] [--local] [--debug] [--show-thinking]\n  Starts the router on 127.0.0.1:8787. --host other than loopback must be passed explicitly.',
  setup:
    'unbanned setup              interactive key wizard\nunbanned setup <client>     claude | codex | cline | opencode | cursor   [--print]',
  doctor: 'unbanned doctor [--dry-run]\n  Exit code 0 when all checks pass, 1 otherwise.',
  stats: 'unbanned stats [--json]',
  models: 'unbanned models',
  uninstall: 'unbanned uninstall\n  Restores the latest settings.json.unbanned-backup-* (keeps a copy of the current file).',
};

async function main(argv: string[]): Promise<number> {
  const { command, positionals, flags } = parseArgs(argv);
  if (flags.version === true) {
    console.log(version());
    return 0;
  }
  if (flags.help === true || command === 'help') {
    const topic = command === 'help' ? positionals[0] : command;
    console.log((topic && argv.some((a) => a === topic) && COMMAND_HELP[topic]) || HELP);
    return 0;
  }
  switch (command) {
    case 'start':
      return startCommand(flags);
    case 'setup':
      return setupCommand(positionals, flags);
    case 'doctor':
      return doctorCommand(flags);
    case 'stats':
      return statsCommand(flags);
    case 'models':
      return modelsCommand();
    case 'uninstall':
      return uninstallCommand();
    default:
      console.error(`Unknown command "${command}".\n\n${HELP}`);
      return 1;
  }
}

main(process.argv.slice(2)).then(
  (code) => {
    process.exitCode = code;
  },
  (err: unknown) => {
    log.error(err instanceof Error ? err.message : String(err));
    process.exitCode = 1;
  },
);
