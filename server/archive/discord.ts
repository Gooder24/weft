// Discord in Weft from the bridge's own database, read-only (discord_weft.py before):
//
//   GET  /_archive/discord/dms                  Karchi's DM and group channels: channel, person, name, room
//   GET  /_archive/discord/channels             each bridged room's channel type (5: announcements) and server
//   GET  /_archive/discord/people?guild=&q=     people who wrote on a server, from the collected history (for "@")
//
// Nothing here talks to Discord. Opening one of the DMs as a live room is the bridge's own POST /v1/channels/<id>/open
// (server/bridges/discord-weft.patch); linkAllowed guards the old history it gets.
import { Database } from 'bun:sqlite';
import { byCodePoint, pySplit } from '../lib/py.ts';
import { hasHistory } from './db.ts';

const DM = 1, GROUP = 3;
type Str = string | null;

/** The bridge's database, read-only; throws when it is not there. */
export function bridgeDb(path: string) {
  const b = new Database(path, { readonly: true });
  b.exec('PRAGMA busy_timeout = 10000');
  return b;
}

/** Karchi's Discord id and his management room with the bridge, from the bridge's own user row. */
export function me(b: Database, owner: string): [string, string] {
  const row = b.query('SELECT dcid, management_room FROM user WHERE mxid = ?').values(owner)[0];
  return row ? [String(row[0] || ''), String(row[1] || '')] : ['', ''];
}

type Title = { chat: string; title: string; ts: number };

/** Karchi's DMs (portal type 1, his own as receiver) and groups (type 3, his through user_portal), newest first by the
 *  archive's last message where it has one. Only these may be opened or linked. */
export function dms(b: Database, owner: string, titles: Map<string, Title> = new Map()) {
  const [mine] = me(b, owner);
  if (!mine) return [];
  const rows = b.query(`SELECT p.dcid, p.type, p.other_user_id, COALESCE(p.mxid, ''), p.name, p.plain_name,
        COALESCE(pu.name, ''), COALESCE(pu.global_name, ''), COALESCE(pu.username, ''), COALESCE(pu.is_bot, 0)
      FROM portal p LEFT JOIN puppet pu ON pu.id = p.other_user_id
      WHERE (p.type = ? AND p.receiver = ?)
         OR (p.type = ? AND p.receiver = '' AND EXISTS (SELECT 1 FROM user_portal up WHERE up.discord_id = p.dcid AND up.user_mxid = ?))`)
    .values(DM, mine, GROUP, owner);
  const out = rows.map(([channel, kind, other, room, name, plain, pname, gname, uname, bot]) => {
    const t = titles.get(String(channel));
    return {
      channel, type: kind === DM ? 'dm' : 'group', user: other || '', username: uname,
      name: String(name || plain || t?.title || gname || pname || uname || ''), bot: Boolean(bot), room, chat: t?.chat ?? '', ts: t?.ts ?? 0,
    };
  });
  out.sort((x, y) => y.ts - x.ts || byCodePoint(x.name.toLowerCase(), y.name.toLowerCase()));
  return out;
}

/** The archive's old Discord chats by channel: their id, title and newest message (collect_history.py). */
export function archiveTitles(c: Database, account: string) {
  const out = new Map<string, Title>();
  if (!hasHistory(c)) return out;
  // By each chat's newest message only: every Discord message there is would be hundreds of MB read for this list.
  for (const [channel, chat, title, ts] of c.query(`SELECT h.chat, c.id, c.title, m.ts FROM chats c
      JOIN messages m ON m.id = (SELECT id FROM messages WHERE chat = c.id ORDER BY ts DESC LIMIT 1)
      JOIN history_data h ON h.message = m.id
      WHERE c.network = 'discord' AND h.network = 'discord' AND h.account = ?`).values(account)) {
    if (Number(ts) >= (out.get(String(channel))?.ts ?? -1)) out.set(String(channel), { chat: String(chat), title: String(title || ''), ts: Number(ts) });
  }
  return out;
}

/** (account, channel) of an old Discord chat from its collected messages, or null when it has none or several. */
export function channelOfChat(c: Database, chat: string) {
  const rows = c.query(`SELECT DISTINCT h.account, h.chat FROM history_data h JOIN messages m ON m.id = h.message
      WHERE m.chat = ? AND h.network = 'discord'`).values(chat);
  return rows.length === 1 ? rows[0]!.map(String) : null;
}

