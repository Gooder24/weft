// Weft's calendar on asus (in weft-api): the master copy of Kalendarix's calendars.json and the API Weft edits it
// through. The file keeps Kalendarix's layout (docs/calendars-json.md in github.com/Gooder24/kalendarix-archive), so the
// same data shows in Weft, in Kalendarix on x270 and in its desktop widget. Two ways in:
//
//   HTTP on 127.0.0.1:29327 behind Caddy /_calendar/ (a Matrix token of any person of this server; each person has a
//   calendars.json of their own: the owner's in data/, everyone else's in data/users/<localpart>/; the timetable
//   mirror and the merge CLI are the owner's only):
//     GET  /_calendar/doc[?have=<version>] -> {"version", "doc"} (doc is null until the first change or timetable
//          round), or {"version", "same": true} when nothing changed since that version
//     POST /_calendar/ops {"ops": [...]}, applied all or nothing, each one of:
//       {"op": "put", "cal": id, "event": {...}} | {"op": "del", "cal": id, "uid": uid}
//       {"op": "addcal", "cal": id, "name": text, "color": "#rrggbb"[, "category", "autoAccent", "events": [...] (an
//         imported .ics), "sourceUrl" (a subscription)]} | {"op": "updcal", "cal": id[, "name", "category", "color",
//         "autoAccent"]} | {"op": "delcal", "cal": id}
//       {"op": "accent", "cal": id, "key": titleKey, "color": "#rrggbb" | null}: the second colour of every event of
//         that title (Kalendarix's calendar.accents), also in the timetable
//       {"op": "addcat", "id", "name", "color"} | {"op": "updcat", "id"[, "name", "color"]} | {"op": "delcat", "id"}:
//         categories of Karchi's own, with Kalendarix's rules (src/core/document.ts)
//       {"op": "feed", "cal": id, "events": [...]}: a fresh download of a subscribed calendar in place of the last one
//     Without a file the first change starts one. addcal of an id that is there and delcal of one that is not change
//     nothing, so a batch sent again after a lost answer does no harm.
//     GET  /_calendar/fetch?url=<http(s) address> -> {"text"}: an .ics a subscription reads; the browser may not (CORS).
//   CLI, for a computer that keeps its own calendars.json (x270 runs it over ssh, see x270/):
//     bun server/calendar/index.ts merge < {"base": what it last wrote from here (or null), "local": its calendars.json}
//     -> the merged file on stdout, which is now also the master (core.ts merge: an edit on either side survives,
//     nothing is doubled, the computer's edit wins a conflict). The computer keeps the base itself and moves it on only
//     once it has written the file, so a merge it could not write is merged again next time instead of reading as
//     deletions.
//
// Events a sync program owns (uid ending in @name, see managed) are not changed through the API. The EduPage timetable
// is one: with TIMETABLE_URL set, the service itself keeps it in step with Kalendarix EduPage's backend (mirror).
import { lookup } from 'node:dns/promises';
import { STATUS_CODES } from 'node:http';
import { chmodSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { logger, type Service } from '../api/service.ts';
import { env, envInt, expandHome } from '../lib/config.ts';
import { bearer, body, fail, json } from '../lib/http.ts';
import { withLock } from '../lib/lock.ts';
import { isGlobal, publicGet } from '../lib/public-net.ts';
import { isDeepStrictEqual } from 'node:util';
import { isRecord, pyDumps, pyIter, pyStrip } from '../lib/py.ts';
import { home, Limit, Users } from '../lib/users.ts';
import { applyOps, backendEvents, bratislavaDay, empty, merge, OpError, putTimetable, version, type Doc } from './core.ts';
import { lookedAt, shownDay, answer, BookError, cancel, editTypes, emptyBooking, folderOfSlug, ownerView, request, slots, status, type Booking, type BookingStore } from './booking.ts';
import { takenBy, type Span } from './taken.ts';
import { bookAsset, bookHtml } from './book-html.ts';

const MAX_OPS = 20 * 1024 * 1024; // one request of a person other than the owner: an imported .ics with years of events
const FETCH_MAX = 10 * 1024 * 1024;

// ------------------------------------------------------------------ the file

export function read(path: string): Doc | null {
  let text: string;
  try {
    text = readFileSync(path, 'utf8');
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw e;
  }
  return JSON.parse(text) as Doc;
}

export function write(path: string, doc: unknown) {
  const tmp = `${path}.tmp${process.pid}`;
  // as Python's json.dumps(indent=2, ensure_ascii=False) writes it
  writeFileSync(tmp, pyDumps(doc), { mode: 0o600 });
  chmodSync(tmp, 0o600);
  renameSync(tmp, path);
}

// ------------------------------------------------------------------ subscriptions

/** An .ics from the internet: never asus itself or the home network, whatever the feed's server says (every
 *  connection, also each redirect's, goes to an address checked in the same step). A ValueError-like refusal is
 *  OpError (400); the feed's own failure is any other error (422). */
export async function fetchIcs(raw: string) {
  const url = pyStrip(raw).replace(/^webcal:\/\//i, 'https://');
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new OpError('an http(s) address is needed');
  }
  if ((parsed.protocol !== 'http:' && parsed.protocol !== 'https:') || !parsed.hostname) throw new OpError('an http(s) address is needed');
  const host = parsed.hostname.replace(/^\[|\]$/g, '');
  const addresses = await lookup(host, { all: true });
  if (!addresses.length || addresses.some((a) => !isGlobal(a.address))) throw new OpError('that address is not on the internet');
  let res;
  try {
    res = await publicGet(url, { headers: { 'User-Agent': 'Weft calendar', Accept: 'text/calendar, */*' }, timeoutMs: 20_000, redirects: 10, maxBytes: FETCH_MAX });
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    if (message === 'response too large') throw new OpError('the calendar is larger than 10 MB');
    if ((e as NodeJS.ErrnoException).code === 'ENOTPUBLIC' || message.includes('not on the internet')) throw new OpError('that address is not on the internet');
    if (message.startsWith('not http')) throw new OpError('an http(s) address is needed');
    throw e;
  }
  if (res.status < 200 || res.status >= 300) {
    throw Object.assign(new Error(`HTTP Error ${res.status}: ${STATUS_CODES[res.status] ?? ''}`), { name: 'HTTPError' });
  }
  return new TextDecoder('utf-8', { ignoreBOM: true }).decode(res.body);
}

// ------------------------------------------------------------------ the EduPage timetable
// Kalendarix EduPage's backend (github.com/Gooder24/kalendarix-edupage, on dell) reads EduPage's daily plan, so a
// substitution, a cancelled or moved lesson and a school event are in its events within minutes. They go into the
// calendar its x270 client writes too, with the same id, uids and fields, so both copies hold the same thing; asus runs
// all the time, so for these events its copy is the one a merge keeps (core.ts timetableFrom).

type Timetable = { url: string; token: string; every: number };

async function fetchTimetable(t: Timetable) {
  const res = await fetch(`${t.url}/api/events`, {
    headers: t.token ? { Authorization: `Bearer ${t.token}` } : {},
    signal: AbortSignal.timeout(30_000),
  });
  if (!res.ok) throw Object.assign(new Error(`HTTP Error ${res.status}: ${res.statusText}`), { name: 'HTTPError' });
  return backendEvents(await res.json());
}

/** One round: the backend's timetable into the owner's file. Returns [events written or null if unchanged, the
 *  backend's last successful read of EduPage]. */
export async function mirrorTimetable(t: Timetable, data: string): Promise<[number | null, string | null]> {
  const [events, fresh] = await fetchTimetable(t);
  if (fresh === null) return [null, null]; // never read EduPage yet: an empty list says nothing
  const master = join(data, 'calendars.json');
  return withLock(data, () => {
    const doc = read(master) ?? empty();
    if (!putTimetable(doc, events, bratislavaDay())) return [null, fresh];
    write(master, doc);
    return [events.length, fresh];
  });
}

// ------------------------------------------------------------------ booking links (booking.ts)

export function readBooking(folder: string): Booking {
  try {
    const b: unknown = JSON.parse(readFileSync(join(folder, 'booking.json'), 'utf8'));
    return isRecord(b) && Array.isArray(b.types) && Array.isArray(b.requests) ? (b as Booking) : emptyBooking();
  } catch {
    return emptyBooking();
  }
}

/** One person's booking and calendar as files; used inside withLock(folder), so a booking and a calendar edit never
 *  cross. A booked meeting goes into the link's calendar, else a calendar „Rezervácie“ made for it. */
export function fileStore(folder: string, taken: Span[] = []): BookingStore {
  const master = join(folder, 'calendars.json');
  const own = (doc: Doc, id: string) => (doc.calendars as { id?: unknown; sourceUrl?: unknown }[] | undefined)?.some((c) => c.id === id && !c.sourceUrl);
  const holder = (doc: Doc | null, uid: string) =>
    (doc?.calendars as { id: string; events?: { uid?: unknown }[] }[] | undefined)?.find((c) => c.events?.some((e) => e.uid === uid))?.id;
  return {
    read: () => readBooking(folder),
    write: (b) => {
      mkdirSync(folder, { recursive: true });
      write(join(folder, 'booking.json'), b);
    },
    doc: () => read(master),
    put(cal, event) {
      const doc = read(master) ?? empty();
      const id = own(doc, cal) ? cal : 'rezervacie';
      const ops = [...(id === 'rezervacie' ? [{ op: 'addcal', cal: id, name: 'Rezervácie', color: '#628790' }] : []), { op: 'put', cal: id, event }];
      write(master, applyOps(doc, ops));
      return id;
    },
    del(uid) {
      const doc = read(master);
      const cal = holder(doc, uid);
      if (doc && cal) write(master, applyOps(doc, [{ op: 'del', cal, uid }]));
    },
    has: (uid) => !!holder(read(master), uid),
    taken,
  };
}

const bookAnswer = (e: unknown) => {
  if (e instanceof BookError) return fail(e.status, e.message);
  throw e;
};

// ------------------------------------------------------------------ HTTP

export function calendarService(opts: { hs: string; owner: string; port: number; data: string; timetable?: Timetable; bookingUrl?: string; microsoft?: { url: string; tokenFile: string } }): Service {
  const { owner, data } = opts;
  const log = logger('calendar');
  const users = new Users({ hs: opts.hs, owner });
  const fetches = new Limit(60, 3600); // .ics downloads per person an hour: subscriptions refresh every 30 minutes
  const maxDoc = envInt('CALENDAR_MAX_DOC', 50 * 1024 * 1024); // one person's calendars.json (not the owner's)
  // Visitors of booking links: everyone comes through Caddy, so Cloudflare's header (or Caddy's) says who.
  const booked = new Limit(8, 3600);
  const looked = new Limit(900, 3600);
  const visitor = (req: Request) => req.headers.get('cf-connecting-ip') || (req.headers.get('x-forwarded-for') ?? '').split(',')[0]!.trim() || 'local';
  const bookingBase = (req: Request) => (opts.bookingUrl || `${req.headers.get('x-forwarded-proto') || 'https'}://${req.headers.get('host') || '127.0.0.1'}`).replace(/\/+$/, '');

  // Only the owner has Outlook and Teams in Weft; a time that is no date asks for nothing (booking.ts refuses it).
  const microsoft = opts.microsoft?.url ? takenBy(opts.microsoft) : null;
  const taken = async (folder: string, start: number, days: number) => (microsoft && folder === data && Number.isFinite(start) ? microsoft(...lookedAt(start, days)) : []);

  /** The public side of booking links: no token, the slug says whose. */
  async function book(req: Request, u: URL) {
    const asset = bookAsset(u.pathname);
    if (asset) return asset;
    const m = /^\/_calendar\/book\/([a-z0-9]+)(\/slots|\/r\/([a-z0-9]+)(\/cancel)?)?\/?$/.exec(u.pathname);
    if (!m) return fail(404, 'not found');
    const [, slug, rest, token, cancelling] = m;
    if (!(req.method === 'POST' ? booked : looked).take(visitor(req))) return fail(429, 'too many requests, try again later');
    const folder = folderOfSlug(data, slug!, readBooking);
    if (!folder) return req.method === 'GET' && !rest ? new Response(bookHtml(), { status: 404, headers: { 'Content-Type': 'text/html; charset=utf-8' } }) : fail(404, 'no such booking link');
    try {
      if (req.method === 'GET' && !rest) return new Response(bookHtml(), { headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex', 'Referrer-Policy': 'no-referrer' } });
      if (req.method === 'GET' && rest === '/slots') {
        const from = u.searchParams.get('from');
        const elsewhere = await taken(folder, shownDay(readBooking(folder), slug!, from), 7);
        return json(slots(fileStore(folder, elsewhere), slug!, from));
      }
      if (req.method === 'GET' && token && !cancelling) return json(status(fileStore(folder), slug!, token));
      if (req.method === 'POST' && token && cancelling) return await withLock(folder, () => json(cancel(fileStore(folder), slug!, token)));
      if (req.method === 'POST' && !rest) {
        if (Number(req.headers.get('content-length') || 0) > 8192) return fail(413, 'too large');
        const b = await body(req);
        if (!b) return fail(400, 'the body is not an object');
        const start = Date.parse(String(b.start));
        const elsewhere = Math.abs(start - Date.now()) < 200 * 864e5 ? await taken(folder, start, 1) : [];
        return await withLock(folder, () => json(request(fileStore(folder, elsewhere), slug!, b)));
      }
    } catch (e) {
      return bookAnswer(e);
    }
    return fail(404, 'not found');
  }
  let stopped = false;
  let wake = () => {};

  async function mirrorLoop(t: Timetable) {
    let failing = false;
    let seen: string | null = null;
    while (!stopped) {
      try {
        const [n, fresh] = await mirrorTimetable(t, data);
        if (n !== null) log.info(`timetable: ${n} events from the backend (EduPage read at ${fresh ?? 'None'})`);
        else if (fresh !== seen) log.info(`timetable: unchanged (EduPage read at ${fresh ?? 'None'})`);
        if (failing) log.info('timetable: backend reachable again');
        failing = false;
        seen = fresh;
      } catch (e) { // dell asleep or restarting: the last copy stays, the next round tries again
        if (!failing) log.info(`timetable: backend unreachable (${e instanceof Error ? `${e.name}: ${e.message}` : e}); keeping the last copy`);
        failing = true;
      }
      if (stopped) break;
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, t.every * 1000);
        wake = () => {
          clearTimeout(timer);
          resolve();
        };
      });
    }
  }

  return {
    name: 'calendar',
    port: opts.port,
    async start() {
      mkdirSync(data, { recursive: true });
      if (opts.timetable?.url) await mirrorLoop(opts.timetable);
    },
    stop() {
      stopped = true;
      wake();
    },
    async fetch(req) {
      const u = new URL(req.url);
      if (req.method !== 'GET' && req.method !== 'POST') return fail(501, 'unsupported method');
      if (u.pathname === '/_calendar/book.js' || u.pathname === '/_calendar/book.woff2' || u.pathname.startsWith('/_calendar/book/')) return book(req, u);
      // user_id: an appservice token (the EduPage bridge's double puppet) acting as that person; the homeserver checks it.
      const user = await users.who(bearer(req), u.searchParams.get('user_id'));
      if (!user) return fail(401, "a token of this server's people only");
      const folder = home(data, user, owner);
      if (u.pathname === '/_calendar/booking') {
        try {
          if (req.method === 'GET') return json(ownerView(fileStore(folder), bookingBase(req)));
          const b = await body(req);
          if (!b) return fail(400, 'the body is not an object');
          const asked = b.op === 'answer' && b.accept === true ? readBooking(folder).requests.find((r) => r.id === b.id) : undefined;
          const elsewhere = asked ? await taken(folder, Date.parse(asked.start), 1) : [];
          return await withLock(folder, () => {
            if (b.op === 'answer') answer(fileStore(folder, elsewhere), b);
            else editTypes(fileStore(folder), b);
            const doc = read(join(folder, 'calendars.json'));
            return json({ ...ownerView(fileStore(folder), bookingBase(req)), version: version(doc), doc });
          });
        } catch (e) {
          return bookAnswer(e);
        }
      }
      if (req.method === 'GET') {
        if (u.pathname === '/_calendar/fetch') {
          if (user !== owner && !fetches.take(user)) return fail(429, 'too many downloads, try again later');
          try {
            return json({ text: await fetchIcs(u.searchParams.get('url') ?? '') });
          } catch (e) {
            if (e instanceof OpError) return fail(400, e.message);
            return fail(422, e instanceof Error ? `${e.name}: ${e.message}` : String(e)); // the feed's fault: not "offline" in Weft
          }
        }
        if (u.pathname !== '/_calendar/doc') return fail(404, 'not found');
        const doc = read(join(folder, 'calendars.json'));
        const v = version(doc);
        const have = u.searchParams.get('have');
        // A client polling for changes gets the whole file only when it differs from what it has.
        if (have && have === v) return json({ version: v, same: true });
        return json({ version: v, doc });
      }
      if (u.pathname !== '/_calendar/ops') return fail(404, 'not found');
      const size = Number(req.headers.get('content-length') || 0);
      if (folder !== data && size > MAX_OPS) return fail(413, 'too large');
      let ops: unknown[];
      try {
        const text = size ? await req.text() : '';
        const body: unknown = JSON.parse(text || '{}');
        if (!isRecord(body)) throw new OpError("the body is not an object");
        ops = pyIter(body.ops);
      } catch (e) {
        return fail(400, e instanceof Error ? e.message : String(e));
      }
      const master = join(folder, 'calendars.json');
      return withLock(folder, () => {
        let doc: Doc;
        try {
          doc = applyOps(read(master) ?? empty(), ops);
        } catch (e) {
          return fail(400, e instanceof Error ? e.message : String(e));
        }
        const text = pyDumps(doc);
        if (folder !== data && codePoints(text) > maxDoc) return fail(413, 'calendar too large');
        write(master, doc);
        return json({ version: version(doc), doc });
      });
    },
  };
}

