// Python's answers for these were taken from CPython 3.13 in Europe/Bratislava, asus's zone (bun test runs in UTC
// unless told otherwise); overenie/ compares many more.
process.env.TZ = 'Europe/Bratislava';
import { expect, test } from 'bun:test';
import { fromisoformat, parsedateToDatetime, pyAdd, pyDumps, PyFloat, pyFloatRepr, pyFloorDiv, PyInt, pyInt, pyJsonText, pyLess, pyLoads, pyLoadsFloats, pyDiv, pyNum, pyNumKey, PyOverflow, pyRound, pySqlite, pySub, pySum, pyTimestamp, pyUtc, urljoin, urlsplit } from './py.ts';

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

test('pyJsonText reads bytes as json.loads does: UTF-8 with or without a BOM, UTF-16 and UTF-32 by BOM or zero bytes', () => {
  const doc = '{"upload": "č"}';
  const le16 = Buffer.from(doc, 'utf16le');
  const be16 = Buffer.from(le16).swap16();
  const le32 = Buffer.alloc(doc.length * 4);
  [...doc].forEach((ch, i) => le32.writeUInt32LE(ch.codePointAt(0)!, i * 4));
  const be32 = Buffer.from(le32).swap32();
  for (const b of [Buffer.from(doc), Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(doc)]), le16, be16, le32, be32,
    Buffer.concat([Buffer.from([0xff, 0xfe]), le16]), Buffer.concat([Buffer.from([0xfe, 0xff]), be16]),
    Buffer.concat([Buffer.from([0xff, 0xfe, 0, 0]), le32]), Buffer.concat([Buffer.from([0, 0, 0xfe, 0xff]), be32])]) {
    expect(pyJsonText(b)).toBe(doc);
  }
  expect(pyJsonText(Buffer.from([0x31, 0]))).toBe('1');
  expect(pyJsonText(new Uint8Array())).toBe('');
  expect(() => pyJsonText(Buffer.from([0xc3, 0x28]))).toThrow();
});

test("pyJsonText passes lone surrogates as decode(..., 'surrogatepass') does", () => {
  const units = (b: number[]) => [...pyJsonText(new Uint8Array(b))].map((c) => c.charCodeAt(0));
  expect(units([0x22, 0xed, 0xa0, 0x80, 0x22])).toEqual([0x22, 0xd800, 0x22]);
  expect(units([0xff, 0xfe, 0x22, 0, 0x00, 0xd8, 0x22, 0])).toEqual([0x22, 0xd800, 0x22]);
  expect(units([0x22, 0, 0x00, 0xd8, 0x22, 0])).toEqual([0x22, 0xd800, 0x22]);
  expect(() => pyJsonText(new Uint8Array([0x22, 0xe2, 0xed, 0xa0, 0x80, 0x22]))).toThrow();
});

test('pyLoadsFloats keeps a float a float, so pyDumps writes it back as Python', () => {
  const back = (t: string) => pyDumps(pyLoadsFloats(t), null, { compact: true, sortKeys: true });
  expect(back('{"a":1.0,"b":2,"c":[1e3,1.5]}')).toBe('{"a":1.0,"b":2,"c":[1000.0,1.5]}');
  expect(back('{"a":1.0,"n":NaN,"i":-Infinity,"b":2}')).toBe('{"a":1.0,"b":2,"i":-Infinity,"n":NaN}');
});

test('two passed surrogates never join into one character (Python keeps them two)', () => {
  const units = (b: number[]) => [...pyJsonText(new Uint8Array(b))].map((c) => c.charCodeAt(0));
  expect(units([0x22, 0xed, 0xa0, 0xbd, 0xed, 0xb8, 0x80, 0x22])).toEqual([0x22, 0xd83d, 0xfffd, 0x22]);
  expect(units([0x22, 0, 0, 0, 0x3d, 0xd8, 0, 0, 0x00, 0xde, 0, 0, 0x22, 0, 0, 0])).toEqual([0x22, 0xd83d, 0xfffd, 0x22]);
  expect(pyJsonText(new TextEncoder().encode('"😀"'))).toBe('"😀"');
});

