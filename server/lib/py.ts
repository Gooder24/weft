// Python's meaning of a few everyday operations, for code moved from Python that must answer the same for the same data
// (the differential tests in overenie/ compare them).
//
//   truthy(v)        `if v:`             pyEq(a, b)     `a == b` on JSON values (True == 1, {} order-free)
//   pyStr(v)         `str(v)`            pyRepr(v)      `repr(v)`, for error messages
//   pyStrip(s)       `s.strip()`         pyIter(v)      `for x in v or []`
//   sortedJson(v)    `json.dumps(v, sort_keys=True, ensure_ascii=False)` (key order by code point, like Python)

/** The characters str.isspace() calls whitespace, as a regex class body. */
export const PY_SPACE = '\\t\\n\\v\\f\\r\\x1c-\\x20\\x85\\xa0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000';
const EDGES = new RegExp(`^[${PY_SPACE}]+|[${PY_SPACE}]+$`, 'g');

export const pyStrip = (s: string) => s.replace(EDGES, '');

export const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

export const truthy = (v: unknown) => (Array.isArray(v) ? v.length > 0 : isRecord(v) ? Object.keys(v).length > 0 : Boolean(v));

/** Python's == between two JSON values: numbers and booleans by value, lists in order, objects by keys. */
export function pyEq(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  const scalar = (v: unknown) => typeof v === 'number' || typeof v === 'boolean';
  if (scalar(a) && scalar(b)) return Number(a) === Number(b);
  if (Array.isArray(a)) return Array.isArray(b) && a.length === b.length && a.every((x, i) => pyEq(x, b[i]));
  if (isRecord(a) && isRecord(b)) {
    const keys = Object.keys(a);
    return keys.length === Object.keys(b).length && keys.every((k) => k in b && pyEq(a[k], b[k]));
  }
  return false;
}

const quoteStr = (s: string) => {
  const q = s.includes("'") && !s.includes('"') ? '"' : "'";
  let out = q;
  for (const ch of s) {
    const c = ch.codePointAt(0)!;
    if (ch === '\\' || ch === q) out += `\\${ch}`;
    else if (ch === '\n') out += '\\n';
    else if (ch === '\r') out += '\\r';
    else if (ch === '\t') out += '\\t';
    else if (ch !== ' ' && /[\p{C}\p{Z}]/u.test(ch)) {
      out += c <= 0xff ? `\\x${c.toString(16).padStart(2, '0')}` : c <= 0xffff ? `\\u${c.toString(16).padStart(4, '0')}` : `\\U${c.toString(16).padStart(8, '0')}`;
    } else out += ch;
  }
  return out + q;
};

/** repr() of a JSON value. */
export function pyRepr(v: unknown): string {
  if (v === null || v === undefined) return 'None';
  if (v === true) return 'True';
  if (v === false) return 'False';
  if (typeof v === 'string') return quoteStr(v);
  if (typeof v === 'number') return String(v);
  if (Array.isArray(v)) return `[${v.map(pyRepr).join(', ')}]`;
  if (isRecord(v)) return `{${Object.entries(v).map(([k, x]) => `${quoteStr(k)}: ${pyRepr(x)}`).join(', ')}}`;
  return String(v);
}

/** str() of a JSON value. */
export const pyStr = (v: unknown) => (typeof v === 'string' ? v : pyRepr(v));

/** What `for x in v or []` walks: a list, a string's characters, an object's keys; anything else is Python's TypeError. */
export function pyIter(v: unknown): unknown[] {
  if (!truthy(v)) return [];
  if (Array.isArray(v)) return v;
  if (typeof v === 'string') return [...v];
  if (isRecord(v)) return Object.keys(v);
  throw new TypeError(`'${typeof v}' object is not iterable`);
}

const byCodePoint = (a: string, b: string) => {
  const x = [...a];
  const y = [...b];
  for (let i = 0; i < Math.min(x.length, y.length); i++) {
    const d = x[i]!.codePointAt(0)! - y[i]!.codePointAt(0)!;
    if (d) return d;
  }
  return x.length - y.length;
};

const sortKeys = (v: unknown): unknown =>
  Array.isArray(v) ? v.map(sortKeys) : isRecord(v) ? Object.fromEntries(Object.keys(v).sort(byCodePoint).map((k) => [k, sortKeys(v[k])])) : v;

/** One spelling per JSON value, keys sorted the way Python sorts them (identity of values without an id). An object
 *  key that looks like an index ("2") still comes first in JS: such keys are told apart the same, only spelled in
 *  another order. */
export const sortedJson = (v: unknown) => JSON.stringify(sortKeys(v));
