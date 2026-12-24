import { T, LANG, LOCALE } from '../i18n.ts';
import * as Cal from '../calendar.ts';
import * as Files from '../kalendarix-files.ts';
import { icon } from '../icons.ts';
import type { IconName } from '../icons.ts';
import { findWhen } from '../when.ts';
import { meetLink, meetMode, type MeetMode } from '../meet-mode.ts';
import type { CallError, Child, Ev, Room } from '../types.ts';
import { besideOwed, homeAlone, ref, refreshHome, renderHome, refreshNews, msTaskChips, msTasksBox, msTasksEnsure, msTasksLoadKept, msTasksOn, msTasksOpen, msTasksShut, isMsCal, msCalendarSettings, msCalendars, msDelete, msDeleteNote, msEditable, msEnsure, msEventOf, msFoot, msLoadKept, msMove, msMoves, msPeople, msPeopleField, msRows, msSave, msWaits, msWritable, sk, BOOK_CAL, MEET_ICONS, MEET_LABELS, bookAnswer, book, bookingCalendar, bookingOf, bookingSettings, loadBooking, teamsConnected, teamsMeeting, DAYS, MONTHS, MONTH_NAMES, S, TIMETABLE_CAL, call, fileContent, mediaInPlace, openOverlay, closeFeed, closeThread, contentOf, dayLabel, eventsWord, goOffline, h, isBot, isNetErr, isRedacted, joinedPeople, keepAbsent, kvDo, memberName, notOffered, pad, patching, plainBody, putAccount, readJson, refresh, render, roomModel, roomTitle, timeLabel, togglePanel } from './all.ts';
// ------------------------------------------------------------------ calendar
// Weft's own calendars, kept on asus (server/calendar/ in weft-api) in Kalendarix's calendars.json layout, with all
// Kalendarix does, no Kalendarix needed: Settings → Kalendár adds, edits and deletes calendars and categories, imports,
// exports and subscribes to .ics files and exports to a feature phone; a click on an event shows it (Upraviť edits
// it), R shows the year and / finds events. Ctrl+D opens it on the view chosen in Settings (a week unless changed).
// Offline the last copy shows and edits wait in ep_cal_out, the way messages do. Events of a sync program (the
// EduPage timetable) and of a subscription are shown and not edited.

/** The views of the calendar, in the order of the view buttons. */
type CalView = 'day' | 'week' | 'month' | 'year' | 'list';
type CalDual = 'category' | 'accent';
/** A calendars.json file: the service always keeps its list of calendars. */
type CalFile = Cal.CalDoc & { calendars: Cal.Cal[] };
/** The answer of GET /doc, GET /doc?have= and POST /ops: the file and its version (`same` when it did not change). */
type CalAnswer = { doc: CalFile | null; version: string; same?: boolean };
/** An occurrence as the views draw it: a calendar item whose event carries the file's notes, place and reminder; `parts` is a folded school day. */
type Occ = Cal.Item & { event: Files.FileEvent; parts?: Occ[] };
/** The phone export's settings, kept in `sk.karchi.calendar` `phone`. */
type CalPhonePrefs = { profile?: string; alarm?: number | '' };
/** Settings of this account (CAL_PREFS). */
type CalPrefs = {
  view?: CalView; shown?: Record<string, boolean>; hiddenSubjects?: string[]; suggest?: boolean; dismissed?: string[];
  dualFill?: 'category' | 'accent'; phone?: CalPhonePrefs; notify?: boolean; details?: boolean;
};
/** One change for the calendar service; each op reads only the fields it names (server/calendar/core.ts). */
type CalOp = {
  op: 'addcal' | 'updcal' | 'delcal' | 'addcat' | 'updcat' | 'delcat' | 'accent' | 'feed' | 'put' | 'del';
  cal?: string; id?: string; name?: string; color?: string | null; category?: string; autoAccent?: boolean; sourceUrl?: string;
  events?: Cal.CalEvent[]; key?: string; uid?: string; event?: Cal.CalEvent;
};
/** Which event an editor or a detail points at: its calendar, uid and, when it repeats, the occurrence's start. */
type CalRef = { from?: string; uid: string; at?: number; recurring?: boolean };
/** The event editor's draft (cal.edit). */
type CalEdit = CalRef & {
  isNew?: boolean; managed?: boolean; cal: string; title: string; allDay: boolean; date: string; time: string; endDate: string; endTime: string;
  location: string; notes: string; alarm: string; category: string; accent: string; more: boolean;
  /** How it meets (videohovor, hovor, osobne; '' unsaid), and for a new video call whether Uložiť makes a Teams meeting. */
  mode: MeetMode | ''; teams?: boolean; teamsBusy?: boolean;
  /** An Outlook event's invited people (addresses with commas), and its save on the way (64-microsoft-calendar.ts). */
  people?: string; msBusy?: boolean;
  /** Photos pasted into the note (Ctrl+V) or picked, as mxc:// addresses; `adding` counts uploads still on their way. */
  photos: string[]; adding?: number; photoError?: string;
  /** Uložiť pressed while a photo was uploading: the save (its scope) runs once the uploads are done. */
  saveAfter?: { scope: 'one' | 'following' | 'all' | null };
  repeat: string; interval: number | string; byday: number[]; monthMode: string; ending: string; count: number | string; until: string;
  keptRule: Cal.Rule | null; ruleTouched: boolean; daysTouched: boolean; asking?: 'save' | 'del' | null; error?: string; errShown?: boolean;
};
/** The detail of one occurrence (cal.detail): where it is, its start, and what is open on it. */
type CalDetail = { key: string; start: number; coloring: boolean; asking: boolean };
type CalSearch = { query: string; picked: number; seq: number; pool: Occ[]; plain: Map<string, string>; box?: () => HTMLElement | undefined };
type CalEditing = { id: string; name: string; category: string; color: string; autoAccent: boolean; note: string };
type CalNewCal = { name: string; color: string; asking: string | null; editing: CalEditing | null; url: string; busy: boolean; note: string };
type CalPhone = { open: boolean; profile: string; range: 'upcoming' | 'all'; chosen: Set<string> | null; alarm: number | '' | null };
type CalCat = { name: string; color: string; picking: string | null; names: Map<string, string> };
type CalDrag = { i: Occ; ms: number; days: number };
type Grip = { ms?: number; days?: number };
type CalState = {
  today: number; doc: CalFile | null; version: string; seq: number; loaded: boolean; error: string; absent: boolean; view: CalView;
  cursor: Date; edit: CalEdit | null; editFrom?: string; lastCal: string | null; detail: CalDetail | null; search: CalSearch | null; tasks?: boolean; scrolled?: boolean;
};
/** A handler's event, with the element it is on (currentTarget) and the element it came from (target). */
type On<E extends Event = Event, T extends HTMLElement = HTMLElement> = E & { currentTarget: T; target: T };
/** A typed field's kind (HM or DAY): reads what was typed, shows it, steps it with the arrow keys. */
type FieldKind = {
  parse: (v: string, was: string) => string | null; show: (v: string) => string; cls: string; placeholder: () => string;
  maxlength: number; step: (v: string, up: boolean) => string;
};
type FieldOpts = { get: () => string; put: (v: string) => void; root: string; [k: string]: unknown };
/** A time a message names (findWhen's result, with the text it came from). */
type Whn = NonNullable<ReturnType<typeof findWhen>> & { text: string };
/** The judge's answer on a message: whether it is a plan and its title; null without a judge, undefined while asked. */
type Said = { plan: boolean; title: string | null } | null | undefined;

export const CAL_PREFS = 'sk.karchi.calendar'; // { view: 'day' | 'week' | 'month' | 'year' | 'list', shown: { [calendar id]: bool }, hiddenSubjects: [titleKey], suggest: bool, dismissed: [event id], dualFill: 'category' | 'accent', phone: { profile, alarm } }
export const CAL_VIEWS: [CalView, string, string][] = [['day', T('Deň'), 'D'], ['week', T('Týždeň'), 'T'], ['month', T('Mesiac'), 'M'], ['year', T('Rok'), 'R'], ['list', T('Zoznam'), 'Z']];
export const DAYS_SHORT = [T('Ne'), T('Po'), T('Ut'), T('St'), T('Št'), T('Pi'), T('So')];
export const CAL_START_HOUR = 5;
export const CAL_END_HOUR = 21;
export const CAL_HOURS = CAL_END_HOUR - CAL_START_HOUR;
export const cal: CalState = { today: Cal.dayNumber(Date.now()), doc: null, version: '', seq: 0, loaded: false, error: '', absent: false, view: 'week', cursor: Cal.startOfDay(Date.now()), edit: null, lastCal: null, detail: null, search: null };
// A click with no Weft window open: sw.js opens /?event=<key>, shown once the calendar is in.
export let calAsked = new URLSearchParams(location.search).get('event');
export const calDefault = (): CalView => (CAL_VIEWS.some(([id]) => id === (S.account[CAL_PREFS] as CalPrefs | undefined)?.view) ? (S.account[CAL_PREFS] as CalPrefs).view as CalView : 'week');
export const calYmd = (d: Date | number) => { const x = new Date(d); return `${x.getFullYear()}-${pad(x.getMonth() + 1)}-${pad(x.getDate())}`; };
export const calHm = (d: Date | number) => timeLabel(d as number);
export const calDate = (ymd: string, hm = '00:00') => { const [y, m, d] = ymd.split('-').map(Number) as [number, number, number]; const [hh, mm] = hm.split(':').map(Number) as [number, number]; return new Date(y, m - 1, d, hh || 0, mm || 0); };
export const calOut = () => readJson<CalOp[]>('ep_cal_out', []);
/** Calendars Weft may add to: not a subscribed feed and not one a sync program fills. */
const calLastKey = () => `ep_cal_last:${S.userId}`;
export const calWritable = (): Cal.Cal[] => (cal.doc?.calendars || []).filter((c) => !c.sourceUrl && !Cal.isSynced(c));
/** Weft's own choice of calendars to draw (Settings), else what the file says. */
export const calShown = (c: Cal.Cal): boolean => (S.account[CAL_PREFS] as CalPrefs | undefined)?.shown?.[c.id] ?? c.visible !== false;
export function calSetShown(id: string, on: boolean) {
  const prefs: CalPrefs = S.account[CAL_PREFS] as CalPrefs || {};
  putAccount(CAL_PREFS, { ...prefs, shown: { ...prefs.shown, [id]: on } }).catch(() => alert(T('Nastavenie sa neuložilo.')));
  render();
}
/** Without cancelled lessons and the lessons of timetable subjects turned off in Settings → Kalendár: they are not
 *  drawn and do not remind. */
export function calSubjectsShown<T extends { cal: Cal.Cal; event: Cal.CalEvent }>(items: T[]): T[] {
  const off = new Set((S.account[CAL_PREFS] as CalPrefs | undefined)?.hiddenSubjects || []);
  return items.filter((i) => !(i.cal.id === TIMETABLE_CAL && !i.event.allDay
    && (Cal.lessonChange(i.event)?.kind === 'cancelled' || off.has(Cal.titleKey(i.event.title || '')))));
}
/** The file with the booking requests that wait (57-booking.ts) and the Outlook and Teams calendars
 *  (64-microsoft-calendar.ts) laid beside it: drawn, never saved into it. */
export const calDocShown = (): CalFile => {
  const b = bookingCalendar(), ms = msCalendars();
  return b || ms.length ? { ...cal.doc!, calendars: [...cal.doc!.calendars, ...(b ? [b] : []), ...ms] } : cal.doc!;
};
/** Calendars a new event may go to: Weft's own, then those of Outlook and Teams he may write to. */
export const calTargets = (): Cal.Cal[] => [...calWritable(), ...msWritable()];
/** Every event of the shown calendars once, at its next occurrence within the time the search looks through. */
const calNearest = (now: number, from: number, to: number): Occ[] => calSubjectsShown(Cal.nearest(calDocShown(), now, from, to, calShown)) as Occ[];
export const calExpand = (from: number, to: number): Occ[] => calSubjectsShown(Cal.expand(calDocShown(), from, to, calShown)) as Occ[];

export function toggleCalendar() {
  if (S.surface === 'feed') closeFeed();
  if (S.selected) closeThread(); // the calendar shows where the conversation was; its draft is kept
  if (S.panel === 'calendar') { S.panel = null; render(); }
  const section = document.querySelector<HTMLElement>('.home-calendar');
  section?.focus({ preventScroll: true });
  if (!cal.loaded) loadCalendar();
}

/** Day/week grids fit the available height, showing the waking hours. */
export function calScroll() { cal.scrolled = true; }

export async function loadCalendar() {
  const token = S.token;
  if (!cal.doc) {
    const kept = await kvDo<CalAnswer>('readonly', (st) => st.get('calendar')).catch(() => null);
    if (token !== S.token) return;
    if (kept && !cal.doc) setCalDoc(kept, false);
  }
  if (!S.offline) {
    try {
      const doc = await call<CalAnswer>('GET', '/doc', undefined, '/_calendar', AbortSignal.timeout(15000));
      if (token !== S.token) return;
      setCalDoc(doc);
      cal.error = '';
      cal.absent = false;
    } catch (err) {
      if (token !== S.token) return;
      if (isNetErr(err)) goOffline();
      else if (notOffered((err as CallError).status)) cal.absent = true;
      else cal.error = T`Kalendár sa nenačítal: ${(err as CallError).message}`;
    }
    keepAbsent();
  }
  cal.loaded = true;
  refresh();
  void loadBooking();
  void msLoadKept().then(() => msEnsure());
  void msTasksLoadKept().then(() => msTasksEnsure());
  if (!cal.scrolled) calScroll();
  calRefreshFeeds();
  if (calAsked && cal.doc) { const key = calAsked; calAsked = null; history.replaceState(null, '', location.pathname); calShowAlarm(key); }
}

export function setCalDoc(res: CalAnswer, keep = true) {
  cal.seq++;
  cal.doc = res.doc;
  cal.version = res.version;
  // What still waits is laid over the server's copy, so nothing jumps back while it goes out.
  const waiting = calOut();
  if (!cal.doc && waiting.length) cal.doc = { schema: 2, calendars: [] }; // nothing on asus yet, a first calendar waits
  if (cal.doc) for (const op of waiting) calApply(cal.doc, op);
  if (keep) kvDo('readwrite', (st) => st.put({ doc: res.doc, version: res.version }, 'calendar')).catch(() => {});
  calRemindCheck();
}

/** The same change the calendar service makes (server/calendar/core.ts), done here first. */
export const CAL_FRESH: Partial<Files.FileEvent> = { description: '', notes: '', location: '', allDay: false, rrule: null, exdates: [], alarmMinutes: '' };
/** name, category, colour and autoAccent of addcal and updcal, as the calendar service's calendarFields keeps them. */
export function calFieldsOf(op: CalOp, add: boolean) {
  const out: Partial<Cal.Cal> = {};
  if (add || 'name' in op) out.name = op.name!.trim();
  if (add || 'color' in op) out.color = out.customColor = op.color!.toLowerCase();
  if ('category' in op) out.category = op.category;
  if ('autoAccent' in op) out.autoAccent = op.autoAccent;
  return out;
}
export function calApply(doc: CalFile, op: CalOp) {
  cal.seq++;
  if (op.op === 'addcal') {
    if (!doc.calendars.some((x) => x.id === op.cal)) {
      doc.calendars.push({ id: op.cal!, ...calFieldsOf(op, true), visible: true, ...(op.sourceUrl ? { sourceUrl: op.sourceUrl } : {}), events: (op.events || []).map((e) => ({ ...CAL_FRESH, ...e })) });
    }
    return;
  }
  if (op.op === 'addcat' || op.op === 'updcat' || op.op === 'delcat') return calApplyCategory(doc, op);
  const c = doc.calendars.find((x) => x.id === op.cal);
  if (!c) return;
  if (op.op === 'delcal') { doc.calendars = doc.calendars.filter((x) => x !== c); return; }
  if (op.op === 'updcal') { Object.assign(c, calFieldsOf(op, false)); return; }
  if (op.op === 'accent') {
    const accents: Record<string, string> = { ...c.accents };
    if (op.color) accents[op.key!] = op.color.toLowerCase(); else delete accents[op.key!];
    c.accents = accents;
    return;
  }
  if (op.op === 'feed') {
    c.events = [...c.events.filter((e) => e.remote !== true), ...op.events!.map((e) => ({ ...CAL_FRESH, ...e, remote: true }))];
    c.fetchedAt = new Date().toISOString();
    return;
  }
  const uid = op.uid || op.event!.uid;
  const old = c.events.find((e) => e.uid === uid);
  if (op.op === 'del') c.events = c.events.filter((e) => e.uid !== uid);
  else if (old) Object.assign(old, op.event);
  else c.events.push({ ...CAL_FRESH, ...op.event! });
}

/** Categories of Karchi's own (Kalendarix's addCategory, updateCategory, deleteCategory; same as the calendar service's catOp). */
export function calApplyCategory(doc: CalFile, op: CalOp) {
  const stored = (doc.categories || []).filter((c) => c && typeof c === 'object');
  if (op.op === 'addcat') {
    if (!stored.some((c) => c.id === op.id)) doc.categories = [...stored, { id: op.id, name: op.name!.trim(), color: op.color!.toLowerCase() }];
    return;
  }
  const cur = Cal.categoryList(doc).find((c) => c.id === op.id && c.own);
  if (!cur) return;
  if (op.op === 'updcat') {
    const next = { id: cur.id, name: 'name' in op ? op.name!.trim() : cur.name, color: 'color' in op ? op.color!.toLowerCase() : cur.color };
    doc.categories = stored.some((c) => c.id === op.id) ? stored.map((c) => (c.id === op.id ? { ...c, ...next } : c)) : [...stored, next];
    for (const c of doc.calendars) if (c.category === op.id) c.color = c.customColor = next.color;
    return;
  }
  doc.categories = stored.filter((c) => c.id !== op.id);
  for (const c of doc.calendars) {
    for (const e of c.events) if (e.category === op.id) delete e.category;
    if (c.category === op.id) Object.assign(c, { category: '', color: cur.color, customColor: cur.color });
  }
}

/** An event is only in the calendar; a calendar's or a subject's colour also in the school's notices beside it. */
const eventOnly = (op: CalOp) => op.op === 'put' || op.op === 'del';
export function calSave(ops: CalOp[], keepEdit = false) {
  cal.doc ||= { schema: 2, calendars: [] }; // nothing on asus yet: the first change starts the file there too
  for (const op of ops) calApply(cal.doc, op);
  localStorage.setItem('ep_cal_out', JSON.stringify([...calOut(), ...ops]));
  calRemindCheck();
  if (!keepEdit) cal.edit = null;
  if (ops.every(eventOnly)) renderHome(); else render();
  flushCal();
}

/** The server's copy again, when it changed: the timetable follows EduPage by itself (substitutions, cancelled
 *  lessons), so a window left open all day follows too. Not while a change of Karchi's is open or on its way. */
export let calWrites = 0; // copies taken in so far (rechecks and answers to Karchi's changes): an answer to an older ask loses
export async function recheckCalendar() {
  // Hidden, it still follows while reminders are on: the desktop app keeps running with its window closed.
  const busy = () => S.offline || (document.hidden && !calRemindOn()) || cal.edit || calDrag || calFlushing || calOut().length;
  if (!cal.loaded || busy()) return;
  if (!cal.doc) return loadCalendar(); // still nothing on asus: ask again whole
  const token = S.token;
  const writes = ++calWrites;
  try {
    const res = await call<CalAnswer>('GET', `/doc?have=${encodeURIComponent(cal.version)}`, undefined, '/_calendar', AbortSignal.timeout(15000));
    if (token !== S.token || res.same || !res.doc || writes !== calWrites || busy()) return;
    setCalDoc(res);
    refresh();
  } catch { /* offline or the server restarting: the next round tries again */ }
}
setInterval(recheckCalendar, 120000);
document.addEventListener('visibilitychange', () => { if (!document.hidden) recheckCalendar(); });

// ---- reminders: an event's „Pripomienka“ (alarmMinutes, kept as Kalendarix keeps it) notifies on this device at its
// time, the way a Gmail code does: a system notification while Weft runs (on x270 the desktop's own notifications, only
// while the desktop app is open: closing its window quits it). A click opens the event. Off until Settings → Kalendár
// turns it on (`sk.karchi.calendar` `notify`): Kalendarix gives every event 120 minutes for the phone, so on by
// default it would ring two hours before everything. Calendars hidden in Weft do not remind.
export const CAL_REMIND_LATE = 10 * Cal.MS_MINUTE; // a reminder missed (asleep, Weft not running) still comes until its event starts, and at least this long
export const calRemindOn = () => (S.account[CAL_PREFS] as CalPrefs | undefined)?.notify === true;
export const remindKey = () => `ep_cal_reminded:${S.userId}`;
export let remindTimer: number | ReturnType<typeof setTimeout> = 0;

