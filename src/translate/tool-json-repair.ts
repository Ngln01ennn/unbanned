/**
 * Best-effort repair of tool-call argument JSON produced by models.
 * Pure: no I/O, no globals. Never returns an invalid value as ok.
 */
export type RepairResult = { ok: true; value: unknown; repaired: boolean } | { ok: false };

export function repairJson(input: string): RepairResult {
  const text = stripFences(input.trim());
  if (text === '') return { ok: true, value: {}, repaired: input.trim() !== '' };

  const direct = tryParse(text);
  if (direct.ok) return unwrapDoubleEncoded(direct.value, false);

  const start = firstBracket(text);
  const candidate = start > 0 ? text.slice(start) : text;
  const fixed = balance(candidate);
  const parsed = tryParse(fixed);
  if (parsed.ok) return unwrapDoubleEncoded(parsed.value, true);
  return { ok: false };
}

/** Tool input must be a JSON object. */
export function repairToolInput(input: string): { ok: true; value: Record<string, unknown> } | { ok: false } {
  const r = repairJson(input);
  if (r.ok && isPlainObject(r.value)) return { ok: true, value: r.value };
  return { ok: false };
}

export function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function tryParse(s: string): { ok: true; value: unknown } | { ok: false } {
  try {
    return { ok: true, value: JSON.parse(s) as unknown };
  } catch {
    return { ok: false };
  }
}

function unwrapDoubleEncoded(value: unknown, repaired: boolean): RepairResult {
  if (typeof value === 'string') {
    const inner = value.trim();
    if (inner.startsWith('{') || inner.startsWith('[')) {
      const again = repairJson(inner);
      if (again.ok) return { ok: true, value: again.value, repaired: true };
    }
  }
  return { ok: true, value, repaired };
}

function stripFences(s: string): string {
  const m = /^```[a-zA-Z0-9_-]*\s*\n?([\s\S]*?)\n?\s*```$/.exec(s);
  return m?.[1] !== undefined ? m[1].trim() : s;
}

function firstBracket(s: string): number {
  const a = s.indexOf('{');
  const b = s.indexOf('[');
  if (a === -1) return b;
  if (b === -1) return a;
  return Math.min(a, b);
}

/**
 * String-aware pass: drops trailing commas, closes an unterminated string,
 * completes a dangling key/colon, and appends missing closers.
 */
function balance(s: string): string {
  const stack: Array<'}' | ']'> = [];
  let out = '';
  let inString = false;
  let escaped = false;

  for (let i = 0; i < s.length; i++) {
    const ch = s.charAt(i);
    if (inString) {
      out += ch;
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') {
      inString = true;
      out += ch;
    } else if (ch === '{') {
      stack.push('}');
      out += ch;
    } else if (ch === '[') {
      stack.push(']');
      out += ch;
    } else if (ch === '}' || ch === ']') {
      out = out.replace(/,\s*$/, '');
      if (stack[stack.length - 1] === ch) stack.pop();
      out += ch;
    } else {
      out += ch;
    }
  }

  if (inString) {
    if (escaped) out = out.slice(0, -1);
    out += '"';
  }
  out = out.replace(/\s+$/, '');
  if (out.endsWith(',')) out = out.slice(0, -1);
  if (out.endsWith(':')) out += 'null';
  // A bare key with no colon inside an object: `{"a": 1, "b"` -> drop it.
  if (stack[stack.length - 1] === '}') out = out.replace(/,\s*"(?:[^"\\]|\\.)*"$/, '').replace(/\{\s*"(?:[^"\\]|\\.)*"$/, '{');
  while (stack.length > 0) out += stack.pop();
  return out;
}
