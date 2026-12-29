// What the archive answers, read from archive.db (archive.py's functions of the same names, same SQL): old
// conversations, a room's older messages and their files, search, the gallery, a person's counts, read receipts.
import { Database } from 'bun:sqlite';
import { chatNote } from '../../app/src/chat-note.ts';
import { findCode } from '../../app/src/mail-code.ts';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { splitext } from '../lib/mimetypes.ts';
import { isoMs, isRecord, PY_SPACE, pyStr, pyStrip, unquote, field } from '../lib/py.ts';
import { hasHistory, type Row } from './db.ts';

type Json = Record<string, unknown>;

export const KINDS: Record<string, string> = { 'm.image': '[Fotka]', 'm.video': '[Video]', 'm.audio': '[Zvuková správa]', 'm.file': '[Súbor]' };
export const MEDIA_KINDS: Record<string, string> = { 'm.image': 'image', 'm.video': 'video', 'm.audio': 'audio', 'm.file': 'file' };
const MEDIA_COLS = 'message, position, path, kind, mime, bytes, original_uri, w, h, duration, thumb';
export const ADD_MEDIA = `INSERT OR IGNORE INTO message_media (${MEDIA_COLS}) VALUES (?,?,?,?,?,?,?,?,?,?,?)`;
export const MAX_MEDIA = 50_000_000; // bigger attachments stay on the homeserver or at Meta
export const PROTOCOLS: Record<string, string> = {
  whatsapp: 'whatsapp', facebookgo: 'messenger', facebook: 'messenger', instagramgo: 'instagram',
  instagram: 'instagram', discordgo: 'discord', discord: 'discord', teams: 'teams',
};
const S = `[${PY_SPACE}]`;
export const DISCORD_CDN = new RegExp(`^https://cdn\\.discordapp\\.com/attachments/\\p{Nd}+/\\p{Nd}+/[^?#/${PY_SPACE}]+$`, 'u');

/** A file of an Outlook mail the archive has not taken yet: the bridge gives it by this address (matrix-microsoft files.go). */
export const OUTLOOK_FILE = 'outlook-attachment/';
/** An attachment not on asus whose network still gives it once Weft asks. */
export const askable = (uri: string) => DISCORD_CDN.test(uri) || uri.startsWith(OUTLOOK_FILE);

/** Python's isinstance(v, int) as SQLite stores it (True is 1). */
const pyIntOf = (v: unknown) => (typeof v === 'boolean' ? Number(v) : typeof v === 'number' && Number.isInteger(v) ? v : null);
const positive = (v: unknown) => {
  const n = pyIntOf(v);
  return n !== null && n > 0 ? n : null;
};
const lookup = <T>(table: Record<string, T>, k: unknown) => (typeof k === 'string' && Object.hasOwn(table, k) ? table[k] : undefined);

// ---------------------------------------------------------------- Discord attachments and polls of collected history

/** message_media rows, without a file yet, for a collected Discord message's attachments. */
function discordMediaRows(message: string, raw: unknown): Row[] {
  const out: Row[] = [];
  const list = field(raw, 'attachments');
  if (list !== undefined && list !== null && !Array.isArray(list) && list !== '' && list !== 0 && list !== false) throw new TypeError('attachments');
  for (const [i, a] of (Array.isArray(list) ? list : []).entries()) {
    if (!isRecord(a)) throw new TypeError('attachment');
    const uri = pyStr(a.url || '').split('?')[0]!;
    if (!DISCORD_CDN.test(uri)) continue;
    const mime = pyStrip(pyStr(a.content_type || 'application/octet-stream').split(';')[0]!);
    const kind = ['image', 'video', 'audio'].find((k) => mime.startsWith(`${k}/`)) ?? 'file';
    out.push([message, i, null, kind, mime, positive(a.size), uri, positive(a.width), positive(a.height), null, null]);
  }
  return out;
}

/** Rows for the attachments of collected Discord messages that have none yet; the files stay at Discord. */
export function indexDiscordMedia(c: Database) {
  if (!hasHistory(c)) return 0;
  const rows: Row[] = [];
  for (const [message, raw] of c.query(`SELECT h.message, h.raw FROM history_data h WHERE h.network = 'discord'
      AND h.raw LIKE '%"attachments":[{%' AND NOT EXISTS (SELECT 1 FROM message_media mm WHERE mm.message = h.message)`).values()) {
    try {
      rows.push(...discordMediaRows(String(message), JSON.parse(String(raw))));
    } catch {
      continue;
    }
  }
  if (rows.length) {
    const add = c.prepare(ADD_MEDIA);
    c.transaction(() => {
      for (const r of rows) add.run(...r);
    })();
  }
  return rows.length;
}

