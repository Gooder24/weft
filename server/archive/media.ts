// The archive's files: what a stored photo or video is (probe), its thumbnails (ffmpeg instead of Pillow: the same
// crop, size limits and EXIF turn), the homeserver's photos copied to ./media/matrix, and a collected Discord file
// fetched once when Weft asks for it.
import type { Database } from 'bun:sqlite';
import { createHash } from 'node:crypto';
import { Database as Sqlite } from 'bun:sqlite';
import { closeSync, existsSync, linkSync, mkdirSync, openSync, readFileSync, readSync, renameSync, unlinkSync, writeFileSync, writeSync } from 'node:fs';
import { join, relative } from 'node:path';
import { guessExtension, guessType, splitext } from '../lib/mimetypes.ts';
import { q } from '../lib/hs.ts';
import { isRecord } from '../lib/py.ts';
import { MAX_MEDIA } from './core.ts';

export type Paths = { media: string; thumbs: string; hs: string; discordDb: string };
type Json = Record<string, unknown>;

export const THUMB = 320;

/** One holder at a time per key (Python's per-key threading.Lock). */
export class Locks {
  private tails = new Map<string, Promise<void>>();
  async with<T>(key: string, work: () => Promise<T>): Promise<T> {
    const before = this.tails.get(key) ?? Promise.resolve();
    let release!: () => void;
    const mine = new Promise<void>((r) => (release = r));
    const tail = before.then(() => mine);
    this.tails.set(key, tail);
    await before;
    try {
      return await work();
    } finally {
      release();
      if (this.tails.get(key) === tail) this.tails.delete(key);
    }
  }
}

const run = async (cmd: string[], input?: Uint8Array, timeoutMs = 60_000) => {
  const p = Bun.spawn(cmd, { stdin: input ? 'pipe' : 'ignore', stdout: 'pipe', stderr: 'pipe', timeout: timeoutMs });
  if (input && p.stdin) {
    p.stdin.write(input);
    await p.stdin.end();
  }
  const [out, err, code] = await Promise.all([new Response(p.stdout).arrayBuffer(), new Response(p.stderr).text(), p.exited]);
  // `signal`: stopped from outside (the timeout above, the unit's memory limit), so its answer says nothing of the file
  return { out: new Uint8Array(out), err, code, signal: p.signalCode };
};

// ---------------------------------------------------------------- what a file is

/** The format Pillow would open a file as, from its first bytes; null when Pillow would not (HEIC, video). */
export function pillowFormat(head: Uint8Array): { format: string; mime: string } | null {
  const at = (i: number, s: string) => [...s].every((ch, k) => head[i + k] === ch.charCodeAt(0));
  if (head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff) return { format: 'JPEG', mime: 'image/jpeg' };
  if (at(0, '\x89PNG\r\n\x1a\n')) return { format: 'PNG', mime: 'image/png' };
  if (at(0, 'GIF87a') || at(0, 'GIF89a')) return { format: 'GIF', mime: 'image/gif' };
  if (at(0, 'RIFF') && at(8, 'WEBP')) return { format: 'WEBP', mime: 'image/webp' };
  if (at(0, 'BM')) return { format: 'BMP', mime: 'image/bmp' };
  if (at(0, 'II*\0') || at(0, 'MM\0*')) return { format: 'TIFF', mime: 'image/tiff' };
  if (at(0, '\0\0\x01\0')) return { format: 'ICO', mime: 'image/x-icon' };
  return null;
}

/** A JPEG's EXIF Orientation (1–8), or null. */
export function jpegOrientation(data: Uint8Array): number | null {
  let i = 2;
  while (i + 4 <= data.length && data[i] === 0xff) {
    const marker = data[i + 1]!;
    const len = (data[i + 2]! << 8) | data[i + 3]!;
    if (marker === 0xda || len < 2) break;
    if (marker === 0xe1 && String.fromCharCode(...data.subarray(i + 4, i + 10)) === 'Exif\0\0') {
      const t = i + 10;
      const le = data[t] === 0x49;
      const u16 = (o: number) => (le ? data[t + o]! | (data[t + o + 1]! << 8) : (data[t + o]! << 8) | data[t + o + 1]!);
      const u32 = (o: number) => (le ? (u16(o) | (u16(o + 2) << 16)) >>> 0 : ((u16(o) << 16) | u16(o + 2)) >>> 0);
      const ifd = u32(4);
      const n = u16(ifd);
      for (let k = 0; k < n; k++) {
        const e = ifd + 2 + k * 12;
        if (t + e + 12 > data.length) break;
        if (u16(e) === 0x0112) return u16(e + 8);
      }
      return null;
    }
    i += 2 + len;
  }
  return null;
}

