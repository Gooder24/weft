import { afterAll, expect, test } from 'bun:test';
import { Database } from 'bun:sqlite';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { open } from './db.ts';
import { backupPath, importWhatsappIos, wantedFiles } from './whatsapp-ios.ts';

const dir = mkdtempSync(join(tmpdir(), 'waios-test-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const APPLE = 978_307_200;
const at = (unixMs: number) => unixMs / 1000 - APPLE; // ZMESSAGEDATE of a Unix time in ms
const T = 1_780_000_000_000; // the live group's first message in Weft

/** An iPhone backup folder with WhatsApp's ChatStorage.sqlite (hashed as a backup names it) and one photo. */
function backup(name: string) {
  const folder = join(dir, name);
  const db = backupPath(folder, 'ChatStorage.sqlite');
  mkdirSync(dirname(db), { recursive: true });
  const w = new Database(db);
  w.exec(`CREATE TABLE ZWACHATSESSION (Z_PK INTEGER PRIMARY KEY, ZCONTACTJID TEXT, ZPARTNERNAME TEXT, ZSESSIONTYPE INTEGER);
    CREATE TABLE ZWAGROUPMEMBER (Z_PK INTEGER PRIMARY KEY, ZMEMBERJID TEXT, ZCONTACTNAME TEXT);
    CREATE TABLE ZWAMEDIAITEM (Z_PK INTEGER PRIMARY KEY, ZMEDIALOCALPATH TEXT, ZTITLE TEXT);
    CREATE TABLE ZWAMESSAGE (Z_PK INTEGER PRIMARY KEY, ZCHATSESSION INTEGER, ZISFROMME INTEGER, ZMESSAGEDATE REAL, ZTEXT TEXT,
      ZMESSAGETYPE INTEGER, ZFROMJID TEXT, ZSTANZAID TEXT, ZPUSHNAME TEXT, ZGROUPMEMBER INTEGER, ZMEDIAITEM INTEGER);
    INSERT INTO ZWACHATSESSION VALUES (1, '120363000000000001@g.us', 'Animakurz', 1), (2, '421900000001@s.whatsapp.net', 'Bronka', 0),
      (3, '421900000002@s.whatsapp.net', 'Stará kamoška', 0), (4, 'status@broadcast', 'Status', 3);
    INSERT INTO ZWAGROUPMEMBER VALUES (1, '421900000003@s.whatsapp.net', 'Marián');
    INSERT INTO ZWAMEDIAITEM VALUES (1, 'Media/120363000000000001@g.us/a/b/foto.jpg', 'tábor');`);
  const m = w.query('INSERT INTO ZWAMESSAGE VALUES (?,?,?,?,?,?,?,?,?,?,?)');
  m.run(1, 1, 0, at(T - 86_400_000 * 300), 'ahojte, začíname', 0, null, 'S1', null, 1, null); // old: imported
  m.run(2, 1, 0, at(T - 86_400_000 * 299), null, 1, null, 'S2', null, 1, 1); // old photo with caption
  m.run(3, 1, 0, at(T - 86_400_000 * 298), null, 6, null, 'S3', null, null, null); // group event: skipped
  m.run(4, 1, 1, at(T - 1000), 'už je v Wefte', 0, null, 'S4', null, null, null); // same text 1 s from Weft's: skipped
  m.run(5, 1, 0, at(T + 60_000), 'nová', 0, null, 'S5', null, 1, null); // Weft's own history covers it: skipped
  m.run(6, 2, 0, at(T - 50_000_000), 'Ahoj Karchi', 0, '421900000001@s.whatsapp.net', 'S6', null, null, null);
  m.run(7, 3, 1, at(T - 90_000_000_000), 'dávno', 0, null, 'S7', null, null, null);
  m.run(8, 4, 0, at(T - 1000), 'status', 0, null, 'S8', null, null, null);
  w.close();
  const photo = backupPath(folder, 'Message/Media/120363000000000001@g.us/a/b/foto.jpg');
  mkdirSync(dirname(photo), { recursive: true });
  writeFileSync(photo, 'JPEGBYTES');
  return folder;
}

/** Weft's bridge folder: the group's portal, Bronka's chat under her @lid. */
function spike() {
  const s = join(dir, 'spike');
  if (existsSync(s)) return s;
  mkdirSync(join(s, 'whatsapp'), { recursive: true });
  const b = new Database(join(s, 'whatsapp', 'bridge.db'));
  b.exec(`CREATE TABLE portal (id TEXT, receiver TEXT, mxid TEXT); CREATE TABLE whatsmeow_lid_map (pn TEXT, lid TEXT);
    CREATE TABLE whatsmeow_contacts (their_jid TEXT, full_name TEXT, push_name TEXT, first_name TEXT, business_name TEXT);
    CREATE TABLE user_login (id TEXT);
    INSERT INTO portal VALUES ('120363000000000001@g.us', '', '!group:test'), ('555@lid', '421910000000', '!bronka:test');
    INSERT INTO whatsmeow_lid_map VALUES ('421900000001', '555'); INSERT INTO user_login VALUES ('421910000000');`);
  b.close();
  return s;
}

function archive(name: string) {
  const path = join(dir, `${name}.db`);
  const c = open(path);
  c.run("INSERT INTO chats VALUES ('!group:test', 'whatsapp', 'Animakurz', '!group:test', 'matrix')");
  c.run('INSERT INTO messages VALUES (?,?,?,?,?,?)', ['$first', '!group:test', T, 'Ja', 1, 'Už je v Wefte']);
  c.run("INSERT INTO chats VALUES ('!bronka:test', 'whatsapp', 'Bronka', '!bronka:test', 'matrix')");
  c.run('INSERT INTO messages VALUES (?,?,?,?,?,?)', ['$b', '!bronka:test', T, 'Bronka', 0, 'neskôr']);
  c.close();
  return path;
}

const rows = (db: string) => {
  const c = new Database(db, { readonly: true });
  try {
    return c.query("SELECT m.id, c.room, m.ts, m.sender, m.me, m.body FROM messages m JOIN chats c ON c.id = m.chat WHERE m.id LIKE 'waios:%' ORDER BY m.ts").all() as
      { id: string; room: string; ts: number; sender: string; me: number; body: string }[];
  } finally {
    c.close();
  }
};

test('old messages land in the live room below Weft\'s own, a DM through its @lid, the rest in its own view', async () => {
  const src = backup('b1'), db = archive('a1'), media = join(dir, 'media1');
  const r = await importWhatsappIos(src, db, spike(), media);
  const got = rows(db);
  expect(got.map((m) => [m.room, m.sender, m.me, m.body])).toEqual([
    [got[0]!.room, 'Ja', 1, 'dávno'],
    ['!group:test', 'Marián', 0, 'ahojte, začíname'],
    ['!group:test', 'Marián', 0, '[Fotka] tábor'],
    ['!bronka:test', 'Bronka', 0, 'Ahoj Karchi'],
  ]);
  expect(got[0]!.room.startsWith('archive:waios:')).toBe(true);
  expect(r).toMatchObject({ added_messages: 4, skipped_system: 1, already_in_weft: 1, inside_weft_history: 1, media_copied: 1, linked_to_live_room: 2, own_view: 1 });
  const c = new Database(db, { readonly: true });
  const [file] = c.query('SELECT path, kind, mime, bytes FROM message_media').all() as { path: string; kind: string; mime: string; bytes: number }[];
  c.close();
  expect(file).toMatchObject({ kind: 'image', mime: 'image/jpeg', bytes: 9 });
  expect(readFileSync(join(media, file!.path), 'utf8')).toBe('JPEGBYTES');
  expect(r.backup && existsSync(String(r.backup))).toBe(true);
});

test('a second import adds nothing, and a dry run writes nothing', async () => {
  const src = backup('b2'), db = archive('a2');
  await importWhatsappIos(src, db, spike(), null);
  expect((await importWhatsappIos(src, db, spike(), null)).added_messages).toBe(0);
  const db2 = archive('a3');
  expect(await importWhatsappIos(src, db2, spike(), null, true)).toMatchObject({ dry_run: true, new: 4 });
  expect(rows(db2)).toEqual([]);
});

test('the file list names the databases and every photo as the backup keeps them', () => {
  const src = backup('b4');
  const list = wantedFiles(src);
  expect(list).toContain(backupPath('', 'ChatStorage.sqlite'));
  expect(list).toContain(backupPath('', 'Message/Media/120363000000000001@g.us/a/b/foto.jpg'));
  expect(list.every((p) => /^[0-9a-f]{2}\/[0-9a-f]{40}$/.test(p))).toBe(true);
});