/** A collected Discord poll as Weft draws it: answers with Discord's counts as they stood when collected. */
function discordPoll(p: unknown) {
  if (!isRecord(p)) return null;
  const text = (m: unknown) => {
    if (!isRecord(m)) throw new TypeError('poll media');
    const e = m.emoji || {};
    const t = m.text || '';
    if (!isRecord(e)) throw new TypeError('emoji');
    if (e.name && !e.id) return pyStrip(`${pyStr(e.name)} ${pyStr(t)}`);
    return t ? pyStr(t) : e.name ? `:${pyStr(e.name)}:` : '';
  };
  const items = (v: unknown) => (Array.isArray(v) ? v : v ? (() => { throw new TypeError('list'); })() : []);
  const answers = items(p.answers).filter((a) => isRecord(a) && 'answer_id' in a).map((a) => ({ id: pyStr(field(a, 'answer_id')), text: text(field(a, 'poll_media') || {}) }));
  const results = p.results || {};
  if (!isRecord(results)) throw new TypeError('results');
  const counts: Json = {};
  for (const c of items(results.answer_counts)) if (isRecord(c) && 'id' in c) counts[pyStr(c.id)] = 'count' in c ? c.count : 0;
  let expiry: number | null = null;
  if (p.expiry) {
    if (typeof p.expiry !== 'string') throw new TypeError('expiry');
    try {
      expiry = isoMs(p.expiry);
    } catch {
      expiry = null;
    }
  }
  return {
    question: text(p.question || {}), answers, multi: Boolean(p.allow_multiselect), counts,
    mine: items(results.answer_counts).filter((c) => isRecord(c) && c.me_voted).map((c) => pyStr(field(c, 'id'))),
    closed: Boolean(results.is_finalized), expiry,
  };
}

/** f.get(k, '?') as text. */
const or = (f: Json, k: string) => pyStr(Object.hasOwn(f, k) ? f[k] : '?');

/** What Discord's poll result message (type 46) says, from its poll_result embed. */
function pollEndBody(m: Json) {
  const f: Json = {};
  for (const e of Array.isArray(m.embeds) ? m.embeds : []) {
    if (field(e, 'type') !== 'poll_result') continue;
    const fields = field(e, 'fields');
    for (const x of Array.isArray(fields) ? fields : []) f[pyStr(field(x, 'name') ?? null)] = field(x, 'value') ?? null;
  }
  if (!f.poll_question_text) return null;
  let win = f.victor_answer_text ? pyStr(f.victor_answer_text) : '';
  if (f.victor_answer_emoji_name && !f.victor_answer_emoji_id) win = pyStrip(`${pyStr(f.victor_answer_emoji_name)} ${win}`);
  return `Anketa skončila: ${pyStr(f.poll_question_text)}${win
    ? `\nVyhrala odpoveď: ${win} (${or(f, 'victor_answer_votes')} z ${or(f, 'total_votes')} hlasov)` : ''}`;
}

/** {message id: {poll} or {body}} for the collected Discord polls and poll results among ids. */
export function messagePolls(c: Database, ids: string[]) {
  const out = new Map<string, Json>();
  if (!hasHistory(c)) return out;
  for (let i = 0; i < ids.length; i += 500) {
    const chunk = ids.slice(i, i + 500);
    for (const [msg, raw] of c.query(`SELECT message, raw FROM history_data WHERE network = 'discord'
        AND message IN (${chunk.map(() => '?').join(',')}) AND (raw LIKE '%"poll":{%' OR raw LIKE '%"type":46%')`).values(...chunk)) {
      let poll: ReturnType<typeof discordPoll>, body: string | null;
      try {
        const m = JSON.parse(String(raw));
        if (!isRecord(m)) continue;
        poll = discordPoll(m.poll);
        body = m.type === 46 ? pollEndBody(m) : null;
      } catch {
        continue;
      }
      if (poll && poll.answers.length) out.set(String(msg), { poll });
      else if (body) out.set(String(msg), { body });
    }
  }
  return out;
}

/** The name a downloaded attachment gets: Discord's own, else what the export or the bridge called it. */
export function mediaName(uri: string, path: string | null) {
  if (uri.startsWith('gmail-attachment/')) return unquote(uri.slice(uri.indexOf('/') + 1));
  if (askable(uri)) return unquote(uri.slice(uri.lastIndexOf('/') + 1));
  const bare = uri.split('?')[0]!;
  const name = !uri.startsWith('mxc://') ? bare.slice(bare.lastIndexOf('/') + 1) : '';
  return name.includes('.') ? name : `subor${splitext(path ?? '')[1]}`;
}

/** {message id: [{id, name, kind, mime, size}]} of the attachments Weft can download (/_archive/media/{id}). */
export function messageFiles(c: Database, ids: string[]) {
  const out = new Map<string, Json[]>();
  for (let i = 0; i < ids.length; i += 500) {
    const chunk = ids.slice(i, i + 500);
    for (const [rowid, msg, kind, mime, size, uri, path, w, h, dur] of c.query(`SELECT rowid, message, kind, mime, bytes, original_uri,
        path, w, h, duration FROM message_media WHERE message IN (${chunk.map(() => '?').join(',')}) ORDER BY message, position`).values(...chunk)) {
      const u = String(uri);
      if (!(path || u.startsWith('mxc://') || askable(u))) continue;
      // here: the file is on asus or the homeserver, so Weft may show it in place (a Discord or Outlook one waits for a click)
      const list = out.get(String(msg)) ?? [];
      list.push({ id: rowid, name: mediaName(u, path as string | null), kind, mime, size, here: Boolean(path || u.startsWith('mxc://')),
        ...(w && h ? { w, h } : {}), ...(dur ? { dur } : {}) });
      out.set(String(msg), list);
    }
  }
  return out;
}

/** Which of the messages the bridge said the network itself wrote (chat_notes). */
function noted(c: Database, ids: string[]) {
  const out = new Set<string>();
  for (let i = 0; i < ids.length; i += 500) {
    const chunk = ids.slice(i, i + 500);
    for (const [id] of c.query(`SELECT message FROM chat_notes WHERE message IN (${chunk.map(() => '?').join(',')})`).values(...chunk)) out.add(String(id));
  }
  return out;
}

