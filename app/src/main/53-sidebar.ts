import { labLinks } from './61-labs.ts';
import { approveLink } from './62-approve.ts';
import type { Entry, Overlay, Room } from '../types.ts';
import { T } from '../i18n.ts';
import { icon } from '../icons.ts';
import { FOREVER, MAX_MINUTES, MAX_PRESETS, SNOOZE, SNOOZE_DAYS, minutesLabel, presetTime, type SnoozeDay, type SnoozePreset } from '../snooze.ts';
import { mirrorMark, mirrorRoom, WORK, dmPartner, talkOf, type WorkEntry, entryStash, stashDo, stashFor, sk, S, dayLabel, entryAvatar, entryOf, entryRooms, entryWorkPeople, h, hmDrafts, isNetGroup, listScroll, openOverlay, ownTime, putAccount, remindAt, render, resultRow, roomTitle, select, selKey, setTemp, snoozeNow, stashBox, tempWork, timeLabel, whenKeys, isNew, newTitle, stashNew, stashedNew, stashedTitle, takeNew, discardNew, eduOf, EDU_NEW, type NewStash } from './all.ts';
// ------------------------------------------------------------------ the side list like T3 Code's sidebar
// Karchi, 2026-12-13: „stashed funguje ako snoozed a ukazuje v T3 code v tom sidebare a človek to vie rozbaliť“. Under
// the inbox's rows, at the bottom like T3's Working / Snoozed, stand two sections that open and close: „Na chvíľu“
// (people or groups shown at once for a few hours) and „Odložené“ (chats snoozed or stashed until a time, or for
// good). Each chat is in one place only: a section takes it out of the inbox's rows.

// ---- „Odložiť“: one list for Ctrl+L, Ctrl+S and the chat menu, T3's presets, „Vlastný čas“, then „Natrvalo“

/** When a snoozed chat comes back, said shortly: „zajtra 05:15“, „natrvalo“. */
export const snoozeWhen = (ts: number) => (ts >= FOREVER ? T('natrvalo') : `${dayLabel(ts)} ${timeLabel(ts)}`);
const UNITS = { min: 'min', h: 'h', day: (n: number) => (n === 1 ? T('1 deň') : n < 5 ? T`${n} dni` : T`${n} dní`), week: (n: number) => (n === 1 ? T('týždeň') : n < 5 ? T`${n} týždne` : T`${n} týždňov`) };
const DAY_NAMES: Record<SnoozeDay, string> = {
  today: T('Dnes'), tomorrow: T('Zajtra'), monday: T('Pondelok'), tuesday: T('Utorok'), wednesday: T('Streda'),
  thursday: T('Štvrtok'), friday: T('Piatok'), saturday: T('Sobota'), sunday: T('Nedeľa'),
};
/** A preset's own words, as T3's menu shows it: „O 1 h“, „Zajtra 05:15“ (in the chosen clock). */
export function presetLabel(p: SnoozePreset) {
  if (p.kind === 'after') return T`O ${minutesLabel(p.minutes, UNITS)}`;
  const [hh, mm] = p.time.split(':').map(Number) as [number, number];
  return `${DAY_NAMES[p.day]} ${timeLabel(new Date(2000, 0, 1, hh, mm).getTime())}`;
}
/** The presets that can still come (today's time already past is left out), with when they come. */
export const snoozeChoices = (now = Date.now()) => snoozeNow().presets
  .map((p) => ({ label: presetLabel(p), ts: presetTime(p, now) }))
  .filter((x): x is { label: string; ts: number } => x.ts !== null);

