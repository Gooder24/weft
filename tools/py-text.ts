// Python's text rules the tools kept when they moved from Python, so they print what they printed: str.splitlines(),
// the order of sorted() on str and on pathlib paths, and \w as Python's re reads it.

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
export { PY_WORD as WORD } from './py-word.ts';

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