/** {message id: {files?, poll?, body?, note?}} for archive rows: a poll result's own words replace its placeholder. */
export function messageExtras(c: Database, ids: string[]) {
  const files = messageFiles(c, ids), polls = messagePolls(c, ids), notes = noted(c, ids);
  return new Map(ids.map((i) => [i, { ...(files.has(i) ? { files: files.get(i) } : {}), ...(polls.get(i) ?? {}), ...(notes.has(i) ? { note: true } : {}) }]));
}

// ---------------------------------------------------------------- homeserver messages

/** The attachment of a homeserver message as a message_media row, or null. */
export function matrixMedia(ev: Json): Row | null {
  const c = ev.content || {};
  const kind = lookup(MEDIA_KINDS, field(c, 'msgtype'));
  if (!kind || !pyStr(field(c, 'url') || '').startsWith('mxc://')) return null;
  const info = isRecord(field(c, 'info')) ? (field(c, 'info') as Json) : {};
  const thumb = pyStr(info.thumbnail_url || '').startsWith('mxc://') ? (info.thumbnail_url as string) : null;
  return [String(ev.event_id), 0, null, kind, pyStr(info.mimetype || 'application/octet-stream'), pyIntOf(info.size), String(field(c, 'url')),
    pyIntOf(info.w), pyIntOf(info.h), pyIntOf(info.duration), thumb];
}

const QUOTE = /^(> [^\n]*\n)+\n/;

export function matrixBody(ev: Json) {
  const c = ev.content || {};
  if (ev.type === 'm.sticker') return '[Nálepka]';
  const body = pyStrip(pyStr(field(c, 'body') || '').replace(QUOTE, ''));
  const kind = lookup(KINDS, field(c, 'msgtype'));
  if (kind) {
    const filename = field(c, 'filename');
    return filename && body !== filename ? pyStrip(`${kind} ${body}`) : kind;
  }
  return body;
}

// ---------------------------------------------------------------- old conversations

// A native event at the same millisecond identifies the exported event. Older portals round times to seconds: there
// the text must agree too. A whole covered time range is not evidence that the bridge retained every message in it.
export const NATIVE_DUPLICATE = `EXISTS (SELECT 1 FROM messages n JOIN chats nc ON nc.id=n.chat
    WHERE nc.room=c.room AND nc.source IN ('matrix','bridge')
      AND n.ts >= (m.ts/1000)*1000 AND n.ts < (m.ts/1000)*1000+1000
      AND (n.ts=m.ts OR n.body=m.body))`;

export const HISTORY_VISIBLE = `(c.source!='history' OR c.room LIKE 'archive:%' OR NOT EXISTS (
    SELECT 1 FROM history_native hn JOIN messages n ON n.id=hn.native_id WHERE hn.message=m.id))`;

/** A room of more chats than this pages the old way, sorting the whole room (SQLite's compound SELECT has a cap). */
const PAGE_CHATS = 50;

/** One page of a room's archived messages, newest first: rows [id, ts, sender, me, body] older than (before, afterId)
 *  that pass `where` (SQL over m and c, its values in `args`). A room is one or a few chats, and (chat, ts) keeps each
 *  chat's messages by time already: every chat gives its newest `limit` from the end of that index, and SQLite merges
 *  them (times past 2^53 are not JS numbers), instead of reading and sorting the whole room. */
export function historyPage(c: Database, room: string, where: string, args: (string | number)[], before: number, afterId: string, limit: number) {
  const page = (by: string) => `SELECT m.id AS id, m.ts AS ts, m.sender AS sender, m.me AS me, m.body AS body
      FROM messages m JOIN chats c ON c.id = m.chat
      WHERE ${by} AND ${HISTORY_VISIBLE} AND ${where} AND m.ts <= ? AND (m.ts < ? OR (m.ts = ? AND m.id < ?))
      ORDER BY m.ts DESC, m.id DESC LIMIT ?`;
  const rest = [...args, before, before, before, afterId, limit];
  const chats = c.query("SELECT c.id FROM chats c WHERE COALESCE(c.room,'archive:'||c.id) = ?").values(room).map((r) => String(r[0]));
  if (!chats.length) return [];
  if (chats.length > PAGE_CHATS) return c.query(page("COALESCE(c.room,'archive:'||c.id) = ?")).values(room, ...rest);
  if (chats.length === 1) return c.query(page('m.chat = ?')).values(chats[0]!, ...rest);
  return c.query(`${chats.map(() => `SELECT * FROM (${page('m.chat = ?')})`).join(' UNION ALL ')} ORDER BY ts DESC, id DESC LIMIT ?`)
    .values(...chats.flatMap((chat) => [chat, ...rest]), limit);
}

/** A conversation that is no live room's history: no room, or its own read-only archive identity. */
const UNLINKED = "(c.room IS NULL OR c.room = 'archive:' || c.id)";

const IG_CHAT = /^instagram:(?:inbox|message_requests)\/([a-z0-9._]+)_\p{Nd}+$/u;
const ANGLE_MAIL = new RegExp(`<([^<>@${PY_SPACE}]+@[^<>${PY_SPACE}]+)>${S}*(?=\\n?$)`);
const BARE_MAIL = new RegExp(`^${S}*([^<>@${PY_SPACE}]+@[^<>${PY_SPACE}]+)${S}*$`);

/** How each unlinked conversation's person can be written to again, by its chat id: Instagram by the export's
 *  username, WhatsApp by the history's JID, Gmail and Outlook by mail to the newest sender. */