test('a passed surrogate beside a \\u escape of the other half stays apart too (json.loads joins only two escapes)', () => {
  const enc = new TextEncoder();
  const read = (...parts: (string | number[])[]) =>
    pyLoads(pyJsonText(new Uint8Array(parts.flatMap((p) => (typeof p === 'string' ? [...enc.encode(p)] : p)))));
  expect(read('"', [0xed, 0xa0, 0xbd], '\\ude00"')).not.toBe('😀');
  expect(read('"\\ud83d', [0xed, 0xb8, 0x80], '"')).not.toBe('😀');
  expect(read('"\\\\ud83d', [0xed, 0xb8, 0x80], '"')).toBe('\\ud83d\ude00'); // an escaped backslash: no escape
  expect(read('"\\ud83d\\ude00"')).toBe('😀');
});

test('however many backslashes stand before it, only an odd run makes \\u an escape', () => {
  const enc = new TextEncoder();
  const read = (n: number) => pyLoads(pyJsonText(new Uint8Array([...enc.encode(`"${'\\'.repeat(n)}ud83d`), 0xed, 0xb8, 0x80, ...enc.encode('"')])));
  expect(read(60)).toBe(`${'\\'.repeat(30)}ud83d\ude00`); // literal "ud83d", the raw half stays itself
  expect(read(61)).toBe(`${'\\'.repeat(30)}\ud83d\ufffd`); // an escape: never one character with the raw half
});

test('pyLoadsFloats keeps -0.0, 1e16 and ints past 2^53 as Python writes them', () => {
  const back = (t: string) => pyDumps(pyLoadsFloats(t), null, { compact: true });
  expect(back('[-0.0,1e16,1E-7,12345678901234567890,-0,3.0e0]')).toBe('[-0.0,1e+16,1e-07,12345678901234567890,0,3.0]');
  expect(back('[NaN,-0.0,12345678901234567890]')).toBe('[NaN,-0.0,12345678901234567890]');
});

test('a number of any length is read whole; an int of more than 4300 digits is refused as int() refuses it', () => {
  const back = (t: string) => pyDumps(pyLoadsFloats(t), null, { compact: true });
  const long = '1'.repeat(4300);
  expect(back(`[NaN,${long}]`)).toBe(`[NaN,${long}]`);
  expect(back(`[NaN,-${'9'.repeat(1000)}]`)).toBe(`[NaN,-${'9'.repeat(1000)}]`);
  expect(back(`[NaN,${'1'.repeat(500)}.5]`)).toBe('[NaN,Infinity]');
  expect(() => pyLoadsFloats(`[${long}1]`)).toThrow('Exceeds the limit (4300 digits)');
  expect(() => pyLoads(`[NaN,${long}1]`)).toThrow('Exceeds the limit (4300 digits)');
  expect(pyLoads(`["${long}1"]`)).toEqual([`${long}1`]);
});

