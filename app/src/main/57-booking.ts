import { T } from '../i18n.ts';
import * as Cal from '../calendar.ts';
import { icon } from '../icons.ts';
import type { MeetMode } from '../meet-mode.ts';
import type { CallError, Child } from '../types.ts';
import { renderSoon, sk, LINKS, S, cal, calWritable, call, dayLabel, h, prov, readJson, render, setCalDoc, timeLabel } from './all.ts';
// ------------------------------------------------------------------ booking links (Weft's own cal.com)

/* Settings → Kalendár → Rezervácie: links that let anyone pick a free time in Karchi's calendar (server/calendar/
 * booking.ts keeps them, and serves the visitor's page /_calendar/book/<slug> through the guests' public address).
 * A request that waits shows in the calendar as a dashed event „? Káva: Eva“ (a calendar of its own, read only) and in
 * Settings; Potvrdiť puts it into the calendar, for a video call with „Teams stretnutie“ first a Teams meeting through
 * the Teams bridge (POST /meeting, Microsoft sends its invitation to the visitor's address), Odmietnuť lets the time go.
 * A new request rings like a calendar reminder while Weft runs. Ways of meeting, everywhere in the calendar:
 * MEET_LABELS. */

type BookType = {
  id: string; slug: string; title: string; minutes: number; mode: MeetMode; place: string; note: string; days: number[]; from: string; to: string;
  notice: number; horizon: number; buffer: number; confirm: boolean; teams: boolean; cal: string; off: boolean;
};
type BookRequest = {
  id: string; type: string; title: string; start: string; end: string; name: string; contact: string; note: string; mode: MeetMode;
  state: 'pending' | 'confirmed' | 'declined' | 'cancelled'; created: string; joinUrl?: string;
};
type BookView = { base: string; types: BookType[]; requests: BookRequest[]; version?: string; doc?: Cal.CalDoc };
type BookDraft = Omit<BookType, 'id' | 'slug'> & { id?: string };

export const MEET_LABELS: Record<MeetMode, string> = { video: T('Videohovor'), call: T('Hovor'), inperson: T('Osobne') };
export const MEET_ICONS: Record<MeetMode, 'video' | 'phone' | 'users'> = { video: 'video', call: 'phone', inperson: 'users' };
export const BOOK_CAL = 'rezervacie-cakaju';
const WEEK = [T('Po'), T('Ut'), T('St'), T('Št'), T('Pi'), T('So'), T('Ne')];

export const book: { data: BookView | null; error: string; draft: BookDraft | null; busy: string | null; copied: string | null; absent: boolean } =
  { data: null, error: '', draft: null, busy: null, copied: null, absent: false };

const seenKey = () => `ep_book_seen:${S.userId}`;

export async function loadBooking() {
  if (S.offline || book.absent) return;
  try {
    const res = await call<BookView>('GET', '/booking', undefined, '/_calendar', AbortSignal.timeout(15000));
    const before = book.data;
    const changed = !!book.error || JSON.stringify(res) !== JSON.stringify(before); // asked every two minutes, seldom new
    book.data = res;
    book.error = '';
    bookRing(before);
    if (changed) renderSoon();
  } catch (err) {
    const e = err as CallError;
    if (e.status === 404) book.absent = true; // a calendar service from before booking links
    else book.error = e.message;
  }
}
setInterval(() => { if (cal.loaded && !document.hidden) void loadBooking(); }, 120000);

/** A request that came since the last look rings once per device (the calendar's reminders' permission). */
function bookRing(before: BookView | null) {
  const seen = new Set(readJson<string[]>(seenKey(), []));
  const fresh = (book.data?.requests || []).filter((r) => r.state === 'pending' && !seen.has(r.id));
  if (!fresh.length) return;
  localStorage.setItem(seenKey(), JSON.stringify([...seen, ...fresh.map((r) => r.id)].slice(-300)));
  // The first look of a device counts what waits as seen: it is in Settings and the calendar, not news.
  if (!before || !('Notification' in window) || Notification.permission !== 'granted') return;
  for (const r of fresh) {
    try {
      const n = new Notification(T`Nová rezervácia: ${r.name}`, { body: `${r.title} · ${dayLabel(Date.parse(r.start))} ${timeLabel(Date.parse(r.start))}`, tag: `weft-book:${r.id}`, icon: '/icon.svg' });
      n.onclick = () => { n.close(); window.focus(); bookShowDay(r); };
    } catch { /* a browser that notifies only from its service worker: Settings and the calendar show it */ }
  }
}

function bookShowDay(r: BookRequest) {
  S.panel = 'calendar'; S.overlay = null; S.menu = false;
  cal.cursor = Cal.startOfDay(Date.parse(r.start));
  render();
}