export function reach(c: Database) {
  const out = new Map<string, Json>();
  // These start from the few chats of one network and read only their messages through (chat, ts); CROSS JOIN keeps
  // SQLite from walking every message of the archive in that index's order instead (5x slower on 300k messages).
  const others = new Map(c.query(`SELECT c.id, count(DISTINCT m.sender) FROM chats c CROSS JOIN messages m ON m.chat = c.id
      WHERE ${UNLINKED} AND c.network = 'instagram' AND m.me = 0 GROUP BY c.id`).values().map((r) => [String(r[0]), Number(r[1])]));
  for (const [chat] of c.query(`SELECT id FROM chats c WHERE ${UNLINKED} AND network = 'instagram'`).values()) {
    const m = IG_CHAT.exec(String(chat));
    if (m && m[1] !== 'instagramuser' && (others.get(String(chat)) ?? 0) <= 1) out.set(String(chat), { app: 'instagram', query: m[1] });
  }
  if (hasHistory(c)) {
    for (const [chat, jid] of c.query(`SELECT x.chat, min(h.chat) FROM history_data h JOIN messages x ON x.id = h.message
        JOIN chats c ON c.id = x.chat WHERE ${UNLINKED} AND h.network = 'whatsapp' GROUP BY x.chat`).values()) {
      const s = String(jid);
      const at = s.indexOf('@');
      const user = at < 0 ? s : s.slice(0, at), server = at < 0 ? '' : s.slice(at + 1);
      if (/^\d+$/.test(user) && server === 'lid') out.set(String(chat), { app: 'whatsapp', id: `lid-${user}` });
      else if (/^\d+$/.test(user) && user !== '0' && server === 's.whatsapp.net') out.set(String(chat), { app: 'whatsapp', id: `+${user}` });
    }
  }
  // SQLite takes the other columns from the row with max(ts): the newest mail someone else sent.
  for (const [chat, network, title, sender] of c.query(`SELECT c.id, c.network, c.title, m.sender, max(m.ts) FROM chats c
      CROSS JOIN messages m ON m.chat = c.id WHERE c.network IN ('gmail', 'outlook') AND c.room LIKE 'archive:%' AND m.me = 0
      GROUP BY c.id`).values()) {
    const addr = ANGLE_MAIL.exec(String(sender)) ?? BARE_MAIL.exec(String(sender));
    if (!addr) continue;
    const t = String(title ?? '');
    const sep = t.indexOf(' · ');
    const account = sep < 0 ? t : t.slice(0, sep);
    let subject = sep < 0 ? '' : t.slice(sep + 3);
    subject = /^re:/i.test(subject) ? subject : subject ? `Re: ${subject}` : '';
    out.set(String(chat), { app: network, mail: addr[1], subject, account });
  }
  return out;
}

/** An archived conversation becomes the history of a live room: Weft found its person on the bridge. The old chats
 *  joined to it go along. Runs inside the caller's write transaction. */
export function linkChat(c: Database, chat: string, room: string) {
  chat = chat.replace(/^archive:/, '');
  const n = c.run(`UPDATE chats AS c SET room = ? WHERE id = ? AND network NOT IN ('gmail', 'outlook') AND ${UNLINKED}`, [room, chat]).changes;
  if (n) {
    c.run('UPDATE chats SET room = ? WHERE room = ? AND id != ?', [room, `archive:${chat}`, chat]);
    c.run('DELETE FROM unlinked WHERE chat = ?', [chat]);
  }
  return n === 1;
}

/** Two old chats of one person become one conversation, `into`'s. The way back: `archive unlink <chat>`. */
export function joinChat(c: Database, chat: string, into: string) {
  chat = chat.replace(/^archive:/, '');
  into = into.replace(/^archive:/, '');
  return c.transaction(() => {
    const ok = Number(c.query(`SELECT count(*) FROM chats AS c WHERE id IN (?, ?) AND network NOT IN ('gmail', 'outlook') AND ${UNLINKED}
        AND network = (SELECT network FROM chats WHERE id = ?)`).values(chat, into, into)[0]![0]) === 2 && chat !== into;
    if (ok) {
      c.run('UPDATE chats SET room = ? WHERE id IN (?, ?) OR room = ?', [`archive:${into}`, chat, into, `archive:${chat}`]);
      c.run('UPDATE joined SET target = ? WHERE target = ?', [into, chat]);
      c.run('INSERT OR REPLACE INTO joined (chat, target) VALUES (?, ?)', [chat, into]);
    }
    return ok;
  })();
}

/** The way back from linkChat: the conversation is again its own read-only chat in the archive, with the old chats
 *  that went along joined to it again. A joined chat leaves its conversation. */
export function unlinkChat(c: Database, chat: string) {
  chat = chat.replace(/^archive:/, '');
  return c.transaction(() => {
    const room = c.query('SELECT room FROM chats WHERE id = ?').values(chat)[0]?.[0] as string | null | undefined;
    const n = c.run(`UPDATE chats AS c SET room = 'archive:' || id WHERE id = ? AND source NOT IN ('matrix', 'bridge', 'gmail', 'outlook') AND NOT ${UNLINKED}`,
      [chat]).changes;
    if (n) {
      c.run('DELETE FROM joined WHERE chat = ?', [chat]);
      c.run('INSERT OR IGNORE INTO unlinked VALUES (?)', [chat]);
      if (!String(room).startsWith('archive:')) {
        c.run('UPDATE chats SET room = ? WHERE room = ? AND id IN (SELECT chat FROM joined WHERE target = ?)', [`archive:${chat}`, room ?? null, chat]);
      }
    }
    return n === 1;
  })();
}