type Probe = { codec: string; w: number | null; h: number | null; duration: number; formatName: string; turned: boolean };

async function ffprobe(input: string | Uint8Array): Promise<Probe | null> {
  const r = await run(['ffprobe', '-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', typeof input === 'string' ? input : 'pipe:0'],
    typeof input === 'string' ? undefined : input);
  let out: Json;
  try {
    const parsed = JSON.parse(new TextDecoder().decode(r.out) || '{}');
    out = isRecord(parsed) ? parsed : {};
  } catch {
    return null;
  }
  const streams = Array.isArray(out.streams) ? out.streams.filter(isRecord) : [];
  const video = streams.find((s) => s.codec_type === 'video') ?? {};
  const sides = Array.isArray(video.side_data_list) ? video.side_data_list.filter(isRecord) : [];
  const turn = sides.filter((d) => 'rotation' in d).map((d) => d.rotation);
  const raw = turn.length ? turn[0] : isRecord(video.tags) ? video.tags.rotate : undefined;
  const deg = Number(raw ?? 0);
  const turned = Number.isFinite(deg) && ((Math.round(deg) % 180) + 180) % 180 === 90;
  const format = isRecord(out.format) ? out.format : {};
  const num = (v: unknown) => (typeof v === 'number' ? v : null);
  return {
    codec: String(video.codec_name ?? ''), w: num(video.width), h: num(video.height), formatName: String(format.format_name ?? ''), turned,
    duration: Number(format.duration ?? 0) || 0,
  };
}

/** (mime, w, h, duration ms) of a stored file, w and h as it is shown (a phone's turned photo or video upright);
 *  nulls where it cannot tell. */
export async function probe(media: string, path: string, kind: string): Promise<[string, number | null, number | null, number | null]> {
  const full = join(media, path);
  if (kind === 'image') {
    try {
      const head = readHead(full, 1 << 16);
      const pil = pillowFormat(head);
      const p = pil && (await ffprobe(full));
      if (pil && p && p.w && p.h) {
        const o = pil.format === 'JPEG' ? jpegOrientation(head) : null;
        return [pil.mime, ...(o !== null && o >= 5 && o <= 8 ? [p.h, p.w] as const : [p.w, p.h] as const), null];
      }
    } catch {
      // as Pillow failing: ffprobe below
    }
  }
  if (['video', 'audio', 'image'].includes(kind)) {
    const p = await ffprobe(full).catch(() => null);
    if (p) {
      const [w, h] = p.turned ? [p.h, p.w] : [p.w, p.h];
      const mime = p.formatName.includes('mp4') ? (({ video: 'video/mp4', audio: 'audio/mp4' } as Json)[kind] as string ?? 'image/jpeg') : guessType(full);
      return [mime ?? 'application/octet-stream', w, h, Math.trunc(p.duration * 1000) || null];
    }
  }
  return [guessType(full) ?? 'application/octet-stream', null, null, null];
}

function readHead(path: string, n: number) {
  const fd = openSync(path, 'r');
  try {
    const buf = new Uint8Array(n);
    const got = readSync(fd, buf, 0, n, 0);
    return buf.subarray(0, got);
  } finally {
    closeSync(fd);
  }
}

// ---------------------------------------------------------------- thumbnails

export class TooLarge extends Error {}
/** The file is there, but no frame of it can be drawn (broken, not a picture after all). */
export class NotPicture extends Error {}

