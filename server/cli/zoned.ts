// Times in Europe/Bratislava as weft.py's datetimes with tzinfo=ZoneInfo("Europe/Bratislava") behave: adding a
// timedelta, subtracting and comparing two of them go by the wall clock (Python ignores the offsets when both have the
// same tzinfo), the offset comes from the wall time and its fold (in a gap the one before it), astimezone to UTC is
// exact. A time in UTC (an UNTIL with Z) compares by the moment.
//
//   const t = local(2026, 3, 29, 2, 30);      // in the spring gap: Python's 02:30+01:00
//   isoformat(addMs(t, 3_600_000));           // "2026-03-29T03:30:00+02:00"
const TZ = 'Europe/Bratislava';
export const DAY = 86_400_000;

/** A wall time as milliseconds read as UTC, its fold, and whether it is Bratislava's or UTC's. */
export type Zoned = { wall: number; fold: 0 | 1; utc: boolean };

const parts = new Intl.DateTimeFormat('en-US', {
  timeZone: TZ, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric', era: 'short',
});
const offsets = new Map<number, number>();

/** Bratislava's offset (ms) at a moment. */
export function offsetAt(utcMs: number) {
  const hour = Math.floor(utcMs / 3_600_000);
  const known = offsets.get(hour);
  if (known !== undefined) return known;
  const p = Object.fromEntries(parts.formatToParts(new Date(hour * 3_600_000)).map((x) => [x.type, x.value]));
  const year = p.era === 'BC' ? 1 - Number(p.year) : Number(p.year);
  const d = new Date(0);
  d.setUTCFullYear(year, Number(p.month) - 1, Number(p.day));
  d.setUTCHours(Number(p.hour), Number(p.minute), Number(p.second), 0);
  const off = d.getTime() - hour * 3_600_000;
  offsets.set(hour, off);
  return off;
}

/** The moment of a Bratislava wall time (zoneinfo: fold 0 the earlier of two, in a gap the offset before it). */
export function utcOf(t: Zoned) {
  if (t.utc) return t.wall;
  const candidates = [...new Set([offsetAt(t.wall - 6 * 3_600_000), offsetAt(t.wall + 6 * 3_600_000)])];
  const valid = candidates.filter((o) => offsetAt(t.wall - o) === o).sort((a, b) => b - a);
  if (valid.length === 2) return t.wall - (t.fold ? valid[1]! : valid[0]!);
  if (valid.length === 1) return t.wall - valid[0]!;
  return t.wall - (t.fold ? offsetAt(t.wall + DAY) : offsetAt(t.wall - DAY));
}

export const offsetOf = (t: Zoned) => (t.utc ? 0 : t.wall - utcOf(t));

/** astimezone(TZ): the wall time of a moment, fold 1 for the second of two same wall times. */
export function fromUtc(ms: number): Zoned {
  const wall = ms + offsetAt(ms);
  const first = utcOf({ wall, fold: 0, utc: false });
  return { wall, fold: first === ms ? 0 : 1, utc: false };
}

export const inUtc = (ms: number): Zoned => ({ wall: ms, fold: 0, utc: true });
export const local = (y: number, mo: number, d: number, h = 0, mi = 0, s = 0, ms = 0, fold: 0 | 1 = 0): Zoned =>
  ({ wall: wallMs(y, mo, d, h, mi, s, ms), fold, utc: false });

export function wallMs(y: number, mo: number, d: number, h = 0, mi = 0, s = 0, ms = 0) {
  const x = new Date(0);
  x.setUTCFullYear(y, mo - 1, d);
  x.setUTCHours(h, mi, s, ms);
  return x.getTime();
}

/** datetime + timedelta: the wall clock moves, fold back to 0. */
export const addMs = (t: Zoned, ms: number): Zoned => ({ wall: t.wall + ms, fold: 0, utc: t.utc });

/** a - b as a timedelta in ms: by the wall clock when both are Bratislava's, else by the moment. */
export const diffMs = (a: Zoned, b: Zoned) => (a.utc === b.utc ? a.wall - b.wall : utcOf(a) - utcOf(b));

/** a < b (negative), equal (0) or later, as Python compares them. */
export const cmp = (a: Zoned, b: Zoned) => diffMs(a, b);

/** date(): days since 1970-01-01 of the wall time. */
export const dayOf = (t: Zoned) => Math.floor(t.wall / DAY);

export function fields(t: Zoned) {
  const d = new Date(t.wall);
  return { year: d.getUTCFullYear(), month: d.getUTCMonth() + 1, day: d.getUTCDate(), hour: d.getUTCHours(), minute: d.getUTCMinutes(), second: d.getUTCSeconds(), ms: d.getUTCMilliseconds() };
}

const p2 = (n: number) => String(n).padStart(2, '0');
const p4 = (n: number) => String(n).padStart(4, '0');

/** isoformat(): wall time and offset, microseconds only when there are some. */
export function isoformat(t: Zoned) {
  const f = fields(t);
  const off = offsetOf(t) / 60_000;
  const sign = off < 0 ? '-' : '+';
  const frac = f.ms ? `.${String(f.ms * 1000).padStart(6, '0')}` : '';
  return `${p4(f.year)}-${p2(f.month)}-${p2(f.day)}T${p2(f.hour)}:${p2(f.minute)}:${p2(f.second)}${frac}${sign}${p2(Math.floor(Math.abs(off) / 60))}:${p2(Math.abs(off) % 60)}`;
}

/** strftime with %Y (not padded below 1000, as glibc), %m %d %H %M %S. */
export function strftime(t: Zoned, format: string) {
  const f = fields(t);
  return format.replace(/%([YmdHMS])/g, (_, c: string) =>
    c === 'Y' ? String(f.year) : p2({ m: f.month, d: f.day, H: f.hour, M: f.minute, S: f.second }[c as 'm' | 'd' | 'H' | 'M' | 'S']));
}

/** astimezone(UTC) as a Zoned in UTC. */
export const toUtc = (t: Zoned) => inUtc(utcOf(t));

/** The wall time of the same day at midnight (combine(date, time()), fold 0). */
export const midnight = (t: Zoned): Zoned => ({ wall: dayOf(t) * DAY, fold: 0, utc: t.utc });

/** datetime.now(TZ). */
export const now = () => fromUtc(Date.now());
