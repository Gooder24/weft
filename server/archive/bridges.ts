// Older history through the bridges: when Weft reaches the oldest message the archive has of a Messenger, Instagram or
// Teams room, the bridge fetches one more page from the network (its GET /history, patched in), as the network's web
// client does on scrolling up. Teams may also be paged back whole ahead of time (`archive history teams`).
import type { Database } from 'bun:sqlite';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { join, normalize } from 'node:path';
import { adminNote } from '../../app/src/chat-note.ts';
import { splitext } from '../lib/mimetypes.ts';
import { isRecord, pyStrip } from '../lib/py.ts';
import { ADD_MEDIA, KINDS, MAX_MEDIA, mediaName, MEDIA_KINDS } from './core.ts';
import { write, type Row } from './db.ts';
import { Locks } from './media.ts';

type Json = Record<string, unknown>;

/** Bridges patched with messenger-archivefetch.patch (Instagram: instagram-archivefetch.patch, Teams its own). */
export const BRIDGES: Record<string, string> = {
  messenger: 'http://127.0.0.1:29325', instagram: 'http://127.0.0.1:29326', teams: 'http://127.0.0.1:29330',
  outlook: 'http://127.0.0.1:29330', // no history of its own, only a mail's file (fetchOutlookFile)
};
/** Networks `history` may page back whole ahead of time (Karchi's yes, 2026-11-27); Meta's only as Weft scrolls. */
export const HISTORY_AHEAD = new Set(['teams']);

/** The bridge could not fetch now (Meta slow, bridge restarting): Weft asks again later. */
export class BridgeDown extends Error {
  override name = 'BridgeDown';
}
/** Pages came back without a message to show yet (only reactions, calls, unsent messages): Weft asks again. */
export class StillEmpty extends Error {
  override name = 'StillEmpty';
}

// fetched.done: 0 still paging, 1 reached the chat's start, 2 the bridge cannot page this room (retried after a day)
const GAVE_UP_RETRY = 86400;
const MAX_EMPTY = 20; // pages in a row with nothing to show (undecryptable stretch, only calls): the bridge gives up there
const MAX_EMPTY_AHEAD = 500; // Teams: a meeting chat can hold long runs of system notes; also ends cursors that go in a circle
const roomLocks = new Locks();
const now = () => Date.now() / 1000;

export type Bridges = { media: string; tokenFile: string };
type State = { cursor: string; before_id: string | null; before_ts: number | null; done: number; fails: number; failed_at: number | null; empty: number };
type Page = { messages?: unknown; cursor?: unknown; has_more?: unknown };

const messagesOf = (page: Page | null) => (Array.isArray(page?.messages) ? page.messages : []).filter((m): m is Json => isRecord(m) && Boolean(m.id));

/** One page older than what the archive has of the room, oldest first; null when the bridge cannot page it. */
async function bridgePage(cfg: Bridges, network: string, room: string, owner: string, st: Pick<State, 'cursor' | 'before_id' | 'before_ts'>): Promise<Page | null> {
  const args = new URLSearchParams({ room, user: owner, cursor: st.cursor || '' });
  if (st.before_id) args.set('before_id', st.before_id), args.set('before_ts', String(st.before_ts));
  let res: Response;
  try {
    res = await fetch(`${BRIDGES[network]}/history?${args}`, {
      headers: { Authorization: `Bearer ${readFileSync(cfg.tokenFile, 'utf8').trim()}` }, signal: AbortSignal.timeout(100_000),
    });
  } catch (e) {
    throw new BridgeDown(`${network}: ${e instanceof Error ? e.message : e}`);
  }
  if (res.status === 404 || res.status === 501) return null; // not a portal of it, or nothing bridged to start from
  if (!res.ok) throw new BridgeDown(`${network} ${res.status}: ${(await res.text()).slice(0, 200)}`);
  try {
    const data: unknown = await res.json();
    return isRecord(data) ? data : {};
  } catch (e) {
    throw new BridgeDown(`${network}: ${e instanceof Error ? e.message : e}`);
  }
}

