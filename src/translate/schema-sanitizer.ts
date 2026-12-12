import type { JsonObject } from '../types.js';

/** Keys removed for every provider, wherever they appear in a schema. */
const ALWAYS_STRIP = new Set(['$schema', 'strict', 'defer_loading', 'cache_control', 'eager_input_streaming']);

/** Gemini's OpenAI-compatible endpoint accepts only these string formats. */
const GEMINI_FORMATS = new Set(['enum', 'date-time']);

export type SchemaMode = 'default' | 'gemini';

export interface SanitizeOptions {
  mode: SchemaMode;
  /** Safe mode: maximum cleanup after a 400 schema error. */
  safe?: boolean;
}

/** Keywords whose value is a map of name -> schema (names must be kept). */
const SCHEMA_MAPS = new Set(['properties', 'patternProperties', '$defs', 'definitions']);
/** Keywords whose value is a single schema. */
const SCHEMA_SINGLE = new Set(['items', 'additionalProperties', 'not', 'contains', 'propertyNames', 'if', 'then', 'else']);
/** Keywords whose value is a list of schemas. */
const SCHEMA_LISTS = new Set(['anyOf', 'oneOf', 'allOf', 'prefixItems']);

export function sanitizeSchema(schema: unknown, opts: SanitizeOptions): JsonObject {
  const cleaned = walk(schema, opts);
  if (!isObject(cleaned)) return { type: 'object', properties: {} };
  if (cleaned.type === undefined && cleaned.properties !== undefined) cleaned.type = 'object';
  if (cleaned.type === 'object' && cleaned.properties === undefined) cleaned.properties = {};
  return cleaned;
}

function walk(node: unknown, opts: SanitizeOptions): unknown {
  if (Array.isArray(node)) return node.map((n) => walk(n, opts));
  if (!isObject(node)) return node;

  const strict = opts.mode === 'gemini' || opts.safe === true;
  const out: JsonObject = {};
  for (const [key, value] of Object.entries(node)) {
    if (ALWAYS_STRIP.has(key)) continue;
    if (strict && key === 'additionalProperties') continue;
    if (key === 'format' && typeof value === 'string') {
      if (opts.safe) continue;
      if (opts.mode === 'gemini' && !GEMINI_FORMATS.has(value)) continue;
    }
    if (opts.safe && (key === 'examples' || key === 'default' || key === '$comment')) continue;

    if (SCHEMA_MAPS.has(key) && isObject(value)) {
      const map: JsonObject = {};
      for (const [name, sub] of Object.entries(value)) map[name] = walk(sub, opts);
      out[key] = map;
    } else if (SCHEMA_SINGLE.has(key) && isObject(value)) {
      out[key] = walk(value, opts);
    } else if (SCHEMA_LISTS.has(key) && Array.isArray(value)) {
      out[key] = value.map((v) => walk(v, opts));
    } else {
      out[key] = value;
    }
  }
  return out;
}

function isObject(v: unknown): v is JsonObject {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}
