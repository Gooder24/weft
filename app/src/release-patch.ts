// An update as a difference. A release is about 1.9 MB and consecutive ones differ in a few lines, so tools/deploy-app
// makes for each of the last releases a file that turns it into the new one (tools/release-patch.ts), and the new
// release's worker (sw.ts) makes its files from those the device has. The new files are checked by their SHA-256; when
// anything does not fit, the worker downloads the release whole.
//
// The file, gzipped: a line of JSON (PatchHead), then the bytes no old file has, in the order they are needed.

export interface PatchHead {
  from: string; to: string;
  /** The old release's files in the order they are put behind one another: that is what `ops` copy from. */
  base: string[];
  /** The new release's files (path under it, length, content type), as they lie one after another in the result. */
  files: [string, number, string][];
  /** Threes: where the next copy starts, from the end of the one before; how long it is; how many new bytes follow. */
  ops: number[];
  size: number; sha256: string;
}

/** The files name their own release in every path (/releases/<id>/…), so the old one's id becomes the new one's first. */
export function repin(bytes: Uint8Array, from: string, to: string) {
  const a = new TextEncoder().encode(from), b = new TextEncoder().encode(to);
  if (a.length !== b.length) throw new Error('ids of another length');
  for (let i = bytes.indexOf(a[0]!); i >= 0; i = bytes.indexOf(a[0]!, i + 1)) {
    let k = 1;
    while (k < a.length && bytes[i + k] === a[k]) k++;
    if (k === a.length) { bytes.set(b, i); i += k - 1; }
  }
  return bytes;
}

export function joined(parts: Uint8Array[]) {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
}

export const hex = (b: ArrayBuffer) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('');

/** The new release's files, made from the old one's (`old` gives one by its path). Throws when they do not fit. */
export async function patched(patch: Uint8Array<ArrayBuffer>, from: string, to: string, old: (path: string) => Promise<Uint8Array>) {
  const all = new Uint8Array(await new Response(new Blob([patch]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer());
  const end = all.indexOf(10);
  const head = JSON.parse(new TextDecoder().decode(all.subarray(0, end))) as PatchHead;
  if (head.from !== from || head.to !== to) throw new Error('a patch of other releases');
  const base = repin(joined(await Promise.all(head.base.map(old))), from, to), out = new Uint8Array(head.size);
  let at = 0, copy = 0, extra = end + 1;
  for (let i = 0; i < head.ops.length; i += 3) {
    copy += head.ops[i]!;
    const n = head.ops[i + 1]!, m = head.ops[i + 2]!;
    out.set(base.subarray(copy, copy + n), at); at += n; copy += n;
    out.set(all.subarray(extra, extra + m), at); at += m; extra += m;
  }
  if (at !== head.size || hex(await crypto.subtle.digest('SHA-256', out)) !== head.sha256) throw new Error('the files do not fit');
  let start = 0;
  return head.files.map(([path, size, type]) => ({ path, type, bytes: out.subarray(start, start += size) }));
}
