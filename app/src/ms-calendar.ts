// The Outlook and Teams calendar's own words, without the page: a repetition of the event editor as Microsoft Graph's
// patternedRecurrence, and local times as Graph takes them. Check: bun test tests/ms-calendar
import * as Cal from './calendar.ts';

const DAYS: Record<string, string> = { MO: 'monday', TU: 'tuesday', WE: 'wednesday', TH: 'thursday', FR: 'friday', SA: 'saturday', SU: 'sunday' };
const two = (n: number) => String(n).padStart(2, '0');
export const msDay = (d: Date | number) => { const x = new Date(d); return `${x.getFullYear()}-${two(x.getMonth() + 1)}-${two(x.getDate())}`; };
/** "2026-12-22T10:00:00", this device's clock; the zone goes beside it. */
export const msTime = (d: Date | number) => { const x = new Date(d); return `${msDay(x)}T${two(x.getHours())}:${two(x.getMinutes())}:00`; };
export const msZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';

const listOf = (v: unknown) => (Array.isArray(v) ? v : typeof v === 'string' ? v.split(',') : []).map((x) => String(x).trim().toUpperCase()).filter(Boolean);

/** Graph's recurrence for a rule the event editor makes (daily, workdays, weekly, monthly by date or weekday, yearly). */
export function msRecurrence(rule: Cal.Rule | null, start: Date): Record<string, unknown> | undefined {
  if (!rule?.FREQ) return undefined;
  const interval = Math.max(1, Math.floor(Number(rule.INTERVAL)) || 1);
  const own = Cal.WEEKDAYS[(start.getDay() + 6) % 7]!;
  const byday = listOf(rule.BYDAY);
  const weekly = (days: string[]) => ({ type: 'weekly', interval, daysOfWeek: days.map((d) => DAYS[d]), firstDayOfWeek: 'monday' });
  let pattern: Record<string, unknown>;
  if (rule.FREQ === 'DAILY') pattern = byday.length ? weekly(byday) : { type: 'daily', interval };
  else if (rule.FREQ === 'WEEKLY') pattern = weekly(byday.length ? byday : [own]);
  else if (rule.FREQ === 'MONTHLY') {
    const nth = /^(-?\d)([A-Z]{2})$/.exec(byday[0] || '');
    // A fifth Wednesday is not in every month; Graph knows only first to fourth and last.
    pattern = nth ? { type: 'relativeMonthly', interval, daysOfWeek: [DAYS[nth[2]!]], index: ['first', 'second', 'third', 'fourth'][+nth[1]! - 1] || 'last' }
      : { type: 'absoluteMonthly', interval, dayOfMonth: start.getDate() };
  } else pattern = { type: 'absoluteYearly', interval, dayOfMonth: start.getDate(), month: start.getMonth() + 1 };
  const until = rule.UNTIL ? Cal.parseUntil(rule.UNTIL) : null;
  const range = rule.COUNT ? { type: 'numbered', numberOfOccurrences: rule.COUNT } : until != null ? { type: 'endDate', endDate: msDay(until) } : { type: 'noEnd' };
  return { pattern, range: { ...range, startDate: msDay(start), recurrenceTimeZone: msZone() } };
}

// ---- when everybody has time

export type Span = [start: number, end: number];
export const touches = (spans: Span[], start: number, end: number) => spans.some(([a, b]) => a < end && b > start);
/** The starts nearest to `start` within the week from its day when nobody of `busy` is taken for `length`: workdays,
 *  8:00–18:00, on half hours, never in the past; at most `count`, in order of time. */
export function commonTimes(busy: Span[], start: number, length: number, now: number, count = 3): number[] {
  const free: number[] = [], day = new Date(start);
  for (let n = 0; n < 7; n++) {
    const at = (h: number, m = 0) => +new Date(day.getFullYear(), day.getMonth(), day.getDate() + n, h, m);
    if ([0, 6].includes(new Date(at(12)).getDay())) continue;
    for (let m = 8 * 60; at(0, m) + length <= at(18); m += 30) if (at(0, m) > now && !touches(busy, at(0, m), at(0, m) + length)) free.push(at(0, m));
  }
  return free.sort((a, b) => Math.abs(a - start) - Math.abs(b - start) || a - b).slice(0, count).sort((a, b) => a - b);
}

/** The addresses a field of invited people names, without what is still being typed wrong. */
export const addressesIn = (text: string) => [...new Set([...text.matchAll(/[^\s<>,;"']+@[^\s<>,;"']+\.[^\s<>,;"']+/g)].map((m) => m[0].toLowerCase()))];
/** The person being typed at the end of such a field ('' when it ends in a whole address or a comma), and the field
 *  with that replaced by an address, ready for the next one. */
export function typedPerson(text: string) {
  const last = /[^,;]*$/.exec(text)![0].trim();
  return addressesIn(last).length || last.length < 2 ? '' : last;
}
export const withPerson = (text: string, address: string) => `${text.replace(/[^,;]*$/, '')}${/[,;]\s*[^,;]*$/.test(text) ? ' ' : ''}${address}, `.replace(/([,;]) {2,}/g, '$1 ');

// ---- To Do

/** The day a task is due, on this device's clock: the bridge gives midnight of the person's zone as a moment, or a day. */
export const dueDay = (due: string) => (/^\d{4}-\d{2}-\d{2}$/.test(due) || !due ? due : msDay(Date.parse(due)));