/** Opens „Odložiť“ for a chat: with `stash` the message box goes to the stash with it. */
export function openSnooze(e: Entry | null | undefined, stash = false) {
  if (!e) return;
  hmDrafts.clear(); // a half-typed „Vlastný čas“ of an earlier window starts over
  if (stash && e.room) openOverlay('stashask', { room: e.room.id });
  else openOverlay('remind', { key: e.key });
}
/** The list itself: digits pick a preset, the one after them „Vlastný čas“, 0 „Natrvalo“; a snoozed chat can come back. */
export function snoozeView(o: Overlay & { custom?: string }, stash: boolean) {
  const e = stash ? entryOf(o.room) : entryOf(o.key);
  const r = stash ? S.rooms.get(o.room as string) : null;
  const fresh = stash && (isNew(o.room as string) || (o.room as string).startsWith('stash:')) ? o.room as string : null; // a new message, which has no chat yet
  const title = fresh ? newTitle(fresh) : e?.title || '';
  const choices = snoozeChoices();
  const go = (ts: number | null) => {
    S.overlay = null;
    if (stash) { render(); if (fresh) void stashNew(fresh, ts || FOREVER); else if (r) stashBox(r, ts || FOREVER); } else remindAt(e, ts);
  };
  const own = ownTime(o, choices.length + 1, (ts) => go(ts), T('Odložiť'));
  const back = !stash && e?.remind ? e.remind : 0;
  o.flat = [...choices.map(({ ts }) => () => go(ts)), own.run, () => go(FOREVER), ...(back ? [() => go(null)] : [])];
  const keys = whenKeys(o, own.run);
  const n = choices.length;
  return [
    h('div', { class: 'rsec' }, stash ? T`Odložiť koncept: ${title}` : T`Odložiť chat: ${title}`),
    h('div', {
      class: 'results', ...listScroll(o), tabindex: -1, 'data-root': '__overlay',
      onkeydown: (ev: KeyboardEvent) => {
        if (ev.key === '0' && !(ev.target as HTMLElement).matches('input')) { ev.preventDefault(); go(FOREVER); return; }
        keys(ev);
      },
    },
    choices.map(({ label, ts }, i) => resultRow(o, null, i, [h('kbd', { class: 'num' }, i < 9 ? String(i + 1) : ''), h('div', { class: 'rmeta' }, h('b', {}, label)), h('time', {}, `${dayLabel(ts)} ${timeLabel(ts)}`)])),
    own.row,
    resultRow(o, null, n + 1, [h('kbd', { class: 'num' }, '0'), h('div', { class: 'rmeta' }, h('b', {}, T('Natrvalo'))), h('time', {}, T('kým ho nevrátiš'))], ' forever'),
    back ? resultRow(o, null, n + 2, [h('kbd', { class: 'num' }, ''), h('div', { class: 'rmeta' }, h('b', {}, T('Vrátiť do inboxu'))), h('time', {}, snoozeWhen(back))]) : null),
  ];
}

// ---- „Na chvíľu“: a person or group whose messages show at once for a few minutes, like work but only for a while.
// Karchi, 2026-12-14: „zobrazí iba tie ktoré teraz poslal a ty mu iba odpovieš a už sa tvoje okno skončilo“, so the
// first choice is „Kým odpíšem“ (ends with his reply, at most TEMP_REPLY_MAX), then 5, 10, 15, 30 minutes and 1 hour.

/** What „Na chvíľu“ marks for a chat: a group itself, else its person on each network (a merged chat's). */
export function tempKeys(e: Entry | null | undefined): [string, string][] {
  if (!e || e.kind !== 'room') return [];
  const rooms = entryRooms(e);
  if (rooms.length === 1 && !rooms[0]!.archiveOnly && isNetGroup(rooms[0]!)) return [[rooms[0]!.id, roomTitle(rooms[0]!, false)]];
  return entryWorkPeople(e).map(([id]) => [id, e.title]);
}
/** Until when a chat is shown „Na chvíľu“ (0: it is not). */
export function tempUntil(e: Entry, now = Date.now()) {
  const keys = new Set(tempKeys(e).map(([k]) => k));
  if (!keys.size) return 0;
  return Math.max(0, ...tempWork(now).filter(([k]) => keys.has(k)).map(([, end]) => end));
}
/** „Kým odpíšem“ runs at most this long when Karchi never answers. */
export const TEMP_REPLY_MAX = 3600e3;
export const TEMP_MINUTES = [5, 10, 15, 30, 60];
/** A chat shown „Kým odpíšem“: its mark ends with Karchi's reply. */
export function tempReply(e: Entry, now = Date.now()) {
  const keys = new Set(tempKeys(e).map(([k]) => k));
  const work = (S.account[WORK] || {}) as Record<string, WorkEntry | undefined>;
  return [...keys].some((k) => work[k]?.temp && work[k]!.reply && (work[k]!.until || 0) > now);
}
/** How long a chat is shown „Na chvíľu“, in words: „kým odpíšeš“ or „do 14:05“. */
export const tempWords = (e: Entry, now = Date.now()) => (tempReply(e, now) ? T('kým odpíšeš') : T`do ${timeLabel(tempUntil(e, now))}`);
/** Ends „Kým odpíšem“ where Karchi has written since it began (in Weft on any device, or through `weft`): what came
 *  up to his message stays seen, what comes after waits for a reading window again. Run after each sync. */
