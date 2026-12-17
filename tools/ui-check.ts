#!/usr/bin/env bun
// Weft's look check (DESIGN.md): colours only as tokens, no shadows, no endless animation, every icon from
// app/src/icons.ts at 24 or 48 px, Settings' rows only from app/src/set-kit.ts (no checkbox rows of their own), one set
// of marks for how far a message got (never a bubble of another look), and the language check (tools/i18n-check.ts). Prints what breaks a rule and exits 1.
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

// How far a message got has one set of marks for every network (CLAUDE.md, „How far Karchi's message got“; Karchi,
// 2026-12-18: „musí byť zjednotené a nič nové sa nebude vymýšľať“). A network fits onto these; the bubble itself never
// shows it (no grey, no colour), and no view draws a mark of its own. Changing this list needs Karchi's yes.
const SEND_STATES = "export type SendState = 'sending' | 'server' | 'sent' | 'untold' | 'delivered';";
const SEND_MARKS = "export const SEND_ICONS: Record<SendState, IconName> = { sending: 'send', server: 'send-circle', sent: 'check', untold: 'check-question', delivered: 'check-circle' };";
const gallery = readText(join(APP, 'src', 'main', '30-gallery.ts'));
if (!gallery.includes(SEND_STATES)) bad.push(`src/main/30-gallery.ts: the states of a sent message changed (only sending, server, sent, untold, delivered; a new network fits onto these)`);
if (!gallery.includes(SEND_MARKS)) bad.push('src/main/30-gallery.ts: the marks of a sent message changed (SEND_ICONS: send, send-circle, check, check-question, check-circle)');
for (const rel of files) {
  if (rel === 'main/30-gallery.ts' || rel === 'main/22-view.ts') continue; // sendMark and EduPage's eduMark, both from SEND_ICONS
  splitLines(readText(join(APP, 'src', rel))).forEach((line, i) => {
    if (/class: [`'"]mstate\b/u.test(line) && !line.includes('ui-ignore')) bad.push(`src/${rel}:${i + 1}: a sent message's mark of its own; it comes from sendMark (SEND_ICONS)`);
  });
}
// The bubble's own look: only a message still in Weft (`.msg.pending`, not yet on asus) is faded; nothing else fades
// or greys a message, and no state of a sent message colours it (a refused one says „neodoslané“ in its mark line).
const STATE_CLASS = /^(waits|server|sending|sent|untold|delivered|unsent|queued|taken|unknown)$/u;
splitLines(readText(join(APP, 'app.css'))).forEach((line, i) => {
  const rule = /^([^{]*\.msg\b[^{]*)\{([^}]*)\}/u.exec(line);
  if (!rule || line.includes('ui-ignore')) return;
  const sel = rule[1]!.trim(), body = rule[2]!;
  if (/(^|;)\s*(opacity|filter)\s*:/u.test(body) && /\.bubble\b|\.msg(\.[\w-]+)*\s*$/u.test(sel) && sel !== '.msg.pending .bubble')
    bad.push(`app.css:${i + 1}: ${sel} fades a message; a message's state shows only in its mark (only .msg.pending .bubble may)`);
  const classes = [...sel.matchAll(/\.msg((?:\.[\w-]+)+)/gu)].flatMap((m) => m[1]!.split('.').filter(Boolean));
  if (classes.some((c) => STATE_CLASS.test(c)) && /(^|;)\s*(background|background-color|color|border-color)\s*:/u.test(body))
    bad.push(`app.css:${i + 1}: ${sel} colours a message by its state; that shows only in its mark`);
});

console.log(bad.join('\n'));
const i18n = Bun.spawnSync(['bun', join(ROOT, 'tools', 'i18n-check.ts')], { stdout: 'inherit', stderr: 'inherit' }).exitCode;
console.error(`${bad.length} look problems`);
process.exit(bad.length || i18n ? 1 : 0);
