import { LINK_RE, trimLink } from '../links.ts';
import { T } from '../i18n.ts';
import * as Cal from '../calendar.ts';
import { icon } from '../icons.ts';
import type { IconName } from '../icons.ts';
import type { CallError, Child, Entry, Ev, RoomModel, Thread, ViewNode, Room } from '../types.ts';
import { roomTitle, workspaceUrl, dropLost, filesComing, mirrorMark, snoozeWhen, snoozeNow, APPS, eduLaterRows, norm, openEduLater, EDU_FILES, EDU_REPLIES, EDU_SIGNIN, FACTS, GRADES, MARK, RULES, S, SEND_ICONS, SEND_STATUS_SINCE, TIMETABLE_CAL, TO_KEY, appOf, bodyOf, cal, closeThread, colorOf, copyNote, dayLabel, dmPartner, download, draftOf, dropAttachment, eduBridge, eduNote, eduPictures, fileContent, fileSize, highlighted, initials, isAnnouncements, keepEduTo, listDate, localUrl, mediaInPlace, mediaReady, memberName, messageSummary, mix, nameOf, openMenu, openOverlay, openProfile, personChat, prefs, render, renderSoon, isNetGroup, joinedPeople, roomAvatar, roomCut, roomModel, selKey, select, sendReply, setDraft, shipmentLine, shipmentOf, shortDate, sizeNote, stashFor, takeFiles, textOn, timeLabel, typingIn, workVer, newAvatar, newText, newPreview, newMark } from './all.ts';
// ------------------------------------------------------------------ view

// Every view function builds a fresh tree with h(); render() then patches the live DOM to match it, so only what
// changed is touched and scroll, focus, caret, playing videos and hovered elements stay. Handlers go through one
// listener per type that calls the newest handler (`_on`), so a kept element runs the closures of the latest render.
// A captured element inside a handler is therefore the newly built one, which may be thrown away: look elements up
// from the event (e.currentTarget, closest) instead. `data-key` (or `data-event`) pairs children across renders.
export const dispatch = function (this: HTMLElement, e: Event) { const f = (this as HTMLElement & ViewNode)._on?.[e.type]; return f ? f.call(this, e) : undefined; };
export function h(tag: string, props: Record<string, unknown> = {}, ...children: Child[]): HTMLElement & ViewNode {
  const el = document.createElement(tag) as HTMLElement & ViewNode;
  el._h = true;
  for (const [k, v] of Object.entries(props)) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) { ((el as HTMLElement & ViewNode)._on ||= {})[k.slice(2)] = v as (this: Node, e: Event) => unknown; el.addEventListener(k.slice(2), dispatch); }
    else if (k === 'style') Object.assign(el.style, v);
    else if (k === 'class') el.className = v as string;
    else if (k in el && k !== 'list') { (el as unknown as Record<string, unknown>)[k] = v; ((el as HTMLElement & ViewNode)._props ||= {})[k] = v; }
    else el.setAttribute(k, v as string);
  }
  for (const c of (children as unknown[]).flat(Infinity)) if (c != null && c !== false) el.append(c as Node | string);
  return el;
}

/** Marks a tree render() replaces whole instead of patching: views that keep elements in variables or wire them
 *  by hand (panels, overlays, connection forms). */
export const opaque = <T extends Node | null | undefined>(el: T): T => { if (el && typeof el === 'object') (el as unknown as ViewNode)._opaque = true; return el; };
export const keyOf = (n: Node) => (n as Node & ViewNode)._key ?? (n.nodeType === 1 ? (n as Element).getAttribute('data-key') ?? (n as Element).getAttribute('data-event') : null);
export const sameKeys = (a: Record<string, unknown> | null | undefined, b: Record<string, unknown> | null | undefined) => {
  if (!a || !b) return !a === !b;
  const ka = Object.keys(a);
  return ka.length === Object.keys(b).length && ka.every((k) => k in b!);
};
export const morphable = (a: Node, b: Node) => a.nodeType === b.nodeType && a.nodeName === b.nodeName && !(a as Node & ViewNode)._opaque && !(b as Node & ViewNode)._opaque && (a as Node & ViewNode)._id === (b as Node & ViewNode)._id
  && keyOf(a) === keyOf(b) && (a.nodeType !== 1 || ((a as Element).namespaceURI === (b as Element).namespaceURI && !(a as Node & ViewNode)._h === !(b as Node & ViewNode)._h && sameKeys((a as Node & ViewNode)._props, (b as Node & ViewNode)._props)));
/** Makes the live element `a` look and act like the newly built `b`. */
export function morphInto(a: Node, b: Node) {
  if (a.nodeType !== 1) { if (a.nodeValue !== b.nodeValue) a.nodeValue = b.nodeValue; return; }
  const aa = (a as Element).attributes;
  // A message box keeps the height autosize() gave it, a message its real one (laidOut: data-near).
  for (let i = aa.length - 1; i >= 0; i--) if (!(b as Element).hasAttribute(aa[i]!.name) && !(aa[i]!.name === 'data-near' && (a as Element).classList.contains('msg')) && !((a as Node & ViewNode)._sized != null && aa[i]!.name === 'style')) (a as Element).removeAttribute(aa[i]!.name);
  for (const { name, value } of (b as Element).attributes) if ((a as Element).getAttribute(name) !== value) (a as Element).setAttribute(name, value);
  if ((b as Node & ViewNode)._on) for (const t in (b as Node & ViewNode)._on) a.addEventListener(t, dispatch);
  (a as Node & ViewNode)._on = (b as Node & ViewNode)._on;
  patchChildren(a, [...b.childNodes]);
  // Properties without an attribute (a field's value, checked) after the children: a <select> needs its options.
  if ((b as Node & ViewNode)._props) for (const k in (b as Node & ViewNode)._props) if (!(b as Element).hasAttribute(k) && (a as unknown as Record<string, unknown>)[k] !== (b as Node & ViewNode)._props![k]) (a as unknown as Record<string, unknown>)[k] = (b as Node & ViewNode)._props![k];
  (a as Node & ViewNode)._props = (b as Node & ViewNode)._props;
  (b as Node & ViewNode)._live?.(a as HTMLElement);
}
/** Stands for a kept element that is on screen: building the new tree must not take it out of the live one. */
export let refsOut = 0;
export const ref = (el: Node) => { const m = document.createComment(''); (m as Comment & ViewNode)._ref = el; refsOut++; return m; };
/** A new subtree going in whole: its stand-ins become the kept elements. */
export function resolveRefs(root: Node) {
  if (!refsOut || root.nodeType !== 1) return;
  const found: Comment[] = [];
  const walk = document.createTreeWalker(root, NodeFilter.SHOW_COMMENT);
  while (walk.nextNode()) if ((walk.currentNode as Comment & ViewNode)._ref) found.push(walk.currentNode as Comment);
  for (const m of found) { m.replaceWith((m as Comment & ViewNode)._ref!); refsOut--; }
}
/** Gives `parent` exactly the children `kids`, keeping every live child that can become its new counterpart. */
export function patchChildren(parent: Node, kids: Node[]) {
  kids = kids.map((n) => { if ((n as Node & ViewNode)._ref) { refsOut--; return (n as Node & ViewNode)._ref!; } return n; });
  const old = [...parent.childNodes];
  if (!kids.length) { if (old.length) parent.textContent = ''; return; }
  const keyed = new Map<string, ChildNode>();
  const unkeyed: ChildNode[] = [];
  for (const c of old) { const k = keyOf(c); if (k == null) unkeyed.push(c); else if (!keyed.has(k)) keyed.set(k, c); }
  const used = new Set<Node>();
  const final: Node[] = [];
  let u = 0;
  for (const n of kids) {
    if (n.parentNode === parent && !used.has(n)) { used.add(n); final.push(n); continue; } // the same live node again
    const k = keyOf(n);
    let c: ChildNode | undefined;
    if (k != null) c = keyed.get(k);
    else { while (u < unkeyed.length && used.has(unkeyed[u]!)) u++; c = unkeyed[u]; }
    if (c && !used.has(c) && morphable(c, n)) { used.add(c); if (k == null) u++; morphInto(c, n); final.push(c); } else { resolveRefs(n); final.push(n); }
  }
  for (const c of old) if (!used.has(c)) c.remove();
  let cur = parent.firstChild;
  for (const n of final) { if (n === cur) cur = cur!.nextSibling; else parent.insertBefore(n, cur); }
}