/** The requests that wait, as a calendar of their own laid beside the file's (never saved, never writable). */
export function bookingCalendar(): Cal.Cal | null {
  const pending = (book.data?.requests || []).filter((r) => r.state === 'pending');
  if (!pending.length) return null;
  return {
    id: BOOK_CAL, name: T('Rezervácie čakajú'), color: '#c9a26b', visible: true,
    events: pending.map((r) => ({ uid: `${r.id}@rezervacie`, title: `? ${r.title}: ${r.name}`, start: r.start, end: r.end, allDay: false,
      location: r.contact, notes: r.note, mode: r.mode, booking: r.id } as Cal.CalEvent)),
  } as Cal.Cal;
}
export const bookingOf = (id: unknown) => (book.data?.requests || []).find((r) => r.id === id) || null;

/** A Teams meeting with a link in the first Teams account's calendar; Microsoft invites `attendees` (addresses). */
export async function teamsMeeting(subject: string, start: number, end: number, attendees = '') {
  const app = LINKS.find((a) => a.id === 'teams')!;
  const login = S.links.teams?.[0];
  if (!login) throw new Error(T('Vo Wefte nie je pripojený Teams.'));
  const utc = (ms: number) => new Date(ms).toISOString().replace(/\.\d+Z$/, 'Z');
  const made = await prov<{ joinUrl?: string; webLink?: string }>(app, 'POST', `/meeting/${encodeURIComponent(login.id)}`, { subject, start: utc(start), end: utc(end), attendees, online: true });
  return made.joinUrl || '';
}
export const teamsConnected = () => !!S.links.teams?.length;

/** Potvrdiť or Odmietnuť a request that waits. */
export async function bookAnswer(id: string, accept: boolean) {
  const r = bookingOf(id);
  if (!r || book.busy) return;
  const t = book.data!.types.find((x) => x.id === r.type);
  book.busy = id;
  render();
  try {
    let joinUrl = '';
    if (accept && t?.teams && r.mode === 'video') {
      try {
        joinUrl = await teamsMeeting(`${r.title}: ${r.name}`, Date.parse(r.start), Date.parse(r.end), /@/.test(r.contact) ? r.contact : '');
      } catch (e) {
        if (!confirm(T`Teams stretnutie nevzniklo: ${(e as Error).message}\n\nPotvrdiť bez Teams?`)) return;
      }
    }
    const send = (force: boolean) => call<BookView>('POST', '/booking', { op: 'answer', id, accept, joinUrl: joinUrl || undefined, force }, '/_calendar');
    let res: BookView;
    try {
      res = await send(false);
    } catch (e) {
      if ((e as CallError).status !== 409 || !/no longer free/.test((e as CallError).message) || !confirm(T('Ten čas je medzitým v kalendári obsadený. Potvrdiť aj tak?'))) throw e;
      res = await send(true);
    }
    book.data = res;
    if (res.doc) setCalDoc({ version: res.version!, doc: res.doc as never });
  } catch (e) {
    alert(T`Nepodarilo sa: ${(e as Error).message}`);
  } finally {
    book.busy = null;
    render();
  }
}

async function bookEdit(body: Record<string, unknown>) {
  try {
    book.data = await call<BookView>('POST', '/booking', body, '/_calendar');
    return true;
  } catch (e) {
    alert(T`Nepodarilo sa: ${(e as Error).message}`);
    return false;
  } finally {
    render();
  }
}

export const bookLink = (t: BookType) => `${book.data?.base || location.origin}/_calendar/book/${t.slug}`;
async function bookCopy(t: BookType) {
  try { await navigator.clipboard.writeText(bookLink(t)); book.copied = t.id; render(); setTimeout(() => { book.copied = null; render(); }, 2000); }
  catch { prompt(T('Odkaz na rezerváciu:'), bookLink(t)); }
}

const daysText = (days: number[]) => {
  const d = [...days].sort();
  const run = d.length > 2 && d.every((x, i) => i === 0 || x === d[i - 1]! + 1);
  return run ? `${WEEK[d[0]! - 1]}–${WEEK[d.at(-1)! - 1]}` : d.map((x) => WEEK[x - 1]).join(', ');
};
const typeNote = (t: BookType) => [`${t.minutes} min`, MEET_LABELS[t.mode], `${daysText(t.days)} ${t.from}–${t.to}`, t.teams ? 'Teams' : '', t.confirm ? '' : T('bez potvrdenia')].filter(Boolean).join(' · ');
const NEW: BookDraft = { title: '', minutes: 30, mode: 'video', place: '', note: '', days: [1, 2, 3, 4, 5], from: '09:00', to: '17:00', notice: 12, horizon: 21, buffer: 10, confirm: true, teams: false, cal: '', off: false };

