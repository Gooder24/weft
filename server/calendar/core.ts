// What Weft's calendar does to a calendars.json, without files or network: the three-way merge with a computer's copy,
// the edits Weft sends (ops), and the EduPage timetable put in. Moved from kalendar.py with Python's meaning of
// equality, truth and str() (server/lib/py.ts), so a document comes out the same; overenie/prepis-faza1/kalendar-diff
// compares the two on generated documents.
import { isRecord, pyEq, pyIter, pyRepr, pyStr, pyStrip, sortedJson, truthy } from '../lib/py.ts';

export type Doc = Record<string, unknown>;
type Obj = Record<string, unknown>;

/** A refusal of an edit, answered as 400 with its text (Python's ValueError). */
export class OpError extends Error {}

/** The file as Python's json.dumps(indent=2, ensure_ascii=False) writes it. */
export const dump = (doc: unknown) => JSON.stringify(doc, null, 2);

/** A calendars.json with nothing in it yet, in Kalendarix's current schema. */
export const empty = (): Doc => ({ schema: 2, calendars: [] });

export const version = (doc: unknown) =>
  doc === null || doc === undefined ? '' : new Bun.CryptoHasher('sha1').update(dump(doc)).digest('hex').slice(0, 12);

const get = (o: unknown, k: string) => {
  if (!isRecord(o)) throw new TypeError(`'${Array.isArray(o) ? 'list' : typeof o}' object has no attribute 'get'`);
  return o[k];
};
const has = (o: Obj, k: string) => Object.hasOwn(o, k);
/** o[k] = v, also for a key "__proto__" a JSON object may have. */
const set = (o: Obj, k: string, v: V) => Object.defineProperty(o, k, { value: v, writable: true, enumerable: true, configurable: true });
/** for e in v (no `or []`): None and numbers are Python's TypeError. */
const strictIter = (v: unknown): unknown[] => {
  if (typeof v === 'string') return [...v];
  if (Array.isArray(v) || isRecord(v)) return pyIter(v);
  throw new TypeError(`'${v === null ? 'NoneType' : typeof v}' object is not iterable`);
};

// ------------------------------------------------------------------ merge

const GONE = Symbol('gone'); // a field that is not there, as opposed to one that is null
type V = unknown;

/** Three-way choice for one value; null (whole events) or GONE (fields) means absent. */
export function pick<T>(b: T, l: T, m: T): T {
  if (pyEq(l, m)) return l;
  if (pyEq(l, b)) return m;
  if (pyEq(m, b)) return l;
  return l;
}

const field = (o: Obj, k: string): V => (has(o, k) ? o[k] : GONE);

function byKey(items: unknown, key: string) {
  const out = new Map<V, Obj>();
  for (const x of pyIter(items)) if (isRecord(x) && has(x, key)) out.set(x[key], x);
  return out;
}

const owned = (e: unknown) => isRecord(e) && pyStr(has(e, 'uid') ? e.uid : '').endsWith(TIMETABLE_OURS);
const hasUid = (e: unknown): e is Obj => isRecord(e) && has(e, 'uid');

/** Three-way merge of two calendars.json against their common base. Calendars merge field by field; an event whose
 *  uid is in one calendar on every side is one thing with a home calendar, so a move and an edit on different sides
 *  (or moves on both) end up as one event, each field picked on its own. A uid that some side keeps in several
 *  calendars (the same .ics imported twice) merges calendar by calendar. Conflicts: local wins. */
