// Booking links (Weft's own cal.com): a person of this server makes a link per kind of meeting (30 min video call,
// an hour face to face…), and anyone with the link picks a time that is free in that person's whole calendar. The
// request waits for a yes (or goes straight in, when the link says so) and becomes an ordinary event of the calendar.
//
// Kept in <person's folder>/booking.json beside calendars.json: { "types": [BookType], "requests": [BookRequest] }.
//
//   Public, no token (the page and what it asks; reached through the guests' public address, /_calendar/* there):
//     GET  /_calendar/book/<slug>                 the page (HTML, its script is GET /_calendar/book.js)
//     GET  /_calendar/book/<slug>/slots?from=YYYY-MM-DD  {title, minutes, mode, place, note, tz, from, prev, next,
//          days: [{date, times: ["09:00", …]}]}: seven days from `from` within the link's horizon, free times only
//     POST /_calendar/book/<slug>                 {start (ISO), name, contact, note, website (empty: a bot fills it)}
//          -> {token, state, start, end}; the time must be one the link offers right now
//     GET  /_calendar/book/<slug>/r/<token>       -> {state, start, end, title, mode, place, joinUrl}
//     POST /_calendar/book/<slug>/r/<token>/cancel -> {state: "cancelled"} (a confirmed one leaves the calendar too)
//   The person (a Matrix token, like the rest of /_calendar/):
//     GET  /_calendar/booking                     -> {base, types, requests} (requests of the last 30 days and later)
//     POST /_calendar/booking {"op": "puttype", "type": {...}} | {"op": "deltype", "id"}
//          | {"op": "answer", "id", "accept": bool, "joinUrl"?: Teams link made by Weft, "force"?: bool}
//
// Besides his own calendar, what the owner's Outlook and Teams calendars hold is not free either (taken.ts).
// A visitor sees free times only, never what fills the others. Nothing here sends anything to anyone: an accepted
// video call with Teams is made by Weft through the Teams bridge before the answer (Microsoft sends that invitation).
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { expand, lessonChange, type CalDoc } from '../../app/src/calendar.ts';
import { isMeetMode, type MeetMode } from '../../app/src/meet-mode.ts';
import { isRecord } from '../lib/py.ts';

export type BookType = {
  id: string; slug: string; title: string; minutes: number; mode: MeetMode; place: string; note: string;
  /** Weekdays it may be booked, 1 Monday … 7 Sunday, and the hours of each such day. */
  days: number[]; from: string; to: string;
  /** Hours ahead a time must be at least, days ahead at most, minutes kept free around each meeting. */
  notice: number; horizon: number; buffer: number;
  /** A yes first (true), or straight into the calendar. */
  confirm: boolean; teams: boolean; cal: string; off: boolean;
};
export type BookState = 'pending' | 'confirmed' | 'declined' | 'cancelled';
export type BookRequest = {
  id: string; type: string; title: string; start: string; end: string; name: string; contact: string; note: string;
  mode: MeetMode; state: BookState; created: string; token: string; uid?: string; joinUrl?: string; answered?: string;
};
export type Booking = { types: BookType[]; requests: BookRequest[] };

export class BookError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

