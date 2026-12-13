// An MP3's cover from its ID3v2 tag, read in the page: the board asks the file's first ten bytes, then the tag
// (`id3Size`), and shows the picture `id3Cover` finds (the front cover, else the first one). ID3v2.2, 2.3 and 2.4.

/** The whole tag's length in bytes from the file's first ten (0 when there is none). */
export function id3Size(head: Uint8Array): number {
  if (head.length < 10 || head[0] !== 0x49 || head[1] !== 0x44 || head[2] !== 0x33 || head[3]! < 2 || head[3]! > 4) return 0;
  const body = synchsafe(head, 6);
  return body < 0 ? 0 : 10 + body + (head[3] === 4 && head[5]! & 0x10 ? 10 : 0);
}

export type Cover = { mime: string; data: Uint8Array };

/** The picture in a tag (from the file's start, `id3Size` bytes); null when it has none it can read. */
export function id3Cover(tag: Uint8Array): Cover | null {
  const size = id3Size(tag);
  if (!size) return null;
  const v = tag[3]!, flags = tag[5]!;
  let body = tag.subarray(10, Math.min(size, tag.length));
  // 2.2 and 2.3 unsynchronise the whole tag; 2.4 marks it per frame.
  if (flags & 0x80 && v < 4) body = unsync(body);
  let at = 0;
  if (flags & 0x40 && v === 3) at = 4 + be(body, 0, 4);
  if (flags & 0x40 && v === 4) at = synchsafe(body, 0);
  const head = v === 2 ? 6 : 10;
  let first: Cover | null = null;
  while (at >= 0 && at + head <= body.length && body[at] !== 0) {
    const id = String.fromCharCode(...body.subarray(at, at + (v === 2 ? 3 : 4)));
    const len = v === 2 ? be(body, at + 3, 3) : v === 4 ? synchsafe(body, at + 4) : be(body, at + 4, 4);
    if (len < 0 || at + head + len > body.length) break;
    let data = body.subarray(at + head, at + head + len);
    const fmt = v === 2 ? 0 : body[at + 9]!;
    at += head + len;
    if (id !== 'APIC' && id !== 'PIC') continue;
    // Compressed or encrypted frames are skipped; a group id or a stated length comes before the data.
    if (v === 3 && fmt & 0xc0) continue;
    if (v === 4 && fmt & 0x0c) continue;
    if (v === 3 && fmt & 0x20) data = data.subarray(1);
    if (v === 4 && fmt & 0x40) data = data.subarray(1);
    if (v === 4 && fmt & 0x01) data = data.subarray(4);
    if (v === 4 && (fmt & 0x02 || flags & 0x80)) data = unsync(data);
    const pic = picture(data, id === 'PIC');
    if (!pic) continue;
    if (pic.type === 3) return pic.cover;
    first ??= pic.cover;
  }
  return first;
}

const latin1 = new TextDecoder('latin1');

function picture(d: Uint8Array, old: boolean): { type: number; cover: Cover } | null {
  if (d.length < 4) return null;
  const enc = d[0]!;
  let at = 1, mime: string;
  if (old) {
    mime = ({ JPG: 'image/jpeg', PNG: 'image/png' } as Record<string, string>)[String.fromCharCode(...d.subarray(1, 4)).toUpperCase()] || '';
    at = 4;
  } else {
    const end = d.indexOf(0, at);
    if (end < 0) return null;
    mime = latin1.decode(d.subarray(at, Math.min(end, at + 64))).toLowerCase();
    at = end + 1;
  }
  const type = d[at++] ?? 0;
  // The description ends with one zero byte, or two aligned ones in UTF-16.
  if (enc === 1 || enc === 2) {
    while (at + 1 < d.length && (d[at] !== 0 || d[at + 1] !== 0)) at += 2;
    at += 2;
  } else {
    const end = d.indexOf(0, at);
    if (end < 0) return null;
    at = end + 1;
  }
  const data = d.subarray(at);
  if (!data.length) return null;
  return { type, cover: { mime: sniff(data) || (mime.startsWith('image/') ? mime.replace('image/jpg', 'image/jpeg') : 'image/jpeg'), data } };
}

/** What the bytes are, whatever the tag says (taggers write „image/jpg“, „JPG“ or nothing). */
function sniff(d: Uint8Array) {
  if (d[0] === 0xff && d[1] === 0xd8) return 'image/jpeg';
  if (d[0] === 0x89 && d[1] === 0x50 && d[2] === 0x4e && d[3] === 0x47) return 'image/png';
  if (d[0] === 0x47 && d[1] === 0x49 && d[2] === 0x46) return 'image/gif';
  if (d[0] === 0x52 && d[1] === 0x49 && d[8] === 0x57 && d[9] === 0x45) return 'image/webp';
  return '';
}

function synchsafe(d: Uint8Array, at: number) {
  const b = d.subarray(at, at + 4);
  if (b.length < 4 || b.some((x) => x & 0x80)) return -1;
  return (b[0]! << 21) | (b[1]! << 14) | (b[2]! << 7) | b[3]!;
}

function be(d: Uint8Array, at: number, n: number) {
  let x = 0;
  for (let i = 0; i < n; i++) x = x * 256 + (d[at + i] ?? 0);
  return x;
}

/** Undo unsynchronisation: every 0xFF 0x00 was a plain 0xFF. */
function unsync(d: Uint8Array) {
  const out = new Uint8Array(d.length);
  let n = 0;
  for (let i = 0; i < d.length; i++) {
    out[n++] = d[i]!;
    if (d[i] === 0xff && d[i + 1] === 0) i++;
  }
  return out.subarray(0, n);
}
