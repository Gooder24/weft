// app/src/ms-calendar.ts: a repetition of Weft's event editor as Microsoft Graph takes it. Run: bun test tests/ms-calendar
import { expect, test } from 'bun:test';
import type { Rule } from '../../app/src/calendar.ts';
import { untilOf } from '../../app/src/calendar.ts';
import { msRecurrence, msTime } from '../../app/src/ms-calendar.ts';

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
