#!/usr/bin/env bun
// Weft's language check: every Slovak text in app/src/**/*.ts is wrapped in T(...) or T`...` and has its English in
// app/src/i18n-en.ts (see app/src/i18n.ts). Prints what is missing and exits 1; `--stale` also lists English nobody
// uses. A string that must stay Slovak (data sent to people, a key the bridge compares) gets `// i18n-ignore` on its
// line. Usage: bun tools/i18n-check.ts [--stale]
import { join, relative } from 'node:path';
import { ALPHA, byCodePoint, byPathParts, D, lower, readText, S, splitLines, WORD } from './py-text.ts';

const APP = join(import.meta.dir, '..', 'app', 'src');
// mirror-text.ts: what a group's copy says to the people in it, always Slovak; the sentences Weft itself shows are in main/.
const FILES = [...new Bun.Glob('**/*.ts').scanSync({ cwd: APP, dot: true })]
  .filter((p) => !['i18n.ts', 'i18n-en.ts', 'sw.ts', 'automatizacie.ts', 'mirror-text.ts'].includes(p.split('/').at(-1)!))
  .sort(byPathParts)
  .map((p) => join(APP, p));
const SK = /[áäčďéíĺľňóôŕšťúýžÁÄČĎÉÍĹĽŇÓÔŔŠŤÚÝŽ]/u;
// Slovak's short words that a sentence without diacritics still has („8 z 10“, „denne po“). Python's re.I also took
// İ and ı for i, which the u flag's case folding does not (it already takes ſ for s and K for k).
const SMALL_WORDS = 'z|zo|v|vo|do|od|pre|po|je|sa|nie|alebo|cez|za|pri|ku|so|aj|ani|ako|už|len|dnes|teraz'.replaceAll('i', '[iİı]');
const SMALL = new RegExp(`(?:^|${S})(${SMALL_WORDS})${S}`, 'iu');
const REGEX_BEFORE = new Set([...'(,=:[!&|?{};+-*%<>~^', 'return', 'typeof', 'case', 'in', 'of', 'delete', 'void', 'new', 'throw', '']);
const WORDS = new RegExp(`[${WORD}]{3,}`, 'gu');
const IDENT = new RegExp(`[${WORD}$]+`, 'uy');
const EN_LINE = new RegExp(`^${S}*("(?:[^"\\\\]|\\\\.)*"): ("(?:[^"\\\\]|\\\\.)*"),$`, 'u');
// str.isalnum() and str.isalpha() in Python's Unicode: \w without the underscore
const ALNUM = new RegExp(`^(?!_)[${WORD}]$`, 'u');
const isAlnum = (c: string) => ALNUM.test(c);
const ISALPHA = new RegExp(`^${ALPHA}$`, 'u');
// str.isspace() and str.strip(): Python's whitespace, which has \x1c-\x1f and not \ufeff
const SPACE = '\\t\\n\\v\\f\\r\\x1c-\\x1f \\x85\\p{Zs}\\u2028\\u2029';
const isSpace = (c: string) => new RegExp(`^[${SPACE}]$`, 'u').test(c);
const strip = (s: string) => s.replace(new RegExp(`^[${SPACE}]+|[${SPACE}]+$`, 'gu'), '');
const lstrip = (s: string) => s.replace(new RegExp(`^[${SPACE}]+`, 'u'), '');

type Literal = [start: number, end: number, kind: 'str' | 'tpl', parts: string[], prev: string];

/** Every string and template literal, with the token before it. */
function strings(src: string): Literal[] {
  const n = src.length;
  const out: Literal[] = [];
  let i = 0, prev = '';
  // at the opening backtick: the end, the cooked parts and the strings nested in ${}
  const template = (i: number): [number, string[], Literal[]] => {
    const parts: string[] = [];
    let cur = '', j = i + 1, inner: Literal[] = [];
    while (j < n) {
      const c = src[j]!;
      if (c === '\\') { cur += src.slice(j, j + 2); j += 2; continue; }
      if (c === '`') { parts.push(cur); return [j + 1, parts, inner]; }
      if (c === '$' && src.slice(j + 1, j + 2) === '{') {
        parts.push(cur); cur = '';
        const [k, sub] = expression(j + 2); j = k; inner = inner.concat(sub); continue;
      }
      cur += c; j++;
    }
    throw new SyntaxError('unclosed template');
  };
  // inside ${ ... }: the index after the closing brace
  const expression = (j: number): [number, Literal[]] => {
    let depth = 1, p = '';
    const sub: Literal[] = [];
    while (j < n) {
      const c = src[j]!;
      if ('\'"`'.includes(c)) {
        const [e, kind, parts, inner] = literal(j); sub.push([j, e, kind, parts, p], ...inner); j = e; p = 'str'; continue;
      }
      if (c === '{') depth++;
      else if (c === '}') {
        depth--;
        if (depth === 0) return [j + 1, sub];
      }
      if (!isSpace(c)) p = c;
      j++;
    }
    throw new SyntaxError('unclosed ${');
  };
  const literal = (j: number): [number, 'str' | 'tpl', string[], Literal[]] => {
    const q = src[j]!;
    if (q === '`') { const [e, parts, inner] = template(j); return [e, 'tpl', parts, inner]; }
    let k = j + 1;
    while (src[k] !== q) {
      if (k >= n) throw new SyntaxError('unclosed string');
      k += src[k] === '\\' ? 2 : 1;
    }
    return [k + 1, 'str', [src.slice(j + 1, k)], []];
  };
  while (i < n) {
    const c = String.fromCodePoint(src.codePointAt(i)!); // a character as Python sees one, also past U+FFFF
    if (src.startsWith('//', i)) { i = src.indexOf('\n', i); if (i < 0) i = n; continue; }
    if (src.startsWith('/*', i)) {
      const e = src.indexOf('*/', i);
      if (e < 0) throw new SyntaxError('unclosed comment');
      i = e + 2; continue;
    }
    if ('\'"`'.includes(c)) {
      const [e, kind, parts, inner] = literal(i); out.push([i, e, kind, parts, prev], ...inner); i = e; prev = 'str'; continue;
    }
    if (c === '/' && REGEX_BEFORE.has(prev)) {
      let k = i + 1, cls = false;
      while (k < n && (cls || src[k] !== '/')) {
        if (src[k] === '\\') k++;
        else if (src[k] === '[') cls = true;
        else if (src[k] === ']') cls = false;
        k++;
      }
      i = k + 1;
      while (i < n && ISALPHA.test(String.fromCodePoint(src.codePointAt(i)!))) i += src.codePointAt(i)! > 0xffff ? 2 : 1;
      prev = 're'; continue;
    }
    if (isAlnum(c) || c === '_' || c === '$') {
      IDENT.lastIndex = i;
      prev = IDENT.exec(src)![0]; i += prev.length; continue;
    }
    if (!isSpace(c)) prev = c;
    i += c.length;
  }
  return out;
}

