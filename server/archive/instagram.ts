// Instagram's "Download your information" exports into the archive (archive.py's instagram and instagram-media before):
//
//   bun main.ts instagram ZIP...         every conversation and message, matched to the bridge's rooms, then the media
//   bun main.ts instagram-media ZIP...   only the attachments of messages the archive already has
//
// Only adds: earlier rows stay as they are, and a rerun adds nothing twice (message ids are those archive.py gave).
import { Database } from 'bun:sqlite';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { isRecord, pyFloorDiv, pyKind, pyLess, pyLoads, pyLoadsFloats, pyNum, pyNumKey, pySqlite, pyStr, PY_SPACE } from '../lib/py.ts';
import { Zip, type ZipEntry } from '../lib/zip.ts';
import { ADD_MEDIA } from './core.ts';
import { backupTo, write, type Row } from './db.ts';
import { storeFile, splitextSuffix } from './importing.ts';
import { strftime } from './local.ts';
import { probe } from './media.ts';

type Json = Record<string, unknown>;
type Log = (s: string) => void;
/** A message's timestamp_ms is kept as the export has it (pyLoadsFloats: an int past 2^53 exact, 1.0 a float). */
type Thread = { title: string; people: Set<string>; messages: Map<string, [unknown, string, string, [string, string][]]> };
export type Threads = Map<string, Thread>;

/** Meta writes UTF-8 bytes as if each were a Latin-1 character. */
export function fix(s: string) {
  if (![...s].every((ch) => ch.codePointAt(0)! <= 0xff)) return s;
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(Uint8Array.from(s, (ch) => ch.charCodeAt(0)));
  } catch {
    return s;
  }
}

const REACTION = new RegExp(`^(.+ )?(liked a message|reacted .{1,16} to your message)[${PY_SPACE}]*$`, 'isu');
const text = (v: unknown) => (v ? String(v) : '');
const count = (v: unknown) => (Array.isArray(v) ? v.length : isRecord(v) ? Object.keys(v).length : String(v).length);

export function igBody(m: Json) {
  if (m.is_unsent || REACTION.test(fix(text(m.content)))) return null;
  const parts: string[] = [];
  if (m.photos) parts.push(count(m.photos) === 1 ? '[Fotka]' : `[${count(m.photos)} fotky]`);
  if (m.videos) parts.push('[Video]');
  if (m.audio_files) parts.push('[Zvuková správa]');
  if (m.gifs) parts.push('[GIF]');
  if (m.files) parts.push('[Súbor]');
  if ('call_duration' in m) {
    const d = Number(m.call_duration);
    parts.push(`[Hovor ${Math.floor(d / 60)}:${String(((d % 60) + 60) % 60).padStart(2, '0')}]`);
  }
  let t = fix(text(m.content));
  const share = (m.share || {}) as Json;
  if (share.link && !t.includes(String(share.link))) t = `${t} ${share.link}`.replace(new RegExp(`^[${PY_SPACE}]+|[${PY_SPACE}]+$`, 'g'), '');
  if (t) parts.push(t);
  return parts.join(' ') || null;
}

type Portal = { room: string; name: string | null; secs: Set<string> }; // pyNumKey of each second

/** Each portal of a bridge: its room, name and the seconds its messages were sent at. */
export function bridgeRooms(spike: string, bridge: string): Portal[] {
  const c = new Database(join(spike, bridge, 'bridge.db'), { readonly: true, safeIntegers: true });
  try {
    const portals = new Map<string, Portal>();
    for (const [pid, mxid, name] of c.query('SELECT id, mxid, name FROM portal WHERE mxid IS NOT NULL').values()) {
      portals.set(String(pid), { room: String(mxid), name: name === null ? null : String(name), secs: new Set() });
    }
    for (const [pid, raw] of c.query('SELECT room_id, timestamp FROM message').values()) {
      const p = portals.get(String(pid));
      if (!p) continue;
      // ts // 1_000_000_000 if ts > 1e14 else ts // 1000: an INTEGER exact, a REAL a float (None or text: Python's TypeError)
      if (typeof raw !== 'bigint' && typeof raw !== 'number') throw new TypeError(`'>' not supported between instances of '${pyKind(raw)}' and 'float'`);
      const ts = raw;
      p.secs.add(pyNumKey(pyFloorDiv(ts, pyLess(1e14, ts) ? 1_000_000_000 : 1000)));
    }
    return [...portals.values()];
  } finally {
    c.close();
  }
}

