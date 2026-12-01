// Moving over from Beeper Desktop: Weft's Settings → Účty → „Prejsť z Beeperu“ sends Beeper Desktop's index.db (and its
// -wal beside it) in pieces; the import (beeper-import.ts) first only counts (plan), then imports. An upload is a copy of someone's
// chats: it is deleted after the import, on „Zrušiť“, when a new one starts and after a day.
//
// Every change to the uploads' folders happens in one synchronous stretch (no await inside), so a piece arriving while
// „Zrušiť“ deletes its upload never brings the folder back (archive.py held a lock for that). A piece streams into
// its file across awaits: if „Zrušiť“ deletes the folder meanwhile, it writes into a deleted file and answers 507.
import { randomBytes } from 'node:crypto';
import { chmodSync, closeSync, existsSync, ftruncateSync, mkdirSync, openSync, readdirSync, renameSync, rmSync, statfsSync, statSync, utimesSync, writeSync } from 'node:fs';
import { join } from 'node:path';
import { isRecord, pyAdd, pyLoadsFloats, pyNum, type PyV } from '../lib/py.ts';

export const BEEPER_FILES: Record<string, Uint8Array[]> = {
  'index.db': [new TextEncoder().encode('SQLite format 3\0')],
  'index.db-wal': [Uint8Array.of(0x37, 0x7f, 0x06, 0x82), Uint8Array.of(0x37, 0x7f, 0x06, 0x83)],
};
const BEEPER_MAX = 8 * 2 ** 30; // per file; Beeper's index.db holds the decrypted messages and their search index
export const BEEPER_PIECE = 64 << 20;
const BEEPER_MEDIA = /^media\/([A-Za-z0-9_-][A-Za-z0-9._-]{0,199})$/; // a file of Beeper's media cache, by its id


/** What a count (the importer's --dry-run report) says the new rows take in archive.db, as archive.py summed it:
 *  sum(n.get("archive_bytes", 0) for n in networks): ints exactly, one float makes it a float, None is its TypeError. */
export const plannedBytes = (report: Record<string, unknown>): PyV =>
  (isRecord(report.networks) ? Object.values(report.networks) : [])
    .reduce((n: PyV, x) => pyAdd(n, pyNum(isRecord(x) && 'archive_bytes' in x ? x.archive_bytes : 0, '+')), 0n);

export class BadPiece extends Error {}
export class NoUpload extends Error {}
export class OtherOffset extends Error {
  constructor(readonly size: number) {
    super('another offset');
  }
}
export class DiskFull extends Error {}
export class ImportFailed extends Error {}
export class TooLong extends Error {}

export type BeeperCfg = { uploads: string; db: string; spike: string; media: string; importer: string; spare: number; memory: string };

const size = (path: string) => {
  try {
    return statSync(path).size;
  } catch {
    return 0; // gone (SQLite deletes a -wal when its last connection closes)
  }
};
const walk = (dir: string): string[] => {
  let names: string[];
  try {
    names = readdirSync(dir);
  } catch {
    return [];
  }
  return names.flatMap((n) => {
    const p = join(dir, n);
    try {
      return statSync(p).isDirectory() ? walk(p) : [p];
    } catch {
      return [];
    }
  });
};
export const freeBytes = (dir: string) => {
  const s = statfsSync(dir);
  return Number(s.bavail) * Number(s.bsize);
};

export class Beeper {
  private busy = new Map<string, number>(); // uploads a count or import reads now: never pruned
  private writing = new Map<string, Promise<void>>(); // files a piece streams into now: another piece there waits for it
  private planned = new Map<string, PyV>(); // upload folder -> what its count said the new rows take in archive.db
  private running = false; // one count or import at a time: both read the whole archive
  private scope: string[] | null = null;

  constructor(readonly cfg: BeeperCfg) {}

  get isRunning() {
    return this.running;
  }

  folder(upload: unknown) {
    if (typeof upload !== 'string' || !/^[0-9a-f]{32}$/.test(upload)) return null;
    const path = join(this.cfg.uploads, upload);
    return existsSync(path) && statSync(path).isDirectory() ? path : null;
  }

  forget(folder: string) {
    this.planned.delete(folder);
    rmSync(folder, { recursive: true, force: true });
  }

  prune(keep: string | null = null, everything = false) {
    let names: string[];
    try {
      names = readdirSync(this.cfg.uploads);
    } catch {
      return;
    }
    for (const name of names) {
      const path = join(this.cfg.uploads, name);
      let old: boolean;
      try {
        old = Date.now() - statSync(path).mtimeMs > 86_400_000;
      } catch {
        continue;
      }
      // A first piece still streaming (.piece-*) is never another upload: it goes only once a day old.
      if (name !== keep && !this.busy.get(path) && (old || (everything && !name.startsWith('.piece-')))) this.forget(path);
    }
  }