/** Reminders around now: each occurrence with an alarm, and when it rings. */
export function calAlarms(now: number) {
  const out: { i: Occ; at: number; key: string }[] = [];
  let ahead = Cal.MS_DAY; // as far ahead as the earliest reminder reaches, at most a month (a longer one rings a month before)
  for (const c of calDocShown().calendars) for (const e of (c.events || []) as Files.FileEvent[]) if (Number.isFinite(+e.alarmMinutes!)) ahead = Math.max(ahead, Math.min(+e.alarmMinutes! * Cal.MS_MINUTE, 31 * Cal.MS_DAY));
  for (const i of calExpand(now - Cal.MS_DAY, now + ahead + Cal.MS_DAY)) {
    const m = i.event.alarmMinutes;
    if (m === '' || m == null || !Number.isFinite(+m) || +m < 0 || i.start < now - CAL_REMIND_LATE) continue;
    out.push({ i, at: i.start - +m * Cal.MS_MINUTE, key: `${i.key}|${+m}` });
  }
  return out;
}

/** Rings what is due and waits for the next one (at most a minute: a sleeping machine's timers run late). */
export function calRemindCheck() {
  clearTimeout(remindTimer);
  remindTimer = setTimeout(calRemindCheck, Cal.MS_MINUTE);
  if (!cal.doc || !S.userId || !calRemindOn() || !('Notification' in window) || Notification.permission !== 'granted') return;
  const now = Date.now();
  const rung = readJson<Record<string, number>>(remindKey(), {});
  // Kept until its event is long past (the key ends in the event's start), however early it rang.
  for (const k of Object.keys(rung)) if (+k.split('|').at(-2)! < now - 2 * Cal.MS_DAY) delete rung[k];
  let next = Infinity;
  for (const a of calAlarms(now)) {
    if (rung[a.key]) continue;
    if (a.at > now) { next = Math.min(next, a.at); continue; }
    if (now >= Math.max(a.i.start, a.at + CAL_REMIND_LATE)) continue;
    rung[a.key] = a.at;
    calNotify(a);
  }
  localStorage.setItem(remindKey(), JSON.stringify(rung));
  if (next - now < Cal.MS_MINUTE) { clearTimeout(remindTimer); remindTimer = setTimeout(calRemindCheck, Math.max(0, next - now) + 200); }
}

export function calNotify({ i, key }: { i: Occ; key: string }) {
  const at = i.allDay ? `${dayLabel(i.start)} ${T('celý deň')}` : `${dayLabel(i.start)} ${timeLabel(i.start)}`;
  const body = [at, i.event.location, i.cal.name].filter(Boolean).join(' · ');
  const title = i.event.title || T('Udalosť');
  const tag = `weft-remind:${key}`; // two windows of one browser show one
  try {
    const n = new Notification(title, { body, tag, icon: '/icon.svg' });
    n.onclick = async () => {
      n.close();
      // The window comes forward first: its focus would otherwise go back to the message box after the event opened.
      await window.desktop?.focus?.()?.catch(() => {});
      window.focus();
      calShowAlarm(i.key);
    };
  } catch {
    // A browser that notifies only from its service worker (Android): sw.js sends the click back here.
    navigator.serviceWorker?.ready.then((reg) => reg.showNotification(title, { body, tag, icon: '/icon.svg', data: { calendar: i.key } })).catch(() => {});
  }
}

/** The click on a reminder: the calendar at its day with the event open, the same way a suggestion opens it. */
export function calShowAlarm(key: string) {
  if (!cal.doc) return;
  const start = +key.slice(key.lastIndexOf('|') + 1);
  const i = (Cal.expand(calDocShown(), start, start + 1, () => true) as Occ[]).find((x) => x.key === key);
  if (!i) return;
  if (S.surface === 'feed') closeFeed();
  S.panel = 'calendar'; S.overlay = null; S.menu = false;
  cal.cursor = Cal.startOfDay(i.start);
  if (calTouched()) { render(); calKept(); return; }
  calShow(i); // the keys go to the event, not to the message box of a chat open under it
}
navigator.serviceWorker?.addEventListener('message', (e) => { if (e.data?.calendar) calShowAlarm(String(e.data.calendar)); });

export let calFlushing = false;
export async function flushCal() {
  const ops = calOut();
  if (calFlushing || S.offline || !ops.length) return;
  calFlushing = true;
  let next: (() => unknown) | null = null;
  try {
    const res = await call<CalAnswer>('POST', '/ops', { ops }, '/_calendar', AbortSignal.timeout(15000));
    calWrites++;
    localStorage.setItem('ep_cal_out', JSON.stringify(calOut().slice(ops.length)));
    setCalDoc(res);
    next = flushCal;
  } catch (err) {
    if (isNetErr(err)) goOffline();
    else {
      localStorage.setItem('ep_cal_out', JSON.stringify(calOut().slice(ops.length)));
      alert(T`Kalendár zmenu neprijal: ${(err as CallError).message}`);
      cal.doc = null;
      // What was made after the refused batch goes out over asus's copy, once it is here.
      next = () => loadCalendar().then(flushCal);
    }
  }
  calFlushing = false;
  if (cal.doc && ops.every(eventOnly)) refreshHome(); else refresh();
  // An edit made while this one was on its way goes right after it.
  if (next && calOut().length) next();
}

// ---- moving around

export function calDays(): Date[] {
  if (cal.view === 'day') return [cal.cursor];
  return Array.from({ length: 7 }, (_, i) => Cal.addDays(cal.cursor, i));
}
export function calMove(dir: number) {
  const c = cal.cursor;
  cal.cursor = cal.view === 'month' ? Cal.startOfMonth(Cal.addMonths(c, dir)) : cal.view === 'year' ? new Date(c.getFullYear() + dir, 0, 1)
    : Cal.addDays(c, dir * ({ day: 1, week: 7, list: 14 }[cal.view]));
  renderHome();
  calKeysBack();
}
export function calSetView(view: CalView) {
  cal.view = view;
  renderHome();
  calKeysBack();
  if (view === 'day' || view === 'week') calScroll();
}
/** After a redraw took away the focused control (a day of the year, a closed detail), the keys go back to the
 * calendar on the home screen; in the calendar panel they work without focus. */
export function calKeysBack() {
  const a = document.activeElement;
  if (S.panel || (a && a !== document.body && a.isConnected)) return;
  document.querySelector<HTMLElement>('.home-calendar')?.focus({ preventScroll: true });
}
export function calToday() { cal.cursor = Cal.startOfDay(Date.now()); renderHome(); calScroll(); }

export function calTitle() {
  const c = cal.cursor;
  if (cal.view === 'day') return `${DAYS[c.getDay()]} ${c.getDate()}. ${MONTH_NAMES[c.getMonth()]} ${c.getFullYear()}`;
  if (cal.view === 'month') return `${MONTH_NAMES[c.getMonth()]} ${c.getFullYear()}`;
  if (cal.view === 'year') return String(c.getFullYear());
  const days = cal.view === 'list' ? [c, Cal.addDays(c, 13)] : [calDays()[0]!, calDays()[6]!];
  const [a, b] = days as [Date, Date];
  return a.getMonth() === b.getMonth() ? `${a.getDate()}. – ${b.getDate()}. ${MONTH_NAMES[a.getMonth()]} ${a.getFullYear()}`
    : `${a.getDate()}. ${MONTHS[a.getMonth()]} – ${b.getDate()}. ${MONTHS[b.getMonth()]} ${b.getFullYear()}`;
}

/** Keys while the calendar is open and nothing is being typed. */
export function calendarKey(e: KeyboardEvent) {
  if (cal.edit || cal.detail || cal.search || cal.tasks) return false;
  const k = e.key.toLowerCase();
  if (e.key === '/' && cal.doc) { calOpenSearch(); return true; }
  const view = CAL_VIEWS.find(([, , key]) => key.toLowerCase() === k);
  if (view) calSetView(view[0]);
  else if (k === 'arrowleft' || k === 'pageup') calMove(-1);
  else if (k === 'arrowright' || k === 'pagedown') calMove(1);
  else if (k === 'home') calToday();
  else if (k === 'n' && cal.doc) calNew();
  else return false;
  return true;
}

// ---- drawing

/** Dark text on light colours, white on dark ones. */
export const inkOn = Cal.textOn;
/** An event of two colours is a fill and a stripe; which is which is Karchi's choice (Kalendarix's dualFill, category fill by default). */
export const calAccentFills = () => (S.account[CAL_PREFS] as CalPrefs | undefined)?.dualFill === 'accent';
export const calFill = (i: Cal.Item) => (calAccentFills() ? i.accent || i.color : i.color);
export const calStripe = (i: Cal.Item) => (i.accent ? (calAccentFills() ? i.color : i.accent) : null);
export const calChipStyle = (i: Cal.Item) => ({ background: calFill(i), color: inkOn(calFill(i)), borderLeft: calStripe(i) ? `6px solid ${calStripe(i)}` : '0' });
export const calWhen = (i: Cal.Item) => (i.allDay ? T('celý deň') : `${calHm(i.start)} – ${calHm(i.end)}`);

/** What only opens, closes or fills a box over the calendar (the detail, the editor, the search) leaves the days as they
 *  are, unless news still owes them a draw: this one stands in for it. */
let boxAlone = false, daysSeq = -1; // daysSeq: the document (cal.seq) the days on screen were drawn from
function renderBox() {
  boxAlone = !besideOwed;
  try { renderHome(); } finally { boxAlone = false; }
}
/** The days on screen, when they are the ones to show. */
function calDaysAgain(): Child {
  const live = boxAlone && homeAlone && daysSeq === cal.seq && document.querySelector('.home-calendar > .calendar');
  if (!live || !live.classList.contains(`cal-${cal.view}`) || live.querySelector('.caltitle')?.textContent !== calTitle()) return null;
  const days = [...live.children].filter((x) => x.matches('.calrow, .calgrid, .calmonth, .callist, .calyear'));
  return days.length ? days.map(ref) : null;
}

export function calendarView() {
  void msEnsure();
  void msTasksEnsure();
  const today = Cal.dayNumber(Date.now());
  if (cal.today !== today && !cal.edit) {
    if (Cal.dayNumber(cal.cursor) === cal.today) cal.cursor = Cal.startOfDay(Date.now());
    cal.today = today;
  }
  const head = h('div', { class: 'phead calhead' },
    h('button', { title: T('Späť (←)'), 'aria-label': T('Späť'), onclick: () => calMove(-1) }, '‹'),
    h('button', { title: T('Dnes (Home)'), onclick: calToday }, T('Dnes')),
    h('button', { title: T('Ďalej (→)'), 'aria-label': T('Ďalej'), onclick: () => calMove(1) }, '›'),
    h('b', { class: 'caltitle' }, calTitle()),
    CAL_VIEWS.map(([id, label, key]) => h('button', { class: cal.view === id ? 'on' : '', title: `${label} (${key})`, onclick: () => calSetView(id) }, label)),
    h('button', { class: cal.search ? 'on' : '', disabled: !cal.doc, title: T('Hľadať (/)'), 'aria-expanded': String(!!cal.search), onclick: () => (cal.search ? calCloseBox() : calOpenSearch()) }, T('Hľadať')),
    msTasksOn() ? h('button', { class: cal.tasks ? 'on' : '', title: T('Úlohy z Microsoft To Do'), 'aria-expanded': String(!!cal.tasks), onclick: () => (cal.tasks ? calCloseBox() : msTasksOpen()) }, T('Úlohy')) : null,
    h('button', { class: 'calnew', disabled: !calTargets().length, title: T('Nová udalosť (N)'), onclick: () => calNew() }, T('+ Nová')));
  let body: Child = calDaysAgain();
  daysSeq = cal.seq;
  if (body) { /* as it was */ } else if (!cal.doc || (!calDocShown().calendars.length && cal.loaded)) {
    const text = !cal.loaded ? T('Načítavam kalendár…') : cal.error || (S.offline && !cal.doc ? T('Offline a kalendár ešte nie je uložený na tomto počítači.') : '');
    body = h('div', { class: 'empty calempty' }, text || [h('p', {}, T('Zatiaľ tu nie je žiadny kalendár.')),
      h('div', { class: 'calbtns' }, h('button', { class: 'primary', onclick: () => togglePanel('settings', 'calendar') }, T('Pridať kalendár')),
        h('button', { class: 'ghost', onclick: calPickFiles }, T('Importovať .ics'))),
      h('p', { class: 'hint' }, T('Súbor .ics sem môžeš aj pretiahnuť.'))]);
  } else if (cal.view === 'month') body = calMonth();
  else if (cal.view === 'year') body = calYear();
  else if (cal.view === 'list') body = calList();
  else body = calGrid(calDays());
  // .ics files dropped on the calendar become calendars of their own (as in Kalendarix); a dragged event is not a file.
  const files = (e: On<DragEvent>) => !calDrag && [...(e.dataTransfer?.types || [])].includes('Files');
  return h('div', { class: `calendar cal-${cal.view}`, ondragover: (e: On<DragEvent>) => { if (files(e)) { e.preventDefault(); e.dataTransfer!.dropEffect = 'copy'; } },
    ondrop: (e: On<DragEvent>) => { if (files(e)) { e.preventDefault(); calImportFiles([...e.dataTransfer!.files]); } } },
  head, body, cal.edit ? calEditor() : cal.detail ? calDetail() : cal.search ? calSearchBox() : cal.tasks ? msTasksBox() : null);
}

/** A day is a node of its own: another week, month or year comes in new, which costs less than making each event that
 *  went over into one that came (every attribute of it), and a redraw of the same days still patches them. */
const dayKey = (n: number) => `day:${n}`;

/** Day and week: whole-day events in a strip, the rest at their hours. */
export function calGrid(days: Date[]) {
  const from = days[0]!.getTime();
  const to = Cal.addDays(days[days.length - 1]!, 1).getTime();
  const all = calExpand(from, to);
  const today = Cal.dayNumber(Date.now());
  const cols = `42px repeat(${days.length}, minmax(0, 1fr))`;
  const dayHead = h('div', { class: 'calrow calnames', style: { gridTemplateColumns: cols } }, h('span'),
    days.map((d) => h('button', { class: `calname${Cal.dayNumber(d) === today ? ' today' : ''}`, onclick: () => { cal.cursor = d; calSetView('day'); } },
      `${DAYS_SHORT[d.getDay()]} `, h('b', {}, String(d.getDate())))));
  const bars = all.filter(Cal.isBar);
  const strip = h('div', { class: 'calrow calbars', style: { gridTemplateColumns: cols } }, h('span', { class: 'calgut' }, T('celý deň')),
    days.map((d) => { const n = Cal.dayNumber(d); return h('div', { class: 'calbarday', 'data-key': dayKey(n), ...calDropTarget(calOnDay(d)) }, bars.filter((i) => i.firstDay <= n && i.lastDay >= n).map((i) => calChip(i, i.event.title, n)), msTaskChips(n)); }));
  const hours = h('div', { class: 'calhours' }, Array.from({ length: CAL_HOURS + 1 }, (_, i) => h('span', { style: { top: `${i / CAL_HOURS * 100}%` } }, `${pad(CAL_START_HOUR + i)}:00`)));
  const cols2 = days.map((d) => {
    const atHour = (hour: number) => { const at = new Date(d); at.setHours(hour, 0, 0, 0); return at.getTime(); };
    const start = atHour(CAL_START_HOUR);
    const end = atHour(CAL_END_HOUR);
    const span = end - start;
    const items = Cal.columns(all.filter((i) => !Cal.isBar(i) && i.start < end && (i.end > start || (i.start === i.end && i.start >= start)))
      .map((i) => ({ ...i, start: Math.max(i.start, start), end: Math.min(Math.max(i.end, i.start), end), whole: i })));
    const now = Date.now();
    // Dropped at the half hour under the pointer, less where the event was taken hold of; quarters snap.
    const dropAt = (e: On<DragEvent>, drag: CalDrag) => { const box = e.currentTarget.getBoundingClientRect(); const t = start + (e.clientY - box.top) / box.height * span - drag.ms; return Math.round(t / 9e5) * 9e5; };
    return h('div', { class: 'calday', 'data-key': dayKey(Cal.dayNumber(d)), ...calDropTarget(dropAt), onclick: (e: On<MouseEvent>) => { const slot = Math.max(0, Math.min(CAL_HOURS * 2 - 1, Math.floor((e.clientY - e.currentTarget.getBoundingClientRect().top) / e.currentTarget.clientHeight * CAL_HOURS * 2))); const at = start + slot * 18e5; calNew(new Date(at)); } },
      items.map((it) => {
        const top = (it.start - start) / span * 100;
        const height = Math.max(0, (it.end - it.start) / span * 100);
        const change = it.whole.managed ? Cal.lessonChange(it.whole.event) : null;
        const sub = change?.who && change.kind === 'substitution' ? change : null;
        const note = sub ? T`supluje ${sub.who}` : change?.room ? T`učebňa ${change.room}` : '';
        return h('button', {
          class: `calev${it.whole.managed ? ' managed' : ''}${it.whole.cal.id === BOOK_CAL || msWaits(it.whole.cal.id, it.whole.event) ? ' booking' : ''}`, title: `${it.whole.event.title}\n${calWhen(it.whole)}${it.whole.event.location ? `\n${it.whole.event.location}` : ''}${sub ? `\n${T`Supluje ${sub.who} namiesto ${sub.instead}`}` : ''}${change?.room ? `\n${T`Učebňa ${change.room} namiesto ${change.roomBefore}`}` : ''}${it.whole.recurring ? T`\nOpakuje sa ${calRepeatText(it.whole.event.rrule, Date.parse(it.whole.event.start))}` : ''}`,
          style: { top: `${top}%`, height: `calc(${height}% - 1px)`, left: `calc(${(it.col / it.cols!) * 100}% + 1px)`, width: `calc(${100 / it.cols!}% - 3px)`, ...calChipStyle(it.whole) },
          onclick: (e: On<MouseEvent>) => { e.stopPropagation(); calShow(it.whole); },
          ...calDraggable(it.whole, (e: On<DragEvent>) => { const box = e.currentTarget.getBoundingClientRect(); return { ms: it.start - it.whole.start + (e.clientY - box.top) / box.height * (it.end - it.start) }; }),
        }, h('b', {}, it.whole.event.title, calDetailsOn() ? h('small', { class: 'calinl' }, ` ${[height > 5 ? `${calHm(it.whole.start)}–${calHm(it.whole.end)}` : calHm(it.whole.start), change?.room || it.whole.event.location].filter(Boolean).join(' · ')}`) : null),
        note && height > 3 ? h('small', { class: 'calsub' }, note) : null, height > 5 && !calDetailsOn() ? h('small', {}, calWhen(it.whole)) : null);
      }),
      now >= start && now < end ? h('i', { class: 'calnow', style: { top: `${(now - start) / span * 100}%` } }) : null);
  });
  const grid = h('div', { class: 'calgrid', 'data-scroll': 'calgrid' },
    h('div', { class: 'calrow calbody', style: { gridTemplateColumns: cols, height: '100%', backgroundSize: `100% ${100 / CAL_HOURS}%` } }, hours, cols2));
  return [dayHead, strip, grid];
}

/** `day`: the day number the chip is drawn on, so a long bar dragged by that day keeps it under the pointer. */
export function calChip(i: Occ, label: string, day = i.firstDay) {
  return h('button', { class: `calchip${i.managed ? ' managed' : ''}`, style: calChipStyle(i), title: `${i.event.title}\n${calWhen(i)}${i.recurring ? T`\nOpakuje sa ${calRepeatText(i.event.rrule, Date.parse(i.event.start))}` : ''}`,
    onclick: (e: On<MouseEvent>) => { e.stopPropagation(); calShow(i); }, ...calDraggable(i, () => ({ days: Math.max(0, day - i.firstDay) })) }, label);
}

/** A day's lessons from one timetable become one line: a school day is one thing, not seven. */
/** A folded school day with a substitution or a moved lesson in it: the line says so. */
export const calRunChanged = (run: Occ) => run.parts!.some((p) => Cal.lessonChange(p.event));

export function calFold(items: Occ[]) {
  const out: Occ[] = [];
  const runs = new Map<string, Occ>();
  for (const i of items) {
    if (!i.managed || Cal.isBar(i)) { out.push(i); continue; }
    const run = runs.get(i.cal.id);
    if (run) { run.parts!.push(i); run.end = Math.max(run.end, i.end); continue; }
    const r: Occ = { ...i, parts: [i] };
    runs.set(i.cal.id, r);
    out.push(r);
  }
  return out;
}

export function calMonth() {
  const first = Cal.startOfMonth(cal.cursor);
  const start = Cal.startOfWeek(first);
  const all = calExpand(start.getTime(), Cal.addDays(start, 42).getTime());
  const today = Cal.dayNumber(Date.now());
  const cells = Array.from({ length: 42 }, (_, k) => {
    const d = Cal.addDays(start, k);
    const n = Cal.dayNumber(d);
    const items = calFold(all.filter((i) => i.firstDay <= n && i.lastDay >= n).sort((a, b) => ((Cal.isBar(b) as unknown as number) - (Cal.isBar(a) as unknown as number)) || a.start - b.start));
    // The change mark leads: a narrow chip cuts its end off.
    const label = (i: Occ) => (i.parts?.length! > 1 ? `${calRunChanged(i) ? `${T('Zmena')} · ` : ''}${i.cal.name} ${calHm(i.start)}–${calHm(i.end)}` : Cal.isBar(i) ? i.event.title : `${calHm(i.start)} ${i.event.title}`);
    return h('div', { class: `calcell${d.getMonth() !== first.getMonth() ? ' other' : ''}${n === today ? ' today' : ''}`, 'data-key': `${first.getMonth()}:${dayKey(n)}`, onclick: () => { cal.cursor = d; calSetView('day'); },
      ondblclick: () => { const at = new Date(d); at.setHours(9, 0, 0, 0); calNew(at); }, ...calDropTarget(calOnDay(d)) },
    h('span', { class: 'calnum' }, String(d.getDate())),
    items.slice(0, 4).map((i) => calChip(i, label(i), n)),
    items.length > 4 ? h('small', {}, T`+${items.length - 4} ďalšie`) : null);
  });
  return h('div', { class: 'calmonth', 'data-scroll': 'calmonth' },
    [T('Po'), T('Ut'), T('St'), T('Št'), T('Pi'), T('So'), T('Ne')].map((d) => h('span', { class: 'caldow' }, d)), cells);
}

