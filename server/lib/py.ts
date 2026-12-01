// Python's meaning of a few everyday operations, for code moved from Python that must answer the same for the same data
// (the differential tests in overenie/ compare them).
//
//   truthy(v)        `if v:`             pyEq(a, b)     `a == b` on JSON values (True == 1, {} order-free)
//   pyStr(v)         `str(v)`            pyRepr(v)      `repr(v)`, for error messages
//   pyStrip(s)       `s.strip()`         pyIter(v)      `for x in v or []`
//   sortedJson(v)    `json.dumps(v, sort_keys=True, ensure_ascii=False)` (key order by code point, like Python)

import { isIP } from 'node:net';

import CASEFOLD from './casefold.json' with { type: 'json' };
import COMBINING from './combining.json' with { type: 'json' };

/** unicodedata.combining(ch) != 0, from Python's own table (ranges of code points). */
export const combining = (cp: number) => {
  let lo = 0, hi = COMBINING.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const [a = 0, b = 0] = COMBINING[mid]!;
    if (cp < a) hi = mid - 1;
    else if (cp > b) lo = mid + 1;
    else return true;
  }
  return false;
};

const folds: Record<string, string> = CASEFOLD;
/** str.casefold(), by Python's own table (every character it changes). */
export const casefold = (s: string) => [...s].map((ch) => folds[ch] ?? ch).join('');

/** The characters str.isspace() calls whitespace, as a regex class body. */
export const PY_SPACE = '\\t\\n\\v\\f\\r\\x1c-\\x20\\x85\\xa0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000';
const EDGES = new RegExp(`^[${PY_SPACE}]+|[${PY_SPACE}]+$`, 'g');

export const pyStrip = (s: string) => s.replace(EDGES, '');

/** A JSON object (a dict); a PyFloat is a number, not one. */
export const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v) && !(v instanceof PyFloat) && !(v instanceof PyInt);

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

/** repr() of bytes, given one character per byte (latin1): b'…', or b"…" when only that needs no escape. */
export function pyBytesRepr(bytes: string): string {
  const q = bytes.includes("'") && !bytes.includes('"') ? '"' : "'";
  let out = `b${q}`;
  for (const ch of bytes) {
    const c = ch.charCodeAt(0);
    if (ch === q || ch === '\\') out += `\\${ch}`;
    else if (ch === '\t') out += '\\t';
    else if (ch === '\n') out += '\\n';
    else if (ch === '\r') out += '\\r';
    else if (c < 0x20 || c >= 0x7f) out += `\\x${c.toString(16).padStart(2, '0')}`;
    else out += ch;
  }
  return out + q;
}

/** repr() of a JSON value. */
export function pyRepr(v: unknown): string {
  if (v === null || v === undefined) return 'None';
  if (v === true) return 'True';
  if (v === false) return 'False';
  if (typeof v === 'string') return quoteStr(v);
  if (typeof v === 'number') return pyNumber(v);
  if (v instanceof PyFloat) return pyFloatRepr(v.value);
  if (v instanceof PyInt) return v.text;
  if (typeof v === 'bigint') return String(v);
  if (Array.isArray(v)) return `[${v.map(pyRepr).join(', ')}]`;
  if (isRecord(v)) return `{${Object.entries(v).map(([k, x]) => `${quoteStr(k)}: ${pyRepr(x)}`).join(', ')}}`;
  return String(v);
}

/** A number as Python writes the value it read from JSON a JS program wrote: whole numbers JS spells with digits
 *  are Python's ints, everything else its floats (repr: 1e-05, 1e+16, 0.0001). */
export function pyNumber(v: number) {
  return Number.isInteger(v) && Math.abs(v) < 1e21 ? String(v) : pyFloatRepr(v);
}

/** repr() of a Python float: 1.0, -0.0, 1e+16, 1e-05, 0.0001. */
export function pyFloatRepr(v: number) {
  if (Object.is(v, -0)) return '-0.0';
  if (!Number.isFinite(v)) return Number.isNaN(v) ? 'NaN' : v > 0 ? 'Infinity' : '-Infinity';
  const [mant = '', exp = '0'] = Math.abs(v).toExponential().split('e');
  const digits = mant.replace('.', '');
  const point = Number(exp) + 1; // the value is 0.<digits> × 10^point
  const sign = v < 0 ? '-' : '';
  if (point > -4 && point <= 16) {
    if (point <= 0) return `${sign}0.${'0'.repeat(-point)}${digits}`;
    if (point >= digits.length) return `${sign}${digits}${'0'.repeat(point - digits.length)}.0`;
    return `${sign}${digits.slice(0, point)}.${digits.slice(point)}`;
  }
  const e = point - 1;
  return `${sign}${digits[0]}${digits.length > 1 ? `.${digits.slice(1)}` : ''}e${e < 0 ? '-' : '+'}${String(Math.abs(e)).padStart(2, '0')}`;
}

/** json.dumps(v, ensure_ascii=False, indent=…) of a value a JS program could have written (numbers by pyNumber);
 *  indent null is Python's one line with ", " and ": ". ascii: ensure_ascii=True (non-ASCII as \\uXXXX); compact:
 *  separators=(",", ":"); sortKeys: sort_keys=True. */
/** A Python float in a value pyDumps writes: 1.0 stays "1.0" (a JS number that is whole is written as an int). */
export class PyFloat {
  constructor(readonly value: number) {}
  toJSON() {
    return this.value;
  }
}

/** A Python int past 2^53 in a value pyDumps writes: its digits as read (a JS number would round them). */
export class PyInt {
  constructor(readonly text: string) {}
  toJSON() {
    return Number(this.text);
  }
}

/** isinstance(v, int) of a value pyLoadsFloats read: an integer, one past 2^53, or a bool (Python's bool is an int). */
export const pyIsInt = (v: unknown): v is number | PyInt | boolean =>
  typeof v === 'boolean' || v instanceof PyInt || (typeof v === 'number' && Number.isInteger(v));
/** Such an int's exact value, as Python's sqlite3 stores it (True is 1). */
export const pyIntValue = (v: number | PyInt | boolean): number | bigint => (v instanceof PyInt ? BigInt(v.text) : Number(v));
/** A number pyLoadsFloats read, as a JS number (sum() over a report's sizes). */
export const pyNumberValue = (v: unknown) => (v instanceof PyInt ? Number(v.text) : v instanceof PyFloat ? v.value : Number(v));

/** A Python number as the archive carries it raw: a JS number (a float or an int below 2^53), a bigint or PyInt (any
 *  int), a PyFloat (a float that looks whole), a bool. */
export type PyNum = number | bigint | PyInt | PyFloat | boolean;
/** A Python number in one shape that arithmetic keeps: an int is a bigint, a float a number (1.0 too). */
export type PyV = number | bigint;
/** type(v).__name__ of a value that is no number, as Python's TypeErrors name it. */
export const pyKind = (v: unknown) =>
  v === null || v === undefined ? 'NoneType' : typeof v === 'string' ? 'str' : v instanceof Uint8Array ? 'bytes' : Array.isArray(v) ? 'list' : 'dict';
const opError = (v: unknown, op: string, left: boolean, other = 'int') =>
  new TypeError(`unsupported operand type(s) for ${op}: '${left ? pyKind(v) : other}' and '${left ? other : pyKind(v)}'`);
/** A raw value (JSON through pyLoads or pyLoadsFloats, a JS literal: a whole JS number is an int) as a PyV, or the
 *  TypeError Python raises when arithmetic meets a str, None, list or dict; left: v stands left of op (`ts // 1000`). */