/** message_media rows for the files the bridge saved into ./media/<network>/ while converting a page. */
function bridgeMedia(cfg: Bridges, network: string, room: string, m: Json): Row[] {
  const out: Row[] = [];
  const parts = Array.isArray(m.parts) ? m.parts : [];
  parts.forEach((p: unknown, i) => {
    if (!isRecord(p)) return;
    const f = String(p.file || ''), kind = typeof p.kind === 'string' && Object.hasOwn(MEDIA_KINDS, p.kind) ? MEDIA_KINDS[p.kind] : undefined;
    if (!f || !kind) return;
    const rel = normalize(f);
    const full = join(cfg.media, rel);
    if (!rel.startsWith(`${network}/`) || rel.split('/').includes('..') || !existsSync(full) || !statSync(full).isFile()) return;
    const num = (k: string) => (typeof p[k] === 'number' && Number.isInteger(p[k]) && (p[k] as number) > 0 ? (p[k] as number) : null);
    out.push([`bridge:${room}:${m.id}`, i, rel, kind, String(p.mime || 'application/octet-stream'), statSync(full).size, `bridge:${rel}`,
      num('w'), num('h'), num('duration'), null]);
  });
  return out;
}

const partsOf = (m: Json) => (Array.isArray(m.parts) ? m.parts : []).filter(isRecord);
/** Whether the network wrote the message, not a person (the bridge's `admin` of every part). */
const admin = (m: Json) => partsOf(m).length > 0 && partsOf(m).every((p) => p.admin === true);
const keepMedia = (c: Database, cfg: Bridges, network: string, room: string, msgs: Json[]) => {
  const add = c.prepare(ADD_MEDIA);
  for (const m of msgs) for (const r of bridgeMedia(cfg, network, room, m)) add.run(...r);
};
const partBody = (p: Json) => (p.kind === 'm.sticker' ? '[Nálepka]' : (typeof p.kind === 'string' && KINDS[p.kind]) || pyStrip(String(p.body ?? '')));

function readState(c: Database, room: string): State {
  const row = c.query('SELECT cursor, before_id, before_ts, done, fails, failed_at, empty FROM fetched WHERE room=?').values(room)[0];
  if (!row) return { cursor: '', before_id: null, before_ts: null, done: 0, fails: 0, failed_at: null, empty: 0 };
  const [cursor, beforeId, beforeTs, done, fails, failedAt, empty] = row;
  return { cursor: String(cursor), before_id: beforeId as string | null, before_ts: beforeTs as number | null, done: Number(done),
    fails: Number(fails), failed_at: failedAt as number | null, empty: Number(empty) };
}

/** Pages back until a page brings messages (at most ten per call, MAX_EMPTY in a row across calls). False: the bridge
 *  has nothing more. hasOlder() tells whether another request fetched meanwhile. */
