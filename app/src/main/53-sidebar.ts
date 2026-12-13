import type { Entry, Overlay, Room } from '../types.ts';
import { T } from '../i18n.ts';
import { icon, type IconName } from '../icons.ts';
import { FOREVER, MAX_MINUTES, MAX_PRESETS, SNOOZE, SNOOZE_DAYS, minutesLabel, presetTime, type SnoozeDay, type SnoozePreset } from '../snooze.ts';
import { S, dayLabel, entryAvatar, entryOf, entryRooms, entryWorkPeople, h, hmDrafts, isNetGroup, listScroll, openOverlay, ownTime, putAccount, remindAt, render, resultRow, roomTitle, select, selKey, setTemp, setWorkMode, sidebarPrefs, snoozeNow, stashBox, tempWork, timeLabel, whenKeys } from './all.ts';
// ------------------------------------------------------------------ the side list like T3 Code's sidebar
// Karchi, 2026-12-13: „stashed funguje ako snoozed a ukazuje v T3 code v tom sidebare a človek to vie rozbaliť“. Above
// the inbox's rows stand three sections that open and close like T3's: „Na chvíľu“ (people or groups shown at once
// for a few hours), „Práca“ (when Settings → Správy puts it in a section of its own) and „Odložené“ (chats snoozed or
// stashed until a time, or for good). Each chat is in one place only: a section takes it out of the inbox's rows.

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
  const choices = snoozeChoices();
  const go = (ts: number | null) => {
    S.overlay = null;
    if (stash) { render(); if (r) stashBox(r, ts || FOREVER); } else remindAt(e, ts);
  };
  const own = ownTime(o, choices.length + 1, (ts) => go(ts), T('Odložiť'));
  const back = !stash && e?.remind ? e.remind : 0;
  o.flat = [...choices.map(({ ts }) => () => go(ts)), own.run, () => go(FOREVER), ...(back ? [() => go(null)] : [])];
  const keys = whenKeys(o, own.run);
  const n = choices.length;
  return [
    h('div', { class: 'rsec' }, stash ? T`Odložiť koncept: ${e?.title || ''}` : T`Odložiť chat: ${e?.title || ''}`),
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

// ---- „Na chvíľu“: a person or group whose messages show at once for a few hours, like work but only for a while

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
export const TEMP_HOURS = [1, 2, 4, 8];
export function openTemp(e: Entry | null | undefined) {
  if (!e || !tempKeys(e).length) return;
  hmDrafts.clear();
  openOverlay('chvila', { key: e.key });
}
export function tempView(o: Overlay & { custom?: string }) {
  const e = entryOf(o.key);
  const keys = tempKeys(e);
  const go = (ts: number | null) => { S.overlay = null; setTemp(keys, ts); };
  const midnight = (() => { const d = new Date(); d.setHours(24, 0, 0, 0); return d.getTime(); })();
  const choices: [string, number][] = [...TEMP_HOURS.map((n): [string, number] => [T`Na ${n} h`, Date.now() + n * 3600e3]), [T('Do polnoci'), midnight]];
  const own = ownTime(o, choices.length + 1, (ts) => go(ts), T('Ukázať'));
  const now = e ? tempUntil(e) : 0;
  o.flat = [...choices.map(([, ts]) => () => go(ts)), own.run, ...(now ? [() => go(null)] : [])];
  return [
    h('div', { class: 'rsec' }, T`Ukázať hneď, aj mimo okna: ${e?.title || ''}`),
    h('div', { class: 'results', ...listScroll(o), tabindex: -1, 'data-root': '__overlay', onkeydown: whenKeys(o, own.run) },
      choices.map(([label, ts], i) => resultRow(o, null, i, [h('kbd', { class: 'num' }, String(i + 1)), h('div', { class: 'rmeta' }, h('b', {}, label)), h('time', {}, T`do ${dayLabel(ts) === T('dnes') ? '' : `${dayLabel(ts)} `}${timeLabel(ts)}`)])),
      own.row,
      now ? resultRow(o, null, choices.length + 1, [h('kbd', { class: 'num' }, ''), h('div', { class: 'rmeta' }, h('b', {}, T('Skončiť teraz'))), h('time', {}, T`beží do ${timeLabel(now)}`)]) : null),
  ];
}

// ---- the sections

type SecId = 'chvila' | 'praca' | 'odlozene';
export type SideSections = { chvila: Entry[]; praca: Entry[]; odlozene: Entry[] };
const SEC_KEY = 'ep_side_open';
const SEC_DEFAULT: Record<SecId, boolean> = { chvila: true, praca: true, odlozene: false }; // T3 keeps Snoozed closed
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
/** Splits the inbox's chats into the sections and the rows under them: `mine` every chat of the networks shown,
 *  `pool` the inbox's (not archived), `listed` what its rows would show. Only the inbox has sections. */
export function splitSections(mine: Entry[], pool: Entry[], listed: Entry[]): { sections: SideSections; rows: Entry[] } {
  if (S.box !== 'inbox') return { sections: { chvila: [], praca: [], odlozene: [] }, rows: listed };
  const now = Date.now();
  const temps = tempWork(now).length ? mine.filter((e) => !e.room?.archiveOnly && tempUntil(e, now) > 0) : [];
  const taken = new Set(temps.map((e) => e.key));
  const away = mine.filter((e) => !taken.has(e.key) && e.snoozed && (e.remind || 0) > now);
  for (const e of away) taken.add(e.key);
  // „Práca“ as a section lists each work chat of the inbox, read or not, as T3 lists a project's threads.
  const work = sidebarPrefs().work === 'section' ? pool.filter((e) => e.work && !taken.has(e.key)) : [];
  for (const e of work) taken.add(e.key);
  away.sort((a, b) => (a.remind || 0) - (b.remind || 0) || b.last - a.last);
  temps.sort((a, b) => tempUntil(a, now) - tempUntil(b, now) || b.last - a.last);
  return { sections: { chvila: temps, praca: work, odlozene: away }, rows: listed.filter((e) => !taken.has(e.key)) };
}
/** The order ↑ ↓ and Ctrl+1…9 go through: the open sections' chats, then the inbox's rows. */
export const sideOrder = (s: SideSections, rows: Entry[]) => [
  ...(sectionOpen('chvila') ? s.chvila : []), ...(sectionOpen('praca') ? s.praca : []), ...(sectionOpen('odlozene') ? s.odlozene : []), ...rows];

/** One chat in a section: a small picture, its name and on the right what the section says about it. */
function secRow(e: Entry, when: string, title: string) {
  return h('button', {
    class: `srow${selKey() === e.key ? ' sel' : ''}${e.unread ? ' unread' : ''}`, 'data-key': `sec:${e.key}`, title,
    onclick: () => select(e.key),
    oncontextmenu: (ev: MouseEvent) => { ev.preventDefault(); S.overlay = { kind: 'menu', key: e.key, x: ev.clientX, y: ev.clientY }; render(); },
  }, entryAvatar(e), h('span', { class: 'sname' }, e.title), h('time', {}, when));
}
function section(id: SecId, glyph: IconName, label: string, list: Entry[], note: string, rows: () => HTMLElement[]) {
  if (!list.length) return [];
  const open = sectionOpen(id);
  return [
    h('button', { class: `sidesec${open ? ' open' : ''}`, 'data-key': `sec-head:${id}`, 'aria-expanded': String(open), onclick: () => toggleSection(id) },
      h('span', { class: 'chev' }, icon('chevron-right')), icon(glyph), h('b', {}, label), h('span', { class: 'n' }, String(list.length)), note && !open ? h('small', {}, note) : null),
    ...(open ? rows() : []),
  ];
}
/** The sections over the inbox's rows, drawn whole (they are short). */
export function sideSectionsView(s: SideSections) {
  const now = Date.now();
  const soonest = s.chvila.length ? tempUntil(s.chvila[0]!, now) : 0;
  return [
    ...section('chvila', 'eye', T('Na chvíľu'), s.chvila, soonest ? T`do ${timeLabel(soonest)}` : '',
      () => s.chvila.map((e) => secRow(e, T`do ${timeLabel(tempUntil(e, now))}`, T('Ukazuje sa hneď, aj mimo okna na čítanie')))),
    ...section('praca', 'briefcase', T('Práca'), s.praca, '',
      () => s.praca.map((e) => secRow(e, e.count > 1 ? String(e.count) : e.unread ? '•' : '', T('Práca: čo napíše, sa ukáže hneď')))),
    ...section('odlozene', 'alarm-clock', T('Odložené'), s.odlozene, '',
      () => s.odlozene.map((e) => { const when = e.remind ? snoozeWhen(e.remind) : T('natrvalo'); return secRow(e, when, T`Vráti sa do inboxu: ${when}`); })),
  ];
}

// ---- Settings → Správy: „Odložiť“ presets, the clock, and where „Práca“ shows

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
  return [
    h('h3', {}, T('Odložiť')),
    h('p', { class: 'hint' }, T('Ctrl+L odloží chat, Ctrl+S koncept s chatom. Chat počká v sekcii Odložené a vráti sa do inboxu v čase, ktorý vyberieš. Na konci ponuky je Vlastný čas a Natrvalo.')),
    p.presets.map(row),
    p.presets.length < MAX_PRESETS ? h('button', { class: 'ghost', onclick: () => saveSnooze({ presets: [...p.presets, { kind: 'after', minutes: 60 }] }) }, icon('plus'), h('span', {}, T('Pridať čas'))) : null,
    h('h3', {}, T('Čas')),
    h('div', { class: 'seg', role: 'radiogroup', 'aria-label': T('Čas') }, (['24-hour', '12-hour', 'locale'] as const).map((f) =>
      h('button', { type: 'button', role: 'radio', 'aria-checked': String(p.timeFormat === f), class: p.timeFormat === f ? 'on' : '', onclick: () => saveSnooze({ timeFormat: f }) }, fmtLabel(f)))),
  ];
}
export function workModeSetting() {
  const mode = sidebarPrefs().work;
  const modes: [typeof mode, string][] = [['section', T('Vlastná sekcia')], ['inbox', T('V inboxe')], ['off', T('Vypnutá')]];
  return [
    h('div', { class: 'seg', role: 'radiogroup', 'aria-label': T('Kde je Práca') }, modes.map(([id, label]) =>
      h('button', { type: 'button', role: 'radio', 'aria-checked': String(mode === id), class: mode === id ? 'on' : '', onclick: () => setWorkMode(id) }, label))),
    h('p', { class: 'hint' }, mode === 'section' ? T('Chaty Práce sú v bočnom paneli v sekcii Práca, ktorú rozbalíš a zbalíš ako v T3.')
      : mode === 'inbox' ? T('Chaty Práce sú v inboxe medzi ostatnými so značkou práca.')
        : T('Práca nič neukazuje mimo okna na čítanie a sekcia nie je. Značky ostanú uložené na neskôr.')),
  ];
}
/** The time a room is shown at once „Na chvíľu“ for its group (for search and lists that ask by room). */
export const roomTemp = (r: Room, now = Date.now()) => tempWork(now).find(([k]) => k === r.id)?.[1] || 0;
