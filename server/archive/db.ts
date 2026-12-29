// archive.db: its tables, made and brought up to date the way archive.py's db() did, so a database it left works as
// it is. Never VACUUM it: the full-text index and the gallery's ids are rowids.
import type { Database } from 'bun:sqlite';
import { chmodSync, closeSync, existsSync, openSync, rmSync, statSync } from 'node:fs';
import { openDb } from '../lib/sqlite.ts';

export type Row = (string | number | bigint | null)[];

/** archive.db at `path`, made or migrated; every caller's own connection (a write transaction never spans an await). */
export function open(path: string) {
  const c = openDb(path);
  c.exec('PRAGMA busy_timeout = 30000');
  c.exec(`
    CREATE TABLE IF NOT EXISTS chats (id TEXT PRIMARY KEY, network TEXT, title TEXT, room TEXT, source TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS messages (id TEXT PRIMARY KEY, chat TEXT NOT NULL, ts INTEGER NOT NULL,
        sender TEXT NOT NULL, me INTEGER NOT NULL, body TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS messages_chat_ts ON messages (chat, ts);
    CREATE INDEX IF NOT EXISTS messages_ts ON messages (ts);
    CREATE INDEX IF NOT EXISTS chats_room ON chats (room);
    CREATE INDEX IF NOT EXISTS chats_archive_room ON chats (COALESCE(room,'archive:'||id));
    -- How far back a bridge has fetched a room: the oldest message so far and the network's cursor past it.
    CREATE TABLE IF NOT EXISTS fetched (room TEXT PRIMARY KEY, cursor TEXT NOT NULL DEFAULT '', before_id TEXT,
        before_ts INTEGER, done INTEGER NOT NULL DEFAULT 0, fails INTEGER NOT NULL DEFAULT 0, failed_at REAL);
    CREATE TABLE IF NOT EXISTS history_native (
        message TEXT NOT NULL, native_id TEXT NOT NULL, PRIMARY KEY(message,native_id));`);
  if (!columns(c, 'fetched').includes('empty')) c.exec('ALTER TABLE fetched ADD COLUMN empty INTEGER NOT NULL DEFAULT 0');
  // A message's attachments. path: the file under ./media (content-addressed); original_uri: where it came from (an
  // mxc:// on the homeserver, a path in an export, bridge:<file>). w/h in pixels, duration in ms, thumb an mxc.
  c.exec(`
    CREATE TABLE IF NOT EXISTS message_media (message TEXT NOT NULL, position INTEGER NOT NULL,
        path TEXT, kind TEXT NOT NULL, mime TEXT NOT NULL, bytes INTEGER,
        original_uri TEXT NOT NULL, PRIMARY KEY (message, position));
    CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    -- Old chats join_chat put into another one's conversation; unlink_chat brings back only these.
    CREATE TABLE IF NOT EXISTS joined (chat TEXT PRIMARY KEY, target TEXT NOT NULL);
    -- Old chats Karchi took back from a live room (unlink_chat): an import never links them again.
    CREATE TABLE IF NOT EXISTS unlinked (chat TEXT PRIMARY KEY);
    -- Every read receipt of others the archive saw. base: it came in the first sync after a start, so earlier
    -- moves of that person's receipt are unknown. event_ts: the read message's time.
    CREATE TABLE IF NOT EXISTS receipts (room TEXT NOT NULL, user TEXT NOT NULL, event TEXT NOT NULL,
        ts INTEGER NOT NULL, event_ts INTEGER, base INTEGER NOT NULL, PRIMARY KEY (room, user, event));
    CREATE INDEX IF NOT EXISTS receipts_room_event_ts ON receipts (room, event_ts);
    -- Mails the Gmail and Outlook bridges found gone from the mailbox (deleted, in Trash or Spam, Deleted Items or
    -- Junk): the chat list leaves them out, search and history keep them. at: when it was found gone (ms).
    CREATE TABLE IF NOT EXISTS mail_gone (id TEXT PRIMARY KEY, at INTEGER NOT NULL);
    -- Lines of a bridge's older pages the network itself wrote about the chat (who came, a new photo), by the bridge's
    -- word; those of exports and pages kept before it are known by their text (app/src/chat-note.ts).
    CREATE TABLE IF NOT EXISTS chat_notes (message TEXT PRIMARY KEY);`);
  const have = columns(c, 'message_media');
  for (const col of ['w INTEGER', 'h INTEGER', 'duration INTEGER', 'thumb TEXT']) {
    if (!have.includes(col.split(' ')[0]!)) c.exec(`ALTER TABLE message_media ADD COLUMN ${col}`);
  }
  // Full-text index for Ctrl+K, kept by triggers; it points at messages' rowid.
  if (!c.query("SELECT 1 FROM sqlite_master WHERE name='messages_fts'").get()) {
    c.exec(`
      CREATE VIRTUAL TABLE messages_fts USING fts5(body, content='messages', content_rowid='rowid',
          tokenize='unicode61 remove_diacritics 2');
      CREATE TRIGGER messages_fts_ai AFTER INSERT ON messages BEGIN
          INSERT INTO messages_fts (rowid, body) VALUES (new.rowid, new.body); END;
      CREATE TRIGGER messages_fts_ad AFTER DELETE ON messages BEGIN
          INSERT INTO messages_fts (messages_fts, rowid, body) VALUES ('delete', old.rowid, old.body); END;
      CREATE TRIGGER messages_fts_au AFTER UPDATE ON messages BEGIN
          INSERT INTO messages_fts (messages_fts, rowid, body) VALUES ('delete', old.rowid, old.body);
          INSERT INTO messages_fts (rowid, body) VALUES (new.rowid, new.body); END;
      INSERT INTO messages_fts (messages_fts) VALUES ('rebuild');`);
  }
  if (hasHistory(c)) c.exec(HISTORY_WHATSAPP);
  chmodSync(path, 0o600);
  return c;
}