const codePoints = (s: string) => s.length - (s.match(/[\uD800-\uDBFF][\uDC00-\uDFFF]/g)?.length ?? 0);

const dataDir = () => expandHome(env('CALENDAR_DATA', '~/matrix-spike/calendar/data'));

export default function calendar() {
  return calendarService({
    hs: env('CALENDAR_HS', 'http://127.0.0.1:8008'),
    owner: env('OWNER'), // the owner's Matrix ID, ~/.config/weft/weft.env
    port: envInt('CALENDAR_PORT', 29327),
    data: dataDir(),
    bookingUrl: process.env.BOOKING_URL ?? '', // the guests' public address, so a copied link works outside the tailnet
    // The Microsoft bridge and the token it shares with the archive; empty turns it off.
    microsoft: {
      url: env('CALENDAR_MICROSOFT_URL', 'http://127.0.0.1:29330').replace(/\/+$/, ''),
      tokenFile: expandHome(env('CALENDAR_MICROSOFT_TOKEN_FILE', '~/matrix-spike/archive/bridge-token')),
    },
    timetable: {
      url: (process.env.TIMETABLE_URL ?? '').replace(/\/+$/, ''), // empty turns it off
      token: process.env.TIMETABLE_TOKEN ?? '', // the backend's KX_TOKEN, when it has one
      every: envInt('TIMETABLE_EVERY', 120),
    },
  });
}

if (import.meta.main && process.argv[2] === 'merge') {
  const body: unknown = JSON.parse(await Bun.stdin.text());
  const local = isRecord(body) && isRecord(body.local) ? body.local : {};
  if (!Array.isArray(local.calendars)) {
    console.error('merge: local is not a calendars.json');
    process.exit(1);
  }
  const data = dataDir();
  const out = await withLock(data, () => {
    const path = join(data, 'calendars.json');
    const master = read(path);
    const merged = master !== null ? merge(isRecord(body) && isRecord(body.base) ? body.base : null, local, master) : local;
    if (!isDeepStrictEqual(merged, master)) write(path, merged);
    return merged;
  });
  process.stdout.write(pyDumps(out));
}
