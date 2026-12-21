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
// 2026-12-18: „musí byť zjednotené a nič nové sa nebude vymýšľať“). A network fits onto these. The state is read only
// by sendMark (and markSig, which redraws it), so nothing else can draw it: no other mark, no bubble faded or coloured
// by it. Changing anything below needs Karchi's yes.
const SEND_STATES = "export type SendState = 'sending' | 'server' | 'sent' | 'untold' | 'delivered';";
const SEND_MARKS = "export const SEND_ICONS: Record<SendState, IconName> = { sending: 'send', server: 'send-circle', sent: 'check', untold: 'check-question', delivered: 'check-circle' };";
const gallery = readText(join(APP, 'src', 'main', '30-gallery.ts'));
if (!gallery.includes(SEND_STATES)) bad.push('src/main/30-gallery.ts: the states of a sent message changed (only sending, server, sent, untold, delivered; a new network fits onto these)');
if (!gallery.includes(SEND_MARKS)) bad.push('src/main/30-gallery.ts: the marks of a sent message changed (SEND_ICONS: send, send-circle, check, check-question, check-circle)');
// Where each may appear: sendState in its definition, sendMark and markSig; SEND_ICONS and sendWords in sendMark and
// EduPage's eduMark (22-view.ts); the class mstate only on those marks.
const USES: Record<string, Record<string, number>> = {
  'sendState(': { 'main/30-gallery.ts': 3 },
  'SEND_ICONS': { 'main/30-gallery.ts': 2, 'main/22-view.ts': 2 },
  'sendWords(': { 'main/30-gallery.ts': 2, 'main/22-view.ts': 0 },
  'markSig(': { 'main/30-gallery.ts': 1 },
  'readFurther(': { 'main/30-gallery.ts': 2 },
  'sendMark(': { 'main/30-gallery.ts': 2 },
  'eduMark': { 'main/22-view.ts': 3 },
  // What the state is made of: the bridges' word (Room.sent), the network's own marks and which networks tell.
  // Labs reads the exact event and time for follow-ups. Its two filters skip local sends.
  // Other people's receipts (what read faces are made of), the clocks and ticks a view could set beside a message.
  'receipts': { 'i18n-en.ts': 1, 'types.ts': 1, 'main/03-offline.ts': 7, 'main/05-sync.ts': 1, 'main/06-bridged-chats.ts': 3, 'main/07-batches.ts': 3, 'main/16-forward.ts': 2, 'main/23-inbox-panels-shortcuts.ts': 1, 'main/30-gallery.ts': 13, 'main/61-labs.ts': 1 },
  "icon('alarm-clock'": { 'main/38-new-mail.ts': 1, 'main/60-new-drafts.ts': 1, 'main/22-view.ts': 1 },
  "icon('clock'": {},
  '✓': { 'main/55-connector-profile.ts': 1, 'main/30-gallery.ts': 1 },
  '✔': {},
  '⏳': {}, '⌛': {}, '⏱': {}, '⏲': {},
  'FROM_NETWORK': { 'main/00-head.ts': 1, 'main/30-gallery.ts': 2 },
  'STATUS_APPS': { 'main/00-head.ts': 1, 'main/30-gallery.ts': 3 },
  'TELLS_MORE': { 'main/00-head.ts': 1, 'main/30-gallery.ts': 2 },
  'delivered_to_users': { 'types.ts': 1, 'main/00-head.ts': 1, 'main/06-bridged-chats.ts': 2 },
  'SEND_STATUS_SINCE': { 'main/00-head.ts': 1, 'main/30-gallery.ts': 2, 'main/22-view.ts': 2 },
  'DISCORD_DM_SINCE': { 'main/00-head.ts': 1, 'main/30-gallery.ts': 2 },
  'r.sent': { 'main/03-offline.ts': 8, 'main/06-bridged-chats.ts': 2, 'main/07-batches.ts': 2, 'main/48-mail-senders.ts': 1, 'main/30-gallery.ts': 1 },
  // EduPage's own word that it took a reply (eduMark) and the bridges' status event itself.
  'eduSent': { 'types.ts': 1, 'main/00-head.ts': 1, 'main/03-offline.ts': 5, 'main/17-authenticated-media.ts': 2, 'main/22-view.ts': 1 },
  'SEND_STATUS': { 'main/00-head.ts': 3, 'main/06-bridged-chats.ts': 4, 'main/17-authenticated-media.ts': 2, 'main/22-view.ts': 1 },
  'message_send_status': { 'main/00-head.ts': 1 },
  // The read faces, and the plain plane and tick, which no view adds beside a message's mark.
  'reader-av': { 'main/30-gallery.ts': 3 },
  "icon('send'": {},
  "icon('check'": { 'board.ts': 1, 'main/14-rozoslat.ts': 1, 'main/34-new-edupage-message.ts': 2, 'main/37-new-whatsapp-group.ts': 1, 'main/48-mail-senders.ts': 2 },
  'mstate': { 'main/22-view.ts': 1, 'main/30-gallery.ts': 5, 'main/54-look-custom.ts': 2, 'main/44-people-map.ts': 2, 'main/32-blocks-the-rail-beside.ts': 1 },
  // Read receipts, which the faces are made of.
  // Who saw a message (the faces' words and list), drawn once beside its mark.
  'seenOf(': { 'main/30-gallery.ts': 2 },
  'seenView(': { 'main/30-gallery.ts': 2 },
  'seenText(': { 'mirror-text.ts': 1, 'main/30-gallery.ts': 4 },
  'receiptAt': { 'types.ts': 1, 'main/03-offline.ts': 8, 'main/06-bridged-chats.ts': 3, 'main/30-gallery.ts': 2, 'main/61-labs.ts': 1 },
  'receiptLog': { 'types.ts': 1, 'main/30-gallery.ts': 3 },
  'read?.at': { 'main/30-gallery.ts': 2 },
  'read?.pos': { 'main/30-gallery.ts': 1 },
  'read?.far': { 'main/30-gallery.ts': 1 },
  'aria-busy': {},
  'readMarks(': { 'main/30-gallery.ts': 1, 'main/32-blocks-the-rail-beside.ts': 1 },
  'receiptLogFor(': { 'main/30-gallery.ts': 1, 'main/32-blocks-the-rail-beside.ts': 1 },
  // The marks' own pictures, which only SEND_ICONS names.
  "'send-circle'": { 'icons.ts': 1, 'main/30-gallery.ts': 1 },
  "'check-question'": { 'icons.ts': 1, 'main/30-gallery.ts': 1 },
  "'check-circle'": { 'icons.ts': 1, 'main/30-gallery.ts': 1 },
};
// A message's own element, its bubble and what counts as refused are frozen as they are: one more class, a style or
// another condition there is a new look of a message, so it changes only with Karchi's yes (and here).
const FROZEN = [
  "    class: `msg${mine ? ' mine' : lookClass(r, ev.sender)}${mirrorMark(ev) ? ' mirrored' : ''}${grouped ? ' grouped' : ''}${ev.pending && !fail ? ' pending' : ''}${fail ? ' failed' : ''}${S.focusEvent === ev.event_id ? ' focus' : ''}${S.actsFor === ev.event_id ? ' acts' : ''}${S.pick?.event === ev.event_id ? ' picked' : ''}`,\n    'data-event': ev.event_id,\n",
  "    h('div', { class: `bubble${ev.type === 'm.sticker' && !gone ? ' sticker' : ''}` },\n",
  "  const fail = mine && !gone ? (ev.pending ? (ev.failed ? { reason: ev.failed as string, sure: true } : null) : m.failed?.get(ev.event_id)) : null;\n",
];
for (const f of FROZEN) if (gallery.split(f).length !== 2) bad.push(`src/main/30-gallery.ts: changed or gone: ${f.trim().split('\n')[0]!.slice(0, 60)}…; a message, its bubble and its refusal look as they do (ui-check's FROZEN)`);
if (gallery.split('class: `msg${').length !== 2 || gallery.split('class: `bubble${').length !== 2) bad.push('src/main/30-gallery.ts: a second message or bubble element; a message is drawn once (ui-check\'s FROZEN)');
// The code that makes the state and draws it (sendState … markSig, EduPage's eduMark, the one place a message draws
// sendMark) is frozen whole: a colour, a style or another use of it there changes its fingerprint. Change it only
// with Karchi's yes and then write the new fingerprint here (the message below prints it).
const view = readText(join(APP, 'src', 'main', '22-view.ts'));
const between = (text: string, from: string, to: string) => {
  const a = text.indexOf(from), b = a < 0 ? -1 : text.indexOf(to, a);
  return a < 0 || b < 0 ? '' : text.slice(a, b + to.length);
};
const SEND_CODE: string[] = [
  between(gallery, 'export function sendState(', 'export const markSig'),
  between(gallery, 'export const markSig', '\n'),
  between(gallery, "mine ? (fail ? h('span', { class: 'mstate' }) : sendMark(r, ev, read))", '\n'),
  between(view, 'export function eduMark(', '\n}\n'),
  between(view, "h('div', { class: 'rd' }, r.waiting", '\n'),
];
if (SEND_CODE.some((x) => !x)) bad.push('src/main/30-gallery.ts, 22-view.ts: ui-check cannot find the code of a sent message\'s marks (sendState … markSig, eduMark, its one use)');
// The five marks' pictures belong to that code too.
const iconsText = readText(join(APP, 'src', 'icons.ts'));
for (const name of ['send', 'send-circle', 'check', 'check-question', 'check-circle']) {
  const line = splitLines(iconsText).find((l) => l.trimStart().startsWith(`'${name}':`));
  SEND_CODE.push(line ?? '');
  if (!line) bad.push(`src/icons.ts: the mark's picture ${name} is gone`);
}
const SEND_PRINT = '88d74c75a6a39c47';
const print = new Bun.CryptoHasher('sha256').update(SEND_CODE.join('\u0000')).digest('hex').slice(0, 16);
if (print !== SEND_PRINT) bad.push(`src/main/30-gallery.ts, 22-view.ts: the code of a sent message's marks changed (sendState … markSig, eduMark, its one use; fingerprint ${print}, ui-check's SEND_PRINT); only with Karchi's yes`);
// Who may take the state, by any name (an import `as` another name too): what 30-gallery.ts exports and what it is made
// of, only where it is used today. All of it comes through main/all.ts, so a namespace import of that is refused.
const STATE_NAMES = ['readMarks', 'Reads', 'receiptLogFor', 'readsOf', 'Receipt', 'seenOf', 'sendState', 'sendMark', 'markSig', 'sendWords', 'SEND_ICONS', 'eduMark', 'readFurther', 'SendState', 'FROM_NETWORK', 'STATUS_APPS', 'TELLS_MORE', 'SEND_STATUS', 'SEND_STATUS_SINCE', 'DISCORD_DM_SINCE'];
// Where code sets an element's style today (a message's own state never among them).
const STYLE_SETS: Record<string, number> = { 'automatizacie.ts': 1, 'main/27-voice-messages.ts': 2, 'main/28-recording-voice-messages.ts': 1, 'main/30-gallery.ts': 8, 'main/32-blocks-the-rail-beside.ts': 5, 'main/34-new-edupage-message.ts': 3, 'main/42-calendar.ts': 1, 'main/44-people-map.ts': 2, 'main/54-look-custom.ts': 6 };
// Icons chosen by a condition among the marks' kind of pictures, where that is done today (none for a message).
const ICON_PICK = /icon\([^()]*\?[^()]*'(send|check|send-circle|check-circle|check-question|alarm-clock|clock)'/gu;
const ICON_PICKS: Record<string, number> = { 'board.ts': 1, 'main/48-mail-senders.ts': 1 };
// Where the bridges' word about a message (Room.sent) is read today.
const SENT_READS: Record<string, number> = { 'main/03-offline.ts': 4, 'main/06-bridged-chats.ts': 1, 'main/07-batches.ts': 2, 'main/30-gallery.ts': 1 };
// Where code reads whether a message is still on its way (`.pending`, `.waiting`), as today: a new read is likely a
// new look of a sending message, so it comes with Karchi's yes (and a count here).
const PENDING_IF = /\.(pending|waiting)\b/gu;
const PENDING_IFS: Record<string, number> = { 'feed.ts': 4, 'main/02-boot.ts': 2, 'main/03-offline.ts': 14, 'main/06-bridged-chats.ts': 1, 'main/07-batches.ts': 13, 'main/09-ringing.ts': 17, 'main/10-gifs.ts': 1, 'main/16-forward.ts': 5, 'main/17-authenticated-media.ts': 1, 'main/18-model.ts': 2, 'main/20-merged-chats.ts': 2, 'main/21-actions.ts': 9, 'main/22-view.ts': 8, 'main/23-inbox-panels-shortcuts.ts': 2, 'main/24-open-chat.ts': 4, 'main/25-shared-links.ts': 1, 'main/26-shared-reels-and-stories.ts': 1, 'main/27-voice-messages.ts': 1, 'main/28-recording-voice-messages.ts': 1, 'main/29-photo-viewer.ts': 2, 'main/30-gallery.ts': 15, 'main/31-editing-and-deleting-own.ts': 3, 'main/32-blocks-the-rail-beside.ts': 1, 'main/35-search-new-chat-menus.ts': 2, 'main/42-calendar.ts': 1, 'main/46-moving-over-from-beeper.ts': 9, 'main/47-one-time-codes.ts': 3, 'main/49-chat-find.ts': 1, 'main/51-files-in-the-device.ts': 1, 'main/56-location.ts': 1, 'main/58-mirror.ts': 3, 'main/59-update-keeps.ts': 1, 'main/61-labs.ts': 4 };
const IMPORTS_OK: Record<string, string[]> = {
  'main/06-bridged-chats.ts': ['SEND_STATUS'],
  'main/32-blocks-the-rail-beside.ts': ['readMarks', 'receiptLogFor'],
  'main/17-authenticated-media.ts': ['SEND_STATUS'],
  'main/22-view.ts': ['SEND_ICONS', 'SEND_STATUS_SINCE'],
  'main/30-gallery.ts': ['FROM_NETWORK', 'SEND_STATUS_SINCE', 'DISCORD_DM_SINCE', 'TELLS_MORE', 'STATUS_APPS'],
};
for (const rel of files) {
  const text = readText(join(APP, 'src', rel));
  for (const m of text.matchAll(/import\s+(?:type\s+)?\{([^}]*)\}\s*from/gu))
    for (const one of m[1]!.split(',').map((x) => x.trim().replace(/^type\s+/u, '').split(/\s+as\s+/u)[0]!))
      if (STATE_NAMES.includes(one) && !IMPORTS_OK[rel]?.includes(one)) bad.push(`src/${rel}: imports ${one}; a sent message's state is shown only by sendMark`);
  if (/import\s*\*\s*as\s+\w+\s+from\s+['"][^'"]*(all|30-gallery|00-head|22-view)\.ts['"]/u.test(text)) bad.push(`src/${rel}: imports the whole of Weft's main; name what it takes`);
  const sentReads = text.match(/\.sent\??\.(get|has|entries|values|keys|forEach)\(|\.sent\??\.size\b|\bof\s+[\w.?]+\.sent\b/gu)?.length ?? 0;
  if (sentReads > (SENT_READS[rel] ?? 0)) bad.push(`src/${rel}: reads Room.sent ${sentReads}× (ui-check's SENT_READS); a sent message's state is shown only by sendMark`);
  const ifs = text.match(PENDING_IF)?.length ?? 0;
  if (ifs > (PENDING_IFS[rel] ?? 0)) bad.push(`src/${rel}: reads whether a message is on its way ${ifs}× (ui-check's PENDING_IFS); that shows only in its mark`);
  const sets = text.match(/\.style\.(\w+\s*=(?!=)|setProperty\()/gu)?.length ?? 0;
  const picks = text.match(ICON_PICK)?.length ?? 0;
  if (picks > (ICON_PICKS[rel] ?? 0)) bad.push(`src/${rel}: an icon picked between a plane, a tick or a clock ${picks}× (ui-check's ICON_PICKS); a sent message's state is shown only by sendMark`);
  if (sets > (STYLE_SETS[rel] ?? 0)) bad.push(`src/${rel}: an element styled from code ${sets}× (ui-check's STYLE_SETS); a message's looks belong in app.css`);
  if (/=\s*[\w.?!]+\.sent\s*[;,)]/u.test(text)) bad.push(`src/${rel}: takes Room.sent by another name; a sent message's state is shown only by sendMark`);
  if (/\{[^{}]*\bsent\s*(:|,|\})[^{}]*\}\s*=\s*[\w.]+/u.test(text)) bad.push(`src/${rel}: takes Room.sent by another name; a sent message's state is shown only by sendMark`);
}
// No element's class (a message's, its bubble's, any other) reads how far a message got on its network; Weft's own
// states (`pending`: still in Weft, `failed`: refused) stay as they are (OWN_STATES).
const CLASS_VALUE = /'aria-[\w-]+':\s*([^,}]+)|\bstyle:\s*(\{[^}]*\})|'data-[\w-]+':\s*([^,}]+)|style\.setProperty\(([^)]*)\)|\b(?:class|style):\s*(`[^`]*`|'[^']*'|"[^"]*"|[^,}]+)|\bclassName\s*[+]?=\s*([^;]+)|classList\.(?:add|toggle|replace)\(([^)]*)\)|setAttribute\(\s*['"](?:class|style|data-[\w-]+)['"]\s*,([^)]*)\)|\.style\.\w+\s*=\s*([^;]+)|\.className\s*=\s*([^;]+)/gu;
// Weft's own states of a message (still in Weft, refused) in a class only where they are today.
const OWN_CLASSES = new Set([
  "`reply${bot ? ' bot' : ''}${r.pending ? ' pending' : ''}`",
  "`reply pending later${it.failed ? ' failed' : ''}`",
  "`msg mine later${it.failed ? ' failed' : ''}`",
  "`msg${mine ? ' mine' : lookClass(r, ev.sender)}${mirrorMark(ev) ? ' mirrored' : ''}${grouped ? ' grouped' : ''}${ev.pending && !fail ? ' pending' : ''}${fail ? ' failed' : ''}${S.focusEvent === ev.event_id ? ' focus' : ''}${S.actsFor === ev.event_id ? ' acts' : ''}${S.pick?.event === ev.event_id ? ' picked' : ''}`",
]);
const READS_STATE = /sendState|markSig|sendMark|sendWords|readFurther|SEND_ICONS|\.waiting\b|\bsent\??\.(get|has|entries|values|keys|forEach)\(|\breceipts\b|FROM_NETWORK|STATUS_APPS|TELLS_MORE|delivered_to_users|SEND_STATUS_SINCE|DISCORD_DM_SINCE|send-circle|check-question|check-circle|eduSent|\bSEND_STATUS\b|message_send_status|eduMark|receiptLog|receiptAt|readMarks|\bread\??\.(at|pos|far)\b/u;
const MSTATE = /class: [^,}]*\bmstate\b/u;
const FADE = /(?<![\w-])opacity\s*[:=]|style\.(opacity|filter)\b|\bfilter\s*:\s*['"`]?\s*(grayscale|blur|brightness|saturate|opacity|contrast)\(/u;
for (const rel of files) {
  const text = readText(join(APP, 'src', rel));
  const quoted = text.replace(/"/gu, "'"); // icon("check") counts as icon('check')
  for (const [name, allowed] of Object.entries(USES)) {
    const n = quoted.match(new RegExp(`${/^\w/u.test(name) ? '(?<![\\w$])' : ''}${name.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')}${/\w$/u.test(name) ? '(?![\\w$])' : ''}`, 'gu'))?.length ?? 0;
    if (n > (allowed[rel] ?? 0)) bad.push(`src/${rel}: ${name.replace(/\($/u, '')} used ${n}×; a sent message's state is shown only by sendMark`);
  }
  const lines = splitLines(text);
  for (const m of text.matchAll(CLASS_VALUE)) {
    const value = m.slice(1).find((x) => x !== undefined) ?? '', at = text.slice(0, m.index).split('\n').length;
    if (lines[at - 1]?.includes('ui-ignore')) continue;
    if (READS_STATE.test(value) || (/\.(pending|waiting|failed)\b/u.test(value) && !OWN_CLASSES.has(value.trim())))
      bad.push(`src/${rel}:${at}: a class or style that reads how far a message got; that shows only in its mark`);
  }
  lines.forEach((line, i) => {
    if (line.includes('ui-ignore')) return;
    if (MSTATE.test(line) && rel !== 'main/30-gallery.ts' && rel !== 'main/22-view.ts') bad.push(`src/${rel}:${i + 1}: a sent message's mark of its own; it comes from sendMark (SEND_ICONS)`);
    if (!COMMENT.test(line) && FADE.test(line)) bad.push(`src/${rel}:${i + 1}: an element faded from code; looks belong in app.css`);
  });
}
// In app.css (whole rules, also over several lines): no rule by a state's name in any form (the marks differ only in
// their icon), the mark never styles the bubble or a neighbour by `:has()` or `+`/`~`, Weft's own states look as
// today, and nothing new fades a message (the faded ones today: a message
// still in Weft, the time line and a file being broadcast).
// The rules that style a message by what it holds, as they are today (none by its mark).
const HAS_OK = new Set(['.bubble:has(> .quote)', 'html:not([data-msgkeys]) .msgs:has(.mrow:hover) .msg.picked:not(:has(> .mrow:hover)) .macts', 'html[data-msgkeys] .msgs:has(.msg.picked) .msg:not(.picked) > .mrow:hover > .macts']);
const STATE_WORD = /\b(sending|server|sent|untold|delivered|waits|waiting|queued|netwait)\b/u;
const FADED = new Set(['.msg.mine .mtime', '.msg.mine .mwhen', '.msg.later .mtime', '.msg.mine.failed:not(.later) .mtime', '.cmd.broadcast .bubble.file']);
// Weft's own state of a message that shows in its look, exactly as it is: refused (red, „neodoslané“). One still in
// Weft only says so by its mark (Karchi, 2026-12-18: „šedé je blbosť“).
const OWN_STATES: Record<string, string> = {
  '.msg.later.failed .bubble': 'border-color: var(--error);',
  '.msg.later.failed .mtime': 'color: var(--error);',
  '.msg.mine.failed:not(.later) .bubble': 'background: var(--card); color: var(--text); border: 1.5px solid var(--error);',
  '.msg.mine.failed:not(.later) .mtime': 'color: var(--error); opacity: 1;',
  // Not messages: a forward's note and the relay's that did not go.
  '.replybar.fwdnote.failed': 'border-left-color: var(--error); color: var(--error);',
  '.cnote.relay.failed': 'color: var(--error);',
};
const css = readText(join(APP, 'app.css')).replace(/\/\*[\s\S]*?\*\//gu, (c) => (c.includes('ui-ignore') ? c : c.replace(/[^\n]/gu, ' ')));
const markRules: string[] = [];
for (const m of css.matchAll(/([^{}]+)\{([^{}]*)\}/gu)) {
  const at = `app.css:${css.slice(0, m.index! + m[0].search(/\S/u)).split('\n').length}`;
  const sel = m[1]!.trim().replace(/\s+/gu, ' '), body = m[2]!;
  if (body.includes('ui-ignore') || sel.startsWith('@')) continue;
  if (/mstate|reader-av|reader-more/u.test(sel)) markRules.push(`${sel} { ${body.trim().replace(/\s+/gu, ' ')} }`);
  // Split at the selector list's own commas, never those inside :has(), :is(), :not().
  const parts: string[] = [];
  let depth = 0, cur = '';
  for (const ch of sel) {
    if (ch === ',' && !depth) { parts.push(cur.trim()); cur = ''; continue; }
    depth += ch === '(' ? 1 : ch === ')' ? -1 : 0;
    cur += ch;
  }
  parts.push(cur.trim());
  for (const one of parts) {
    const msgish = /\.(msg|mine|bubble|mtime|mstate|reader-av|readers)\b/u.test(one);
    if (msgish && /\[class/u.test(one) && one !== ".msg[class*='look-s'] .bubble:not(.sticker)") bad.push(`${at}: ${one}: a message picked by part of a class name; name the class`);
    if (msgish && one.includes(':has(') && !HAS_OK.has(one)) bad.push(`${at}: ${one}: a message styled by what it holds; its state shows only in its mark (ui-check's HAS_OK)`);
    const state = STATE_WORD.exec(one);
    if (state) bad.push(`${at}: ${one}: styled by a message's state (${state[0]}); the states differ only in their icon`);
    if (/:has\([^)]*(mstate|reader|\.seen\b)/u.test(one) || /mstate[^\s,]*\s*[+~]/u.test(one)) bad.push(`${at}: ${one}: the mark styles something besides itself`);
    if (/\.(pending|failed|waiting)\b|\[data-([\w-]*-)?(pending|failed|waiting|sent|seen|read|state)\b/u.test(one) && OWN_STATES[one] !== body.trim().replace(/\s+/gu, ' '))
      bad.push(`${at}: ${one}: a message's own state looks only as it does today (ui-check's OWN_STATES)`);
    if (/\.(msg|mine|bubble|mrow|reply|rt)\b/u.test(one) && /(^|;)\s*(opacity|filter)\s*:/u.test(body) && !FADED.has(one)) bad.push(`${at}: ${one} fades a message; its state shows only in its mark`);
  }
}

// The marks' own CSS is fingerprinted like their code: a glyph, a colour or a size by state there changes it.
const MARK_CSS = '11f2d1f2c7211453';
const markPrint = new Bun.CryptoHasher('sha256').update(markRules.join('\n')).digest('hex').slice(0, 16);
if (markPrint !== MARK_CSS) bad.push(`app.css: the rules of a sent message's marks changed (.mstate, .reader-av; fingerprint ${markPrint}, ui-check's MARK_CSS); only with Karchi's yes`);

console.log(bad.join('\n'));
const i18n = Bun.spawnSync(['bun', join(ROOT, 'tools', 'i18n-check.ts')], { stdout: 'inherit', stderr: 'inherit' }).exitCode;
console.error(`${bad.length} look problems`);
process.exit(bad.length || i18n ? 1 : 0);
