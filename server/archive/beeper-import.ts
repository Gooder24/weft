// A Beeper Desktop user's chat history into Weft's archive, without contacting Beeper or any network (import_beeper.py
// before; the same ids, so an earlier import is never repeated):
//
//   bun main.ts beeper ~/imports/BeeperTexts --dry-run
//   bun main.ts beeper ~/imports/BeeperTexts --media
//
// The source is a copy of Beeper Desktop's data folder (~/.config/BeeperTexts on Linux, %APPDATA%/BeeperTexts on
// Windows, ~/Library/Application Support/BeeperTexts on macOS) taken while Beeper is closed; only its index.db and,
// with --media, media/local.beeper.com/ are read. Nothing in the copy is changed.
//
// A Beeper chat of a network Weft bridges lands in the live Weft room of the same chat: both use mautrix bridges, so
// Beeper's m.bridge channel id and receiver are the bridge's portal key. A chat Weft has no room for joins the archive
// chat that already holds its messages (an earlier export), else it gets its own read-only archive view, which keeps
// networks Weft does not bridge (Telegram, Signal, SMS) readable. A message the same Weft chat already has (within
// 3 s, same text) is never added twice. Each real import backs up archive.db first; a repeat adds nothing.
import { Database } from 'bun:sqlite';
import { arrayRows } from '../lib/sqlite.ts';
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { guessExtension, guessType, splitext } from '../lib/mimetypes.ts';
import { byCodePoint, isRecord, pyDumps, pyFloorDiv, pyIntValue, pyIsInt, pyLoads, pyLoadsFloats, pyNumKey, pySqlNum, pySub, PY_SPACE, type PyV } from '../lib/py.ts';
import { open, write, type Row } from './db.ts';
import { OVERHEAD } from './estimate.ts';
import { backupBeside, bump, digest, fileChunks, isFile, norm, packed, storeFile, type Counter } from './importing.ts';

type Json = Record<string, unknown>;
type Val = string | number | bigint | null | Uint8Array;

/** Beeper's bridge protocol id → Weft's network name and its bridge folder in ~/matrix-spike. */
const NETWORKS: Record<string, [string, string]> = {
  facebookgo: ['messenger', 'messenger'], facebook: ['messenger', 'messenger'], instagramgo: ['instagram', 'instagram'],
  instagram: ['instagram', 'instagram'], whatsapp: ['whatsapp', 'whatsapp'], discordgo: ['discord', 'discord'], discord: ['discord', 'discord'],
};
const SKIP = new Set(['REACTION', 'MEMBERSHIP', 'HIDDEN']);
const SAFE_ID = /^[A-Za-z0-9_-][A-Za-z0-9._-]{0,199}$/; // a cached file's name that is safe as a path
const BATCH = 2000; // messages per write transaction: the archive service keeps writing in between
const LABELS: Record<string, string> = {
  IMAGE: '[Fotka]', VIDEO: '[Video]', VOICE: '[Zvuková správa]', AUDIO: '[Zvuk]', FILE: '[Súbor]', STICKER: '[Nálepka]', POLL: '[Anketa]',
};
const has = (o: object, k: string) => Object.hasOwn(o, k);

/** d[key] when it is an object, else an empty one: Beeper's JSON is read without trusting its shape. */
const obj = (d: Json, key: string): Json => (isRecord(d[key]) ? (d[key] as Json) : {});
const string = (d: Json, key: string) => (typeof d[key] === 'string' ? (d[key] as string) : '');
/** isinstance(v, int) and lo <= v < hi, exactly, of a JSON value (pyLoadsFloats). */
const intIn = (v: unknown, lo: number, hi: number) => pyIsInt(v) && pyIntValue(v) >= lo && pyIntValue(v) < hi;

function networkOf(bridge: Json): [string, string | null] {
  const proto = string(obj(bridge, 'protocol'), 'id');
  if (has(NETWORKS, proto)) return NETWORKS[proto]!;
  return [proto || 'beeper', null];
}