/** Settings → Kalendár → Rezervácie. */
export function bookingSettings(): Child {
  if (book.absent) return null;
  if (!book.data) {
    if (!book.error && cal.loaded) void loadBooking();
    return sk.section(T('Rezervácie'), sk.row({ label: T('Rezervácie'), note: book.error || T('Načítavam…') }));
  }
  const pending = book.data.requests.filter((r) => r.state === 'pending').sort((a, b) => Date.parse(a.start) - Date.parse(b.start));
  const later = book.data.requests.filter((r) => r.state === 'confirmed' && Date.parse(r.end) > Date.now()).sort((a, b) => Date.parse(a.start) - Date.parse(b.start));
  const when = (r: BookRequest) => `${dayLabel(Date.parse(r.start))} ${timeLabel(Date.parse(r.start))}–${timeLabel(Date.parse(r.end))}`;
  const busy = (id: string) => book.busy === id;
  const draft = book.draft;
  return [
    sk.section(T('Rezervácie'),
      pending.map((r) => sk.row({ key: `req:${r.id}`, cls: 'bookreq', label: `${r.name} · ${r.title}`, note: [when(r), r.contact, r.note.length > 60 ? `${r.note.slice(0, 60)}…` : r.note].filter(Boolean).join(' · '),
        lead: icon(MEET_ICONS[r.mode]),
        control: [h('button', { type: 'button', class: 'primary', disabled: busy(r.id), 'data-focus': `book-yes:${r.id}`, onclick: () => bookAnswer(r.id, true) }, busy(r.id) ? T('Potvrdzujem…') : T('Potvrdiť')),
          h('button', { type: 'button', class: 'ghost', disabled: busy(r.id), 'data-focus': `book-no:${r.id}`, onclick: () => bookAnswer(r.id, false) }, T('Odmietnuť'))] })),
      sk.list('book-types', book.data.types.map((t) => sk.row({ key: `type:${t.id}`, cls: 'booktype', label: t.title, note: t.off ? T('vypnutý odkaz') : typeNote(t), lead: icon(MEET_ICONS[t.mode]),
        control: [
          h('button', { type: 'button', class: 'ghost', disabled: t.off, 'data-focus': `book-copy:${t.id}`, onclick: () => bookCopy(t) }, book.copied === t.id ? T('Skopírované') : T('Kopírovať odkaz')),
          h('button', { type: 'button', class: 'ghost', 'aria-expanded': String(draft?.id === t.id), 'data-focus': `book-edit:${t.id}`, onclick: () => { book.draft = draft?.id === t.id ? null : { ...t }; render(); } }, T('Upraviť')),
          sk.switch(!t.off, (on) => bookEdit({ op: 'puttype', type: { ...t, off: !on } }), { 'aria-label': T`Odkaz ${t.title} zapnutý`, 'data-focus': `book-on:${t.id}` })] }))),
      draft?.id ? h('div', { class: 'set-sub', 'data-key': `book-edit-${draft.id}` }, bookEditor(draft)) : null,
      sk.more({ id: 'book-add', label: T('Nový rezervačný odkaz'), note: T('Ako cal.com: človek si vyberie voľný čas v tvojom kalendári.') }, () => {
        if (book.draft?.id) return h('p', {}, T('Najprv dokonči úpravu odkazu vyššie.'));
        book.draft ??= { ...NEW, days: [...NEW.days] };
        return bookEditor(book.draft);
      })),
    later.length ? sk.section(T('Rezervované'), sk.list('book-later', later.map((r) => sk.row({ key: `later:${r.id}`, label: `${r.name} · ${r.title}`, note: [when(r), r.contact].join(' · '), lead: icon(MEET_ICONS[r.mode]) })))) : null,
    sk.foot(T('Návštevník vidí len voľné časy, nie čo je v kalendári. Obsadzuje každá udalosť s časom, aj rozvrh; celodenné a odpadnuté hodiny nie.')),
  ];
}

