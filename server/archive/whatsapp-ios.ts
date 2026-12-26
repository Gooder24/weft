// A WhatsApp history from an iPhone's local backup (idevicebackup2, not encrypted) into Weft's archive, without the
// phone or any network:
//
//   bun main.ts whatsapp-ios ~/imports/iphone/<UDID> --dry-run
//   bun main.ts whatsapp-ios ~/imports/iphone/<UDID> --media
//
// WhatsApp keeps its whole history only on the phone; a linked device (the bridge, Beeper) gets a part of it at
// pairing. The backup holds the phone's ChatStorage.sqlite and the files in Message/Media/. A backup names each file
// by SHA-1 of "<domain>-<path>" (<UDID>/<2 hex>/<sha1>), so the folder may be a partial copy that holds only
// WhatsApp's files; Manifest.db is not needed. Nothing in the backup is changed.
//
// A chat Weft bridges lands in its live room (the bridge's portal for the chat, a phone number turned into its
// @lid as the bridge does), else in the chat an earlier `collect whatsapp` made, else in its own read-only archive
// view. In a live room only what is older than Weft's own first message is added; a message the room already has
// (within 3 s, same text) is never added twice. Each real import backs up archive.db first; a repeat adds nothing.
import { Database } from 'bun:sqlite';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, copyFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { guessType, splitext } from '../lib/mimetypes.ts';
import { sameMessage } from './beeper-import.ts';
import { open, write, type Row } from './db.ts';
import { ids } from './history.ts';
import { backupBeside, digest, fileChunks, isFile, norm, storeFile, type Counter } from './importing.ts';

const DOMAIN = 'AppDomainGroup-group.net.whatsapp.WhatsApp.shared';
const APPLE_EPOCH = 978_307_200; // 2001-01-01 in Unix seconds: ZMESSAGEDATE counts from it
const BATCH = 2000;
// ZMESSAGETYPE: what a message is (38 a photo of an album). Group events (6, also the group's new name), system
// rows (10), deleted messages (14) and call records (59) carry no conversation; another type without text neither.
const LABELS: Record<number, string> = {
  1: '[Fotka]', 38: '[Fotka]', 2: '[Video]', 3: '[Zvuková správa]', 4: '[Kontakt]', 5: '[Poloha]', 8: '[Súbor]', 11: '[GIF]', 15: '[Nálepka]', 46: '[Anketa]',
};
const SKIP = new Set([6, 10, 14, 59]);
const FILES = new Set([1, 38, 2, 3, 8, 11, 15]); // the types whose ZMEDIALOCALPATH is the message's file (not a link's preview)

/** Where a file of WhatsApp's shared container is in the backup folder. */
export const backupPath = (folder: string, path: string) => {
  const id = createHash('sha1').update(`${DOMAIN}-${path}`).digest('hex');
  return join(folder, id.slice(0, 2), id);
};

/** A SQLite file of the backup opened read-only from a copy (with its -wal when the backup has one): the backup's
 *  file has no .sqlite name next to its WAL, and SQLite must never write beside the source. */
function openCopy(folder: string, name: string, tmp: string) {
  const src = backupPath(folder, name);
  if (!isFile(src)) return null;
  const dest = join(tmp, name);
  copyFileSync(src, dest);
  for (const side of ['-wal', '-shm']) if (isFile(backupPath(folder, name + side))) copyFileSync(backupPath(folder, name + side), dest + side);
  return new Database(dest, { readonly: false }); // the WAL is applied only by a writable connection; it is our copy
}

type Chat = { pk: number; jid: string; title: string; kind: number };
type Msg = { id: string; chat: string; ts: number; sender: string; me: number; body: string; media: string | null; type: number };

/** "421…@s.whatsapp.net" as the bridge names the chat: its @lid when the bridge knows one. */
function bridgeView(spike: string) {
  const path = resolve(spike, 'whatsapp', 'bridge.db');
  const portals = new Map<string, string>(), lids = new Map<string, string>(), names = new Map<string, string>();
  let account = '';
  if (existsSync(path)) {
    const b = new Database(path, { readonly: true });
    try {
      for (const [id, mxid] of b.query('SELECT id, mxid FROM portal').values()) if (mxid) portals.set(String(id), String(mxid));
      for (const [pn, lid] of b.query('SELECT pn, lid FROM whatsmeow_lid_map').values()) lids.set(String(pn), String(lid));
      for (const [jid, ...n] of b.query('SELECT their_jid, full_name, push_name, first_name, business_name FROM whatsmeow_contacts').values()) {
        const name = n.find((v) => v);
        if (name) names.set(String(jid), String(name));
      }
      account = String(b.query('SELECT id FROM user_login LIMIT 1').values()[0]?.[0] ?? '');
    } finally {
      b.close();
    }
  }
  const canonical = (jid: string) => {
    if (!jid.endsWith('@s.whatsapp.net')) return jid;
    const lid = lids.get(jid.split('@')[0]!);
    return lid ? `${lid}@lid` : jid;
  };
  return { portals, names, account, canonical };
}

