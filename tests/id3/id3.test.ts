// The board's MP3 covers (app/src/id3-cover.ts): tags written by hand for each version and quirk, and real files
// ffmpeg tags (when it is installed). Run: bun test tests/id3
import { expect, test } from 'bun:test';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { id3Cover, id3Size } from '../../app/src/id3-cover.ts';

const JPEG = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 0xff, 0xd9]);
const PNG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 9, 9]);
const ss = (n: number) => [(n >> 21) & 0x7f, (n >> 14) & 0x7f, (n >> 7) & 0x7f, n & 0x7f];
const be = (n: number, k: number) => Array.from({ length: k }, (_, i) => (n >> (8 * (k - 1 - i))) & 0xff);
const ascii = (s: string) => [...s].map((c) => c.charCodeAt(0));

function apic(type: number, img: Uint8Array, { mime = 'image/jpeg', enc = 0, desc = 'x' } = {}) {
  const d = enc === 1 ? [0xff, 0xfe, ...[...desc].flatMap((c) => [c.charCodeAt(0), 0]), 0, 0] : [...ascii(desc), 0];
  return [enc, ...ascii(mime), 0, type, ...d, ...img];
}
function tag(v: number, frames: number[][], { flags = 0, pre = [] as number[] } = {}) {
  const body = [...pre, ...frames.flat()];
  return Uint8Array.from([...ascii('ID3'), v, 0, flags, ...ss(body.length), ...body]);
}
const frame3 = (id: string, data: number[], fmt = 0) => [...ascii(id), ...be(data.length, 4), 0, fmt, ...data];
const frame4 = (id: string, data: number[], fmt = 0) => [...ascii(id), ...ss(data.length), 0, fmt, ...data];

test('no tag, no size', () => {
  expect(id3Size(Uint8Array.from([0xff, 0xfb, 0x90, 0, 0, 0, 0, 0, 0, 0]))).toBe(0);
  expect(id3Cover(new Uint8Array(20))).toBeNull();
});

test('2.3: the front cover wins over the first picture; the size counts the header', () => {
  const t = tag(3, [frame3('TIT2', [0, ...ascii('Song')]), frame3('APIC', apic(0, PNG, { mime: 'image/png' })), frame3('APIC', apic(3, JPEG))]);
  expect(id3Size(t.subarray(0, 10))).toBe(t.length);
  const c = id3Cover(t)!;
  expect(c.mime).toBe('image/jpeg');
  expect([...c.data]).toEqual([...JPEG]);
});

test('2.3: without a front cover the first picture, mime from its bytes and UTF-16 description', () => {
  const c = id3Cover(tag(3, [frame3('APIC', apic(0, PNG, { mime: 'image/jpg', enc: 1, desc: 'ab' }))]))!;
  expect(c.mime).toBe('image/png');
  expect([...c.data]).toEqual([...PNG]);
});

test('2.4: synchsafe frame sizes, an extended header, a data length indicator and an unsynchronised frame', () => {
  const pic = apic(3, Uint8Array.from([0xff, 0xd8, 0xff, 0x00, 0xe0, 7]));
  const data = [...ss(pic.length), ...pic.flatMap((b, i) => (b === 0xff && i < pic.length - 1 ? [0xff, 0] : [b]))];
  const t = tag(4, [frame4('APIC', data, 0x03)], { flags: 0x40, pre: [...ss(6), 1, 0] });
  const c = id3Cover(t)!;
  expect([...c.data]).toEqual([0xff, 0xd8, 0xff, 0x00, 0xe0, 7]);
});

test('2.2: PIC with its three-letter format', () => {
  const pic = [0, ...ascii('PNG'), 3, 0, ...PNG];
  const t = tag(2, [[...ascii('PIC'), ...be(pic.length, 3), ...pic]]);
  expect(id3Cover(t)).toEqual({ mime: 'image/png', data: PNG });
});

test('a frame past the tag ends the reading without a picture', () => {
  const t = tag(3, [[...ascii('APIC'), ...be(9999, 4), 0, 0, 1, 2]]);
  expect(id3Cover(t)).toBeNull();
});

test.skipIf(!Bun.which('ffmpeg'))('the cover of a real MP3 ffmpeg tagged (2.3 and 2.4)', () => {
  const dir = mkdtempSync(join(tmpdir(), 'id3-'));
  try {
    const png = join(dir, 'c.png');
    Bun.spawnSync(['ffmpeg', '-v', 'error', '-f', 'lavfi', '-i', 'color=c=red:s=32x32', '-frames:v', '1', png]);
    for (const v of ['3', '4']) {
      const mp3 = join(dir, `s${v}.mp3`);
      const r = Bun.spawnSync(['ffmpeg', '-v', 'error', '-f', 'lavfi', '-i', 'sine=d=1', '-i', png, '-map', '0', '-map', '1',
        '-c:a', 'libmp3lame', '-c:v', 'copy', '-id3v2_version', v, '-metadata:s:v', 'comment=Cover (front)', mp3]);
      expect(r.exitCode).toBe(0);
      const file = new Uint8Array(readFileSync(mp3));
      const n = id3Size(file.subarray(0, 10));
      expect(n).toBeGreaterThan(10);
      const c = id3Cover(file.subarray(0, n))!;
      expect(c.mime).toBe('image/png');
      expect(Buffer.from(c.data).equals(readFileSync(png))).toBe(true);
    }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('a mime type of megabytes (a broken tag) neither throws nor wins', () => {
  const huge = [0, ...new Array(2_000_000).fill(0x61), 0, 3, 0, ...JPEG];
  expect(id3Cover(tag(3, [frame3('APIC', huge)]))?.mime).toBe('image/jpeg');
});
