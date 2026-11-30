// Reading entries of a zip file in place, without unpacking it (Instagram's exports are a few GB): the central
// directory once, then each wanted entry alone. Stored and deflated entries, Zip64; names as Python's zipfile reads
// them (UTF-8 when the entry says so, else cp437).
import { closeSync, openSync, readSync, fstatSync } from 'node:fs';
import { inflateRawSync } from 'node:zlib';

const CP437 =
  'ÇüéâäàåçêëèïîìÄÅÉæÆôöòûùÿÖÜ¢£¥₧ƒáíóúñÑªº¿⌐¬½¼¡«»░▒▓│┤╡╢╖╕╣║╗╝╜╛┐└┴┬├─┼╞╟╚╔╩╦╠═╬╧╨╤╥╙╘╒╓╫╪┘┌█▄▌▐▀αßΓπΣσµτΦΘΩδ∞φε∩≡±≥≤⌠⌡÷≈°∙·√ⁿ²■ ';

export type ZipEntry = { name: string; method: number; flags: number; compressed: number; size: number; offset: number };

export class Zip {
  private fd: number;
  readonly entries: ZipEntry[] = [];

  constructor(path: string) {
    this.fd = openSync(path, 'r');
    try {
      this.readDirectory();
    } catch (e) {
      closeSync(this.fd);
      throw e;
    }
  }

  private read(at: number, length: number) {
    const buf = Buffer.alloc(length);
    let got = 0;
    while (got < length) {
      const n = readSync(this.fd, buf, got, length - got, at + got);
      if (!n) throw new Error('zip: truncated');
      got += n;
    }
    return buf;
  }

  private readDirectory() {
    const size = fstatSync(this.fd).size;
    const tail = this.read(Math.max(0, size - 65_557), Math.min(size, 65_557));
    const end = tail.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
    if (end < 0) throw new Error('zip: no end of central directory');
    let count = tail.readUInt16LE(end + 10);
    let dirSize = tail.readUInt32LE(end + 12);
    let dirAt = tail.readUInt32LE(end + 16);
    const loc = end - 20;
    if (loc >= 0 && tail.readUInt32LE(loc) === 0x07064b50) {
      const z64 = this.read(Number(tail.readBigUInt64LE(loc + 8)), 56);
      if (z64.readUInt32LE(0) !== 0x06064b50) throw new Error('zip: bad Zip64 end record');
      count = Number(z64.readBigUInt64LE(32));
      dirSize = Number(z64.readBigUInt64LE(40));
      dirAt = Number(z64.readBigUInt64LE(48));
    }
    const dir = this.read(dirAt, dirSize);
    for (let p = 0, i = 0; i < count; i++) {
      if (dir.readUInt32LE(p) !== 0x02014b50) throw new Error('zip: bad central directory');
      const flags = dir.readUInt16LE(p + 8);
      const method = dir.readUInt16LE(p + 10);
      let compressed = dir.readUInt32LE(p + 20);
      let size = dir.readUInt32LE(p + 24);
      const nameLen = dir.readUInt16LE(p + 28);
      const extraLen = dir.readUInt16LE(p + 30);
      const commentLen = dir.readUInt16LE(p + 32);
      let offset = dir.readUInt32LE(p + 42);
      const raw = dir.subarray(p + 46, p + 46 + nameLen);
      const name = flags & 0x800 ? raw.toString('utf8') : Array.from(raw, (b) => (b < 128 ? String.fromCharCode(b) : CP437[b - 128])).join('');
      // Zip64: the sizes and offset that did not fit are in the extra field, in this order.
      for (let x = p + 46 + nameLen, xEnd = x + extraLen; x + 4 <= xEnd; ) {
        const id = dir.readUInt16LE(x);
        const len = dir.readUInt16LE(x + 2);
        if (id === 1) {
          let q = x + 4;
          if (size === 0xffffffff) (size = Number(dir.readBigUInt64LE(q))), (q += 8);
          if (compressed === 0xffffffff) (compressed = Number(dir.readBigUInt64LE(q))), (q += 8);
          if (offset === 0xffffffff) offset = Number(dir.readBigUInt64LE(q));
        }
        x += 4 + len;
      }
      this.entries.push({ name, method, flags, compressed, size, offset });
      p += 46 + nameLen + extraLen + commentLen;
    }
  }

  /** An entry's bytes. */
  bytes(e: ZipEntry) {
    const head = this.read(e.offset, 30);
    if (head.readUInt32LE(0) !== 0x04034b50) throw new Error(`zip: bad local header of ${e.name}`);
    if (e.flags & 1) throw new Error(`zip: ${e.name} is encrypted`);
    const data = this.read(e.offset + 30 + head.readUInt16LE(26) + head.readUInt16LE(28), e.compressed);
    if (e.method === 0) return data;
    if (e.method === 8) return inflateRawSync(data);
    throw new Error(`zip: ${e.name} uses compression ${e.method}`);
  }

  close() {
    closeSync(this.fd);
  }
}