/** Two weeks from the shown day, a heading per day that has something. */
export function calList() {
  const from = cal.cursor.getTime();
  const all = calExpand(from, Cal.addDays(cal.cursor, 14).getTime());
  const rows: HTMLElement[] = [];
  for (let k = 0; k < 14; k++) {
    const d = Cal.addDays(cal.cursor, k);
    const n = Cal.dayNumber(d);
    const items = calFold(all.filter((i) => i.firstDay <= n && i.lastDay >= n));
    if (!items.length) continue;
    rows.push(h('h3', { class: `calday-h${n === Cal.dayNumber(Date.now()) ? ' today' : ''}`, 'data-key': dayKey(n) }, `${DAYS[d.getDay()]} ${d.getDate()}. ${MONTHS[d.getMonth()]}`));
    for (const i of items) {
      const run = i.parts?.length! > 1;
      rows.push(h('button', { class: 'calline', 'data-key': `${dayKey(n)}|${i.key}`, onclick: () => (run ? (cal.cursor = d, calSetView('day')) : calShow(i)) },
        h('i', { style: { background: calFill(i) } }),
        h('span', { class: 'calt' }, Cal.isBar(i) ? T('celý deň') : `${calHm(i.start)} – ${calHm(i.end)}`),
        h('span', {}, run ? `${i.cal.name}: ${lessonsCount(i.parts!.length)}` : i.event.title, i.event.location && !run ? h('small', {}, ` · ${i.event.location}`) : null,
          run && calRunChanged(i) ? h('small', {}, ` · ${T('zmena v rozvrhu')}`) : null)));
    }
  }
  return h('div', { class: 'callist', 'data-scroll': 'callist' }, rows.length ? rows : h('div', { class: 'empty' }, T('Najbližšie dva týždne nič.')));
}

/** A year at a glance: twelve small months, each day marked with up to three colours of what happens on it. */
export function calYear() {
  const year = cal.cursor.getFullYear();
  const first = Cal.dayNumber(new Date(year, 0, 1));
  const last = Cal.dayNumber(new Date(year, 11, 31));
  const marks = new Map<number, string[]>();
  for (const i of calExpand(new Date(year, 0, 1).getTime(), new Date(year + 1, 0, 1).getTime())) {
    const color = calFill(i);
    for (let d = Math.max(i.firstDay, first); d <= Math.min(i.lastDay, last); d++) {
      const list = marks.get(d) || [];
      if (list.length < 3 && !list.includes(color)) list.push(color);
      marks.set(d, list);
    }
  }
  const today = Cal.dayNumber(Date.now());
  return h('div', { class: 'calyear', 'data-scroll': 'calyear' }, Array.from({ length: 12 }, (_, m) => {
    const start = new Date(year, m, 1);
    return h('section', { class: 'calym', 'data-key': `${year}-${m}` },
      h('button', { class: 'calym-name', title: T('Otvoriť mesiac'), onclick: () => { cal.cursor = start; calSetView('month'); } }, MONTH_NAMES[m]),
      h('div', { class: 'calym-grid' },
        WD_SHORT.map((d) => h('span', { class: 'calym-dow', 'aria-hidden': 'true' }, d)),
        Array.from({ length: (start.getDay() + 6) % 7 }, () => h('span')),
        Array.from({ length: Cal.daysInMonth(year, m) }, (_, k) => {
          const day = new Date(year, m, k + 1);
          const n = Cal.dayNumber(day);
          const on = marks.get(n);
          return h('button', { class: `calym-day${n === today ? ' today' : ''}${on ? ' busy' : ''}`, 'aria-label': `${DAYS[day.getDay()]} ${k + 1}. ${MONTHS[m]}${on ? `, ${T('niečo je naplánované')}` : ''}`,
            onclick: () => { cal.cursor = day; calSetView('day'); } },
          h('span', {}, String(k + 1)), on ? h('span', { class: 'calym-marks', 'aria-hidden': 'true' }, on.map((c) => h('i', { style: { background: c } }))) : null);
        })));
  }));
}

// ---- one event, to be read (Kalendarix's EventDetail): what it is and which kind, when and how far off, where, who,
// and what comes before and after it. Upraviť opens the editor.

/** Shows an occurrence; `cal.detail` keeps where it is, so a change from asus shows in it. */
export function calShow(i: Occ) {
  if (calKept()) return;
  cal.edit = null;
  cal.search = null;
  msTasksShut();
  cal.detail = { key: i.key, start: i.start, coloring: false, asking: false };
  renderBox();
  const box = calDetailBox();
  (box?.querySelector<HTMLElement>('.caldetail-foot button.primary') || box?.querySelector<HTMLElement>('.caldetail-close'))?.focus({ preventScroll: true });
}
export const calDetailBox = () => [...document.querySelectorAll<HTMLElement>('.caldetail')].pop();
/** The detail or the search closes; the keys go back to the calendar. */
export function calCloseBox() {
  cal.detail = null;
  cal.search = null;
  msTasksShut();
  renderBox();
  calKeysBack();
}
/** The occurrence `cal.detail` points at, as the calendar is now (null once it is gone). */
export function calDetailOcc(): Occ | null {
  const { key, start } = cal.detail!;
  return cal.doc ? (Cal.expand(calDocShown(), start, start + 1, () => true) as Occ[]).find((x) => x.key === key) || null : null;
}

/** The lessons of a double period (the same subject straight after one another) are read as one, as Kalendarix's blocks. */
export function calBlockOf(i: Occ): Occ[] {
  if (i.allDay || !i.managed) return [i];
  const day = Cal.startOfDay(i.start);
  const same = calExpand(day.getTime(), Cal.addDays(day, 1).getTime())
    .filter((x) => x.cal.id === i.cal.id && !x.allDay && Cal.titleKey(x.event.title || '') === Cal.titleKey(i.event.title || '')).sort((a, b) => a.start - b.start);
  let at = same.findIndex((x) => x.key === i.key);
  if (at < 0) return [i];
  let from = at;
  while (from > 0 && same[from]!.start - same[from - 1]!.end <= 15 * Cal.MS_MINUTE) from--;
  while (at < same.length - 1 && same[at + 1]!.start - same[at]!.end <= 15 * Cal.MS_MINUTE) at++;
  return same.slice(from, at + 1);
}

export const calPlural = (n: number, one: string, few: string, many: string) => (n === 1 ? one : n >= 2 && n <= 4 ? few : many);
/** "1 h 30 min", "45 min", "3 dni". */
export function calDuration(ms: number) {
  const minutes = Math.round(ms / Cal.MS_MINUTE);
  if (minutes >= 1440 && minutes % 1440 === 0) { const d = minutes / 1440; return LANG === 'en' ? `${d} ${d === 1 ? 'day' : 'days'}` : `${d} ${calPlural(d, 'deň', 'dni', 'dní')}`; } // i18n-ignore: each language's own plural
  const hh = Math.floor(minutes / 60), mm = minutes % 60;
  return !hh ? `${mm} min` : mm ? `${hh} h ${mm} min` : `${hh} h`;
}
/** "dnes", "zajtra", "o 11 dní", "pred 3 dňami". */
export function calRelDay(at: Date | number, now: Date | number) {
  const diff = Cal.dayNumber(at) - Cal.dayNumber(now);
  if (diff === 0) return T('dnes');
  if (diff === 1) return T('zajtra');
  if (diff === -1) return T('včera');
  if (LANG === 'en') return diff > 0 ? `in ${diff} days` : `${-diff} days ago`;
  return diff > 0 ? `o ${diff} ${calPlural(diff, 'deň', 'dni', 'dní')}` : `pred ${-diff} ${-diff === 1 ? 'dňom' : 'dňami'}`; // i18n-ignore: Slovak's own plural
}
/** How far the event is from now, or that it is on, or over. */
export function calDistance(start: number, end: number, allDay: boolean) {
  const now = Date.now();
  if (start <= now && now < end) return { text: T('práve teraz'), kind: 'on' };
  if (end <= now) return { text: `${T('skončilo')} · ${calRelDay(end - 1, now)}`, kind: 'past' };
  if (allDay || start - now >= Cal.MS_DAY) return { text: calRelDay(start, now), kind: 'ahead' };
  return { text: T`o ${calDuration(start - now)}`, kind: 'ahead' };
}
export const calLongDate = (d: Date | number) => { const x = new Date(d); return `${DAYS[x.getDay()]} ${x.getDate()}. ${MONTHS[x.getMonth()]}${x.getFullYear() !== new Date().getFullYear() ? ` ${x.getFullYear()}` : ''}`; };
export function calWhenLine(start: number, end: number, allDay: boolean) {
  const last = end > start ? end - 1 : start;
  if (Cal.dayNumber(start) === Cal.dayNumber(allDay ? last : end) || end <= start) return calLongDate(start);
  return allDay ? `${calLongDate(start)} – ${calLongDate(last)}` : `${calLongDate(start)} ${calHm(start)} – ${calLongDate(end)} ${calHm(end)}`;
}
/** Text with its links clickable. */
export const calLinked = (text: string) => Files.linkify(text).map((p) => (p.href ? h('a', { href: p.href, target: '_blank', rel: 'noopener noreferrer' }, p.text) : p.text));
export const CAL_FIELD_ICONS: Record<string, IconName> = { teacher: 'user', group: 'users', topic: 'book-open', link: 'link', other: 'label' };

export function calDetail(): HTMLElement | null {
  const i = calDetailOcc();
  if (!i) { cal.detail = null; return null; }
  const d = cal.detail!;
  const ev = i.event;
  const parts = calBlockOf(i);
  const start = parts[0]!.start, end = parts.at(-1)!.end;
  const { title: shownTitle, cancelled } = Files.splitCancelled(ev.title || '');
  const title = shownTitle || T('Bez názvu');
  const cats = Cal.categoryList(cal.doc!);
  const category = cats.find((c) => c.id === ev.category) || cats.find((c) => c.id === i.cal.category);
  const details = Files.parseDetails(ev.notes || ev.description);
  const far = calDistance(start, end, i.allDay);
  const key = Cal.titleKey(ev.title || '');
  const pinned = i.cal.accents?.[key] || null;
  const fill = calFill(i);
  // The timed events of the same day, to say what this one sits between.
  const day = Cal.startOfDay(i.start);
  const sameDay = i.allDay ? [] : calFold(calExpand(day.getTime(), Cal.addDays(day, 1).getTime()).filter((x) => !Cal.isBar(x)))
    .flatMap((x) => (x.parts ? x.parts : [x])).sort((a, b) => a.start - b.start);
  // A lesson of a parallel group at the same time is neither before nor after it.
  const others = sameDay.filter((x) => !parts.some((p) => p.key === x.key));
  const before = others.filter((x) => x.end <= start).at(-1) || null;
  const after = others.find((x) => x.start >= end) || null;
  const neighbour = (label: string, x: Occ | null | undefined) => (x ? h('button', { type: 'button', class: 'calnear', style: calChipStyle(x), onclick: () => calShow(x) },
    h('small', {}, label), h('b', {}, `${calHm(x.start)} ${Files.splitCancelled(x.event.title || '').title}`), x.event.location ? h('small', {}, x.event.location) : null)
    : h('div', { class: 'calnear none' }, h('small', {}, label), '–'));
  const row = (iconName: IconName, label: string, value: Child) => h('div', { class: 'caldrow' }, icon(iconName), h('span', { class: 'caldlabel' }, label), h('span', { class: 'caldvalue' }, value));
  const asking = d.asking;
  const ms = msEventOf(ev);
  const repeats = i.recurring || !!ms?.series;
  const ed = { from: i.cal.id, uid: ev.uid, at: i.start, recurring: repeats };
  const first = !repeats || !Cal.countBefore(ev, i.start);
  const joinUrl = typeof ev.joinUrl === 'string' && /^https:\/\//.test(ev.joinUrl) ? ev.joinUrl : meetLink(ev.location)?.link || null;
  const booking = i.cal.id === BOOK_CAL ? bookingOf(ev.booking) : null;
  let foot: HTMLElement;
  if (booking) foot = h('div', { class: 'calbtns' }, h('span', {}, T('Rezervácia čaká na tvoje potvrdenie.')),
    h('button', { type: 'button', class: 'primary', disabled: book.busy === booking.id, onclick: () => { void bookAnswer(booking.id, true).then(() => { cal.detail = null; renderHome(); }); } }, T('Potvrdiť')),
    h('button', { type: 'button', class: 'ghost', disabled: book.busy === booking.id, onclick: () => { void bookAnswer(booking.id, false).then(() => { cal.detail = null; renderHome(); }); } }, T('Odmietnuť')));
  else if (ms && !msEditable(i.cal.id, ev)) foot = msFoot(i.cal.id, ev);
  else if (i.managed) foot = h('p', { class: 'bline' }, ev.remote === true ? T('Udalosť prichádza z odoberanej adresy a pri ďalšej obnove sa prepíše; meniť sa dá len tam.') : T('Túto udalosť zapisuje synchronizácia (rozvrh), tu sa nemení.'));
  else if (asking) {
    foot = h('div', { class: 'calbtns calask' }, h('span', {}, repeats ? T('Opakuje sa. Zmazať:') : T`Zmazať „${title}“?`, msDeleteNote(i.cal.id, ev.uid)),
      repeats ? h('button', { type: 'button', class: 'ghost danger', onclick: () => calDeleteOcc(ed, 'one') }, T('Len túto')) : null,
      repeats && !first ? h('button', { type: 'button', class: 'ghost danger', onclick: () => calDeleteOcc(ed, 'following') }, T('Túto a ďalšie')) : null,
      h('button', { type: 'button', class: 'ghost danger', onclick: () => calDeleteOcc(ed, 'all') }, repeats ? T('Celú sériu') : T('Zmazať')),
      h('button', { type: 'button', class: 'ghost', 'data-cal-back': '', onclick: () => { d.asking = false; renderBox(); calDetailBox()?.querySelector<HTMLElement>('.caldetail-foot .danger')?.focus(); } }, T('Späť')));
  } else {
    foot = h('div', { class: 'calbtns' },
      h('button', { type: 'button', class: 'primary', onclick: () => { cal.detail = null; calOpen(i); calEditBox()?.querySelector<HTMLElement>('input[name=title]')?.focus(); } }, T('Upraviť')),
      h('button', { type: 'button', class: 'ghost danger', onclick: () => { d.asking = true; renderBox(); calDetailBox()?.querySelector<HTMLElement>('.calask button')?.focus(); } }, T('Zmazať')));
  }
  return h('div', { class: 'caledit caldetail', role: 'dialog', 'aria-label': title },
    h('div', { class: 'caldband', style: { background: fill, color: inkOn(fill) } },
      h('div', { class: 'caldtags' },
        category ? h('span', { class: 'caltag', style: { background: category.color, color: inkOn(category.color) } }, category.name) : null,
        h('span', { class: 'caltag plain' }, i.cal.name || T('Bez názvu')),
        calStripe(i) ? h('span', { class: 'caltag-swatch', style: { background: calStripe(i) }, title: T('Druhá farba') }) : null),
      ms ? null : h('button', { type: 'button', class: 'ghost', 'aria-pressed': String(d.coloring), title: T('Druhá farba'), onclick: () => { d.coloring = !d.coloring; renderBox(); } }, icon('fill')),
      h('button', { type: 'button', class: 'ghost caldetail-close', 'aria-label': T('Zavrieť'), title: T('Zavrieť (Esc)'), onclick: calCloseBox }, '×')),
    h('h3', { class: cancelled ? 'cancelled' : '' }, title),
    h('p', { class: 'calwhenline' }, calWhenLine(start, end, i.allDay), h('span', { class: `calfar ${far.kind}` }, far.text)),
    !i.allDay ? h('p', { class: 'caltime' }, `${calHm(start)} – ${calHm(end)}`, h('span', {}, calDuration(end - start)),
      parts.length > 1 ? h('span', {}, lessonsCount(parts.length)) : null) : null,
    i.allDay && i.lastDay > i.firstDay ? h('p', { class: 'caltime' }, T('celý deň'), h('span', {}, calDuration((i.lastDay - i.firstDay + 1) * Cal.MS_DAY))) : null,
    cancelled ? h('p', {}, h('span', { class: 'caltag err' }, T('Zrušené'))) : null,
    d.coloring ? h('div', { class: 'calcoloring' }, h('p', {}, T`Druhá farba pre všetky udalosti s názvom „${title}“`),
      h('div', { class: 'calaccent', role: 'group', 'aria-label': T('Druhá farba') },
        h('button', { type: 'button', class: !pinned ? 'on none' : 'none', 'aria-pressed': String(!pinned), onclick: () => calSave([{ op: 'accent', cal: i.cal.id, key, color: null }], true) },
          i.cal.autoAccent ?? i.cal.category === 'school' ? T('Automaticky') : T('Bez druhej farby')),
        Cal.ACCENT_PALETTE.filter((c) => c !== i.color.toLowerCase()).map((c) => h('button', { type: 'button', class: pinned === c ? 'on' : '', title: colorName(c), 'aria-label': T`Druhá farba ${colorName(c)}`,
          'aria-pressed': String(pinned === c), style: { background: c }, onclick: () => calSave([{ op: 'accent', cal: i.cal.id, key, color: c }], true) })))) : null,
    h('div', { class: 'caldrows' },
      parts.length > 1 ? row('alarm-clock', T('Hodiny'), parts.map((p) => `${calHm(p.start)} – ${calHm(p.end)}`).join(', ')) : null,
      Object.hasOwn(MEET_LABELS, String(ev.mode)) ? row(MEET_ICONS[ev.mode as MeetMode], T('Spôsob'), MEET_LABELS[ev.mode as MeetMode]) : null,
      joinUrl ? row('link', T('Pripojiť'), h('a', { href: joinUrl, target: '_blank', rel: 'noopener noreferrer', class: 'caljoin' }, T('Pripojiť sa'))) : null,
      msRows(i.cal.id, ev, row),
      ev.location && ev.location !== joinUrl ? row('flag', i.cal.id === BOOK_CAL ? T('Kontakt') : T('Miesto'), calLinked(ev.location)) : null,
      details.fields.map((f) => row(CAL_FIELD_ICONS[f.kind]!, f.label, calLinked(f.value))),
      i.recurring ? row('calendar', T('Opakovanie'), calRepeatText(ev.rrule, Date.parse(ev.start))) : null,
      ev.alarmMinutes !== '' && ev.alarmMinutes != null && Number.isFinite(+ev.alarmMinutes) ? row('bell', T('Pripomienka'), alarmLabel(+ev.alarmMinutes)) : null,
      details.notes ? h('div', { class: 'calnotes' }, calLinked(details.notes)) : null,
      calPhotoStrip(calPhotosOf(ev), title, start)),
    others.length ? h('div', { class: 'calaround' }, neighbour(T('Predtým'), before), neighbour(T('Potom'), after)) : null,
    h('div', { class: 'caldetail-foot' }, foot));
}

// ---- finding events by what is written in them (Kalendarix's search: diacritics do not matter, a series is one result)

export function calOpenSearch() {
  if (calKept()) return;
  cal.edit = null;
  cal.detail = null;
  msTasksShut();
  cal.search = { query: '', picked: 0, seq: -1, pool: [], plain: new Map() };
  renderBox();
  cal.search.box?.()?.querySelector<HTMLElement>('input')?.focus();
}
export function calSearchBox() {
  const sr = cal.search!;
  if (!sr.box) sr.box = () => [...document.querySelectorAll<HTMLElement>('.calsearch')].pop();
  // A year back and two ahead: wide enough to find things, narrow enough to stay quick.
  if (sr.seq !== cal.seq) { sr.seq = cal.seq; sr.pool = calNearest(Date.now(), Cal.addDays(Date.now(), -365).getTime(), Cal.addDays(Date.now(), 730).getTime()); }
  const results = Files.search(sr.query, sr.pool, Date.now(), 30, sr.plain);
  sr.picked = Math.min(sr.picked, Math.max(0, results.length - 1));
  const go = (i: Occ) => { cal.cursor = Cal.startOfDay(i.start); cal.view = 'day'; calShow(i); calScroll(); };
  return h('div', { class: 'caledit calsearch', role: 'dialog', 'aria-label': T('Hľadať v kalendári') },
    h('input', { type: 'search', value: sr.query, placeholder: T('Hľadať udalosť…'), 'aria-label': T('Hľadať v kalendári'), 'data-root': '__calSearch',
      role: 'combobox', 'aria-expanded': String(!!results.length), 'aria-controls': 'calsearch-list', 'aria-activedescendant': results.length ? `calsearch-${sr.picked}` : '',
      oninput: (e: On<Event, HTMLInputElement>) => { sr.query = e.target.value; sr.picked = 0; renderBox(); },
      onkeydown: (e: On<KeyboardEvent, HTMLInputElement>) => {
        if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); sr.picked = Math.max(0, Math.min(results.length - 1, sr.picked + (e.key === 'ArrowDown' ? 1 : -1))); renderBox(); }
        else if (e.key === 'Enter' && results[sr.picked]) { e.preventDefault(); go(results[sr.picked]!); }
      } }),
    h('ul', { class: 'calresults', id: 'calsearch-list', role: 'listbox', 'aria-label': T('Nájdené udalosti') },
      results.map((i, n) => h('li', { role: 'option', id: `calsearch-${n}`, 'aria-selected': String(n === sr.picked), class: n === sr.picked ? 'on' : '', onclick: () => go(i), onmouseenter: () => { sr.picked = n; renderBox(); } },
        h('i', { style: { background: calFill(i) } }),
        h('b', {}, Files.splitCancelled(i.event.title || '').title || T('Bez názvu')),
        h('small', {}, `${i.cal.name} · ${calLongDate(i.start)}${i.allDay ? '' : ` ${calHm(i.start)}`}`))),
      sr.query.trim() && !results.length ? h('li', { class: 'none' }, T('Nič sa nenašlo.')) : null));
}