/** folder → "channel\0receiver" → room, from Weft's own bridges; a missing bridge has none. */
function portals(spike: string) {
  const out = new Map<string, Map<string, string>>();
  for (const folder of new Set(Object.values(NETWORKS).map(([, f]) => f))) {
    const path = resolve(spike, folder, 'bridge.db');
    if (!existsSync(path)) continue;
    const c = new Database(path, { readonly: true });
    try {
      const q = folder === 'discord' ? 'SELECT dcid, receiver, mxid FROM portal' : 'SELECT id, receiver, mxid FROM portal';
      const known = new Map<string, string>();
      for (const [i, r, m] of c.query(q).values()) if (m) known.set(`${i}\0${r || ''}`, String(m));
      out.set(folder, known);
    } finally {
      c.close();
    }
  }
  return out;
}

/** The Weft room of the same chat: the bridge's portal for this channel and this account, or the channel's portal
 *  shared by every account (a group, a Discord server channel). */
function liveRoom(ports: Map<string, Map<string, string>>, folder: string | null, channel: Json) {
  if (!folder || !ports.has(folder) || !channel.id) return null;
  const known = ports.get(folder)!;
  const cid = pyStrOf(channel.id), receiver = channel['fi.mau.receiver'] ? pyStrOf(channel['fi.mau.receiver']) : '';
  return known.get(`${cid}\0${receiver}`) || known.get(`${cid}\0`) || null;
}
const pyStrOf = (v: unknown) => (typeof v === 'string' ? v : typeof v === 'boolean' ? (v ? 'True' : 'False') : pyDumps(v, null));

function body(type: string, message: Json) {
  const text = string(message, 'text');
  const label = LABELS[type];
  if (type === 'STICKER' || !label) return text || label || '[Správa]';
  return `${label} ${text}`.replace(new RegExp(`^[${PY_SPACE}]+|[${PY_SPACE}]+$`, 'g'), '');
}

const LABEL = /^\[[^\]]{3,}\]/u; // an attachment's label: "[Fotka]", "[Hlasová správa] …", not "[x] hotovo"
// A bridge's text for a file is its name: a known file type, not an address, a time or a dotted word.
const FILE_NAME = new RegExp(`^[^${PY_SPACE}/:]+\\.(jpe?g|png|gif|webp|heic|bmp|mp4|mov|webm|mkv|m4a|aac|ogg|oga|opus|mp3|wav|pdf`
  + '|docx?|xlsx?|pptx?|odt|ods|zip|rar|7z|txt|csv|apk)$', 'u');
const len = (s: string) => [...s].length;
/** ts // 1000 + d as a key of the seconds maps: exact for ints past 2^53, a REAL's second equal to the same int's. */
export const secKey = (ts: PyV, d = 0) => {
  const sec = pyFloorDiv(ts, 1000);
  return pyNumKey(typeof sec === 'bigint' ? sec + BigInt(d) : sec + d);
};

/** Whether the room already has this message. Bridges stamp the same message up to a few seconds apart, a reply or
 *  edit may carry extra text, and an attachment is a file name in one and a label in the other. */
export function sameMessage(have: Map<string, string[]>, ts: bigint, text: string, media: boolean) {
  const x = norm(text);
  for (const d of [0, -1, 1, -2, 2, -3, 3]) {
    for (const h of have.get(secKey(ts, d)) ?? []) {
      if (h === x) return true;
      const short = len(x) < len(h) ? x : h;
      if (len(short) >= 8 && (h.includes(x) || x.includes(h))) return true;
      if (media && (LABEL.test(h) || FILE_NAME.test(h))) return true;
    }
  }
  return false;
}

/** A string without the key of an encrypted file it carries: cut where its query or the key's name begins. */
export function cutKey(x: string) {
  const low = x.toLowerCase();
  const at = low.indexOf('encryptedfileinfo');
  if (at < 0) return x;
  return x.slice(0, Math.min(...['?', '#', '&', ';', '%3f'].map((c) => low.indexOf(c)).filter((i) => i >= 0 && i < at), at));
}