export function merge(base0: Doc | null, local0: Doc | null, master0: Doc | null): Doc {
  const base = truthy(base0) ? base0! : {};
  const master = truthy(master0) ? master0! : {};
  const local = timetableFrom(truthy(local0) ? local0! : {}, master);
  const out: Doc = {};
  for (const k of new Set([...Object.keys(master), ...Object.keys(local)])) {
    if (k === 'calendars') continue;
    const v = pick(field(base, k), field(local, k), field(master, k));
    if (v !== GONE) set(out, k, v);
  }
  const [bc, lc, mc] = [base, local, master].map((d) => byKey(d.calendars, 'id')) as [Map<V, Obj>, Map<V, Obj>, Map<V, Obj>];
  const meta = (c: Obj) => Object.fromEntries(Object.entries(c).filter(([k]) => k !== 'events'));

  // A side that removed the calendar changes nothing about its name or colour.
  const mergedMeta = (cid: V) => {
    const mb = bc.has(cid) ? meta(bc.get(cid)!) : {};
    const ml = lc.has(cid) ? meta(lc.get(cid)!) : mb;
    const mm = mc.has(cid) ? meta(mc.get(cid)!) : mb;
    const cal: Obj = {};
    for (const k of new Set([...Object.keys(mm), ...Object.keys(ml)])) {
      const v = pick(field(mb, k), field(ml, k), field(mm, k));
      if (v !== GONE) set(cal, k, v);
    }
    return cal;
  };

  const order = [...new Set([...mc.keys(), ...lc.keys()])];
  const kept = new Map<V, Obj>();
  for (const cid of order) if (pick(bc.has(cid), lc.has(cid), mc.has(cid))) kept.set(cid, mergedMeta(cid));
  const placed = new Map<V, V[]>(order.map((cid) => [cid, []]));

  // An event added or changed in a calendar the other side removed brings the calendar back.
  const place = (cid: V, event: V, changed: boolean) => {
    if (!kept.has(cid)) {
      if (!changed || !placed.has(cid)) return;
      kept.set(cid, mergedMeta(cid));
    }
    placed.get(cid)!.push(event);
  };

  const fields = (be: Obj, le: Obj, me: Obj) => {
    const event: Obj = {};
    for (const k of new Set([...Object.keys(me), ...Object.keys(le)])) {
      const v = pick(field(be, k), field(le, k), field(me, k));
      if (v !== GONE) set(event, k, v);
    }
    return event;
  };

  type Spot = [V, Obj];
  const where = (cals: Map<V, Obj>) => {
    const found = new Map<V, Spot[]>();
    for (const [cid, c] of cals) {
      for (const e of pyIter(c.events)) {
        if (!hasUid(e)) continue;
        if (!found.has(e.uid)) found.set(e.uid, []);
        found.get(e.uid)!.push([cid, e]);
      }
    }
    return found;
  };
  const [bw, lw, mw] = [where(bc), where(lc), where(mc)] as const;
  const single = (uid: V) => [bw, lw, mw].every((w) => (w.get(uid)?.length ?? 0) <= 1);
  const uids = new Set<V>();
  for (const cals of [mc, lc]) for (const c of cals.values()) for (const e of pyIter(c.events)) if (hasUid(e)) uids.add(e.uid);
  for (const uid of uids) {
    if (single(uid)) {
      const [b, l, m] = [bw, lw, mw].map((w) => w.get(uid)?.[0] ?? null) as [Spot | null, Spot | null, Spot | null];
      if (l === null || m === null) {
        const r = pick(b, l, m);
        if (r !== null) place(r[0], r[1], !pyEq(r, b));
        continue;
      }
      const [bh, be] = b ?? [null, {}];
      const home = pick(bh, l[0], m[0]);
      const event = fields(be, l[1], m[1]);
      place(home, event, b === null || !pyEq([home, event], b));
    } else {
      // In several calendars somewhere (an .ics imported twice, or one uid twice in a calendar): each calendar's
      // copies pair up in order and merge field by field.
      for (const cid of order) {
        const [bl, ll, ml] = [bw, lw, mw].map((w) => (w.get(uid) ?? []).filter(([c2]) => pyEq(c2, cid)).map(([, e]) => e));
        for (let n = 0; n < Math.max(ll!.length, ml!.length); n++) {
          const [be, le, me] = [bl!, ll!, ml!].map((x) => x[n] ?? null);
          const e = le !== null && me !== null ? fields(truthy(be) ? be! : {}, le!, me!) : pick(be, le, me);
          if (e !== null) place(cid, e, !pyEq(e, be));
        }
      }
    }
  }
  // Events without a uid (none of Kalendarix's own) are told apart only by their content: each distinct one is kept
  // as many times as the three-way pick of its counts says.
  const plain = (cals: Map<V, Obj>, cid: V) => pyIter(cals.get(cid)?.events).filter((e) => !hasUid(e));
  for (const cid of order) {
    const [bl, ll, ml] = [bc, lc, mc].map((cals) => plain(cals, cid).map(sortedJson)) as [string[], string[], string[]];
    const count = (xs: string[], x: string) => xs.filter((y) => y === x).length;
    for (const x of new Set([...ml, ...ll])) {
      const e: V = JSON.parse(x);
      const times = pick(count(bl, x), count(ll, x), count(ml, x));
      for (let i = 0; i < times; i++) place(cid, e, times !== count(bl, x));
    }
  }
  // Each calendar keeps the order the computer's file had (then Weft's), whatever order events were merged in; the
  // n-th copy of a uid (or of a uid-less event) takes the n-th place of its kind.
  const keyOf = (e: V, seen: Map<string, number>) => {
    const k = JSON.stringify(hasUid(e) ? e.uid : `\0${sortedJson(e)}`);
    const n = seen.get(k) ?? 0;
    seen.set(k, n + 1);
    return `${k}\u0001${n}`;
  };
  const rank = (cid: V) => {
    const pos = new Map<string, number>();
    for (const cals of [lc, mc]) {
      const seen = new Map<string, number>();
      for (const e of pyIter(cals.get(cid)?.events)) {
        const k = keyOf(e, seen);
        if (!pos.has(k)) pos.set(k, pos.size);
      }
    }
    return pos;
  };
  for (const cid of placed.keys()) {
    const pos = rank(cid);
    const seen = new Map<string, number>();
    const keyed = placed.get(cid)!.map((e, i) => [pos.get(keyOf(e, seen)) ?? pos.size + i, e] as const);
    placed.set(cid, keyed.sort((a, b) => a[0] - b[0]).map(([, e]) => e));
  }
  out.calendars = order.filter((cid) => kept.has(cid)).map((cid) => ({ ...kept.get(cid), events: placed.get(cid) }));
  return out;
}

