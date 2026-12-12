export interface ParsedArgs {
  command: string;
  positionals: string[];
  flags: Record<string, string | boolean>;
}

const VALUE_FLAGS = new Set(['port', 'host']);

/** Hand-rolled parser: `cmd [sub] --flag --key value --key=value`. */
export function parseArgs(argv: string[]): ParsedArgs {
  const positionals: string[] = [];
  const flags: Record<string, string | boolean> = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i] ?? '';
    if (arg === '-h') flags.help = true;
    else if (arg === '-v') flags.version = true;
    else if (arg.startsWith('--')) {
      const body = arg.slice(2);
      const eq = body.indexOf('=');
      if (eq !== -1) flags[body.slice(0, eq)] = body.slice(eq + 1);
      else if (VALUE_FLAGS.has(body) && argv[i + 1] !== undefined && !(argv[i + 1] ?? '').startsWith('-')) {
        flags[body] = argv[++i] ?? '';
      } else flags[body] = true;
    } else positionals.push(arg);
  }
  const command = positionals.shift() ?? 'start';
  return { command, positionals, flags };
}

export function flagString(flags: ParsedArgs['flags'], name: string): string | undefined {
  const v = flags[name];
  return typeof v === 'string' ? v : undefined;
}

export function flagPort(flags: ParsedArgs['flags'], fallback: number): number {
  const raw = flagString(flags, 'port');
  if (raw === undefined) return fallback;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 1 || n > 65535) throw new Error(`invalid --port "${raw}"`);
  return n;
}
