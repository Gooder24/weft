// The homeserver's side of the archive: a copy of every message of every joined room (hourly, and a room's newest
// before its counts), and every read receipt of others as it comes. Each room's rows are written at its end in one
// transaction, so a room that fails halfway keeps none of its new rows and the next run stops at the first it has.
import type { Database } from 'bun:sqlite';
import { q, type Call } from '../lib/hs.ts';
import { isRecord } from '../lib/py.ts';
import { ADD_MEDIA, matrixBody, matrixMedia, PROTOCOLS } from './core.ts';
import { write, type Row } from './db.ts';

type Json = Record<string, unknown>;
const rec = (v: unknown): Json => (isRecord(v) ? v : {});
const list = (v: unknown): Json[] => (Array.isArray(v) ? v.filter(isRecord) : []);
export type Log = (...a: unknown[]) => void;

export const whoami = async (call: Call, token: string) => String(rec(await call('GET', '/_matrix/client/v3/account/whoami', undefined, token)).user_id);

/** Copies every message of every joined room; pages back only until it meets what it already has. The first run with
 *  attachments (settings matrix_media) reads every room whole once, for the attachments of messages it had. */
export async function mirror(c: Database, call: Call, token: string, log: Log = console.log) {
  const me = await whoami(call, token);
  const full = !c.query("SELECT 1 FROM settings WHERE key='matrix_media'").get();
  let added = 0, failed = false;
  const joined = rec(await call('GET', '/_matrix/client/v3/joined_rooms', undefined, token)).joined_rooms;
  const rooms = Array.isArray(joined) ? joined : [];
  for (const room of rooms) {
    try {
      added += await mirrorRoom(c, call, token, me, String(room), full);
    } catch (e) {
      failed = true;
      log(`mirror: ${room} failed: ${e instanceof Error ? e.message : e}`);
    }
  }
  if (full && !failed) c.run("INSERT OR REPLACE INTO settings VALUES ('matrix_media', ?)", [String(Math.floor(Date.now() / 1000))]);
  log(`mirror: ${added} new messages`);
  return added;
}

const FILTER = q(JSON.stringify({ types: ['m.room.message', 'm.sticker'] }));

export async function mirrorRoom(c: Database, call: Call, token: string, me: string, room: string, full = false) {
  const state = await call('GET', `/_matrix/client/v3/rooms/${q(room)}/state`, undefined, token);
  let network: string | null = null, title: unknown = null;
  const names = new Map<string, string>();
  for (const ev of list(state)) {
    const content = rec(ev.content);
    if (ev.type === 'm.bridge' || ev.type === 'uk.half-shot.bridge') {
      const pid = rec(content.protocol).id;
      network = pid === undefined || pid === null ? null : (Object.hasOwn(PROTOCOLS, String(pid)) ? PROTOCOLS[String(pid)]! : String(pid));
    } else if (ev.type === 'm.room.name') title = content.name ?? null;
    else if (ev.type === 'm.room.member') names.set(String(ev.state_key), String(content.displayname || ev.state_key));
  }
  if (network === null && [...names.keys()].some((k) => k.startsWith('@edupage'))) network = 'edupage';
  let from = '', seen = false;
  const rows: Row[] = [], files: Row[] = [];
  const have = c.query('SELECT 1 FROM messages WHERE id=?');
  while (!seen) {
    const page = rec(await call('GET', `/_matrix/client/v3/rooms/${q(room)}/messages?dir=b&limit=500&filter=${FILTER}${from ? `&from=${q(from)}` : ''}`,
      undefined, token, 120_000));
    const chunk = list(page.chunk);
    for (const ev of chunk) {
      if (!isRecord(ev.content) || !Object.keys(ev.content).length) continue; // redacted
      if (rec(ev.content['m.relates_to']).rel_type === 'm.replace') continue; // an edit; the original is kept as it was sent
      const att = matrixMedia(ev);
      if (att && (full || !seen)) files.push(att);
      if (have.get(String(ev.event_id))) {
        seen = !full;
        continue;
      }
      const sender = String(ev.sender);
      rows.push([String(ev.event_id), room, Number(ev.origin_server_ts), names.get(sender) ?? sender, Number(sender === me), matrixBody(ev)]);
    }
    if (!page.end || !chunk.length) break;
    from = String(page.end);
  }
  return write(c, () => {
    c.run(`INSERT INTO chats VALUES (?,?,?,?, 'matrix') ON CONFLICT (id) DO UPDATE SET network=excluded.network, title=excluded.title`,
      [room, network, title === null || title === undefined ? null : String(title), room]);
    const add = c.prepare('INSERT OR IGNORE INTO messages VALUES (?,?,?,?,?,?)');
    for (const r of rows) add.run(...r);
    const media = c.prepare(ADD_MEDIA);
    for (const f of files) media.run(...f);
    return rows.length;
  });
}