/** `local` with master's EduPage timetable lessons: asus mirrors the backend all the time, while a computer that slept
 *  brings an old copy, and its stale lessons must not win the merge (nor have their uids, which are only a day's row
 *  numbers, paired up field by field with other lessons). */
export function timetableFrom(local: Doc, master: Doc): Doc {
  const mt = pyIter(master.calendars).find((c) => isRecord(c) && pyEq(c.id, TIMETABLE_CAL)) as Obj | undefined;
  if (mt === undefined || !Array.isArray(local.calendars)) return local;
  if (!local.calendars.some((c) => isRecord(c) && pyEq(c.id, TIMETABLE_CAL))) {
    // Removed on the computer (or never there): the service puts it back anyway, so keep it, history included.
    return { ...local, calendars: [...local.calendars, mt] };
  }
  const ours = pyIter(mt.events).filter(owned);
  const cals = local.calendars.map((c) =>
    isRecord(c) && pyEq(c.id, TIMETABLE_CAL) ? { ...c, events: [...pyIter(c.events).filter((e) => !owned(e)), ...ours] } : c);
  return { ...local, calendars: cals };
}

// ------------------------------------------------------------------ edits

export function managed(event: Obj, calId: V) {
  if (event.remote === true) return true;
  const uid = pyStr(has(event, 'uid') ? event.uid : '');
  const at = uid.lastIndexOf('@');
  if (!(at >= 0 && at < uid.length - 1)) return false;
  if (typeof calId !== 'string') throw new TypeError(`'${typeof calId}' object has no attribute 'startswith'`);
  return calId.startsWith(`${uid.slice(at + 1)}-`);
}

export const TESTS_NAME = 'Testy'; // the EduPage bridge finds the calendar it writes tests into by this name (TESTS_CALENDAR)
const casefold = (s: string) => s.toUpperCase().toLowerCase();
const isTests = (n: V) => casefold(pyStrip(pyStr(truthy(n) ? n : ''))) === casefold(TESTS_NAME);

/** Why a calendar may not be removed, or null: a program fills it and would fail or bring it back. A subscription may
 *  go: Weft (or Kalendarix) refreshes only a calendar that is there. */
