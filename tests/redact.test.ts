import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import { log, setLogSink } from '../src/util/log.js';
import { clearSecrets, maskKey, redact, registerSecret } from '../src/util/redact.js';

afterEach(() => clearSecrets());

describe('redaction', () => {
  it('replaces registered secrets everywhere', () => {
    registerSecret('super-secret-key-123');
    assert.equal(redact('key=super-secret-key-123 again super-secret-key-123'), 'key=[REDACTED] again [REDACTED]');
  });

  it('masks key shapes and auth headers by pattern', () => {
    const line = redact(
      'authorization: Bearer abcdefghijklmnop x-api-key: zzzzzzzzzzzz gsk_ABCDEFGHIJKLMNOP AIzaSyA1234567890abcdefghijklmn ?key=foo',
    );
    for (const secret of ['abcdefghijklmnop', 'zzzzzzzzzzzz', 'ABCDEFGHIJKLMNOP', '1234567890abcdefghijklmn', 'key=foo']) {
      assert.ok(!line.includes(secret), `${secret} leaked: ${line}`);
    }
  });

  it('redacts every log line', () => {
    registerSecret('nvapi-ABCDEFGH12345678');
    const lines: string[] = [];
    setLogSink((_level, line) => lines.push(line));
    log.info('calling with', 'nvapi-ABCDEFGH12345678', { auth: 'Bearer nvapi-ABCDEFGH12345678' });
    log.error(new Error('failed for nvapi-ABCDEFGH12345678'));
    assert.equal(lines.length, 2);
    for (const l of lines) assert.ok(!l.includes('ABCDEFGH12345678'), l);
  });

  it('maskKey never shows the full key', () => {
    assert.equal(maskKey('short'), '****');
    assert.equal(maskKey('gsk_1234567890'), 'gsk_…(14 chars)');
  });
});
