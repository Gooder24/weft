import { readFileSync } from 'node:fs';
import { PY_ALPHA, PY_DIGIT, PY_LOWER, PY_UNPRINTABLE, PY_WORD } from './py-word.ts';

// Python's text rules the tools kept when they moved from Python, so they print what they printed: str.splitlines(),
// the order of sorted() on str and on pathlib paths, \w, \d, \b and str.isalpha() as Python's re and str read them,
// str.lower() and repr() of a str.

/** Path.read_text(): UTF-8 with universal newlines, so \r\n and \r arrive as \n. */
export const readText = (path: string) => readFileSync(path, 'utf8').replace(/\r\n?/gu, '\n');

/** str.splitlines(): every line break Python knows, no empty line after a final break. */
export function splitLines(text: string): string[] {
  const lines = text.split(/\r\n|[\n\r\v\f\x1c-\x1e\x85\u2028\u2029]/u);
  if (lines.at(-1) === '') lines.pop();
  return lines;
}

/** sorted() on str: by code point, not by UTF-16 unit. */
export function byCodePoint(a: string, b: string): number {
  const x = [...a], y = [...b];
  for (let i = 0; i < Math.min(x.length, y.length); i++) {
    const d = x[i]!.codePointAt(0)! - y[i]!.codePointAt(0)!;
    if (d) return d;
  }
  return x.length - y.length;
}

/** sorted() on pathlib paths: part by part, so a folder's files come right after its name ("main/x" before "main.ts"). */
export function byPathParts(a: string, b: string): number {
  const x = a.split('/'), y = b.split('/');
  for (let i = 0; i < Math.min(x.length, y.length); i++) {
    const d = byCodePoint(x[i]!, y[i]!);
    if (d) return d;
  }
  return x.length - y.length;
}

/** The characters of Python's \w (str.isalnum() and the underscore) in its Unicode, for building regular expressions. */
export const WORD = PY_WORD;
/** Python's \d, \b and str.isalpha() in a regular expression (use inside a RegExp source with the u flag). */
export const D = `[${PY_DIGIT}]`;
export const B = `(?:(?<=[${PY_WORD}])(?![${PY_WORD}])|(?<![${PY_WORD}])(?=[${PY_WORD}]))`;
export const ALPHA = `[${PY_ALPHA}]`;

/** Python's whitespace (str.isspace(), what str.strip() and str.split() take): JavaScript's lacks \x1c-\x1f and
 * \x85 and adds \ufeff. */
const SPACE = '\\t\\n\\v\\f\\r\\x1c-\\x20\\x85\\xa0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000';
const EDGES = new RegExp(`^[${SPACE}]+|[${SPACE}]+$`, 'gu');
const END = new RegExp(`[${SPACE}]+$`, 'u');
/** Python's str.strip() and str.rstrip(). */
export const strip = (text: string) => text.replace(EDGES, '');
export const rstrip = (text: string) => text.replace(END, '');
/** Python's \s in a regular expression: the same characters (use inside a RegExp source). */
export const S = `[${SPACE}]`;

/** Whether a character has a canonical combining class other than 0 (Python's unicodedata.combining): NFD reorders
 * it past U+0301 (class 230) or U+0334 (class 1); a class-0 mark such as U+034F blocks both. */
const combiningCache = new Map<string, boolean>();
export function combining(c: string): boolean {
  let v = combiningCache.get(c);
  if (v === undefined) {
    v = ('a\u0301' + c).normalize('NFD') !== 'a\u0301' + c || ('a' + c + '\u0334').normalize('NFD') !== 'a' + c + '\u0334';
    combiningCache.set(c, v);
  }
  return v;
}

/** str.lower(): toLowerCase() except for the letters Bun's newer Unicode pairs and Python's does not. */
export function lower(text: string): string {
  let out = '', run = '';
  for (const c of text) {
    const py = PY_LOWER[c.codePointAt(0)!];
    if (py === undefined) run += c;
    else (out += run.toLowerCase() + py), (run = '');
  }
  return out + run.toLowerCase();
}

const UNPRINTABLE = new RegExp(`[${PY_UNPRINTABLE}\\p{Cs}]`, 'u');
/** repr() of a str: quoted, with backslashes, the quote, \t, \n, \r and what str.isprintable() refuses escaped. */
export function repr(text: string): string {
  const q = text.includes("'") && !text.includes('"') ? '"' : "'";
  let out = q;
  for (const c of text) {
    const n = c.codePointAt(0)!;
    if (c === q || c === '\\') out += '\\' + c;
    else if (c === '\t') out += '\\t';
    else if (c === '\n') out += '\\n';
    else if (c === '\r') out += '\\r';
    else if (UNPRINTABLE.test(c)) {
      const [p, w] = n < 0x100 ? ['x', 2] : n < 0x10000 ? ['u', 4] : ['U', 8];
      out += `\\${p}${n.toString(16).padStart(w, '0')}`;
    } else out += c;
  }
  return out + q;
}