/** Pillow's JPEG draft: the largest of 1/8, 1/4, 1/2 that keeps both sides at least `want`, and the size it decodes to. */
export function draft(w: number, h: number, want: number) {
  const scale = [8, 4, 2, 1].find((s) => Math.min(Math.floor(w / want), Math.floor(h / want)) >= s) ?? 1;
  return { scale, w: Math.ceil(w / scale), h: Math.ceil(h / scale) };
}

/** A THUMB-px square JPEG of a picture (center crop); with `scaled`, the whole picture within that many px. A picture
 *  over 4 megapixels after the JPEG draft is refused (TooLarge): one attachment must not exhaust the service. */
export async function square(input: string | Uint8Array, scaled = 0, video = false): Promise<Uint8Array<ArrayBuffer>> {
  const pre: string[] = [];
  if (!video) {
    const p = await ffprobe(input);
    if (!p || !p.w || !p.h) throw new NotPicture('not a picture');
    const d = p.codec === 'mjpeg' ? draft(p.w, p.h, Math.max(THUMB, scaled) * 2) : { scale: 1, w: p.w, h: p.h };
    if (d.w * d.h > 4_000_000) throw new TooLarge('Image too large for bounded thumbnail decoding');
    if (d.scale > 1) pre.push('-lowres', String(Math.log2(d.scale)));
  }
  const vf = scaled
    ? `scale='min(iw,${scaled})':'min(ih,${scaled})':force_original_aspect_ratio=decrease:flags=bilinear`
    : `scale=${THUMB}:${THUMB}:force_original_aspect_ratio=increase:flags=bilinear,crop=${THUMB}:${THUMB}`;
  const src = typeof input === 'string' ? input : 'pipe:0';
  const once = (at: string[]) => run(['ffmpeg', '-v', 'error', ...pre, ...at, '-i', src, '-frames:v', '1', '-vf', vf, '-pix_fmt', 'yuvj420p',
    '-f', 'image2', '-c:v', 'mjpeg', '-q:v', '5', 'pipe:1'], typeof input === 'string' ? undefined : input);
  // A video's frame near its start: a second in, else its first.
  for (const at of video ? [['-ss', '1'], ['-ss', '0']] : [[]]) {
    const r = await once(at);
    if (r.code === 0 && r.out.length) return r.out;
    if (r.signal) throw new Error(`ffmpeg was stopped (${r.signal})`); // this time: the next asking may make it
  }
  throw new NotPicture('not a picture');
}