export function undeletable(cal: Obj) {
  if (pyEq(cal.id, TIMETABLE_CAL)) return 'this calendar belongs to a sync program';
  if (truthy(cal.sourceUrl)) return null;
  if (pyIter(cal.events).some((e) => isRecord(e) && managed(e, cal.id))) return 'this calendar belongs to a sync program';
  if (isTests(cal.name)) return 'the EduPage bridge writes tests into this calendar';
  return null;
}

const HEX = /^#[0-9a-fA-F]{6}$/;
const BUILT_IN_CATEGORIES = new Set(['school', 'school-events', 'tests', 'trips', 'holidays', 'family']); // Kalendarix's own (categories.ts)
const fresh = (): Obj => ({ description: '', notes: '', location: '', allDay: false, rrule: null, exdates: [], alarmMinutes: '' });

function hexColor(v: V, what = 'color') {
  if (typeof v !== 'string' || !HEX.test(v)) throw new OpError(`${what} must be #rrggbb`);
  return v.toLowerCase();
}

/** Events of an imported or subscribed .ics, checked as a put checks one. */
function newEvents(events: V, remote = false) {
  if (!Array.isArray(events)) throw new OpError('events must be a list');
  return events.map((e) => {
    if (!isRecord(e) || typeof e.uid !== 'string' || !e.uid) throw new OpError('an event needs a uid');
    for (const k of ['title', 'start', 'end']) if (typeof e[k] !== 'string') throw new OpError(`event.${k} must be text`);
    return { ...fresh(), ...e, ...(remote ? { remote: true } : {}) };
  });
}

type Category = { id: string; name: string; color: string };

/** Categories of Karchi's own by id, as Kalendarix reads them: the file's list, then a category only a calendar names. */
export function ownCategories(doc: Doc) {
  const out = new Map<string, Category>();
  const named = (name: V, id: string) => pyStrip(pyStr(truthy(name) ? name : '')) || id;
  for (const c of pyIter(doc.categories)) {
    if (isRecord(c) && typeof c.id === 'string' && c.id && typeof c.color === 'string' && HEX.test(c.color)) {
      out.set(c.id, { id: c.id, name: named(c.name, c.id), color: c.color.toLowerCase() });
    }
  }
  for (const cal of pyIter(doc.calendars)) {
    const cid = get(cal, 'category');
    if (typeof cid !== 'string' || !cid || out.has(cid) || BUILT_IN_CATEGORIES.has(cid)) continue;
    const c = cal as Obj;
    const color = [c.customColor, c.color].find((x): x is string => typeof x === 'string' && HEX.test(x));
    if (color) out.set(cid, { id: cid, name: named(c.name, cid), color: color.toLowerCase() });
  }
  return out;
}

/** name, category, colour and autoAccent of addcal and updcal; colour fields as Kalendarix keeps them (withColors). */
function calendarFields(op: Obj, cal: Obj | null = null) {
  const out: Obj = {};
  if (has(op, 'name') || cal === null) {
    const name = op.name;
    if (typeof name !== 'string' || !pyStrip(name)) throw new OpError('a calendar needs a name');
    out.name = pyStrip(name);
  }
  if (has(op, 'color') || cal === null) {
    const color = hexColor(op.color);
    out.color = color;
    out.customColor = color;
  }
  if (has(op, 'category')) {
    if (typeof op.category !== 'string') throw new OpError('category must be text');
    out.category = op.category;
  }
  if (has(op, 'autoAccent')) {
    if (typeof op.autoAccent !== 'boolean') throw new OpError('autoAccent must be true or false');
    out.autoAccent = op.autoAccent;
  }
  return out;
}

/** A dictionary key Python could hash: a list or an object as `cals.get(...)` is its TypeError. */
const hashable = (v: V) => {
  if (Array.isArray(v) || isRecord(v)) throw new TypeError(`unhashable type: '${Array.isArray(v) ? 'list' : 'dict'}'`);
  return v;
};

const nowIso = () => `${new Date().toISOString().slice(0, 19)}.000Z`;