// ---- files: .ics in and out, subscriptions, and the export to a feature phone (Kalendarix's data section)

/** A file Weft offers to save: the browser downloads it, the desktop app asks where. */
export function calDownload(name: string | undefined, ext: string, text: string, type: string) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type }));
  a.download = `${String(name || 'kalendar').replace(/[\\/:*?<>|\x22]+/g, '-').trim() || 'kalendar'}.${ext}`;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
}
export const calExportOne = (c: Cal.Cal) => calDownload(c.name || c.id, 'ics', Files.generateIcs(c.name || '', c.events as Files.FileEvent[]), 'text/calendar');
/** Every calendar as an .ics of its own, one download after another. */
export function calExportAll() {
  (cal.doc?.calendars || []).forEach((c, n) => setTimeout(() => calExportOne(c), n * 400));
}

/** A colour no calendar has yet, from the palette new calendars take. */
export function calFreeColor(doc: CalFile | null = cal.doc) {
  const cats = Cal.categoryColors(doc || {});
  const used = new Set((doc?.calendars || []).map((c) => Cal.calendarColor(c, cats).toLowerCase()));
  return Cal.ACCENT_PALETTE.find((c) => !used.has(c)) || Cal.ACCENT_PALETTE[(doc?.calendars || []).length % Cal.ACCENT_PALETTE.length]!;
}
/** A new calendar's fields: the category its name says it is (with that colour), else a free colour. */
export function calNewFields(name: string, doc: CalFile | null = cal.doc): { name: string; color: string; category?: string } {
  const category = Cal.guessCategory(name, Cal.categoryList(doc || {}));
  return category ? { name, color: category.color, category: category.id } : { name, color: calFreeColor(doc) };
}
export const calIsTests = (x: string | undefined) => String(x || '').trim().toLocaleLowerCase('sk') === 'testy';

export function calPickFiles() {
  const input = Object.assign(document.createElement('input'), { type: 'file', multiple: true, accept: '.ics,.ical,.ifb,.icalendar,text/calendar' });
  input.onchange = () => calImportFiles([...input.files!]);
  input.click();
}
/** Each .ics file a calendar of its own, named as the file names itself. */
export async function calImportFiles(files: File[]) {
  const ops: CalOp[] = [];
  const doc: CalFile = structuredClone(cal.doc || { schema: 2, calendars: [] });
  const skipped: string[] = [];
  for (const file of files) {
    const text = await file.text().catch(() => '');
    const parsed = Files.isCalendarText(text) ? Files.parseIcs(text) : null;
    if (!parsed?.events.length) { skipped.push(file.name); continue; }
    let name = (parsed.name || file.name.replace(/\.[^.]+$/, '')).trim() || T('Import');
    // The EduPage bridge writes tests into the one calendar named Testy; a second one would split them.
    if (calIsTests(name) && doc.calendars.some((c) => calIsTests(c.name))) name = T`${name} (import)`;
    const op: CalOp = { op: 'addcal', cal: Cal.newUid(), ...calNewFields(name, doc), events: parsed.events };
    calApply(doc, op);
    ops.push(op);
  }
  if (ops.length) calSave(ops, true);
  const note = [ops.length ? T`Pridané kalendáre: ${ops.map((o) => `${o.name} (${o.events!.length})`).join(', ')}.` : '', skipped.length ? T`Nie je to kalendár .ics: ${skipped.join(', ')}.` : ''].filter(Boolean).join(' ');
  calNewCal.note = note;
  render();
  if (S.panel !== 'settings' && note) alert(note);
}

/** An .ics address through asus: the browser itself may not read another site (CORS). */
export async function calFetchIcs(url: string) {
  const res = await call<{ text?: string }>('GET', `/fetch?url=${encodeURIComponent(url)}`, undefined, '/_calendar', AbortSignal.timeout(30000));
  if (!Files.isCalendarText(res.text || '')) throw new Error(T('na tej adrese nie je kalendár .ics'));
  return Files.parseIcs(res.text!);
}
export async function calSubscribe() {
  const url = calNewCal.url.trim().replace(/^webcal:\/\//i, 'https://');
  if (!url) return;
  if (!/^https?:\/\/\S+$/i.test(url)) { calNewCal.note = T('Adresa musí začínať https:// (alebo webcal://).'); return render(); }
  calNewCal.busy = true;
  calNewCal.note = '';
  render();
  try {
    const parsed = await calFetchIcs(url);
    const id = Cal.newUid();
    const name = (parsed.name || new URL(url).hostname).trim();
    calSave([{ op: 'addcal', cal: id, ...calNewFields(calIsTests(name) ? T`${name} (odber)` : name), sourceUrl: url }, { op: 'feed', cal: id, events: parsed.events }], true);
    calNewCal.url = '';
    calNewCal.note = T`Odoberám ${name}: ${eventsCount(parsed.events.length)}. Obnovuje sa každú pol hodinu, kým Weft beží.`;
  } catch (err) {
    calNewCal.note = T`Odber sa nepridal: ${(err as Error).message}`;
  }
  calNewCal.busy = false;
  render();
}
export const lessonsCount = (n: number) => `${n} ${LANG === 'en' ? (n === 1 ? 'lesson' : 'lessons') : calPlural(n, 'hodina', 'hodiny', 'hodín')}`; // i18n-ignore: each language's own plural
export const eventsCount = (n: number) => `${n} ${LANG === 'en' ? (n === 1 ? 'event' : 'events') : calPlural(n, 'udalosť', 'udalosti', 'udalostí')}`; // i18n-ignore: each language's own plural

// Subscribed calendars are read again when Weft starts and every half hour while it runs (as in Kalendarix), by
// whichever device gets there first: one read for all of them, by the calendar's fetchedAt.
export const CAL_FEED_EVERY = 30 * Cal.MS_MINUTE;
export let calFeedsBusy = false;
export async function calRefreshFeeds(only: string | null = null) {
  if (calFeedsBusy || S.offline || !cal.doc) return;
  const due = cal.doc.calendars.filter((c) => c.sourceUrl && (only ? c.id === only : !(Date.now() - Date.parse((c.fetchedAt || 0) as string) < CAL_FEED_EVERY)));
  if (!due.length) return;
  calFeedsBusy = true;
  const failed: string[] = [];
  for (const c of due) {
    try {
      const parsed = await calFetchIcs(c.sourceUrl!);
      if (cal.doc?.calendars.some((x) => x.id === c.id)) calSave([{ op: 'feed', cal: c.id, events: parsed.events }], true);
    } catch (err) { failed.push(`${c.name}: ${(err as Error).message}`); }
  }
  calFeedsBusy = false;
  return failed;
}
setInterval(() => { if (!document.hidden || calRemindOn()) calRefreshFeeds(); }, 5 * Cal.MS_MINUTE);

export const calPhone: CalPhone = { open: false, profile: '', range: 'upcoming', chosen: null, alarm: null };
export function calPhoneItems() {
  const chosen = calPhone.chosen || new Set((cal.doc?.calendars || []).filter(calShown).map((c) => c.id));
  // A repeating event still has occurrences ahead, whenever it began.
  // Like the calendar: no cancelled lessons and none of the subjects turned off.
  return calSubjectsShown((cal.doc?.calendars || []).filter((c) => chosen.has(c.id)).flatMap((c) => c.events.map((event) => ({ event: event as Files.FileEvent, cal: c, calendarName: c.name! }))))
    .filter(({ event }) => calPhone.range === 'all' || event.rrule?.FREQ || Date.parse(event.end || event.start) >= Date.now())
    .sort((a, b) => Date.parse(a.event.start) - Date.parse(b.event.start));
}
export function calPhoneExport() {
  const saved: CalPhonePrefs = (S.account[CAL_PREFS] as CalPrefs | undefined)?.phone || {};
  const profile = Files.phoneProfile((calPhone.profile || saved.profile)!);
  const alarm = calPhone.alarm ?? saved.alarm ?? 120;
  const items = calPhoneItems();
  calSetPrefs({ phone: { profile: profile.id, alarm } });
  // The name the scripts in Kalendarix's gammu/ look for.
  calDownload('kalendarix-export', profile.format === 'iCalendar 2.0' ? 'ics' : 'vcs', Files.generatePhoneFile(items, profile, { defaultAlarm: alarm }), 'text/calendar');
}

// ---- one event

export const CAL_REPEATS: [string, string][] = [['none', T('Neopakuje sa')], ['DAILY', T('Denne')], ['WORKDAYS', T('Každý pracovný deň')], ['WEEKLY', T('Týždenne')], ['MONTHLY', T('Mesačne')], ['YEARLY', T('Ročne')]];
export const CAL_UNITS: Record<string, string> = { DAILY: T('dní'), WEEKLY: T('týždňov'), MONTHLY: T('mesiacov'), YEARLY: T('rokov') };
export const CAL_ALARMS: [number, string][] = [[5, T('5 minút pred')], [15, T('15 minút pred')], [30, T('30 minút pred')], [60, T('1 hodinu pred')], [120, T('2 hodiny pred')], [1440, T('1 deň pred')]];
export const WD_SHORT = [T('Po'), T('Ut'), T('St'), T('Št'), T('Pi'), T('So'), T('Ne')];
export const WD_ON = LANG === 'en' ? ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'] : ['pondelok', 'utorok', 'stredu', 'štvrtok', 'piatok', 'sobotu', 'nedeľu']; // i18n-ignore: each language's own names
export const WORKDAYS = Cal.WEEKDAYS.slice(0, 5);
export const weekdayIndex = (d: Date | number) => (new Date(d).getDay() + 6) % 7;
export const ruleDays = (v: unknown) => ((Array.isArray(v) ? v : typeof v === 'string' ? v.split(',') : []) as unknown[]).map((x) => String(x).trim().toUpperCase()).filter(Boolean);
export const sameList = (a: string[], b: string[]) => a.length === b.length && a.every((x) => b.includes(x));
export const nthOf = (d: Date | number) => Math.ceil(new Date(d).getDate() / 7);
/** „2.“ in Slovak, „2nd“ in English (the weeks of a month only go to 5). */
export const nth = (n: number) => (LANG === 'en' ? `${n}${['th', 'st', 'nd', 'rd'][n] || 'th'}` : `${n}.`);
export const isLastOf = (d: Date | number) => { const x = new Date(d); return x.getDate() + 7 > Cal.daysInMonth(x.getFullYear(), x.getMonth()); };
export const alarmLabel = (m: number) => CAL_ALARMS.find(([v]) => v === +m)?.[1] || T`${m} minút pred`;
export const ymdText = (d: Date | number) => { const x = new Date(d); return `${x.getDate()}. ${x.getMonth() + 1}. ${x.getFullYear()}`; };

/** "každý týždeň v Po, St, 10-krát": a rule as Karchi would say it. */
export function calRepeatText(rule: Cal.Rule | null | undefined, start: Date | number) {
  if (!rule?.FREQ) return '';
  const n = rule.INTERVAL! > 1 ? Math.floor(rule.INTERVAL!) : 1;
  const days = ruleDays(rule.BYDAY);
  const every = (one: string, many: string) => (n > 1 ? T`každých ${n} ${many}` : one);
  let text: string;
  if (rule.FREQ === 'DAILY') text = sameList(days, WORKDAYS) ? T('každý pracovný deň') : every(T('každý deň'), T('dní')) + (days.length ? ` (${days.map((t) => WD_SHORT[Cal.WEEKDAYS.indexOf(t)]).join(', ')})` : '');
  else if (rule.FREQ === 'WEEKLY') text = `${every(T('každý týždeň'), T('týždňov'))} ${T`v ${(days.length ? days.map((t) => Cal.WEEKDAYS.indexOf(t.slice(-2))) : [weekdayIndex(start)]).sort((a, b) => a - b).map((i) => WD_SHORT[i]).join(', ')}`}`;
  else if (rule.FREQ === 'MONTHLY') {
    const m = days.length === 1 && /^(-?\d)(MO|TU|WE|TH|FR|SA|SU)$/.exec(days[0]!);
    const md: unknown[] = Array.isArray(rule.BYMONTHDAY) ? rule.BYMONTHDAY : rule.BYMONTHDAY != null ? String(rule.BYMONTHDAY).split(',') : [];
    const day = m ? (m[1] === '-1' ? `${[T('posledný'), T('posledný'), T('poslednú'), T('posledný'), T('posledný'), T('poslednú'), T('poslednú')][Cal.WEEKDAYS.indexOf(m[2]!)]} ${WD_ON[Cal.WEEKDAYS.indexOf(m[2]!)]}` : `${nth(Number(m[1]))} ${WD_ON[Cal.WEEKDAYS.indexOf(m[2]!)]}`)
      : md.length ? T`dňa ${md.join(', ')}.` : days.length ? `(${days.join(', ')})` : T`dňa ${new Date(start).getDate()}.`;
    text = `${every(T('každý mesiac'), T('mesiacov'))} ${m ? T`v ${day}` : day}`;
  } else text = `${every(T('každý rok'), T('rokov'))} ${LANG === 'en' ? `${MONTH_NAMES[new Date(start).getMonth()]} ${new Date(start).getDate()}` : `${new Date(start).getDate()}. ${MONTH_NAMES[new Date(start).getMonth()]}`}`;
  if (rule.COUNT! > 0) text += T`, ${rule.COUNT}-krát`;
  else if (rule.UNTIL) { const u = Cal.parseUntil(rule.UNTIL); if (u !== null) text += T`, do ${ymdText(u)}`; }
  return text;
}

/** The repeat fields of the editor for a rule (null for none), read at `start`. */
export function calRepeatState(rule: Cal.Rule | null | undefined, start: Date | number) {
  const r = rule?.FREQ ? rule : null;
  const days = ruleDays(r?.BYDAY);
  let repeat = r ? r.FREQ! : 'none';
  if (r?.FREQ === 'DAILY' && sameList(days, WORKDAYS)) repeat = 'WORKDAYS';
  let monthMode = 'date';
  if (r?.FREQ === 'MONTHLY') {
    const md: number[] = r.BYMONTHDAY == null ? [] : ([] as unknown[]).concat(r.BYMONTHDAY).map(Number);
    const m = days.length === 1 && /^(-?\d)(MO|TU|WE|TH|FR|SA|SU)$/.exec(days[0]!);
    if (r.BYSETPOS != null || (md.length && !(md.length === 1 && md[0] === new Date(start).getDate() && !days.length))) monthMode = 'kept';
    else if (m && !md.length) monthMode = m[1] === '-1' ? 'last' : +m[1]! === nthOf(start) ? 'nth' : 'kept';
    else if (days.length) monthMode = 'kept';
  }
  const until = r?.UNTIL ? Cal.parseUntil(r.UNTIL) : null;
  return { repeat, interval: r?.INTERVAL! > 0 ? Math.floor(r!.INTERVAL!) : 1, byday: r?.FREQ === 'WEEKLY' && days.length ? days.map((t) => Cal.WEEKDAYS.indexOf(t.slice(-2))).filter((i) => i >= 0) : [weekdayIndex(start)],
    monthMode, ending: r?.COUNT ? 'count' : r?.UNTIL ? 'until' : 'never', count: r?.COUNT || 10, until: calYmd(until ?? Cal.addDays(start, 90)), keptRule: r, ruleTouched: false, daysTouched: false };
}

/** The rule the editor describes. `ref` is the day shown (an nth weekday is read from it), `anchor` the series' first start,
 *  `movedFrom` where the shown occurrence was before its day changed. */
export function calRuleOf(ed: CalEdit, ref: Date, anchor: Date = ref, movedFrom: number | null = null): Cal.Rule | null {
  if (ed.repeat === 'none') return null;
  const freq = ed.repeat === 'WORKDAYS' ? 'DAILY' : ed.repeat;
  // Parts the editor has no control for stay, as long as the kind of rule does (Kalendarix does the same).
  let rule: Cal.Rule = { ...(ed.keptRule?.FREQ === freq ? ed.keptRule : {}), FREQ: freq, INTERVAL: ed.repeat === 'WORKDAYS' ? 1 : Math.max(1, Math.floor(+ed.interval) || 1) };
  delete rule.COUNT; delete rule.UNTIL;
  if (ed.repeat === 'WORKDAYS') rule.BYDAY = [...WORKDAYS];
  else if (freq === 'DAILY' && (ed.ruleTouched || sameList(ruleDays(rule.BYDAY), WORKDAYS))) delete rule.BYDAY;
  else if (freq === 'WEEKLY') {
    const days = [...new Set(ed.byday)].sort((a, b) => a - b);
    if (days.length && !(days.length === 1 && days[0] === weekdayIndex(anchor))) rule.BYDAY = days.map((i) => Cal.WEEKDAYS[i]);
    else delete rule.BYDAY;
  } else if (freq === 'MONTHLY' && ed.monthMode !== 'kept') {
    delete rule.BYDAY; delete rule.BYMONTHDAY; delete rule.BYSETPOS;
    if (ed.monthMode === 'nth') rule.BYDAY = [`${nthOf(ref)}${Cal.WEEKDAYS[weekdayIndex(ref)]}`];
    if (ed.monthMode === 'last') rule.BYDAY = [`-1${Cal.WEEKDAYS[weekdayIndex(ref)]}`];
  } else if (movedFrom != null && (freq === 'MONTHLY' || freq === 'YEARLY')) rule = Cal.shiftRule(rule, movedFrom, ref.getTime())!;
  if (ed.ending === 'count') rule.COUNT = Math.max(1, Math.floor(+ed.count) || 1);
  if (ed.ending === 'until') rule.UNTIL = Cal.untilOf(calDate(ed.until));
  return rule;
}

/** An event being written stays open: a click on the grid, another event, + Nová or a drop never replaces it, only
 *  brings it back to the eye. Escape, Zrušiť and Uložiť still close it. */
// A change is a field Karchi fills in, as written (also a blank or invalid one); what only shows or asks, or was
// changed and set back, is none.
export const CAL_EDIT_FIELDS: (keyof CalEdit)[] = ['cal', 'title', 'allDay', 'date', 'time', 'endDate', 'endTime', 'location', 'mode', 'teams', 'people', 'notes', 'photos', 'alarm', 'category', 'accent',
  'repeat', 'interval', 'ending', 'count', 'until', 'monthMode'];
export const calEditSig = (ed: CalEdit) => JSON.stringify([...CAL_EDIT_FIELDS.map((k) => String(ed[k] ?? '')), [...new Set(ed.byday || [])].sort((x, y) => x - y)]);
export const calTouched = () => !!cal.edit && calEditSig(cal.edit) !== cal.editFrom;
/** The editor in sight: the calendar panel's lies over the home one. */
export const calEditBox = () => [...document.querySelectorAll<HTMLElement>('.caledit')].pop();
export function calKept() {
  if (!calTouched()) return false;
  const box = calEditBox();
  box?.scrollIntoView({ block: 'nearest' });
  box?.querySelector<HTMLElement>('input[name=title]')?.focus({ preventScroll: true });
  return true;
}
export function calEditOpen(ed: CalEdit) {
  hmDrafts.clear();
  cal.edit = ed;
  cal.editFrom = calEditSig(ed);
}

/** A new event at `at`; `fill` sets fields of the editor before it opens (a suggestion from a message). */
export function calNew(at: Date | null = null, fill: Partial<CalEdit> = {}) {
  const cals = calTargets();
  if (!cals.length || calKept()) return false;
  let s: Date | null = at;
  if (!s) { s = new Date(cal.cursor); s.setHours(Cal.dayNumber(s) === Cal.dayNumber(Date.now()) ? new Date().getHours() + 1 : 9, 0, 0, 0); }
  const e = new Date(s.getTime() + Cal.MS_HOUR);
  // The calendar used last on this device, else the one with the most events (not simply the first in the file).
  cal.lastCal ??= localStorage.getItem(calLastKey());
  const most = (calWritable().length ? calWritable() : cals).reduce((a, c) => ((c.events?.length || 0) > (a.events?.length || 0) ? c : a));
  calEditOpen({ isNew: true, cal: cals.some((c) => c.id === cal.lastCal) ? cal.lastCal! : most.id, uid: Cal.newUid(), title: '', allDay: false,
    date: calYmd(s), time: calHm(s), endDate: calYmd(e), endTime: calHm(e), location: '', notes: '', photos: [], alarm: '', category: '', accent: '', more: false, mode: '',
    ...calRepeatState(null, s), ...fill });
  renderBox();
  calEditBox()?.querySelector<HTMLElement>('input[name=title]')?.focus();
  return true;
}

/** Opens an occurrence: a series opens at the day clicked, and saving asks whether the change is for that day only. */
export function calOpen(i: Occ) {
  if (calKept()) return;
  const ev = i.event;
  const s = new Date(i.start);
  const e = new Date(Math.max(i.end, i.start));
  const lastDay = ev.allDay ? Cal.addDays(e, Cal.dayNumber(e) > Cal.dayNumber(s) && e.getHours() === 0 && e.getMinutes() === 0 ? -1 : 0) : e;
  calEditOpen({ isNew: false, managed: i.managed, cal: i.cal.id, from: i.cal.id, uid: ev.uid, at: i.start, title: ev.title, allDay: !!ev.allDay, recurring: i.recurring || !!msEventOf(ev)?.series, people: msPeople(ev),
    date: calYmd(s), time: calHm(s), endDate: calYmd(lastDay), endTime: calHm(e), location: ev.location || '', notes: ev.notes || ev.description || '',
    photos: calPhotosOf(ev),
    alarm: ev.alarmMinutes === '' || ev.alarmMinutes == null || Number.isNaN(+ev.alarmMinutes) ? '' : String(+ev.alarmMinutes),
    category: ev.category || '', accent: Cal.isHexColor(ev.accent) ? ev.accent!.toLowerCase() : '', more: !!(ev.category || ev.accent),
    mode: Object.hasOwn(MEET_LABELS, String(ev.mode)) ? ev.mode as MeetMode : '',
    ...calRepeatState(ev.rrule, s) });
  renderBox();
}

/** "7", "730", "7:30", "15.30" or "1530" -> "07:30" style; "" clears the time; anything else is null. */
export function parseTime(typed: string) {
  const s = typed.trim();
  if (!s) return '';
  const m = s.match(/^(\d{1,2})(?:[:.]?(\d{2}))?$/);
  if (!m || Number(m[1]) > 23 || Number(m[2] || 0) > 59) return null;
  return `${m[1]!.padStart(2, '0')}:${m[2] || '00'}`;
}

/** A day typed as text, always day.month.year: `<input type="date">` follows the system (x270 speaks en_US, mm/dd/yyyy).
 *  "25.11.2026", "25. 11. 26", "25.11." (that day nearest to `was`, else to today) or "2026-11-25" -> "2026-11-25";
 *  "" clears; else null. */
export function parseDay(typed: string, was = '') {
  const s = typed.trim();
  if (!s) return '';
  const iso = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  const m = iso ? [, iso[3], iso[2], iso[1]] : s.match(/^(\d{1,2})\s*[./-]\s*(\d{1,2})\s*(?:[./-]\s*(\d{2}|\d{4})?\s*)?$/);
  if (!m) return null;
  const near = /^\d{4}-\d\d-\d\d$/.test(was) ? calDate(was) : Cal.startOfDay(Date.now());
  const y = m[3] ? (m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3]))
    : [-1, 0, 1].map((k) => near.getFullYear() + k).filter((y) => new Date(y, (m[2] as unknown as number) - 1, m[1] as unknown as number).getDate() === Number(m[1])).sort((a, b) => Math.abs((new Date(a, (m[2] as unknown as number) - 1, m[1] as unknown as number) as unknown as number) - (near as unknown as number)) - Math.abs((new Date(b, (m[2] as unknown as number) - 1, m[1] as unknown as number) as unknown as number) - (near as unknown as number)))[0]!;
  const d = new Date(y, (m[2] as unknown as number) - 1, m[1] as unknown as number);
  if (d.getFullYear() !== y || d.getMonth() !== (m[2] as unknown as number) - 1 || d.getDate() !== Number(m[1])) return null; // 31.2. is no day
  return `${y}-${pad(m[2] as unknown as number)}-${pad(m[1] as unknown as number)}`;
}
/** "2026-11-25" -> "25.11.2026". */
export const showDay = (iso: string | undefined) => { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso || ''); return m ? `${+m[3]!}.${+m[2]!}.${m[1]}` : iso || ''; };