/** Bytes of the homeserver's `path`, at most `limit` of them. */
export async function hsGet(hs: string, path: string, token: string | null, limit = MAX_MEDIA) {
  const res = await fetch(hs + path, { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(60_000) });
  if (!res.ok) throw new Error(`HTTP Error ${res.status}`);
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of res.body ?? []) {
    size += chunk.length;
    if (size > limit) throw new Error('too large');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

export function mxcPath(mxc: string, thumb = false) {
  const rest = mxc.slice(6);
  const slash = rest.indexOf('/');
  const server = rest.slice(0, slash), mid = rest.slice(slash + 1);
  return thumb ? `/_matrix/client/v1/media/thumbnail/${q(server)}/${q(mid)}?width=${THUMB}&height=${THUMB}&method=crop`
    : `/_matrix/client/v1/media/download/${q(server)}/${q(mid)}`;
}

const thumbSlot = new Locks(); // full-size decodes one at a time

/** JPEG bytes of a media row's square thumbnail (with `scaled`: the whole picture within that many px, for a
 *  message's bubble), made once and kept in ./thumbs under the name archive.py gave it. */
export async function thumbnail(paths: Paths, row: { path: string | null; kind: string; uri: string; thumb: string | null }, token: string | null, scaled = 0) {
  const name = join(paths.thumbs, `${createHash('sha1').update(`${row.path ?? 'None'}|${row.uri}`).digest('hex')}${scaled ? `-${scaled}` : ''}.jpg`);
  if (existsSync(name)) return new Uint8Array(readFileSync(name));
  const data = await thumbSlot.with('', async () => {
    if (row.path) {
      const full = join(paths.media, row.path);
      if (!existsSync(full)) throw Object.assign(new Error('file is gone'), { code: 'ENOENT' });
      return row.kind === 'video' ? square(full, scaled, true) : square(full, scaled);
    }
    if (row.kind === 'image' || row.thumb) return square(await hsGet(paths.hs, mxcPath(row.thumb || row.uri, true), token), scaled);
    // a homeserver video without a thumbnail (WhatsApp): its first frame
    mkdirSync(paths.thumbs, { recursive: true, mode: 0o700 });
    const tmp = join(paths.thumbs, `.video-${process.pid}-${Math.random().toString(36).slice(2)}`);
    writeFileSync(tmp, await hsGet(paths.hs, mxcPath(row.uri), token), { mode: 0o600 });
    try {
      return await square(tmp, scaled, true);
    } finally {
      unlinkSync(tmp);
    }
  });
  mkdirSync(paths.thumbs, { recursive: true, mode: 0o700 });
  const tmp = `${name}.${process.pid}`;
  writeFileSync(tmp, data, { mode: 0o600 });
  renameSync(tmp, name);
  return data;
}

// ---------------------------------------------------------------- copies kept on asus

/** The homeserver's photos and videos copied into ./media/matrix (from the local homeserver, never from a network),
 *  so x270's copy has them too and the gallery reads them from disk. */
export async function cacheMatrixMedia(c: Database, paths: Paths, token: string, log = console.log) {
  const rows = c.query(`SELECT rowid, original_uri, mime FROM message_media WHERE path IS NULL AND original_uri LIKE 'mxc://%'
      AND kind IN ('image', 'video') AND (bytes IS NULL OR bytes <= ?)`).values(MAX_MEDIA);
  const folder = join(paths.media, 'matrix');
  let got = 0, bad = 0;
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  for (const [rowid, uri, mime] of rows) {
    let data: Uint8Array;
    try {
      data = await hsGet(paths.hs, mxcPath(String(uri)), token);
    } catch {
      bad++;
      continue;
    }
    const ext = ({ 'image/jpeg': '.jpg', 'video/quicktime': '.mov' } as Record<string, string>)[String(mime)] ?? guessExtension(String(mime)) ?? '';
    const dest = join(folder, createHash('sha256').update(data).digest('hex') + ext);
    if (!existsSync(dest)) {
      writeFileSync(`${dest}.part`, data, { mode: 0o600 });
      renameSync(`${dest}.part`, dest);
    }
    c.run('UPDATE message_media SET path=?, bytes=? WHERE rowid=?', [relative(paths.media, dest), data.length, rowid as number]);
    got++;
  }
  if (rows.length) log(`matrix media: ${got} copied, ${bad} not on the homeserver`);
}

/** Every stored photo's and video's size, length and thumbnail made ahead, so the gallery never waits on one. An .mp4
 *  without a picture (a voice message in Messenger's export) becomes audio. */
export async function warmThumbs(c: Database, paths: Paths, log = console.log) {
  const rows = c.query(`SELECT rowid, path, kind, original_uri, thumb, w, duration FROM message_media
      WHERE kind IN ('image','video') AND path IS NOT NULL`).values();
  let bad = 0;
  for (const [i, [rowid, path, k, uri, thumb, w0, dur0]] of rows.entries()) {
    let kind = String(k);
    if (w0 === null || (kind === 'video' && dur0 === null)) {
      const [, w, h, dur] = await probe(paths.media, String(path), kind);
      if (kind === 'video' && !w) kind = 'audio';
      c.run('UPDATE message_media SET kind=?, w=?, h=?, duration=COALESCE(?, duration) WHERE rowid=?', [kind, w, h, dur, rowid as number]);
      if (kind === 'audio') continue;
    }
    try {
      await thumbnail(paths, { path: String(path), kind, uri: String(uri), thumb: thumb as string | null }, null);
    } catch (e) {
      bad++;
      log(`thumbs: ${path}: ${e instanceof Error ? e.message : e}`);
    }
    if (i % 500 === 499) log(`thumbs: ${i + 1}/${rows.length}`);
  }
  log(`thumbs: ${rows.length} files, ${bad} without a thumbnail`);
}

/** Stored photos and videos whose width and height were read before probe knew a phone's turned ones, set upright.
 *  Changes only w and h. */
export async function fixSizes(c: Database, paths: Paths, log = console.log) {
  const rows = c.query("SELECT rowid, path, kind, w, h FROM message_media WHERE kind IN ('image','video') AND path IS NOT NULL AND w IS NOT NULL").values();
  let fixed = 0;
  for (const [rowid, path, kind, w, h] of rows) {
    const [, nw, nh] = await probe(paths.media, String(path), String(kind));
    if (nw && nh && nw === h && nh === w && w !== h) {
      c.run('UPDATE message_media SET w=?, h=? WHERE rowid=?', [nw, nh, rowid as number]);
      fixed++;
    }
  }
  log(`sizes: ${rows.length} files, ${fixed} turned upright`);
}

// ---------------------------------------------------------------- Discord attachments of collected history

const discordLocks = new Locks();

function discordToken(bridgeDb: string) {
  const b = new Sqlite(bridgeDb, { readonly: true });
  try {
    const row = b.query("SELECT discord_token FROM user WHERE discord_token IS NOT NULL AND discord_token != ''").values()[0];
    if (!row) throw new Error('the Discord bridge is not logged in');
    return String(row[0]);
  } finally {
    b.close();
  }
}

/** The attachment's path under ./media, downloaded once (one Discord request and one CDN download). */
export function fetchDiscordFile(c: Database, paths: Paths, rowid: number, uri: string) {
  return discordLocks.with(String(rowid), async () => {
    const row = c.query('SELECT path, bytes FROM message_media WHERE rowid = ?').values(rowid)[0];
    if (row && row[0]) return String(row[0]);
    if (row && Number(row[1] ?? 0) > MAX_MEDIA) throw new Error('too large');
    const res = await fetch('https://discord.com/api/v9/attachments/refresh-urls', {
      method: 'POST', body: JSON.stringify({ attachment_urls: [uri] }), signal: AbortSignal.timeout(30_000),
      headers: { Authorization: discordToken(paths.discordDb), 'Content-Type': 'application/json', 'User-Agent': 'Mozilla/5.0' },
    });
    if (!res.ok) throw new Error(`HTTP Error ${res.status}`);
    const answer: unknown = await res.json();
    const first = isRecord(answer) && Array.isArray(answer.refreshed_urls) ? answer.refreshed_urls[0] : undefined;
    const fresh = isRecord(first) ? first.refreshed : undefined;
    if (fresh === undefined) throw new Error('Discord did not sign the link');
    if (String(fresh).split('?')[0] !== uri) throw new Error('Discord signed another link');
    const folder = join(paths.media, 'discord');
    mkdirSync(folder, { recursive: true, mode: 0o700 });
    const tmp = join(folder, `.fetch-${process.pid}-${Math.random().toString(36).slice(2)}`);
    const fd = openSync(tmp, 'w', 0o600);
    try {
      const h = createHash('sha256');
      let size = 0;
      try {
        const src = await fetch(String(fresh), { headers: { 'User-Agent': 'Mozilla/5.0' }, signal: AbortSignal.timeout(60_000) });
        if (!src.ok) throw new Error(`HTTP Error ${src.status}`);
        for await (const chunk of src.body ?? []) {
          size += chunk.length;
          if (size > MAX_MEDIA) throw new Error('too large');
          h.update(chunk);
          writeSync(fd, chunk);
        }
      } finally {
        closeSync(fd);
      }
      let ext = splitext(uri)[1].toLowerCase();
      if (ext.length > 10 || !/^[\p{L}\p{N}]+$/u.test(ext.slice(1))) ext = '';
      const dest = join(folder, h.digest('hex') + ext);
      if (!existsSync(dest)) linkSync(tmp, dest);
      const rel = relative(paths.media, dest);
      c.run('UPDATE message_media SET path = ?, bytes = ? WHERE rowid = ?', [rel, size, rowid]);
      return rel;
    } finally {
      unlinkSync(tmp);
    }
  });
}