export function endTempOnReply(now = Date.now()) {
  const work = (S.account[WORK] || {}) as Record<string, WorkEntry | undefined>;
  const runs = new Map(Object.entries(work).filter(([, w]) => w?.temp && w.reply && (w.until || 0) > now).map(([k, w]) => [k, w!.since || 0]));
  if (!runs.size) return;
  const ends = new Map<string, number>();
  for (const r of S.rooms.values()) {
    if (r.archiveOnly || !(runs.has(r.id) || runs.has(dmPartner(r)?.[0] as string))) continue;
    const e = entryOf(r.id);
    const keys = tempKeys(e).map(([k]) => k).filter((k) => runs.has(k));
    const since = Math.min(...keys.map((k) => runs.get(k)!));
    const through = new Set(mirrorRoom(r.id) ? [...r.events.values()].filter((ev) => mirrorMark(ev)).map((ev) => ev.origin_server_ts) : []); // sent in his name, not by him
    const said = talkOf(r)?.find((t) => t > since && !through.has(t));
    if (said) for (const k of keys) ends.set(k, Math.min(ends.get(k) ?? Infinity, said));
  }
  if (!ends.size) return;
  const next = { ...work };
  for (const [k, t] of ends) next[k] = { ...next[k], until: t };
  putAccount(WORK, next).catch(() => {});
  render();
}
export function openTemp(e: Entry | null | undefined) {
  if (!e || !tempKeys(e).length) return;
  hmDrafts.clear();
  openOverlay('chvila', { key: e.key });
}
export function tempView(o: Overlay & { custom?: string }) {
  const e = entryOf(o.key);
  const keys = tempKeys(e);
  const go = (ts: number | null) => { S.overlay = null; setTemp(keys, ts); };
  const at = Date.now();
  const till = (ts: number) => T`do ${dayLabel(ts) === T('dnes') ? '' : `${dayLabel(ts)} `}${timeLabel(ts)}`;
  const choices: [string, string, () => void][] = [
    [T('Kým odpíšem'), T('skončí tvojou odpoveďou'), () => { S.overlay = null; setTemp(keys, at + TEMP_REPLY_MAX, true); }],
    ...TEMP_MINUTES.map((n): [string, string, () => void] => [n < 60 ? T`Na ${n} min` : T`Na ${n / 60} h`, till(at + n * 60e3), () => go(at + n * 60e3)])];
  const own = ownTime(o, choices.length + 1, (ts) => go(ts), T('Ukázať'));
  const now = e ? tempUntil(e) : 0;
  o.flat = [...choices.map(([, , run]) => run), own.run, ...(now ? [() => go(null)] : [])];
  return [
    h('div', { class: 'rsec' }, T`Ukázať hneď, aj mimo okna: ${e?.title || ''}`),
    h('div', { class: 'results', ...listScroll(o), tabindex: -1, 'data-root': '__overlay', onkeydown: whenKeys(o, own.run) },
      choices.map(([label, note], i) => resultRow(o, null, i, [h('kbd', { class: 'num' }, String(i + 1)), h('div', { class: 'rmeta' }, h('b', {}, label)), h('time', {}, note)])),
      own.row,
      now ? resultRow(o, null, choices.length + 1, [h('kbd', { class: 'num' }, ''), h('div', { class: 'rmeta' }, h('b', {}, T('Skončiť teraz'))), h('time', {}, T`beží ${tempWords(e!)}`)]) : null),
  ];
}