const shared = (a: Set<string>, b: Set<string>) => {
  let n = 0;
  for (const x of a) if (b.has(x)) n++;
  return n;
};

/** The portal that shares the most send times with the thread; by name only when no message overlaps (a chat that
 *  started after the export): the group's title, or the other person of a one-to-one chat. */
export function matchRoom(portals: Portal[], title: string, people: Set<string>, secs: Set<string>) {
  const ranked = portals.map((p) => [shared(p.secs, secs), p] as const).sort((a, b) => b[0] - a[0]);
  const best = ranked[0]?.[0] ?? 0, runner = ranked[1]?.[0] ?? 0;
  // A few shared seconds can be chance: the winner needs them and twice as many as any other room.
  if (best && best >= Math.min(3, ranked[0]![1].secs.size) && best >= 2 * runner) return ranked[0]![1].room;
  const named = portals.filter((p) => p.name && (p.name === title || (people.size === 2 && people.has(p.name))));
  return named.length === 1 ? named[0]!.room : null;
}

const IG_MEDIA = [['photos', 'image'], ['videos', 'video'], ['gifs', 'image'], ['audio_files', 'audio'], ['files', 'file']] as const;
const THREAD = /\/messages\/((?:inbox|message_requests)\/[^/]+)\/message_\p{Nd}+\.json$/u;