/** Whether a mail carries a one-time code (the corner window's rule, app/src/mail-code.ts), read from the whole mail:
 *  Weft gets only the first 500 characters, and a code often stands further down (23 of 55 in real mail). Mail never
 *  changes, so each is read once, one at a time. */
const codeOf = new Map<string, boolean>();
/** Only mail of these last days gets the word: what comes into the inbox is new, and reading years of mail would
 *  push the archive past its memory limit. */
const CODE_DAYS = 45;
function codeMail(c: Database, id: string, title: string) {
  let hit = codeOf.get(id);
  if (hit === undefined) {
    if (codeOf.size > 100_000) codeOf.clear();
    const [body] = (c.query('SELECT substr(body,1,8000) FROM messages WHERE id=?').values(id)[0] || ['']) as [string | null];
    hit = !!findCode(title.includes(' · ') ? title.slice(title.indexOf(' · ') + 3) : title, String(body || ''));
    codeOf.set(id, hit);
  }
  return hit;
}

/** Every old chat with its newest message. Unlinked exports remain real conversations, with an explicitly read-only
 *  archive identity. A mail thread whose every mail is gone from the mailbox (mail_gone) is left out, one with some
 *  still there shows its newest of those. */
export function conversations(c: Database) {
  const to = reach(c);
  const recent = Date.now() - CODE_DAYS * 86_400_000;
  // CROSS JOIN: chat by chat, each one's newest message. Left to choose, SQLite walks every message by time
  // (messages_ts) for the ORDER BY and asks the inner question for each of them.
  const rows = c.query(`SELECT c.id,c.network,c.title,COALESCE(c.room,'archive:'||c.id),m.id,m.ts,m.sender,m.me,substr(m.body,1,500),
        c.network IN ('gmail','outlook') AND NOT m.me
      FROM chats c CROSS JOIN messages m ON m.chat=c.id
      WHERE (c.room IS NULL OR c.room LIKE 'archive:%') AND m.id=(
          SELECT x.id FROM messages x WHERE x.chat=c.id AND x.id NOT IN (SELECT id FROM mail_gone) ORDER BY x.ts DESC,x.id DESC LIMIT 1)
      ORDER BY m.ts DESC,c.id`).values();
  // A chat's row shows what somebody wrote, not that its photo changed (app/src/chat-note.ts).
  const isNote = (id: unknown, body: unknown) => chatNote(String(body)) || c.query('SELECT 1 FROM chat_notes WHERE message = ?').get(String(id)) !== null;
  let moved = false;
  for (const r of rows) {
    if (r[1] === 'gmail' || r[1] === 'outlook' || !isNote(r[4], r[8])) continue;
    const said = c.query('SELECT id, ts, sender, me, substr(body,1,500) FROM messages WHERE chat = ? ORDER BY ts DESC, id DESC LIMIT 200')
      .values(String(r[0])).find(([id, , , , body]) => !isNote(id, body));
    if (!said) continue;
    r.splice(4, 5, ...said);
    moved = true;
  }
  if (moved) rows.sort((a, b) => Number(b[5]) - Number(a[5]) || (String(a[0]) < String(b[0]) ? -1 : 1));
  // Joined old chats are one conversation, under its newest chat's name; Meta's export may spell a name decomposed.
  const seen = new Set<string>();
  const out: Json[] = [];
  // A mail's files, so that Maily's row shows them without opening the mail.
  const files = messageFiles(c, rows.filter((r) => r[1] === 'gmail' || r[1] === 'outlook').map((r) => String(r[4])));
  for (const [chat, network, title, room, ident, ts, sender, me, body, mail] of rows) {
    const r = String(room);
    if (seen.has(r)) continue;
    seen.add(r);
    out.push({ id: r, network, title: String(title || 'Chat').normalize('NFC'), to: to.get(String(chat)) ?? to.get(r.replace(/^archive:/, '')) ?? null,
      last: { id: ident, ts, sender, me: Boolean(me), body, preview: true, ...(files.has(String(ident)) ? { files: files.get(String(ident)) } : {}), ...(mail && Number(ts) > recent ? { code: codeMail(c, String(ident), String(title || '')) } : {}) } });
  }
  return out;
}

/** Whether an Accept-Encoding header allows gzip: its own entry decides, else *; a q=0 refuses. */
export function acceptsGzip(header: string | null) {
  const q = new Map<string, number>();
  for (const part of (header ?? '').toLowerCase().split(',')) {
    const [coding, ...params] = part.split(';').map((x) => pyStrip(x));
    const p = params.find((x) => x.startsWith('q='));
    if (!q.has(coding!)) q.set(coding!, pyFloat(p === undefined ? '1' : p.slice(2)) ?? 0);
  }
  const k = ['gzip', 'x-gzip', '*'].find((x) => q.has(x));
  return (k === undefined ? 0 : q.get(k)!) > 0;
}

/** float(s) for an Accept-Encoding q, or null where Python raises ValueError. */
function pyFloat(s: string) {
  const t = pyStrip(s);
  const special = /^([+-]?)(inf|infinity|nan)$/i.exec(t);
  if (special) return special[2]!.toLowerCase() === 'nan' ? Number.NaN : special[1] === '-' ? -Infinity : Infinity;
  const digits = '\\d(?:_?\\d)*';
  if (!new RegExp(`^[+-]?(?:${digits}(?:\\.(?:${digits})?)?|\\.${digits})(?:[eE][+-]?${digits})?$`).test(t)) return null;
  return Number(t.replaceAll('_', ''));
}

