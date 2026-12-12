import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { AnthropicEvent, OpenAIChatChunk } from '../../src/types.js';
import { SseParser } from '../../src/util/sse.js';

export function fixturePath(name: string): string {
  return fileURLToPath(new URL(`../fixtures/${name}`, import.meta.url));
}

export function readFixture(name: string): string {
  return readFileSync(fixturePath(name), 'utf8');
}

export function fixtureJson<T>(name: string): T {
  return JSON.parse(readFixture(name)) as T;
}

/** Parse an OpenAI SSE text into chunks (stops at [DONE]). */
export function chunksFromSse(text: string): OpenAIChatChunk[] {
  const p = new SseParser();
  const msgs = [...p.push(text), ...p.end()];
  const out: OpenAIChatChunk[] = [];
  for (const m of msgs) {
    if (m.data.trim() === '[DONE]') break;
    out.push(JSON.parse(m.data) as OpenAIChatChunk);
  }
  return out;
}

export function eventNames(events: AnthropicEvent[]): string[] {
  return events.map((e) => {
    if (e.event === 'content_block_start') return `start:${(e.data.content_block as { type: string }).type}`;
    if (e.event === 'content_block_delta') return `delta:${(e.data.delta as { type: string }).type}`;
    if (e.event === 'content_block_stop') return 'stop';
    return e.event;
  });
}
