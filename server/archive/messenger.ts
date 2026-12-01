// Messenger's encrypted-chat messages.zip into Weft, without contacting Meta (import_messenger.py before):
//
//   bun main.ts messenger ~/exports/messenger/messages.zip --dry-run
//   bun main.ts messenger ~/exports/messenger/messages.zip
//
// The original ZIP is never changed. A SQLite backup precedes each import; attachments are content-addressed, and
// repeated imports add no duplicate rows (ids are those import_messenger.py gave). Unmatched conversations are kept
// for the local text/SQLite copy, without guessing a Matrix room.
import { Database } from 'bun:sqlite';
import { existsSync, mkdirSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { guessType } from '../lib/mimetypes.ts';
import { byCodePoint, isRecord, pyIntValue, pyIsInt, pyLoads, pyLoadsFloats, PyOverflow, type PyInt } from '../lib/py.ts';
import { Zip, type ZipEntry } from '../lib/zip.ts';
import { open, write } from './db.ts';
import { backupBeside, bump, digest, norm, packed, pathSuffix, storeFile, type Counter } from './importing.ts';

/** What import_messenger.py raised for a refused export (its traceback's last line names it). */
export class ValueError extends Error {
  override name = 'ValueError';
}

type Json = Record<string, unknown>;
type Message = Json & { senderName: string; timestamp: number | PyInt };
type Thread = {
  zip: string; member: string; data: { threadName: string; participants: string[]; messages: Message[] }; identity: string;
  keys?: Set<string>; room?: string | null; chat?: string;
};
type Room = { room: string; name: string; times: Set<bigint> };
/** Python's // on ints. */
const floorDiv = (a: bigint, b: bigint) => (a % b !== 0n && a < 0n !== b < 0n ? a / b - 1n : a / b);

/** str(PurePosixPath(p)) and its parts. */
export function purePosix(p: string) {
  const root = p.startsWith('//') && !p.startsWith('///') ? '//' : p.startsWith('/') ? '/' : '';
  const parts = p.split('/').filter((x) => x && x !== '.');
  return { str: root + parts.join('/') || '.', parts: root ? [root, ...parts] : parts, absolute: Boolean(root) };
}

/** The attachment's path inside the ZIP, or null for Meta's "could not place it" marker; unsafe paths throw. */
export function mediaName(uri: string) {
  if (uri === 'Failed to download media') return null;
  const path = purePosix(uri);
  if (path.absolute || path.parts.includes('..') || uri.includes('\\') || uri.includes('\0')) throw new ValueError('Unsafe attachment path in export');
  if (!path.str.startsWith('media/') || path.parts.length < 2) throw new ValueError("Attachment must be inside the ZIP's media directory");
  return path.str;
}

const decode = (bytes: Uint8Array) => new TextDecoder('utf-8', { fatal: true }).decode(bytes);
// type(v) is int: no bool; an int past 2^53 stays exact (PyInt)
const isInt = (v: unknown): v is number | PyInt => typeof v !== 'boolean' && pyIsInt(v);
/** A message's millisecond time as a number, for matching rooms (exact up to 2^53, like every real one). */

export function readThreads(zips: string[]) {
  const threads: Thread[] = [];
  for (const source of zips) {
    const z = new Zip(source);
    try {
      const seen = new Set<string>();
      for (const e of z.entries) {
        const n = purePosix(e.name).str;
        if (seen.has(n)) throw new ValueError('Duplicate ZIP member names');
        seen.add(n);
      }
      for (const item of z.entries) {
        if (item.name.endsWith('/') || purePosix(item.name).parts.length !== 1 || !item.name.endsWith('.json')) continue;
        const data = pyLoadsFloats(decode(z.bytes(item))); // 1.0 stays 1.0, as Python keeps it, so a message's key is Python's
        if (!isRecord(data) || !['threadName', 'participants', 'messages'].every((k) => k in data)) throw new ValueError(`Not a Messenger secure-storage thread: ${item.name}`);
        const { participants: people, threadName: title, messages } = data;
        if (typeof title !== 'string' || !Array.isArray(people) || !people.length || !people.every((p) => typeof p === 'string')) {
          throw new ValueError('Invalid conversation title or participants');
        }
        if (!Array.isArray(messages)) throw new ValueError('Invalid messages list');
        for (const m of messages) {
          if (!isRecord(m) || typeof m.senderName !== 'string' || !isInt(m.timestamp) || pyIntValue(m.timestamp) < 0) throw new ValueError('Invalid message sender or millisecond timestamp');
          if (typeof (m.text ?? '') !== 'string' || !Array.isArray(m.media ?? [])) throw new ValueError('Invalid message text or media');
          if (typeof (m.isUnsent ?? false) !== 'boolean' || !Array.isArray(m.reactions ?? [])) throw new ValueError('Invalid removed-message flag or reactions');
          for (const a of (m.media ?? []) as unknown[]) {
            if (!isRecord(a) || typeof a.uri !== 'string') throw new ValueError('Invalid attachment URI');
            mediaName(a.uri);
          }
        }
        threads.push({ zip: source, member: item.name, data: data as Thread['data'], identity: digest([title, [...(people as string[])].sort(byCodePoint)]) });
      }
    } finally {
      z.close();
    }
  }
  if (!threads.length) throw new ValueError('No Messenger secure-storage JSON conversations found');
  return threads;
}

/** Each portal of the Messenger bridge: its room, normalized name and the milliseconds its messages were sent at. */
export function portals(path: string | null): Room[] {
  if (!path || !existsSync(path) || !statSync(path).isFile()) return [];
  const c = new Database(path, { readonly: true, safeIntegers: true });
  try {
    const rooms = new Map<string, Room>();
    for (const [room, name, ts] of c.query(`SELECT p.mxid, p.name, m.timestamp FROM portal p
        LEFT JOIN message m ON m.room_id=p.id AND m.room_receiver=p.receiver WHERE p.mxid IS NOT NULL`).values()) {
      const key = String(room);
      let entry = rooms.get(key);
      if (!entry) rooms.set(key, (entry = { room: key, name: norm(name === null ? '' : String(name)), times: new Set() }));
      // bridgev2 stores nanoseconds; older bridge databases may store milliseconds.
      if (ts !== null) { const t = BigInt(ts as bigint); entry.times.add(t > 10n ** 17n ? floorDiv(t, 1_000_000n) : t); }
    }
    return [...rooms.values()];
  } finally {
    c.close();
  }
}

const overlap = <T>(a: Set<T>, b: Set<T>) => {
  let n = 0;
  for (const x of a) if (b.has(x)) n++;
  return n;
};
/** sorted(pairs, key=score, reverse=True): stable, ties keep their order. */
const rank = <T>(xs: T[], score: (x: T) => number) => xs.map((x) => [score(x), x] as const).sort((a, b) => b[0] - a[0]);

export function chooseRoom(thread: Thread, rooms: Room[], owner: string, nameCounts: Counter): [string | null, string] {
  const data = thread.data;
  const names = new Set([norm(data.threadName)]);
  if (data.participants.length === 2) for (const p of data.participants) if (p !== owner) names.add(norm(p));
  const named = rooms.filter((r) => r.name && names.has(r.name));
  const times = new Set(data.messages.map((m) => BigInt(pyIntValue(m.timestamp)))); // exact, as Python compares ints
  const ranked = rank(rooms, (r) => overlap(r.times, times));
  if (ranked.length) {
    const [best, room] = ranked[0]!;
    const runner = ranked[1]?.[0] ?? 0;
    if (best >= 3 && best >= 2 * runner) return [room.room, 'timestamps'];
    if (best && runner === 0 && named.length === 1 && room === named[0] && nameCounts[room.name] === 1) return [room.room, 'name-and-timestamp'];
  }
  // Some older Messenger portals only retained whole seconds. Require several distinct shared seconds, a clear
  // winner, and a matching participant/title before using that precision.
  const seconds = new Set([...times].map((ts) => floorDiv(ts, 1000n)));
  const rounded = rank(rooms, (r) => overlap(new Set([...r.times].map((ts) => floorDiv(ts, 1000n))), seconds));
  if (rounded.length) {
    const [best, room] = rounded[0]!;
    const runner = rounded[1]?.[0] ?? 0;
    if (best >= 3 && best >= 2 * runner && named.includes(room)) return [room.room, 'rounded-timestamps'];
  }
  if (named.length === 1 && nameCounts[named[0]!.name] === 1) return [named[0]!.room, 'unique-name'];
  return [null, 'unmatched'];
}

/** Reactions can change between exports, but that does not create another message. */
export const messageKey = (m: Json) => digest(Object.fromEntries(Object.entries(m).filter(([k]) => k !== 'reactions')));

type Stored = { identity?: string; people?: Set<string>; room: string | null; keys: Set<string> };
const sameSet = (a: Set<string> | undefined, b: Set<string>) => a !== undefined && a.size === b.size && [...a].every((x) => b.has(x));
/** Descending by (score, chat), as Python's sorted(…, reverse=True) of those pairs. */
const desc = (a: [number, string], b: [number, string]) => b[0] - a[0] || byCodePoint(b[1], a[1]);
const minStr = (xs: string[]) => xs.reduce((a, b) => (byCodePoint(a, b) <= 0 ? a : b));

/** Persist chat IDs; titles, membership and a minimum hash are not immutable identifiers. The export omits native
 *  thread IDs. Reuse a saved chat by overlapping messages (or a unique native room); allocate one chat per thread per
 *  ZIP, even for indistinguishable conversations. Unknown disjoint conversations stay separate instead of being merged
 *  solely by a display name. */
export function assignChats(threads: Thread[], database: string) {
  const stored = new Map<string, Stored>();
  if (existsSync(database)) {
    const c = new Database(database, { readonly: true });
    try {
      if (c.query("SELECT 1 FROM sqlite_master WHERE name='messenger_export_threads'").get()) {
        for (const [chat, identity, people, room] of c.query(`SELECT t.chat,t.identity,t.participants,c.room
            FROM messenger_export_threads t JOIN chats c ON c.id=t.chat`).values()) {
          stored.set(String(chat), { identity: String(identity), people: new Set(pyLoads(String(people)) as string[]), room: room === null ? null : String(room), keys: new Set() });
        }
        for (const [chat, raw] of c.query(`SELECT m.chat,d.data FROM messenger_message_data d
            JOIN messages m ON m.id=d.message JOIN messenger_export_threads t ON t.chat=m.chat`).values()) {
          stored.get(String(chat))!.keys.add(messageKey(pyLoadsFloats(String(raw)) as Json));
        }
      }
    } finally {
      c.close();
    }
  }
  const batches = new Map<string, Thread[]>();
  for (const t of threads) {
    t.keys = new Set(t.data.messages.map(messageKey));
    batches.set(t.zip, [...(batches.get(t.zip) ?? []), t]);
  }
  for (const batch of batches.values()) {
    const used = new Set<string>();
    const roomCounts: Counter = {}, identityCounts: Counter = {};
    for (const t of batch) {
      if (t.room) bump(roomCounts, t.room);
      bump(identityCounts, t.identity);
    }
    // Resolve the strongest evidence first, before a new same-name thread can take its place.
    const strength = new Map(batch.map((t) => [t, Math.max(0, ...[...stored.values()].map((s) => overlap(t.keys!, s.keys)))]));
    batch.sort((a, b) => strength.get(b)! - strength.get(a)! || b.keys!.size - a.keys!.size || byCodePoint(a.member, b.member));
    for (const t of batch) {
      const people = new Set(t.data.participants);
      const candidates = new Map([...stored].filter(([chat, s]) => !used.has(chat) && !(t.room && s.room && t.room !== s.room)));
      const ranked = [...candidates].map(([chat, s]): [number, string] => [overlap(t.keys!, s.keys), chat]).sort(desc);
      let chat: string | null = null;
      if (ranked.length && ranked[0]![0]) {
        const [best, winner] = ranked[0]!;
        const runner = ranked[1]?.[0] ?? 0;
        const s = candidates.get(winner)!;
        const corroborated = s.identity === t.identity || sameSet(s.people, people) || best >= 2;
        if (corroborated && best > runner && best >= 2 * runner) chat = winner;
        else if (runner === best) {
          // Symmetric identical threads cannot be told apart, but must retain their count.
          const common = candidates.get(winner)!.keys;
          const identical = ranked.filter(([score, key]) => score === best && candidates.get(key)!.identity === t.identity
            && sameSet(candidates.get(key)!.keys, common) && [...common].every((k) => t.keys!.has(k))).map(([, key]) => key);
          if (identical.length === ranked.filter(([score]) => score === best).length) chat = minStr(identical);
        }
      }
      if (chat === null && t.room && roomCounts[t.room] === 1) {
        const native = [...candidates].filter(([, s]) => s.room === t.room).map(([key]) => key);
        if (native.length === 1) chat = native[0]!;
      }
      if (chat === null) {
        const empty = [...candidates].filter(([, s]) => s.identity === t.identity && (!s.keys.size || !t.keys!.size)).map(([key]) => key);
        if (empty.length === 1 && identityCounts[t.identity] === 1) chat = empty[0]!;
        else if (empty.length && !t.keys!.size && empty.every((key) => !candidates.get(key)!.keys.size)) chat = minStr(empty);
      }
      if (chat === null) {
        chat = `messenger-export:${crypto.randomUUID().replaceAll('-', '')}`;
        stored.set(chat, { keys: new Set(), room: null });
      }
      used.add(chat);
      const s = stored.get(chat)!;
      Object.assign(s, { identity: t.identity, people, room: t.room || s.room });
      for (const k of t.keys!) s.keys.add(k);
      t.chat = chat;
    }
  }
}

export function kind(uri: string): [string, string] {
  const mime = guessType(uri) || 'application/octet-stream';
  const category = mime.split('/')[0]!;
  return [['image', 'video', 'audio'].includes(category) ? category : 'file', mime];
}

const LABELS: Record<string, string> = { image: '[Fotka]', video: '[Video]', audio: '[Zvuková správa]', file: '[Súbor]' };
export function body(m: Json) {
  if (m.isUnsent) return '[Správa bola odstránená]';
  const parts = ((m.media ?? []) as Json[]).map((a) => (mediaName(String(a.uri)) === null ? '[Príloha v exporte chýba]' : LABELS[kind(String(a.uri))[0]]!));
  if (m.text) parts.push(String(m.text));
  return parts.join(' ') || '[Správa bez textu v exporte]';
}

export async function importMessenger(zips: string[], database: string, mediaRoot: string, bridgeDb: string | null = null, owner: string | null = null, dryRun = false) {
  const threads = readThreads(zips);
  const counts: Counter = {};
  for (const t of threads) for (const p of new Set(t.data.participants)) bump(counts, p);
  if (owner === null) {
    const ranking = Object.entries(counts).map(([p, n], i) => [p, n, i] as const).sort((a, b) => b[1] - a[1] || a[2] - b[2]);
    if (ranking.length > 1 && ranking[0]![1] === ranking[1]![1]) throw new ValueError('Owner is ambiguous; provide --owner with your name from the export');
    owner = ranking[0]![0];
  }
  if (!(owner in counts)) throw new ValueError('The supplied owner is not an export participant');
  const rooms = portals(bridgeDb);
  const names: Counter = {};
  for (const t of threads) {
    const d = t.data;
    const candidates = new Set([norm(d.threadName)]);
    if (d.participants.length === 2) for (const p of d.participants) if (p !== owner) candidates.add(norm(p));
    for (const n of candidates) bump(names, n);
  }
  const summary: Counter = {
    chats: threads.length, messages: threads.reduce((n, t) => n + t.data.messages.length, 0),
    empty_chats: threads.filter((t) => !t.data.messages.length).length, added_messages: 0, media_references: 0, missing_media: 0,
  };
  const knownMedia = new Map<string, { zip: string; name: string | null; member: ZipEntry | null }>(); // "zip\0name"
  const matchMethods: Counter = {};
  const membersOf = new Map<string, Map<string, ZipEntry>>();
  for (const t of threads) {
    let method: string;
    [t.room, method] = chooseRoom(t, rooms, owner, names);
    bump(matchMethods, method);
    let members = membersOf.get(t.zip);
    if (!members) {
      const z = new Zip(t.zip);
      z.close();
      membersOf.set(t.zip, (members = new Map(z.entries.map((e) => [purePosix(e.name).str, e]))));
    }
    for (const m of t.data.messages) {
      for (const a of (m.media ?? []) as Json[]) {
        bump(summary, 'media_references');
        const name = mediaName(String(a.uri));
        const member = name === null ? undefined : members.get(name);
        if (!member) bump(summary, 'missing_media');
        knownMedia.set(`${t.zip}\0${name}`, { zip: t.zip, name, member: member ?? null });
      }
    }
  }
  summary.matched_chats = threads.length - (matchMethods.unmatched ?? 0);
  summary.unmatched_chats = matchMethods.unmatched ?? 0;
  summary.media_files = [...knownMedia.values()].filter((k) => k.member).length;
  const result: Record<string, unknown> = { ...summary, match_methods: matchMethods, dry_run: dryRun };
  // Validate every available referenced file before even a backup or media directory is created. This also makes
  // --dry-run detect a damaged download without publishing orphaned attachments.
  for (const source of zips) {
    const z = new Zip(source);
    try {
      for (const k of knownMedia.values()) if (k.zip === source && k.member) for await (const _ of z.chunks(k.member));
    } finally {
      z.close();
    }
  }
  if (dryRun) return result;

  database = resolve(database);
  mediaRoot = resolve(mediaRoot);
  assignChats(threads, database);
  mkdirSync(join(database, '..'), { recursive: true, mode: 0o700 });
  const backup = backupBeside(database, 'messenger');
  if (backup) result.backup = backup;
  const saved = new Map<string, [string, number]>();
  mkdirSync(mediaRoot, { recursive: true, mode: 0o700 });
  for (const source of zips) {
    const z = new Zip(source);
    try {
      for (const [key, k] of knownMedia) {
        if (k.zip !== source || !k.member) continue;
        const [name, size] = await storeFile(z.chunks(k.member), join(mediaRoot, 'messenger'), pathSuffix(k.member.name));
        saved.set(key, [`messenger/${name}`, size]);
      }
    } finally {
      z.close();
    }
  }
  const c = open(database);
  try {
    c.exec(`
      CREATE TABLE IF NOT EXISTS messenger_message_data (message TEXT PRIMARY KEY, data TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS messenger_export_threads (chat TEXT PRIMARY KEY, identity TEXT NOT NULL, participants TEXT NOT NULL);`);
    let added = 0;
    write(c, () => {
      const chat = c.query(`INSERT INTO chats VALUES (?, 'messenger', ?, ?, 'messenger-export')
          ON CONFLICT(id) DO UPDATE SET title=excluded.title, room=COALESCE(excluded.room,chats.room)`);
      const thread = c.query(`INSERT INTO messenger_export_threads VALUES (?,?,?) ON CONFLICT(chat)
          DO UPDATE SET identity=excluded.identity, participants=excluded.participants`);
      const message = c.prepare('INSERT OR IGNORE INTO messages VALUES (?,?,?,?,?,?)');
      const data = c.query('INSERT INTO messenger_message_data VALUES (?,?) ON CONFLICT(message) DO UPDATE SET data=excluded.data');
      const media = c.query(`INSERT INTO message_media (message, position, path, kind, mime, bytes, original_uri)
          VALUES (?,?,?,?,?,?,?) ON CONFLICT(message,position) DO UPDATE SET path=excluded.path, bytes=excluded.bytes`);
      for (const t of threads) {
        const d = t.data, id = t.chat!;
        chat.run(id, d.threadName, t.room ?? null);
        thread.run(id, t.identity, packed([...d.participants].sort(byCodePoint)));
        const occurrences: Counter = {};
        for (const m of d.messages) {
          const signature = messageKey(m);
          bump(occurrences, signature);
          const mid = `${id}:${signature}:${occurrences[signature]}`;
          const ts = pyIntValue(m.timestamp);
          // sqlite3 binds only 64-bit ints: Python's import ends here and its transaction writes nothing
          if (BigInt(ts) > 2n ** 63n - 1n) throw new PyOverflow('Python int too large to convert to SQLite INTEGER');
          added += message.run(mid, id, ts, m.senderName, m.senderName === owner ? 1 : 0, body(m)).changes;
          data.run(mid, packed(m));
          for (const [position, a] of ((m.media ?? []) as Json[]).entries()) {
            const [path, size] = saved.get(`${t.zip}\0${mediaName(String(a.uri))}`) ?? [null, null];
            const [category, mime] = kind(String(a.uri));
            media.run(mid, position, path, category, mime, size, String(a.uri));
          }
        }
      }
    });
    result.added_messages = added;
    result.media_bytes = [...saved.values()].reduce((n, [, size]) => n + size, 0);
    return result;
  } finally {
    c.close();
  }
}
