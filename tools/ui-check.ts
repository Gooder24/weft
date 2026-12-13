#!/usr/bin/env bun
// Weft's look check (DESIGN.md): colours only as tokens, no shadows, no endless animation, every icon from
// app/src/icons.ts at 24 or 48 px, Settings' rows only from app/src/set-kit.ts (no checkbox rows of their own), and the
// language check (tools/i18n-check.ts). Prints what breaks a rule and exits 1.
// A deliberate exception carries `/* brand */` (a network's own colour) or `ui-ignore: <why>` on its line.
// Usage: bun tools/ui-check.ts
import { join } from 'node:path';
import { B, byPathParts, D, readText, repr, S, splitLines, strip } from './py-text.ts';

// The rules' patterns with Python's \s, \b and \d (tools/py-text.ts), as the Python tool before it read them.
const ROOT_OPEN = new RegExp(`^${S}*:root${S}*\\{`, 'u');
const COLOUR = new RegExp(`#[0-9a-fA-F]{3,8}${B}|${B}rgba?\\(|${B}hsla?\\(`, 'u');
const SHADOW = new RegExp(`box-shadow:${S}*([^;]+)`, 'gu');
const ENDLESS = new RegExp(`animation[^;]*infinite|animation-iteration-count:${S}*infinite`, 'u');
// re.M's ^ starts a line only after \n
const ICON_NAME = new RegExp(`(?:^|(?<=\\n))${S}*'([a-z0-9-]+)': '`, 'gu');
const COMMENT = new RegExp(`^${S}*(\\/\\/|\\/\\*|\\*|import )`, 'u');
const ICON_VAR = new RegExp(`(?:[\\[(,{]${S}*|${B}(?:const|let|var)${S}+)icon${S}*(?:[\\]),}]|=(?!=))`, 'u');
const ICON_CALL = new RegExp(`${B}icon\\('([^']+)'(?:,${S}*(${D}+))?\\)`, 'gu');

const ROOT = join(import.meta.dir, '..');
const APP = join(ROOT, 'app');
const bad: string[] = [];

let depth = 0, inTokens = false;
splitLines(readText(join(APP, 'app.css'))).forEach((line, i) => {
  const n = i + 1;
  const ok = line.includes('/* brand */') || line.includes('ui-ignore');
  if (ROOT_OPEN.test(line)) inTokens = true;
  if (!inTokens && !ok) {
    if (COLOUR.test(line)) bad.push(`app.css:${n}: a colour that is not a token (add it to :root or use one)`);
    for (const m of line.matchAll(SHADOW)) {
      if (!m[1]!.split(',').every((part) => /^(inset|none|0 0 0 )/u.test(strip(part)))) bad.push(`app.css:${n}: a shadow (only rings: inset or 0 0 0 <width>)`);
    }
    if (/text-shadow|drop-shadow/u.test(line)) bad.push(`app.css:${n}: a shadow`);
    if (ENDLESS.test(line)) bad.push(`app.css:${n}: an endless animation`);
  }
  if (inTokens) {
    depth += line.split('{').length - line.split('}').length;
    if (depth <= 0 && line.includes('}')) { inTokens = false; depth = 0; }
  }
});

const names = new Set([...readText(join(APP, 'src', 'icons.ts')).matchAll(ICON_NAME)].map((m) => m[1]!));
const files = [...new Bun.Glob('**/*.ts').scanSync({ cwd: join(APP, 'src'), dot: true })].sort(byPathParts);
for (const rel of files) {
  if (['icons.ts', 'i18n-en.ts', 'automatizacie.ts'].includes(rel.split('/').at(-1)!)) continue; // automatizacie: its own page
  const where = `src/${rel}`;
  splitLines(readText(join(APP, 'src', rel))).forEach((line, i) => {
    const n = i + 1;
    if (line.includes('ui-ignore')) return;
    if (line.includes('<svg') || /createElementNS\([^)]*svg/u.test(line)) bad.push(`${where}:${n}: an own <svg>; icons come from icons.js (icon(name))`);
    if (/\}, '[⌀-✒✔-➿\u{1F300}-\u{1FAFF}]️?'\)/u.test(line)) bad.push(`${where}:${n}: an emoji or symbol as an icon; use icon(name)`);
    if (!COMMENT.test(line) && ICON_VAR.test(line)) bad.push(`${where}:${n}: a variable named icon hides icon() from icons.js`);
    if (/class: ['`](bcheck|toggle)\b/u.test(line)) bad.push(`${where}:${n}: a row of its own; Settings and forms build rows with app/src/set-kit.ts (sk.toggle, sk.row)`);
    for (const m of line.matchAll(ICON_CALL)) {
      if (!names.has(m[1]!)) bad.push(`${where}:${n}: no icon ${repr(m[1]!)} in icons.js`);
      if (m[2] && m[2] !== '24' && m[2] !== '48') bad.push(`${where}:${n}: icon size ${m[2]} (only 24 or 48)`);
    }
  });
}

console.log(bad.join('\n'));
const i18n = Bun.spawnSync(['bun', join(ROOT, 'tools', 'i18n-check.ts')], { stdout: 'inherit', stderr: 'inherit' }).exitCode;
console.error(`${bad.length} look problems`);
process.exit(bad.length || i18n ? 1 : 0);
