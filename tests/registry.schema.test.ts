import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { checkRegistryConsistency, loadRegistry, readDataJson } from '../src/providers/registry.js';
import { type Schema, validateSchema } from '../src/util/json-schema.js';

const schema = readDataJson('providers.schema.json') as Schema;

describe('registry', () => {
  it('data/providers.json is valid against the schema', () => {
    assert.deepEqual(validateSchema(loadRegistry(), schema), []);
  });

  it('every tier route points at a listed free model of a known provider', () => {
    assert.deepEqual(checkRegistryConsistency(loadRegistry()), []);
  });

  it('the schema rejects broken entries', () => {
    const reg = JSON.parse(JSON.stringify(loadRegistry())) as any;
    reg.providers[0].signupUrl = 'not a url';
    delete reg.providers[1].sources;
    reg.providers[2].surprise = true;
    reg.tiers['free-fast'].claudeSlot = 'gpt';
    const errors = validateSchema(reg, schema).map((e) => e.message);
    assert.ok(errors.some((m) => m.includes('URI')));
    assert.ok(errors.some((m) => m.includes('missing required "sources"')));
    assert.ok(errors.some((m) => m.includes('unexpected property "surprise"')));
    assert.ok(errors.some((m) => m.includes('must be one of')));
  });

  it('the consistency check catches a tier route to a non-free model', () => {
    const reg = loadRegistry();
    reg.tiers['free-strong']?.routes.push(['gemini', 'gemini-4-carbon']);
    assert.match(checkRegistryConsistency(reg).join('\n'), /gemini-4-carbon/);
  });

  it('prices.json is sourced, dated and marked as an estimate', () => {
    const prices = readDataJson('prices.json') as any;
    assert.equal(prices.estimate, true);
    assert.match(prices.source, /^https:\/\//);
    assert.match(prices.checkedAt, /^\d{4}-\d{2}-\d{2}$/);
    assert.equal(prices.subscriptionReference.usdPerMonth, 200);
    for (const slot of ['opus', 'sonnet', 'haiku']) assert.equal(typeof prices.slots[slot].input, 'number');
  });
});
