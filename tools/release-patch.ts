// The differences a device updates by (app/src/release-patch.ts): for each of the newest releases beside <id> a file
// releases/patches/<id>/<older id>.bin that turns that one into <id>. tools/deploy-app runs it on asus, where the
// releases are, before the new one goes live.
//
//   bun tools/release-patch.ts <…/releases> <id> [how many, 12 by default]
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join, relative } from 'node:path';
import { joined, repin, type PatchHead } from '../app/src/release-patch.ts';

const TYPES: Record<string, string> = { js: 'text/javascript; charset=utf-8', css: 'text/css; charset=utf-8', html: 'text/html; charset=utf-8', json: 'application/json',
  svg: 'image/svg+xml', png: 'image/png', woff2: 'font/woff2', webmanifest: 'application/manifest+json' };
const typeOf = (path: string) => TYPES[path.split('.').pop()!] ?? 'application/octet-stream';
const walk = (dir: string): string[] => readdirSync(dir).sort().flatMap((n) => { const p = join(dir, n); return statSync(p).isDirectory() ? walk(p) : [p]; });
export type Files = Map<string, Uint8Array>;
const read = (dir: string): Files => new Map(walk(dir).filter((p) => !p.endsWith('.br')).map((p) => [relative(dir, p), readFileSync(p)])); // .br: only how Caddy sends a file

const K = 8, TRIES = 48;
/** What of `target` is copied from `base` and what is new. */
export function diff(base: Uint8Array, target: Uint8Array) {
  const BITS = 20, table = new Int32Array(1 << BITS).fill(-1), next = new Int32Array(base.length).fill(-1);
  const hash = (b: Uint8Array, i: number) => (Math.imul(b[i]! | b[i + 1]! << 8 | b[i + 2]! << 16 | b[i + 3]! << 24, 0x9e3779b1) ^ Math.imul(b[i + 4]! | b[i + 5]! << 8 | b[i + 6]! << 16 | b[i + 7]! << 24, 0x85ebca6b)) >>> (32 - BITS);
  for (let i = base.length - K; i >= 0; i--) { const h = hash(base, i); next[i] = table[h]!; table[h] = i; }
  const same = (a: number, b: number) => { let n = 0; while (a + n < base.length && b + n < target.length && base[a + n] === target[b + n]) n++; return n; };
  const ops: number[] = [], extra: Uint8Array[] = [];
  let i = 0, from = 0, shift = 0, copied = 0, copyAt = 0, copyLen = 0; // from: where the new bytes begin; shift: base − target of the last copy
  const flush = (to: number) => { ops.push(copyAt - copied, copyLen, to - from); extra.push(target.subarray(from, to)); copied = copyAt + copyLen; };
  while (i < target.length) {
    // The text goes on where it did after a short change; else the longest place that begins the same.
    let at = i + shift, n = at >= 0 && at < base.length ? same(at, i) : 0;
    if (n < 32 && i + K <= target.length) {
      let tries = TRIES;
      for (let c = table[hash(target, i)]!; c >= 0 && tries--; c = next[c]!) { const m = same(c, i); if (m > n + 3) { n = m; at = c; } }
    }
    if (n < (at === i + shift ? 4 : 12)) { i++; continue; }
    while (i > from && at > 0 && base[at - 1] === target[i - 1]) { i--; at--; n++; }
    flush(i);
    copyAt = at; copyLen = n; shift = at - i;
    i += n; from = i;
  }
  flush(target.length);
  return { ops, extra: joined(extra) };
}

export function makePatch(from: string, old: Files, to: string, files: Files) {
  const base = [...old.keys()], target = joined([...files.values()]);
  const { ops, extra } = diff(repin(joined([...old.values()].map((b) => b.slice())), from, to), target);
  const head: PatchHead = { from, to, base, files: [...files].map(([path, b]) => [path, b.length, typeOf(path)]), ops, size: target.length, sha256: createHash('sha256').update(target).digest('hex') };
  return Bun.gzipSync(joined([new TextEncoder().encode(`${JSON.stringify(head)}\n`), extra]) as Uint8Array<ArrayBuffer>, { level: 9 });
}

if (import.meta.main) {
  const [dir, id, most = '12'] = process.argv.slice(2);
  if (!dir || !/^[a-f0-9]{20}$/.test(id ?? '') || !existsSync(join(dir, id!))) throw new Error('usage: bun tools/release-patch.ts <…/releases> <id> [how many]');
  const olds = readdirSync(dir).filter((n) => /^[a-f0-9]{20}$/.test(n) && n !== id).map((n) => ({ n, at: statSync(join(dir, n)).mtimeMs })).sort((a, b) => b.at - a.at).slice(0, Number(most));
  const files = read(join(dir, id!)), out = join(dir, 'patches', id!);
  mkdirSync(out, { recursive: true });
  for (const { n } of olds) {
    const patch = makePatch(n, read(join(dir, n)), id!, files), tmp = join(out, `.${n}`);
    writeFileSync(tmp, patch);
    renameSync(tmp, join(out, `${n}.bin`));
    console.log(`${n} → ${id}: ${(patch.length / 1024).toFixed(1)} kB`);
  }
}
