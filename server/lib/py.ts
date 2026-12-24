// Small helpers the server modules share. Weft's server was Python before: a few of these keep its spelling (str(),
// json.dumps) where stored ids, calendars.json or an answer depend on it.
import { isIP } from 'node:net';

/** The characters str.isspace() calls whitespace, as a regex class body. */
export const PY_SPACE = '\\t\\n\\v\\f\\r\\x1c-\\x20\\x85\\xa0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000';
const EDGES = new RegExp(`^[${PY_SPACE}]+|[${PY_SPACE}]+$`, 'g');

export const pyStrip = (s: string) => s.replace(EDGES, '');

export const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

export const truthy = (v: unknown) => (Array.isArray(v) ? v.length > 0 : isRecord(v) ? Object.keys(v).length > 0 : Boolean(v));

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

/** json.dumps(v, ensure_ascii=False, indent=…); indent null is one line with ", " and ": ". ascii: non-ASCII as \\uXXXX;
 *  compact: "," and ":"; sortKeys: keys in the order of their code points. */
export function pyDumps(v: unknown, indent: number | null = 2, opts: { ascii?: boolean; compact?: boolean; sortKeys?: boolean } = {}, level = 0): string {
  if (v === null || v === undefined) return 'null';
  if (typeof v === 'boolean') return String(v);
  if (typeof v === 'number') return String(v);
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

// ------------------------------------------------------------------ numbers, text and times

/** A whole number written in decimal digits, else PyValueError. */
export function pyInt(s: string) {
  if (!/^\s*[+-]?\d+\s*$/.test(s)) throw new PyValueError(`invalid literal for int() with base 10: ${pyRepr(s)}`);
  return Number(s);
}

/** str.split() without arguments: runs of whitespace, none empty. */
export const pySplit = (s: string) => s.split(new RegExp(`[${PY_SPACE}]+`)).filter(Boolean);

/** The first n characters (code points, not UTF-16 units). */
export const pySlice = (s: string, n: number) => (s.length <= n ? s : [...s].slice(0, n).join(''));

const ISO = /^(\d{4})-(\d\d)-(\d\d)(?:[T ]\d\d:\d\d(?::\d\d(?:\.\d+)?)?(?:Z|[+-]\d\d:?\d\d)?)?$/;
/** An ISO 8601 date or time in milliseconds, else PyValueError. Without an offset it is this machine's local time. */
export function isoMs(s: string) {
  const [, year, month, day] = ISO.exec(s) ?? [];
  const ms = Date.parse(s.length === 10 ? `${s}T00:00` : s);
  // Date.parse takes 30 February for 2 March
  if (!day || Number.isNaN(ms) || Number(day) > new Date(Date.UTC(Number(year), Number(month), 0)).getUTCDate()) throw new PyValueError(`Invalid isoformat string: ${pyRepr(s)}`);
  return ms;
}