/** Half-typed times and days by data-root: a redraw (a sync, or a panel drawn whole) brings the field back with what was typed. */
export const hmDrafts = new Map<string, string>();
/** What the field `root` is (HM or DAY), for hmWrong. */
export const hmKinds = new Map<string, FieldKind>();
/** Whether the field `root` holds a time or day that is not one: then nothing saves or schedules with it. */
export const hmWrong = (root: string) => hmDrafts.has(root) && !(hmKinds.get(root) || HM).parse(hmDrafts.get(root)!, '');
/** The first of `roots` holding a wrong time or day gets the keys (its copy on top); false when all are right. */
export function hmStop(...roots: string[]) {
  const bad = roots.find(hmWrong);
  if (!bad) return false;
  [...document.querySelectorAll<HTMLElement>(`[data-root="${CSS.escape(bad)}"]`)].pop()?.focus();
  return true;
}
export const HM: FieldKind = { parse: (v) => parseTime(v), show: (v) => v, cls: 'hm', placeholder: () => 'hh:mm', maxlength: 5,
  step: (v, up) => { const [hh, mm] = v.split(':').map(Number) as [number, number]; const m = (Math.round((hh * 60 + mm) / 15) * 15 + (up ? 15 : -15) + 1440) % 1440; return `${pad(Math.floor(m / 60))}:${pad(m % 60)}`; } };
export const DAY: FieldKind = { parse: parseDay, show: showDay, cls: 'day', placeholder: () => T('d.m.rrrr'), maxlength: 12,
  step: (v, up) => calYmd(Cal.addDays(calDate(v), up ? 1 : -1)) };
/** A time of day (hmInput) or a day (dayInput) typed as text, never the system's AM/PM or mm/dd/yyyy. A time: "8",
 *  "830", "8:30" all mean half past eight, ↑/↓ step a quarter; a day: "25.11.2026" or "25.11.", ↑/↓ a day. A wrong
 *  one stays, marked, and its Enter does nothing else. `get` reads the kept value ("HH:MM", "YYYY-MM-DD"), `put`
 *  takes a new one: the change comes on blur, also under a mouse click or inside a redraw that takes the field away.
 *  `root` is the field's data-root. */
export const hmInput = (o: FieldOpts) => typedInput(HM, o);
export const dayInput = (o: FieldOpts) => typedInput(DAY, o);
export function typedInput(kind: FieldKind, { get, put, root, ...props }: FieldOpts) {
  hmKinds.set(root, kind);
  const take = (el: HTMLInputElement) => {
    const was = el.hasAttribute('aria-invalid');
    const t = kind.parse(el.value, get());
    // A wrong or empty one stays, marked, and nothing saves or schedules with it (hmWrong) until it is right.
    if (!t) { hmDrafts.set(root, el.value); el.setAttribute('aria-invalid', 'true'); return false; }
    hmDrafts.delete(root);
    el.removeAttribute('aria-invalid');
    el.value = kind.show(t);
    if (t !== get() || was) put(t); // the same one typed over a wrong one: the complaint about it goes
    return true;
  };
  return h('input', {
    value: hmDrafts.get(root) ?? kind.show(get()), placeholder: kind.placeholder(), inputmode: kind === HM ? 'numeric' : 'decimal', maxlength: kind.maxlength,
    spellcheck: false, autocomplete: 'off', 'data-root': root, 'aria-invalid': hmWrong(root) ? 'true' : null, ...props,
    class: [kind.cls, props.class].filter(Boolean).join(' '),
    oninput: (e: On<Event, HTMLInputElement>) => { hmDrafts.set(root, e.currentTarget.value); },
    // Blur too: a field drawn anew holds the typed text as its value, so leaving it fires no change.
    // Not while the window is away (Alt+Tab): the field still holds the keys and the rest comes later.
    onchange: (e: On<Event, HTMLInputElement>) => { if (!patching && document.hasFocus()) take(e.currentTarget); },
    onblur: (e: On<Event, HTMLInputElement>) => { if (!patching && document.hasFocus()) take(e.currentTarget); },
    onkeydown: (e: On<KeyboardEvent, HTMLInputElement>) => {
      // Taken before the form or the list acts on Enter; a wrong one saves or schedules nothing.
      if (e.key === 'Enter' && !take(e.currentTarget)) { e.preventDefault(); e.stopPropagation(); }
      else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
        e.preventDefault();
        const v = kind.parse(e.currentTarget.value, get()) || get();
        if (!v) return;
        e.currentTarget.value = kind.show(kind.step(v, e.key === 'ArrowUp'));
        take(e.currentTarget);
      }
    },
  });
}

export function calEditor() {
  const ed = cal.edit!;
  const redraw = (k: string) => k === 'allDay' || k === 'repeat' || k === 'ending' || k === 'monthMode' || k === 'more' || k === 'cal';
  const set = (k: keyof CalEdit) => (e: On<Event, HTMLInputElement>) => {
    (ed as Record<string, unknown>)[k] = e.target.type === 'checkbox' ? e.target.checked : e.target.value;
    if (['repeat', 'interval', 'ending', 'count', 'until', 'monthMode'].includes(k)) ed.ruleTouched = true;
    ed.error = '';
    if (redraw(k)) renderBox();
  };
  // Moving the start drags the end along so the length stays, and a weekly series' days follow (as in Kalendarix).
  const moveStart = (k: 'date') => (v: string) => {
    const before = calDate(ed.date, ed.allDay ? '00:00' : ed.time);
    ed[k] = v;
    ed.error = '';
    const after = calDate(ed.date, ed.allDay ? '00:00' : ed.time);
    if (Number.isNaN(after.getTime()) || Number.isNaN(before.getTime())) return renderBox();
    // The end moves from its kept day and time; a wrong one typed there gives way to the moved one, as with putStart.
    const end = new Date(calDate(ed.endDate, ed.allDay ? '00:00' : ed.endTime).getTime() + ((after as unknown as number) - (before as unknown as number)));
    if (!Number.isNaN(end.getTime())) { ed.endDate = calYmd(end); if (!ed.allDay) ed.endTime = calHm(end); hmDrafts.delete('__calEndDate'); hmDrafts.delete('__calEndTime'); }
    const days = Cal.dayNumber(after) - Cal.dayNumber(before);
    if (days && !ed.daysTouched) ed.byday = ed.byday.map((i) => (((i + days) % 7) + 7) % 7);
    renderBox();
  };
  // A new start time moves the end along too, but only the end's fields are written, without a redraw: a panel drawn
  // whole would take the field, the next click or the keys from under Karchi. The day stays, so the series' days too.
  const putStart = (t: string) => {
    const before = calDate(ed.date, ed.time), after = calDate(ed.date, t);
    ed.time = t;
    ed.error = '';
    const end = new Date(calDate(ed.endDate, ed.endTime).getTime() + ((after as unknown as number) - (before as unknown as number)));
    if (Number.isNaN(end.getTime())) return;
    ed.endDate = calYmd(end);
    ed.endTime = calHm(end);
    hmDrafts.delete('__calEndDate');
    hmDrafts.delete('__calEndTime');
    calWhenShown();
  };
  // Both copies of the editor (home, and the panel over it) show the times; a fixed time clears the old complaint
  // (hidden, not taken out: the buttons under it must not move under a click already pressed).
  const calWhenShown = () => {
    for (const [root, v] of [['__calTime', ed.time], ['__calEndDate', showDay(ed.endDate)], ['__calEndTime', ed.endTime]] as [string, string][]) {
      for (const el of document.querySelectorAll<HTMLInputElement>(`[data-root="${root}"]`)) {
        if (el === document.activeElement) continue;
        const wrong = hmWrong(root);
        el.value = wrong ? hmDrafts.get(root)! : v;
        if (wrong) el.setAttribute('aria-invalid', 'true'); else el.removeAttribute('aria-invalid');
      }
    }
    if (!ed.error) for (const el of document.querySelectorAll<HTMLElement>('.caledit > .err')) el.style.visibility = 'hidden';
  };
  const close = () => { cal.edit = null; renderBox(); };
  const repeatLine = ed.repeat === 'none' ? '' : calRepeatText(calRuleOf(ed, calDate(ed.date)), calDate(ed.date));
  if (ed.managed) {
    const ev = cal.doc!.calendars.find((c) => c.id === ed.from)?.events.find((x) => x.uid === ed.uid);
    return h('div', { class: 'caledit' }, h('h3', {}, ed.title),
      h('p', {}, ed.allDay ? T`${showDay(ed.date)} celý deň` : `${showDay(ed.date)} ${ed.time} – ${ed.endTime}`),
      ev?.rrule?.FREQ ? h('p', {}, T`Opakuje sa ${calRepeatText(ev.rrule, Date.parse(ev.start))}`) : null,
      ed.location ? h('p', {}, ed.location) : null, ed.notes ? h('p', { class: 'calnotes' }, ed.notes) : null,
      h('p', { class: 'bline' }, T('Túto udalosť zapisuje synchronizácia (rozvrh), tu sa nemení.')),
      h('div', { class: 'calbtns' }, h('button', { class: 'primary', onclick: close }, T('Zavrieť'))));
  }
  // An Outlook event stays in its calendar and one of Weft's in Weft's; a new one goes to either.
  const ms = isMsCal(ed.cal);
  const cals = ed.isNew ? calTargets() : ms ? msWritable().filter((c) => c.id === ed.from) : calWritable();
  const msOld = ms && !ed.isNew ? msCalendars().find((c) => c.id === ed.from)?.events.find((e) => e.uid === ed.uid) : undefined;
  const ref = calDate(ed.date);
  const freq = ed.repeat === 'WORKDAYS' ? 'DAILY' : ed.repeat;
  const toggleDay = (i: number) => () => { ed.byday = ed.byday.includes(i) ? ed.byday.filter((x) => x !== i) : [...ed.byday, i]; ed.daysTouched = ed.ruleTouched = true; renderBox(); };
  const repeat = ed.repeat === 'none' ? null : h('div', { class: 'calrepeat' },
    ed.repeat === 'WORKDAYS' ? null : h('label', {}, T('každých '), h('input', { type: 'number', min: 1, max: 99, value: ed.interval, 'aria-label': 'Interval', oninput: set('interval'), onchange: () => renderBox() }), ` ${CAL_UNITS[freq]}`),
    freq === 'WEEKLY' ? h('div', { class: 'caldays', role: 'group', 'aria-label': T('Dni v týždni') }, WD_SHORT.map((d, i) =>
      h('button', { type: 'button', class: ed.byday.includes(i) ? 'on' : '', 'aria-pressed': String(ed.byday.includes(i)), onclick: toggleDay(i) }, d))) : null,
    freq === 'MONTHLY' ? h('select', { 'aria-label': T('Ktorý deň v mesiaci'), onchange: set('monthMode') },
      h('option', { value: 'date', selected: ed.monthMode === 'date' }, T`dňa ${ref.getDate()}.`),
      h('option', { value: 'nth', selected: ed.monthMode === 'nth' }, `${nth(nthOf(ref))} ${WD_ON[weekdayIndex(ref)]}`),
      isLastOf(ref) || ed.monthMode === 'last' ? h('option', { value: 'last', selected: ed.monthMode === 'last' }, `${calRepeatText({ FREQ: 'MONTHLY', BYDAY: [`-1${Cal.WEEKDAYS[weekdayIndex(ref)]}`] }, ref).replace(`${T('každý mesiac')} ${T`v ${''}`}`, '')}`) : null,
      ed.monthMode === 'kept' ? h('option', { value: 'kept', selected: true }, T('ako je zapísané')) : null) : null,
    h('label', {}, 'koniec ', h('select', { 'aria-label': T('Koniec opakovania'), onchange: set('ending') },
      [['never', 'nikdy'], ['count', T('po počte')], ['until', T('dátumom')]].map(([v, l]) => h('option', { value: v, selected: ed.ending === v }, l)))),
    ed.ending === 'count' ? h('label', {}, h('input', { type: 'number', min: 1, max: 999, value: ed.count, 'aria-label': T('Počet opakovaní'), oninput: set('count'), onchange: () => renderBox() }), T(' -krát')) : null,
    ed.ending === 'until' ? dayInput({ root: '__calUntil', get: () => ed.until, put: (d: string) => { ed.until = d; ed.ruleTouched = true; ed.error = ''; renderBox(); }, 'aria-label': T('Opakuje sa do') }) : null,
    h('p', { class: 'bline calrule' }, repeatLine ? T`Opakuje sa ${repeatLine}.` : ''));
  const cats = Cal.categoryList(cal.doc!);
  const more = !ed.more ? h('button', { class: 'ghost calmore', type: 'button', onclick: () => { ed.more = true; renderBox(); } }, T('Kategória a druhá farba'))
    : [h('label', { class: 'calfield' }, T('Kategória '), h('select', { onchange: set('category') },
        h('option', { value: '', selected: !ed.category }, T('podľa kalendára')),
        cats.map((c) => h('option', { value: c.id, selected: ed.category === c.id }, c.name)),
        ed.category && !cats.some((c) => c.id === ed.category) ? h('option', { value: ed.category, selected: true }, ed.category) : null)),
      h('div', { class: 'calaccent', role: 'group', 'aria-label': T('Druhá farba') },
        h('button', { type: 'button', class: !ed.accent ? 'on none' : 'none', 'aria-pressed': String(!ed.accent), onclick: () => { ed.accent = ''; renderBox(); } }, T('Žiadna')),
        Cal.ACCENT_PALETTE.map((c) => h('button', { type: 'button', class: ed.accent === c ? 'on' : '', title: colorName(c), 'aria-label': T`Druhá farba ${colorName(c)}`, 'aria-pressed': String(ed.accent === c), style: { background: c }, onclick: () => { ed.accent = c; renderBox(); } })))];
  const recurring = ed.recurring && !ed.isNew;
  const first = !recurring || calFirstOccurrence(ed);
  let buttons: HTMLElement;
  // Outlook moves a whole series only by its own rule, so a new time here is this occurrence's.
  const msTimed = ms && ed.asking === 'save' && msMoves(ed, ed.allDay ? calDate(ed.date) : calDate(ed.date, ed.time), ed.allDay ? Cal.addDays(calDate(ed.endDate), 1) : calDate(ed.endDate, ed.endTime));
  if (ed.asking === 'save') {
    buttons = h('div', { class: 'calbtns calask' }, h('span', {}, msTimed ? T('Opakuje sa. Nový čas dostane:') : T('Opakuje sa. Zmeniť:')),
      ed.ruleTouched ? null : h('button', { type: 'button', class: 'ghost', 'data-root': '__calAskOne', onclick: () => calSubmit('one') }, T('Len túto')),
      first ? null : h('button', { type: 'button', class: 'ghost', 'data-root': '__calAskFollowing', onclick: () => calSubmit('following') }, T('Túto a ďalšie')),
      msTimed ? null : h('button', { type: 'button', class: 'primary', 'data-root': '__calAskAll', onclick: () => calSubmit('all') }, T('Celú sériu')),
      h('button', { type: 'button', class: 'ghost', onclick: () => { ed.asking = null; renderBox(); calEditBox()?.querySelector<HTMLElement>('.calbtns button.primary')?.focus(); } }, T('Späť')));
  } else if (ed.asking === 'del') {
    buttons = h('div', { class: 'calbtns calask' }, h('span', {}, recurring ? T('Opakuje sa. Zmazať:') : T`Zmazať „${ed.title}“?`, msDeleteNote(ed.from, ed.uid)),
      recurring ? h('button', { type: 'button', class: 'ghost danger', onclick: () => calDeleteOcc(cal.edit!, 'one') }, T('Len túto')) : null,
      recurring && !first ? h('button', { type: 'button', class: 'ghost danger', onclick: () => calDeleteOcc(cal.edit!, 'following') }, T('Túto a ďalšie')) : null,
      h('button', { type: 'button', class: 'ghost danger', onclick: () => calDeleteOcc(cal.edit!, 'all') }, recurring ? T('Celú sériu') : T('Zmazať')),
      h('button', { type: 'button', class: 'ghost', onclick: () => { ed.asking = null; renderBox(); calEditBox()?.querySelector<HTMLElement>('.calbtns .danger')?.focus(); } }, T('Späť')));
  } else {
    buttons = h('div', { class: 'calbtns' },
      h('button', { class: 'primary', type: 'submit', disabled: !!ed.msBusy }, ed.msBusy ? T('Ukladám…') : ed.saveAfter ? T('Uložím po nahratí fotky…') : ms && ed.people?.trim() ? (ed.isNew ? T('Uložiť a pozvať') : T('Uložiť a dať vedieť')) : T('Uložiť')),
      h('button', { class: 'ghost', type: 'button', onclick: close }, T('Zrušiť')),
      ed.isNew ? null : h('button', { class: 'ghost danger', type: 'button', onclick: () => { ed.asking = 'del'; renderBox(); calEditBox()?.querySelector<HTMLElement>('.calask .danger')?.focus(); } }, T('Zmazať')));
  }
  return h('form', {
    class: 'caledit', onsubmit: (e: On<Event, HTMLFormElement>) => { e.preventDefault(); calSubmit(); },
    // Ctrl+Enter saves from any field, the note too, as it sends a message.
    onkeydown: (e: On<KeyboardEvent, HTMLFormElement>) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && !ed.asking) { e.preventDefault(); e.stopPropagation(); e.currentTarget.requestSubmit(); } },
  },
    h('input', { name: 'title', value: ed.title, placeholder: T('Názov'), required: true, oninput: set('title'), 'data-root': '__calTitle' }),
    h('div', { class: 'calwhen' },
      dayInput({ root: '__calDate', get: () => ed.date, put: moveStart('date'), required: true, 'aria-label': T('Začiatok') }),
      ed.allDay ? null : hmInput({ root: '__calTime', get: () => ed.time, put: putStart, required: true, 'aria-label': T('Čas začiatku') }),
      '–',
      dayInput({ root: '__calEndDate', get: () => ed.endDate, put: (d: string) => { ed.endDate = d; ed.error = ''; calWhenShown(); }, required: true, 'aria-label': T('Koniec') }),
      ed.allDay ? null : hmInput({ root: '__calEndTime', get: () => ed.endTime, put: (t: string) => { ed.endTime = t; ed.error = ''; calWhenShown(); }, required: true, 'aria-label': T('Čas konca') }),
      h('label', { class: 'bcheck' }, h('input', { type: 'checkbox', checked: ed.allDay, onchange: set('allDay') }), T('celý deň'))), // ui-ignore: the event editor's own form, not Settings
    msOld ? null : h('select', { class: 'calrepeat-kind', 'aria-label': T('Opakovanie'), onchange: (e: On<Event, HTMLInputElement>) => { set('repeat')(e); if (ed.repeat === 'WEEKLY' && !ed.byday.length) ed.byday = [weekdayIndex(ref)]; renderBox(); } },
      CAL_REPEATS.map(([v, l]) => h('option', { value: v, selected: ed.repeat === v }, l))),
    msOld ? null : repeat,
    h('select', { 'aria-label': T('Kalendár'), onchange: set('cal') }, cals.map((c) => h('option', { value: c.id, selected: c.id === ed.cal }, c.name))),
    h('select', { 'aria-label': T('Pripomienka'), onchange: set('alarm') },
      h('option', { value: '', selected: ed.alarm === '' }, T('Bez pripomienky')),
      [...new Set([...CAL_ALARMS.map(([m]) => m), ...(ed.alarm === '' ? [] : [+ed.alarm])])].sort((a, b) => a - b)
        .map((m) => h('option', { value: String(m), selected: ed.alarm === String(m) }, T`Pripomenúť ${alarmLabel(m)}`))),
    ms ? msPeopleField(ed, () => { ed.error = ''; const b = calEditBox()?.querySelector<HTMLElement>('.calbtns button[type=submit]'); if (b && !ed.msBusy) b.textContent = !ed.people?.trim() ? T('Uložiť') : ed.isNew ? T('Uložiť a pozvať') : T('Uložiť a dať vedieť'); }) : null,
    h('div', { class: 'calmode' },
      ms ? null : h('select', { 'aria-label': T('Spôsob'), onchange: (e: On<Event, HTMLInputElement>) => { set('mode')(e); renderBox(); } },
        h('option', { value: '', selected: ed.mode === '' }, T('Spôsob: neuvedený')),
        (['video', 'call', 'inperson'] as MeetMode[]).map((m) => h('option', { value: m, selected: ed.mode === m }, MEET_LABELS[m]))),
      h('input', { value: ed.location, placeholder: ed.mode === 'video' ? T('Odkaz na hovor') : ed.mode === 'call' ? T('Číslo alebo kto volá') : T('Miesto'), oninput: set('location') })),
    ed.isNew && !ed.allDay && (ms || (ed.mode === 'video' && teamsConnected() && !meetLink(ed.location)))
      ? h('label', { class: 'bcheck' }, h('input', { type: 'checkbox', checked: !!ed.teams, onchange: set('teams') }), T('Vytvoriť Teams stretnutie s odkazom')) : null, // ui-ignore: the event editor's own form, not Settings
    // Teams keeps how to join in a meeting's description, so that one is changed only in Outlook.
    msOld && msEventOf(msOld)?.online ? (ed.notes ? h('p', { class: 'calnotes' }, ed.notes) : null)
      : h('textarea', { value: ed.notes, placeholder: ms ? T('Poznámka') : T('Poznámka (aj fotka cez Ctrl+V)'), rows: 3, oninput: set('notes'), onpaste: (e: ClipboardEvent) => { if (!ms) calPastePhotos(e, ed); } }),
    ms && !ed.photos.length ? null : calPhotoStrip(ed.photos, ed.title, Date.now(), ed),
    ms ? null : more,
    // Once shown, the complaint keeps its place (hidden when fixed) while the editor is open: Uložiť never moves under a press.
    ed.error || ed.errShown ? h('div', { class: 'err', style: ed.error ? null : { visibility: 'hidden' } }, ed.error || ' ') : null,
    buttons);
}