const SP = `[${PY_SPACE},]*`; // Python's [\s,]*: its \s is Unicode spaces and \x1c-\x1f
const TAG = '(?:W/)?"[^"\\x00-\\x1f]*"';
const ETAG_LIST = new RegExp(`^${SP}${TAG}(?:${S}*,${SP}${TAG})*${SP}$`);

/** If-None-Match (all its field lines; a list, weak tags, or *) names the weak tag W/"<opaque>". A field that is not
 *  a lone * or a list of quoted tags is ignored, as if it were not sent. */
export function etagMatches(values: string[], tag: string) {
  const joined = values.join(',');
  if (pyStrip(joined) === '*') return true;
  if (!ETAG_LIST.test(joined)) return false;
  return [...joined.matchAll(/(?:W\/)?("[^"]*")/g)].map((m) => m[1]).includes(tag.replace(/^W\//, ''));
}

// ---------------------------------------------------------------- the gallery, counts and receipts

/** A chat's photos and videos, newest first: the homeserver's, the bridge's older pages and the exports. An exported
 *  attachment within 1.5 s of one the homeserver or the bridge has is the same one: it counts once. */
export function roomMedia(c: Database, room: string, kind: string | null = null) {
  const rows = c.query(`SELECT mm.rowid, m.id, m.ts, m.sender, m.me, m.body, mm.kind, mm.w, mm.h, mm.duration, c.source
      FROM chats c JOIN messages m ON m.chat = c.id JOIN message_media mm ON mm.message = m.id
      WHERE COALESCE(c.room, 'archive:' || c.id) = ? AND mm.kind IN ('image', 'video')
        AND (mm.path IS NOT NULL OR mm.original_uri LIKE 'mxc://%')`).values(room);
  const isNative = (r: unknown[]) => r[10] === 'matrix' || r[10] === 'bridge';
  const native = rows.filter(isNative).map((r) => Number(r[2])).sort((a, b) => a - b);
  const dup = (ts: number) => {
    let lo = 0, hi = native.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (native[mid]! < ts - 1500) lo = mid + 1;
      else hi = mid;
    }
    return lo < native.length && native[lo]! <= ts + 1500;
  };
  return rows.filter((r) => (isNative(r) || !dup(Number(r[2]))) && (!kind || r[6] === kind))
    .sort((a, b) => Number(b[2]) - Number(a[2]) || Number(b[0]) - Number(a[0]))
    .map(([i, mid, ts, sender, me, body, k, w, h, dur]) => ({ id: i as number, msg: mid, ts: ts as number, sender: me ? '' : sender, me: Boolean(me), body, kind: k, w, h, dur }));
}

export const pad = (n: number, w = 2) => String(n).padStart(w, '0');
/** The month of a ms timestamp, in local time (asus's zone, Karchi's). */
export const month = (ms: number) => {
  const d = new Date(ms);
  return `${pad(d.getFullYear(), 4)}-${pad(d.getMonth() + 1)}`;
};

/** [["2026-10", 37], ...] newest first, in asus's time zone. */
export function monthCounts(items: { ts: number }[]) {
  const out: [string, number][] = [];
  for (const it of items) {
    const mon = month(it.ts);
    if (out.length && out[out.length - 1]![0] === mon) out[out.length - 1]![1]++;
    else out.push([mon, 1]);
  }
  return out;
}

const STATS_REPLY_GAP = 24 * 3600_000; // a later answer is a new conversation, not a reply
const STATS_MONTHS = 24;

const median = (xs: number[]) => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const mid = s.length >> 1;
  return s.length % 2 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2;
};

/** What Karchi and the person of these rooms wrote each other over the whole history the archive has: counts, the
 *  first message, the longest run of days with a message, the median time each side takes to answer (gaps under a
 *  day) and STATS_MONTHS months of counts, oldest first. An exported message also native counts once. */