/** May old chat `chat` (and every old chat that goes along with it) become the history of `room`? When either side is
 *  Discord, only when the room is the bridge's portal of that very channel, of Karchi's account, and every chat that
 *  moves is that channel's. Otherwise (no Discord on either side): always. `discordRoom`: the room's own m.bridge says
 *  Discord (read from the homeserver by the caller). */
export function linkAllowed(c: Database, b: Database | null, owner: string, chat: string, room: string, discordRoom = false) {
  chat = chat.replace(/^archive:/, '');
  const along = [chat, ...c.query('SELECT id FROM chats WHERE room = ? AND id != ?').values(`archive:${chat}`, chat).map((r) => String(r[0]))];
  const nets = along.map((x) => (c.query('SELECT network FROM chats WHERE id = ?').values(x)[0]?.[0] ?? null) as Str);
  const portal = b ? b.query('SELECT dcid, type, receiver FROM portal WHERE mxid = ?').values(room)[0] : undefined;
  // The archive's own copy of the room says Discord too (mirror reads its m.bridge), also without bridge.db.
  const mirrored = c.query('SELECT network FROM chats WHERE id = ?').values(room)[0]?.[0] ?? null;
  if (!portal && !discordRoom && mirrored !== 'discord' && !nets.includes('discord')) return true;
  const [mine] = b ? me(b, owner) : [''];
  if (!mine || !portal || !b) return false;
  const [channel, kind, receiver] = portal;
  if (kind === DM && receiver !== mine) return false;
  if (kind === GROUP && !b.query('SELECT 1 FROM user_portal WHERE discord_id = ? AND user_mxid = ?').values(channel ?? null, owner).length) return false;
  return along.every((x) => {
    const got = channelOfChat(c, x);
    return got !== null && got[0] === mine && got[1] === String(channel);
  });
}

/** Each bridged room of Karchi's servers and DMs: {room: {type, guild, channel}}. */
export function channels(b: Database, owner: string) {
  const [mine] = me(b, owner);
  const out: Record<string, { type: unknown; guild: unknown; channel: unknown }> = {};
  for (const [room, kind, guild, channel] of b.query(
    "SELECT mxid, type, dc_guild_id, dcid FROM portal WHERE mxid IS NOT NULL AND mxid != '' AND (receiver = '' OR receiver = ?)").values(mine)) {
    out[String(room)] = { type: kind, guild: guild || '', channel };
  }
  return out;
}

/** Lowercase without accents, for matching a typed name. */
export const fold = (s: string | null) => (s || '').normalize('NFD').toLowerCase().replace(/\p{Mn}/gu, '');

/** Who wrote on server `guild` in the collected history, by a name starting with `text` (any word of it). Each
 *  {user, name, username}; Karchi himself is left out. */
export function people(c: Database, b: Database, owner: string, guild: string, text: string, limit = 10) {
  const [mine] = me(b, owner);
  const chans = b.query('SELECT dcid FROM portal WHERE dc_guild_id = ?').values(guild).map((r) => r[0] as string);
  if (!chans.length || !hasHistory(c)) return [];
  const found = new Map<string, { user: string; name: string; username: string; ts: number }>();
  for (let i = 0; i < chans.length; i += 500) {
    const part = chans.slice(i, i + 500);
    for (const [user, gname, uname, ts] of c.query(`SELECT json_extract(raw, '$.author.id'), json_extract(raw, '$.author.global_name'),
        json_extract(raw, '$.author.username'), max(m.ts) FROM history_data h JOIN messages m ON m.id = h.message
        WHERE h.network = 'discord' AND h.chat IN (${part.map(() => '?').join(',')}) GROUP BY 1`).values(...part)) {
      if (!user || user === mine || (found.has(String(user)) && found.get(String(user))!.ts >= Number(ts))) continue;
      found.set(String(user), { user: String(user), name: String(gname || uname || user), username: String(uname || ''), ts: Number(ts) });
    }
  }
  const want = fold(text);
  const hits = [...found.values()].filter((p) => !want || pySplit(fold(`${p.name} ${p.username}`)).some((w) => w.startsWith(want)));
  hits.sort((x, y) => y.ts - x.ts);
  return hits.slice(0, limit).map(({ user, name, username }) => ({ user, name, username }));
}