// ---- the sections, at the bottom of the side list like T3's Working / Snoozed / Settled

type SecId = 'chvila' | 'odlozene';
/** `drafts`: new mails drafted without a chat (an agent's `weft mail` draft), kept in „Odložené“ too. */
export type SideSections = { chvila: Entry[]; odlozene: Entry[]; drafts: NewStash[] };
const SEC_KEY = 'ep_side_open';
const SEC_DEFAULT: Record<SecId, boolean> = { chvila: false, odlozene: false };
let secOpen: Record<SecId, boolean> | null = null;
export function sectionOpen(id: SecId) {
  if (!secOpen) { try { secOpen = { ...SEC_DEFAULT, ...JSON.parse(localStorage.getItem(SEC_KEY) || '{}') }; } catch { secOpen = { ...SEC_DEFAULT }; } }
  return secOpen![id];
}
export function toggleSection(id: SecId) {
  secOpen = { ...SEC_DEFAULT, ...secOpen, [id]: !sectionOpen(id) };
  try { localStorage.setItem(SEC_KEY, JSON.stringify(secOpen)); } catch { /* kept for this window only */ }
  render();
}
/** Splits the chats into the sections and the inbox's rows: `mine` every chat of the networks shown, `listed` what
 *  the rows would show. A chat is in one place only. Work chats stay in the rows (Karchi, 2026-12-13: „keď príde
 *  správa tak príde do main threadu“). */
export function splitSections(mine: Entry[], listed: Entry[]): { sections: SideSections; rows: Entry[] } {
  // Only the inbox has the footer: other views list as before, and the keys never reach chats not drawn.
  if (S.box !== 'inbox') return { sections: { chvila: [], odlozene: [], drafts: [] }, rows: listed };
  const now = Date.now();
  // A chat shown „Na chvíľu“ waits here, but once its person writes it is an unread row of the inbox like any other
  // (Karchi, 2026-12-14: „nech mi to okno vybehne keď mi napíše ten človek a nezostane v tej priehradke“).
  const temps = tempWork(now).length ? mine.filter((e) => !e.room?.archiveOnly && !e.unread && tempUntil(e, now) > 0) : [];
  const taken = new Set(temps.map((e) => e.key));
  // Stashed is snoozed (Karchi, 2026-12-14, of an agent's draft shown over the inbox: „fixni aby sa to nestávalo“): a
  // chat with a draft kept for later waits here, until a new message brings it into the inbox like any chat.
  const away = mine.filter((e) => !taken.has(e.key) && ((e.snoozed && (e.remind || 0) > now) || (!e.unread && !e.snoozed && entryStash(e).length > 0)));
  for (const e of away) taken.add(e.key);
  away.sort((a, b) => (a.remind || FOREVER) - (b.remind || FOREVER) || b.last - a.last);
  temps.sort((a, b) => tempUntil(a, now) - tempUntil(b, now) || b.last - a.last);
  return { sections: { chvila: temps, odlozene: away, drafts: stashedNew() }, rows: listed.filter((e) => !taken.has(e.key)) };
}
/** The order ↑ ↓ and Ctrl+1…9 go through: the list's rows, then the open sections below them. */
export const sideOrder = (s: SideSections, rows: Entry[]) => [
  ...rows, ...(sectionOpen('chvila') ? s.chvila : []), ...(sectionOpen('odlozene') ? s.odlozene : [])];

