import { T } from '../i18n.ts';
import * as Cal from '../calendar.ts';
import { icon } from '../icons.ts';
import type { IconName } from '../icons.ts';
import { msRecurrence, msTime, msZone } from '../ms-calendar.ts';
import type { CallError, Child } from '../types.ts';
import { sk, LINKS, S, cal, calDate, calKeepFocus, calRemindCheck, calRemindOn, calRuleOf, calSetShown, calShown, h, kvDo, prov, refresh, render } from './all.ts';
// ------------------------------------------------------------------ the Outlook and Teams calendar

/* Microsoft's calendar (Outlook and Teams show the same one) laid beside the file's calendars, the way booking requests
 * are: never saved into Weft's own calendar. The Microsoft bridge reads it live (GET /calendar: every calendar of each
 * account, also those colleagues shared) and each change goes straight there (POST /calendar), so Outlook, Teams and
 * Weft always say the same. Microsoft itself writes to the people invited. A device keeps the last copy for offline
 * reading; changes need the network. Until the account may read calendars (an admin's consent) Settings → Kalendár
 * says so, and the calendar comes by itself once it may. */

export const MS_CAL = 'ms:';
const MS_EVERY = 2 * Cal.MS_MINUTE;
type MsPerson = { name: string; address: string; answer?: string };
/** An event as the bridge answers it: days without a time for a whole-day one, else UTC. */
export type MsEvent = {
  id: string; title: string; start: string; end: string; allDay: boolean; location: string; notes: string; reminder: number | null; online: boolean;
  joinUrl: string; webLink: string; organizer: MsPerson; isOrganizer: boolean; attendees: MsPerson[]; answer: string; series: string; cancelled: boolean; showAs: string;
};
type MsCalendar = { id: string; name: string; color: string; canEdit: boolean; isDefault: boolean; owner: string | null; mine: boolean; error?: string; events: MsEvent[] };
type MsAccount = { product: 'teams' | 'outlook'; login: string; name: string; errcode?: string; error?: string; calendars: MsCalendar[] };
type MsKept = { user: string; from: number; to: number; at: number; accounts: MsAccount[] };
type MsPlace = { a: MsAccount; c: MsCalendar };
/** What the event editor's draft says that an Outlook event needs (CalEdit). */
type MsDraft = { isNew?: boolean; cal: string; from?: string; uid: string; at?: number; title: string; allDay: boolean; location: string; notes: string; alarm: string; people?: string; teams?: boolean };

export const msCal: { kept: MsKept | null; busy: boolean; failedAt: number; absent: boolean; writes: number; built: { kept: MsKept | null; doc: unknown; seq: number; list: Cal.Cal[] } | null; answering: string } =
  { kept: null, busy: false, failedAt: 0, absent: false, writes: 0, built: null, answering: '' };

export const isMsCal = (id: string | undefined | null) => !!id?.startsWith(MS_CAL);
const placeId = (a: MsAccount, c: MsCalendar) => `${MS_CAL}${a.product}:${a.login}:${c.id}`;
const places = (): MsPlace[] => (msCal.kept?.accounts || []).flatMap((a) => a.calendars.map((c) => ({ a, c })));
const placeOf = (id: string | undefined) => places().find(({ a, c }) => placeId(a, c) === id) || null;
export const msEventOf = (ev: Cal.CalEvent): MsEvent | null => (ev.ms as MsEvent | undefined) || null;
/** Karchi may change it: a calendar he may write to, and a meeting that calendar's owner called. */
export const msEditable = (calId: string, ev: Cal.CalEvent) => !!placeOf(calId)?.c.canEdit && !!msEventOf(ev)?.isOrganizer;
const invited = (e: MsEvent | null) => !!e?.isOrganizer && e.attendees.length > 0;
/** An invitation in his own calendar he has not answered: drawn dashed like a booking request. */
export const msWaits = (calId: string, ev: Cal.CalEvent) => { const e = msEventOf(ev); return !!e && !e.isOrganizer && !e.cancelled && ['', 'none', 'notResponded'].includes(e.answer) && !!placeOf(calId)?.c.mine; };

