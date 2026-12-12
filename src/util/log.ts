import { redact } from './redact.js';

export type LogLevel = 'debug' | 'info' | 'warn' | 'error';
export type LogSink = (level: LogLevel, line: string) => void;

const ORDER: Record<LogLevel, number> = { debug: 10, info: 20, warn: 30, error: 40 };

let minLevel: LogLevel = 'info';
let sink: LogSink = (_level, line) => {
  process.stderr.write(`${line}\n`);
};

export function setLogLevel(level: LogLevel): void {
  minLevel = level;
}

export function setLogSink(next: LogSink): void {
  sink = next;
}

export function isDebug(): boolean {
  return minLevel === 'debug';
}

function emit(level: LogLevel, parts: unknown[]): void {
  if (ORDER[level] < ORDER[minLevel]) return;
  const text = parts.map((p) => (typeof p === 'string' ? p : p instanceof Error ? p.message : safeJson(p))).join(' ');
  const stamp = new Date().toISOString().slice(11, 19);
  sink(level, redact(`${stamp} ${level.padEnd(5)} ${text}`));
}

function safeJson(v: unknown): string {
  try {
    return JSON.stringify(v);
  } catch {
    return String(v);
  }
}

export const log = {
  debug: (...p: unknown[]) => emit('debug', p),
  info: (...p: unknown[]) => emit('info', p),
  warn: (...p: unknown[]) => emit('warn', p),
  error: (...p: unknown[]) => emit('error', p),
};