/** An event's photos: the mxc:// addresses it keeps (another program may have written anything there). */
export const calPhotosOf = (ev: Cal.CalEvent) => (Array.isArray(ev.photos) ? ev.photos.filter((u): u is string => typeof u === 'string' && u.startsWith('mxc://')) : []);
/** Ctrl+V in the editor's note: each pasted picture is uploaded to the homeserver and kept with the event (a ticket, a
 *  screenshot of a connection); pasted text still goes into the note. */
export function calPastePhotos(e: ClipboardEvent, ed: CalEdit) {
  const files = [...(e.clipboardData?.files || [])].filter((f) => f.type.startsWith('image/'));
  if (!files.length) return;
  if (!e.clipboardData?.types.includes('text/plain')) e.preventDefault();
  void calAddPhotos(files, ed);
}
export async function calAddPhotos(files: File[], ed: CalEdit) {
  ed.photoError = '';
  ed.adding = (ed.adding || 0) + files.length;
  renderBox();
  for (const file of files) {
    try {
      const up = await fileContent(file.name ? file : new File([file], 'fotka.png', { type: file.type }));
      ed.photos = [...ed.photos, up.url];
    } catch {
      ed.photoError = T('Fotku sa nepodarilo nahrať. Skús ju vložiť znova.');
      ed.saveAfter = undefined; // a waiting Uložiť never saves without it, also when another photo comes meanwhile
    }
    ed.adding!--;
    renderBox();
  }
  // Uložiť pressed meanwhile: save now (a failed photo dropped it: the editor stays open with the complaint).
  const after = ed.saveAfter;
  if (ed.adding || !after || cal.edit !== ed) return;
  ed.saveAfter = undefined;
  calSubmit(after.scope);
}
/** The photos under a note: small, a click shows them large (the viewer, where Ctrl+C copies one); in the editor
 *  (`ed`) each has „Odobrať“, and a picker adds more. */
export function calPhotoStrip(photos: string[], title: string, ts: number, ed: CalEdit | null = null) {
  if (!photos.length && !ed) return null;
  const pick = ed ? h('label', { class: 'ghost calphotoadd', title: T('Fotku vložíš aj cez Ctrl+V do poznámky') }, icon('images'), h('span', {}, ed.adding ? T('Nahrávam…') : T('Pridať fotku')),
    h('input', { type: 'file', accept: 'image/*', multiple: true, hidden: true, onchange: (e: On<Event, HTMLInputElement>) => { const files = [...(e.currentTarget.files || [])]; e.currentTarget.value = ''; if (files.length) void calAddPhotos(files, ed); } })) : null;
  return h('div', { class: 'calphotos' },
    photos.map((url) => h('div', { class: 'calphoto', 'data-key': url },
      h('button', { type: 'button', class: 'mthumb', title: T('Ukázať veľkú'), onclick: () => openOverlay('image', { photos, title, ts, event: url, zoom: 1, x: 0, y: 0 }) },
        mediaInPlace(url, 96, (src) => h('img', { src, alt: '' }), () => h('span', { class: 'mwait' }))),
      ed ? h('button', { type: 'button', class: 'ghost', onclick: () => { ed.photos = ed.photos.filter((x) => x !== url); renderBox(); } }, icon('close'), h('span', {}, T('Odobrať'))) : null)),
    pick,
    ed?.photoError ? h('p', { class: 'err' }, ed.photoError) : null);
}

/** Whether the occurrence being edited is the series' first, so "this and the following" would be the whole series. */
export function calFirstOccurrence(ed: CalEdit) {
  const ev = calEvent(ed.from, ed.uid);
  return !ev || !Cal.countBefore(ev, ed.at!);
}
export const calEvent = (calId: string | undefined, uid: string): Cal.CalEvent | undefined => cal.doc?.calendars.find((c) => c.id === calId)?.events.find((e) => e.uid === uid);

/** The event as the editor has it: times, texts, reminder, colours (not the uid or repetition). */
export function calFields(ed: CalEdit, old: Partial<Cal.CalEvent> = {}) {
  const start = ed.allDay ? calDate(ed.date) : calDate(ed.date, ed.time);
  const end = ed.allDay ? Cal.addDays(calDate(ed.endDate), 1) : calDate(ed.endDate, ed.endTime);
  const out: Partial<Cal.CalEvent> = { title: ed.title.trim(), start: start.toISOString(), end: end.toISOString(), allDay: ed.allDay,
    location: ed.location.trim(), notes: ed.notes, description: ed.notes, alarmMinutes: ed.alarm === '' ? '' : +ed.alarm };
  if (ed.photos.length || old.photos?.length) out.photos = ed.photos;
  if (ed.mode || old.mode) out.mode = ed.mode;
  const link = meetLink(out.location)?.link;
  if (link || old.joinUrl) out.joinUrl = link || (old.joinUrl && out.location === old.location ? old.joinUrl : '');
  // Cleared colours are written empty: the asus copy keeps fields a change leaves out.
  if (ed.category || old.category) out.category = ed.category;
  if (ed.accent || old.accent) out.accent = ed.accent;
  return out;
}

export function calSubmit(scope: 'one' | 'following' | 'all' | null = null) {
  const ed = cal.edit!;
  if (ed.adding) { ed.saveAfter = { scope }; ed.asking = null; renderBox(); return; }
  const start = ed.allDay ? calDate(ed.date) : calDate(ed.date, ed.time);
  const end = ed.allDay ? Cal.addDays(calDate(ed.endDate), 1) : calDate(ed.endDate, ed.endTime);
  const fail = (text: string) => { ed.error = text; ed.errShown = true; ed.asking = null; renderBox(); };
  if (!ed.title.trim()) return fail(T('Zadaj názov.'));
  if (hmStop('__calDate', '__calEndDate') || (ed.repeat !== 'none' && ed.ending === 'until' && hmStop('__calUntil'))) return fail(T('Deň napíš ako 25.11.2026 alebo 25.11.'));
  if (!ed.allDay && hmStop('__calTime', '__calEndTime')) return fail(T('Čas napíš ako 7:30 alebo 1930.'));
  if ([start, end].some((d) => Number.isNaN(d.getTime()))) return fail(T('Doplň dátum a čas.'));
  if (end < start || ((end as unknown as number) - (start as unknown as number) === 0 && ed.allDay)) return fail(T('Koniec je pred začiatkom.'));
  if (ed.repeat !== 'none' && ed.ending === 'until' && !(calDate(ed.until) >= Cal.startOfDay(start))) return fail(T('Opakovanie končí pred začiatkom.'));
  if (ed.repeat === 'WEEKLY' && !ed.byday.length) return fail(T('Vyber aspoň jeden deň v týždni.'));
  if (isMsCal(ed.cal) && ed.photos.length) return fail(T('Fotky sa do Teams kalendára neukladajú, daj ich preč alebo vyber iný kalendár.'));
  if (ed.isNew) {
    cal.lastCal = ed.cal;
    localStorage.setItem(calLastKey(), ed.cal);
  }
  if (isMsCal(ed.cal)) {
    if (ed.msBusy) return;
    if (ed.recurring && !ed.isNew && !scope) {
      ed.asking = 'save';
      renderHome();
      calEditBox()?.querySelector<HTMLElement>('.calask button')?.focus();
      return;
    }
    ed.msBusy = true;
    ed.asking = null;
    renderHome();
    msSave(ed, start, end, scope).then(() => { if (cal.edit === ed) cal.edit = null; renderHome(); calKeysBack(); },
      (e: Error) => { ed.msBusy = false; if (cal.edit === ed) fail(e.message); else alert(T`Udalosť sa neuložila: ${e.message}`); });
    return;
  }
  const place = (event: Cal.CalEvent, from: string | undefined = ed.from): CalOp[] => (from && from !== ed.cal ? [{ op: 'del', cal: from, uid: event.uid }] as CalOp[] : [] as CalOp[]).concat({ op: 'put', cal: ed.cal, event });
  if (ed.isNew && ed.teams && ed.mode === 'video' && !ed.allDay && !meetLink(ed.location)) {
    // A Teams meeting first: its link goes into the event, the meeting into the Teams calendar.
    if (ed.teamsBusy) return;
    ed.teamsBusy = true;
    renderHome();
    teamsMeeting(ed.title.trim(), start.getTime(), end.getTime()).then((url) => {
      ed.teamsBusy = false;
      if (cal.edit !== ed) return;
      if (url) ed.location = url;
      ed.teams = false;
      calSubmit(scope);
    }, (e: Error) => { ed.teamsBusy = false; fail(T`Teams stretnutie nevzniklo: ${e.message}`); });
    return;
  }
  if (ed.isNew) return calSave([{ op: 'put', cal: ed.cal, event: { uid: ed.uid, ...calFields(ed), rrule: calRuleOf(ed, start), exdates: [] } as Cal.CalEvent }]);
  const old = calEvent(ed.from, ed.uid);
  if (!old) return fail(T('Udalosť medzitým zmizla.'));
  if (!ed.recurring) return calSave(place({ ...old, ...calFields(ed, old), rrule: calRuleOf(ed, start) }));
  if (!scope) { // the keys go to the answer, also after Enter in a field
    ed.asking = 'save';
    renderHome();
    calEditBox()?.querySelector<HTMLElement>('.calask button')?.focus();
    return;
  }
  const at = ed.at!;
  const days = Cal.dayNumber(start) - Cal.dayNumber(at);
  if (scope === 'one') {
    return calSave([{ op: 'put', cal: ed.from, event: { ...old, exdates: [...(old.exdates || []), new Date(at).toISOString()] } },
      { op: 'put', cal: ed.cal, event: { ...old, uid: Cal.newUid(), ...calFields(ed, old), rrule: null, exdates: [] } }]);
  }
  const cut = scope === 'following' ? Cal.endBefore(old, at) : null;
  if (cut) {
    const rule = calRuleOf(ed, start, start);
    if (rule?.COUNT && ed.ending === 'count' && !ed.ruleTouched) rule.COUNT = Math.max(1, rule.COUNT - Cal.countBefore(old, at));
    const later = (old.exdates || []).filter((d) => Date.parse(d) >= at).map((d) => Cal.shiftDays(d, days));
    return calSave([{ op: 'put', cal: ed.from, event: cut },
      { op: 'put', cal: ed.cal, event: { ...old, uid: Cal.newUid(), ...calFields(ed, old), rrule: rule, exdates: later } }]);
  }
  // The whole series moves as the shown occurrence moved, by days and by the clock.
  const first = new Date(old.start);
  const minutes = ed.allDay ? 0 : Cal.minuteOfDay(start) - Cal.minuteOfDay(at);
  const s0 = new Date(first.getFullYear(), first.getMonth(), first.getDate() + days, ed.allDay ? 0 : first.getHours(), ed.allDay ? 0 : first.getMinutes() + minutes);
  const rule = calRuleOf(ed, start, s0, days ? at : null);
  // A series on "the 3rd Wednesday" starts on one, or its first month would be dropped.
  const anchored = Cal.anchorStart(rule, s0, s0);
  if (anchored) s0.setTime(anchored.getTime());
  const e0 = ed.allDay ? Cal.addDays(s0, Cal.dayNumber(end) - Cal.dayNumber(start)) : new Date(s0.getTime() + ((end as unknown as number) - (start as unknown as number)));
  calSave(place({ ...old, ...calFields(ed, old), start: s0.toISOString(), end: e0.toISOString(), rrule: rule,
    exdates: (old.exdates || []).map((d) => Cal.shiftDays(d, days)) }));
}

/** `ed`: { from: calendar id, uid, at: the occurrence's start, recurring }, from the editor or the detail. */
export function calDeleteOcc(ed: CalRef, scope: 'one' | 'following' | 'all') {
  cal.detail = null;
  if (isMsCal(ed.from)) {
    cal.edit = null;
    renderHome();
    return void msDelete(ed.from!, ed.uid, scope === 'all');
  }
  const old = calEvent(ed.from, ed.uid);
  if (!old || scope === 'all' || !ed.recurring) return calSave([{ op: 'del', cal: ed.from, uid: ed.uid }]);
  if (scope === 'one') return calSave([{ op: 'put', cal: ed.from, event: { ...old, exdates: [...(old.exdates || []), new Date(ed.at!).toISOString()] } }]);
  const cut = Cal.endBefore(old, ed.at!);
  calSave([cut ? { op: 'put', cal: ed.from, event: cut } : { op: 'del', cal: ed.from, uid: ed.uid }]);
}

// ---- moving by dragging (as in Kalendarix: a series moves whole)

export let calDrag: CalDrag | null = null; // { i, ms, days }: the occurrence picked up, and how far into it the pointer took hold
export function calDraggable(i: Occ, grip: (e: On<DragEvent>) => Grip = () => ({})) {
  if (i.managed || i.parts?.length! > 1 || (isMsCal(i.cal.id) && !msEditable(i.cal.id, i.event))) return {};
  return { draggable: true,
    ondragstart: (e: On<DragEvent>) => { calDrag = { i, ms: 0, days: 0, ...grip(e) }; e.dataTransfer!.effectAllowed = 'move'; e.dataTransfer!.setData('text/plain', i.event.title); e.stopPropagation(); },
    ondragend: () => { calDrag = null; } };
}
/** A drop target; `at(e, drag)` says where the dragged occurrence starts now. */
export const calDropTarget = (at: (e: On<DragEvent>, d: CalDrag) => number) => ({
  ondragover: (e: On<DragEvent>) => { if (calDrag) { e.preventDefault(); e.dataTransfer!.dropEffect = 'move'; } },
  ondrop: (e: On<DragEvent>) => {
    const d = calDrag;
    calDrag = null;
    if (!d) return;
    e.preventDefault();
    e.stopPropagation();
    const to = at(e, d);
    if (to == null || Number.isNaN(to) || to === d.i.start) return;
    if (isMsCal(d.i.cal.id)) {
      if (cal.edit?.uid === d.i.event.uid) return void calKept();
      return void msMove(d.i.cal.id, d.i.event.uid, to);
    }
    const old = calEvent(d.i.cal.id, d.i.event.uid);
    // An event moved beside one being written leaves the editor open; the one being written moves only from it.
    const writing = calTouched();
    if (writing && cal.edit!.uid === d.i.event.uid && cal.edit!.from === d.i.cal.id) return void calKept();
    if (old) calSave([{ op: 'put', cal: d.i.cal.id, event: Cal.moved(old, d.i.start, to) }], writing);
  } });
/** Dropped on a day: the same time of day, and a bar picked up by its Wednesday puts that Wednesday there. */
export const calOnDay = (day: Date) => (e: On<DragEvent>, d: CalDrag) => { const s = new Date(d.i.start); return new Date(day.getFullYear(), day.getMonth(), day.getDate() - d.days, s.getHours(), s.getMinutes(), s.getSeconds()).getTime(); };

// ---- Settings → Kalendár: calendars of Karchi's own added and removed (ops addcal and delcal, kept on asus like
// events), and timetable subjects he does not want drawn (`sk.karchi.calendar` `hiddenSubjects`, this account only).

export const calNewCal: CalNewCal = { name: '', color: '', asking: null, editing: null, url: '', busy: false, note: '' }; // the new calendar being named, the one whose removal is asked, the one being edited, a subscription's address

/** Why a calendar cannot be removed here (a program fills it and would fail or bring it back), else ''. Same rule as the calendar service (undeletable). */
export function calKeep(c: Cal.Cal) {
  if (c.id === TIMETABLE_CAL) return T('plní ho rozvrh');
  if (c.sourceUrl) return ''; // a subscription may go: only a calendar that is there is refreshed
  if (Cal.isSynced({ events: [], ...(c as Partial<Cal.Cal>) } as Cal.Cal)) return T('plní ho synchronizácia');
  if (calIsTests(c.name)) return T('sem píše testy EduPage');
  return '';
}

/** Settings is drawn again whole after a change: the keys stay on the control that made it (data-focus). */
export const calKeepFocus = <T extends HTMLElement>(fn: (e: On<Event, T>) => unknown) => (e: On<Event, T>) => {
  const id = e.currentTarget.dataset.focus!;
  const back = () => document.querySelector<HTMLElement>(`.setpane [data-focus="${CSS.escape(id)}"]`)?.focus({ preventScroll: true });
  const done = fn(e);
  back();
  // A choice that waits (the browser asking about notifications) takes the keys back only when nothing else has them.
  if (done instanceof Promise) done.finally(() => { if (document.activeElement === document.body) back(); });
};