const nameOf = ({ a, c }: MsPlace) => {
  if (!c.mine) return c.owner && !c.name.includes(c.owner) ? `${c.name} (${c.owner})` : c.name;
  if (!c.isDefault) return c.name;
  return msCal.kept!.accounts.length > 1 ? T`Teams kalendár · ${a.name}` : T('Teams kalendár');
};
const colorOf = (c: MsCalendar, n: number) => (Cal.isHexColor(c.color) ? c.color.toLowerCase() : c.isDefault ? '#8fa3d9' : Cal.CALENDAR_PALETTE[n % Cal.CALENDAR_PALETTE.length]!);
const eventOf = (e: MsEvent): Cal.CalEvent => ({
  uid: e.id, title: e.title || T('Bez názvu'), allDay: e.allDay, rrule: null, exdates: [], location: e.location, notes: e.notes, description: e.notes,
  start: e.allDay ? calDate(e.start).toISOString() : e.start, end: e.allDay ? calDate(e.end).toISOString() : e.end,
  alarmMinutes: e.reminder ?? '', joinUrl: e.joinUrl, ms: e,
});

/** The Microsoft calendars as calendars of the file's shape. A Teams meeting Weft made for an event of its own calendar
 *  („Vytvoriť Teams stretnutie“, a confirmed booking) is already drawn there, so it is not drawn twice. */
export function msCalendars(): Cal.Cal[] {
  if (!msCal.kept) return [];
  const b = msCal.built;
  if (b && b.kept === msCal.kept && b.doc === cal.doc && b.seq === cal.seq) return b.list;
  const own = new Set((cal.doc?.calendars || []).flatMap((c) => c.events.flatMap((e) => [e.joinUrl, e.location])).filter(Boolean));
  const list = places().map((p, n): Cal.Cal => ({ id: placeId(p.a, p.c), name: nameOf(p), color: colorOf(p.c, n), visible: true, autoAccent: false,
    events: p.c.events.filter((e) => !e.joinUrl || !own.has(e.joinUrl)).map(eventOf) }));
  msCal.built = { kept: msCal.kept, doc: cal.doc, seq: cal.seq, list };
  return list;
}
export const msWritable = () => { const ids = new Set(places().filter(({ c }) => c.canEdit).map(({ a, c }) => placeId(a, c))); return msCalendars().filter((c) => ids.has(c.id)); };

// ---- reading

/** Either product answers for both. Which accounts are connected is asked only a while after the start (`S.links`), so
 *  until then the bridge says it itself; once it is known that there are none, nobody asks. */
const msApp = () => LINKS.find((a) => (a.id === 'teams' || a.id === 'outlook') && !S.linksAbsent.has(a.id) && S.links[a.id]?.length !== 0);
/** The days to have: a month back and a hundred days ahead (reminders, search), and the ones on screen. */
function msWanted() {
  const now = Date.now(), at = cal.cursor, year = cal.view === 'year';
  return { from: Math.min(+Cal.addDays(now, -31), year ? +new Date(at.getFullYear(), 0, 1) : +Cal.addDays(at, -45)),
    to: Math.max(+Cal.addDays(now, 100), year ? +new Date(at.getFullYear() + 1, 0, 1) : +Cal.addDays(at, 60)) };
}
function msTook(kept: MsKept | null) {
  msCal.kept = kept;
  cal.seq++; // what is counted from the calendars (search, „už je v kalendári“) is counted again
}
const msKeep = () => { if (msCal.kept) kvDo('readwrite', (st) => st.put(msCal.kept, 'ms-calendar')).catch(() => {}); };