export function pyNum(v: unknown, op = '-', left = false): PyV {
  if (typeof v === 'bigint') return v;
  if (typeof v === 'number') return Number.isInteger(v) ? BigInt(v) : v;
  if (typeof v === 'boolean') return BigInt(v);
  if (v instanceof PyInt) return BigInt(v.text);
  if (v instanceof PyFloat) return v.value;
  throw opError(v, op, left);
}
const asNum = (v: unknown, sql: boolean): PyV | null => {
  if (typeof v === 'bigint') return v;
  if (typeof v === 'number') return sql || !Number.isInteger(v) ? v : BigInt(v);
  if (typeof v === 'boolean') return BigInt(v);
  if (v instanceof PyInt) return BigInt(v.text);
  if (v instanceof PyFloat) return v.value;
  return null;
};
const C_LONG = 2n ** 63n;
/** sum(items) as CPython 3.13's builtin: ints add exactly, and once the sum is a float, floats add with Neumaier's
 *  compensation (sum([2**53 + 0.0, 1.0, 1.0]) is 2**53 + 2), small ints without it, a big int as float + int. A value
 *  that is no number is the TypeError naming the sum's type. sql: items are bun:sqlite values (a number is a REAL). */
export function pySum(items: Iterable<unknown>, sql = false): PyV {
  let result: PyV = 0n;
  let fast: 'int' | 'float' | null = 'int';
  let f = 0, c = 0;
  const add = (v: unknown) => {
    const x = asNum(v, sql);
    if (x === null) throw opError(v, '+', false, typeof result === 'number' ? 'float' : 'int');
    result = pyAdd(result, x);
  };
  for (const v of items) {
    if (fast === 'int') {
      const x = asNum(v, sql);
      if (typeof x === 'bigint' && typeof result === 'bigint' && result + x < C_LONG && result + x >= -C_LONG && x < C_LONG && x >= -C_LONG) {
        result += x;
        continue;
      }
      fast = null;
      add(v);
      if (typeof result === 'number') {
        fast = 'float';
        f = result;
        c = 0;
      }
      continue;
    }
    if (fast === 'float') {
      const x = asNum(v, sql);
      if (typeof x === 'number') {
        const t = f + x;
        c += Math.abs(f) >= Math.abs(x) ? f - t + x : x - t + f;
        f = t;
        continue;
      }
      if (typeof x === 'bigint' && x < C_LONG && x >= -C_LONG) {
        f += Number(x);
        continue;
      }
      if (c !== 0 && Number.isFinite(c)) f += c;
      result = f;
      fast = null;
    }
    add(v);
  }
  if (fast === 'float') {
    if (c !== 0 && Number.isFinite(c)) f += c;
    return f;
  }
  return result;
}
/** A value bun:sqlite read with safeIntegers (INTEGER a bigint, REAL a number) as a PyV, or Python's TypeError. */
export function pySqlNum(v: unknown, op = '-', left = false): PyV {
  if (typeof v === 'bigint' || typeof v === 'number') return v;
  throw opError(v, op, left);
}
/** A PyV as pyDumps writes it as Python would: a float with its ".0", an int as a number while exact, else its digits. */
export const pyOut = (v: PyV): number | bigint | PyFloat =>
  typeof v === 'number' ? new PyFloat(v) : v >= -9007199254740991n && v <= 9007199254740991n ? Number(v) : v;
/** a < b, exact between ints and floats (JS compares a bigint with a number exactly, as Python). */
export const pyLess = (a: PyV, b: PyV) => a < b;
/** Python's truth of a number: NaN is true. */
export const pyTrue = (v: PyV) => (typeof v === 'bigint' ? v !== 0n : v !== 0);
/** float(v): an int past the largest float is Python's OverflowError, never infinity. */
export function pyFloat(v: PyV) {
  if (typeof v === 'number') return v;
  const n = Number(v);
  if (!Number.isFinite(n)) throw new PyOverflow('int too large to convert to float');
  return n;
}
/** a + b, a - b, a * b as Python: int with int exact, anything with a float a float. */
export const pyAdd = (a: PyV, b: PyV): PyV => (typeof a === 'bigint' && typeof b === 'bigint' ? a + b : pyFloat(a) + pyFloat(b));
export const pySub = (a: PyV, b: PyV): PyV => (typeof a === 'bigint' && typeof b === 'bigint' ? a - b : pyFloat(a) - pyFloat(b));
export const pyMul = (a: PyV, b: PyV): PyV => (typeof a === 'bigint' && typeof b === 'bigint' ? a * b : pyFloat(a) * pyFloat(b));
const SAFE = 2n ** 53n;
const bits = (n: bigint) => n.toString(2).length;
/** a / b as Python (always a float); b is not zero. Two ints divide exactly and round once (0 / 10**400 is 0.0); only a
 *  quotient past the largest float is OverflowError. */
export function pyDiv(a: PyV, b: PyV): number {
  if (typeof a !== 'bigint' || typeof b !== 'bigint') return pyFloat(a) / pyFloat(b);
  const neg = a < 0n !== b < 0n;
  const x = a < 0n ? -a : a, y = b < 0n ? -b : b;
  let out: number;
  if (x < SAFE && y < SAFE) out = Number(x) / Number(y); // both exact as floats: IEEE division rounds once
  else if (x === 0n) out = 0;
  else {
    // The exact quotient rounded once, half to even, on the grid of its float: 53 bits below its top bit, or 2^-1074
    let e = bits(x) - bits(y);
    if (e >= 0 ? x < y << BigInt(e) : x << BigInt(-e) < y) e -= 1; // 2^e <= x/y < 2^(e+1)
    const low = Math.max(e - 52, -1074);
    const [n, d] = low >= 0 ? [x, y << BigInt(low)] : [x << BigInt(-low), y];
    let q = n / d;
    const twice = 2n * (n % d);
    if (twice > d || (twice === d && q % 2n === 1n)) q += 1n;
    out = Number(q) * 2 ** low; // q fits 53 bits, so this is exact unless it overflows
  }
  if (!Number.isFinite(out)) throw new PyOverflow('integer division result too large for a float');
  return neg ? -out : out;
}
/** a // b by a positive int b: ints exact, floats as Python's float floor division (float_divmod; NaN and infinities
 *  give NaN). */
export function pyFloorDiv(a: PyV, b: number): PyV {
  if (typeof a === 'bigint') {
    const d = BigInt(b), q = a / d;
    return a % d !== 0n && a < 0n ? q - 1n : q;
  }
  let mod = a % b;
  let div = (a - mod) / b;
  if (mod !== 0 && mod < 0) {
    mod += b;
    div -= 1;
  }
  if (div === 0) return a / b < 0 || Object.is(a / b, -0) ? -0 : 0;
  let floor = Math.floor(div);
  if (div - floor > 0.5) floor += 1;
  return floor;
}
let nanKeys = 0;
/** A key equal for numbers Python's set and dict take as equal: 3, 3.0 and True are one key, 3.5 another, and every
 *  NaN its own. */
export const pyNumKey = (v: PyV) =>
  typeof v === 'bigint' ? String(v) : Number.isNaN(v) ? `nan#${nanKeys++}` : Number.isInteger(v) ? String(BigInt(v)) : String(v);
/** A PyV bound as Python's sqlite3 binds it: an int within 64 bits as INTEGER (or the OverflowError it raises), a float
 *  as REAL. */
export function pySqlite(v: PyV): PyV {
  if (typeof v === 'number') return v;
  if (v > 2n ** 63n - 1n || v < -(2n ** 63n)) throw new PyOverflow('Python int too large to convert to SQLite INTEGER');
  return v;
}
/** round(v) as Python: an int stays, a float rounds halves to even into an int (NaN and infinities refuse). */
export function pyRoundInt(v: PyV): bigint {
  if (typeof v === 'bigint') return v;
  if (Number.isNaN(v)) throw new PyValueError('cannot convert float NaN to integer');
  if (!Number.isFinite(v)) throw new PyOverflow('cannot convert float infinity to integer');
  return BigInt(pyRound(v));
}

