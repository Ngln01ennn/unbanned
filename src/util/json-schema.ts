/**
 * Minimal JSON Schema (draft 2020-12 subset) validator, enough for
 * data/providers.schema.json: type, required, properties,
 * additionalProperties, items, prefixItems, enum, const, pattern,
 * minLength, minItems, maxItems, minProperties, minimum, format "uri"/"date", anyOf, oneOf, $ref (local).
 */
export type Schema = { [key: string]: unknown };

export interface SchemaError {
  path: string;
  message: string;
}

export function validateSchema(value: unknown, schema: Schema): SchemaError[] {
  const errors: SchemaError[] = [];
  check(value, schema, '$', schema, errors);
  return errors;
}

function typeOf(v: unknown): string {
  if (v === null) return 'null';
  if (Array.isArray(v)) return 'array';
  if (typeof v === 'number') return Number.isInteger(v) ? 'integer' : 'number';
  return typeof v;
}

function matchesType(v: unknown, t: string): boolean {
  const actual = typeOf(v);
  return actual === t || (t === 'number' && actual === 'integer');
}

function resolveRef(ref: string, root: Schema): Schema {
  if (!ref.startsWith('#/')) throw new Error(`unsupported $ref ${ref}`);
  let node: unknown = root;
  for (const part of ref.slice(2).split('/')) node = (node as Schema)[part];
  if (typeof node !== 'object' || node === null) throw new Error(`unresolved $ref ${ref}`);
  return node as Schema;
}

function check(v: unknown, s: Schema, path: string, root: Schema, errors: SchemaError[]): void {
  if (typeof s.$ref === 'string') {
    check(v, resolveRef(s.$ref, root), path, root, errors);
    return;
  }
  if (s.type !== undefined) {
    const types = Array.isArray(s.type) ? (s.type as string[]) : [s.type as string];
    if (!types.some((t) => matchesType(v, t))) {
      errors.push({ path, message: `expected ${types.join('|')}, got ${typeOf(v)}` });
      return;
    }
  }
  if (s.const !== undefined && JSON.stringify(v) !== JSON.stringify(s.const))
    errors.push({ path, message: `must equal ${JSON.stringify(s.const)}` });
  if (Array.isArray(s.enum) && !s.enum.some((e) => JSON.stringify(e) === JSON.stringify(v))) {
    errors.push({ path, message: `must be one of ${JSON.stringify(s.enum)}` });
  }
  if (Array.isArray(s.anyOf)) {
    const ok = (s.anyOf as Schema[]).some((sub) => validateSub(v, sub, path, root).length === 0);
    if (!ok) errors.push({ path, message: 'does not match any allowed schema' });
  }
  if (Array.isArray(s.oneOf)) {
    const n = (s.oneOf as Schema[]).filter((sub) => validateSub(v, sub, path, root).length === 0).length;
    if (n !== 1) errors.push({ path, message: `must match exactly one schema (matched ${n})` });
  }
  if (typeof v === 'string') {
    if (typeof s.minLength === 'number' && v.length < s.minLength) errors.push({ path, message: `shorter than ${s.minLength}` });
    if (typeof s.pattern === 'string' && !new RegExp(s.pattern).test(v)) errors.push({ path, message: `does not match ${s.pattern}` });
    if (s.format === 'uri' && !/^https?:\/\/[^\s]+$/.test(v)) errors.push({ path, message: 'not an http(s) URI' });
    if (s.format === 'date' && !/^\d{4}-\d{2}-\d{2}$/.test(v)) errors.push({ path, message: 'not a YYYY-MM-DD date' });
  }
  if (typeof v === 'number' && typeof s.minimum === 'number' && v < s.minimum) errors.push({ path, message: `less than ${s.minimum}` });
  if (Array.isArray(v)) {
    if (typeof s.minItems === 'number' && v.length < s.minItems) errors.push({ path, message: `fewer than ${s.minItems} items` });
    if (typeof s.maxItems === 'number' && v.length > s.maxItems) errors.push({ path, message: `more than ${s.maxItems} items` });
    const prefix = Array.isArray(s.prefixItems) ? (s.prefixItems as Schema[]) : [];
    v.forEach((item, i) => {
      const sub = prefix[i] ?? (typeof s.items === 'object' && s.items !== null ? (s.items as Schema) : undefined);
      if (sub) check(item, sub, `${path}[${i}]`, root, errors);
    });
  }
  if (typeOf(v) === 'object') {
    const obj = v as Record<string, unknown>;
    if (typeof s.minProperties === 'number' && Object.keys(obj).length < s.minProperties) {
      errors.push({ path, message: `fewer than ${s.minProperties} properties` });
    }
    for (const key of (s.required as string[] | undefined) ?? []) {
      if (!(key in obj)) errors.push({ path, message: `missing required "${key}"` });
    }
    const props = (s.properties as Record<string, Schema> | undefined) ?? {};
    for (const [key, val] of Object.entries(obj)) {
      const sub = props[key];
      if (sub) check(val, sub, `${path}.${key}`, root, errors);
      else if (s.additionalProperties === false) errors.push({ path, message: `unexpected property "${key}"` });
      else if (typeof s.additionalProperties === 'object' && s.additionalProperties !== null) {
        check(val, s.additionalProperties as Schema, `${path}.${key}`, root, errors);
      }
    }
  }
}

function validateSub(v: unknown, s: Schema, path: string, root: Schema): SchemaError[] {
  const errors: SchemaError[] = [];
  check(v, s, path, root, errors);
  return errors;
}