/** The room a matrix.to link names (`!id:server`), or null for any other link. */
export const roomOfLink = (url: string) => {
  const id = /^https:\/\/matrix\.to\/#\/((?:!|%21)[^/?#\s]+)/.exec(url)?.[1];
  try { return id ? decodeURIComponent(id) : null; } catch { return null; }
};
/** A chat another message names (a Discord channel the bridge wrote as „#name (matrix.to link)“): its name opens it
 *  here; one Weft does not have is only its name. */
export function roomLink(id: string, label: string, find = ''): Child {
  const r = S.rooms.get(id);
  const name = label || (r ? roomTitle(r) : '');
  const shown = find ? highlighted(name || id, find, 'found') : name || id;
  if (!r) return shown;
  return h('a', { class: 'roomlink', href: workspaceUrl(id, false), title: T`Otvoriť ${roomTitle(r)}`,
    onclick: (e: Event) => { e.preventDefault(); e.stopPropagation(); select(id); } }, shown);
}

/** Links made clickable; `find` lights up its words, for the message a search result opened. A link to a chat on
 *  Weft's server (mautrix-discord's „#name (https://matrix.to/#/!room)“) becomes that chat's name (roomLink). */
export function linkified(text: string, find: string = ''): Child[] {
  const plain = (part: string): Child => (find ? highlighted(part, find, 'found') : part);
  const out: Child[] = [];
  let at = 0;
  // The sentence's closing punctuation after a link stays text (links.js: trimLink).
  for (const m of String(text).matchAll(LINK_RE)) {
    const url = trimLink(m[0]);
    const room = roomOfLink(url);
    const before = text.slice(at, m.index);
    const named = room && text[m.index! + url.length] === ')' ? /(#[^\s()]+) \($/.exec(before) : null;
    if (named) {
      if (named.index) out.push(plain(before.slice(0, named.index)));
      out.push(roomLink(room!, named[1]!, find));
      at = m.index! + url.length + 1;
      continue;
    }
    if (before) out.push(plain(before));
    out.push(room && S.rooms.has(room) ? roomLink(room, '', find)
      : h('a', { href: url, target: '_blank', rel: 'noreferrer', onclick: (e: Event) => e.stopPropagation() }, url));
    at = m.index! + url.length;
  }
  if (at < text.length) out.push(plain(text.slice(at)));
  return out;
}
/** The search words to underline in a message: only in the one a search result opened. */
export const findIn = (ev: Ev | null | undefined) => (S.findQuery && ev?.event_id === S.focusEvent ? S.findQuery : '');

/** EduPage's announcement types, each with its own name and mark, as edupage.org tells them apart. */
export const EDU_KINDS: Record<string, [string, string?]> = {
  signin: [T('Prihlasovanie'), 'clipboard-note'], znamka: [T('Známka'), 'star'], event: [T('Udalosť'), 'calendar'], homework: [T('Domáca úloha'), 'book-open'],
  student_absent: [T('Chýbanie'), 'square-alert'], ospravedlnenka: [T('Ospravedlnenka')], testpridelenie: ['Test', 'pencil'],
  testvysledok: [T('Výsledok testu'), 'pencil'], contest: [T('Súťaž')], payments: [T('Platby')], strava_kredit: [T('Kredit v jedálni')],
  strava_vydaj: [T('Výdaj obeda')], stravamenu: [T('Jedálny lístok')], pipnutie: [T('Príchod a odchod')], lost: [T('Stratené veci')], genotif: [T('Oznam školy')],
  substitution: [T('Suplovanie'), 'arrows-horizontal'], confirmation: [T('Potvrdenie prečítania'), 'check'],
};
/** Marks Karchi can give a type of notice in Settings → EduPage. */
export const EDU_ICONS: Record<string, string> = { star: 'star', calendar: 'calendar', book: 'book-open', pencil: 'pencil', signin: 'clipboard-note', absence: 'square-alert', bell: 'bell', envelope: 'mail', swap: 'arrows-horizontal', check: 'check', flag: 'flag', coin: 'coins' };
/** How Karchi shows one type of notice (Settings → EduPage): where it goes, its colour (a hex, 'subject' or '') and its mark. */
type KindRule = { show: string; color: string; icon: string };
/** The EduPage rules Karchi set (`sk.karchi.edupage.rules`): per notice type, per subject, and whether the others show. */
type EduRules = { kinds?: Record<string, Partial<KindRule>>; subjects?: Record<string, boolean>; others?: boolean };
/** A subject as EduPage's facts and the grade book name it (`mine`: Karchi's own). */
type Subject = { id: string; name?: string; mine?: boolean };
type SubjectList = { subjects?: Subject[] };
/** The facts EduPage's data gives the bridge (`sk.karchi.edupage.facts`): its subjects, and per notice what it is about. */
type Facts = SubjectList & { items?: Record<string, { subject?: string; others?: boolean; [k: string]: unknown }> };
// What a type does before Karchi says otherwise: substitution notices only say "a new one is up" for the whole school,
// and the things he is graded or tested on wear their subject's colour, as their lessons do in the calendar.
export const KIND_DEFAULTS: Record<string, Partial<KindRule>> = { substitution: { show: 'hidden' }, znamka: { color: 'subject' }, homework: { color: 'subject' }, testvysledok: { color: 'subject' } };
// Types the bridge posts only when Karchi wants them (account data sk.karchi.edupage.prefs): hiding one stops it there.
export const MADE_BY_PREF: Record<string, string> = { pipnutie: 'arrivals', strava_vydaj: 'meals' };
export const eduRules = () => (S.account[RULES] || {}) as EduRules;
export const eduFacts = () => (S.account[FACTS] || null) as Facts | null;
export function kindRule(kind: string) {
  const rule = { show: 'inbox', color: '', icon: '', ...KIND_DEFAULTS[kind], ...eduRules().kinds?.[kind] };
  if (MADE_BY_PREF[kind] && !(prefs() as Record<string, unknown>)[MADE_BY_PREF[kind]!]) rule.show = 'hidden';
  return rule;
}
export const subjectInfo = (id: string) => eduFacts()?.subjects?.find((s) => s.id === id) || (S.account[GRADES] as SubjectList | undefined)?.subjects?.find((s) => s.id === id) || null;
/** Whether a subject is Karchi's: his own word, else what EduPage's data says (the bridge's facts); unknown shows. */
export function subjectMine(id: string) {
  const said = eduRules().subjects?.[id];
  if (typeof said === 'boolean') return said;
  return subjectInfo(id)?.mine !== false;
}
export const noticeFact = (ev: Ev) => (ev.content[MARK] ? eduFacts()?.items?.[String(ev.content[MARK])] : null);
/** How a school notice shows: 'inbox', 'quiet' (there, never unread) or 'hidden'; messages always show. */
export function noticeShow(ev: Ev) {
  const c = ev.content;
  if (c.msgtype !== 'm.notice' || !c[MARK]) return 'inbox';
  const show = kindRule(((c['sk.karchi.edupage.kind'] || '') as string)).show;
  if (show === 'hidden') return show;
  const fact = noticeFact(ev);
  if (fact?.others && !eduRules().others) return 'hidden';
  if (fact?.subject && !subjectMine(fact.subject)) return 'hidden';
  return show;
}
export let subjectPaint: { sig: string; map: Map<string, string> } = { sig: '', map: new Map() };
/** A subject's colour as its lessons wear it in the calendar's EduPage timetable; one of Kalendarix's second colours
 *  by its name when it has no lesson there. */
export function subjectColor(id: string) {
  const name = subjectInfo(id)?.name;
  if (!name) return '';
  type CalendarDoc = { id?: string; events?: unknown[]; customColor?: unknown; color?: unknown; category?: unknown; accents?: unknown };
  const tt = (cal.doc as { calendars?: CalendarDoc[] } | null)?.calendars?.find((c) => c.id === TIMETABLE_CAL);
  const sig = tt ? `${tt.events?.length}|${tt.customColor}|${tt.color}|${tt.category}|${JSON.stringify(tt.accents || {})}` : '';
  if (sig !== subjectPaint.sig) subjectPaint = { sig, map: Cal.subjectColors(cal.doc as never, TIMETABLE_CAL) };
  const key = Cal.titleKey(name);
  return subjectPaint.map.get(key) || Cal.ACCENT_PALETTE[hue(key) % Cal.ACCENT_PALETTE.length];
}
/** A notice's colour and mark by its type's rule; '' colour keeps the type's own from app.css. */
export function noticeLook(ev: Ev) {
  const kind = ((ev.content['sk.karchi.edupage.kind'] || '') as string);
  const rule = kindRule(kind);
  const subject = noticeFact(ev)?.subject;
  const color = rule.color === 'subject' ? (subject ? subjectColor(subject) : '') : Cal.isHexColor(rule.color) ? rule.color : '';
  return { color, mark: EDU_ICONS[rule.icon] || EDU_KINDS[kind]?.[1] };
}
export const kindOf = (t: Thread) => (t.root.content.msgtype === 'm.notice' ? ((t.root.content['sk.karchi.edupage.kind'] || '') as string) : '');
/** A notice's own name and the rest of its text: „Udalosť: Mikuláš v DSS…“ is named „Mikuláš v DSS…“ (its type is
 *  its mark), and a line that is only an address to EduPage is left out (Karchi, 2026-12-07). A notice whose text does
 *  not start with its type keeps the type as its name. */
export function noticeParts(t: Thread) {
  const label = EDU_KINDS[kindOf(t)]?.[0] || '';
  const lines = bodyOf(t.root).split('\n').map((l) => l.trim()).filter((l) => l && !/^https?:\/\/\S+$/.test(l));
  const first = lines[0] || '';
  const named = !!label && first.toLowerCase().startsWith(`${label.toLowerCase()}: `) && first.length > label.length + 2;
  return { label, name: named ? first.slice(label.length + 2) : label, rest: (named ? lines.slice(1) : lines).join(' ') };
}
const titles = new WeakMap<Thread, { names: number; logins: unknown; title: string }>();
/** A thread's name in the inbox; every redraw asks for all of them, so each is kept until a name changes. */
export const titleOf = (t: Thread) => {
  const kept = titles.get(t);
  if (kept?.names === S.names.ver && kept.logins === S.logins) return kept.title;
  const title = titleNow(t);
  titles.set(t, { names: S.names.ver, logins: S.logins, title });
  return title;
};
const titleNow = (t: Thread) => {
  const { root } = t;
  const to = root.content[TO_KEY] as string | undefined;
  const { label, name } = noticeParts(t);
  if (label) return nameOf(root.sender) === 'EduPage' ? name : `${name} · ${nameOf(root.sender)}`;
  return root.content.msgtype === 'm.notice' || !to || eduToMe(to) ? nameOf(root.sender) : `${nameOf(root.sender)} → ${to}`;
};
/** Whether EduPage's „to“ is Karchi himself (his EduPage name, as the bridge's login has it): a message that came to
 *  him needs no „→ <his name>“, one to a class or another person keeps it. */
export const eduToMe = (to: string) => S.logins.some((l) => !!l.name && norm(l.name) === norm(to));
export const iconOf = (t: Thread) => {
  const notice = t.root.content.msgtype === 'm.notice';
  const kind = kindOf(t);
  const look = notice ? noticeLook(t.root) : {};
  return kindIcon(kind, look, notice);
};
/** The round mark of a notice type, in its colour (`look` from noticeLook, or a rule being set). */
export function kindIcon(kind: string, look: { color?: string; mark?: string }, notice: boolean = true) {
  return h('div', {
    class: `icon${notice ? ' notice' : ''}${kind ? ` k-${kind}` : ''}${look.color ? ' custom' : ''}`, title: EDU_KINDS[kind]?.[0] || null,
    style: look.color ? { background: look.color, color: Cal.textOn(look.color) } : null,
  }, icon((look.mark || (notice ? 'bell' : 'mail')) as IconName));
}

export const firstName = (name: string) => String(name).split(/\s+/)[0];
export const hue = (text: string) => [...String(text)].reduce((a, ch) => (a * 31 + ch.charCodeAt(0)) % 360, 7);
/** Two letters for a picture-less chat; a Discord channel („#general · Server“) takes its server's, as Discord does. */
export const initialsOf = (title: string) => {
  const name = String(title).replace(/^#.*? · (?=.)/, ''); // up to the first " · ": a server's name may have one too
  return name.split(/\s+/).map((w) => w.match(/[\p{L}\p{N}]/u)?.[0]).filter(Boolean).slice(0, 2).map((ch) => ch!.toUpperCase()).join('')
    || graphemes.segment(name.trim())[Symbol.iterator]().next().value?.segment || '?'; // a whole emoji, flags too
};
export const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' });
/** Round picture of a chat or person: their avatar, or initials on a color of their own. */
export function avatar(mxc: string | null | undefined, name: string, size: number, cls: string = 'av') {
  return mediaInPlace(mxc, size > 48 ? 96 : 64, (url: string) => h('img', { class: cls, src: url, alt: '' }),
    () => h('div', { class: `${cls} initials`, style: { background: `hsl(${hue(name)} 45% 64%)` } }, initialsOf(name)), true);
}
const facesMemo = new WeakMap<Room, { version: number; faces: [string, string][] }>();
/** The two people whose pictures stand for a group that has none of its own, as Instagram and Messenger draw it there
 *  (their bridges bring no picture then): [picture, name]. The networks do not say which two they show, so Weft takes
 *  the first two by id, the same on every device. Empty for every other chat. */
export function groupFaces(r: Room | null | undefined) {
  if (!r || !['instagram', 'messenger'].includes(r.app!) || roomAvatar(r)) return [];
  const had = facesMemo.get(r);
  if (had?.version === r.version) return had.faces;
  const two = isNetGroup(r) ? joinedPeople(r).filter(([, m]) => m.avatar).sort(([a], [b]) => (a < b ? -1 : 1)).slice(0, 2) : [];
  const faces = two.length < 2 ? [] : two.map(([id, m]): [string, string] => [m.avatar!, memberName(r, id)]);
  facesMemo.set(r, { version: r.version, faces });
  return faces;
}
/** A chat's picture: its own, two of its people for a group without one, else its initials. */
export function roomPic(r: Room, name: string, size: number) {
  const faces = groupFaces(r);
  return faces.length ? h('div', { class: 'av faces' }, faces.map(([mxc, who]) => avatar(mxc, who, size, 'face'))) : avatar(roomAvatar(r), name, size);
}
export function entryAvatar(e: Entry) {
  const app = APPS.find((a) => a.id === e.app);
  return h('div', { class: 'avwrap' },
    e.kind === 'thread' ? iconOf(e.thread!) : e.kind === 'new' ? newAvatar(e.key, e.title) : roomPic(e.rooms?.find(roomAvatar) || e.room!, e.title, 40),
    app ? h('img', { class: 'badge', src: app.icon, alt: app.name }) : null);
}
/** The unsent text of an entry; a merged chat's is in whichever of its chats it was written. */
export const entryDraft = (e: Entry) => (e.rooms ? e.rooms.map((r) => draftOf(r.id)).find((d) => d.trim()) || '' : e.kind === 'new' ? newText(e.key) : draftOf(e.key));
/** What is stashed for an entry (a merged chat: for any of its networks). */
export const entryStash = (e: Entry) => (e.kind !== 'room' ? [] : stashFor(e.rooms ? e.rooms.map((r) => r.id) : [e.key]));
/** The draft an entry came back from „Odložené“ with: its time has come. */
export const entryBack = (e: Entry) => entryStash(e).find((it) => isBack(it));
export const isBack = (it: { remind?: unknown }) => !!it.remind && Number(it.remind) <= Date.now();
/** What Karchi wanted to write there, in orange (Karchi, 2026-12-17). */
export const backPreview = (text: string) => h('span', { class: 'backdraft' }, T('Koncept: '), text.replace(/\s+/g, ' '));
const backText = (e: Entry) => { const it = entryBack(e); return it ? String(it.body || '').trim() || ((it.files || []) as { name?: string }[]).map((f) => f.name).join(', ') : ''; };
/** The files waiting in an entry's message box (a relayed answer's picture with no text is a draft too). */
export const entryFiles = (e: Entry) => ((e.rooms || [{ id: e.key }]) as { id: string }[]).flatMap((r) => S.attach.get(r.id) || []);
export function entryPreview(e: Entry) {
  if (e.kind === 'new') return newPreview(e.key);
  const draft = entryDraft(e).trim();
  if (draft) return [h('em', { class: 'draftmark' }, T('Koncept: ')), draft.replace(/\s+/g, ' ')];
  const files = entryFiles(e);
  if (files.length) return [h('em', { class: 'draftmark' }, T('Koncept: ')), files.map((f) => f.name).join(', ')];
  const back = backText(e);
  if (back) return backPreview(back);
  if (e.kind === 'thread') {
    const t = e.thread!;
    const last = t.newest && t.newest !== t.root ? t.newest : null;
    const own = !last && t.root.content.msgtype === 'm.notice' && noticeParts(t);
    const text = (last ? `${nameOf(last.sender)}: ${bodyOf(last)}` : own ? [own.name === own.label ? '' : own.label, own.rest].filter(Boolean).join(' · ') || own.name : bodyOf(t.root)).replace(/\s+/g, ' ');
    return [t.replies.length ? h('em', {}, `${t.replies.length + 1} `) : null, text];
  }
  const rooms = e.rooms || (e.room ? [e.room] : []);
  if (e.kind === 'room' && rooms.some((x) => typingIn(x).length)) return h('em', { class: 'typingmark' }, T('píše…'));
  // A parcel's chat says where the parcel is, not what its newest mail said.
  const ship = e.kind === 'room' && !e.rooms ? shipmentOf(e.room) : null;
  if (ship) return shipmentLine(ship);
  const r = (e.lastRoom || e.room)!;
  const ev = e.lastMsg;
  if (!ev) return '';
  const m = roomModel(r);
  if (ev.sender === S.userId && (ev.failed || m.failed.has(ev.event_id))) return [h('em', { class: 'failmark' }, T('Neodoslané: ')), messageSummary(m, ev)];
  const through = mirrorMark(ev); // a friend's words that went into the group through him (58-mirror.ts)
  const who = through ? through.kind === 'out' && through.from && !String(ev.content?.body || '').startsWith(`${through.from}:`) ? `${through.from}: ` : '' : ev.sender === S.userId ? T('Ty: ') : dmPartner(r) ? '' : `${firstName(memberName(r, ev.sender))}: `;
  if (ev.type === 'm.reaction') return who + reactionSummary(m, ev);
  return who + messageSummary(m, ev);
}
/** A reaction as an inbox row says it (Settings → Správy → reactions in the inbox): its emoji and what it is on. */
export function reactionSummary(m: RoomModel, ev: Ev) {
  const rel = ev.content['m.relates_to'];
  const target = m.byId.get(rel?.event_id!);
  const key = String(rel?.key || '');
  if (!target) return T`reakcia ${key}`;
  const text = messageSummary(m, target);
  return T`reakcia ${key} na „${text.length > 60 ? `${text.slice(0, 60)}…` : text}“`;
}

/** A long press on a touch screen opens the same menu as a right click. `e` is the entry, or a function giving
 *  the current one. */
export function longPress(e: Entry | (() => Entry)) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let fired = false;
  return {
    ontouchstart: (ev: TouchEvent) => {
      fired = false;
      const t = ev.touches[0]!;
      timer = setTimeout(() => { fired = true; openMenu({ clientX: t.clientX, clientY: t.clientY } as MouseEvent, typeof e === 'function' ? e() : e); }, 500);
    },
    ontouchmove: () => clearTimeout(timer),
    ontouchend: (ev: TouchEvent) => { clearTimeout(timer); if (fired) ev.preventDefault(); },
  };
}

// Rows of the inbox are kept and handed out again while nothing they show changed, so a render touches only the
// rows that did. A kept row's handlers read the newest entry from `_e`.
export const rowMemo = new Map<string, { sig: string; el: HTMLElement & ViewNode }>(); // entry key -> { sig, el }
export function rowSig(e: Entry, today: unknown) {
  const r = e.room;
  const t = e.thread;
  return [today, snoozeNow().timeFormat, entryDraft(e), e.kind === 'new' ? newMark(e.key) : '', entryFiles(e).map((f) => f.name).join(), entryStash(e).length, backText(e), e.unread, e.count, e.sortTs, e.remind, e.flag, e.title, e.work, selKey() === e.key, e.app, e.lastMsg?.event_id, e.lastMsg?.pending, e.apps?.join(),
    // A row out of sight misses its picture arriving in place: whether it has arrived is part of what it shows.
    // The batch cut too: an edit held for the batch changes the preview when the batch comes, with no new version.
    ...(e.rooms || (r ? [r] : [])).map((r) => `${r.version}|${roomCut(r)}|${typingIn(r).length}|${workVer}|${r.pending.size}|${roomAvatar(r)}|${mediaReady(`${roomAvatar(r)}|64`)}|${groupFaces(r).map(([mxc]) => `${mxc}${mediaReady(`${mxc}|64`)}`)}`),
    t ? `${t.replies.length}|${t.last}|${t.newest?.event_id}|${t.root.content.msgtype === 'm.notice' ? Object.values(noticeLook(t.root)).join() : ''}` : ''].join('\u0001');
}
export function itemRow(e: Entry, today: unknown) {
  const sig = rowSig(e, today);
  const hit = rowMemo.get(e.key);
  if (hit?.sig === sig) { hit.el._e = e; return hit.el.isConnected ? ref(hit.el) : hit.el; }
  if (rowMemo.size > 3000) rowMemo.clear();
  const el = itemView(e);
  el._e = e;
  const memo = { sig, el };
  // Patched into the row already on screen, that one is what is kept.
  el._live = (live: HTMLElement) => { if (rowMemo.get(e.key) === memo) { memo.el = live as HTMLElement & ViewNode; (live as HTMLElement & ViewNode)._e = e; } };
  rowMemo.set(e.key, memo);
  return el;
}

/** One row of the inbox on the left. */
export function itemView(e: Entry) {
  const now = (el: HTMLElement & ViewNode) => el._e || e;
  return h('button', {
    class: `item${e.unread ? ' unread' : ''}${selKey() === e.key ? ' sel' : ''}${entryDraft(e).trim() || entryBack(e) ? ' has-draft' : ''}${personChat(e) ? ' person' : ''}`,
    'data-key': e.key,
    // The picture of a person's chat opens the chat with their profile beside it.
    onclick: (ev: MouseEvent) => { const x = now(ev.currentTarget as HTMLElement & ViewNode); select(x.key); if ((ev.target as Element).closest('.avwrap') && personChat(x)) (openProfile as (e: Entry) => void)(x); },
    oncontextmenu: (ev: MouseEvent) => openMenu(ev, now(ev.currentTarget as HTMLElement & ViewNode)),
    ...longPress(() => rowMemo.get(e.key)?.el._e || e),
  },
  entryAvatar(e),
  h('div', { class: 'meta' },
    h('div', { class: 'who' }, h('span', {}, e.title),
      e.apps ? h('span', { class: 'nets', title: e.apps.map((a) => appOf(a)?.name).join(', ') }, e.apps.map((a) => h('img', { src: appOf(a)?.icon, alt: appOf(a)?.name }))) : null,
      // avoid-ai-design-ignore: I2 — existing reminder symbol in the inbox.
      e.remind && !e.flag ? h('i', { class: 'rem', title: T`Vráti sa do inboxu: ${snoozeWhen(e.remind)}` }, icon('alarm-clock')) : null,
      h('time', {}, e.sortTs ? listDate(e.sortTs) : '')),
    // The marks stand on the second line, so the name keeps the whole first one.
    h('div', { class: 'prev' }, h('span', {}, entryPreview(e)),
      e.work ? h('i', { class: 'work', title: T('Práca: čo napíše, sa ukáže hneď') }, T('práca')) : null,
      isAnnouncements(e.room) ? h('i', { class: 'annmark', title: T('Oznamový kanál na Discorde') }, T('oznamy')) : null,
      e.count > 1 ? h('b', { class: 'count' }, e.count > 99 ? '99+' : String(e.count)) : e.unread ? h('b', { class: 'dot' }) : null)));
}

/** An action a notice offers, as the bridge gives it: its label and the EduPage address it opens. */
type EduAction = { label: string; url: string };
/** School-provided actions open on EduPage; viewing a notice never submits a decision. */
export function eduActions(ev: Ev) {
  const actions = ev.content['sk.karchi.edupage.actions'];
  if (!Array.isArray(actions)) return null;
  const safe = (actions.filter((a: { label?: unknown; url?: unknown }) => {
    if (!a || typeof a.label !== 'string' || !a.label.trim() || typeof a.url !== 'string') return false;
    try {
      const url = new URL(a.url);
      return url.protocol === 'https:' && /^[a-z0-9-]+\.edupage\.org$/.test(url.host) && !url.username && !url.password;
    } catch { return false; }
  }) as EduAction[]);
  return safe.length ? h('div', { class: 'eduactions' },
    safe.map((a) => h('a', { class: 'primary', 'data-edu-action': `${ev.event_id}|${a.url}`, href: a.url, target: '_blank', rel: 'noopener noreferrer' }, a.label)),
    h('small', {}, T('Otvorí formulár na EduPage.'))) : null;
}

// An EduPage message's attachments: the bridge writes them under its text as „Prílohy:“ lines, `- name: address`.
// Weft shows them like a homework's files; the bridge copies each from EduPage once it is shown in an open thread,
// POST /attachment, and keeps the copy.
export const EDU_ATT_BLOCK = /\n*Prílohy:\n((?:- .+: https:\/\/\S+[ \t]*(?:\n|$))+)\s*$/;
export const EDU_SITE = /^https:\/\/[a-z0-9-]+\.edupage\.org\//; // only these the bridge copies; any other stays a link
export const EDU_PICTURE = /\.(jpe?g|png|gif|webp)$/i;
/** A file of an EduPage message: Karchi's own upload (url, name, size), or one the bridge copies from EduPage (`src` its address, `state` how the copy stands). */
export type EduFile = { name?: string; url?: string; src?: string; state?: string; mimetype?: string; size?: number; w?: number; h?: number };
export const eduAtt = new Map<string, EduFile | 'loading' | 'failed'>(); // edupage.org address -> its Matrix copy { name, url, mimetype, size, w, h } | 'loading' | 'failed'
export const eduAttWait = new Map<string, Promise<EduFile | null>>(); // edupage.org address -> the bridge's answer on its way
export const eduAttTooBig = new Map<string, boolean>(); // edupage.org address -> the bridge refused it as over 25 MB
export const eduAttWhy = (src: string) => (eduAttTooBig.get(src) ? T('Príloha je väčšia ako 25 MB, otvor ju na EduPage.') : T('Prílohu sa nepodarilo načítať. Otvor ju na EduPage.'));
export function eduAttFetch(src: string) {
  if (!eduAttWait.has(src)) {
    eduAtt.set(src, 'loading');
    eduAttWait.set(src, eduBridge<EduFile>('POST', 'attachment', { url: src }).then(
      (f) => { eduAtt.set(src, f); renderSoon(); return f; },
      (err: CallError) => { eduAtt.set(src, 'failed'); eduAttTooBig.set(src, err?.status === 413); eduAttWait.delete(src); renderSoon(); return null; }));
  }
  return eduAttWait.get(src)!;
}
/** The text of an EduPage message without its „Prílohy:“ lines, and its files (a homework's, Karchi's, or those). */
export function eduParts(ev: Ev): { text: string; files: EduFile[] } {
  const body = bodyOf(ev);
  const own = ev.content[EDU_FILES];
  if (Array.isArray(own)) return { text: body, files: own as EduFile[] };
  const m = ev.content.msgtype === 'm.text' && body.match(EDU_ATT_BLOCK);
  if (!m) return { text: body, files: [] };
  const files = m[1]!.trim().split('\n').map((line): EduFile => {
    const at = line.lastIndexOf(': https://');
    const src = line.slice(at + 2).trim();
    const name = line.slice(2, at);
    if (!EDU_SITE.test(src)) return { name, src, state: 'away' };
    const got = eduAtt.get(src);
    return typeof got === 'object' ? { ...got, src } : { name, src, mimetype: EDU_PICTURE.test(name) ? 'image/*' : '', state: got };
  });
  return { text: body.slice(0, m.index).trim(), files };
}

/** What a screen reader says for a picture, video or sticker button: its kind, then its name when it has one. */
export const mediaLabel = (kind: string, name?: string) => (name ? `${kind}: ${name}` : kind);

/** Files of an EduPage message or homework: pictures show whole width, a tap opens them in the viewer. */
export function eduFiles(ev: Ev) {
  const { files } = eduParts(ev);
  if (!files.length) return null;
  const pictures = eduPictures(ev) as Ev[];
  return h('div', { class: 'edufiles' }, files.map((f, i) => {
    if (typeof f?.url !== 'string' && f?.src) {
      if (f.state === 'failed' || f.state === 'away') {
        const title = f.state === 'away' ? T('Otvorí sa v prehliadači.') : eduAttWhy(f.src);
        return h('a', { class: 'mfile', href: f.src, target: '_blank', rel: 'noopener noreferrer', title }, icon('file'), f.name);
      }
      if (!f.state) eduAttFetch(f.src); // the bridge keeps its copy, so a file shows as ready, with its size
      if (EDU_PICTURE.test(f.name!)) return h('span', { class: 'mimg', title: f.name, role: 'img', 'aria-label': mediaLabel(T('Obrázok'), f.name) }, h('span', { class: 'mwait' }));
      return h('button', {
        class: 'mfile', disabled: f.state === 'loading',
        onclick: () => eduAttFetch(f.src!).then((got) => (got ? download(got.url!, got.name) : alert(eduAttWhy(f.src!)))),
      }, icon('file'), f.name);
    }
    if (typeof f?.url !== 'string') return f?.name ? h('span', { class: 'mfile' }, icon('file'), f.name) : null; // still uploading
    const picture = pictures.find((p) => p.event_id === `${ev.event_id}#${i}`);
    if (!picture) return h('button', { class: 'mfile', onclick: () => download(f.url!, f.name) }, icon('file'), `${f.name || T('Súbor')}${sizeNote(f.size)}`);
    return h('button', {
      class: 'mimg', title: f.name || '', 'aria-label': mediaLabel(T('Obrázok'), f.name), style: f.w && f.h ? { aspectRatio: `${f.w} / ${f.h}` } : {},
      onclick: () => openOverlay('image', { edu: ev.event_id, event: picture.event_id, zoom: 1, x: 0, y: 0 }),
    }, mediaInPlace(f.url, 0, (url: string) => h('img', { src: url, alt: f.name || '' }), () => h('span', { class: 'mwait' })));
  }));
}

export const eduTime = (stamp: unknown) => { const d = new Date(String(stamp).replace(' ', 'T')); return Number.isNaN(+d) ? null : d; };
export const eduWhen = (d: Date) => `${d.getDate()}. ${d.getMonth() + 1}. ${timeLabel(+d)}`;
/** A sign-up as the bridge gives it (`sk.karchi.edupage.signin`): its name, type, window, and Karchi's choice. */
type SignIn = { name?: string; type?: string; from?: string; to?: string; chosen?: unknown; confirmed?: string };
/** A sign-up: what it is, until when it is open and what Karchi chose; signing happens on EduPage. */
export function signinCard(ev: Ev) {
  const s = ev.content[EDU_SIGNIN] as SignIn | undefined;
  if (!s || typeof s !== 'object') return null;
  const from = eduTime(s.from);
  const to = eduTime(s.to);
  const chosen: string[] = Array.isArray(s.chosen) ? s.chosen.filter((x) => typeof x === 'string') : [];
  const confirmed = eduTime(s.confirmed);
  const now = Date.now();
  const state = to && +to < now ? ['over', T('Skončené')] : from && +from > now ? ['soon', T('Ešte sa nezačalo')] : ['open', T('Otvorené')];
  const link = bodyOf(ev).match(/https:\/\/[a-z0-9-]+\.edupage\.org\/signin\/\S*/)?.[0];
  return h('div', { class: 'signin' },
    h('b', { class: 'sname' }, s.name || T('Prihlasovanie')),
    s.type ? h('small', {}, s.type) : null,
    h('dl', {},
      from || to ? [h('dt', {}, h('span', { class: `sstate ${state[0]}` }, state[1])), h('dd', {}, `${from ? eduWhen(from) : ''} – ${to ? eduWhen(to) : ''}`)] : null,
      [h('dt', {}, T('Tvoja voľba')), h('dd', {}, chosen.length ? [h('b', {}, chosen.join(', ')), confirmed ? ` · ${eduWhen(confirmed)}` : ''] : T('zatiaľ žiadna'))]),
    link ? h('div', { class: 'eduactions' },
      h('a', { class: 'primary', href: link, target: '_blank', rel: 'noopener noreferrer' }, chosen.length ? T('Zmeniť na EduPage') : T('Prihlásiť sa na EduPage')),
      h('small', {}, T('Prihlasuje sa na EduPage.'))) : null);
}

/** What „Kopírovať“ takes from an EduPage message: its text as it reads. */
export const eduCopyText = (ev: Ev) => eduParts(ev).text.trim();
/** A right click on an EduPage message offers copying it (or the text marked in it); a link keeps the browser's menu. */
function eduMenu(ev: Ev, root: boolean) {
  return (e: MouseEvent) => {
    if ((e.target as Element).closest('a, input, textarea')) return;
    const sel = getSelection();
    const marked = sel && !sel.isCollapsed && (e.currentTarget as HTMLElement).contains(sel.anchorNode) ? sel.toString().trim() : '';
    const text = eduCopyText(ev);
    if (!marked && !text) return;
    e.preventDefault();
    S.overlay = { kind: 'edumenu', text, marked, root, x: e.clientX, y: e.clientY };
    render();
  };
}

/** The open thread on the right: whole first message, every reply, and the reply box. */
export function detailView(t: Thread | null | undefined) {
  if (!t) return h('div', { class: 'detail', 'data-scroll': 'detail' }, h('div', { class: 'empty' }, T('Vyber správu vľavo.')));
  const { root } = t;
  const notice = root.content.msgtype === 'm.notice';
  const to = root.content[TO_KEY] as string | undefined;
  return h('div', { class: 'detail', 'data-scroll': 'detail' },
    h('div', { class: 'paper' },
      h('div', { class: 'dhead' },
        h('button', { class: 'back', title: T('Späť'), onclick: closeThread }, '‹'),
        iconOf(t),
        h('div', {}, h('b', {}, titleOf(t)), h('small', {}, `${dayLabel(root.origin_server_ts)} ${timeLabel(root.origin_server_ts)}`, root.sender === S.userId ? eduMark(root) : null, root.waiting ? ` · ${T('čaká na sieť, odíde sama')}` : null, copyNote ? ` · ${copyNote}` : null))),
      h('div', { class: 'text', oncontextmenu: eduMenu(root, true) },
        notice ? null : [h('b', {}, nameOf(root.sender)), to && !eduToMe(to) ? [' → ', h('b', {}, to)] : null, ': '],
        signinCard(root) || linkified(eduParts(root).text, findIn(root)), eduFiles(root), eduActions(root)),
      h('div', { class: 'replies' }, t.replies.map((r) => {
        const bot = r.content[MARK] === 0;
        const color = mix(colorOf(r.sender), 0.5);
        return h('div', {
          class: `reply${bot ? ' bot' : ''}${r.pending ? ' pending' : ''}`,
          // Inline, as h() sets style properties, not custom properties.
          style: bot ? {} : { background: `color-mix(in srgb, ${colorOf(r.sender)} 14%, var(--panel))` },
          oncontextmenu: eduMenu(r, false),
        },
        bot ? null : h('div', { class: 'sq', style: { background: color, color: textOn(color) } }, initials(r.sender)),
        h('div', { class: 'rt' }, bot ? null : [h('b', {}, nameOf(r.sender)), ': '], linkified(eduParts(r).text, findIn(r)), eduFiles(r), eduActions(r)),
        h('div', { class: 'rd' }, r.waiting ? T('čaká na sieť') : r.pending ? T('odosielam') : `${shortDate(r.origin_server_ts)} ${timeLabel(r.origin_server_ts)}`, r.sender === S.userId ? eduMark(r) : null));
      }), eduLaterRows(t.id)),
      notice ? null : composeView(t.id, root)));
}

/** Beside Karchi's EduPage reply: on its way to Weft's server, on it, or taken by EduPage (the bridge's SEND_STATUS). */
export function eduMark(ev: Ev) {
  const state = ev.pending ? 'sending' : S.eduSent.has(ev.event_id) ? 'untold' : ev.origin_server_ts >= SEND_STATUS_SINCE ? 'server' : null;
  if (!state) return null;
  const why = ev.waiting ? T('Čaká, kým bude spojenie s Weftom, potom odíde sama') : state === 'sending' ? T('Ide na server Weftu') : state === 'untold' ? T('Odišla. Či prišla a či ju niekto videl, sa tu nedá zistiť') : T`Je na serveri Weftu, ${'EduPage'} zatiaľ nepotvrdil, že ju prijal`;
  return h('span', { class: `mstate ${state}`, title: why, 'aria-label': why }, icon(SEND_ICONS[state] as IconName));
}

/** To whom a reply goes, where EduPage lets Karchi choose: the author alone (the default, as nothing reaches a whole
 *  class by mistake) or everyone the message went to. Where the author allowed only replies to themselves, it says so. */
export function eduReplyTo(rootId: string, root: Ev) {
  const audience = S.account[EDU_REPLIES]?.[rootId];
  const author = nameOf(root.sender);
  if (audience === 'author') return h('small', { class: 'eduto' }, T`Odpoveď uvidí len ${author}.`);
  if (audience !== 'all') return null;
  const all = S.eduTo.get(rootId) === 'all';
  const pick = (to: string) => (e: MouseEvent) => {
    if (to === 'all') S.eduTo.set(rootId, 'all'); else S.eduTo.delete(rootId);
    keepEduTo(rootId);
    render();
    (e.currentTarget as HTMLElement).closest('.compose')?.querySelector('textarea')?.focus();
  };
  const keys = (e: KeyboardEvent) => {
    if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key)) return;
    e.preventDefault();
    const next = all ? 'one' : 'all';
    if (next === 'all') S.eduTo.set(rootId, 'all'); else S.eduTo.delete(rootId);
    keepEduTo(rootId);
    render();
    (e.currentTarget as HTMLElement).querySelector<HTMLElement>(`[data-to="${next}"]`)?.focus();
  };
  const choice = (to: string, on: boolean, label: Child) => h('button', { type: 'button', role: 'radio', 'data-to': to, 'aria-checked': String(on), tabindex: on ? 0 : -1, class: on ? 'on' : '', onclick: pick(to) }, label);
  return h('div', { class: 'seg eduto', role: 'radiogroup', 'aria-label': T('Komu odpovedať'), onkeydown: keys },
    choice('one', !all, T`Len ${author}`), choice('all', all, T('Všetkým')));
}