/** Weft's edits, in order, on doc itself; the first refusal throws (the caller then writes nothing). */
export function applyOps(doc: Doc, ops: unknown[], now = nowIso): Doc {
  const cals = byKey(doc.calendars, 'id');
  for (const op of ops) {
    if (!isRecord(op)) throw new OpError('an op is an object');
    const kind = op.op;
    if (kind === 'addcal') {
      const cid = op.cal;
      if (typeof cid !== 'string' || !cid) throw new OpError('a calendar needs an id');
      const fields = calendarFields(op);
      if (cals.has(cid)) continue;
      if (isTests(fields.name) && [...cals.values()].some((c) => isTests(c.name))) {
        throw new OpError('there is a Testy calendar already: the EduPage bridge writes into one');
      }
      const url = has(op, 'sourceUrl') ? op.sourceUrl : null;
      if (url !== null && !(typeof url === 'string' && /^https?:\/\//.test(url))) throw new OpError('sourceUrl must be an http(s) address');
      // Kalendarix's fields for a calendar of one's own; the colour it shows is customColor.
      const cal: Obj = { id: cid, ...fields, visible: true, ...(url ? { sourceUrl: url } : {}), events: newEvents(truthy(op.events) ? op.events : []) };
      cals.set(cid, cal);
      if (!has(doc, 'calendars')) doc.calendars = [];
      if (!Array.isArray(doc.calendars)) throw new TypeError("'calendars' has no attribute 'append'");
      doc.calendars.push(cal);
      continue;
    }
    if (kind === 'addcat' || kind === 'updcat' || kind === 'delcat') {
      catOp(doc, op);
      continue;
    }
    if (kind === 'delcal') {
      const cal = cals.get(hashable(op.cal));
      if (cal === undefined) continue;
      const why = undeletable(cal);
      if (why) throw new OpError(why);
      doc.calendars = (doc.calendars as unknown[]).filter((c) => c !== cal);
      cals.delete(cal.id);
      continue;
    }
    const cal = cals.get(hashable(op.cal));
    if (cal === undefined) throw new OpError(`no calendar ${pyRepr(op.cal)}`);
    if (kind === 'updcal') {
      const fields = calendarFields(op, cal);
      // The EduPage bridge finds the calendar it writes tests into by its name.
      if (has(fields, 'name') && isTests(cal.name) && !isTests(fields.name)) throw new OpError('the EduPage bridge finds the Testy calendar by its name');
      if (has(fields, 'name') && isTests(fields.name) && !isTests(cal.name) && [...cals.values()].some((c) => isTests(c.name))) {
        throw new OpError('there is a Testy calendar already: the EduPage bridge writes into one');
      }
      Object.assign(cal, fields);
      continue;
    }
    if (kind === 'accent') {
      const { key, color } = op;
      if (typeof key !== 'string' || !key) throw new OpError("an accent needs the title's key");
      const before = truthy(cal.accents) ? cal.accents : {};
      if (!isRecord(before)) throw new TypeError('accents is not a dictionary');
      const accents: Obj = { ...before };
      if (color === null || color === undefined) delete accents[key];
      else set(accents, key, hexColor(color));
      cal.accents = accents;
      continue;
    }
    if (kind === 'feed') {
      if (!truthy(cal.sourceUrl)) throw new OpError('only a subscribed calendar takes a download');
      // Events added by hand stay; the last download goes.
      cal.events = [...pyIter(cal.events).filter((e) => get(e, 'remote') !== true), ...newEvents(op.events, true)];
      cal.fetchedAt = now();
      continue;
    }
    if (!has(cal, 'events')) cal.events = [];
    const events = cal.events;
    const uid = truthy(op.uid) ? op.uid : get(truthy(op.event) ? op.event : {}, 'uid');
    if (typeof uid !== 'string' || !uid) throw new OpError('an event needs a uid');
    const list = strictIter(events);
    const old = list.find((e) => pyEq(get(e, 'uid'), uid)) as Obj | undefined;
    if ((old && managed(old, cal.id)) || managed({ uid }, cal.id)) throw new OpError('this event belongs to a sync program');
    if (kind === 'del') {
      cal.events = list.filter((e) => !pyEq(get(e, 'uid'), uid));
    } else if (kind === 'put') {
      if (!has(op, 'event')) throw new TypeError("'event'");
      const event = op.event;
      for (const k of ['title', 'start', 'end']) if (typeof get(event, k) !== 'string') throw new OpError(`event.${k} must be text`);
      // Fields Weft does not send (repetition, Kalendarix's colours, another program's) stay as they were.
      const next = { ...(old && truthy(old) ? old : fresh()), ...(event as Obj) };
      if (!Array.isArray(events)) throw new TypeError("events has no attribute 'append'");
      if (old) events[events.indexOf(old)] = next;
      else events.push(next);
    } else {
      throw new OpError(`unknown op ${pyRepr(has(op, 'op') ? op.op : null)}`);
    }
  }
  return doc;
}

/** A category of Karchi's own added, renamed or recoloured, or removed (Kalendarix's addCategory, updateCategory,
 *  deleteCategory): calendars of that kind follow; a removed one's calendars keep its colour as their own. */
function catOp(doc: Doc, op: Obj) {
  const cid = op.id;
  if (typeof cid !== 'string' || !cid) throw new OpError('a category needs an id');
  const stored = pyIter(doc.categories).filter(isRecord);
  const own = ownCategories(doc);
  if (op.op === 'addcat') {
    const name = op.name;
    if (typeof name !== 'string' || !pyStrip(name)) throw new OpError('a category needs a name');
    const color = hexColor(op.color);
    if (BUILT_IN_CATEGORIES.has(cid)) throw new OpError('Kalendarix has a category of that id');
    if (!stored.some((c) => pyEq(c.id, cid))) doc.categories = [...stored, { id: cid, name: pyStrip(name), color }];
    return;
  }
  const cur = own.get(cid);
  if (cur === undefined) return; // gone already, or one that comes with Kalendarix
  if (op.op === 'updcat') {
    const nxt = { ...cur };
    if (has(op, 'name')) {
      if (typeof op.name !== 'string' || !pyStrip(op.name)) throw new OpError('a category needs a name');
      nxt.name = pyStrip(op.name);
    }
    if (has(op, 'color')) nxt.color = hexColor(op.color);
    doc.categories = stored.some((c) => pyEq(c.id, cid)) ? stored.map((c) => (pyEq(c.id, cid) ? { ...c, ...nxt } : c)) : [...stored, nxt];
    for (const cal of pyIter(doc.calendars)) {
      if (pyEq(get(cal, 'category'), cid)) {
        (cal as Obj).color = nxt.color;
        (cal as Obj).customColor = nxt.color;
      }
    }
    return;
  }
  doc.categories = stored.filter((c) => !pyEq(c.id, cid));
  for (const cal of pyIter(doc.calendars)) {
    for (const e of pyIter(get(cal, 'events'))) if (isRecord(e) && pyEq(e.category, cid)) delete e.category;
    if (pyEq((cal as Obj).category, cid)) Object.assign(cal as Obj, { category: '', color: cur.color, customColor: cur.color });
  }
}

// ------------------------------------------------------------------ the EduPage timetable

export const TIMETABLE_CAL = 'lifeos-edupage';
const TIMETABLE_OURS = '@lifeos';
export const timetableOwned = owned;

const ISO = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2})(?:[.,]\d{1,6})?)?(Z|[+-]\d{2}(?::?\d{2}(?::\d{2})?)?)?)?$/;

