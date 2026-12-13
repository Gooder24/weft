import { expect, test } from 'bun:test';
import { DEFAULT_SNOOZE, FOREVER, formatTime, minutesLabel, presetTime, snoozePrefs } from '../../app/src/snooze.ts';

// Wednesday 2026-12-16 19:30, local time.
const now = new Date(2026, 11, 16, 19, 30).getTime();
const at = (y: number, mo: number, d: number, h: number, mi: number) => new Date(y, mo, d, h, mi).getTime();

test('presets come back when T3 would bring a thread back', () => {
  expect(presetTime({ kind: 'after', minutes: 60 }, now)).toBe(now + 3600e3);
  expect(presetTime({ kind: 'at', day: 'tomorrow', time: '05:15' }, now)).toBe(at(2026, 11, 17, 5, 15));
  expect(presetTime({ kind: 'at', day: 'today', time: '18:00' }, now)).toBeNull(); // already past today
  expect(presetTime({ kind: 'at', day: 'today', time: '21:00' }, now)).toBe(at(2026, 11, 16, 21, 0));
  expect(presetTime({ kind: 'at', day: 'tuesday', time: '05:00' }, now)).toBe(at(2026, 11, 22, 5, 0));
  expect(presetTime({ kind: 'at', day: 'wednesday', time: '19:00' }, now)).toBe(at(2026, 11, 23, 19, 0)); // today's is past: next week
  expect(presetTime({ kind: 'at', day: 'wednesday', time: '20:00' }, now)).toBe(at(2026, 11, 16, 20, 0));
});

test('stored settings: defaults are the x270 ones, broken presets are left out, an empty list stays empty', () => {
  expect(snoozePrefs(undefined)).toEqual(DEFAULT_SNOOZE);
  expect(DEFAULT_SNOOZE.presets).toHaveLength(8);
  expect(snoozePrefs({ presets: [{ kind: 'after', minutes: 0 }, { kind: 'at', day: 'someday', time: '05:00' }, { kind: 'at', day: 'monday', time: '25:00' }, { kind: 'after', minutes: 30 }], timeFormat: '12-hour' }))
    .toEqual({ presets: [{ kind: 'after', minutes: 30 }], timeFormat: '12-hour' });
  expect(snoozePrefs({ presets: [] }).presets).toEqual([]);
  expect(snoozePrefs({ timeFormat: 'nonsense' }).timeFormat).toBe('24-hour');
});

test('clock formats', () => {
  const t = at(2026, 11, 16, 14, 5);
  expect(formatTime(t, '24-hour', 'sk-SK')).toBe('14:05');
  expect(formatTime(t, '12-hour', 'sk-SK')).toBe('2:05 PM');
  expect(formatTime(at(2026, 11, 16, 0, 7), '12-hour', 'sk-SK')).toBe('12:07 AM');
  expect(formatTime(at(2026, 11, 16, 5, 15), '24-hour', 'sk-SK')).toBe('05:15');
  expect(new Date(FOREVER).getTime()).toBe(FOREVER); // still a date: old windows keep the chat away
});

test('lengths', () => {
  const words = { min: 'min', h: 'h', day: (n: number) => `${n} d`, week: (n: number) => `${n} t` };
  expect(minutesLabel(60, words)).toBe('1 h');
  expect(minutesLabel(4320, words)).toBe('3 d');
  expect(minutesLabel(10080, words)).toBe('1 t');
  expect(minutesLabel(45, words)).toBe('45 min');
});