export function fetchMore(c: Database, cfg: Bridges, network: string, room: string, owner: string, hasOlder: () => boolean) {
  return roomLocks.with(room, async () => {
    if (hasOlder()) return true;
    const st = readState(c, room);
    if (st.done === 1 || (st.done === 2 && now() - (st.failed_at ?? 0) < GAVE_UP_RETRY)) return false;
    if (st.done === 2) st.empty = 0; // a day later: one more try
    const ahead = HISTORY_AHEAD.has(network);
    for (let n = 0; n < 10; n++) {
      let page: Page | null;
      try {
        page = await bridgePage(cfg, network, room, owner, st);
      } catch (e) {
        c.run(`INSERT INTO fetched (room, fails, failed_at) VALUES (?, 1, ?) ON CONFLICT (room)
            DO UPDATE SET fails = fails + 1, failed_at = excluded.failed_at`, [room, now()]);
        throw e;
      }
      const msgs = messagesOf(page);
      const body = (m: Json) => partsOf(m).map(partBody).filter(Boolean).join(' ');
      const kept = msgs.filter(body);
      const rows = kept.map((m): Row => [`bridge:${room}:${m.id}`, `bridge:${room}`, Number(m.ts), m.me ? '' : String(m.sender), Number(Boolean(m.me)), body(m)]);
      const pageCursor = String(page?.cursor ?? '');
      const { added, done } = write(c, () => {
        c.run("INSERT INTO chats VALUES (?, ?, NULL, ?, 'bridge') ON CONFLICT (id) DO NOTHING", [`bridge:${room}`, network, room]);
        const add = c.prepare('INSERT OR IGNORE INTO messages VALUES (?,?,?,?,?,?)');
        let changed = 0;
        for (const r of rows) changed += add.run(...r).changes;
        keepMedia(c, cfg, network, room, msgs);
        const note = c.prepare('INSERT OR IGNORE INTO chat_notes VALUES (?)');
        for (const [i, r] of rows.entries()) if (admin(kept[i]!) && adminNote(String(r[5]))) note.run(r[0]!);
        const oldest = msgs.reduce<Json | null>((o, m) => (o === null || Number(m.ts) < Number(o.ts) ? m : o), null);
        const advanced = !['', st.cursor].includes(pageCursor); // Teams: only a new page cursor is progress
        const moved = oldest !== null || advanced;
        st.empty = (ahead ? changed > 0 : rows.length > 0) ? 0 : st.empty + 1;
        st.cursor = pageCursor || st.cursor;
        st.failed_at = null;
        // Teams' bridge says has_more false only at the chat's start, also on an empty page, and its empty pages
        // (system notes) go on while the cursor does; Meta's say it also when they cannot page.
        st.done = page === null ? 2 : ahead ? (!page.has_more ? 1 : advanced && st.empty < MAX_EMPTY_AHEAD ? 0 : 2)
          : !moved || st.empty >= MAX_EMPTY ? 2 : page.has_more ? 0 : 1;
        if (st.done === 2) st.failed_at = now();
        if (oldest) (st.before_id = String(oldest.id)), (st.before_ts = Number(oldest.ts));
        c.run(`INSERT INTO fetched VALUES (?, ?, ?, ?, ?, 0, ?, ?) ON CONFLICT (room)
            DO UPDATE SET cursor=excluded.cursor, before_id=excluded.before_id, before_ts=excluded.before_ts,
            done=excluded.done, fails=0, failed_at=excluded.failed_at, empty=excluded.empty`,
          [room, st.cursor, st.before_id, st.before_ts, st.done, st.failed_at, st.empty]);
        return { added: changed > 0, done: st.done };
      });
      if (ahead ? added : rows.length) return true; // Teams: only something new ends the call
      if (done) return false;
    }
    throw new StillEmpty();
  });
}

/** (network, done, reachedStart) for a room a bridge can page back, else null. done also covers a room the bridge gave
 *  up on (for a day) and one resting six hours after three failed fetches in a row; there the exports fill in below
 *  what was fetched, with the note where they end. */
export function bridgeState(c: Database, cfg: Bridges, room: string): [string, boolean, boolean] | null {
  const row = c.query("SELECT network FROM chats WHERE id=? AND source='matrix'").values(room)[0];
  const network = row?.[0];
  if (typeof network !== 'string' || !Object.hasOwn(BRIDGES, network) || !existsSync(cfg.tokenFile)) return null;
  const st = c.query('SELECT done, fails, failed_at FROM fetched WHERE room=?').values(room)[0];
  const [done, fails, failedAt] = st ? [Number(st[0]), Number(st[1]), st[2] as number | null] : [0, 0, null];
  const age = now() - (failedAt ?? 0);
  const resting = fails >= 3 && age < 6 * 3600;
  return [network, done === 1 || (done === 2 && age < GAVE_UP_RETRY) || resting, done === 1];
}

/** Every room of the network paged back to its chat's start now, so Ctrl+K finds all of it (`archive history`). */
export async function historyAhead(c: Database, cfg: Bridges, network: string, owner: string, log: (s: string) => void = console.log) {
  const rooms = c.query("SELECT id FROM chats WHERE source = 'matrix' AND network = ? ORDER BY id").values(network).map((r) => String(r[0]));
  const count = (room: string) => Number(c.query('SELECT count(*) FROM messages WHERE chat = ?').values(`bridge:${room}`)[0]![0]);
  for (const [n, room] of rooms.entries()) {
    let downs = 0;
    // asked now: a room held after a failed or empty page (a day, six hours) is tried again
    c.run(`UPDATE fetched SET done = CASE done WHEN 2 THEN 0 ELSE done END, empty = CASE done WHEN 2 THEN 0 ELSE empty END,
        fails = 0, failed_at = NULL WHERE room = ? AND done != 1`, [room]);
    for (let st = bridgeState(c, cfg, room); st && !st[1]; st = bridgeState(c, cfg, room)) {
      try {
        await fetchMore(c, cfg, network, room, owner, () => false);
      } catch (e) {
        if (e instanceof StillEmpty) continue;
        if (!(e instanceof BridgeDown)) throw e;
        downs++;
        log(`history: ${room}: ${e.message}`);
        if (downs >= 3) break;
        await Bun.sleep(60_000);
      }
    }
    log(`history: ${n + 1}/${rooms.length} ${room}: ${count(room)} older messages`);
  }
}