/** An ISO time as Kalendarix stores Date.toISOString(): UTC with milliseconds (Python's fromisoformat, astimezone
 *  and strftime; a time without an offset is this machine's local time). */
export function utcMs(iso: string) {
  const m = ISO.exec(iso);
  if (!m) throw new OpError(`Invalid isoformat string: ${pyRepr(iso)}`);
  const [y, mo, d, h = 0, mi = 0, s = 0] = [m[1], m[2], m[3], m[4], m[5], m[6]].map((x) => (x === undefined ? undefined : Number(x))) as number[];
  const days = new Date(Date.UTC(y!, mo!, 0)).getUTCDate();
  if (mo! < 1 || mo! > 12 || d! < 1 || d! > days || h > 23 || mi > 59 || s > 59) throw new OpError(`Invalid isoformat string: ${pyRepr(iso)}`);
  let at: number;
  const zone = m[7];
  if (zone === undefined) at = new Date(y!, mo! - 1, d!, h, mi, s).getTime();
  else {
    let offset = 0;
    if (zone !== 'Z') {
      const digits = zone.slice(1).replace(/:/g, '');
      offset = (Number(digits.slice(0, 2)) * 3600 + Number(digits.slice(2, 4) || 0) * 60 + Number(digits.slice(4, 6) || 0)) * (zone[0] === '-' ? -1 : 1);
      if (Number(digits.slice(0, 2)) > 23 || Number(digits.slice(2, 4) || 0) > 59) throw new OpError(`Invalid isoformat string: ${pyRepr(iso)}`);
    }
    at = Date.UTC(y!, mo! - 1, d!, h, mi, s) - offset * 1000;
  }
  return `${new Date(at).toISOString().slice(0, 19)}.000Z`;
}