/** Each room's messages by second (to find what it has), live rooms' first message, chats' rooms, earlier imports. */
function readArchive(database: string) {
  const chatRoom = new Map<string, string>(), byRoom = new Map<string, Map<number, string[]>>(), floor = new Map<string, number>();
  const imported = new Set<string>(), unlinked = new Set<string>();
  if (!existsSync(database)) return { chatRoom, byRoom, floor, imported, unlinked };
  const a = new Database(database, { readonly: true });
  try {
    if (!a.query("SELECT 1 FROM sqlite_master WHERE name = 'chats'").get()) return { chatRoom, byRoom, floor, imported, unlinked };
    for (const [id, room] of a.query("SELECT id, COALESCE(room, 'archive:' || id) FROM chats").values()) chatRoom.set(String(id), String(room));
    for (const [chat, id, ts, body] of a.query('SELECT chat, id, ts, body FROM messages').values()) {
      if (String(id).startsWith('waios:')) {
        imported.add(String(id));
        continue;
      }
      const room = chatRoom.get(String(chat)) ?? `archive:${chat}`, sec = Math.floor(Number(ts) / 1000);
      let secs = byRoom.get(room);
      if (!secs) byRoom.set(room, (secs = new Map()));
      secs.set(sec, [...(secs.get(sec) ?? []), norm(String(body))]);
    }
    for (const [room, ts] of a.query(`SELECT c.room, min(m.ts) FROM messages m JOIN chats c ON c.id = m.chat
        WHERE c.source IN ('matrix', 'bridge') AND c.room IS NOT NULL GROUP BY c.room`).values()) floor.set(String(room), Number(ts));
    if (a.query("SELECT 1 FROM sqlite_master WHERE name = 'unlinked'").get()) for (const [x] of a.query('SELECT chat FROM unlinked').values()) unlinked.add(String(x));
  } finally {
    a.close();
  }
  return { chatRoom, byRoom, floor, imported, unlinked };
}