/** One chat in a section: a small picture, its name and on the right what the section says about it. */
function secRow(e: Entry, when: string, title: string) {
  return h('button', {
    class: `sidechat${selKey() === e.key ? ' sel' : ''}${e.unread ? ' unread' : ''}`, 'data-key': `sec:${e.key}`, title,
    onclick: () => select(e.key),
    oncontextmenu: (ev: MouseEvent) => { ev.preventDefault(); S.overlay = { kind: 'menu', key: e.key, x: ev.clientX, y: ev.clientY }; render(); },
  }, entryAvatar(e), h('span', { class: 'sname' }, e.title), h('time', {}, when));
}
/** A T3 row: its name, the count, ›; open, its chats under it (or how one gets there, while there is none). */
/** A new message in „Odložené“: whom it goes to and when it comes back; a click opens it, a right click deletes it. */
function draftRow(it: NewStash) {
  const mail = it.room !== EDU_NEW;
  const until = it.remind ? snoozeWhen(it.remind) : '';
  const drop = (e: MouseEvent) => {
    e.preventDefault();
    discardNew(`stash:${it.id}`);
  };
  return h('button', { class: 'sidechat', 'data-key': `draft:${it.id}`, title: until ? T`Vráti sa do inboxu: ${until}. Klik ho otvorí, pravý klik zmaže.` : T('Otvoriť koncept (pravý klik ho zmaže)'), onclick: () => void takeNew(it), oncontextmenu: drop },
    h('span', { class: 'sidedraft' }, icon(mail ? 'mail' : eduOf(it.edu).to.length === 1 ? 'user' : 'users')), h('span', { class: 'sname' }, stashedTitle(it)),
    h('time', {}, it.by ? T`od ${it.by === 'agent' ? T('agenta') : it.by}` : until || T('koncept')));
}
function section(id: SecId, label: string, list: unknown[], empty: string, rows: () => HTMLElement[]) {
  const open = sectionOpen(id);
  return [
    h('button', { class: `sidesec${open ? ' open' : ''}`, 'data-key': `sec-head:${id}`, 'aria-expanded': String(open), onclick: () => toggleSection(id) },
      h('b', {}, label), h('span', { class: 'n' }, String(list.length)), h('span', { class: 'chev' }, icon('chevron-right'))),
    ...(open ? (list.length ? rows() : [h('p', { class: 'sidesecnote', 'data-key': `sec-note:${id}` }, empty)]) : []),
  ];
}
/** The footer under the side list's rows: „Na chvíľu“ and „Odložené“, always there, like T3's. */
export function sideFoot(s: SideSections, chats: Entry[]) {
  const now = Date.now();
  return h('div', { class: 'sidefoot', 'data-scroll': 'sidefoot' },
    approveLink(),
    labLinks(chats),
    ...section('chvila', T('Na chvíľu'), s.chvila, T('Pravý klik na chat → Ukázať na chvíľu…: jeho správy uvidíš hneď, aj mimo okna, kým mu neodpíšeš alebo do času, ktorý vyberieš.'),
      () => s.chvila.map((e) => secRow(e, tempWords(e, now), tempReply(e, now) ? T('Ukazuje sa hneď, kým mu neodpíšeš (najviac hodinu)') : T('Ukazuje sa hneď, aj mimo okna na čítanie')))),
    ...section('odlozene', T('Odložené'), [...s.odlozene, ...s.drafts], T('Ctrl+L odloží chat, Ctrl+S koncept s chatom.'),
      // The chats first, in the order Ctrl+1…9 and ↑ ↓ count them (sideOrder); the drafted mails after them.
      () => [...s.odlozene.map((e) => {
        if (!e.remind) return secRow(e, T('koncept'), T('Odložený koncept: v inboxe bude, keď príde nová správa'));
        const when = snoozeWhen(e.remind);
        return secRow(e, when, T`Vráti sa do inboxu: ${when}`);
      }), ...s.drafts.map(draftRow)]));
}

// ---- Settings → Správy: „Odložiť“ presets and the clock