export function roomStats(c: Database, rooms: string[], today = new Date()) {
  const marks = rooms.map(() => '?').join(',');
  // floor: per room, the first message the bridge or the homeserver has; an export counts only below it. Found once
  // per room, not for every exported message, and compared in SQL (a time past 2^53 is not a JS number). It goes by
  // the chat's own room: an old chat without one has no floor.
  const rows = c.query(`WITH floor AS (SELECT nc.room AS room, min(n.ts) AS ts FROM chats nc JOIN messages n ON n.chat = nc.id
        WHERE nc.room IN (${marks}) AND nc.source IN ('matrix', 'bridge') GROUP BY nc.room)
      SELECT m.ts, m.me FROM messages m JOIN chats c ON c.id = m.chat LEFT JOIN floor ON floor.room = c.room
      WHERE COALESCE(c.room, 'archive:' || c.id) IN (${marks}) AND ${HISTORY_VISIBLE}
        AND (c.source IN ('matrix', 'bridge', 'history')
             OR (c.source = 'messenger-export' AND NOT ${NATIVE_DUPLICATE})
             OR (c.source != 'messenger-export' AND m.ts < COALESCE(floor.ts, 1e18)))
      ORDER BY m.ts, m.id`).values(...rooms, ...rooms).map((r) => [Number(r[0]), Number(r[1])] as const);
  const mine = rows.reduce((n, [, me]) => n + me, 0);
  const days = new Set<number>();
  const gaps: Record<number, number[]> = { 0: [], 1: [] };
  const months = new Map<string, number>();
  let prev: readonly [number, number] | null = null;
  for (const [ts, me] of rows) {
    const d = new Date(ts);
    days.add(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
    const mon = month(ts);
    months.set(mon, (months.get(mon) ?? 0) + 1);
    if (prev && prev[1] !== me && ts - prev[0] >= 0 && ts - prev[0] < STATS_REPLY_GAP) gaps[me]!.push(ts - prev[0]);
    prev = [ts, me];
  }
  let streak = 0, run = 0, last: number | null = null;
  for (const d of [...days].sort((a, b) => a - b)) {
    run = last !== null && d - last === 86_400_000 ? run + 1 : 1;
    streak = Math.max(streak, run);
    last = d;
  }
  let y = today.getFullYear(), mo = today.getMonth() + 1;
  const span: string[] = [];
  for (let i = 0; i < STATS_MONTHS; i++) {
    span.push(`${pad(y, 4)}-${pad(mo)}`);
    [y, mo] = mo > 1 ? [y, mo - 1] : [y - 1, 12];
  }
  return {
    total: rows.length, me: mine, them: rows.length - mine, first: rows.length ? rows[0]![0] : null, streak,
    reply: { them: median(gaps[0]!), me: median(gaps[1]!) }, months: span.reverse().map((k) => [k, months.get(k) ?? 0]),
  };
}

/** Receipts on messages from `since` on, and each person's last one before it (where their reading stood). */
export function roomReceipts(c: Database, room: string, since: number) {
  return c.query(`SELECT user, event, ts, event_ts, base FROM receipts WHERE room = ? AND (event_ts IS NULL OR event_ts >= ?)
      UNION SELECT user, event, max(ts), event_ts, base FROM receipts WHERE room = ? AND event_ts < ? GROUP BY user
      ORDER BY 3`).values(room, since, room, since)
    .map(([user, event, ts, eventTs, base]) => ({ user, event, ts, event_ts: eventTs, base: Boolean(base) }));
}

// ---------------------------------------------------------------- exports below the live room, and search

/** The newest message of the room's exports, which hold everything older. Not Beeper's: its cache keeps only a
 *  chat's last messages, so the bridge pages on below them. */
export const roomExportEnd = (c: Database, room: string) => c.query(`SELECT max(m.ts) FROM messages m JOIN chats c ON c.id = m.chat
    WHERE c.room = ? AND c.source NOT IN ('matrix', 'bridge', 'beeper')`).values(room)[0]![0] as number | null;

/** Per room, the time from which its exported messages are also on the homeserver or among the bridge's pages. */
export const exportCaps = (c: Database) => new Map(c.query(`SELECT c.room, min(m.ts) FROM messages m JOIN chats c ON c.id = m.chat
    WHERE c.source IN ('bridge', 'matrix') AND c.room IS NOT NULL GROUP BY c.room`).values().map((r) => [String(r[0]), Number(r[1])]));

const WORD = /[\p{L}\p{N}_]+/gu;

/** From this many matches on, search walks the messages newest first (below it, it sorts the matches). */
const SEARCH_WALK = 1000;

/** Archived messages (not the homeserver's own: Weft searches those there) whose words start with every word of the
 *  query, newest first. An export row the homeserver or the bridge also has counts once.
 *  The full-text index is asked once, for the matches' rowids. A rare word's few are then looked up and sorted. A
 *  common one („to“ starts 40 thousand messages) would have all of them joined, filtered and sorted for the newest
 *  `limit`: from `walkFrom` matches on, the messages are read newest first through messages_ts instead and only
 *  checked against the rowids, stopping at the limit. Both give the same rows in the same order. `room` keeps one chat. */
export function search(c: Database, text: string, limit: number, walkFrom = SEARCH_WALK, room: string | null = null) {
  const words = text.match(WORD) ?? [];
  if (!words.length) return [];
  const match = words.map((w) => `"${w.replaceAll('"', '""')}"*`).join(' AND ');
  // The rowids stay in SQLite's own JSON text: handed back to the next query, never parsed here.
  const [n, rowids] = c.query('SELECT count(*), json_group_array(rowid) FROM messages_fts WHERE messages_fts MATCH ?').values(match)[0] as [number, string];
  if (!n) return [];
  const walk = !room && n >= walkFrom && c.query("SELECT 1 FROM sqlite_master WHERE type = 'index' AND name = 'messages_ts'").get() !== null;
  // Where a room's exports are also on the homeserver or among the bridge's pages: asked per room of a hit, once.
  const floors = new Map<string, number | undefined>();
  const floorOf = (room: string) => {
    if (!floors.has(room)) {
      const ts = c.query(`SELECT min(m.ts) FROM chats c JOIN messages m ON m.chat = c.id
          WHERE c.room = ? AND c.source IN ('bridge', 'matrix')`).values(room)[0]![0];
      floors.set(room, ts === null ? undefined : Number(ts));
    }
    return floors.get(room);
  };
  const out: Json[] = [];
  // Row by row, stopping at the limit (the walk reads no further; the sort has seen every match by then).
  type Hit = { id: string; room: string; ts: number; sender: string; me: number; body: string; source: string };
  for (const r of c.query(`
      SELECT m.id AS id, COALESCE(c.room,'archive:'||c.id) AS room, m.ts AS ts, m.sender AS sender, m.me AS me, m.body AS body, c.source AS source
      FROM messages m ${walk ? 'INDEXED BY messages_ts' : ''} JOIN chats c ON c.id = m.chat
      WHERE m.rowid IN (SELECT value FROM json_each(?)) AND c.source != 'matrix' AND ${HISTORY_VISIBLE}
        AND m.id NOT IN (SELECT message FROM chat_notes) AND (c.source != 'messenger-export' OR NOT ${NATIVE_DUPLICATE}) ${room ? "AND COALESCE(c.room,'archive:'||c.id) = ?" : ''}
      ORDER BY m.ts DESC, m.id DESC`).iterate(...(room ? [rowids, room] : [rowids])) as IterableIterator<Hit>) {
    if (!['bridge', 'matrix', 'messenger-export', 'history'].includes(r.source)) {
      const floor = floorOf(r.room);
      if (floor !== undefined && r.ts >= floor) continue;
    }
    if (chatNote(r.body)) continue; // about the chat, not what somebody wrote
    out.push({ id: r.id, room: r.room, ts: r.ts, sender: r.sender, me: Boolean(r.me), body: r.body });
    if (out.length >= limit) break;
  }
  return out;
}

let ends: [number, Map<string, number>] = [0, new Map()];

/** The newest message of each export, recounted every ten minutes (an import runs as another process). */
function exportEnds(c: Database) {
  if (Date.now() / 1000 - ends[0] > 600) {
    ends = [Date.now() / 1000, new Map(c.query(`SELECT c.source, max(m.ts) FROM messages m JOIN chats c ON c.id = m.chat
        WHERE c.source NOT IN ('matrix', 'bridge') GROUP BY c.source`).values().map((r) => [String(r[0]), Number(r[1])]))];
  }
  return ends[1];
}

/** Where the room's exports end: messages after that and before the next one Weft has are in neither. */
export function exportUntil(c: Database, room: string) {
  const e = exportEnds(c);
  const found = c.query("SELECT source FROM chats WHERE room = ? AND source NOT IN ('matrix', 'bridge')").values(room)
    .map((r) => e.get(String(r[0]))).filter((x): x is number => Boolean(x));
  return found.length ? Math.min(...found) : null;
}

// ---------------------------------------------------------------- people of Meta's rooms

/** Meta's bridges by network: the localpart prefix of their ghosts (their database is <spike>/<network>/bridge.db). */
const META_GHOSTS: Record<string, string> = { instagram: 'instagram', messenger: 'facebook' };

/** {mxid: {name, handle}} for the people of a Messenger or Instagram room, read from the bridge's own database
 *  (read-only): its name and username for each ghost. A ghost Meta never named gets the name Karchi's export of the
 *  chat gives the messages sent at the very same millisecond, when they all agree on one name. */
export function roomPeople(c: Database, room: string, spike: string) {
  const row = c.query("SELECT network FROM chats WHERE id=? AND source='matrix'").values(room)[0];
  const prefix = row ? lookup(META_GHOSTS, row[0]) : undefined;
  const path = prefix ? join(spike, String(row![0]), 'bridge.db') : '';
  if (!prefix || !existsSync(path)) return {};
  const b = new Database(path, { readonly: true, safeIntegers: true });
  try {
    b.exec('PRAGMA busy_timeout = 10000');
    const portal = b.query('SELECT id FROM portal WHERE mxid=?').values(room)[0];
    const users = b.query("SELECT user_id FROM mx_user_profile WHERE room_id=? AND membership='join'").values(room).map((r) => String(r[0]));
    const out: Record<string, { name: string; handle: string }> = {};
    const unnamed: [string, string][] = [];
    const ghostOf = new RegExp(`^@${prefix}_(\\p{Nd}+):[^\\n]+$`, 'u');
    for (const user of users) {
      const m = ghostOf.exec(user);
      const g = m ? b.query('SELECT name, metadata FROM ghost WHERE id=?').values(m[1]!)[0] : undefined;
      if (!g) continue;
      let handle = '';
      try {
        const meta = JSON.parse(String(g[1] || '{}')) || {};
        handle = String((isRecord(meta) ? meta.username : '') || '');
      } catch {
        handle = '';
      }
      const name = (g[0] ?? '') as string;
      if (name || handle) out[user] = { name: g[0] as string, handle };
      if (!name && portal) unnamed.push([user, m![1]!]);
    }
    const taken = new Set(Object.values(out).map((p) => p.name).filter(Boolean));
    const found = new Map<string, string>();
    for (const [user, ghost] of unnamed) {
      const stamps = b.query(`SELECT DISTINCT timestamp FROM message WHERE room_id=? AND sender_id=?
          ORDER BY timestamp DESC LIMIT 200`).values(portal![0]!, ghost).map((r) => Number(BigInt(r[0] as bigint) / 1_000_000n));
      if (!stamps.length) continue;
      const names = new Set(c.query(`SELECT DISTINCT m.sender FROM messages m JOIN chats c ON c.id = m.chat
          WHERE c.room = ? AND c.source NOT IN ('matrix', 'bridge') AND m.me = 0
            AND m.ts IN (${stamps.map(() => '?').join(',')})`).values(room, ...stamps).map((r) => String(r[0])));
      if (names.size === 1 && !taken.has([...names][0]!)) found.set(user, [...names][0]!);
    }
    // One export name for two ghosts (their messages in the same millisecond) names neither.
    const counts = new Map<string, number>();
    for (const name of found.values()) counts.set(name, (counts.get(name) ?? 0) + 1);
    for (const [user, name] of found) if (counts.get(name) === 1) (out[user] ??= { name: '', handle: '' }).name = name;
    return out;
  } finally {
    b.close();
  }
}
