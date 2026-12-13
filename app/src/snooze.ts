// „Odložiť“ like T3 Code's snooze: presets that say when a chat (or a stashed draft) comes back, and the clock's
// format. Account data `sk.karchi.snooze` ({ presets, timeFormat }) holds them for every device; the defaults are
// Karchi's T3 Code settings on x270 (2026-12-13). Pure: no page state, so tests/snooze can check it.

/** A preset: „o 60 minút“, or a day and a time („zajtra 05:15“, „utorok 05:00“). The same shape as T3's. */
export type SnoozePreset = { kind: 'after'; minutes: number } | { kind: 'at'; day: SnoozeDay; time: string };
export type SnoozeDay = 'today' | 'tomorrow' | 'monday' | 'tuesday' | 'wednesday' | 'thursday' | 'friday' | 'saturday' | 'sunday';
export type TimeFormat = 'locale' | '12-hour' | '24-hour';
export type SnoozePrefs = { presets: SnoozePreset[]; timeFormat: TimeFormat };

export const SNOOZE = 'sk.karchi.snooze';
/** A chat stashed „Natrvalo“: its reminder is the last moment a Date holds, so it never comes due, and an older Weft
 *  window that knows only reminders keeps it away too. */
export const FOREVER = 8.64e15;
export const MAX_PRESETS = 8;
export const MAX_MINUTES = 43200; // 30 days, as T3
export const SNOOZE_DAYS: SnoozeDay[] = ['today', 'tomorrow', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'];
export const DEFAULT_SNOOZE: SnoozePrefs = {
  presets: [
    { kind: 'after', minutes: 60 },
    { kind: 'at', day: 'tomorrow', time: '05:15' },
    { kind: 'at', day: 'tomorrow', time: '18:00' },
    { kind: 'at', day: 'tuesday', time: '05:00' },
    { kind: 'after', minutes: 4320 },
    { kind: 'after', minutes: 10080 },
    { kind: 'at', day: 'today', time: '18:00' },
    { kind: 'at', day: 'monday', time: '15:00' },
  ],
  timeFormat: '24-hour',
};

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
/** A stored preset that still makes sense; anything else is left out. */
export function validPreset(p: unknown): p is SnoozePreset {
  const x = p as Partial<Record<string, unknown>> | null;
  if (!x || typeof x !== 'object') return false;
  if (x.kind === 'after') return Number.isInteger(x.minutes) && (x.minutes as number) >= 1 && (x.minutes as number) <= MAX_MINUTES;
  return x.kind === 'at' && SNOOZE_DAYS.includes(x.day as SnoozeDay) && typeof x.time === 'string' && TIME.test(x.time);
}
/** The stored settings with the defaults filled in. An empty list stays empty: only „Vlastný čas“ and „Natrvalo“. */
export function snoozePrefs(src: unknown): SnoozePrefs {
  const s = (src || {}) as { presets?: unknown; timeFormat?: unknown };
  const presets = Array.isArray(s.presets) ? s.presets.filter(validPreset).slice(0, MAX_PRESETS) : DEFAULT_SNOOZE.presets;
  const timeFormat = (['locale', '12-hour', '24-hour'] as const).find((f) => f === s.timeFormat) || DEFAULT_SNOOZE.timeFormat;
  return { presets, timeFormat };
}

const WEEKDAY: Record<string, number> = { sunday: 0, monday: 1, tuesday: 2, wednesday: 3, thursday: 4, friday: 5, saturday: 6 };
/** When a preset brings the chat back, counted from `now`. A day's time already past (today 18:00 at 19:00, Tuesday
 *  05:00 on Tuesday at 09:00) gives null for today and next week's day for a weekday, as T3 does. */
export function presetTime(p: SnoozePreset, now: number): number | null {
  if (p.kind === 'after') return now + p.minutes * 60e3;
  const [hh, mm] = p.time.split(':').map(Number) as [number, number];
  const d = new Date(now);
  d.setHours(hh, mm, 0, 0);
  if (p.day === 'today') return d.getTime() > now ? d.getTime() : null;
  if (p.day === 'tomorrow') { d.setDate(d.getDate() + 1); return d.getTime(); }
  let add = (WEEKDAY[p.day]! - d.getDay() + 7) % 7;
  if (add === 0 && d.getTime() <= now) add = 7;
  d.setDate(d.getDate() + add);
  return d.getTime();
}

/** „14:05“, „2:05 PM“ or the system's own way, for the chosen format. */
export function formatTime(ts: number, format: TimeFormat, locale: string) {
  const d = new Date(ts);
  if (format === 'locale') return d.toLocaleTimeString(locale, { hour: 'numeric', minute: '2-digit' });
  if (format === '12-hour') return `${d.getHours() % 12 || 12}:${String(d.getMinutes()).padStart(2, '0')} ${d.getHours() < 12 ? 'AM' : 'PM'}`;
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

/** A length in minutes said shortly: „60 min“ is „1 h“, 4320 is „3 dni“; `words` gives the units in the page's language. */
export function minutesLabel(min: number, words: { min: string; h: string; day: (n: number) => string; week: (n: number) => string }) {
  if (min % 10080 === 0) return words.week(min / 10080);
  if (min % 1440 === 0) return words.day(min / 1440);
  if (min % 60 === 0) return `${min / 60} ${words.h}`;
  return `${min} ${words.min}`;
}