export function composeView(rootId: string, root: Ev | null | undefined) {
  const draft = S.drafts.get(rootId) || '';
  const files = S.attach.get(rootId) || [];
  const area = h('textarea', {
    rows: 3,
    value: draft,
    placeholder: T('Napíš odpoveď… (Enter odošle, Shift+Enter nový riadok)'),
    'data-root': rootId,
    oninput: (e: Event) => {
      setDraft(rootId, (e.target as HTMLTextAreaElement).value);
      renderSoon();
      const send = (e.target as HTMLElement).closest('.compose')?.querySelector<HTMLButtonElement>('button.primary');
      if (send) send.disabled = !(e.target as HTMLTextAreaElement).value.trim() && !(S.attach.get(rootId) || []).length;
    },
    onkeydown: (e: KeyboardEvent) => {
      if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && e.shiftKey) { e.preventDefault(); openEduLater(rootId); } // send later
      else if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); sendReply(rootId); }
    },
  });
  const send = h('button', { class: 'primary', disabled: !draft.trim() && !files.length, title: T('Odoslať (pravý klik: odoslať neskôr)'), onclick: () => sendReply(rootId),
    oncontextmenu: (e: MouseEvent) => { e.preventDefault(); openEduLater(rootId); } }, T('Odoslať'));
  return h('div', { class: 'compose' }, eduNote(rootId), root ? eduReplyTo(rootId, root) : null, eduAtts(rootId),
    S.scheduling === rootId ? h('div', { class: 'replybar' }, h('span', {}, T('Nahrávam prílohy a plánujem…'))) : null,
    area, h('div', {}, eduAttachButton(), send));
}

