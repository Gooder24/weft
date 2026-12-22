// app/src/ms-calendar.ts: a repetition of Weft's event editor as Microsoft Graph takes it. Run: bun test tests/ms-calendar
import { expect, test } from 'bun:test';
import type { Rule } from '../../app/src/calendar.ts';
import { untilOf } from '../../app/src/calendar.ts';
import { addressesIn, commonTimes, dueDay, msRecurrence, msTime, touches, typedPerson, withPerson } from '../../app/src/ms-calendar.ts';

const start = new Date(2026, 11, 22, 10, 0); // a Tuesday, the fourth of its month
const pattern = (rule: Rule) => msRecurrence(rule, start)!.pattern;
const range = (rule: Rule) => msRecurrence(rule, start)!.range as Record<string, unknown>;

test('patterns', () => {
  expect(msRecurrence(null, start)).toBeUndefined();
  expect(pattern({ FREQ: 'DAILY', INTERVAL: 2 })).toEqual({ type: 'daily', interval: 2 });
  expect(pattern({ FREQ: 'DAILY', INTERVAL: 1, BYDAY: ['MO', 'TU', 'WE', 'TH', 'FR'] })).toMatchObject({ type: 'weekly', daysOfWeek: ['monday', 'tuesday', 'wednesday', 'thursday', 'friday'] });
  expect(pattern({ FREQ: 'WEEKLY' })).toMatchObject({ type: 'weekly', interval: 1, daysOfWeek: ['tuesday'] });
  expect(pattern({ FREQ: 'WEEKLY', BYDAY: 'MO,WE' })).toMatchObject({ daysOfWeek: ['monday', 'wednesday'] });
  expect(pattern({ FREQ: 'MONTHLY' })).toEqual({ type: 'absoluteMonthly', interval: 1, dayOfMonth: 22 });
  expect(pattern({ FREQ: 'MONTHLY', BYDAY: ['4TU'] })).toMatchObject({ type: 'relativeMonthly', index: 'fourth', daysOfWeek: ['tuesday'] });
  expect(pattern({ FREQ: 'MONTHLY', BYDAY: ['-1TU'] })).toMatchObject({ index: 'last' });
  expect(pattern({ FREQ: 'MONTHLY', BYDAY: ['5TU'] })).toMatchObject({ index: 'last' });
  expect(pattern({ FREQ: 'YEARLY' })).toEqual({ type: 'absoluteYearly', interval: 1, dayOfMonth: 22, month: 12 });
});

test('how long it repeats', () => {
  expect(range({ FREQ: 'DAILY' })).toMatchObject({ type: 'noEnd', startDate: '2026-12-22' });
  expect(range({ FREQ: 'DAILY', COUNT: 5 })).toMatchObject({ type: 'numbered', numberOfOccurrences: 5 });
  expect(range({ FREQ: 'DAILY', UNTIL: untilOf(new Date(2027, 0, 31)) })).toMatchObject({ type: 'endDate', endDate: '2027-01-31' });
});

test('times are this device\'s', () => expect(msTime(start)).toBe('2026-12-22T10:00:00'));

test('when everybody has time', () => {
  const at = (day: number, h: number, m = 0) => +new Date(2026, 11, day, h, m), H = 3_600_000;
  const now = at(22, 7);
  expect(touches([[at(22, 9), at(22, 10)]], at(22, 10), at(22, 11))).toBe(false);
  expect(touches([[at(22, 9), at(22, 10)]], at(22, 9, 59), at(22, 11))).toBe(true);
  // the nearest free half hours around the wished one
  expect(commonTimes([[at(22, 9), at(22, 12)]], at(22, 10), H, now)).toEqual([at(22, 8), at(22, 12), at(22, 12, 30)]);
  // Friday taken whole: Monday comes next, never the weekend; the past is never offered
  expect(commonTimes([[at(25, 0), at(26, 0)]], at(25, 10), H, at(25, 9))).toEqual([at(28, 8), at(28, 8, 30), at(28, 9)]);
  expect(commonTimes([], at(22, 10), H, at(22, 13))).toEqual([at(22, 13, 30), at(22, 14), at(22, 14, 30)]);
  expect(commonTimes([[at(1, 0), at(31, 0)]], at(22, 10), H, now)).toEqual([]);
});

test('people in a field of addresses', () => {
  expect(addressesIn('Jana <Jana@x.sk>, peter@x.sk; jana@x.sk ne@x')).toEqual(['jana@x.sk', 'peter@x.sk']);
  expect(typedPerson('jana@x.sk, pet')).toBe('pet');
  expect(typedPerson('jana@x.sk, p')).toBe('');
  expect(typedPerson('jana@x.sk')).toBe('');
  expect(withPerson('pet', 'peter@x.sk')).toBe('peter@x.sk, ');
  expect(withPerson('jana@x.sk, pet', 'peter@x.sk')).toBe('jana@x.sk, peter@x.sk, ');
});

test('the day a task is due', () => {
  expect(dueDay('')).toBe('');
  expect(dueDay('2026-12-24')).toBe('2026-12-24');
  expect(dueDay(new Date(2026, 11, 24).toISOString())).toBe('2026-12-24');
});
