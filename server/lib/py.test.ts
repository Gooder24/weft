process.env.TZ = 'Europe/Bratislava';
import { expect, test } from 'bun:test';
import { isoMs, pyDumps, pyInt, urljoin, urlsplit } from './py.ts';

test('an ISO time: with an offset, or local without one; what is not one or does not exist is refused', () => {
  const utc = (s: string) => new Date(isoMs(s)).toISOString();
  expect(utc('2026-11-30T08:00:00.1234567Z')).toBe('2026-11-30T08:00:00.123Z');
  expect(utc('2026-11-30T08:00:00+01:30')).toBe('2026-11-30T06:30:00.000Z');
  expect(utc('2026-11-30 08:00')).toBe('2026-11-30T07:00:00.000Z');
  expect(utc('2026-07-01')).toBe('2026-06-30T22:00:00.000Z');
  for (const s of ['2026-02-30', '2026-13-01', '2026-11-30T25:00', '30 Nov 2026', '2026', '']) expect(() => isoMs(s)).toThrow('Invalid isoformat string');
});

test('JSON as calendars.json has it: two spaces, empty lists and objects closed on the line', () => {
  expect(pyDumps({ a: [1, { b: null }], c: {}, d: [], e: 1.5 })).toBe('{\n  "a": [\n    1,\n    {\n      "b": null\n    }\n  ],\n  "c": {},\n  "d": [],\n  "e": 1.5\n}');
  expect(pyDumps({ b: 1, a: 'č' }, null, { compact: true, sortKeys: true })).toBe('{"a":"č","b":1}');
});

test('urljoin, urlsplit and int', () => {
  expect(urljoin('https://e.com/a/b/c?x#f', '../d')).toBe('https://e.com/a/d');
  expect(urljoin('https://e.com/a/', '//x.org/y')).toBe('https://x.org/y');
  expect(urljoin('https://e.com/a/b', '?q')).toBe('https://e.com/a/b?q');
  expect(() => urlsplit('http://[::1')).toThrow();
  expect(urlsplit('HTTP://U:P@Example.com:8080/p?q#f')).toMatchObject({ scheme: 'http', hostname: 'example.com', username: 'U', password: 'P', path: '/p' });
  expect(pyInt(' +10 ')).toBe(10);
  expect(() => pyInt('1x')).toThrow();
});