/** Attachment chips above a message box, with thumbnails for images and a remove button on each. */
export const attachChips = (files: File[], target: { id: string }) => files.map((f) => h('div', { class: `att${f.type.startsWith('image/') ? ' pic' : ''}`, title: `${f.name} · ${fileSize(f.size)}` },
  f.type.startsWith('image/') ? h('img', { src: localUrl(f), alt: f.name }) : [h('b', {}, f.name), h('small', {}, fileSize(f.size))],
  h('button', { class: 'attx', title: T('Odobrať'), onclick: () => dropAttachment(target, f) }, icon('close'))));
/** Hidden multi-file picker shared by every message box; clicked via its adjacent attach button. */
export const fileInput = () => h('input', { type: 'file', multiple: true, hidden: true, onchange: (e: Event) => { const input = e.target as HTMLInputElement; const files = [...input.files!]; input.value = ''; takeFiles(files); } });
/** Files waiting to go with an EduPage message, under the key of its thread or new message. */
export const eduAtts = (key: string) => {
  const files = S.attach.get(key) || [];
  const lost = S.mails.get(key)?.lost || []; // a stashed mail's files on their way from asus, or not got
  return files.length || lost.length ? h('div', { class: 'atts' }, lost.map((f) => h('div', { class: 'att', title: f.name || '' },
    h('b', {}, f.name || ''), h('small', {}, filesComing(key) ? T('sťahuje sa…') : T('nestiahla sa')),
    h('button', { class: 'attx', title: T('Odobrať'), onclick: () => dropLost(key, f) }, icon('close')))), attachChips(files, { id: key })) : null;
};
export const eduAttachButton = () => [
  fileInput(),
  h('button', { class: 'ghost attachfile', title: T('Pridať prílohu (aj Ctrl+V alebo pretiahnutím)'), onclick: (e: MouseEvent) => ((e.currentTarget as HTMLElement).previousSibling as HTMLElement).click() }, icon('plus'), T('Príloha')),
];
/** Uploads the waiting files; the bridge hands them to EduPage with the message. */
export async function eduUpload(files: File[]) {
  return Promise.all(files.map(async (file) => {
    const c = (await fileContent(file)) as { url: string; info: { mimetype: string; w?: number; h?: number } };
    return { name: file.name, url: c.url, mimetype: c.info.mimetype, size: file.size, ...(c.info.w ? { w: c.info.w, h: c.info.h } : {}) };
  }));
}
export const EDU_MAX_FILE = 25 * 1024 * 1024;