export async function msLoadKept() {
  if (msCal.kept) return;
  const kept = await kvDo<MsKept | undefined>('readonly', (st) => st.get('ms-calendar')).catch(() => undefined);
  if (kept?.user === S.userId && !msCal.kept) { msTook({ ...kept, at: 0 }); refresh(); }
}
/** Reads the calendar when what is here is old or lacks days in sight. */
export async function msEnsure(force = false) {
  const app = msApp();
  if (!app || !S.token || S.offline || msCal.busy || msCal.absent) return;
  if (!force && Date.now() - msCal.failedAt < 30_000) return;
  const want = msWanted(), have = msCal.kept;
  if (!force && have && have.from <= want.from && have.to >= want.to && Date.now() - have.at < MS_EVERY) return;
  const from = Cal.startOfDay(Cal.addDays(want.from, -31)), to = Cal.startOfDay(Cal.addDays(want.to, 62));
  const token = S.token, writes = msCal.writes;
  const utc = (d: Date) => d.toISOString().replace(/\.\d+Z$/, 'Z');
  msCal.busy = true;
  try {
    const res = await prov<{ accounts?: MsAccount[] }>(app, 'GET', `/calendar?from=${encodeURIComponent(utc(from))}&to=${encodeURIComponent(utc(to))}`);
    if (token !== S.token) return;
    if (!res.accounts) msCal.absent = true;
    else if (writes === msCal.writes) { // an answer from before a change made here is read again below
      // What Microsoft did not give this time (busy, a slow calendar) stays as it was; a missing permission does not.
      const before = msCal.kept;
      const same = before && before.from <= +from && before.to >= +to;
      const accounts = res.accounts.map((a) => {
        const old = before?.accounts.find((x) => x.product === a.product && x.login === a.login);
        if (a.error && same && old && !/CONSENT|DENIED|CREDENTIALS/.test(a.errcode || '')) return { ...old, error: a.error };
        return { ...a, calendars: a.calendars.map((c) => (c.error && same && old?.calendars.find((x) => x.id === c.id)) || c) };
      });
      const kept = { user: S.userId as string, from: +from, to: +to, at: Date.now(), accounts };
      const changed = !before || before.from !== kept.from || before.to !== kept.to || JSON.stringify(before.accounts) !== JSON.stringify(accounts);
      if (changed) { msTook(kept); msKeep(); calRemindCheck(); refresh(); } else before.at = kept.at;
      msCal.failedAt = 0;
    }
  } catch (err) {
    const { status } = err as CallError;
    if (token !== S.token) return;
    msCal.failedAt = Date.now();
    if (status === 404) msCal.absent = true; // a bridge from before the calendar
    else if (status === 403 && msCal.kept) { msTook(null); kvDo('readwrite', (st) => st.delete('ms-calendar')).catch(() => {}); refresh(); } // turned off in Settings
  } finally {
    msCal.busy = false;
  }
  if (writes !== msCal.writes) void msEnsure(true);
}
setInterval(() => { if (cal.loaded && (!document.hidden || calRemindOn())) void msEnsure(); }, MS_EVERY);
document.addEventListener('visibilitychange', () => { if (!document.hidden && cal.loaded) void msEnsure(); });
export function msForget() { Object.assign(msCal, { kept: null, built: null, failedAt: 0, absent: false, answering: '' }); }

// ---- changing

async function msOp(p: MsPlace, op: string, more: Record<string, unknown>) {
  const app = msApp();
  if (!app || S.offline) throw new Error(T('Teams kalendár sa mení len online.'));
  msCal.writes++;
  try {
    return await prov<{ event?: MsEvent }>(app, 'POST', '/calendar', { op, product: p.a.product, login: p.a.login, calendar: p.c.id, ...more });
  } finally { msCal.writes++; }
}
/** Shows a change at once; the next reading confirms it. */
function msPut(calId: string, id: string | null, event: MsEvent | null) {
  const swap = (c: MsCalendar): MsCalendar => ({ ...c, events: [...c.events.filter((e) => e.id !== id && e.id !== event?.id && !(id && !event && e.series === id)), ...(event ? [event] : [])] });
  const k = msCal.kept;
  if (k) msTook({ ...k, accounts: k.accounts.map((a) => ({ ...a, calendars: a.calendars.map((c) => (placeId(a, c) === calId ? swap(c) : c)) })) });
  render();
  void msEnsure(true);
}
export const msPeople = (ev: Cal.CalEvent) => (msEventOf(ev)?.attendees || []).map((p) => p.address).filter(Boolean).join(', ');
const findEvent = (calId: string | undefined, uid: string) => msCalendars().find((c) => c.id === calId)?.events.find((e) => e.uid === uid);