test("Python's arithmetic on the numbers an export or a database gives: ints exact, floats as floats", () => {
  // Expected values from python3: -1.5//1000, 1700000000000.0//1000, -0.0//1000, 0.5//1000, -1//1000, …
  const f = (v: number | bigint) => (typeof v === 'bigint' ? String(v) : pyFloatRepr(v));
  expect([new PyFloat(-1.5), new PyFloat(1700000000000), new PyFloat(-0), new PyFloat(0.5), -1, new PyInt('9007199254740993'), 2n ** 63n + 5n, new PyFloat(1e300), Infinity, NaN, -Infinity]
    .map((v) => f(pyFloorDiv(pyNum(v), 1000)))).toEqual(['-1.0', '1700000000.0', '-0.0', '0.0', '-1', '9007199254740', '9223372036854775', '1e+297', 'NaN', 'NaN', 'NaN']);
  expect(pyFloorDiv(pyNum(true), 1000)).toBe(0n);
  // 1700000000.0 in {1700000000}: one key; 1.5 another; every NaN its own
  expect(pyNumKey(pyFloorDiv(pyNum(new PyFloat(1700000000000)), 1000))).toBe(pyNumKey(1700000000n));
  expect(pyNumKey(1.5)).not.toBe(pyNumKey(1n));
  expect(pyNumKey(NaN)).not.toBe(pyNumKey(NaN));
  // A float stays one through arithmetic even when it looks whole: 1.0 + 9007199254740993 is 9007199254740992.0
  expect([f(pySub(pyNum(new PyFloat(7)), 2n)), f(pySub(10n, 2.5)), f(pySub(9007199254740993n, 0n)), f(pyAdd(pyAdd(0n, pyNum(new PyFloat(1))), 9007199254740993n))])
    .toEqual(['5.0', '7.5', '9007199254740993', '9007199254740992.0']);
  expect(f(pyAdd(0n, pyNum(new PyFloat(2))))).toBe('2.0');
  expect([pyLess(9007199254740992, pyNum(new PyInt('9007199254740993'))), pyLess(pyNum(new PyInt('9007199254740993')), 9007199254740992)]).toEqual([true, false]);
  expect(pySqlite(pyNum(new PyInt('9223372036854775807')))).toBe(2n ** 63n - 1n);
  expect(() => pySqlite(pyNum(new PyInt('9223372036854775808')))).toThrow('Python int too large to convert to SQLite INTEGER');
  // TypeError's operands in Python's order: `ts // 1000` and `now - ts`
  expect(() => pyNum('soon', '//', true)).toThrow("unsupported operand type(s) for //: 'str' and 'int'");
  expect(() => pyNum(null)).toThrow("unsupported operand type(s) for -: 'int' and 'NoneType'");
  expect(pyDumps({ a: 2n ** 64n }, null)).toBe('{"a": 18446744073709551616}');
  // sum() as CPython 3.13: Neumaier over floats, small ints added plainly, the TypeError naming the sum's type
  expect(pyFloatRepr(pySum([new PyFloat(9007199254740992), new PyFloat(1), new PyFloat(1)]) as number)).toBe('9007199254740994.0');
  expect(pySum([1e16, 1n, 1n], true)).toBe(1e16);
  expect(pySum([2n ** 63n - 1n], true)).toBe(2n ** 63n - 1n);
  expect(pySum([1, new PyInt('9223372036854775808'), 1])).toBe(2n ** 63n + 2n);
  expect(() => pySum([new PyFloat(1), null])).toThrow("unsupported operand type(s) for +: 'float' and 'NoneType'");
  expect(() => pySum(['12'], true)).toThrow("unsupported operand type(s) for +: 'int' and 'str'");
  // round() of the float's exact value, halves to even: 0.975 and 2.675 are a little below, 0.125 and 0.375 exact
  expect([pyRound(0.975, 2), pyRound(2.675, 2), pyRound(0.125, 2), pyRound(0.375, 2), pyRound(1.5), pyRound(2.5), pyRound(1 - 1825000 / 73000000, 2)])
    .toEqual([0.97, 2.67, 0.12, 0.38, 2, 2, 0.97]);
  // int / int as Python's true division: the exact quotient rounded once, OverflowError only for the quotient
  expect([pyDiv(0n, 10n ** 400n), pyDiv(10n ** 400n, 10n ** 399n), pyDiv(1n, 3n), pyDiv(-(2n ** 60n + 1n), 3n), pyDiv(3n * 2n ** 1000n + 1n, 2n ** 2000n),
    pyDiv(2n ** 143n * 3n + 1n, 2n ** 1168n), pyDiv(2n ** 200n * 7n + 5n, 3n ** 700n)].map(pyFloatRepr))
    .toEqual(['0.0', '10.0', '0.3333333333333333', '-3.843071682022823e+17', '2.7997908555096566e-301', '8.344026969402005e-309', '1.1647128555818294e-273']);
  expect(() => pyDiv(2n ** 1024n, 1n)).toThrow(new PyOverflow('integer division result too large for a float'));
});
