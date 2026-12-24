// A photo that came through a bridge is stored twice: in the homeserver's media and, once the archive took it, in
// media/ here (an import adds a third). On btrfs such files can share their blocks. The kernel does it (FIDEDUPERANGE):
// it compares the bytes itself and shares only what is the same, so nobody's file changes; a later write to one leaves
// the others alone. `bun main.ts dedupe` once a week (matrix-spike-archive-dedupe.timer).
import { dlopen, FFIType, ptr } from 'bun:ffi';
import { closeSync, existsSync, lstatSync, openSync, readdirSync, readSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

/** Smaller files would save next to nothing. */
const LEAST = 16384, EDGE = 65536, CHUNK = 16 * 1048576;
const FIDEDUPERANGE = 0xc0189436n; // _IOWR(0x94, 54, struct file_dedupe_range)
const libc = dlopen('libc.so.6', { ioctl: { args: [FFIType.i32, FFIType.u64, FFIType.ptr], returns: FFIType.i32 } });

/** Whether `b` (as long as `a`) reads the same and now shares its blocks; null where the disk cannot share. */
function share(a: number, b: number, size: number) {
  const arg = new ArrayBuffer(56), v = new DataView(arg);
  for (let at = 0; at < size;) {
    const n = Math.min(CHUNK, size - at);
    v.setBigUint64(0, BigInt(at), true); v.setBigUint64(8, BigInt(n), true); v.setUint16(16, 1, true);
    v.setBigInt64(24, BigInt(b), true); v.setBigUint64(32, BigInt(at), true); v.setBigUint64(40, 0n, true); v.setInt32(48, 0, true);
    if (libc.symbols.ioctl(a, FIDEDUPERANGE, ptr(arg)) !== 0 || v.getInt32(48, true) < 0) return null;
    const did = Number(v.getBigUint64(40, true));
    if (v.getInt32(48, true) !== 0 || !did) return false;
    at += did;
  }
  return true;
}

/** A file's first and last 64 kB: which ones are worth comparing whole. */
function edges(path: string, size: number) {
  const fd = openSync(path, 'r'), buf = new Uint8Array(2 * EDGE);
  try {
    readSync(fd, buf, 0, EDGE, 0);
    readSync(fd, buf, EDGE, EDGE, Math.max(0, size - EDGE));
    return Bun.hash(buf);
  } finally { closeSync(fd); }
}

const walk = function* (dir: string): Generator<string> {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (e.isDirectory()) yield* walk(join(dir, e.name));
    else if (e.isFile()) yield join(dir, e.name);
  }
};

/** Files under `dirs` that are the same share their blocks. `stamp` says when this ran last: what was there then is done,
 *  so only new files are looked at, against the old ones as long as they. */
export function dedupe(dirs: string[], stamp?: string) {
  const since = stamp && existsSync(stamp) ? statSync(stamp).mtimeMs : 0, now = new Date();
  const bySize = new Map<number, { path: string; fresh: boolean }[]>();
  for (const dir of dirs) if (existsSync(dir)) for (const path of walk(dir)) {
    const s = lstatSync(path);
    if (s.size < LEAST) continue;
    const same = bySize.get(s.size);
    const one = { path, fresh: s.ctimeMs >= since };
    if (same) same.push(one); else bySize.set(s.size, [one]);
  }
  let files = 0, bytes = 0;
  for (const [size, all] of bySize) {
    if (all.length < 2 || !all.some((x) => x.fresh)) continue;
    const alike = Map.groupBy(all, (x) => edges(x.path, size));
    for (const group of alike.values()) {
      const firsts: number[] = [];
      try {
        // old ones first: a new file joins what they share
        for (const { path, fresh } of group.sort((a, b) => Number(a.fresh) - Number(b.fresh))) {
          const fd = openSync(path, 'r');
          let shared = false;
          for (const first of firsts) {
            const did = share(first, fd, size);
            if (did === null) { closeSync(fd); return { files, bytes, can: false }; }
            if ((shared = did)) break;
          }
          if (!shared) { firsts.push(fd); continue; }
          closeSync(fd);
          if (fresh) { files++; bytes += size; }
        }
      } finally { for (const fd of firsts) closeSync(fd); }
    }
  }
  if (stamp) writeFileSync(stamp, `${now.toISOString()}\n`);
  return { files, bytes, can: true };
}