/** The row of a voice message's file (message_media), or null when it cannot be had. Pages the bridge brought before
 *  2026-12-29 kept only „[Zvuková správa]“: the page of that one message is then asked for once more, when Karchi
 *  plays it, and every voice message in it keeps its file. */
export async function voiceFile(c: Database, cfg: Bridges, id: string, owner: string): Promise<number | null> {
  const row = c.query('SELECT m.chat, m.ts, c.network, c.room, m.body FROM messages m JOIN chats c ON c.id = m.chat WHERE m.id = ?').values(id)[0];
  if (!row) return null;
  const [chat, ts, network, room] = [String(row[0]), Number(row[1]), String(row[2]), String(row[3])];
  const file = () => c.query("SELECT rowid FROM message_media WHERE message = ? AND kind = 'audio' ORDER BY position LIMIT 1").values(id)[0]?.[0] as number | undefined;
  if (file()) return file()!;
  if (chat !== `bridge:${room}` || !['messenger', 'instagram'].includes(network) || !String(row[4]).includes(KINDS['m.audio']!)) return null;
  return roomLocks.with(room, async () => {
    if (file()) return file()!;
    const native = (full: unknown) => String(full).slice(chat.length + 1);
    const newer = c.query('SELECT id, ts FROM messages WHERE chat = ? AND ts > ? ORDER BY ts, id LIMIT 1').values(chat, ts)[0];
    const from = { cursor: '', before_id: newer ? native(newer[0]) : null, before_ts: newer ? Number(newer[1]) : null };
    // An encrypted Messenger chat's older, unencrypted part is a thread of its own, reached only by its cursor. Its
    // number is past what JS holds exactly, so it stays text.
    const open = /"open_thread_id":(\d+)/.exec(readState(c, room).cursor)?.[1];
    if (open && native(id).startsWith('fb:')) {
      from.cursor = from.before_id?.startsWith('fb:')
        ? `{"timestamp":${from.before_ts},"open_thread_id":${open},"message_id":${JSON.stringify(from.before_id.slice(3))}}` : `{"open_thread_id":${open}}`;
    }
    const msgs = messagesOf(await bridgePage(cfg, network, room, owner, from));
    write(c, () => keepMedia(c, cfg, network, room, msgs));
    return file() ?? null;
  });
}

/** One file of an Outlook mail, its path under ./media: asked of the bridge the first time Weft opens it, then kept. */
export function fetchOutlookFile(c: Database, cfg: Bridges, rowid: number, uri: string) {
  return roomLocks.with(`file:${rowid}`, async () => {
    const row = c.query('SELECT path, bytes FROM message_media WHERE rowid = ?').values(rowid)[0];
    if (row?.[0]) return String(row[0]);
    if (Number(row?.[1] ?? 0) > MAX_MEDIA) throw new Error('too large');
    const res = await fetch(`${BRIDGES.outlook}/attachment?${new URLSearchParams({ uri })}`, {
      headers: { Authorization: `Bearer ${readFileSync(cfg.tokenFile, 'utf8').trim()}` }, signal: AbortSignal.timeout(100_000),
    });
    if (!res.ok) throw new Error(`outlook ${res.status}`);
    const data = new Uint8Array(await res.arrayBuffer());
    if (data.length > MAX_MEDIA) throw new Error('too large');
    const ext = splitext(mediaName(uri, null))[1].toLowerCase();
    const rel = `outlook/${createHash('sha256').update(data).digest('hex')}${/^\.[a-z0-9]{1,9}$/.test(ext) ? ext : ''}`;
    const full = join(cfg.media, rel);
    if (!existsSync(full)) {
      mkdirSync(join(cfg.media, 'outlook'), { recursive: true, mode: 0o700 });
      writeFileSync(`${full}.${rowid}`, data, { mode: 0o600 });
      renameSync(`${full}.${rowid}`, full);
    }
    c.run('UPDATE message_media SET path = ?, bytes = ? WHERE rowid = ?', [rel, data.length, rowid]);
    return rel;
  });
}