/** What the editor changed on an event, in the bridge's words; {} when nothing. */
function msChanges(ed: MsDraft, old: Cal.CalEvent, start: Date, end: Date) {
  const out: Record<string, unknown> = {};
  if (ed.title.trim() !== old.title) out.title = ed.title.trim();
  if (+start !== Date.parse(old.start) || +end !== Date.parse(old.end) || ed.allDay !== !!old.allDay) Object.assign(out, { start: msTime(start), end: msTime(end), zone: msZone(), allDay: ed.allDay });
  if (ed.location.trim() !== (old.location || '')) out.location = ed.location.trim();
  if (ed.notes !== (old.notes || '') && !msEventOf(old)?.online) out.notes = ed.notes;
  const reminder = ed.alarm === '' ? null : +ed.alarm;
  if (reminder !== (msEventOf(old)?.reminder ?? null)) out.reminder = reminder;
  if ((ed.people || '').trim() !== msPeople(old)) out.attendees = (ed.people || '').trim();
  return out;
}
/** Whether the draft moves an event to another time: of a series that can only be this one occurrence. */
export function msMoves(ed: MsDraft, start: Date, end: Date) {
  const old = findEvent(ed.from, ed.uid);
  return !!old && 'start' in msChanges(ed, old, start, end);
}
/** Uložiť of the editor for an Outlook event; throws what to say when it did not go. */
export async function msSave(ed: MsDraft, start: Date, end: Date, scope: 'one' | 'following' | 'all' | null) {
  const p = placeOf(ed.cal);
  if (!p) throw new Error(T('Teams kalendár sa ešte nenačítal, skús to o chvíľu.'));
  if (ed.isNew) {
    const recurrence = msRecurrence(calRuleOf(ed as never, start), start);
    const { event } = await msOp(p, 'create', { event: { uid: ed.uid, title: ed.title.trim(), start: msTime(start), end: msTime(end), zone: msZone(), allDay: ed.allDay,
      location: ed.location.trim(), notes: ed.notes, reminder: ed.alarm === '' ? null : +ed.alarm, attendees: (ed.people || '').trim(), online: !!ed.teams, ...(recurrence ? { recurrence } : {}) } });
    return msPut(ed.cal, null, recurrence ? null : event || null);
  }
  const old = findEvent(ed.from, ed.uid);
  if (!old) throw new Error(T('Udalosť medzitým zmizla.'));
  const changes = msChanges(ed, old, start, end);
  if (!Object.keys(changes).length) return;
  const series = scope === 'all' ? msEventOf(old)!.series : '';
  const { event } = await msOp(p, 'update', { id: series || ed.uid, event: changes });
  if (series) void msEnsure(true);
  else msPut(ed.cal, ed.uid, event || null);
}
export async function msDelete(calId: string, uid: string, whole: boolean) {
  const p = placeOf(calId), old = findEvent(calId, uid);
  if (!p || !old) return;
  const id = (whole && msEventOf(old)?.series) || uid;
  try {
    await msOp(p, 'delete', { id });
    msPut(calId, id, null);
  } catch (e) { alert(T`Udalosť sa nezmazala: ${(e as Error).message}`); }
}
/** Dragged to another time: this occurrence only, its length kept. */
export async function msMove(calId: string, uid: string, to: number) {
  const p = placeOf(calId), old = findEvent(calId, uid);
  if (!p || !old || !msEditable(calId, old)) return;
  if (invited(msEventOf(old)) && !confirm(T('Presunúť? Microsoft pošle pozvaným nový čas.'))) return;
  const from = Date.parse(old.start), length = Date.parse(old.end) - from;
  const end = old.allDay ? Cal.addDays(to, Cal.dayNumber(old.end) - Cal.dayNumber(from)) : new Date(to + length);
  try {
    const { event } = await msOp(p, 'update', { id: uid, event: { start: msTime(to), end: msTime(end), zone: msZone(), allDay: !!old.allDay } });
    msPut(calId, uid, event || null);
  } catch (e) { alert(T`Udalosť sa nepresunula: ${(e as Error).message}`); }
}
async function msAnswer(calId: string, ev: Cal.CalEvent, answer: 'yes' | 'maybe' | 'no') {
  const p = placeOf(calId), e = msEventOf(ev);
  if (!p || !e || msCal.answering) return;
  msCal.answering = e.id;
  render();
  try {
    // Coming is said to the whole series, not coming only to the day shown.
    await msOp(p, 'answer', { id: (answer !== 'no' && e.series) || e.id, answer });
    msPut(calId, e.id, answer === 'no' ? null : { ...e, answer: answer === 'yes' ? 'accepted' : 'tentativelyAccepted' });
  } catch (err) { alert(T`Odpoveď neodišla: ${(err as Error).message}`); }
  finally { msCal.answering = ''; render(); }
}

// ---- drawing