/** WhatsApp's few rows of the collected history without walking Discord's raw messages. The chat list asks for them after
 *  every new message; on asus that read 180 MB of Discord each time, more than the unit's memory keeps, about 400 GB
 *  from the disk a day (2026-12-24). Only WhatsApp's: an index by network also drew the questions for a few Discord
 *  messages by id, which then read every Discord row (history_data_network, which goes). */
export const HISTORY_WHATSAPP = `DROP INDEX IF EXISTS history_data_network;
  CREATE INDEX IF NOT EXISTS history_data_whatsapp ON history_data (chat, message) WHERE network = 'whatsapp'`;

const columns = (c: Database, table: string) => c.query(`PRAGMA table_info(${table})`).values().map((r) => String(r[1]));

/** Statements run as one write transaction (BEGIN IMMEDIATE), rolled back when `work` throws. */
export function write<T>(c: Database, work: () => T): T {
  c.exec('BEGIN IMMEDIATE');
  try {
    const out = work();
    c.exec('COMMIT');
    return out;
  } catch (e) {
    c.exec('ROLLBACK');
    throw e;
  }
}

/** Whether an import of collected history (main.ts import-history) made its table (history_data) in this archive. */
export const hasHistory = (c: Database) => Boolean(c.query("SELECT 1 FROM sqlite_master WHERE name = 'history_data'").get());

/** A consistent copy of archive.db at `dest`, a new file of mode 600 (SQLite's backup, which also takes what is
 *  still in the WAL). */
export function backupTo(db: string, dest: string) {
  closeSync(openSync(dest, 'wx', 0o600));
  const r = Bun.spawnSync(['sqlite3', db, `.backup '${dest.replaceAll("'", "''")}'`], { stderr: 'pipe' });
  if (r.exitCode !== 0) throw new Error(`backup failed: ${r.stderr.toString().trim()}`);
  chmodSync(dest, 0o600);
}

/** The same, but a file system that can (btrfs) shares the blocks of both, so the copy takes a moment and only what
 *  changes later takes room: the hourly copy wrote half a gigabyte each time. Everything in the WAL goes into the file
 *  first, and no one writes while it is cloned. Where that cannot be, backupTo. */
export function cloneTo(db: string, dest: string) {
  const c = openDb(db);
  c.run('PRAGMA busy_timeout = 200'); // a writer waits while it waits for one who reads
  try {
    for (let i = 0; i < 10; i++) {
      c.query('PRAGMA wal_checkpoint(TRUNCATE)').get();
      try { c.run('BEGIN IMMEDIATE'); } catch { continue; } // someone writes
      try {
        const wal = `${db}-wal`;
        if (existsSync(wal) && statSync(wal).size) continue; // someone read from it, or wrote before BEGIN
        // a process of its own: closing the file in this one would drop SQLite's locks on it
        if (Bun.spawnSync(['cp', '--reflink=always', db, dest], { stderr: 'ignore' }).exitCode !== 0) break;
        chmodSync(dest, 0o600);
        return true;
      } finally { c.run('ROLLBACK'); }
    }
  } finally { c.close(); }
  rmSync(dest, { force: true });
  backupTo(db, dest);
  return false;
}