/** The accent colours by name, as a screen reader says them. */
export const COLOR_NAMES: Record<string, string> = {
  '#7fb3ff': T('modrá'), '#ffb86b': T('oranžová'), '#ff8fa3': T('ružová'), '#c49bff': T('fialová'), '#5fd4c8': T('tyrkysová'),
  '#ffe07a': T('žltá'), '#ff9de1': T('cyklámenová'), '#6fd0ff': T('blankytná'), '#e6a37a': T('hnedá'), '#b9c2ff': T('levanduľová'),
  '#d8e56a': T('limetková'), '#f58f6c': T('koralová'), '#8ee3d0': T('mätová'), '#d0a4e8': T('orgovánová'), '#c9b68a': T('béžová'),
  '#9be37a': T('zelená'),
  // Calendars of their own colour, and categories of Karchi's own (Kalendarix's CALENDAR_PALETTE, CATEGORY_PALETTE).
  '#628790': T('sivomodrá'), '#d98cb3': T('staroružová'), '#7fb8a4': T('šalviová'), '#c9a26b': T('okrová'), '#8fa3d9': T('nevädzová'),
  '#c98f7a': T('terakotová'), '#9ab86a': T('olivová'), '#b79ad6': T('ametystová'), '#a374e0': T('purpurová'), '#2f55b0': T('kráľovská modrá'),
  '#a8713f': T('škoricová'), '#6e4526': T('čokoládová'), '#e06c9f': T('malinová'), '#3aa6b9': T('petrolejová'), '#7d8a2e': T('machová'),
  '#8d99ae': T('bridlicová'),
};
export const colorName = (c: string) => COLOR_NAMES[c.toLowerCase()] || c;

/** Arrow keys move the choice of a radiogroup; Tab stops once, on the chosen one. */
export function radioKeys(ev: On<KeyboardEvent, HTMLElement>) {
  const step = ({ ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 } as Record<string, number | undefined>)[ev.key];
  const all = [...ev.currentTarget.querySelectorAll<HTMLElement>('[role=radio]')];
  const at = all.indexOf(document.activeElement as HTMLElement);
  if (!step || at < 0) return;
  ev.preventDefault();
  const to = all[(at + step + all.length) % all.length]!;
  to.click();
  document.querySelector<HTMLElement>(`.setpane [data-focus="${CSS.escape(to.dataset.focus!)}"]`)?.focus({ preventScroll: true });
}

export function calAddCalendar(color: string) {
  const name = calNewCal.name.trim();
  if (!name) return;
  if (calIsTests(name) && cal.doc?.calendars?.some((c) => calIsTests(c.name))) return alert(T('Kalendár Testy už je: doň píše testy EduPage.'));
  calNewCal.name = '';
  calNewCal.color = '';
  calSave([{ op: 'addcal', cal: Cal.newUid(), name, color }], true);
}

export function calAskDelete(id: string) {
  calNewCal.asking = id;
  render();
  // Onto Späť: a second Enter must not delete.
  document.querySelector<HTMLElement>(`.setpane [data-focus="${CSS.escape(`del-no:${id}`)}"]`)?.focus();
}
/** Späť (or Esc): the calendar stays, the keys go back to its Zmazať. */
export function calKeepCalendar(id: string) {
  calNewCal.asking = null;
  render();
  document.querySelector<HTMLElement>(`.setpane [data-focus="${CSS.escape(`del:${id}`)}"]`)?.focus();
}
export function calDeleteCalendar(id: string) {
  calNewCal.asking = null;
  if (calNewCal.editing?.id === id) calNewCal.editing = null;
  if (cal.detail?.key.startsWith(`${id}|`)) cal.detail = null;
  // An event being edited in it goes with it; a new one being written moves to a calendar that stays.
  if (cal.edit?.from === id) cal.edit = null;
  else if (cal.edit?.cal === id) {
    const to = calWritable().find((c) => c.id !== id);
    if (to) cal.edit.cal = to.id; else cal.edit = null;
  }
  calSave([{ op: 'delcal', cal: id }], true);
  document.querySelector<HTMLElement>('.calnewcal input')?.focus();
}

/** The subjects of the timetable, each once by its titleKey, named as an ordinary lesson of it is (not „Odpadlo: …“). */
export function calSubjects() {
  const tt = cal.doc?.calendars?.find((c) => c.id === TIMETABLE_CAL);
  const out = new Map<string, { key: string; plain: boolean; name: string }>();
  for (const e of tt?.events || []) {
    const key = !e.allDay && Cal.titleKey(e.title || '');
    if (!key) continue;
    const plain = !Cal.lessonChange(e);
    if (!out.has(key) || (plain && !out.get(key)!.plain)) out.set(key, { key, plain, name: (plain ? e.title : e.title.replace(/^[^:]*:/, '')).trim() });
  }
  return [...out.values()].sort((a, b) => a.name.localeCompare(b.name, 'sk'));
}
export function calSetSubject(key: string, on: boolean) {
  const off = new Set((S.account[CAL_PREFS] as CalPrefs | undefined)?.hiddenSubjects || []);
  if (on) off.delete(key); else off.add(key);
  calSetPrefs({ hiddenSubjects: [...off].sort() });
}

export function calendarSettings() {
  const v = calDefault();
  const cals = cal.doc?.calendars || [];
  const cats = Cal.categoryColors(cal.doc || {});
  const used = new Set(cals.map((c) => Cal.calendarColor(c, cats).toLowerCase()));
  const color = calNewCal.color || Cal.ACCENT_PALETTE.find((c) => !used.has(c)) || Cal.ACCENT_PALETTE[0]!;
  const subjects = calSubjects();
  const off = new Set((S.account[CAL_PREFS] as CalPrefs | undefined)?.hiddenSubjects || []);
  const paint = subjects.length ? Cal.subjectColors(cal.doc, TIMETABLE_CAL) : null;
  const row = (c: Cal.Cal) => {
    const name = c.name || T('Bez názvu');
    const keep = calKeep(c);
    const n = (c.events || []).length;
    const asking = !keep && calNewCal.asking === c.id;
    const editing = calNewCal.editing?.id === c.id;
    return [sk.row({ key: c.id, cls: 'calsetrow', label: name, lead: h('i', { class: 'caldot', style: { background: Cal.calendarColor(c, cats) } }),
      note: asking ? (n ? T`Zmazať aj s ${eventsWord(n)}?` : T('Zmazať?')) : [c.sourceUrl ? T('odber') : '', eventsCount(n), keep].filter(Boolean).join(', '),
      control: asking ? [
        h('button', { type: 'button', class: 'ghost danger', 'data-focus': `del-yes:${c.id}`, onclick: () => calDeleteCalendar(c.id) }, T('Zmazať')),
        h('button', { type: 'button', class: 'ghost', 'data-focus': `del-no:${c.id}`, onclick: () => calKeepCalendar(c.id) }, T('Späť'))]
        : [h('button', { type: 'button', class: 'ghost', 'aria-label': T`Upraviť kalendár ${name}`, 'aria-expanded': String(editing), 'data-focus': `edit:${c.id}`, onclick: () => (editing ? calStopEditing(c.id) : calEditCalendar(c)) }, T('Upraviť')),
          keep ? null : h('button', { type: 'button', class: 'ghost', 'aria-label': T`Zmazať kalendár ${name}`, 'data-focus': `del:${c.id}`, onclick: () => calAskDelete(c.id) }, T('Zmazať')),
          sk.switch(calShown(c), () => {}, { 'aria-label': T`Ukázať kalendár ${name}`, 'data-focus': `shown:${c.id}`, onchange: calKeepFocus((e: On<Event, HTMLInputElement>) => calSetShown(c.id, e.currentTarget.checked)) })] }),
    editing ? h('div', { class: 'set-sub', 'data-key': `${c.id}-edit` }, calCalendarEditor(c)) : null];
  };
  const toggle = (label: string, note: string, on: boolean, focus: string, set: (on: boolean) => unknown) =>
    sk.toggle({ label, note, on, change: () => {}, input: { 'data-focus': focus, onchange: calKeepFocus((e: On<Event, HTMLInputElement>) => set(e.currentTarget.checked)) } });
  return [
    sk.section(T('Zobrazenie'),
      sk.choice({ label: T('Otvorí sa na'), note: T('Na úvodnej ploche aj na Ctrl+D.'), value: v, options: CAL_VIEWS.map(([id, label]): [CalView, string] => [id, label]), change: () => {}, wide: true, group: { onkeydown: radioKeys },
        button: (id) => ({ tabindex: v === id ? 0 : -1, 'data-focus': `view:${id}`, onclick: calKeepFocus(() => { if (v === id) return; cal.view = id; cal.scrolled = false; putAccount(CAL_PREFS, { ...S.account[CAL_PREFS], view: id }).catch(() => alert(T('Nastavenie sa neuložilo.'))); render(); }) }) }),
      toggle(T('Čas a miesto pri názve'), T('V dni a týždni pri každej udalosti, aj pri krátkej hodine.'), calDetailsOn(), 'details', (on) => calSetPrefs({ details: on })),
      calLookSettings()),
    sk.section(T('Kalendáre'),
      sk.list('calendars', cals.map(row)),
      cal.loaded ? sk.more({ id: 'cal-add', label: T('Pridať kalendár') }, () =>
        h('form', { class: 'calnewcal', onsubmit: (e: On<Event, HTMLFormElement>) => { e.preventDefault(); calAddCalendar(color); } },
          h('input', { value: calNewCal.name, required: true, maxlength: 60, placeholder: T('Nový kalendár'), 'aria-label': T('Názov nového kalendára'),
            oninput: (e: On<Event, HTMLInputElement>) => { calNewCal.name = e.target.value; }, 'data-root': '__calNewName' }),
          h('div', { class: 'calaccent', role: 'radiogroup', 'aria-label': T('Farba nového kalendára'), onkeydown: radioKeys }, Cal.ACCENT_PALETTE.map((c) =>
            h('button', { type: 'button', role: 'radio', class: color === c ? 'on' : '', title: colorName(c), 'aria-label': colorName(c), 'aria-checked': String(color === c), tabindex: color === c ? 0 : -1,
              style: { background: c }, 'data-focus': `color:${c}`, onclick: calKeepFocus(() => { calNewCal.color = c; render(); }) }))),
          h('button', { type: 'submit', class: 'primary', 'data-focus': 'addcal' }, T('Pridať kalendár')))) : null),
    sk.foot(T('Vypnutý kalendár sa vo Wefte nekreslí a jeho udalosti ostávajú. Zmazaný zmizne aj s udalosťami.')),
    cal.loaded ? msCalendarSettings() : null,
    cal.loaded ? bookingSettings() : null,
    subjects.length ? [sk.section(T('Predmety v rozvrhu'), sk.list('cal-subjects', subjects.map((s) =>
      sk.toggle({ key: s.key, label: s.name, on: !off.has(s.key), change: () => {}, lead: h('i', { class: 'caldot', style: { background: paint!.get(s.key) } }),
        input: { 'data-focus': `subject:${s.key}`, onchange: calKeepFocus((e: On<Event, HTMLInputElement>) => calSetSubject(s.key, e.currentTarget.checked)) } })))),
    sk.foot(T('Vypnutý predmet sa v kalendári nekreslí ani nepripomína, ani keď sa supluje. Odpadnutá hodina sa nekreslí nikdy.'))] : null,
    cal.loaded ? calCategories() : null,
    cal.loaded ? calFilesSettings() : null,
    sk.section(T('Pripomienky a návrhy'),
      toggle(T('Upozorniť v čase pripomienky'), 'Notification' in window && Notification.permission === 'denied' ? T('Tento prehliadač má notifikácie Weftu zakázané.') : T('Notifikácia na zariadení, kde Weft beží; klik otvorí udalosť.'), calRemindOn(), 'remind', calSetRemind),
      toggle(T('Navrhovať udalosti zo správ'), T('Pod správou s termínom ponúkne „Pridať do kalendára“.'), calSuggestOn(), 'suggest', (on) => calSetPrefs({ suggest: on })),
      sk.more({ id: 'cal-remind-how', label: T('Ako fungujú pripomienky a návrhy') }, () => [
        h('p', {}, T('Desktopová appka beží aj so zatvoreným oknom. Kalendarix dáva každej udalosti pripomienku 2 hodiny vopred pre telefón, takže zapnuté pípne aj pri nich.')),
        h('p', {}, T('Čas v správe číta toto zariadenie; či je to naozaj plán, posúdi malý model na asuse. Text nikam inam neodchádza.'))])),
  ];
}

// ---- Settings → Kalendár: a calendar edited (Kalendarix's CalendarEditor: name, category or own colour, second
// colour by title, export, refresh of a subscription), categories of Karchi's own, the look of two-colour events,
// and files in and out.

/** The calendar being edited in Settings, as a draft: nothing is saved before Uložiť. */
export function calEditCalendar(c: Cal.Cal) {
  const cats = Cal.categoryList(cal.doc!);
  calNewCal.editing = { id: c.id, name: c.name || '', category: cats.some((x) => x.id === c.category) ? c.category! : '',
    color: Cal.calendarColor(c, Cal.categoryColors(cal.doc!)).toLowerCase(), autoAccent: c.autoAccent ?? c.category === 'school', note: '' };
  calNewCal.asking = null;
  render();
  document.querySelector<HTMLElement>(`.setpane [data-focus="${CSS.escape(`ename:${c.id}`)}"]`)?.focus();
}
export function calStopEditing(id: string) {
  calNewCal.editing = null;
  render();
  document.querySelector<HTMLElement>(`.setpane [data-focus="${CSS.escape(`edit:${id}`)}"]`)?.focus();
}
export function calSaveCalendar() {
  const ed = calNewCal.editing!;
  const c = cal.doc?.calendars.find((x) => x.id === ed.id);
  if (!c) return calStopEditing(ed.id);
  const name = ed.name.trim() || c.name!;
  if (calIsTests(c.name) && !calIsTests(name)) { ed.note = T('Kalendár Testy sa nepremenuje: EduPage ho hľadá podľa mena.'); return render(); }
  if (!calIsTests(c.name) && calIsTests(name) && cal.doc!.calendars.some((x) => calIsTests(x.name))) { ed.note = T('Kalendár Testy už je: doň píše testy EduPage.'); return render(); }
  // A category gives its colour; the colour fields stay equal to what is drawn, as Kalendarix keeps them.
  const fixed = Cal.categoryList(cal.doc!).find((x) => x.id === ed.category);
  calSave([{ op: 'updcal', cal: c.id, name, category: ed.category, color: fixed ? fixed.color : ed.color, autoAccent: ed.autoAccent }], true);
  calStopEditing(c.id);
}
export async function calRefreshOne(c: Cal.Cal) {
  const ed = calNewCal.editing!;
  ed.note = T('Obnovujem…');
  render();
  const failed = await calRefreshFeeds(c.id);
  if (calNewCal.editing === ed) { ed.note = failed?.length ? T`Neobnovilo sa: ${failed[0]}` : T('Obnovené.'); render(); }
}

export function calCalendarEditor(c: Cal.Cal) {
  const ed = calNewCal.editing!;
  const cats = Cal.categoryList(cal.doc!);
  const fixed = cats.find((x) => x.id === ed.category);
  const colors = [...new Set([...Cal.CALENDAR_PALETTE, ...Cal.ACCENT_PALETTE, ed.color])];
  const shown = fixed ? fixed.color : ed.color;
  const radio = (key: string, on: boolean, label: string, extra?: Record<string, unknown>) => ({ type: 'button', role: 'radio', 'aria-checked': String(on), tabindex: on ? 0 : -1, class: on ? 'on' : '', 'data-focus': key, 'aria-label': label, ...extra });
  return h('form', { class: 'calcaledit', 'aria-label': T`Upraviť kalendár ${c.name}`, onsubmit: (e: On<Event, HTMLFormElement>) => { e.preventDefault(); calSaveCalendar(); } },
    h('div', { class: 'calpreview', style: { background: shown, color: inkOn(shown) } }, ed.name.trim() || c.name, fixed ? h('small', {}, fixed.name) : null),
    h('label', { class: 'calfield' }, T('Názov '), h('input', { value: ed.name, maxlength: 60, required: true, 'data-focus': `ename:${c.id}`, 'data-root': '__calEditName', oninput: (e: On<Event, HTMLInputElement>) => { ed.name = e.target.value; } })),
    h('h4', {}, T('Kategória')),
    h('div', { class: 'calcats', role: 'radiogroup', 'aria-label': T('Kategória'), onkeydown: radioKeys },
      cats.map((x) => h('button', radio(`ecat:${x.id}`, ed.category === x.id, x.name, { style: { '--fill': x.color, '--ink': inkOn(x.color) }, onclick: calKeepFocus(() => { ed.category = x.id; render(); }) }), x.name)),
      h('button', radio('ecat:', !ed.category, T('Vlastná farba'), { class: `own${!ed.category ? ' on' : ''}`, onclick: calKeepFocus(() => { ed.category = ''; render(); }) }), T('Vlastná farba'))),
    fixed ? null : h('div', { class: 'calaccent', role: 'radiogroup', 'aria-label': T('Farba kalendára'), onkeydown: radioKeys }, colors.map((x) =>
      h('button', radio(`ecolor:${x}`, ed.color === x, colorName(x), { title: colorName(x), style: { background: x }, onclick: calKeepFocus(() => { ed.color = x; render(); }) })))),
    sk.toggle({ label: T('Druhá farba podľa názvu'), note: T('Každý názov v kalendári dostane vlastnú druhú farbu (napr. každý predmet).'), on: ed.autoAccent,
      change: (on) => { ed.autoAccent = on; }, input: { 'data-focus': `eauto:${c.id}` } }),
    h('div', { class: 'calbtns caltools' }, h('small', {}, eventsCount(c.events.length)),
      h('button', { type: 'button', class: 'ghost', onclick: () => calExportOne(c) }, T('Exportovať .ics')),
      c.sourceUrl ? h('button', { type: 'button', class: 'ghost', disabled: calFeedsBusy, 'data-focus': `erefresh:${c.id}`, onclick: () => calRefreshOne(c) }, T('Obnoviť')) : null),
    c.sourceUrl ? h('p', { class: 'hint calurl' }, T`Odber z ${c.sourceUrl}`) : null,
    ed.note ? h('p', { class: 'hint', role: 'status' }, ed.note) : null,
    h('div', { class: 'calbtns' }, h('button', { type: 'submit', class: 'primary' }, T('Uložiť')), h('button', { type: 'button', class: 'ghost', onclick: () => calStopEditing(c.id) }, T('Zrušiť'))));
}

/** Categories of Karchi's own: renamed, recoloured, removed; and a line to make another (Kalendarix's OwnCategories). */
export const calCat: CalCat = { name: '', color: '', picking: null, names: new Map() }; // names: a category's name being typed, kept through redraws
export function calCategories() {
  const all = Cal.categoryList(cal.doc || {});
  const own = all.filter((c) => c.own);
  const color = calCat.color || Cal.CATEGORY_PALETTE.find((x) => !all.some((c) => c.color === x)) || Cal.CATEGORY_PALETTE[0]!;
  const add = () => {
    const name = calCat.name.trim();
    if (!name) return;
    calCat.name = '';
    calCat.color = '';
    calSave([{ op: 'addcat', id: Cal.categoryId(name, all), name, color }], true);
  };
  // A redraw (asus's copy changed) replaces the input being typed in: the text stays in calCat.names, and only Enter
  // or really leaving the field renames.
  const rename = (c: Cal.Category) => {
    if (!calCat.names.has(c.id)) return;
    const name = calCat.names.get(c.id)!.trim();
    calCat.names.delete(c.id);
    if (name && name !== c.name) calSave([{ op: 'updcat', id: c.id, name }], true); else render();
  };
  const palette = (current: string, label: string, pick: (x: string) => void, prefix: string) => h('div', { class: 'calaccent', role: 'radiogroup', 'aria-label': label, onkeydown: radioKeys },
    [...new Set([...Cal.CATEGORY_PALETTE, current])].map((x) => h('button', { type: 'button', role: 'radio', 'aria-checked': String(current === x), tabindex: current === x ? 0 : -1, class: current === x ? 'on' : '',
      title: colorName(x), 'aria-label': colorName(x), style: { background: x }, 'data-focus': `${prefix}${x}`, onclick: calKeepFocus(() => pick(x)) })));
  return [
    sk.section(T('Kategórie'),
      own.length ? null : sk.row({ label: T('Len kategórie Kalendarixu'), note: T('Kalendár alebo udalosť s kategóriou má jej farbu.') }),
      sk.list('cal-cats', own.map((c) => [sk.row({ key: c.id, cls: 'calcatrow',
        lead: h('button', { type: 'button', class: 'calswatch', style: { background: c.color }, 'aria-label': T`Farba kategórie ${c.name}`, 'aria-expanded': String(calCat.picking === c.id),
          'data-focus': `catcolor:${c.id}`, onclick: calKeepFocus(() => { calCat.picking = calCat.picking === c.id ? null : c.id; render(); }) }),
        label: h('input', { value: calCat.names.get(c.id) ?? c.name, 'aria-label': T`Názov kategórie ${c.name}`, 'data-focus': `catname:${c.id}`,
          oninput: (e: On<Event, HTMLInputElement>) => calCat.names.set(c.id, e.target.value),
          onkeydown: (e: On<KeyboardEvent, HTMLInputElement>) => { if (e.key === 'Enter') { e.preventDefault(); rename(c); } },
          onblur: () => setTimeout(() => { if ((document.activeElement as HTMLElement | null)?.dataset?.focus !== `catname:${c.id}`) rename(c); }) }),
        control: h('button', { type: 'button', class: 'ghost', 'aria-label': T`Zmazať kategóriu ${c.name}`, 'data-focus': `catdel:${c.id}`, onclick: () => { calSave([{ op: 'delcat', id: c.id }], true); document.querySelector<HTMLElement>('[data-root="more:cal-cat-add"]')?.focus(); } }, T('Zmazať')) }),
        calCat.picking === c.id ? h('div', { class: 'set-sub', 'data-key': `${c.id}-pick` }, palette(c.color, T`Farba kategórie ${c.name}`, (x) => calSave([{ op: 'updcat', id: c.id, color: x }], true), `catpick:${c.id}:`)) : null])),
      sk.more({ id: 'cal-cat-add', label: T('Pridať kategóriu') }, () =>
        h('form', { class: 'calnewcal calnewcat', onsubmit: (e: On<Event, HTMLFormElement>) => { e.preventDefault(); add(); } },
          h('input', { value: calCat.name, required: true, maxlength: 40, placeholder: T('Nová kategória'), 'aria-label': T('Názov novej kategórie'), 'data-root': '__calNewCat', oninput: (e: On<Event, HTMLInputElement>) => { calCat.name = e.target.value; } }),
          palette(color, T('Farba novej kategórie'), (x) => { calCat.color = x; render(); }, 'catnew:'),
          h('button', { type: 'submit', class: 'primary', 'data-focus': 'addcat-btn' }, T('Pridať kategóriu'))))),
    sk.foot(T('Okrem kategórií Kalendarixu si tu robíš vlastné. Zmazaná nechá svojim kalendárom svoju farbu ako vlastnú.')),
  ];
}