const HM = /^([01]\d|2[0-3]):([0-5]\d)$/;
const DAY_MS = 864e5;
const clip = (v: unknown, n: number) => (typeof v === 'string' ? v.trim().slice(0, n) : '');
const int = (v: unknown, lo: number, hi: number, dflt: number) => {
  const n = Math.round(Number(v));
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : dflt;
};
export const randomId = (n = 10) => {
  const bytes = crypto.getRandomValues(new Uint8Array(n));
  return [...bytes].map((b) => 'abcdefghijkmnpqrstuvwxyz23456789'[b % 32]).join('');
};
const minutesOf = (hm: string) => {
  const m = HM.exec(hm)!;
  return Number(m[1]) * 60 + Number(m[2]);
};
const ymd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const hm = (d: Date) => `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
const dayStart = (d: Date | number) => {
  const x = new Date(d);
  x.setHours(0, 0, 0, 0);
  return x;
};
const addDays = (d: Date, n: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
const parseDay = (s: string | null) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s ?? '');
  return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : null;
};

/** A link's settings as the person sent them, checked and completed; `old` keeps its id and slug. */
export function bookType(raw: unknown, old?: BookType): BookType {
  if (!isRecord(raw)) throw new BookError(400, 'a booking link is an object');
  const title = clip(raw.title, 80);
  if (!title) throw new BookError(400, 'a booking link needs a name');
  const from = typeof raw.from === 'string' && HM.test(raw.from) ? raw.from : '09:00';
  const to = typeof raw.to === 'string' && HM.test(raw.to) ? raw.to : '17:00';
  if (minutesOf(to) <= minutesOf(from)) throw new BookError(400, 'the hours end before they start');
  const days = [...new Set((Array.isArray(raw.days) ? raw.days : [1, 2, 3, 4, 5]).map(Number).filter((d) => Number.isInteger(d) && d >= 1 && d <= 7))].sort();
  if (!days.length) throw new BookError(400, 'pick at least one day of the week');
  const mode = isMeetMode(raw.mode) ? raw.mode : 'video';
  const confirm = raw.confirm !== false;
  return {
    id: old?.id ?? randomId(8), slug: old?.slug ?? randomId(10), title, minutes: int(raw.minutes, 5, 480, 30), mode,
    place: clip(raw.place, 200), note: clip(raw.note, 600), days, from, to,
    notice: int(raw.notice, 0, 24 * 30, 12), horizon: int(raw.horizon, 1, 120, 21), buffer: int(raw.buffer, 0, 120, 10),
    // Teams is made by Weft at the yes, so only a link that waits for one can make it.
    confirm, teams: mode === 'video' && confirm && raw.teams === true, cal: clip(raw.cal, 200), off: raw.off === true,
  };
}

/** The busy spans of a calendar between `from` and `to`: every timed event of every calendar (hidden ones too, the
 *  timetable included), without cancelled lessons, all-day events (birthdays, holidays) and events marked free. */
export function busySpans(doc: CalDoc | null, from: number, to: number): [number, number][] {
  if (!doc) return [];
  return expand(doc, from, to, () => true)
    .filter((i) => !i.allDay && i.end > i.start && lessonChange(i.event)?.kind !== 'cancelled' && (i.event as { busy?: unknown }).busy !== false)
    .map((i) => [i.start, i.end]);
}

/** Requests that hold their time: waiting for a yes or confirmed (a confirmed one is in the calendar too). */
const holding = (b: Booking, except?: string): [number, number][] =>
  b.requests.filter((r) => (r.state === 'pending' || r.state === 'confirmed') && r.id !== except).map((r) => [Date.parse(r.start), Date.parse(r.end)]);

/** Free start times of a link on `days` days from `first`, as local dates and clocks (the service runs in Karchi's
 *  time zone). A time is free when the meeting with its buffer on both sides touches nothing busy. */
export function freeTimes(t: BookType, busy: [number, number][], now: number, first: Date, days: number) {
  const step = (t.minutes <= 30 ? t.minutes : 30) * 6e4;
  const len = t.minutes * 6e4;
  const pad = t.buffer * 6e4;
  const earliest = now + t.notice * 36e5;
  const last = dayStart(now).getTime() + t.horizon * DAY_MS;
  const out: { date: string; times: string[] }[] = [];
  for (let n = 0; n < days; n++) {
    const day = addDays(first, n);
    if (day.getTime() > last) break;
    const times: string[] = [];
    if (t.days.includes(((day.getDay() + 6) % 7) + 1)) {
      const open = new Date(day.getFullYear(), day.getMonth(), day.getDate(), 0, minutesOf(t.from)).getTime();
      const close = new Date(day.getFullYear(), day.getMonth(), day.getDate(), 0, minutesOf(t.to)).getTime();
      for (let s = open; s + len <= close; s += step) {
        if (s < earliest) continue;
        if (busy.some(([a, b]) => a < s + len + pad && b > s - pad)) continue;
        times.push(hm(new Date(s)));
      }
    }
    out.push({ date: ymd(day), times });
  }
  return out;
}

/** Where one person's booking lives and how its calendar is read and written (files in the service, memory in tests). */
export type BookingStore = {
  read(): Booking;
  write(b: Booking): void;
  doc(): CalDoc | null;
  /** Puts the event into the calendar `cal` (the first calendar of the person's own when that one is gone) and says
   *  which calendar took it; `del` takes it out of whichever has it. */
  put(cal: string, event: Record<string, unknown>): string;
  del(uid: string): void;
  /** Whether an event of that uid is still in the calendar (Karchi may have deleted the booked meeting). */
  has(uid: string): boolean;
  /** Times taken outside this calendar (the owner's Outlook and Teams), read before the files are locked. */
  taken?: [number, number][];
};
/** Everything that takes the person's time between `from` and `to`. */
const busyOf = (store: BookingStore, from: number, to: number) => [...busySpans(store.doc(), from, to), ...(store.taken ?? [])];
/** The days a request for one link looks at, for whoever reads `taken` ahead: seven days from `day`, or that one. */
export const lookedAt = (start: number, days: number): [number, number] => [start - DAY_MS, start + (days + 1) * DAY_MS];

export const emptyBooking = (): Booking => ({ types: [], requests: [] });

/** The visitor's view of a request: no contact, no note, nothing of other requests. */
const view = (r: BookRequest) => ({ state: r.state, start: r.start, end: r.end, title: r.title, mode: r.mode, joinUrl: r.joinUrl ?? null });

/** The event a request becomes. */
export function bookedEvent(r: BookRequest, t: BookType | undefined) {
  const place = r.joinUrl || (r.mode === 'inperson' ? t?.place ?? '' : r.mode === 'call' ? r.contact : t?.place ?? '');
  return {
    uid: `book-${r.id}`, title: `${r.title}: ${r.name}`, start: r.start, end: r.end, allDay: false, rrule: null, exdates: [],
    location: place, mode: r.mode, ...(r.joinUrl ? { joinUrl: r.joinUrl } : {}), booking: r.id,
    notes: [`Rezervácia cez odkaz „${r.title}“`, `Kontakt: ${r.contact}`, r.note].filter(Boolean).join('\n'),
    description: [`Rezervácia cez odkaz „${r.title}“`, `Kontakt: ${r.contact}`, r.note].filter(Boolean).join('\n'),
  };
}

const PENDING_PER_LINK = 20;
const PENDING_PER_PERSON = 50;
const KEEP_DAYS = 60;

/** Old answered requests leave after KEEP_DAYS; nothing that still holds a time does. */
function prune(b: Booking, now: number) {
  b.requests = b.requests.filter((r) => r.state === 'pending' || Date.parse(r.end) > now - KEEP_DAYS * DAY_MS);
}

/** A visitor's request for `start` on link `t`: checked against the free times of that moment. */
export function request(store: BookingStore, slug: string, raw: Record<string, unknown>, now = Date.now()) {
  const b = store.read();
  const t = b.types.find((x) => x.slug === slug && !x.off);
  if (!t) throw new BookError(404, 'no such booking link');
  if (clip(raw.website, 200)) throw new BookError(400, 'not taken');
  const name = clip(raw.name, 80);
  const contact = clip(raw.contact, 120);
  if (!name) throw new BookError(400, 'name');
  if (!(/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(contact) || /^\+?[\d\s()/-]{6,}$/.test(contact))) throw new BookError(400, 'contact');
  const start = new Date(typeof raw.start === 'string' ? raw.start : NaN);
  if (Number.isNaN(start.getTime())) throw new BookError(400, 'start');
  const pending = b.requests.filter((r) => r.state === 'pending');
  if (pending.filter((r) => r.type === t.id).length >= PENDING_PER_LINK || pending.length >= PENDING_PER_PERSON) {
    throw new BookError(429, 'too many requests wait for an answer');
  }
  const day = dayStart(start);
  const end = start.getTime() + t.minutes * 6e4;
  const free = freeTimes(t, [...busyOf(store, day.getTime() - DAY_MS, day.getTime() + 2 * DAY_MS), ...holding(b)], now, day, 1)[0];
  if (!free?.times.includes(hm(start)) || start.getSeconds() || start.getMilliseconds()) throw new BookError(409, 'taken');
  const r: BookRequest = {
    id: randomId(10), type: t.id, title: t.title, start: start.toISOString(), end: new Date(end).toISOString(), name, contact,
    note: clip(raw.note, 1000), mode: t.mode, state: 'pending', created: new Date(now).toISOString(), token: randomId(24),
  };
  prune(b, now);
  b.requests.push(r);
  if (!t.confirm) {
    r.state = 'confirmed';
    r.answered = r.created;
    store.put(t.cal, bookedEvent(r, t));
    r.uid = `book-${r.id}`;
  }
  store.write(b);
  return { token: r.token, ...view(r) };
}

/** What a visitor sees of their request; a confirmed one whose event Karchi deleted reads as cancelled. */
export function status(store: BookingStore, slug: string, token: string) {
  const b = store.read();
  const t = b.types.find((x) => x.slug === slug);
  const r = t && b.requests.find((x) => x.type === t.id && x.token === token);
  if (!r) throw new BookError(404, 'no such request');
  if (r.state === 'confirmed' && r.uid && !store.has(r.uid)) return { ...view(r), state: 'cancelled' as const };
  return view(r);
}

export function cancel(store: BookingStore, slug: string, token: string) {
  const b = store.read();
  const t = b.types.find((x) => x.slug === slug);
  const r = t && b.requests.find((x) => x.type === t.id && x.token === token);
  if (!r) throw new BookError(404, 'no such request');
  if (r.state === 'pending' || r.state === 'confirmed') {
    if (r.uid) store.del(r.uid);
    r.state = 'cancelled';
    r.answered = new Date().toISOString();
    store.write(b);
  }
  return view(r);
}

/** The first day a page of free times shows, held within the link's horizon. */
function shownFrom(t: BookType, fromDay: string | null, now: number) {
  const today = dayStart(now);
  const lastDay = addDays(today, t.horizon);
  let first = parseDay(fromDay) ?? today;
  if (first < today) first = today;
  if (first > lastDay) first = lastDay;
  return { today, first, lastDay };
}
export function shownDay(b: Booking, slug: string, fromDay: string | null, now = Date.now()) {
  const t = b.types.find((x) => x.slug === slug && !x.off);
  return t ? shownFrom(t, fromDay, now).first.getTime() : NaN;
}

/** The public description of a link and its free times for seven days from `fromDay`. */
export function slots(store: BookingStore, slug: string, fromDay: string | null, now = Date.now()) {
  const b = store.read();
  const t = b.types.find((x) => x.slug === slug && !x.off);
  if (!t) throw new BookError(404, 'no such booking link');
  const { today, first, lastDay } = shownFrom(t, fromDay, now);
  const span = 7;
  const lo = addDays(first, -1).getTime();
  const hi = addDays(first, span + 1).getTime();
  const days = freeTimes(t, [...busyOf(store, lo, hi), ...holding(b)], now, first, span);
  const next = addDays(first, span);
  return {
    title: t.title, minutes: t.minutes, mode: t.mode, place: t.mode === 'inperson' ? t.place : '', note: t.note, confirm: t.confirm,
    tz: 'Europe/Bratislava', from: ymd(first), prev: first > today ? ymd(addDays(first, -span) < today ? today : addDays(first, -span)) : null,
    next: next <= lastDay ? ymd(next) : null, days,
  };
}

/** The person's answer: yes puts the meeting into the calendar (with the Teams link Weft made, when there is one). */
export function answer(store: BookingStore, raw: Record<string, unknown>, now = Date.now()) {
  const b = store.read();
  const r = b.requests.find((x) => x.id === raw.id);
  if (!r) throw new BookError(404, 'no such request');
  if (r.state !== 'pending') throw new BookError(409, `already ${r.state}`);
  const t = b.types.find((x) => x.id === r.type);
  if (raw.accept === true) {
    const s = Date.parse(r.start);
    const e = Date.parse(r.end);
    // Other requests that wait do not count: Karchi picks among them.
    // Nor does the Teams meeting Weft made for this very request a moment ago, which is in that calendar by now.
    const made = typeof raw.joinUrl === 'string' ? (store.taken ?? []).findIndex(([a, c]) => a === s && c === e) : -1;
    const busy = [...busySpans(store.doc(), s - DAY_MS, e + DAY_MS), ...(store.taken ?? []).filter((_, i) => i !== made)];
    const clash = busy.some(([a, c]) => a < e && c > s);
    if (clash && raw.force !== true) throw new BookError(409, 'the time is no longer free');
    if (typeof raw.joinUrl === 'string' && /^https:\/\/\S+$/.test(raw.joinUrl)) r.joinUrl = raw.joinUrl.slice(0, 2000);
    store.put(t?.cal ?? '', bookedEvent(r, t));
    r.uid = `book-${r.id}`;
    r.state = 'confirmed';
  } else {
    r.state = 'declined';
  }
  r.answered = new Date(now).toISOString();
  store.write(b);
  return r;
}

/** The person's own edit of the links. */
export function editTypes(store: BookingStore, raw: Record<string, unknown>) {
  const b = store.read();
  if (raw.op === 'puttype') {
    const id = isRecord(raw.type) ? raw.type.id : undefined;
    const old = b.types.find((x) => x.id === id);
    const t = bookType(raw.type, old);
    b.types = old ? b.types.map((x) => (x === old ? t : x)) : [...b.types, t];
    if (b.types.length > 30) throw new BookError(400, 'at most 30 booking links');
  } else if (raw.op === 'deltype') {
    b.types = b.types.filter((x) => x.id !== raw.id);
  } else throw new BookError(400, 'unknown op');
  store.write(b);
  return b;
}

/** The person's view: every link and the requests that still matter (the last 30 days and later), newest first. */
export function ownerView(store: BookingStore, base: string, now = Date.now()) {
  const b = store.read();
  const requests = b.requests.filter((r) => Date.parse(r.end) > now - 30 * DAY_MS)
    .map((r) => (r.state === 'confirmed' && r.uid && !store.has(r.uid) ? { ...r, state: 'cancelled' as const } : r))
    .sort((x, y) => Date.parse(y.created) - Date.parse(x.created))
    .map(({ token: _, ...r }) => r);
  return { base, types: b.types, requests };
}

/** Which folder holds a slug: the owner's data or one of data/users/<localpart>. */
export function folderOfSlug(data: string, slug: string, readBooking: (folder: string) => Booking) {
  if (!/^[a-z0-9]{6,32}$/.test(slug)) return null;
  const folders = [data];
  const users = join(data, 'users');
  if (existsSync(users)) for (const d of readdirSync(users)) folders.push(join(users, d));
  return folders.find((f) => existsSync(join(f, 'booking.json')) && readBooking(f).types.some((t) => t.slug === slug)) ?? null;
}