const fmtLabel = (f: string) => ({ '24-hour': T('24 h (14:05)'), '12-hour': T('12 h (2:05 PM)'), locale: T('Podľa systému') }[f] || f);
function saveSnooze(patch: Partial<ReturnType<typeof snoozeNow>>) {
  putAccount(SNOOZE, { ...snoozeNow(), ...patch }).catch(() => alert(T('Nastavenie sa neuložilo.')));
  render();
}
export function snoozeSettings() {
  const p = snoozeNow();
  const set = (i: number, preset: SnoozePreset | null) => saveSnooze({ presets: preset ? p.presets.map((x, j) => (j === i ? preset : x)) : p.presets.filter((_, j) => j !== i) });
  const minutes = (x: SnoozePreset) => (x.kind === 'after' ? x.minutes : 60);
  const row = (x: SnoozePreset, i: number) => h('div', { class: 'snzrow', 'data-key': `snz:${i}` },
    h('kbd', { class: 'num' }, String(i + 1)),
    h('select', { 'aria-label': T('Druh'), onchange: (e: Event) => set(i, (e.target as HTMLSelectElement).value === 'after' ? { kind: 'after', minutes: 60 } : { kind: 'at', day: 'tomorrow', time: '09:00' }) },
      h('option', { value: 'after', selected: x.kind === 'after' }, T('O')), h('option', { value: 'at', selected: x.kind === 'at' }, T('Deň a čas'))),
    x.kind === 'after'
      ? h('span', { class: 'snzin' }, h('input', { type: 'number', min: 1, max: MAX_MINUTES, value: minutes(x), 'aria-label': T('Minút'),
          onchange: (e: Event) => { const v = Math.round(Number((e.target as HTMLInputElement).value)); if (v >= 1 && v <= MAX_MINUTES) set(i, { kind: 'after', minutes: v }); else render(); } }), T('min'))
      : h('span', { class: 'snzin' },
        h('select', { 'aria-label': T('Deň'), onchange: (e: Event) => set(i, { ...x, day: (e.target as HTMLSelectElement).value as SnoozeDay }) },
          SNOOZE_DAYS.map((d) => h('option', { value: d, selected: x.day === d }, DAY_NAMES[d]))),
        h('input', { type: 'time', value: x.time, 'aria-label': T('Čas'), onchange: (e: Event) => { const v = (e.target as HTMLInputElement).value; if (/^\d\d:\d\d$/.test(v)) set(i, { ...x, time: v }); } })),
    h('small', {}, presetLabel(x)),
    h('button', { class: 'ghost', title: T('Odobrať'), 'aria-label': T('Odobrať'), onclick: () => set(i, null) }, icon('close')));
  const list = p.presets.map(presetLabel).join(', ');
  return sk.section(T('Odložiť'),
    sk.more({ id: 'snooze-times', label: T`Časy na Ctrl+L a Ctrl+S: ${p.presets.length}`, note: list }, () => [
      h('p', {}, T('Ctrl+L odloží chat, Ctrl+S koncept s chatom. Chat počká v Odložených a vráti sa v čase, ktorý vyberieš. Na konci ponuky je Vlastný čas a Natrvalo.')),
      p.presets.map(row),
      p.presets.length < MAX_PRESETS ? h('button', { class: 'ghost', onclick: () => saveSnooze({ presets: [...p.presets, { kind: 'after', minutes: 60 }] }) }, icon('plus'), h('span', {}, T('Pridať čas'))) : null]));
}
/** Settings → Správy → Vzhľad a jazyk: how times read. */
export function timeFormatRow() {
  const p = snoozeNow();
  return sk.choice({ label: T('Čas'), value: p.timeFormat, options: (['24-hour', '12-hour', 'locale'] as const).map((f): [typeof f, string] => [f, fmtLabel(f)]), change: (f) => saveSnooze({ timeFormat: f }) });
}
/** The time a room is shown at once „Na chvíľu“ for its group (for search and lists that ask by room). */
export const roomTemp = (r: Room, now = Date.now()) => tempWork(now).find(([k]) => k === r.id)?.[1] || 0;
