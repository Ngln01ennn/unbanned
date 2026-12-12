import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { OpenAIChatRequest } from '../../src/types.js';

export type Behavior = 'agent' | 'rate-limit' | 'server-error' | 'midstream-error' | 'error-chunk';

export interface RecordedRequest {
  provider: string;
  path: string;
  auth: string | undefined;
  body: OpenAIChatRequest;
}

/**
 * Fake OpenAI-compatible upstream. Paths look like /<provider>/v1/chat/completions
 * so one server can play several providers.
 */
export class MockUpstream {
  readonly requests: RecordedRequest[] = [];
  readonly behaviors: Record<string, Behavior> = {};
  private server: Server | undefined;
  url = '';

  async start(): Promise<void> {
    this.server = createServer((req, res) => void this.handle(req, res));
    await new Promise<void>((resolve) => this.server?.listen(0, '127.0.0.1', resolve));
    const { port } = this.server.address() as AddressInfo;
    this.url = `http://127.0.0.1:${port}`;
  }

  stop(): Promise<void> {
    return new Promise((resolve) => {
      this.server?.closeAllConnections();
      this.server?.close(() => resolve());
    });
  }

  private async handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    const [, provider = '', ...rest] = (req.url ?? '').split('/');
    const path = `/${rest.join('/')}`;
    if (path !== '/v1/chat/completions') {
      res.writeHead(404).end();
      return;
    }
    const body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as OpenAIChatRequest;
    this.requests.push({ provider, path, auth: req.headers.authorization, body });
    const behavior = this.behaviors[provider] ?? 'agent';

    if (behavior === 'rate-limit') {
      res.writeHead(429, { 'content-type': 'application/json', 'retry-after': '30' });
      res.end(JSON.stringify({ error: { message: 'Rate limit reached', code: 'rate_limit_exceeded' } }));
      return;
    }
    if (behavior === 'server-error') {
      res.writeHead(503, { 'content-type': 'application/json' });
      res.end('{"error":{"message":"unavailable"}}');
      return;
    }

    const last = body.messages[body.messages.length - 1];
    const wantsTool = last?.role !== 'tool' && (body.tools?.length ?? 0) > 0;

    if (!body.stream) {
      const message = wantsTool
        ? {
            role: 'assistant',
            content: null,
            tool_calls: [{ id: 'call_e2e', type: 'function', function: { name: 'Read', arguments: '{"file_path":"README.md"}' } }],
          }
        : { role: 'assistant', content: 'The file says hello.' };
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(
        JSON.stringify({
          id: 'x',
          choices: [{ index: 0, message, finish_reason: wantsTool ? 'tool_calls' : 'stop' }],
          usage: { prompt_tokens: 50, completion_tokens: 9 },
        }),
      );
      return;
    }

    res.writeHead(200, { 'content-type': 'text/event-stream', 'x-ratelimit-remaining-requests': '29' });
    const send = (obj: unknown) => res.write(`data: ${JSON.stringify(obj)}\n\n`);
    if (behavior === 'error-chunk') {
      send({ error: { message: 'Provider returned error', code: 429 } });
      res.end();
      return;
    }
    if (behavior === 'midstream-error') {
      send({ choices: [{ index: 0, delta: { content: 'Partial' } }] });
      send({ error: { message: 'upstream exploded', code: 502 } });
      res.end();
      return;
    }
    if (wantsTool) {
      send({ choices: [{ index: 0, delta: { role: 'assistant', content: 'Reading.' } }] });
      send({
        choices: [
          { index: 0, delta: { tool_calls: [{ index: 0, id: 'call_e2e', type: 'function', function: { name: 'Read', arguments: '' } }] } },
        ],
      });
      send({ choices: [{ index: 0, delta: { tool_calls: [{ index: 0, function: { arguments: '{"file_path":' } }] } }] });
      send({ choices: [{ index: 0, delta: { tool_calls: [{ index: 0, function: { arguments: ' "README.md"}' } }] } }] });
      send({ choices: [{ index: 0, delta: {}, finish_reason: 'tool_calls' }] });
    } else {
      send({ choices: [{ index: 0, delta: { role: 'assistant', content: 'The file ' } }] });
      send({ choices: [{ index: 0, delta: { content: 'says hello.' } }] });
      send({ choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] });
    }
    send({ choices: [], usage: { prompt_tokens: 50, completion_tokens: 9 } });
    res.write('data: [DONE]\n\n');
    res.end();
  }
}
