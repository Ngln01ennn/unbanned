import type { ServerResponse } from 'node:http';

export interface SseMessage {
  event?: string;
  data: string;
}

/**
 * Incremental SSE parser. Feed it decoded text; it returns complete messages.
 * Handles \n, \r\n and \r line endings and multi-line `data:` fields.
 */
export class SseParser {
  private buffer = '';
  private event: string | undefined;
  private data: string[] = [];

  push(text: string): SseMessage[] {
    this.buffer += text;
    const out: SseMessage[] = [];
    for (;;) {
      const m = /\r\n|\n|\r/.exec(this.buffer);
      if (!m) break;
      // A lone trailing \r might be the first half of \r\n: wait for more input.
      if (m[0] === '\r' && m.index === this.buffer.length - 1) break;
      const line = this.buffer.slice(0, m.index);
      this.buffer = this.buffer.slice(m.index + m[0].length);
      this.line(line, out);
    }
    return out;
  }

  /** Flush a final message that was not terminated by a blank line. */
  end(): SseMessage[] {
    const out: SseMessage[] = [];
    if (this.buffer.length > 0) {
      this.line(this.buffer, out);
      this.buffer = '';
    }
    this.line('', out);
    return out;
  }

  private line(line: string, out: SseMessage[]): void {
    if (line === '') {
      if (this.data.length > 0) {
        const msg: SseMessage = { data: this.data.join('\n') };
        if (this.event !== undefined) msg.event = this.event;
        out.push(msg);
      }
      this.event = undefined;
      this.data = [];
      return;
    }
    if (line.startsWith(':')) return;
    const idx = line.indexOf(':');
    const field = idx === -1 ? line : line.slice(0, idx);
    let value = idx === -1 ? '' : line.slice(idx + 1);
    if (value.startsWith(' ')) value = value.slice(1);
    if (field === 'event') this.event = value;
    else if (field === 'data') this.data.push(value);
  }
}

/** Async-iterate SSE messages from a web ReadableStream of bytes. */
export async function* readSse(body: ReadableStream<Uint8Array>, onChunk?: (bytes: Uint8Array) => void): AsyncGenerator<SseMessage> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  const parser = new SseParser();
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        onChunk?.(value);
        for (const m of parser.push(decoder.decode(value, { stream: true }))) yield m;
      }
    }
    for (const m of parser.push(decoder.decode())) yield m;
    for (const m of parser.end()) yield m;
  } finally {
    reader.releaseLock();
  }
}

export function formatSse(event: string | undefined, data: unknown): string {
  const payload = typeof data === 'string' ? data : JSON.stringify(data);
  return `${event ? `event: ${event}\n` : ''}data: ${payload}\n\n`;
}

/**
 * Writes SSE to a client without buffering: flushes headers, disables Nagle,
 * and sends a ping event while the upstream is silent.
 */
export class SseWriter {
  private pingTimer: NodeJS.Timeout | undefined;
  private lastWrite = Date.now();
  private closed = false;

  constructor(
    private readonly res: ServerResponse,
    private readonly opts: { pingMs: number; pingEvent?: () => string | undefined } = { pingMs: 12_000 },
  ) {}

  open(extraHeaders: Record<string, string> = {}): void {
    this.res.writeHead(200, {
      'content-type': 'text/event-stream',
      'cache-control': 'no-cache',
      connection: 'keep-alive',
      ...extraHeaders,
    });
    this.res.flushHeaders();
    this.res.socket?.setNoDelay(true);
    this.res.on('close', () => this.stopPing());
    if (this.opts.pingMs > 0) {
      this.pingTimer = setInterval(
        () => {
          if (Date.now() - this.lastWrite < this.opts.pingMs) return;
          const ping = this.opts.pingEvent?.();
          if (ping) this.writeRaw(ping);
        },
        Math.max(250, Math.floor(this.opts.pingMs / 2)),
      );
      this.pingTimer.unref();
    }
  }

  get isClosed(): boolean {
    return this.closed || this.res.writableEnded || this.res.destroyed;
  }

  write(event: string | undefined, data: unknown): void {
    this.writeRaw(formatSse(event, data));
  }

  writeRaw(text: string): void {
    if (this.isClosed) return;
    this.lastWrite = Date.now();
    this.res.write(text);
  }

  end(): void {
    this.stopPing();
    if (!this.isClosed) this.res.end();
    this.closed = true;
  }

  private stopPing(): void {
    if (this.pingTimer) clearInterval(this.pingTimer);
    this.pingTimer = undefined;
  }
}
