import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { repairJson, repairToolInput } from '../src/translate/tool-json-repair.js';

const ok = (s: string) => {
  const r = repairJson(s);
  assert.ok(r.ok, `expected repair of ${JSON.stringify(s)}`);
  return r.ok ? r.value : undefined;
};

describe('repairJson', () => {
  it('passes valid JSON through', () => assert.deepEqual(ok('{"a":1}'), { a: 1 }));
  it('empty -> {}', () => {
    assert.deepEqual(ok(''), {});
    assert.deepEqual(ok('   '), {});
  });
  it('strips markdown fences', () => assert.deepEqual(ok('```json\n{"a":1}\n```'), { a: 1 }));
  it('removes trailing commas', () => assert.deepEqual(ok('{"a":[1,2,],"b":2,}'), { a: [1, 2], b: 2 }));
  it('closes unbalanced braces and brackets', () => assert.deepEqual(ok('{"a":{"b":[1,2'), { a: { b: [1, 2] } }));
  it('closes an unterminated string', () => assert.deepEqual(ok('{"path":"src/ma'), { path: 'src/ma' }));
  it('completes a dangling colon', () => assert.deepEqual(ok('{"a":1,"b":'), { a: 1, b: null }));
  it('drops a dangling key', () => assert.deepEqual(ok('{"a":1,"b"'), { a: 1 }));
  it('unwraps double-encoded JSON strings', () => assert.deepEqual(ok('"{\\"a\\":1}"'), { a: 1 }));
  it('ignores braces inside strings', () => assert.deepEqual(ok('{"code":"if (x) { y(); }",}'), { code: 'if (x) { y(); }' }));
  it('keeps escaped quotes', () => assert.deepEqual(ok('{"q":"say \\"hi\\""'), { q: 'say "hi"' }));
  it('skips prose before the object', () => assert.deepEqual(ok('Here you go: {"a":1}'), { a: 1 }));
  it('fails on garbage', () => assert.equal(repairJson('not json at all').ok, false));
  it('fails on over-closed input', () => assert.equal(repairJson('{"a": [1, 2}}}}').ok, false));
});

describe('repairToolInput', () => {
  it('requires an object', () => {
    assert.equal(repairToolInput('[1,2]').ok, false);
    assert.equal(repairToolInput('42').ok, false);
    assert.deepEqual(repairToolInput('{"x":1,}'), { ok: true, value: { x: 1 } });
  });
});