const ANSWERS: Record<string, string> = { accepted: T('príde'), tentativelyAccepted: T('možno'), declined: T('nepríde'), organizer: T('organizuje') };
/** The detail's rows only an Outlook event has. */
export function msRows(calId: string, ev: Cal.CalEvent, row: (icon: IconName, label: string, value: Child) => Child): Child[] {
  const e = msEventOf(ev);
  if (!e) return [];
  const who = (p: MsPerson) => p.name || p.address;
  const others = e.attendees.filter((p) => p.address.toLowerCase() !== e.organizer.address.toLowerCase());
  return [
    !e.isOrganizer && who(e.organizer) ? row('user', T('Organizuje'), who(e.organizer)) : null,
    others.length ? row('users', T('Pozvaní'), others.map((p) => `${who(p)}${ANSWERS[p.answer || ''] ? ` (${ANSWERS[p.answer!]})` : ''}`).join(', ')) : null,
    e.series ? row('calendar', T('Opakovanie'), T('Súčasť série')) : null,
    /^https:\/\//.test(e.webLink) ? row('link', 'Outlook', h('a', { href: e.webLink, target: '_blank', rel: 'noopener noreferrer' }, T('Otvoriť v Outlooku'))) : null,
  ];
}
/** The foot of a detail Karchi cannot edit: his answer to an invitation, else why not. */
export function msFoot(calId: string, ev: Cal.CalEvent): HTMLElement {
  const e = msEventOf(ev)!;
  const mine = placeOf(calId)?.c.mine;
  if (!mine || e.isOrganizer || e.cancelled) return h('p', { class: 'bline' }, e.cancelled ? T('Organizátor stretnutie zrušil.') : T('Tento kalendár môžeš len čítať.'));
  const button = (answer: 'yes' | 'maybe' | 'no', label: string, state: string) =>
    h('button', { type: 'button', class: e.answer === state ? 'primary' : 'ghost', 'aria-pressed': String(e.answer === state), disabled: !!msCal.answering, onclick: () => void msAnswer(calId, ev, answer) }, label);
  return h('div', { class: 'msanswer' },
    h('div', { class: 'calbtns' }, button('yes', T('Prídem'), 'accepted'), button('maybe', T('Možno'), 'tentativelyAccepted'), button('no', T('Neprídem'), 'declined')),
    h('p', { class: 'bline' }, e.series ? T('Odpoveď pošle Microsoft organizátorovi. Neprídem platí len pre tento deň, ostatné pre celú sériu.') : T('Odpoveď pošle Microsoft organizátorovi.')));
}
/** What „Zmazať“ asks of an Outlook event people were invited to. */
export const msDeleteNote = (calId: string | undefined, uid: string) => { const ev = findEvent(calId, uid); return ev && invited(msEventOf(ev)) ? ` ${T('Pozvaným príde zrušenie.')}` : ''; };

/** Settings → Kalendár: which Outlook and Teams calendars show, and what an account still waits for. */
export function msCalendarSettings(): Child {
  if (!msApp() || msCal.absent) return null;
  if (!msCal.kept) return sk.section(T('Outlook a Teams'), sk.row({ label: T('Teams kalendár'), note: msCal.failedAt ? T('Kalendár sa nenačítal.') : T('Načítavam…') }));
  if (!msCal.kept.accounts.length) return null;
  const drawn = new Map(msCalendars().map((c) => [c.id, c]));
  const copy = (url: string) => (e: Event) => {
    const b = e.currentTarget as HTMLElement;
    navigator.clipboard.writeText(url).then(() => { b.textContent = T('Skopírované'); }, () => { prompt(T('Odkaz pre správcu:'), url); });
  };
  return sk.section(T('Outlook a Teams'),
    msCal.kept.accounts.filter((a) => a.error).map((a) => {
      const url = /https:\/\/\S+\/adminconsent\?\S+/.exec(a.error!)?.[0];
      return sk.row({ key: `ms-wait:${a.product}:${a.login}`, label: a.name, note: url ? T('Kalendár čaká na súhlas správcu firmy. Potom sa ukáže sám.') : a.error!,
        control: url ? h('button', { type: 'button', class: 'ghost', onclick: copy(url) }, T('Odkaz pre správcu')) : undefined });
    }),
    sk.list('ms-calendars', places().map((p) => {
      const c = drawn.get(placeId(p.a, p.c))!;
      return sk.toggle({ key: c.id, label: c.name!, note: [p.c.canEdit ? '' : T('len na čítanie'), p.c.error || ''].filter(Boolean).join(' · ') || undefined, on: calShown(c), change: () => {},
        lead: h('i', { class: 'caldot', style: { background: c.color } }),
        input: { 'data-focus': `shown:${c.id}`, onchange: calKeepFocus((e) => calSetShown(c.id, (e.currentTarget as HTMLInputElement).checked)) } });
    })));
}
/** The invited people's field of the editor. */
export const msPeopleField = (ed: MsDraft, changed: () => void) => h('div', { class: 'mspeople' }, icon('users'),
  h('input', { value: ed.people || '', placeholder: T('Pozvať: e-maily oddelené čiarkou'), 'aria-label': T('Pozvaní'), 'data-root': '__calPeople',
    oninput: (e: Event) => { ed.people = (e.currentTarget as HTMLInputElement).value; changed(); } }));
