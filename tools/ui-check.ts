#!/usr/bin/env bun
// Weft's look check (DESIGN.md): colours only as tokens, no shadows, no endless animation, every icon from
// app/src/icons.ts at 24 or 48 px, and the language check (tools/i18n-check.ts). Prints what breaks a rule and exits 1.
// A deliberate exception carries `/* brand */` (a network's own colour) or `ui-ignore: <why>` on its line.
// Usage: bun tools/ui-check.ts
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { byPathParts, splitLines } from './py-text.ts';

const ROOT = join(import.meta.dir, '..');
const APP = join(ROOT, 'app');
const bad: string[] = [];

let depth = 0, inTokens = false;
splitLines(readFileSync(join(APP, 'app.css'), 'utf8')).forEach((line, i) => {
  const n = i + 1;
  const ok = line.includes('/* brand */') || line.includes('ui-ignore');
  if (/^\s*:root\s*\{/u.test(line)) inTokens = true;
  if (!inTokens && !ok) {
    if (/#[0-9a-fA-F]{3,8}\b|\brgba?\(|\bhsla?\(/u.test(line)) bad.push(`app.css:${n}: a colour that is not a token (add it to :root or use one)`);
    for (const m of line.matchAll(/box-shadow:\s*([^;]+)/gu)) {
      if (!m[1]!.split(',').every((part) => /^(inset|none|0 0 0 )/u.test(part.trim()))) bad.push(`app.css:${n}: a shadow (only rings: inset or 0 0 0 <width>)`);
    }
    if (/text-shadow|drop-shadow/u.test(line)) bad.push(`app.css:${n}: a shadow`);
    if (/animation[^;]*infinite|animation-iteration-count:\s*infinite/u.test(line)) bad.push(`app.css:${n}: an endless animation`);
  }
  if (inTokens) {
    depth += line.split('{').length - line.split('}').length;
    if (depth <= 0 && line.includes('}')) { inTokens = false; depth = 0; }
  }
});

const names = new Set([...readFileSync(join(APP, 'src', 'icons.ts'), 'utf8').matchAll(/^\s*'([a-z0-9-]+)': '/gmu)].map((m) => m[1]!));
const files = [...new Bun.Glob('**/*.ts').scanSync({ cwd: join(APP, 'src'), dot: true })].sort(byPathParts);
for (const rel of files) {
  if (['icons.ts', 'i18n-en.ts', 'automatizacie.ts'].includes(rel.split('/').at(-1)!)) continue; // automatizacie: its own page
  const where = `src/${rel}`;
  splitLines(readFileSync(join(APP, 'src', rel), 'utf8')).forEach((line, i) => {
    const n = i + 1;
    if (line.includes('ui-ignore')) return;
    if (line.includes('<svg') || /createElementNS\([^)]*svg/u.test(line)) bad.push(`${where}:${n}: an own <svg>; icons come from icons.js (icon(name))`);
    if (/\}, '[⌀-✒✔-➿\u{1F300}-\u{1FAFF}]️?'\)/u.test(line)) bad.push(`${where}:${n}: an emoji or symbol as an icon; use icon(name)`);
    if (!/^\s*(\/\/|\/\*|\*|import )/u.test(line) && /(?:[\[(,{]\s*|\b(?:const|let|var)\s+)icon\s*(?:[\]),}]|=(?!=))/u.test(line)) bad.push(`${where}:${n}: a variable named icon hides icon() from icons.js`);
    for (const m of line.matchAll(/\bicon\('([^']+)'(?:,\s*(\p{Nd}+))?\)/gu)) {
      if (!names.has(m[1]!)) bad.push(`${where}:${n}: no icon '${m[1]}' in icons.js`);
      if (m[2] && m[2] !== '24' && m[2] !== '48') bad.push(`${where}:${n}: icon size ${m[2]} (only 24 or 48)`);
    }
  });
}

console.log(bad.join('\n'));
const i18n = Bun.spawnSync(['bun', join(ROOT, 'tools', 'i18n-check.ts')], { stdout: 'inherit', stderr: 'inherit' }).exitCode;
console.error(`${bad.length} look problems`);
process.exit(bad.length || i18n ? 1 : 0);