  /** Write one piece of an uploaded file at its end: (upload, size). A photo or file of Beeper's cache is media/<id>,
   *  after index.db. Throws BadPiece, NoUpload, OtherOffset (the size there lets it resume) or DiskFull. */
  checkPiece(upload: string | null, name: string, offset: number, length: number) {
    const media = BEEPER_MEDIA.exec(name);
    if (!(Object.hasOwn(BEEPER_FILES, name) || media) || !(length > 0 && length <= BEEPER_PIECE) || offset < 0 || offset + length > BEEPER_MAX) {
      throw new BadPiece("not a piece of Beeper's index.db");
    }
    if (upload === null && (name !== 'index.db' || offset)) throw new BadPiece('an upload starts with index.db');
    mkdirSync(this.cfg.uploads, { recursive: true, mode: 0o700 });
    if (freeBytes(this.cfg.uploads) < length + this.cfg.spare) throw new DiskFull("the server's disk is nearly full");
  }

  /** Write one piece, streamed from `body` (`length` bytes, already passed checkPiece), at its file's end: (upload,
   *  size). Never more than a small buffer in memory. A piece that ends early or fails leaves nothing behind: a new
   *  upload's first piece waits in a hidden file until whole (only then the upload exists and older ones go), a later
   *  one is cut back to where it started. Throws BadPiece, NoUpload, OtherOffset (the size there lets it resume) or
   *  an fs error (507). */
  async receivePiece(upload: string | null, name: string, offset: number, length: number, body: ReadableStream<Uint8Array> | null) {
    const reader = body?.getReader();
    const chunks = async function* () {
      if (!reader) return;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) return;
        if (value.length) yield value;
      }
    };
    const it = chunks();
    // The first bytes say whether it is Beeper's index.db or a -wal at all, before anything is written.
    const head: Uint8Array[] = [];
    let got = 0;
    while (got < 16) {
      const n = await it.next();
      if (n.done) break;
      head.push(n.value);
      got += n.value.length;
    }
    const first = Buffer.concat(head);
    const media = BEEPER_MEDIA.exec(name);
    if (offset === 0 && !media && !BEEPER_FILES[name]!.some((magic) => magic.every((b, i) => first[i] === b))) {
      await reader?.cancel().catch(() => {});
      throw new BadPiece(name === 'index.db' ? "not Beeper's index.db" : 'not a SQLite -wal file');
    }
    let path: string, have: number, folder: string | null;
    if (upload === null) {
      path = join(this.cfg.uploads, `.piece-${randomBytes(8).toString('hex')}`);
      have = 0;
      folder = null;
    } else {
      // A piece of the same file on its way: its end is known only once it is written whole or cut back.
      for (;;) {
        [folder, path] = this.target(upload, name);
        const w = this.writing.get(path);
        if (!w) break;
        await w;
      }
      have = existsSync(path) ? statSync(path).size : 0;
      if (offset !== have) {
        await reader?.cancel().catch(() => {});
        throw new OtherOffset(have);
      }
    }
    const fd = openSync(path, 'a', 0o600); // a failed open leaves nothing registered for later pieces to wait on
    let written = () => {};
    this.writing.set(path, new Promise<void>((resolve) => (written = resolve)));
    let ok = false;
    try {
      let total = 0;
      const put = (b: Uint8Array) => {
        total += b.length;
        if (total > length) throw new BadPiece('the piece is longer than it said');
        for (let at = 0; at < b.length;) at += writeSync(fd, b, at);
      };
      put(first);
      for await (const b of it) put(b);
      if (total !== length) throw new BadPiece('the piece ended early');
      ok = true;
    } finally {
      try {
        if (!ok) {
          await reader?.cancel().catch(() => {});
          if (upload === null) rmSync(path, { force: true });
          else ftruncateSync(fd, have);
        }
      } finally {
        try {
          closeSync(fd);
        } finally {
          this.writing.delete(path);
          written();
        }
      }
    }
    if (upload === null) {
      // One synchronous stretch: the new upload appears whole, and older ones go (one person's archive, one move at a time).
      upload = randomBytes(16).toString('hex');
      mkdirSync(join(this.cfg.uploads, upload), { mode: 0o700 });
      chmodSync(this.cfg.uploads, 0o700);
      const [dir, file] = this.target(upload, name);
      try {
        renameSync(path, file);
      } catch (e) {
        rmSync(dir, { recursive: true, force: true });
        rmSync(path, { force: true });
        throw e;
      }
      this.prune(upload, true);
      folder = dir;
    }
    const t = new Date();
    utimesSync(folder!, t, t);
    return [upload, have + length] as [string, number];
  }

  /** An upload's folder and where its file `name` goes: a photo or file of the cache in the data folder's
   *  media/local.beeper.com/, where the import reads it. Throws NoUpload. */
  private target(upload: string, name: string): [string, string] {
    const folder = this.folder(upload);
    if (!folder) throw new NoUpload(upload);
    const media = BEEPER_MEDIA.exec(name);
    if (!media) return [folder, join(folder, name)];
    mkdirSync(join(folder, 'media', 'local.beeper.com'), { recursive: true, mode: 0o700 });
    return [folder, join(folder, 'media', 'local.beeper.com', media[1]!)];
  }

  /** Marks an upload as read by a count or import (never pruned meanwhile); null when there is no such upload. */
  take(upload: unknown) {
    const folder = this.folder(upload);
    if (folder) this.busy.set(folder, (this.busy.get(folder) ?? 0) + 1);
    return folder;
  }

  release(folder: string) {
    const n = (this.busy.get(folder) ?? 0) - 1;
    if (n <= 0) this.busy.delete(folder);
    else this.busy.set(folder, n);
  }

  /** Room for an import: the archive's backup (every page, those still in its -wal too), the sent files beside it and
   *  its rows (as the count said; without one, at most what was sent), first into the -wal and then into archive.db. */
  roomForImport(folder: string) {
    const backup = size(this.cfg.db) + size(`${this.cfg.db}-wal`);
    const rows = this.planned.get(folder) ?? BigInt(Object.keys(BEEPER_FILES).reduce((n, f) => n + size(join(folder, f)), 0));
    const media = walk(join(folder, 'media')).reduce((n, f) => n + size(f), 0);
    const free = freeBytes(join(this.cfg.db, '..'));
    // As Python adds them: exactly while the count's sum is an int (past 2^53 too), in floats once it is a float.
    if (typeof rows === 'bigint') return BigInt(free) >= BigInt(backup) + 2n * rows + BigInt(media) + BigInt(this.cfg.spare);
    return free >= backup + 2 * rows + media + this.cfg.spare;
  }

  /** systemd-run's prefix that gives the importer its own scope and memory limit, outside this service's cgroup (an
   *  importer running out of memory inside it would stop the archive). Empty where no user systemd answers. */
  private async scopePrefix() {
    if (this.scope) return this.scope;
    const prefix = ['systemd-run', '--user', '--scope', '--quiet', '--collect', '-p', `MemoryMax=${this.cfg.memory}`];
    let ok = false;
    try {
      ok = (await Bun.spawn([...prefix, 'true'], { stdout: 'ignore', stderr: 'ignore', timeout: 30_000 }).exited) === 0;
    } catch {
      ok = false;
    }
    if (!ok) {
      console.log("archive: no systemd scope for the Beeper import, it runs inside this service's memory limit");
      return []; // asked again next time: user systemd may answer later
    }
    this.scope = prefix;
    return prefix;
  }

  /** The Beeper import (main.ts beeper) in its own process and memory limit (count only with `dryRun`): its report. Null when another
   *  count or import is running. */
  async run(folder: string, dryRun: boolean): Promise<Record<string, unknown> | null> {
    if (this.running) return null;
    this.running = true;
    try {
      const cmd = [...(await this.scopePrefix()), process.execPath, this.cfg.importer, 'beeper', folder, '--db', this.cfg.db, '--spike', this.cfg.spike,
        '--media', '--media-dir', this.cfg.media, ...(dryRun ? ['--dry-run'] : [])];
      const p = Bun.spawn(cmd, { stdout: 'pipe', stderr: 'pipe' });
      let late = false;
      const timer = setTimeout(() => ((late = true), p.kill('SIGKILL')), 3_600_000);
      const [out, err, code] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited]).finally(() => clearTimeout(timer));
      if (late) throw new TooLong('the import took too long');
      if (code) {
        const last = err.trim().split('\n').at(-1) || 'the import stopped';
        console.log('archive: beeper import failed:', last.slice(0, 300));
        if (code === 137 || p.signalCode === 'SIGKILL') throw new ImportFailed('the import ran out of memory'); // its scope's MemoryMax
        throw new ImportFailed(last.includes('no such table') || last.includes('not a database') ? "not Beeper's index.db" : 'the import stopped');
      }
      const report = pyLoadsFloats(out); // ints past 2^53 stay exact in the answer, as json.loads keeps them
      const r = isRecord(report) ? report : {};
      if (dryRun) {
        this.planned.set(folder, plannedBytes(r));
      } else this.forget(folder);
      return r;
    } finally {
      this.running = false;
    }
  }

  /** An upload left behind (a closed tab) goes after a day even when no one moves from Beeper again. */
  sweep() {
    setInterval(() => {
      try {
        this.prune();
      } catch (e) {
        console.log('archive: beeper uploads not pruned:', e instanceof Error ? e.message : e);
      }
    }, 3_600_000);
    this.prune();
  }
}