/** Everything an import would do, as rows and counts, without writing. */
export function plan(source: string, database: string, spike: string) {
  const tmp = mkdtempSync(join(tmpdir(), 'waios-'));
  try {
    const w = openCopy(source, 'ChatStorage.sqlite', tmp);
    if (!w) throw new Error(`${source} holds no WhatsApp ChatStorage.sqlite: is it an iPhone backup's folder (…/<UDID>), not encrypted?`);
    const people = new Map<string, string>();
    const contacts = openCopy(source, 'ContactsV2.sqlite', tmp);
    if (contacts) {
      try {
        for (const [jid, lid, name] of contacts.query('SELECT ZWHATSAPPID, ZLID, ZFULLNAME FROM ZWAADDRESSBOOKCONTACT WHERE ZFULLNAME IS NOT NULL').values()) {
          for (const j of [jid, lid]) if (j) people.set(String(j), String(name));
        }
      } catch {
        // an older ContactsV2 without ZLID: names come from the chat and the bridge then
      } finally {
        contacts.close();
      }
    }
    const bridge = bridgeView(spike), arch = readArchive(resolve(database));
    const nameOf = (jid: string, push: unknown) => people.get(jid) || bridge.names.get(jid) || bridge.names.get(bridge.canonical(jid)) || (push ? String(push) : '') || jid.split('@')[0]!;
    const stats = { chats: 0, messages: 0, skipped_system: 0, already_in_weft: 0, inside_weft_history: 0, new: 0, media: 0, linked_to_live_room: 0,
      beside_earlier_history: 0, own_view: 0, oldest: null as number | null };
    const chats: [string, string, string][] = [], messages: Msg[] = [];
    const perChat: Counter = {};
    try {
      const sessions = w.query(`SELECT Z_PK, ZCONTACTJID, ZPARTNERNAME, ZSESSIONTYPE FROM ZWACHATSESSION
          WHERE ZCONTACTJID IS NOT NULL AND ZCONTACTJID NOT LIKE '%@status' AND ZCONTACTJID NOT LIKE '%@broadcast'`).values()
        .map(([pk, jid, title, kind]) => ({ pk: Number(pk), jid: String(jid), title: String(title ?? jid), kind: Number(kind ?? 0) }) as Chat);
      const listed = w.query(`SELECT m.Z_PK, m.ZISFROMME, m.ZMESSAGEDATE, m.ZTEXT, m.ZMESSAGETYPE, m.ZFROMJID, m.ZSTANZAID, m.ZPUSHNAME,
          g.ZMEMBERJID, g.ZCONTACTNAME, i.ZMEDIALOCALPATH, i.ZTITLE
          FROM ZWAMESSAGE m LEFT JOIN ZWAGROUPMEMBER g ON g.Z_PK = m.ZGROUPMEMBER LEFT JOIN ZWAMEDIAITEM i ON i.Z_PK = m.ZMEDIAITEM
          WHERE m.ZCHATSESSION = ? ORDER BY m.ZMESSAGEDATE, m.Z_PK`);
      for (const s of sessions) {
        const canonical = bridge.canonical(s.jid);
        const chat = `waios:${digest([s.jid])}`;
        const history = ids('whatsapp', bridge.account, canonical, '')[0]!;
        let room: string;
        const placed = arch.chatRoom.get(chat);
        const live = placed === undefined && !arch.unlinked.has(chat) ? (bridge.portals.get(canonical) || bridge.portals.get(s.jid)) : undefined;
        const earlier = placed === undefined && !live ? arch.chatRoom.get(history) : undefined;
        if (placed !== undefined) room = placed; // an earlier import placed it: keep that
        else if (live) {
          room = live;
          stats.linked_to_live_room++;
        } else if (earlier !== undefined) {
          room = earlier;
          stats.beside_earlier_history++;
        } else {
          room = `archive:${chat}`;
          stats.own_view++;
        }
        stats.chats++;
        const have = arch.byRoom.get(room) ?? new Map<number, string[]>();
        const floorTs = arch.floor.get(room);
        const floor = floorTs !== undefined ? floorTs - 3000 : Infinity;
        const fresh: Msg[] = [];
        for (const [pk, fromMe, date, text, type, fromJid, stanza, push, member, memberName, path, title] of listed.values(s.pk)) {
          const kind = Number(type ?? 0), body0 = typeof text === 'string' ? text : '';
          stats.messages++;
          if (typeof date !== 'number' || SKIP.has(kind) || (!LABELS[kind] && !body0)) {
            stats.skipped_system++;
            continue;
          }
          const ts = Math.round((date + APPLE_EPOCH) * 1000);
          const label = LABELS[kind], caption = typeof title === 'string' ? title : '';
          const body = label ? `${label} ${[1, 2, 38].includes(kind) ? caption || body0 : body0 || caption}`.trim() : body0;
          const me = fromMe ? 1 : 0;
          const who = String(member ?? fromJid ?? s.jid);
          const sender = me ? 'Ja' : s.kind === 1 ? (typeof memberName === 'string' && memberName) || nameOf(who, push) : s.title || nameOf(s.jid, push);
          const id = `waios:${digest([s.jid, stanza ? String(stanza) : `pk ${pk}`])}`;
          if (arch.imported.has(id) || sameMessage(have, ts, body, Boolean(label))) {
            stats.already_in_weft++;
            continue;
          }
          if (ts >= floor) {
            stats.inside_weft_history++;
            continue;
          }
          fresh.push({ id, chat, ts, sender, me, body, media: FILES.has(kind) && typeof path === 'string' && path ? path : null, type: kind });
        }
        if (fresh.length) {
          chats.push([chat, s.title, room]);
          perChat[s.title] = fresh.length;
          stats.oldest = Math.min(stats.oldest ?? Infinity, fresh[0]!.ts);
        }
        stats.new += fresh.length;
        stats.media += fresh.filter((m) => m.media).length;
        messages.push(...fresh);
      }
    } finally {
      w.close();
    }
    return { chats, messages, report: { ...stats, chats_with_new: Object.fromEntries(Object.entries(perChat).sort((a, b) => b[1] - a[1])) } as Record<string, unknown> };
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

/** The file a message shows, as the backup keeps it: Message/<ZMEDIALOCALPATH> (some rows already start with it). */
const mediaPath = (path: string) => (path.startsWith('Message/') ? path : `Message/${path.replace(/^\/+/, '')}`);

export async function importWhatsappIos(source: string, database: string, spike: string, mediaRoot: string | null = null, dryRun = false) {
  const p = plan(source, database, spike);
  const report = p.report;
  if (dryRun || !p.messages.length) {
    if (dryRun) report.dry_run = true;
    else report.added_messages = 0;
    return report;
  }
  database = resolve(database);
  const backup = backupBeside(database, 'whatsapp-ios');
  const c = open(database);
  let added = 0, copied = 0, copiedBytes = 0, missing = 0;
  try {
    write(c, () => {
      // An existing chat keeps its room (a link, a join or an unlink Karchi made since).
      const q = c.query("INSERT INTO chats VALUES (?, 'whatsapp', ?, ?, 'whatsapp-ios') ON CONFLICT(id) DO UPDATE SET title=excluded.title");
      for (const [chat, title, room] of p.chats) q.run(chat, title, room);
    });
    // Batches, each its own transaction, so the archive service's writes never wait for the whole import; an import
    // that stops midway is finished by the next one (the ids are kept).
    for (let start = 0; start < p.messages.length; start += BATCH) {
      const batch = p.messages.slice(start, start + BATCH), media: Row[] = [];
      for (const m of batch) {
        if (!m.media) continue;
        const rel = mediaPath(m.media), local = backupPath(source, rel);
        const ext = splitext(rel)[1].toLowerCase();
        const mime = guessType(rel) || (m.type === 1 || m.type === 38 ? 'image/jpeg' : m.type === 2 ? 'video/mp4' : m.type === 3 ? 'audio/mp4' : 'application/octet-stream');
        let path: string | null = null, size: number | null = null;
        if (mediaRoot && isFile(local)) { // copied before the transaction: it holds no lock meanwhile
          const [name, bytes] = await storeFile(fileChunks(local), join(mediaRoot, 'whatsapp-ios'), /^\.[a-z0-9]{1,5}$/.test(ext) ? ext : '', false);
          [path, size] = [`whatsapp-ios/${name}`, bytes];
          copied++;
          copiedBytes += bytes;
        } else if (mediaRoot) missing++;
        const top = mime.split('/')[0]!;
        media.push([m.id, 0, path, ['image', 'video', 'audio'].includes(top) ? top : 'file', mime, size, `whatsapp-ios:${rel}`]);
      }
      write(c, () => {
        const msg = c.query('INSERT OR IGNORE INTO messages VALUES (?,?,?,?,?,?)');
        for (const m of batch) added += msg.run(m.id, m.chat, m.ts, m.sender, m.me, m.body).changes;
        const add = c.query(`INSERT INTO message_media (message, position, path, kind, mime, bytes, original_uri) VALUES (?,?,?,?,?,?,?)
            ON CONFLICT(message, position) DO UPDATE SET path=COALESCE(excluded.path, message_media.path), bytes=COALESCE(excluded.bytes, message_media.bytes)`);
        for (const r of media) add.run(...r);
      });
    }
  } finally {
    c.close();
  }
  Object.assign(report, { added_messages: added, media_copied: copied, media_bytes: copiedBytes, media_not_in_backup: missing, backup });
  return report;
}

/** The backup's files WhatsApp's import reads (its databases and every file a message shows) relative to the
 *  folder, for copying only those from the machine that made the backup (`rsync --files-from`): with only the
 *  databases copied here, this lists the media to fetch. */
export function wantedFiles(source: string) {
  const tmp = mkdtempSync(join(tmpdir(), 'waios-'));
  const rel = (path: string) => backupPath('', path).replace(/^\//, '');
  try {
    const out = ['ChatStorage.sqlite', 'ChatStorage.sqlite-wal', 'ContactsV2.sqlite', 'ContactsV2.sqlite-wal'].map(rel);
    const w = openCopy(source, 'ChatStorage.sqlite', tmp);
    if (!w) return out;
    try {
      for (const [p] of w.query('SELECT ZMEDIALOCALPATH FROM ZWAMEDIAITEM WHERE ZMEDIALOCALPATH IS NOT NULL').values()) out.push(rel(mediaPath(String(p))));
    } finally {
      w.close();
    }
    return out;
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}