/** Beeper's message JSON without the keys of encrypted files: every string that carries one loses it (a media address
 *  keeps the part before "?"), and so does every object that is one (Matrix's EncryptedFile: a JSON web key "k", "iv",
 *  "hashes"); a message that is no JSON is not kept at all. */
export function scrub(raw: unknown) {
  const secret = (k: string, v: unknown) => k.toLowerCase().includes('encryptedfileinfo') || (isRecord(v) && ('k' in v || 'iv' in v || 'kty' in v));
  const clean = (x: unknown): unknown => {
    if (isRecord(x)) return Object.fromEntries(Object.entries(x).filter(([k, v]) => !secret(k, v) && k !== 'iv' && k !== 'hashes').map(([k, v]) => [k, clean(v)]));
    if (Array.isArray(x)) return x.filter((v) => !secret('', v)).map(clean);
    if (typeof x === 'string') return cutKey(x);
    return x;
  };
  if (typeof raw !== 'string') return '{}';
  try {
    return pyDumps(clean(pyLoadsFloats(raw)), null);
  } catch {
    return '{}';
  }
}

/** The bare id of a Beeper media address: the cache keeps the decrypted file under it. */
export const fileId = (a: Json) => cutKey(String(a.srcURL)).split(/[?#&;]/)[0]!.split('/').at(-1)!;

/** A JSON column of Beeper's as an object; anything else (NULL, broken, a list) as an empty one. `floats`: numbers as
 *  pyLoadsFloats reads them, so an int check is Python's. */
function asObject(raw: unknown, floats = false): Json {
  if (typeof raw !== 'string') return {};
  try {
    const x = floats ? pyLoadsFloats(raw) : pyLoads(raw);
    return isRecord(x) ? x : {};
  } catch {
    return {};
  }
}

function readBeeper(folder: string) {
  const index = join(folder, 'index.db');
  if (!existsSync(index)) throw new Error(`${index} is missing: copy Beeper's whole data folder`);
  // ints as bigint, as Python's sqlite3 reads them: a timestamp past 2^53 stays exact (every other value is a string)
  return new Database(resolve(index), { readonly: true, safeIntegers: true });
}

type Archive = {
  chatRoom: Map<string, string>; byRoom: Map<string, Map<string, string[]>>; exact: Map<string, string>; floor: Map<string, number | bigint>;
  unlinked: Set<string>; native: Set<string>; noFile: Set<string>; joined: Map<string, string>; imported: Set<string>;
};
const exactKey = (net: unknown, sec: string, t: string) => `${net === null ? '\u0000None' : String(net)}\0${sec}\0${t}`;

/** What the archive holds: each chat's room, each room's messages by second, live rooms' floors, exports' exact texts
 *  by network and second (to find which export a Beeper chat continues), and unlinked chats. */
function readArchive(database: string): Archive {
  const out: Archive = {
    chatRoom: new Map(), byRoom: new Map(), exact: new Map(), floor: new Map(), unlinked: new Set(), native: new Set(),
    noFile: new Set(), joined: new Map(), imported: new Set(),
  };
  const path = resolve(database);
  if (!existsSync(path)) return out;
  const a = new Database(path, { readonly: true, safeIntegers: true }); // m.ts exactly, as sqlite3 reads it
  try {
    const table = (name: string) => Boolean(a.query('SELECT 1 FROM sqlite_master WHERE name = ?').get(name));
    if (!table('chats')) return out;
    for (const [cid, room, source] of a.query("SELECT id, COALESCE(room, 'archive:' || id), source FROM chats").values()) {
      out.chatRoom.set(String(cid), String(room));
      if (source === 'matrix' || source === 'bridge') out.native.add(String(cid));
    }
    // Beeper's own rows are matched by id (imported): compared by text and time, an import stopped after some batches
    // would take the rest of a burst (photos a second apart, the same short text twice) for duplicates.
    for (const [net, chat, ts, text] of arrayRows<Val[]>(a.query(`SELECT c.network, m.chat, m.ts, m.body FROM messages m JOIN chats c ON c.id = m.chat
        WHERE m.id NOT LIKE 'beeper:%'`))) {
      const t = norm(String(text)), room = out.chatRoom.get(String(chat))!, sec = secKey(pySqlNum(ts, '//', true));
      let secs = out.byRoom.get(room);
      if (!secs) out.byRoom.set(room, (secs = new Map()));
      const list = secs.get(sec);
      if (list) list.push(t);
      else secs.set(sec, [t]);
      if (!out.native.has(String(chat))) {
        const k = exactKey(net, sec, t);
        if (!out.exact.has(k)) out.exact.set(k, String(chat));
      }
    }
    // A live room's first message on the homeserver or among its bridge's pages: the archive shows an import in a
    // live room only below it (room_stats, export_caps).
    for (const [room, ts] of a.query(`SELECT c.room, min(m.ts) FROM messages m JOIN chats c ON c.id = m.chat
        WHERE c.source IN ('matrix', 'bridge') AND c.room IS NOT NULL GROUP BY c.room`).values()) out.floor.set(String(room), pySqlNum(ts, '-', true)); // REAL a float, as sqlite3 reads it
    if (table('unlinked')) for (const [x] of a.query('SELECT chat FROM unlinked').values()) out.unlinked.add(String(x));
    for (const [x] of a.query("SELECT id FROM messages WHERE id LIKE 'beeper:%'").values()) out.imported.add(String(x));
    // Beeper messages imported earlier whose file was not copied (no --media then, or not in the cache yet).
    if (table('message_media')) {
      for (const [m, p] of a.query("SELECT message, position FROM message_media WHERE message LIKE 'beeper:%' AND path IS NULL").values()) out.noFile.add(`${m}\0${p}`);
    }
    if (table('joined')) for (const [x, y] of a.query('SELECT chat, target FROM joined').values()) out.joined.set(String(x), String(y));
  } finally {
    a.close();
  }
  return out;
}

/** The export chat that already holds most of these messages (same network, text and second, within 3 s), or null. */
function continues(arch: Archive, net: string, msgs: [bigint, string][]) {
  const votes = new Map<string, number>();
  for (const [ts, text] of msgs) {
    for (const d of [0, -1, 1, -2, 2, -3, 3]) {
      const hit = arch.exact.get(exactKey(net, secKey(ts, d), text));
      if (hit) {
        votes.set(hit, (votes.get(hit) ?? 0) + 1);
        break;
      }
    }
  }
  let best: [string, number] | null = null;
  for (const v of votes) if (!best || v[1] > best[1]) best = v;
  return best && best[1] >= 3 && best[1] * 2 >= msgs.length ? best[0] : null;
}

type Msg = { id: string; chat: string; ts: bigint; sender: string; me: number; body: string; raw: string; media: Json[]; need?: Set<number> };
type ChatRow = [string, string, string, string, unknown, string, string | null];

/** Everything an import would do, as rows to write and counts to show, without writing. */
export function plan(source: string, database: string, spike: string) {
  const ports = portals(spike);
  const arch = readArchive(database);
  const stats = new Map<string, Counter>();
  const chats: ChatRow[] = [], messages: Msg[] = [], fill: Msg[] = [], state: Counter = {};
  const cache = join(source, 'media', 'local.beeper.com');
  const planned = new Set<string>(), oldest = new Map<string, bigint>(), wanted = new Map<string, unknown>();
  const want = (row: Msg, positions: Set<number> | null = null) => {
    row.media.forEach((a, i) => {
      if (!Object.keys(a).length || (positions !== null && !positions.has(i))) return;
      const fid = fileId(a);
      if (!SAFE_ID.test(fid)) return;
      const stated = a.fileSize;
      wanted.set(fid, intIn(stated, 0, 2 ** 62) ? stated : null);
    });
  };
  const b = readBeeper(source);
  let accounts: Set<unknown>;
  try {
    accounts = new Set(b.query('SELECT threadID, accountID FROM threads').values().map((r) => r[1]));
    const names = new Map<string, unknown>();
    for (const [room, id, full, nick] of b.query('SELECT room_id, id, full_name, nickname FROM participants').values()) names.set(`${room}\0${id}`, full || nick);
    for (const t of b.query(`SELECT threadID, accountID, thread FROM threads WHERE COALESCE(room_type,'') NOT IN
        ('m.space','com.beeper.reminders','com.beeper.removed_messages','com.beeper.transcriptions')`).all() as Record<string, Val>[]) {
      const thread = asObject(t.thread);
      const extra = obj(thread, 'extra');
      const bridge = obj(extra, 'bridge');
      const [net, folder] = networkOf(bridge);
      const channel = obj(bridge, 'channel');
      let s = stats.get(net);
      if (!s) stats.set(net, (s = {}));
      bump(s, 'chats');
      const tags = obj(extra, 'tags');
      if (has(tags, 'm.lowpriority') && tags['m.lowpriority'] !== null) bump(state, 'low_priority');
      if (truthy(thread.reminder)) bump(state, 'reminders');
      if (truthy(extra.isArchivedUpto)) bump(state, 'archived');
      if (truthy(thread.isPinned)) bump(state, 'pinned');
      const chat = `beeper:${net}:${digest([t.accountID, truthy(channel.id) ? channel.id : t.threadID])}`;
      const rows: [Record<string, Val>, Json, string][] = [];
      const listed = b.query('SELECT * FROM mx_room_messages WHERE roomID = ? AND isDeleted = 0 ORDER BY timestamp, id');
      for (const m of listed.all(t.threadID ?? null) as Record<string, Val>[]) {
        // isinstance(m["timestamp"], int) and m["timestamp"] > 0: an INTEGER, exact; a REAL is skipped
        if (SKIP.has(String(m.type)) || typeof m.timestamp !== 'bigint' || m.timestamp <= 0n) continue;
        const msg = asObject(m.message, true);
        rows.push([m, msg, body(String(m.type), msg)]);
      }
      bump(s, 'messages', rows.length);
      // Where the chat goes, decided before any message is compared: duplicates are looked for only there.
      let joins: string | null = null;
      let room: string;
      const live = arch.chatRoom.has(chat) || arch.unlinked.has(chat) ? null : liveRoom(ports, folder, channel);
      if (arch.chatRoom.has(chat)) room = arch.chatRoom.get(chat)!; // an earlier import placed it: keep that
      else if (live) {
        room = live;
        bump(s, 'linked_to_live_room');
      } else if ((joins = continues(arch, net, rows.map(([m, , text]) => [m.timestamp as bigint, norm(text)])))) {
        room = arch.chatRoom.get(joins)!;
        bump(s, 'beside_earlier_export');
        // An export joined into another one: the Beeper chat joins where that one did (join_chat's root), so it
        // follows that one's link and unlink too.
        const seen = new Set([joins]);
        while (arch.joined.has(joins!) && !seen.has(arch.joined.get(joins!)!)) {
          joins = arch.joined.get(joins!)!;
          seen.add(joins);
        }
        if (!arch.joined.has(joins!) && room.startsWith('archive:')) joins = room.slice('archive:'.length);
      } else {
        room = `archive:${chat}`;
        bump(s, 'own_view');
      }
      const have = arch.byRoom.get(room) ?? new Map<string, string[]>();
      let fresh: Msg[] = [];
      for (const [m, msg, text] of rows) {
        const me = m.isSentByMe ? 1 : 0;
        const sender = me ? 'Ja' : String(names.get(`${t.threadID}\0${m.senderContactID}`) || m.senderContactID || '?');
        const attachments = Array.isArray(msg.attachments) ? (msg.attachments as unknown[]) : [];
        const row: Msg = {
          id: `beeper:${digest([t.accountID, t.threadID, m.eventID || `row ${m.id}`])}`, chat, ts: m.timestamp as bigint, sender, me, body: text,
          raw: scrub(m.message), media: attachments.map((a) => (isRecord(a) && typeof a.srcURL === 'string' ? a : {})),
        };
        // Imported before (also if Beeper's copy was edited since), or the same event twice in Beeper's.
        if (arch.imported.has(row.id) || planned.has(row.id) || sameMessage(have, row.ts, text, has(LABELS, String(m.type)))) {
          bump(s, 'already_in_weft');
          // Imported before without its file, and Beeper's cache has it now: --media fills it in.
          const missing = new Set(row.media.flatMap((a, i) => (arch.noFile.has(`${row.id}\0${i}`) && Object.keys(a).length ? [i] : [])));
          want(row, missing);
          const need = new Set([...missing].filter((i) => isFile(join(cache, fileId(row.media[i]!)))));
          if (need.size) {
            fill.push({ ...row, need });
            bump(s, 'files_to_fill', need.size);
          }
          continue;
        }
        fresh.push(row);
        planned.add(row.id);
      }
      if (arch.floor.has(room)) {
        // Weft's own history of the room covers this time: an import there would never show. A few seconds of
        // margin: Beeper may keep the room's first message rounded to the second.
        const floor = pySub(arch.floor.get(room)!, 3000n); // JS compares it with a bigint exactly
        bump(s, 'inside_weft_history', fresh.filter((r) => r.ts >= floor).length);
        fresh = fresh.filter((r) => r.ts < floor);
        bump(s, 'older_than_weft', fresh.length);
      }
      bump(s, 'new', fresh.length);
      for (const r of fresh) want(r);
      bump(s, 'media', fresh.reduce((n, r) => n + r.media.filter((a) => Object.keys(a).length).length, 0));
      // What the new rows take in archive.db, counted as estimate does (its OVERHEAD is indexes and search).
      const enc = new TextEncoder();
      bump(s, 'archive_bytes', fresh.reduce((n, r) => n + OVERHEAD + enc.encode(r.body).length + enc.encode(r.raw).length, 0));
      if (fresh.length) {
        const old = oldest.get(net) ?? fresh[0]!.ts;
        oldest.set(net, fresh[0]!.ts < old ? fresh[0]!.ts : old);
        chats.push([chat, net, string(thread, 'title'), room, t.accountID, packed(channel), joins]);
      }
      messages.push(...fresh);
    }
  } finally {
    b.close();
  }
  return {
    chats, messages, fill,
    report: {
      networks: Object.fromEntries([...stats].sort(([a], [b2]) => byCodePoint(a, b2)).map(([k, v]) => [k, { ...v, ...(oldest.has(k) ? { oldest: oldest.get(k) } : {}) }])),
      inbox_state: state,
      // Beeper's cached files these messages show, by id with the size Beeper states (or null): Weft sends only these
      // from the data folder's media/local.beeper.com/.
      media_wanted: [...wanted].sort(([a], [b2]) => byCodePoint(a, b2)),
      account_count: accounts.size,
    } as Record<string, unknown>,
  };
}
const truthy = (v: unknown) => (Array.isArray(v) ? v.length > 0 : isRecord(v) ? Object.keys(v).length > 0 : Boolean(v));

/** Copy one Beeper media file content-addressed into the archive's media folder; never move the source. */
async function storeMedia(src: string, folder: string, ext: string): Promise<[string, number]> {
  const [name, size] = await storeFile(fileChunks(src), folder, ext, false);
  return [`beeper/${name}`, size];
}

export async function importBeeper(source: string, database: string, spike: string, mediaRoot: string | null = null, dryRun = false) {
  const p = plan(source, database, spike);
  const report = p.report;
  if (dryRun || !(p.messages.length || (mediaRoot && p.fill.length))) {
    if (dryRun) report.dry_run = true;
    else report.added_messages = 0;
    return report; // nothing to write: no backup either
  }
  database = resolve(database);
  const backup = backupBeside(database, 'beeper');
  const c = open(database);
  const files = join(source, 'media', 'local.beeper.com');
  let added = 0, copied = 0, copiedBytes = 0;
  try {
    c.exec(`CREATE TABLE IF NOT EXISTS beeper_chats (chat TEXT PRIMARY KEY, account TEXT NOT NULL, channel TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS beeper_data (message TEXT PRIMARY KEY, raw TEXT NOT NULL);`);
    write(c, () => {
      for (const [chat, net, title, room, account, channel, joins] of p.chats) {
        // An existing chat keeps its room (a link, a join or an unlink Karchi made since).
        const fresh = c.query("INSERT INTO chats VALUES (?,?,?,?, 'beeper') ON CONFLICT(id) DO UPDATE SET title=excluded.title").run(chat, net, title, room).changes
          && !c.query('SELECT 1 FROM joined WHERE chat = ?').get(chat);
        // Beside an export it is joined to it, as join_chat does: it follows the export's link and unlink.
        if (joins && fresh) {
          c.query('INSERT OR IGNORE INTO joined (chat, target) VALUES (?, ?)').run(chat, joins);
          // An export that never had a room gets its own, as join_chat gives it: one conversation, not two.
          c.query('UPDATE chats SET room = ? WHERE id = ? AND room IS NULL').run(`archive:${joins}`, joins);
        }
        c.query('INSERT OR IGNORE INTO beeper_chats VALUES (?,?,?)').run(chat, account as string, channel);
      }
    });
    const rows = [...p.messages, ...(mediaRoot ? p.fill : [])];
    // Batches, each its own transaction, so the archive service's writes never wait for the whole import; an import
    // that stops midway is finished by the next one (ids are kept, files without a copy are filled in).
    for (let start = 0; start < rows.length; start += BATCH) {
      const batch = rows.slice(start, start + BATCH), media: Row[] = [];
      for (const m of batch) {
        for (const [position, a] of m.media.entries()) {
          if (!Object.keys(a).length || (m.need && !m.need.has(position))) continue; // no file, or one copied already
          let path: string | null = null, size: number | null = null;
          const name = cutKey(string(a, 'fileName'));
          // Beeper Cloud media carry their key after "?": the cache keeps the decrypted file under the bare id.
          const local = join(files, fileId(a));
          const mime = (typeof a.mimeType === 'string' && a.mimeType) || guessType(name) || 'application/octet-stream';
          if (mediaRoot && isFile(local)) { // copied before the transaction: it holds no lock meanwhile
            const ext = splitext(name)[1].toLowerCase() || guessExtension(mime) || '';
            [path, size] = await storeMedia(local, join(mediaRoot, 'beeper'), /^\.[a-z0-9]{1,5}$/.test(ext) ? ext : '');
            copied++;
            copiedBytes += size;
          }
          const top = mime.split('/')[0]!;
          const kind = ['image', 'video', 'audio'].includes(top) ? top : 'file';
          const box = obj(a, 'size');
          const dim = (k: string) => (intIn(box[k], 1, 2 ** 31) ? Number(box[k]) : null); // the picture's
          const stated = intIn(a.fileSize, 0, 2 ** 62) ? pyIntValue(a.fileSize as number) : null;
          // "beeper:<id>", not the mxc: Beeper's media server is not Weft's homeserver, so the archive must not try to
          // fetch it there; without a copied file the label stays. Ending in Beeper's file name, the archive's
          // download keeps that name.
          media.push([m.id, position, path, kind, mime, size || stated, `beeper:${fileId(a)}/${name.replaceAll('/', '_').replaceAll('?', '_')}`, dim('width'), dim('height')]);
        }
      }
      write(c, () => {
        const msg = c.query('INSERT OR IGNORE INTO messages VALUES (?,?,?,?,?,?)');
        const data = c.query('INSERT OR IGNORE INTO beeper_data VALUES (?,?)');
        for (const m of batch) {
          added += msg.run(m.id, m.chat, m.ts, m.sender, m.me, m.body).changes;
          data.run(m.id, m.raw);
        }
        const add = c.query(`INSERT INTO message_media (message, position, path, kind, mime, bytes, original_uri, w, h)
            VALUES (?,?,?,?,?,?,?,?,?) ON CONFLICT(message, position) DO UPDATE SET
            path=COALESCE(excluded.path, message_media.path), bytes=COALESCE(excluded.bytes, message_media.bytes)`);
        for (const r of media) add.run(...r);
      });
    }
  } finally {
    c.close();
  }
  Object.assign(report, { added_messages: added, media_copied: copied, media_bytes: copiedBytes, backup });
  return report;
}