const mirroredAt = new Map<string, number>();

/** Copies the homeserver's newest messages of these rooms first (at most once a minute each), so the counts include
 *  what came since the hourly mirror. A room that fails keeps what the archive has. */
export async function freshRooms(c: Database, call: Call, rooms: string[], token: string, me: string, log: Log = console.log) {
  for (const room of rooms) {
    if (!room.startsWith('!') || performance.now() - (mirroredAt.get(room) ?? -1e12) < 60_000) continue;
    mirroredAt.set(room, performance.now());
    try {
      await mirrorRoom(c, call, token, me, room);
    } catch (e) {
      log(`stats: ${room} not mirrored: ${e instanceof Error ? e.message : e}`);
    }
  }
}

// ---------------------------------------------------------------- read receipts

// Matrix keeps only each person's newest read receipt: when they saw an older message is gone once they read on.
// The archive keeps every receipt it sees, so Weft can say when each of Karchi's messages was seen.
const RECEIPT_FILTER = JSON.stringify({ presence: { types: [] }, account_data: { types: [] }, room: {
  timeline: { limit: 0 }, state: { types: [] }, account_data: { types: [] }, ephemeral: { types: ['m.receipt'] } } });

/** The m.read receipts of others in one sync response; returns how many were new. */
export async function storeReceipts(c: Database, call: Call, token: string, me: string, rooms: Json, base: number) {
  const known = c.query('SELECT 1 FROM receipts WHERE room=? AND user=? AND event=?');
  const rows: Row[] = [];
  for (const [room, data] of Object.entries(rooms)) {
    for (const ev of list(rec(rec(data).ephemeral).events)) {
      if (ev.type !== 'm.receipt') continue;
      for (const [event, kinds] of Object.entries(rec(ev.content))) {
        for (const [user, r] of Object.entries(rec(rec(kinds)['m.read']))) {
          if (user === me || !isRecord(r) || !r.ts) continue;
          if (known.get(room, user, event) || rows.some((x) => x[0] === room && x[1] === user && x[2] === event)) continue;
          let at: number | null = null;
          try {
            const got = rec(await call('GET', `/_matrix/client/v3/rooms/${q(room)}/event/${q(event)}`, undefined, token, 30_000)).origin_server_ts;
            at = typeof got === 'number' ? got : null;
          } catch {
            at = null;
          }
          rows.push([room, user, event, Math.trunc(Number(r.ts)), at, base]);
        }
      }
    }
  }
  write(c, () => {
    const add = c.prepare('INSERT OR IGNORE INTO receipts VALUES (?,?,?,?,?,?)');
    for (const r of rows) add.run(...r);
  });
  return rows.length;
}

/** Follows the homeserver's receipts for good. A sync after a start or an error brings only each person's newest
 *  receipt, so its rows are base: what moved before them is unknown. */
export async function watchReceipts(c: Database, call: Call, token: string, me: string, log: Log = console.log) {
  let base = 1;
  let since = (c.query("SELECT value FROM settings WHERE key='receipts_since'").values()[0]?.[0] ?? null) as string | null;
  for (;;) {
    try {
      const s = rec(await call('GET', `/_matrix/client/v3/sync?timeout=30000&filter=${q(RECEIPT_FILTER)}${since ? `&since=${q(since)}` : ''}`,
        undefined, token, 90_000));
      const added = await storeReceipts(c, call, token, me, rec(rec(s.rooms).join), base);
      if (base) log('receipts: following,', added, 'new');
      if (typeof s.next_batch !== 'string') throw new Error('sync without next_batch'); // the old token stays
      since = s.next_batch;
      base = 0;
      c.run("INSERT OR REPLACE INTO settings VALUES ('receipts_since', ?)", [since]);
    } catch (e) {
      log('receipts:', e instanceof Error ? `${e.name} ${e.message}` : e);
      base = 1;
      await Bun.sleep(30_000);
    }
  }
}
