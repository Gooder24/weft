// Python's answers for these were taken from CPython 3.13 in Europe/Bratislava, asus's zone (bun test runs in UTC
// unless told otherwise); overenie/ compares many more.
process.env.TZ = 'Europe/Bratislava';
import { expect, test } from 'bun:test';
import { fromisoformat, parsedateToDatetime, pyDumps, pyInt, pyTimestamp, pyUtc, urljoin, urlsplit } from './py.ts';

const utc = (s: string) => {
  try {
    const u = pyUtc(fromisoformat(s));
    const p = (n: number) => String(n).padStart(2, '0');
    return `${u.year}-${p(u.month)}-${p(u.day)}T${p(u.hour)}:${p(u.minute)}:${p(u.second)}.000Z`;
  } catch (e) {
    return (e as Error).name;
  }
};

test('fromisoformat and astimezone(utc) read what Python reads', () => {
  const want: Record<string, string> = {
    '2026-11-30T08': '2026-11-30T07:00:00.000Z', '20261130T080000': '2026-11-30T07:00:00.000Z',
    '2026-11-30X08:00:00': '2026-11-30T07:00:00.000Z', '2026-W48-1': '2026-11-22T23:00:00.000Z',
    '2026-11-30T08:00:00.1234567Z': '2026-11-30T08:00:00.000Z', '2026-11-30T08:00+01:00:30.5': '2026-11-30T06:59:29.000Z',
    '2026-11-30T08:00:00.Z': '2026-11-30T08:00:00.000Z', '0050-01-01T00:00:00Z': '50-01-01T00:00:00.000Z',
    '2024-05-06é00+01:30': '2024-05-05T22:30:00.000Z', '2026-03-29T02:30:00': '2026-03-29T01:30:00.000Z',
    '0000-01-01T00:00:00Z': 'ValueError', '0001-01-01T00:00:00+01:00': 'OverflowError',
    '9999-12-31T23:59:59-01:00': 'OverflowError', '2024-01-01T24:00': 'ValueError', '2024-01-01T12é+01:00': 'ValueError',
  };
  for (const [s, out] of Object.entries(want)) expect([s, utc(s)]).toEqual([s, out]);
});

test('parsedate_to_datetime(...).timestamp()', () => {
  const ms = (s: string) => {
    try {
      return Math.trunc(pyTimestamp(parsedateToDatetime(s)) * 1000);
    } catch (e) {
      return (e as Error).name;
    }
  };
  expect(ms('Mon, 30 Nov 2026 08:00:00 +0100')).toBe(1796022000000);
  expect(ms('30 Nov 26 08:00 GMT')).toBe(1796025600000);
  expect(ms('Mon,30 nov 2026 08.00 -0000')).toBe(1796022000000); // -0000: local time
  expect(ms('30 November 2026 08:00:00 EST')).toBe(1796043600000);
  expect(ms('30 Nov 2026 08:00:00 +9999')).toBe('ValueError');
  expect(ms('x')).toBe('ValueError');
});

test('json.dumps spells numbers as Python does', () => {
  const want: Record<string, string> = { '1e-7': '1e-07', '0.0001': '0.0001', '0.00001': '1e-05', '1e21': '1e+21', '1.5e+300': '1.5e+300', '123.456': '123.456', '-0.5': '-0.5', '12': '12' };
  for (const [js, py] of Object.entries(want)) expect(pyDumps(JSON.parse(js))).toBe(py);
  expect(pyDumps({ a: [1, { b: null }], c: {} })).toBe('{\n  "a": [\n    1,\n    {\n      "b": null\n    }\n  ],\n  "c": {}\n}');
});

test('urljoin, urlsplit and int', () => {
  expect(urljoin('https://e.com/a/b/c?x#f', '../d')).toBe('https://e.com/a/d');
  expect(urljoin('https://e.com/a/', '//x.org/y')).toBe('https://x.org/y');
  expect(urljoin('https://e.com/a/b', '?q')).toBe('https://e.com/a/b?q');
  expect(() => urlsplit('http://[::1')).toThrow();
  expect(urlsplit('http://[::1%é]/').hostname).toBe('::1%é');
  expect(urlsplit('HTTP://U:P@Example.com:8080/p?q#f')).toMatchObject({ scheme: 'http', hostname: 'example.com', username: 'U', password: 'P', path: '/p' });
  expect(pyInt(' +1_0 ')).toBe(10);
  expect(pyInt('٣')).toBe(3);
  expect(() => pyInt('1__0')).toThrow();
});
