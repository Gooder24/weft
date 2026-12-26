// What the importers share (Messenger, Instagram, Beeper, collected history): Python's spellings of the values their
// ids are made of, so a message imported before by the Python importers keeps its id, and the attachments' store.
import { createHash } from 'node:crypto';
import { createReadStream, existsSync, linkSync, mkdirSync, openSync, closeSync, statSync, unlinkSync, writeSync } from 'node:fs';
import { basename, join } from 'node:path';
import { pyDumps, pySplit } from '../lib/py.ts';
import { backupTo } from './db.ts';

/** json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":")). */
export const packed = (v: unknown) => pyDumps(v, null, { compact: true, sortKeys: true });
export const sha256 = (s: string | Uint8Array) => createHash('sha256').update(s).digest('hex');
export const digest = (v: unknown) => sha256(packed(v));
/** Lower case with single spaces. */
export const norm = (s: string | null | undefined) => pySplit((s ?? '').toLowerCase()).join(' ');
export type Counter = Record<string, number>;
export const bump = (c: Counter, k: string, n = 1) => {
  c[k] = (c[k] ?? 0) + n;
};

/** time.time_ns() as text, for backup names. */
const timeNs = () => (BigInt(Date.now()) * 1_000_000n + BigInt(Math.floor(performance.now() * 1000) % 1_000_000)).toString();

/** A consistent copy of archive.db beside it before an import writes (`<db>.bak-<ns>-<what>`), or null without one. */
export function backupBeside(db: string, what: string) {
  if (!existsSync(db)) return null;
  const dest = `${db}.bak-${timeNs()}-${what}`;
  backupTo(db, dest);
  return dest;
}

/** str.isalnum() */
const isalnum = (s: string) => /^[\p{L}\p{N}]+$/u.test(s);
/** PurePosixPath(name).suffix.lower(), kept when it is a short word (the Messenger importer's rule). */
export function pathSuffix(name: string) {
  const last = name.split('/').filter((p) => p && p !== '.').at(-1) ?? '';
  const i = last.lastIndexOf('.');
  const ext = i > 0 && i < last.length - 1 ? last.slice(i).toLowerCase() : '';
  return [...ext].length > 10 || !isalnum(ext.slice(1)) ? '' : ext;
}
/** os.path.splitext(name)[1].lower(), kept when it is a short word (archive.py's store_file). */
export function splitextSuffix(name: string) {
  const last = name.slice(name.lastIndexOf('/') + 1);
  const i = last.lastIndexOf('.');
  const lead = last.length - last.replace(/^\.+/, '').length;
  const ext = i >= lead && i > 0 && lead < last.length ? last.slice(i).toLowerCase() : '';
  return [...ext].length > 10 || !isalnum(ext.slice(1)) ? '' : ext;
}

/** Copies a file's bytes into `folder` under their SHA-256 plus `ext` (never a path from the source); a file already
 *  there must have the same bytes (`verify`) or is taken as it is. Returns its name and size. */
export async function storeFile(pieces: AsyncIterable<Uint8Array>, folder: string, ext: string, verify = true): Promise<[string, number]> {
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  const tmp = join(folder, `.import-${crypto.randomUUID()}`);
  const fd = openSync(tmp, 'wx', 0o600);
  try {
    const h = createHash('sha256');
    let size = 0;
    try {
      for await (const piece of pieces) {
        h.update(piece);
        for (let at = 0; at < piece.length; ) at += writeSync(fd, piece, at);
        size += piece.length;
      }
    } finally {
      closeSync(fd);
    }
    const sum = h.digest('hex');
    const dest = join(folder, sum + ext);
    if (existsSync(dest)) {
      if (verify && (await fileSha256(dest)) !== sum) throw new Error(`${dest} failed its checksum`);
    } else linkSync(tmp, dest);
    return [basename(dest), size];
  } finally {
    unlinkSync(tmp);
  }
}

async function fileSha256(path: string) {
  const h = createHash('sha256');
  for await (const piece of createReadStream(path, { highWaterMark: 1 << 20 })) h.update(piece as Buffer);
  return h.digest('hex');
}

export const fileChunks = (path: string) => createReadStream(path, { highWaterMark: 1 << 20 }) as AsyncIterable<Buffer>;
export const isFile = (path: string) => {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
};
export const overlap = <T>(a: Set<T>, b: Set<T>) => {
  let n = 0;
  for (const x of a) if (b.has(x)) n++;
  return n;
};