const jsonOf = (bytes: Uint8Array) => pyLoads(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
const jsonExact = (bytes: Uint8Array) => pyLoadsFloats(new TextDecoder('utf-8', { fatal: true }).decode(bytes));

/** Python's KeyError: msg['timestamp_ms'] of a message without one. */
export class KeyError extends Error {
  override name = 'KeyError';
  constructor(key: string) {
    super(`'${key}'`);
  }
}

/** Every conversation in Instagram's exports: title, people and messages by key, each with its attachments. */
export function igThreads(zips: string[]): Threads {
  const threads: Threads = new Map();
  for (const path of zips) {
    const zf = new Zip(path);
    try {
      const byName = new Map(zf.entries.map((e) => [e.name, e])); // ZipFile.open(name): the last of that name
      for (const { name } of zf.entries) {
        const m = THREAD.exec(name);
        if (!m) continue;
        const bytes = zf.bytes(byName.get(name)!);
        const d = jsonOf(bytes) as Json;
        // timestamp_ms as Python read it (an int past 2^53 exactly, 1.0 a float): the rest stays as pyLoads reads it
        const exact = jsonExact(bytes);
        let t = threads.get(m[1]!);
        if (!t) threads.set(m[1]!, (t = { title: '', people: new Set(), messages: new Map() }));
        t.title = fix(text(d.title));
        for (const p of (d.participants ?? []) as Json[]) t.people.add(fix(String(p.name)));
        for (const [i, msg] of ((d.messages ?? []) as Json[]).entries()) {
          const body = igBody(msg);
          if (body === null) continue;
          const sender = fix(text(msg.sender_name));
          if (!('timestamp_ms' in msg)) throw new KeyError('timestamp_ms');
          const ts = ((exact as Json).messages as Json[])[i]!.timestamp_ms;
          const key = createHash('sha1').update(`${pyStr(ts)}|${sender}|${body}`).digest('hex').slice(0, 16);
          const files: [string, string][] = [];
          for (const [field, kind] of IG_MEDIA) {
            for (const a of (msg[field] || []) as unknown[]) if (isRecord(a) && a.uri) files.push([kind, String(a.uri)]);
          }
          t.messages.set(key, [ts, sender, body, files]);
        }
      }
    } finally {
      zf.close();
    }
  }
  return threads;
}

export type Where = { db: Database; dbPath: string; media: string; spike: string };

export async function importInstagram(w: Where, zips: string[], log: Log = console.log) {
  const threads = igThreads(zips);
  const people = new Map<string, number>();
  for (const t of threads.values()) for (const p of t.people) people.set(p, (people.get(p) ?? 0) + 1);
  const owner = [...people].reduce((a, b) => (b[1] > a[1] ? b : a))[0];
  const portals = bridgeRooms(w.spike, 'instagram');
  const c = w.db;
  let matched = 0;
  write(c, () => {
    const chat = c.query(`INSERT INTO chats VALUES (?, 'instagram', ?, ?, 'instagram-export') ON CONFLICT (id) DO UPDATE SET
        title=excluded.title, room=COALESCE(excluded.room, chats.room)`);
    const message = c.query('INSERT OR IGNORE INTO messages VALUES (?,?,?,?,?,?)');
    for (const [path, t] of threads) {
      const secs = new Set([...t.messages.values()].map(([ts]) => pyNumKey(pyFloorDiv(pyNum(ts, '//', true), 1000))));
      const room = matchRoom(portals, t.title, t.people, secs);
      if (room !== null) matched++;
      const id = `instagram:${path}`;
      chat.run(id, t.title, room);
      // an int past 64 bits is sqlite3's OverflowError: the import ends and its transaction writes nothing
      for (const [k, [ts, s, b]] of t.messages) message.run(`ig:${path}:${k}`, id, pySqlite(pyNum(ts)), s, s === owner ? 1 : 0, b);
    }
  });
  log(`instagram: ${threads.size} conversations (${matched} with a room in Weft), ${[...threads.values()].reduce((n, t) => n + t.messages.size, 0)} messages`);
  await importInstagramMedia(w, zips, threads, log);
}

/** The attachments of the Instagram messages archive.db has, into ./media/instagram. Only adds: messages, chats and
 *  earlier rows stay as they are, and a rerun adds nothing twice. */
export async function importInstagramMedia(w: Where, zips: string[], threads: Threads | null = null, log: Log = console.log) {
  threads ??= igThreads(zips);
  const members = new Map<string, string>();
  for (const z of zips) {
    const zf = new Zip(z);
    zf.close();
    for (const e of zf.entries) if (!members.has(e.name)) members.set(e.name, z);
  }
  const c = w.db;
  const want: [string, number, string, string][] = [];
  for (const [path, t] of threads) {
    for (const [k, [, , , files]] of t.messages) files.forEach(([kind, uri], i) => want.push([`ig:${path}:${k}`, i, kind, uri]));
  }
  const have = new Set(c.query("SELECT id FROM messages WHERE id LIKE 'ig:%'").values().map((r) => String(r[0])));
  const done = new Set(c.query("SELECT message, position FROM message_media WHERE message LIKE 'ig:%'").values().map((r) => `${r[0]}\0${r[1]}`));
  const todo = want.filter(([m, p]) => have.has(m) && !done.has(`${m}\0${p}`));
  log(`instagram media: ${want.length} attachments, ${want.filter(([m]) => have.has(m)).length} of messages in the archive, ${todo.length} new`);
  if (!todo.length) return { references: want.length, added: 0 };
  const dest = `${w.dbPath}.bak-${strftime('%Y%m%d-%H%M%S', Date.now())}-instagram-media`;
  backupTo(w.dbPath, dest);
  log(`instagram media: backup ${dest}`);
  const zfs = new Map(zips.map((z) => [z, new Zip(z)]));
  const saved = new Map<string, [string, number, string, number | null, number | null, number | null] | null>();
  try {
    let rows: Row[] = [];
    const flush = () => {
      const batch = rows;
      rows = [];
      write(c, () => {
        const add = c.query(ADD_MEDIA);
        for (const r of batch) add.run(...r);
      });
    };
    for (const [n, [msg, pos, kind, uri]] of todo.entries()) {
      if (!saved.has(uri)) {
        saved.set(uri, null);
        const z = members.get(uri);
        if (z !== undefined) {
          const zf = zfs.get(z)!;
          const entry = zf.entries.findLast((e: ZipEntry) => e.name === uri)!;
          const [name, size] = await storeFile(zf.chunks(entry), join(w.media, 'instagram'), splitextSuffix(uri));
          const rel = `instagram/${name}`;
          saved.set(uri, [rel, size, ...(await probe(w.media, rel, kind))]);
        }
      }
      const got = saved.get(uri)!;
      rows.push([msg, pos, got && got[0], kind, got ? got[2] : 'application/octet-stream', got && got[1], uri, got && got[3], got && got[4], got && got[5], null]);
      if (n % 500 === 499) {
        flush();
        log(`instagram media: ${n + 1}/${todo.length}`);
      }
    }
    flush();
  } finally {
    for (const zf of zfs.values()) zf.close();
  }
  const missing = [...saved.values()].filter((v) => v === null).length;
  log(`instagram media: ${todo.length} rows, ${saved.size - missing} files, ${missing} not in the export`);
  return { references: want.length, added: todo.length, files: saved.size - missing, missing };
}
