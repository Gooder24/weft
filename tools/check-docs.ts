#!/usr/bin/env bun
// Accessibility check for Markdown documentation (Open Source Accessibility Framework, Testing 1 and 5).
//
// Usage: bun tools/check-docs.ts [--update-baseline]   (run in the repository root)
//
// Checks every *.md file git knows or would add (tracked, or new and not ignored), past any YAML front matter, for:
//   heading-skip    a heading that skips a level (## followed by ####)
//   heading-empty   a heading without text
//   img-alt         an image without alt text (![](x) or <img> without alt)
//   link-text       a link whose text says nothing on its own ("here", "click here", "link", "tu", "sem", ...)
//
// Known problems live in .github/a11y-baseline.json and do not fail the check; anything new does.
// --update-baseline rewrites that file from the current state. Exits 1 on a new problem.
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';

const BASELINE = '.github/a11y-baseline.json';
const VAGUE = new Set(['here', 'click here', 'link', 'this link', 'read more', 'more', 'this', 'click',
  'tu', 'sem', 'tu.', 'kliknite sem', 'klikni sem', 'viac', 'odkaz', 'tento odkaz']);
const HEADING = /^(#{1,6})(?:\s+(.*?))?\s*#*\s*$/u;
const IMG_MD = /!\[([^\]]*)\]\(/gu;
const IMG_HTML = /<img\b[^>]*>/giu;
const LINK_MD = /(?<!!)\[([^\]]+)\]\([^)]+\)/gu;
const LINK_HTML = /<a\b[^>]*>(.*?)<\/a>/giu;
// a YAML key as Python's [\w-]+\s*: reads it
const KEY = /^[\p{L}\p{N}\p{Mn}\p{Pc}-]+\s*:/u;

function markdownFiles(): string[] {
  const out = Bun.spawnSync(['git', 'ls-files', '-z', '--cached', '--others', '--exclude-standard', '*.md'], { stderr: 'inherit' });
  if (!out.success) throw new Error('git ls-files failed');
  return out.stdout.toString().split('\0')
    .filter((p) => p && existsSync(p) && statSync(p).isFile())
    .sort(byCodePoint);
}

// Python's str ordering: by code point, not by UTF-16 unit
function byCodePoint(a: string, b: string): number {
  const x = [...a], y = [...b];
  for (let i = 0; i < Math.min(x.length, y.length); i++) {
    const d = x[i]!.codePointAt(0)! - y[i]!.codePointAt(0)!;
    if (d) return d;
  }
  return x.length - y.length;
}

// str.splitlines(): every line break Python knows, no empty line after a final break
function splitLines(text: string): string[] {
  const lines = text.split(/\r\n|[\n\r\v\f\x1c-\x1e\x85\u2028\u2029]/u);
  if (lines.at(-1) === '') lines.pop();
  return lines;
}

type Problem = [line: number, rule: string, snippet: string];

function problems(path: string): Problem[] {
  const found: Problem[] = [];
  let level = 0;
  let fence: string | null = null;
  const lines = splitLines(new TextDecoder().decode(readFileSync(path)));
  // YAML front matter is metadata, not rendered Markdown: a first line ---, a key: on the next line, then only
  // key:, indented, list, comment or blank lines up to a closing --- or ... at the start of a line (as in
  // SKILL.md). Anything else is a thematic break and the text after it is checked.
  const closing = lines.slice(1).findIndex((l) => ['---', '...'].includes(l.trimEnd()));
  const end = closing < 0 ? 0 : closing + 1;
  const yamlish = (l: string) => !l.trim() || KEY.test(l) || /^(\s|-(\s|$)|#)/u.test(l);
  const front = lines.length > 1 && lines[0]!.trimEnd() === '---' && KEY.test(lines[1]!) && lines.slice(1, end).every(yamlish) ? end : 0;
  lines.forEach((line, i) => {
    const n = i + 1;
    const stripped = line.trim();
    if (front && n <= front + 1) return;
    const m = /^(```+|~~~+)/u.exec(stripped);
    if (m) {
      fence = fence && stripped.startsWith(fence) ? null : (fence ?? m[1]!);
      return;
    }
    if (fence) return;
    const text = line.replace(/`[^`]*`/gu, '');
    const h = HEADING.exec(line);
    if (h && !line.startsWith('#!')) {
      const depth = h[1]!.length;
      if (!(h[2] ?? '').trim()) found.push([n, 'heading-empty', stripped]);
      if (level && depth > level + 1) found.push([n, 'heading-skip', stripped]);
      level = depth;
    }
    for (const [, alt] of text.matchAll(IMG_MD)) if (!alt!.trim()) found.push([n, 'img-alt', stripped]);
    for (const [tag] of text.matchAll(IMG_HTML)) if (!/\balt\s*=/iu.test(tag)) found.push([n, 'img-alt', stripped]);
    for (const [, label] of [...text.matchAll(LINK_MD), ...text.matchAll(LINK_HTML)]) {
      const plain = label!.replace(/<[^>]+>|[*_`]/gu, '').trim().toLowerCase();
      if (VAGUE.has(plain)) found.push([n, 'link-text', stripped]);
    }
  });
  return found;
}

const key = (path: string, rule: string, snippet: string) => `${path} | ${rule} | ${snippet}`;

const files = markdownFiles();
const found = files.flatMap((p) => problems(p).map(([n, rule, snip]) => ({ p, n, rule, snip })));
const keys = [...new Set(found.map((f) => key(f.p, f.rule, f.snip)))].sort(byCodePoint);
if (process.argv.includes('--update-baseline')) {
  mkdirSync('.github', { recursive: true });
  writeFileSync(BASELINE, JSON.stringify(keys, null, 2) + '\n');
  console.log(`baseline: ${keys.length} known problem(s) written to ${BASELINE}`);
  process.exit(0);
}
const known = new Set<string>(existsSync(BASELINE) ? JSON.parse(readFileSync(BASELINE, 'utf8')) : []);
const fresh = found.filter((f) => !known.has(key(f.p, f.rule, f.snip)));
for (const f of fresh) console.log(`${f.p}:${f.n}: ${f.rule}: ${f.snip}`);
const gone = [...known].filter((k) => !keys.includes(k)).length;
console.log(`${files.length} file(s), ${found.length} problem(s), ${found.length - fresh.length} in baseline, ${fresh.length} new`
  + (gone ? `, ${gone} baseline entr(y/ies) no longer present: run --update-baseline` : ''));
process.exit(fresh.length ? 1 : 0);