const ESC: Record<string, string> = { n: '\n', t: '\t', r: '\r', b: '\b', f: '\f', v: '\v', '0': '\0' };

function unescape(s: string): string {
  return s.replace(/\\(u\{[0-9a-fA-F]+\}|u[0-9a-fA-F]{4}|x[0-9a-fA-F]{2}|.)/gsu, (_, e: string) => {
    if (e[0] === 'u') return String.fromCodePoint(parseInt(e[1] === '{' ? e.slice(2, -1) : e.slice(1), 16));
    if (e[0] === 'x') return String.fromCodePoint(parseInt(e.slice(1), 16));
    return ESC[e] ?? e;
  });
}

const json = (s: string) => JSON.stringify(s);
const words = (s: string) => lower(s).match(WORDS) ?? [];

const en = new Map<string, string>();
for (const line of splitLines(readText(join(APP, 'i18n-en.ts')))) {
  const m = EN_LINE.exec(line);
  if (m) en.set(JSON.parse(m[1]!), JSON.parse(m[2]!));
}
const valueWords = new Set([...en.values()].flatMap(words));
const vocab = new Set([...en.keys()].flatMap(words).filter((w) => !valueWords.has(w)));
const bad: string[] = [];
const used = new Set<string>();
for (const path of FILES) {
  const src = readText(path);
  const lines = splitLines(src);
  const name = relative(APP, path);
  const breaks: number[] = [];
  for (let k = src.indexOf('\n'); k >= 0; k = src.indexOf('\n', k + 1)) breaks.push(k);
  // src.count('\n', 0, start) + 1
  const lineOf = (at: number) => { let lo = 0, hi = breaks.length; while (lo < hi) { const mid = (lo + hi) >> 1; if (breaks[mid]! < at) lo = mid + 1; else hi = mid; } return lo + 1; };
  for (const [start, end, kind, parts, prev] of strings(src)) {
    const line = lineOf(start);
    if ((lines[line - 1] ?? '').includes('i18n-ignore')) continue;
    const text = parts.map(unescape).join('{}');
    const wrapped = (prev === 'T' && kind === 'tpl') || src.slice(Math.max(0, start - 2), start) === 'T(';
    const after = lstrip(src.slice(end, end + 40));
    if (after.startsWith(':') && (prev === '{' || prev === ',')) continue; // an object key
    if (prev === 'import' || strip(src.slice(Math.max(0, start - 5), start)).endsWith('from')) continue;
    if (wrapped) {
      used.add(text);
      const english = en.get(text);
      if (english === undefined) bad.push(`${name}:${line}: no English for ${json(text)}`);
      else if (text.split('{}').length - 1 !== (english.match(new RegExp(`\\{${D}*\\}`, 'gu')) ?? []).length) bad.push(`${name}:${line}: English has other placeholders than ${json(text)}`);
      continue;
    }
    const ws = words(text);
    if (/^[a-z0-9 ]+$/u.test(text) && text.split(' ').length - 1 >= 2) continue; // search keywords (Ctrl+K), both languages
    const bare = text.replace(/\{\}/gu, ' ');
    if (SK.test(bare) || (ws.length && ws.some((w) => vocab.has(w)) && strip(text).includes(' ')) || SMALL.test(bare)
      || (en.has(text.replace(/[.:…]+$/u, '')) && !en.has(text))) {
      bad.push(`${name}:${line}: not wrapped in T: ${[...json(text)].slice(0, 90).join('')}`);
    }
  }
}
console.log(bad.join('\n'));
if (process.argv.includes('--stale')) {
  for (const k of [...en.keys()].filter((k) => !used.has(k)).sort(byCodePoint)) console.log(`i18n-en.ts: unused ${json(k)}`);
}
console.error(`${bad.length} problems, ${used.size} texts wrapped, ${en.size} English entries`);
process.exit(bad.length ? 1 : 0);