export function calFilesSettings() {
  const saved: CalPhonePrefs = (S.account[CAL_PREFS] as CalPrefs | undefined)?.phone || {};
  const profile = Files.phoneProfile((calPhone.profile || saved.profile)!);
  const alarm = calPhone.alarm ?? saved.alarm ?? 120;
  const chosen = calPhone.chosen || new Set((cal.doc?.calendars || []).filter(calShown).map((c) => c.id));
  const n = sk.isOpen('cal-phone') ? calPhoneItems().length : 0;
  return sk.section(T('Súbory a odbery'),
    sk.row({ label: T('Importovať .ics'), note: T('Bude kalendárom so svojím menom; dá sa aj pretiahnuť na kalendár.'),
      control: h('button', { type: 'button', class: 'ghost', onclick: calPickFiles }, T('Vybrať súbor')) }),
    sk.row({ label: T('Exportovať všetky kalendáre'), control: h('button', { type: 'button', class: 'ghost', disabled: !cal.doc?.calendars.length, onclick: calExportAll }, T('Exportovať')) }),
    sk.row({ label: T('Odoberať z adresy'), note: calNewCal.note || T('Kalendár .ics z webu; Weft ho obnovuje každých 30 minút.'), wide: true,
      control: h('form', { class: 'calnewcal', onsubmit: (e: On<Event, HTMLFormElement>) => { e.preventDefault(); calSubscribe(); } },
        h('input', { type: 'url', value: calNewCal.url, required: true, placeholder: 'https://…/calendar.ics', 'aria-label': T('Adresa .ics kalendára na odber'), 'data-root': '__calSubUrl', oninput: (e: On<Event, HTMLInputElement>) => { calNewCal.url = e.target.value; } }),
        h('button', { type: 'submit', class: 'primary', disabled: calNewCal.busy, 'data-focus': 'subscribe' }, calNewCal.busy ? T('Načítavam…') : T('Odoberať'))) }),
    sk.more({ id: 'cal-phone', label: T('Export do telefónu'), note: T('Súbor pre starší telefón, vo formáte, ktorý zvládne.'), attrs: { 'data-focus': 'phone' } }, () => h('div', { class: 'calphone' },
      h('div', { class: 'calprofiles', role: 'radiogroup', 'aria-label': T('Telefón'), onkeydown: radioKeys }, Files.PHONE_PROFILES.map((p) =>
        h('button', { type: 'button', role: 'radio', 'aria-checked': String(p.id === profile.id), tabindex: p.id === profile.id ? 0 : -1, class: p.id === profile.id ? 'on' : '', 'data-focus': `profile:${p.id}`,
          onclick: calKeepFocus(() => { calPhone.profile = p.id; render(); }) }, h('b', {}, p.name), h('small', {}, p.examples), h('small', {}, `${p.format} · ${p.charset}`)))),
      h('div', { class: 'calshown', role: 'group', 'aria-label': T('Kalendáre do telefónu') }, (cal.doc?.calendars || []).map((c) =>
        sk.toggle({ label: c.name || T('Bez názvu'), on: chosen.has(c.id), change: () => {}, input: { 'data-focus': `pcal:${c.id}`, onchange: calKeepFocus((e: On<Event, HTMLInputElement>) => { const next = new Set(chosen); if (e.currentTarget.checked) next.add(c.id); else next.delete(c.id); calPhone.chosen = next; render(); }) } }))),
      h('label', { class: 'calfield' }, T('Rozsah '), h('select', { onchange: (e: On<Event, HTMLSelectElement>) => { calPhone.range = e.target.value as 'upcoming' | 'all'; render(); } },
        h('option', { value: 'upcoming', selected: calPhone.range === 'upcoming' }, T('Od dnes ďalej')), h('option', { value: 'all', selected: calPhone.range === 'all' }, T('Všetko')))),
      profile.alarm ? h('label', { class: 'calfield' }, T('Pripomienka, keď udalosť žiadnu nemá '), h('select', { onchange: (e: On<Event, HTMLSelectElement>) => { calPhone.alarm = e.target.value === '' ? '' : +e.target.value; render(); } },
        h('option', { value: '', selected: alarm === '' }, T('Žiadna')), CAL_ALARMS.map(([m, label]) => h('option', { value: String(m), selected: alarm === m }, label)))) : null,
      h('div', { class: 'calbtns' }, h('small', {}, `${eventsCount(n)} · gammu/${profile.script}.sh`),
        h('button', { type: 'button', class: 'primary', disabled: !n, onclick: calPhoneExport }, T('Stiahnuť súbor pre telefón'))))));
}

export function calLookSettings() {
  const accent = calAccentFills();
  const sample = (fill: string, stripe: string) => h('span', { class: 'caldual-sample', style: { background: fill, color: inkOn(fill), borderLeft: `6px solid ${stripe}` } }, T('Matematika'));
  return sk.row({ label: T('Dvojfarebné udalosti'), note: T('Ktorá farba je výplň a ktorá pásik.'), wide: true,
    control: h('div', { class: 'caldual', role: 'radiogroup', 'aria-label': T('Dvojfarebné udalosti'), onkeydown: radioKeys }, ([['category', '#4fae6b', '#7fb3ff', T('Výplň farbou kategórie, pásik druhej farby')], ['accent', '#7fb3ff', '#4fae6b', T('Výplň druhou farbou, pásik kategórie')]] as [CalDual, string, string, string][]).map(([mode, fill, stripe, label]) =>
      h('button', { type: 'button', role: 'radio', 'aria-checked': String(accent === (mode === 'accent')), tabindex: accent === (mode === 'accent') ? 0 : -1, class: accent === (mode === 'accent') ? 'on' : '', 'data-focus': `dual:${mode}`,
        onclick: calKeepFocus(() => calSetPrefs({ dualFill: mode })) }, sample(fill, stripe), h('small', {}, label)))) });
}

// ---- suggestions from messages (like iMessage): app/when.js reads a message's text on this device, and a time it
// names is offered under the message. Nothing is saved until Karchi saves the editor it opens.

/** Settings → Kalendár „Čas a miesto pri názve“: each event of the day and week views says its start and room
 *  (or place) beside its name, also a 45-minute lesson too short for a second line. Off by default. */
export const calDetailsOn = () => (S.account[CAL_PREFS] as CalPrefs | undefined)?.details === true;
export const calSuggestOn = () => (S.account[CAL_PREFS] as CalPrefs | undefined)?.suggest !== false;
export async function calSetRemind(on: boolean) {
  // A browser asks once whether Weft may notify; the choice is a click, so it may ask now (the desktop app may always).
  if (on && 'Notification' in window && Notification.permission === 'default') await Notification.requestPermission().catch(() => {});
  calSetPrefs({ notify: on });
  calRemindCheck();
}
export function calSetPrefs(patch: Partial<CalPrefs>) {
  putAccount(CAL_PREFS, { ...S.account[CAL_PREFS], ...patch }).catch(() => alert(T('Nastavenie sa neuložilo.')));
  render();
}
export const calWhenKey = (w: Whn) => `${w.allDay ? 'd' : 't'}${+w.start}-${w.end ? +w.end : ''}`;
export const calSugKey = (w: Whn) => `${calWhenKey(w)}|${(w.title || '').toLowerCase()}`;
/** Chats where a suggestion helps: not EduPage (its tests come into the calendar by themselves), not a Discord
 *  server's channel, not a big group. */
export const calSuggestsIn = (r: Room) => r.app !== 'edupage' && !r.server && joinedPeople(r).length <= 8;

export const whenMemo = new Map<string, { text: string; w: Whn | null }>(); // event id -> { text, w }
/** The time a message names, read once per text (an edit reads it again); undefined: not read yet, and `read` is off. */
export function messageWhen(r: Room, ev: Ev, read = true): Whn | null | undefined {
  if (ev.type !== 'm.room.message' || ev.pending || isBot(ev.sender)) return null;
  const m = roomModel(r);
  if (isRedacted(m, ev)) return null;
  const c = contentOf(m, ev);
  if (c.msgtype !== 'm.text' && c.msgtype !== 'm.emote') return null;
  const text = plainBody(c);
  const hit = whenMemo.get(ev.event_id);
  if (hit?.text === text) return hit!.w;
  if (!read) return undefined;
  // Enough for the longest history drawn; the oldest read goes first.
  if (whenMemo.size >= 100000) whenMemo.delete(whenMemo.keys().next().value!);
  // Whether the time is over is asked at each draw, not here.
  const w = findWhen(text, { ref: ev.origin_server_ts, now: 0 });
  whenMemo.set(ev.event_id, { text, w: w && { ...w, text } });
  return whenMemo.get(ev.event_id)!.w;
}

/** The time is still to come (a whole day: today too). */
const whenAhead = (w: Whn) => (w.allDay ? +w.start >= Cal.startOfDay(Date.now()).getTime() : +w.start > Date.now());

/** Reading a text for a time takes milliseconds, so a chat just opened never waits for it: its messages are read after
 *  it is on the screen, a few at a time, newest first, and it is drawn again when one of them names a time still to come. */
let whenUnread: [Room, Ev][] = [];
let whenReading = false;
function readWhens() {
  const until = performance.now() + 8;
  let found = false;
  while (whenUnread.length && performance.now() < until) { const w = messageWhen(...whenUnread.shift()!); found ||= !!w && whenAhead(w); }
  if (found) refreshNews('chat');
  if (whenUnread.length) setTimeout(readWhens); else whenReading = false;
}

/** The messages of a chat that carry a suggestion: a time still to come, once, under the newest message that names
 *  it; not when the calendar has it already (an event then, or one with the message in its note, on any device)
 *  or Karchi waved it off. */
export function calSuggestions(t: { roomOf(ev: Ev): Room }, msgs: Ev[], from: number) {
  const out = new Map<string, Whn>();
  if (cal.absent || !calSuggestOn() || (cal.doc && !calWritable().length)) return out;
  const off = new Set((S.account[CAL_PREFS] as CalPrefs | undefined)?.dismissed || []);
  const found: [Ev, Whn][] = []; // [event, time], newest first
  const unread: [Room, Ev][] = [];
  const rooms = new Map<string, boolean>(); // room id -> whether it gets suggestions, asked once per draw
  for (let i = msgs.length - 1; i >= from; i--) {
    const ev = msgs[i]!;
    const r = t.roomOf(ev);
    if (!rooms.has(r.id)) rooms.set(r.id, calSuggestsIn(r));
    if (!rooms.get(r.id)) continue;
    const w = messageWhen(r, ev, false);
    if (w === undefined) unread.push([r, ev]);
    if (w && whenAhead(w)) found.push([ev, w]);
  }
  whenUnread = unread;
  if (unread.length && !whenReading) { whenReading = true; requestAnimationFrame(() => setTimeout(readWhens)); }
  // Only what is in sight waits for the judge: a chat left behind does not hold up the open one.
  judgeKeep(new Set(found.map(([ev]) => ev.event_id)));
  // The judge on asus says whether it is a plan (without it a doubted one, "nemôžem", "presúva sa", is not offered);
  // only what it lets through counts below, so a refused "o 17:00 pošlem video" hides nothing.
  const plans = found.filter(([ev, w]) => {
    const said = calJudged(ev, w);
    return said !== undefined && (said ? said.plan : !w.doubt);
  });
  // One suggestion per time and what happens then ("o 17:00 tréning" and "o 17:00 krúžok" are two); "ok, zajtra o 17:00?"
  // names no event and joins one at that time that does.
  const named = new Set(plans.filter(([, w]) => w.title).map(([, w]) => calWhenKey(w)));
  const seen = new Set<string>();
  for (const [ev, w] of plans) {
    const key = calSugKey(w);
    if (seen.has(key) || (!w.title && !w.allDay && named.has(calWhenKey(w)))) continue;
    seen.add(key);
    if (!off.has(ev.event_id) && !calHas(w)) out.set(ev.event_id, w);
  }
  return out;
}

// The judge (server/when/index.ts): event id -> { text, said } where said is { plan, title }, null when there is no
// judge for a while (the parser alone decides then) or undefined while asked. One question at a time.
export const judgeMemo = new Map<string, { text: string; said: Said }>();
export const judgeQueue: [string, Whn][] = [];
export let judgeBusy = false;
export let judgeDownUntil = 0;
export function calJudged(ev: Ev, w: Whn): Said {
  const hit = judgeMemo.get(ev.event_id);
  if (hit?.text === w.text) return hit.said;
  if (Date.now() < judgeDownUntil) return null;
  judgeMemo.set(ev.event_id, { text: w.text, said: undefined });
  judgeQueue.push([ev.event_id, w]);
  queueMicrotask(judgeNext);
  return undefined;
}
export function judgeKeep(ids: Set<string>) {
  for (let i = judgeQueue.length; i--;) {
    const [id] = judgeQueue[i]!;
    if (!ids.has(id)) { judgeQueue.splice(i, 1); judgeMemo.delete(id); }
  }
}
export async function judgeNext() {
  if (judgeBusy) return;
  judgeBusy = true;
  while (judgeQueue.length && calSuggestOn() && S.selected && Date.now() >= judgeDownUntil) {
    const [id, w] = judgeQueue.shift()!; // the newest message first
    try {
      const said = await call<{ plan: boolean; title?: string | null }>('POST', '/judge', { text: w.text, when: whenLabel(w) }, '/_when', AbortSignal.timeout(30e3));
      if (typeof said.plan !== 'boolean') throw new Error('no answer'); // a body cut short reads as {}
      judgeMemo.set(id, { text: w.text, said: { plan: said.plan, title: said.title || null } });
    } catch (e) {
      // Busy (503) for a minute, anything else (down, no route, too slow) for ten: the parser alone decides meanwhile,
      // and what was not answered is asked again after.
      judgeDownUntil = Date.now() + ((e as CallError).status === 503 ? 60e3 : 10 * 60e3);
      judgeMemo.delete(id);
    }
    refreshNews('chat');
  }
  // Suggestions switched off, the chat closed, or no judge for a while: nothing waits to be asked.
  for (const [id] of judgeQueue.splice(0)) if (judgeMemo.get(id)?.said === undefined) judgeMemo.delete(id);
  judgeBusy = false;
  refreshNews('chat');
}

export const calHasMemo: { seq: number; until: number; map: Map<string, boolean>; days: Map<number, Cal.Item[]>; notes: string } = { seq: -1, until: 0, map: new Map(), days: new Map(), notes: '' };
export function calHas(w: Whn) {
  if (!cal.doc) return false;
  const now = Date.now();
  if (calHasMemo.seq !== cal.seq || now >= calHasMemo.until) {
    calHasMemo.seq = cal.seq; calHasMemo.until = Infinity; calHasMemo.map.clear(); calHasMemo.days.clear();
    // The note of every event not yet over: one saved from a message and moved to another day still holds the message,
    // while last week's "zajtra o 17:00 pohovor" does not hide this week's. Read again when the first of them ends.
    const notes: string[] = [];
    for (const c of calDocShown().calendars) for (const e of c.events || []) {
      if (!e.notes) continue;
      const end = Date.parse(e.end || e.start);
      if (!e.rrule?.FREQ && end <= now) continue;
      if (!e.rrule?.FREQ && end > now) calHasMemo.until = Math.min(calHasMemo.until, end);
      notes.push(e.notes as string);
    }
    calHasMemo.notes = notes.join('\u0000');
  }
  const key = `${calSugKey(w)}|${w.text}`;
  if (calHasMemo.map.has(key)) return calHasMemo.map.get(key);
  const day = Cal.startOfDay(w.start);
  // Every calendar, also one hidden in Weft: the event is there all the same.
  if (!calHasMemo.days.has(+day)) calHasMemo.days.set(+day, Cal.expand(calDocShown(), day.getTime(), Cal.addDays(day, 1).getTime(), () => true));
  const quote = w.text.trim().slice(0, 80);
  const title = (w.title || '').toLowerCase();
  // The message in a note (any day); the same title that day (at that very time for a timed one); or, for a time that names no
  // event, any event at that very time (not the timetable's lessons).
  const has = (quote && calHasMemo.notes.includes(quote)) || calHasMemo.days.get(+day)!.some((i) => (title && i.event.title?.toLowerCase() === title && (w.allDay || i.start === +w.start))
    || (!title && !w.allDay && !i.allDay && !i.managed && i.start === +w.start));
  calHasMemo.map.set(key, has);
  return has;
}

let whenDay: Intl.DateTimeFormat | undefined; // made once: making it takes longer than drawing the message
export const whenLabel = (w: Whn) => {
  const date = (d: Date) => (whenDay ||= new Intl.DateTimeFormat(LOCALE, { weekday: 'short', day: 'numeric', month: 'numeric' })).format(d);
  const day = date(w.start);
  // A few days in a row ("cez víkend", "od 23. do 25. 11.") end on their last day.
  if (w.allDay) return T`${w.end ? `${day} – ${date(w.end)}` : day} celý deň`;
  return `${day} ${calHm(w.start)}${w.end ? `–${calHm(w.end)}` : ''}`;
};

export function calSuggestion(r: Room, ev: Ev, w: Whn) {
  return h('div', { class: 'cnote calsug' },
    h('button', { class: 'linkbtn', onclick: () => calFromMessage(r, ev, w) }, icon('calendar'), T('Pridať do kalendára')),
    h('span', {}, [whenLabel(w), MEET_LABELS[meetMode(w.text)?.mode as MeetMode]].filter(Boolean).join(' · ')),
    h('button', { class: 'calsugoff', title: T('Nenavrhovať'), 'aria-label': T('Nenavrhovať'),
      onclick: () => calSetPrefs({ dismissed: [...((S.account[CAL_PREFS] as CalPrefs | undefined)?.dismissed || []), ev.event_id].slice(-300) }) }, icon('close')));
}

/** Opens the calendar over the chat with a new event filled from the message: its words, time and people. */
export async function calFromMessage(r: Room, ev: Ev, w: Whn) {
  if (!cal.doc) await loadCalendar();
  if (!calWritable().length) return alert(T('Kalendár sa nenačítal, skús to o chvíľu.'));
  S.panel = 'calendar'; S.overlay = null; S.menu = false;
  // An event being written stays: the calendar opens on it.
  if (calTouched()) { render(); calKept(); return; }
  cal.cursor = Cal.startOfDay(w.start);
  const people = joinedPeople(r).map(([id]) => memberName(r, id));
  const end = w.end || (w.allDay ? w.start : new Date(+w.start + Cal.MS_HOUR));
  // The judge's title only when the words gave none and it holds no time ("Môžeš zajtra o 17:00?").
  const judged = judgeMemo.get(ev.event_id)?.said?.title;
  const fill = { title: w.title || (judged && !/\d/.test(judged) ? judged : '') || roomTitle(r), allDay: w.allDay, date: calYmd(w.start), endDate: calYmd(end),
    notes: `${people.length ? T`Ľudia: ${people.join(', ')}` : roomTitle(r)}\n${w.text.trim()}` };
  if (!w.allDay) Object.assign(fill, { time: calHm(w.start), endTime: calHm(end) });
  // How they meet, from the same words: a meeting link becomes the place, Teams named for a video call is offered.
  const how = meetMode(w.text);
  if (how) Object.assign(fill, { mode: how.mode, ...(how.link ? { location: how.link } : {}), ...(how.mode === 'video' && how.provider === 'teams' && !how.link && !w.allDay ? { teams: true } : {}) });
  if (!calNew(w.start, fill)) render();
}