/** One link's settings (a new one, or one opened by Upraviť); nothing is saved before Uložiť. */
function bookEditor(d: BookDraft): Child {
  const set = <K extends keyof BookDraft>(k: K, v: BookDraft[K]) => { (d as Record<string, unknown>)[k] = v; render(); };
  const select = (k: 'minutes' | 'notice' | 'horizon' | 'buffer', label: string, options: [number, string][]) =>
    sk.row({ label, control: h('select', { 'aria-label': label, 'data-focus': `book-${k}`, onchange: (e: Event) => set(k, Number((e.currentTarget as HTMLSelectElement).value)) },
      options.map(([v, l]) => h('option', { value: String(v), selected: d[k] === v }, l))) });
  const text = (k: 'title' | 'place' | 'note' | 'from' | 'to', label: string, attrs: Record<string, unknown> = {}) =>
    sk.row({ label, control: h('input', { value: d[k], 'aria-label': label, 'data-focus': `book-${k}`, oninput: (e: Event) => { (d as Record<string, unknown>)[k] = (e.currentTarget as HTMLInputElement).value; }, ...attrs }) });
  const cals = calWritable();
  const save = async () => {
    if (!d.title.trim()) return alert(T('Zadaj názov.'));
    if (await bookEdit({ op: 'puttype', type: d })) book.draft = null;
  };
  return h('form', { class: 'bookedit', onsubmit: (e: Event) => { e.preventDefault(); void save(); } },
    text('title', T('Názov'), { placeholder: T('Konzultácia'), required: true, maxlength: 80 }),
    sk.choice({ label: T('Spôsob'), value: d.mode, options: (['video', 'call', 'inperson'] as MeetMode[]).map((m): [MeetMode, string] => [m, MEET_LABELS[m]]), change: (m) => set('mode', m) }),
    d.mode === 'inperson' ? text('place', T('Miesto'), { placeholder: T('Kaviareň, adresa…'), maxlength: 200 }) : null,
    select('minutes', T('Dĺžka'), [15, 20, 30, 45, 60, 90, 120].map((m) => [m, `${m} min`])),
    sk.row({ label: T('Dni'), control: h('div', { class: 'seg', role: 'group', 'aria-label': T('Dni') }, WEEK.map((w, i) => h('button', { type: 'button', class: d.days.includes(i + 1) ? 'on' : '', 'aria-pressed': String(d.days.includes(i + 1)),
      onclick: () => set('days', d.days.includes(i + 1) ? d.days.filter((x) => x !== i + 1) : [...d.days, i + 1]) }, w))) }),
    text('from', T('Od'), { pattern: '[0-2][0-9]:[0-5][0-9]', placeholder: '09:00', maxlength: 5 }),
    text('to', T('Do'), { pattern: '[0-2][0-9]:[0-5][0-9]', placeholder: '17:00', maxlength: 5 }),
    select('notice', T('Najskôr o'), [[0, T('hneď')], [1, T('1 hodinu')], [2, T('2 hodiny')], [4, T('4 hodiny')], [12, T('12 hodín')], [24, T('deň')], [48, T('2 dni')]]),
    select('horizon', T('Najďalej o'), [[7, T('týždeň')], [14, T('2 týždne')], [21, T('3 týždne')], [30, T('mesiac')], [60, T('2 mesiace')]]),
    select('buffer', T('Voľno okolo'), [[0, T('nič')], [5, '5 min'], [10, '10 min'], [15, '15 min'], [30, '30 min']]),
    sk.toggle({ label: T('Potvrdzujem sám'), note: T('Vypnuté zapíše rezerváciu hneď.'), on: d.confirm, change: (on) => set('confirm', on) }),
    d.mode === 'video' ? sk.toggle({ label: T('Teams stretnutie'), note: !d.confirm ? T('Len s potvrdzovaním: vznikne pri Potvrdiť.') : teamsConnected() ? T('Pri Potvrdiť vytvorí Teams stretnutie s odkazom a pozvánkou.') : T('Vo Wefte nie je pripojený Teams.'),
      on: d.teams && d.confirm, disabled: !d.confirm, change: (on) => set('teams', on) }) : null,
    sk.row({ label: T('Kalendár'), control: h('select', { 'aria-label': T('Kalendár'), 'data-focus': 'book-cal', onchange: (e: Event) => set('cal', (e.currentTarget as HTMLSelectElement).value) },
      h('option', { value: '', selected: !cals.some((c) => c.id === d.cal) }, T('Rezervácie (nový kalendár)')),
      cals.map((c) => h('option', { value: c.id, selected: c.id === d.cal }, c.name))) }),
    sk.row({ label: T('Popis pre návštevníka'), control: h('textarea', { value: d.note, rows: 2, maxlength: 600, 'aria-label': T('Popis pre návštevníka'), oninput: (e: Event) => { d.note = (e.currentTarget as HTMLTextAreaElement).value; } }) }),
    h('div', { class: 'row' },
      h('button', { type: 'submit', class: 'primary', 'data-focus': 'book-save' }, T('Uložiť')),
      d.id ? h('button', { type: 'button', class: 'ghost danger', onclick: async () => { if (confirm(T`Zmazať odkaz „${d.title}“? Kto ho má, už si nič nerezervuje.`) && await bookEdit({ op: 'deltype', id: d.id })) book.draft = null; } }, T('Zmazať')) : null,
      h('button', { type: 'button', class: 'ghost', onclick: () => { book.draft = null; render(); } }, T('Zrušiť'))));
}