/** round(x) and round(x, n) of a float as Python's: the exact binary value rounded, halves to even (round(0.975, 2)
 *  is 0.97: the float is a little below 0.975). */
export function pyRound(x: number, digits = 0) {
  if (!Number.isFinite(x) || x === 0) return x;
  const view = new DataView(new ArrayBuffer(8));
  view.setFloat64(0, x);
  const bits = view.getBigUint64(0);
  const biased = Number((bits >> 52n) & 0x7ffn);
  let mant = bits & ((1n << 52n) - 1n);
  if (biased) mant |= 1n << 52n;
  const exp = (biased || 1) - 1075; // |x| = mant * 2^exp
  let num = mant * 10n ** BigInt(digits), den = 1n;
  if (exp >= 0) num <<= BigInt(exp);
  else den <<= BigInt(-exp);
  let q = num / den;
  const twice = 2n * (num % den);
  if (twice > den || (twice === den && q % 2n === 1n)) q += 1n;
  const out = digits ? Number(`${q}e-${digits}`) : Number(q);
  return x < 0 ? -out : out;
}

export function pyDumps(v: unknown, indent: number | null = 2, opts: { ascii?: boolean; compact?: boolean; sortKeys?: boolean } = {}, level = 0): string {
  if (v === null || v === undefined) return 'null';
  if (typeof v === 'boolean') return String(v);
  if (typeof v === 'number') return pyNumber(v);
  if (v instanceof PyFloat) return pyFloatRepr(v.value);
  if (v instanceof PyInt) return v.text;
  if (typeof v === 'bigint') return String(v);
  const str = (s: string) => {
    const out = JSON.stringify(s);
    return opts.ascii ? out.replace(/[\u0080-\uffff]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`) : out;
  };
  if (typeof v === 'string') return str(v);
  const [item, key] = opts.compact ? [',', ':'] : [', ', ': '];
  const inner = (x: unknown) => pyDumps(x, indent, opts, level + 1);
  const entries = Array.isArray(v) ? null : Object.entries(v as Record<string, unknown>);
  if (entries && opts.sortKeys) entries.sort(([a], [b]) => byCodePoint(a, b)); // sort_keys=True, also "10" before "2"
  const parts = Array.isArray(v) ? v.map(inner) : entries!.map(([k, x]) => `${str(k)}${key}${inner(x)}`);
  const [open, close] = Array.isArray(v) ? ['[', ']'] : ['{', '}'];
  if (!parts.length) return open + close;
  if (indent === null) return open + parts.join(item) + close;
  const pad = ' '.repeat(indent * (level + 1));
  return `${open}\n${pad}${parts.join(`,\n${pad}`)}\n${' '.repeat(indent * level)}${close}`;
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

/** Python's order of two strings (code points; JS compares UTF-16 units). */
export const byCodePoint = (a: string, b: string) => {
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

// ------------------------------------------------------------------ urllib.parse

/** Python's ValueError (a refused address, a number that is not one). */
export class PyValueError extends Error {
  override name = 'ValueError';
}

/** Python's OverflowError (an int sqlite3 cannot bind); nothing catches it, as in Python. */
export class PyOverflow extends Error {
  override name = 'OverflowError';
}

export type Split = {
  scheme: string; netloc: string; path: string; query: string; fragment: string;
  hostname: string | null; username: string | null; password: string | null; port: () => number | null;
};

const SCHEME = /^[a-zA-Z][a-zA-Z0-9+.-]*:/;

/** urllib.parse.urlsplit (Python 3.13), with its hostname, username, password and port. Throws PyValueError where
 *  Python does (broken brackets, a netloc NFKC turns into another one). */
export function urlsplit(input: string, defaultScheme = ''): Split {
  let url = input.replace(/^[\x00-\x20]+/, '').replace(/[\t\r\n]/g, '');
  let scheme = defaultScheme.replace(/^[\x00-\x20]+|[\x00-\x20]+$/g, '').replace(/[\t\r\n]/g, '');
  let netloc = '';
  let query = '';
  let fragment = '';
  const m = SCHEME.exec(url);
  if (m) {
    scheme = m[0].slice(0, -1).toLowerCase();
    url = url.slice(m[0].length);
  }
  if (url.startsWith('//')) {
    const end = url.slice(2).search(/[/?#]/);
    netloc = end < 0 ? url.slice(2) : url.slice(2, 2 + end);
    url = end < 0 ? '' : url.slice(2 + end);
    const open = netloc.includes('[');
    const close = netloc.includes(']');
    if (open !== close) throw new PyValueError('Invalid IPv6 URL');
    if (open) checkBracketed(netloc);
  }
  const hash = url.indexOf('#');
  if (hash >= 0) [url, fragment] = [url.slice(0, hash), url.slice(hash + 1)];
  const q = url.indexOf('?');
  if (q >= 0) [url, query] = [url.slice(0, q), url.slice(q + 1)];
  if (!/^[\x00-\x7f]*$/.test(netloc)) {
    const n = netloc.replace(/[@:#?]/g, '');
    const folded = n.normalize('NFKC');
    if (n !== folded && /[/?#@:]/.test(folded)) throw new PyValueError(`netloc '${netloc}' contains invalid characters under NFKC normalization`);
  }
  const at = netloc.lastIndexOf('@');
  const userinfo = at >= 0 ? netloc.slice(0, at) : null;
  const hostinfo = netloc.slice(at + 1);
  let host: string;
  let port: string;
  const br = hostinfo.indexOf('[');
  if (br >= 0) {
    const inner = hostinfo.slice(br + 1);
    const end = inner.indexOf(']');
    host = end >= 0 ? inner.slice(0, end) : inner;
    const after = end >= 0 ? inner.slice(end + 1) : '';
    const colon = after.indexOf(':');
    port = colon >= 0 ? after.slice(colon + 1) : '';
  } else {
    const colon = hostinfo.indexOf(':');
    host = colon >= 0 ? hostinfo.slice(0, colon) : hostinfo;
    port = colon >= 0 ? hostinfo.slice(colon + 1) : '';
  }
  const pct = host.indexOf('%');
  const hostname = host ? (pct >= 0 ? host.slice(0, pct).toLowerCase() + host.slice(pct) : host.toLowerCase()) : null;
  const colon = userinfo === null ? -1 : userinfo.indexOf(':');
  return {
    scheme, netloc, path: url, query, fragment, hostname,
    username: userinfo === null ? null : colon >= 0 ? userinfo.slice(0, colon) : userinfo,
    password: userinfo === null || colon < 0 ? null : userinfo!.slice(colon + 1),
    port: () => {
      if (!port) return null;
      if (!/^[0-9]+$/.test(port)) throw new PyValueError(`Port could not be cast to integer value as ${pyRepr(port)}`);
      const n = Number(port);
      if (n > 65535) throw new PyValueError('Port out of range 0-65535');
      return n;
    },
  };
}

function checkBracketed(netloc: string) {
  const hostPort = netloc.slice(netloc.lastIndexOf('@') + 1);
  const at = hostPort.indexOf('[');
  let host: string;
  if (at >= 0) {
    if (at > 0) throw new PyValueError('Invalid IPv6 URL');
    const inner = hostPort.slice(at + 1);
    const end = inner.indexOf(']');
    host = end >= 0 ? inner.slice(0, end) : inner;
    const port = end >= 0 ? inner.slice(end + 1) : '';
    if (port && !port.startsWith(':')) throw new PyValueError('Invalid IPv6 URL');
  } else host = hostPort.split(':')[0]!;
  if (host.startsWith('v')) {
    if (!/^v[a-fA-F0-9]+\.[^\n]+$/.test(host)) throw new PyValueError('IPvFuture address is invalid');
  } else {
    // ipaddress.IPv6Address: a scope id after the first %, not empty and without another %.
    const pct = host.indexOf('%');
    const zone = pct >= 0 ? host.slice(pct + 1) : null;
    if ((zone !== null && (!zone || zone.includes('%'))) || isIP(pct >= 0 ? host.slice(0, pct) : host) !== 6) {
      throw new PyValueError(`${pyRepr(host)} does not appear to be an IPv4 or IPv6 address`);
    }
  }
}

const USES_RELATIVE = new Set(['', 'ftp', 'http', 'gopher', 'nntp', 'imap', 'wais', 'file', 'https', 'shttp', 'mms', 'prospero', 'rtsp', 'rtsps', 'rtspu', 'sftp', 'svn', 'svn+ssh', 'ws', 'wss']);
const USES_NETLOC = new Set(['', 'ftp', 'http', 'gopher', 'nntp', 'telnet', 'imap', 'wais', 'file', 'mms', 'https', 'shttp', 'snews', 'prospero', 'rtsp', 'rtsps', 'rtspu', 'rsync', 'svn', 'svn+ssh', 'sftp', 'nfs', 'git', 'git+ssh', 'ws', 'wss', 'itms-services']);
const USES_PARAMS = new Set(['', 'ftp', 'hdl', 'prospero', 'http', 'imap', 'https', 'shttp', 'rtsp', 'rtsps', 'rtspu', 'sip', 'sips', 'mms', 'sftp', 'tel']);

function urlparse(url: string, scheme = '') {
  const s = urlsplit(url, scheme);
  let path = s.path;
  let params = '';
  if (USES_PARAMS.has(s.scheme) && path.includes(';')) {
    const i = path.includes('/') ? path.indexOf(';', path.lastIndexOf('/')) : path.indexOf(';');
    if (i >= 0) [path, params] = [path.slice(0, i), path.slice(i + 1)];
  }
  return { scheme: s.scheme, netloc: s.netloc, path, params, query: s.query, fragment: s.fragment };
}

export function urlunsplit(scheme: string, netloc: string, path: string, query: string, fragment: string) {
  let url = path;
  if (netloc) {
    if (url && !url.startsWith('/')) url = `/${url}`;
    url = `//${netloc}${url}`;
  } else if (url.startsWith('//')) url = `//${url}`;
  else if (scheme && USES_NETLOC.has(scheme) && (!url || url.startsWith('/'))) url = `//${url}`;
  if (scheme) url = `${scheme}:${url}`;
  if (query) url += `?${query}`;
  if (fragment) url += `#${fragment}`;
  return url;
}

const urlunparse = (scheme: string, netloc: string, path: string, params: string, query: string, fragment: string) =>
  urlunsplit(scheme, netloc, params ? `${path};${params}` : path, query, fragment);

/** urllib.parse.urljoin. */
export function urljoin(base: string, url: string) {
  if (!base) return url;
  if (!url) return base;
  const b = urlparse(base);
  const u = urlparse(url, b.scheme);
  let { netloc, path, params, query } = u;
  if (u.scheme !== b.scheme || !USES_RELATIVE.has(u.scheme)) return url;
  if (USES_NETLOC.has(u.scheme)) {
    if (netloc) return urlunparse(u.scheme, netloc, path, params, query, u.fragment);
    netloc = b.netloc;
  }
  if (!path && !params) {
    path = b.path;
    params = b.params;
    if (!query) query = b.query;
    return urlunparse(u.scheme, netloc, path, params, query, u.fragment);
  }
  const baseParts = b.path.split('/');
  if (baseParts[baseParts.length - 1] !== '') baseParts.pop();
  let segments: string[];
  if (path.startsWith('/')) segments = path.split('/');
  else {
    segments = [...baseParts, ...path.split('/')];
    if (segments.length > 2) segments = [segments[0]!, ...segments.slice(1, -1).filter(Boolean), segments[segments.length - 1]!];
  }
  const resolved: string[] = [];
  for (const seg of segments) {
    if (seg === '..') resolved.pop();
    else if (seg !== '.') resolved.push(seg);
  }
  const last = segments[segments.length - 1];
  if (last === '.' || last === '..') resolved.push('');
  return urlunparse(u.scheme, netloc, resolved.join('/') || '/', params, query, u.fragment);
}

/** urllib.parse.unquote (UTF-8, errors replaced). */
export const unquote = (s: string) =>
  s.includes('%') ? s.replace(/(?:%[0-9a-fA-F]{2})+/g, (run) => new TextDecoder().decode(Buffer.from(run.replace(/%/g, ''), 'hex'))) : s;

/** urllib.parse.parse_qs(query) without blank values: each name's values in order. */
export function parseQs(query: string) {
  const out = new Map<string, string[]>();
  for (const part of query.split('&')) {
    if (!part) continue;
    const eq = part.indexOf('=');
    if (eq < 0 || eq === part.length - 1) continue;
    const name = unquote(part.slice(0, eq).replace(/\+/g, ' '));
    const value = unquote(part.slice(eq + 1).replace(/\+/g, ' '));
    out.set(name, [...(out.get(name) ?? []), value]);
  }
  return out;
}

// ------------------------------------------------------------------ int(), str.isdigit(), str.split()

/** The value of a decimal digit of any script (str.isdecimal), else -1. Every Unicode Nd run starts at its 0. */
function digitValue(ch: string) {
  if (!/^\p{Nd}$/u.test(ch)) return -1;
  let cp = ch.codePointAt(0)!;
  let n = 0;
  while (/^\p{Nd}$/u.test(String.fromCodePoint(cp - 1))) cp--, n++;
  return n % 10;
}

// str.isdigit's digits that are not decimal: superscripts, subscripts and the circled and parenthesized ones.
const OTHER_DIGITS = /^[²³¹⁰⁴-⁹₀-₉①-⑨⑴-⑼⒈-⒐⓪⓵-⓽⓿❶-❾➀-➈➊-➒\u{10a40}-\u{10a43}\u{10e60}-\u{10e68}\u{11052}-\u{1105a}\u{1f100}-\u{1f10a}]$/u;

/** str.isdigit(). */
export const pyIsdigit = (s: string) => s.length > 0 && [...s].every((ch) => digitValue(ch) >= 0 || OTHER_DIGITS.test(ch));
/** str.isdecimal(). */
export const pyIsdecimal = (s: string) => s.length > 0 && [...s].every((ch) => digitValue(ch) >= 0);

/** int(s) for a string: spaces around, a sign, digits of any script with single underscores between them; else
 *  PyValueError. Numbers past 2^53 lose precision (none of the callers meets one). */
export function pyInt(s: string) {
  const t = pyStrip(s);
  const m = /^([+-]?)(.+)$/su.exec(t);
  const body = m?.[2] ?? '';
  if (!m || body.startsWith('_') || body.endsWith('_') || body.includes('__')) throw new PyValueError(`invalid literal for int() with base 10: ${pyRepr(s)}`);
  let n = 0;
  for (const ch of body) {
    if (ch === '_') continue;
    const d = digitValue(ch);
    if (d < 0) throw new PyValueError(`invalid literal for int() with base 10: ${pyRepr(s)}`);
    n = n * 10 + d;
  }
  return m[1] === '-' ? -n : n;
}

/** str.split() without arguments: runs of whitespace, none empty. */
export const pySplit = (s: string) => s.split(new RegExp(`[${PY_SPACE}]+`)).filter(Boolean);

/** s[:n] (code points, not UTF-16 units). */
export const pySlice = (s: string, n: number) => {
  if (s.length <= n) return s;
  let i = 0;
  for (let count = 0; count < n && i < s.length; count++) {
    const c = s.charCodeAt(i);
    i += c >= 0xd800 && c <= 0xdbff && (s.charCodeAt(i + 1) & 0xfc00) === 0xdc00 ? 2 : 1;
  }
  return s.slice(0, i);
};

// ------------------------------------------------------------------ datetime

export class PyOverflowError extends Error {
  override name = 'OverflowError';
}

/** A datetime: naive (`offset` null, this machine's local time) or aware (`offset` in microseconds east of UTC). */
export type PyDatetime = { year: number; month: number; day: number; hour: number; minute: number; second: number; us: number; offset: bigint | null };

/** Days since 1970-01-01 of a proleptic Gregorian date. */
function daysFromCivil(y: number, m: number, d: number) {
  y -= m <= 2 ? 1 : 0;
  const era = Math.floor(y / 400);
  const yoe = y - era * 400;
  const doy = Math.floor((153 * (m + (m > 2 ? -3 : 9)) + 2) / 5) + d - 1;
  const doe = yoe * 365 + Math.floor(yoe / 4) - Math.floor(yoe / 100) + doy;
  return era * 146097 + doe - 719468;
}

function civilFromDays(z: number) {
  z += 719468;
  const era = Math.floor(z / 146097);
  const doe = z - era * 146097;
  const yoe = Math.floor((doe - Math.floor(doe / 1460) + Math.floor(doe / 36524) - Math.floor(doe / 146096)) / 365);
  const doy = doe - (365 * yoe + Math.floor(yoe / 4) - Math.floor(yoe / 100));
  const mp = Math.floor((5 * doy + 2) / 153);
  const d = doy - Math.floor((153 * mp + 2) / 5) + 1;
  const m = mp + (mp < 10 ? 3 : -9);
  return { year: yoe + era * 400 + (m <= 2 ? 1 : 0), month: m, day: d };
}

const isLeap = (y: number) => y % 4 === 0 && (y % 100 !== 0 || y % 400 === 0);
const daysIn = (y: number, m: number) => [31, isLeap(y) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][m - 1]!;
const DAY_US = 86_400_000_000n;

/** datetime(year, month, day, hour, minute, second, us, tzinfo=timezone(offset)): PyValueError where Python refuses. */
export function pyDatetime(year: number, month: number, day: number, hour = 0, minute = 0, second = 0, us = 0, offset: bigint | null = null): PyDatetime {
  if (year < 1 || year > 9999) throw new PyValueError(`year ${year} is out of range`);
  if (month < 1 || month > 12) throw new PyValueError('month must be in 1..12');
  if (day < 1 || day > daysIn(year, month)) throw new PyValueError('day is out of range for month');
  if (hour < 0 || hour > 23) throw new PyValueError('hour must be in 0..23');
  if (minute < 0 || minute > 59) throw new PyValueError('minute must be in 0..59');
  if (second < 0 || second > 59) throw new PyValueError('second must be in 0..59');
  if (us < 0 || us > 999999) throw new PyValueError('microsecond must be in 0..999999');
  if (offset !== null && (offset <= -DAY_US || offset >= DAY_US)) throw new PyValueError('offset must be a timedelta strictly between -timedelta(hours=24) and timedelta(hours=24)');
  return { year, month, day, hour, minute, second, us, offset };
}

/** Seconds since the epoch of a wall time read as UTC. */
const wallSeconds = (t: PyDatetime) => daysFromCivil(t.year, t.month, t.day) * 86400 + t.hour * 3600 + t.minute * 60 + t.second;

/** This machine's UTC offset in seconds at a moment (seconds since the epoch). */
function localOffset(u: number) {
  const d = new Date(u * 1000);
  return daysFromCivil(d.getFullYear(), d.getMonth() + 1, d.getDate()) * 86400 + d.getHours() * 3600 + d.getMinutes() * 60 + d.getSeconds() - u;
}

/** The moment of a local wall time, the way CPython's local_to_seconds picks it (fold 0: the earlier of two; in a gap
 *  the later of the two candidates). */
function localToSeconds(t: number, fold = 0) {
  const local = (u: number) => {
    const year = new Date((u + localOffset(u)) * 1000).getUTCFullYear();
    if (year < 1 || year > 9999) throw new PyValueError(`year ${year} is out of range`);
    return u + localOffset(u);
  };
  const a = local(t) - t;
  const u1 = t - a;
  const t1 = local(u1);
  let b: number;
  if (t1 === t) {
    const u2 = fold ? u1 + 86400 : u1 - 86400;
    b = local(u2) - u2;
    if (a === b) return u1;
  } else b = t1 - u1;
  const u2 = t - b;
  if (local(u2) === t) return u2;
  if (t1 === t) return u1;
  return fold ? Math.min(u1, u2) : Math.max(u1, u2);
}

/** n / d as the nearest double (Python's int / int). */
function divide(n: bigint, d: bigint) {
  const neg = n < 0n !== d < 0n;
  let a = n < 0n ? -n : n;
  const b = d < 0n ? -d : d;
  let shift = 0n;
  while (a / b < 1n << 60n && a !== 0n) a <<= 1n, shift++;
  const q = a / b;
  const sticky = a % b !== 0n ? 1n : 0n;
  const value = Number(q | sticky) / 2 ** Number(shift);
  return neg ? -value : value;
}

/** datetime.timestamp(). */
export function pyTimestamp(t: PyDatetime) {
  if (t.offset === null) return localToSeconds(wallSeconds(t)) + t.us / 1e6;
  return divide(BigInt(wallSeconds(t)) * 1_000_000n + BigInt(t.us) - t.offset, 1_000_000n);
}

/** datetime.astimezone(timezone.utc): the UTC wall time; PyOverflowError past the years 1–9999. */
export function pyUtc(t: PyDatetime): PyDatetime {
  let us: bigint;
  if (t.offset === null) {
    // CPython's local_timezone_from_local: in a gap the offset from before it.
    const wall = wallSeconds(t);
    let u = localToSeconds(wall);
    const other = localToSeconds(wall, 1);
    if (other !== u && !(other > u)) u = other;
    us = BigInt(wall - localOffset(u)) * 1_000_000n + BigInt(t.us);
  } else us = BigInt(wallSeconds(t)) * 1_000_000n + BigInt(t.us) - t.offset;
  const secs = us / 1_000_000n - (us % 1_000_000n < 0n ? 1n : 0n);
  const rest = Number(us - secs * 1_000_000n);
  const days = Math.floor(Number(secs) / 86400);
  const inDay = Number(secs) - days * 86400;
  const { year, month, day } = civilFromDays(days);
  if (year < 1 || year > 9999) throw new PyOverflowError('date value out of range');
  return { year, month, day, hour: Math.floor(inDay / 3600), minute: Math.floor(inDay / 60) % 60, second: inDay % 60, us: rest, offset: 0n };
}

/** datetime.fromisoformat(s), as CPython 3.13's C code reads it. */
export function fromisoformat(s: string): PyDatetime {
  const fail = () => new PyValueError(`Invalid isoformat string: ${pyRepr(s)}`);
  if ([...s].length < 7) throw fail();
  // Like _sanitize_isoformat_str: a lone surrogate where a separator may stand (7, 8, 10) is read as "T"; any other
  // cannot become UTF-8, whose bytes the rest reads.
  const lone = (ch: string) => ch.length === 1 && ch.charCodeAt(0) >= 0xd800 && ch.charCodeAt(0) <= 0xdfff;
  const chars = [...s];
  const at0 = [7, 8, 10].find((i) => i < chars.length && lone(chars[i]!));
  if (at0 !== undefined) chars[at0] = 'T';
  if (chars.some(lone)) throw fail();
  const b = new TextEncoder().encode(chars.join(''));
  const len = b.length;
  const at = (i: number) => (i >= 0 && i < len ? b[i]! : 0);
  const isDigit = (c: number) => c >= 0x30 && c <= 0x39;
  const digits = (p: number, n: number): [number, number] | null => {
    let v = 0;
    for (let i = 0; i < n; i++) {
      const c = at(p + i);
      if (!isDigit(c)) return null;
      v = v * 10 + c - 0x30;
    }
    return [v, p + n];
  };
  const [DASH, W] = [0x2d, 0x57];
  // Where the date ends.
  let sep: number;
  if (len === 7) sep = 7;
  else if (at(4) === DASH) {
    if (at(5) === W) {
      if (len < 8) throw fail();
      if (len > 8 && at(8) === DASH) {
        if (len === 9) throw fail();
        sep = len > 10 && isDigit(at(10)) ? 8 : 10;
      } else sep = 8;
    } else sep = 10;
  } else if (at(4) === W) {
    let idx = 7;
    while (idx < len && isDigit(at(idx))) idx++;
    sep = idx < 9 ? idx : idx % 2 === 0 ? 7 : 8;
  } else sep = 8;

  // The date.
  let year = 0, month = 0, day = 0;
  let p = 0;
  let r = digits(p, 4);
  if (!r) throw fail();
  [year, p] = r;
  const dashed = at(p) === DASH;
  if (dashed) p++;
  if (at(p) === W) {
    p++;
    r = digits(p, 2);
    if (!r) throw fail();
    const week = r[0];
    p = r[1];
    let weekday = 1;
    if (p < sep) {
      if (dashed && at(p++) !== DASH) throw fail();
      r = digits(p, 1);
      if (!r) throw fail();
      weekday = r[0];
    }
    if (year < 1 || year > 9999) throw fail();
    const first = daysFromCivil(year, 1, 1);
    const firstWeekday = (((first + 3) % 7) + 7) % 7; // 0 Monday
    if (week <= 0 || week >= 53) {
      if (!(week === 53 && (firstWeekday === 3 || (firstWeekday === 2 && isLeap(year))))) throw fail();
    }
    if (weekday <= 0 || weekday >= 8) throw fail();
    const monday = first - firstWeekday + (firstWeekday > 3 ? 7 : 0);
    ({ year, month, day } = civilFromDays(monday + (week - 1) * 7 + weekday - 1));
  } else {
    r = digits(p, 2);
    if (!r) throw fail();
    [month, p] = r;
    if (dashed && at(p++) !== DASH) throw fail();
    r = digits(p, 2);
    if (!r) throw fail();
    day = r[0];
  }

  // The time and its offset.
  let hour = 0, minute = 0, second = 0, us = 0;
  let offset: bigint | null = null;
  if (len > sep) {
    // The separator is one character, of as many bytes as its first one says.
    const lead = at(sep);
    const start = sep + ((lead & 0x80) === 0 ? 1 : (lead & 0xf0) === 0xe0 ? 3 : (lead & 0xf0) === 0xf0 ? 4 : 2);
    const end = len;
    // [HH[:?MM[:?SS[.ffffff]]]] up to `stop`: <0 an error, 0 the end of the string, 1 more after it.
    const clock = (q: number, stop: number, out: number[]) => {
      out.fill(0);
      let colons = true;
      for (let i = 0; i < 3; i++) {
        const v = digits(q, 2);
        if (!v) return -3;
        out[i] = v[0];
        q = v[1];
        const c = at(q++);
        if (i === 0) colons = c === 0x3a;
        if (q >= stop) return c !== 0 ? 1 : 0;
        if (colons && c === 0x3a) {
          if (i === 2) return -4;
          continue;
        }
        if (c === 0x2e || c === 0x2c) break; // 3.13 takes a fraction after the hour or minute too
        if (!colons) q--;
        else return -4;
      }
      const remains = stop - q;
      const take = remains >= 6 || remains < 0 ? 6 : remains;
      const v = digits(q, take);
      if (!v) return -3;
      out[3] = take === 0 ? 0 : v[0] * 10 ** (6 - take);
      q = v[1];
      while (isDigit(at(q))) q++;
      return at(q) !== 0 ? 1 : 0;
    };
    let zone = start;
    do {
      const c = at(zone);
      if (c === 0x5a || c === 0x2b || c === DASH) break;
    } while (++zone < end);
    const t = [0, 0, 0, 0];
    const rv = clock(start, zone, t);
    if (rv < 0) throw fail();
    [hour = 0, minute = 0, second = 0, us = 0] = t;
    if (zone === end) {
      if (rv === 1) throw fail();
    } else if (at(zone) === 0x5a) {
      if (at(zone + 1) !== 0) throw fail();
      offset = 0n;
    } else {
      const sign = at(zone) === DASH ? -1n : 1n;
      const z = [0, 0, 0, 0];
      const zr = clock(zone + 1, end, z);
      const [zh = 0, zm = 0, zs = 0, zus = 0] = z;
      if (zr) throw fail(); // 3.13 checks no field of the offset, only that it stays under 24 hours
      offset = sign * (BigInt(zh * 3600 + zm * 60 + zs) * 1_000_000n + BigInt(zus));
    }
  }
  return pyDatetime(year, month, day, hour, minute, second, us, offset);
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec', 'january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
const WEEKDAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];
const ZONES: Record<string, number> = { UT: 0, UTC: 0, GMT: 0, Z: 0, AST: -400, ADT: -300, EST: -500, EDT: -400, CST: -600, CDT: -500, MST: -700, MDT: -600, PST: -800, PDT: -700 };

/** email.utils.parsedate_to_datetime: an RFC 2822 date (naive for -0000); PyValueError when it is none. */
export function parsedateToDatetime(text: string): PyDatetime {
  const none = () => new PyValueError(`Invalid date value or format "${text}"`);
  let data = pySplit(text);
  if (!data.length) throw none();
  if (data[0]!.endsWith(',') || WEEKDAYS.includes(data[0]!.toLowerCase())) data.shift();
  else {
    const i = data[0]!.lastIndexOf(',');
    if (i >= 0) data[0] = data[0]!.slice(i + 1);
  }
  if (data.length === 3) {
    const stuff = data[0]!.split('-');
    if (stuff.length === 3) data = [...stuff, ...data.slice(1)];
  }
  if (data.length === 4) {
    const s = data[3]!;
    let i = s.indexOf('+');
    if (i === -1) i = s.indexOf('-');
    if (i > 0) data.splice(3, 1, s.slice(0, i), s.slice(i));
    else data.push('');
  }
  if (data.length < 5) throw none();
  let [dd, mm, yy, tm, tz] = data.slice(0, 5) as [string, string, string, string, string];
  if (!(dd && mm && yy)) throw none();
  mm = mm.toLowerCase();
  if (!MONTHS.includes(mm)) {
    [dd, mm] = [mm, dd.toLowerCase()];
    if (!MONTHS.includes(mm)) throw none();
  }
  let month = MONTHS.indexOf(mm) + 1;
  if (month > 12) month -= 12;
  if (dd.endsWith(',')) dd = dd.slice(0, -1);
  if (yy.indexOf(':') > 0) [yy, tm] = [tm, yy];
  if (yy.endsWith(',')) {
    yy = yy.slice(0, -1);
    if (!yy) throw none();
  }
  if (!pyIsdigit([...yy][0] ?? '')) [yy, tz] = [tz, yy];
  if (tm.endsWith(',')) tm = tm.slice(0, -1);
  let parts = tm.split(':');
  let hh: string, mi: string, ss = '0';
  if (parts.length === 2) [hh, mi] = parts as [string, string];
  else if (parts.length === 3) [hh, mi, ss] = parts as [string, string, string];
  else if (parts.length === 1 && parts[0]!.includes('.')) {
    parts = parts[0]!.split('.');
    if (parts.length === 2) [hh, mi] = parts as [string, string];
    else if (parts.length === 3) [hh, mi, ss] = parts as [string, string, string];
    else throw none();
  } else throw none();
  let year: number, dayN: number, hour: number, minute: number, second: number;
  try {
    [year, dayN, hour, minute, second] = [pyInt(yy), pyInt(dd), pyInt(hh), pyInt(mi), pyInt(ss)];
  } catch {
    throw none();
  }
  if (year < 100) year += year > 68 ? 1900 : 2000;
  let offset: number | null = null;
  const C_INT = (v: number) => {
    if (v > 2147483647 || v < -2147483648) throw new PyOverflowError(`signed integer is ${v > 0 ? 'greater than maximum' : 'less than minimum'}`);
  };
  tz = tz.toUpperCase();
  if (Object.hasOwn(ZONES, tz)) offset = ZONES[tz]!;
  else {
    try {
      offset = pyInt(tz);
    } catch {
      /* no zone */
    }
    if (offset === 0 && tz.startsWith('-')) offset = null;
  }
  if (offset) {
    const sign = offset < 0 ? -1 : 1;
    const o = Math.abs(offset);
    offset = sign * (Math.floor(o / 100) * 3600 + (o % 100) * 60);
  }
  // Python builds timezone(timedelta(seconds=offset)) first, then the datetime with C ints.
  if (offset !== null && (offset > 86399999999999 || offset < -86399999913600)) throw new PyOverflowError('days must have magnitude <= 999999999');
  if (offset !== null && Math.abs(offset) >= 86400) throw new PyValueError('offset must be a timedelta strictly between -timedelta(hours=24) and timedelta(hours=24)');
  for (const v of [year, dayN, hour, minute, second]) C_INT(v);
  return pyDatetime(year, month, dayN, hour, minute, second, 0, offset === null ? null : BigInt(offset) * 1_000_000n);
}

// ------------------------------------------------------------------ dict

const hashKey = (k: unknown) => (k === true ? 1 : k === false ? 0 : k);

/** A dict keyed by JSON values the way Python hashes them: True is the key 1 and False 0, and a key keeps the spelling
 *  it was first written with. (Lists and objects, which Python cannot hash, are told apart by identity.) */
export class PyDict<V> {
  private readonly m = new Map<unknown, [unknown, V]>();
  constructor(entries: Iterable<readonly [unknown, V]> = []) {
    for (const [k, v] of entries) this.set(k, v);
  }
  get size() {
    return this.m.size;
  }
  has(k: unknown) {
    return this.m.has(hashKey(k));
  }
  get(k: unknown) {
    return this.m.get(hashKey(k))?.[1];
  }
  set(k: unknown, v: V) {
    const h = hashKey(k);
    const old = this.m.get(h);
    this.m.set(h, [old ? old[0] : k, v]);
    return this;
  }
  delete(k: unknown) {
    return this.m.delete(hashKey(k));
  }
  *keys() {
    for (const [k] of this.m.values()) yield k;
  }
  *values() {
    for (const [, v] of this.m.values()) yield v;
  }
  *[Symbol.iterator](): IterableIterator<[unknown, V]> {
    for (const [k, v] of this.m.values()) yield [k, v];
  }
}

/** list(dict.fromkeys(xs)): each value once, first spelling and place kept. */
export const pyUnique = (xs: Iterable<unknown>) => [...new PyDict(Array.from(xs, (x) => [x, null] as const)).keys()];

// ------------------------------------------------------------------ json

/** json.JSONDecodeError: its message says where, as Python's does ("Expecting value: line 1 column 1 (char 0)"). */
export class PyJsonError extends SyntaxError {
  override name = 'JSONDecodeError';
  constructor(msg: string, doc: string[], pos: number) {
    const before = doc.slice(0, pos);
    const line = before.filter((c) => c === '\n').length + 1;
    super(`${msg}: line ${line} column ${pos - before.lastIndexOf('\n')} (char ${pos})`);
  }
}

const HEX4 = /^[0-9a-fA-F]{4}$/;
const NUMBER = /^(-?(?:0|[1-9][0-9]*))(\.[0-9]+)?([eE][-+]?[0-9]+)?/;
// int('…') refuses more than 4300 digits (sys.get_int_max_str_digits()); a text with such a run is read slowly
const MAX_DIGITS = 4300;
const tooManyDigits = (digits: number) =>
  new PyValueError(`Exceeds the limit (${MAX_DIGITS} digits) for integer string conversion: value has ${digits} digits; use sys.set_int_max_str_digits() to increase the limit`);
/** int(b'123') of ASCII digits, as a bigint: more than 4300 digits is Python's ValueError. */
export function pyIntDigits(digits: string): bigint {
  if (digits.length > MAX_DIGITS) throw tooManyDigits(digits.length);
  return BigInt(digits);
}
const LONG = new RegExp(`[0-9]{${MAX_DIGITS + 1}}`);
const ESCAPES: Record<string, string> = { '"': '"', '\\': '\\', '/': '/', b: '\b', f: '\f', n: '\n', r: '\r', t: '\t' };

/** json.loads: what Python accepts (NaN, Infinity, any whitespace-free nesting) and the same JSONDecodeError for the
 *  rest. Positions count code points, as Python's str does. */
export function pyLoads(text: string): unknown {
  // JSON.parse takes the same texts, save NaN and Infinity, and gives the same values: only what it refuses is read
  // here, by code points (Python's positions), to tell those two or Python's error. So is an int too long for Python.
  if (LONG.test(text)) return pySlowLoads(text);
  try {
    return JSON.parse(text);
  } catch {
    return pySlowLoads(text);
  }
}

/** json.loads for a value that is written back out (stored or hashed): a number written as a float (1.0, 2e3) stays a
 *  PyFloat, so pyDumps writes it as Python did ("1.0"), not as an int. */
export function pyLoadsFloats(text: string): unknown {
  const float = (v: number) => new PyFloat(v);
  if (LONG.test(text)) return pySlowLoads(text, true);
  try {
    return JSON.parse(text, (_k, v: unknown, ctx?: { source?: string }) => {
      if (typeof v !== 'number') return v;
      const src = ctx?.source ?? '';
      return /[.eE]/.test(src) ? float(v) : Number.isSafeInteger(v) ? v : new PyInt(src);
    });
  } catch {
    return pySlowLoads(text, true); // NaN, Infinity and Python's errors
  }
}

function pySlowLoads(text: string, floats = false): unknown {
  const s = [...text];
  const ws = (i: number) => {
    while (i < s.length && ' \t\n\r'.includes(s[i]!)) i++;
    return i;
  };
  class Stop {
    constructor(readonly at: number) {}
  }
  const string = (begin: number): [string, number] => {
    let out = '';
    let i = begin;
    for (;;) {
      if (i >= s.length) throw new PyJsonError('Unterminated string starting at', s, begin - 1);
      const c = s[i]!;
      if (c === '"') return [out, i + 1];
      if (c.codePointAt(0)! < 0x20) throw new PyJsonError('Invalid control character at', s, i);
      if (c !== '\\') {
        out += c;
        i++;
        continue;
      }
      const esc = s[i + 1];
      if (esc === undefined) throw new PyJsonError('Unterminated string starting at', s, begin - 1);
      if (esc !== 'u') {
        if (!Object.hasOwn(ESCAPES, esc)) throw new PyJsonError('Invalid \\escape', s, i);
        out += ESCAPES[esc];
        i += 2;
        continue;
      }
      const hex = s.slice(i + 2, i + 6).join('');
      if (!HEX4.test(hex)) throw new PyJsonError('Invalid \\uXXXX escape', s, i + 1);
      let cp = parseInt(hex, 16);
      i += 6;
      if (cp >= 0xd800 && cp <= 0xdbff && s[i] === '\\' && s[i + 1] === 'u') {
        const low = s.slice(i + 2, i + 6).join('');
        if (!HEX4.test(low)) throw new PyJsonError('Invalid \\uXXXX escape', s, i + 1);
        const lo = parseInt(low, 16);
        if (lo >= 0xdc00 && lo <= 0xdfff) {
          cp = 0x10000 + ((cp - 0xd800) << 10) + (lo - 0xdc00);
          i += 6;
        }
      }
      out += String.fromCodePoint(cp);
    }
  };
  const value = (i: number): [unknown, number] => {
    const c = s[i];
    if (c === '"') return string(i + 1);
    if (c === '{') {
      const obj: Record<string, unknown> = {};
      i = ws(i + 1);
      if (s[i] === '}') return [obj, i + 1];
      for (;;) {
        if (s[i] !== '"') throw new PyJsonError('Expecting property name enclosed in double quotes', s, i);
        const [k, after] = string(i + 1);
        i = ws(after);
        if (s[i] !== ':') throw new PyJsonError("Expecting ':' delimiter", s, i);
        i = ws(i + 1);
        let v: unknown;
        try {
          [v, i] = value(i);
        } catch (e) {
          if (e instanceof Stop) throw new PyJsonError('Expecting value', s, e.at);
          throw e;
        }
        Object.defineProperty(obj, k, { value: v, enumerable: true, writable: true, configurable: true });
        i = ws(i);
        if (s[i] === '}') return [obj, i + 1];
        if (s[i] !== ',') throw new PyJsonError("Expecting ',' delimiter", s, i);
        const comma = i;
        i = ws(i + 1);
        if (s[i] === '}') throw new PyJsonError('Illegal trailing comma before end of object', s, comma);
      }
    }
    if (c === '[') {
      const arr: unknown[] = [];
      i = ws(i + 1);
      if (s[i] === ']') return [arr, i + 1];
      for (;;) {
        let v: unknown;
        try {
          [v, i] = value(i);
        } catch (e) {
          if (e instanceof Stop) throw new PyJsonError('Expecting value', s, e.at);
          throw e;
        }
        arr.push(v);
        i = ws(i);
        if (s[i] === ']') return [arr, i + 1];
        if (s[i] !== ',') throw new PyJsonError("Expecting ',' delimiter", s, i);
        const comma = i;
        i = ws(i + 1);
        if (s[i] === ']') throw new PyJsonError('Illegal trailing comma before end of array', s, comma);
      }
    }
    const rest = s.slice(i, i + 9).join('');
    for (const [word, v] of [['null', null], ['true', true], ['false', false], ['NaN', NaN], ['Infinity', Infinity], ['-Infinity', -Infinity]] as const) {
      if (rest.startsWith(word)) return [floats && typeof v === 'number' ? new PyFloat(v) : v, i + word.length];
    }
    let to = i;
    while (to < s.length && '-+.eE0123456789'.includes(s[to]!)) to++;
    const m = NUMBER.exec(s.slice(i, to).join(''));
    if (m) {
      const digits = m[1]!.replace('-', '').length;
      if (!m[2] && !m[3] && digits > MAX_DIGITS) throw tooManyDigits(digits);
      const n = Number(m[0]);
      return [!floats ? n : /[.eE]/.test(m[0]) ? new PyFloat(n) : Number.isSafeInteger(n) ? n : new PyInt(m[0]), i + m[0].length];
    }
    throw new Stop(i);
  };
  const start = ws(0);
  let v: unknown, end: number;
  try {
    [v, end] = value(start);
  } catch (e) {
    if (e instanceof Stop) throw new PyJsonError('Expecting value', s, e.at);
    throw e;
  }
  end = ws(end);
  if (end !== s.length) throw new PyJsonError('Extra data', s, end);
  return v;
}

/** The text json.loads makes of bytes: json.detect_encoding (a BOM, or the zero bytes of UTF-16/32 around ASCII), then
 *  the strict decoder. Throws on bytes that are not that encoding. */
export function pyJsonText(b: Uint8Array) {
  const at = (i: number) => b[i] ?? -1;
  // Python keeps two passed surrogates two characters (never 😀); a JS string would join a high and a low one into a
  // real character, which could then equal a real room or name. The low one becomes U+FFFD, so it equals nothing.
  const join = (s: string, unit: number) =>
    s + (unit >= 0xdc00 && unit <= 0xdfff && /[\ud800-\udbff]$/.test(s) ? '\ufffd' : String.fromCharCode(unit));
  const starts = (...xs: number[]) => xs.every((x, i) => at(i) === x);
  const utf32 = (le: boolean, skip: number) => {
    if ((b.length - skip) % 4) throw new TypeError('truncated UTF-32');
    const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
    let s = '';
    for (let i = skip; i < b.length; i += 4) {
      const cp = v.getUint32(i, le);
      s = cp >= 0xd800 && cp <= 0xdfff ? join(s, cp) : s + String.fromCodePoint(cp);
    }
    return s;
  };
  // decode(..., 'surrogatepass'): a lone surrogate passes (UTF-16's unpaired units, UTF-8's ED A0..BF xx), nothing else
  const utf16 = (le: boolean, from: number) => {
    if ((b.length - from) % 2) throw new TypeError('truncated UTF-16');
    const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
    const units: number[] = [];
    for (let i = from; i < b.length; i += 2) units.push(v.getUint16(i, le));
    let s = '';
    for (let i = 0; i < units.length; i += 4096) s += String.fromCharCode(...units.slice(i, i + 4096));
    return s;
  };
  const utf8 = (from: number) => {
    const strict = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
    let s = '', start = from;
    for (let i = from; i + 2 < b.length; i++) {
      if (b[i] === 0xed && b[i + 1]! >= 0xa0 && b[i + 1]! <= 0xbf && b[i + 2]! >= 0x80 && b[i + 2]! <= 0xbf) {
        s = join(s + strict.decode(b.subarray(start, i)), 0xd000 | ((b[i + 1]! & 0x3f) << 6) | (b[i + 2]! & 0x3f));
        start = i + 3;
        i += 2;
      }
    }
    return s + strict.decode(b.subarray(start));
  };
  const dec = (enc: string, from = 0) => (enc === 'utf-8' ? utf8(from) : utf16(enc === 'utf-16le', from));
  const text = () => {
    if (starts(0, 0, 0xfe, 0xff)) return utf32(false, 4);
    if (starts(0xff, 0xfe, 0, 0)) return utf32(true, 4);
    if (starts(0xfe, 0xff)) return dec('utf-16be', 2);
    if (starts(0xff, 0xfe)) return dec('utf-16le', 2);
    if (starts(0xef, 0xbb, 0xbf)) return dec('utf-8', 3);
    if (b.length >= 4) {
      if (!at(0)) return at(1) ? dec('utf-16be') : utf32(false, 0);
      if (!at(1)) return at(2) || at(3) ? dec('utf-16le') : utf32(true, 0);
    } else if (b.length === 2) {
      if (!at(0)) return dec('utf-16be');
      if (!at(1)) return dec('utf-16le');
    }
    return dec('utf-8');
  };
  // Whether the backslash at `at` starts an escape: an odd run of backslashes ends there, however long.
  const escapes = (s: string, at: number) => {
    let n = 0;
    while (at - n >= 0 && s[at - n] === '\\') n++;
    return n % 2 === 1;
  };
  // The same for a passed surrogate beside a \u escape of the other half: json.loads joins only two escapes.
  return text().replace(/[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g, (c, i: number, s: string) => {
    const high = c < '\udc00';
    const escaped = high ? /^\\u[dD][c-fC-F][0-9a-fA-F]{2}/.test(s.slice(i + 1, i + 7))
      : /\\u[dD][89abAB][0-9a-fA-F]{2}$/.test(s.slice(Math.max(0, i - 6), i)) && escapes(s, i - 6);
    return escaped ? '\ufffd' : c;
  });
}