export type BackendEvent = { uid: string; title: string; description: string; location: string; start: string; end: string; all_day: boolean; color?: string | null };

/** One backend event the way kalendarix_edupage_sync.py writes it into calendars.json. */
export function timetableEvent(e: BackendEvent) {
  const out: Obj = {
    uid: e.uid, title: e.title, description: e.description, notes: e.description, location: e.location,
    start: utcMs(e.start), end: utcMs(e.end), allDay: e.all_day, rrule: null, exdates: [], alarmMinutes: '',
  };
  if (e.color) out.color = e.color;
  return out;
}

/** The backend's events in place of the timetable calendar's earlier ones; true when anything changed. Events added to
 *  that calendar by hand stay, as do its name, colour and visibility, and lessons of past days the backend no longer
 *  has (uid "<date>-<n>@lifeos"; it serves 30 days back). `today` is YYYY-MM-DD in Bratislava. */
export function putTimetable(doc: Doc, events: BackendEvent[], today: string) {
  if (!has(doc, 'calendars')) doc.calendars = [];
  const cals = doc.calendars;
  let cal = pyIter(cals).find((c) => isRecord(c) && pyEq(c.id, TIMETABLE_CAL)) as Obj | undefined;
  if (cal === undefined) {
    cal = { id: TIMETABLE_CAL, name: 'EduPage rozvrh', color: '#a6e3a1', visible: true, colorSlot: 1, customColor: '#a6e3a1', events: [] };
    if (!Array.isArray(cals)) throw new TypeError("'calendars' has no attribute 'append'");
    cals.push(cal);
  }
  const current = pyIter(cal.events);
  // Days the backend sent, and today and later, are replaced whole. A past day it sent nothing for stays: it never
  // reads past days again, so such a day is one its store does not have (too old, or it was off), not an empty one.
  const day = (uid: string) => [...uid].slice(0, 10).join('');
  const sent = new Set(events.map((e) => day(e.uid)));
  const stays = (e: V) => owned(e) && day(pyStr((e as Obj).uid)) < today && !sent.has(day(pyStr((e as Obj).uid)));
  // Always in this order (hand-made, kept lessons, the backend's), the order timetableFrom gives a merge too.
  const updated = [...current.filter((e) => !owned(e)), ...current.filter(stays), ...events.map(timetableEvent)];
  if (pyEq(updated, current) && has(cal, 'events')) return false;
  cal.events = updated;
  return true;
}

/** The backend's answer checked whole before anything is written: its events and when it last read EduPage. */
export function backendEvents(body: unknown): [BackendEvent[], string | null] {
  if (!isRecord(body) || !Array.isArray(body.events)) throw new OpError('not an events answer');
  const events = body.events;
  const fresh = has(body, 'last_success_at') ? body.last_success_at : null;
  for (const e of events) { // every field there and of its kind
    const ok = isRecord(e) && ['uid', 'title', 'description', 'location', 'start', 'end'].every((k) => typeof e[k] === 'string')
      && (e.uid as string).endsWith(TIMETABLE_OURS) && typeof e.all_day === 'boolean' && (e.color === undefined || e.color === null || typeof e.color === 'string');
    if (!ok) throw new OpError('an event is not what the backend sends');
    timetableEvent(e as BackendEvent);
  }
  if (fresh !== null && !(typeof fresh === 'string' && fresh)) throw new OpError('last_success_at is not a time');
  return [events as BackendEvent[], fresh as string | null];
}

/** Today in Bratislava, YYYY-MM-DD. */
export const bratislavaDay = (at = new Date()) => at.toLocaleDateString('en-CA', { timeZone: 'Europe/Bratislava' });
