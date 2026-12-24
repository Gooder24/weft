// Existing history of Discord and WhatsApp, collected without sending messages or receipts (collect_history.py and
// import_history.py before), in two steps:
//
//   bun main.ts collect discord [--guild ID] [--no-dms]   GET only, with the bridge's own Discord login
//   bun main.ts collect whatsapp                          what the phone sent at pairing, from the bridge's database
//   bun main.ts import-history [--dry-run]                that source archive into archive.db
//
// The collector writes a private, resumable SQLite source archive (~/exports/weft-history/history.db), never a bridge
// database. EduPage's history is no longer collected here: the Go bridge took all of it over into its Matrix room
// (weft-import); its rows already in a source archive still import.
import { Database } from 'bun:sqlite';
import { arrayRows } from '../lib/sqlite.ts';
import { chmodSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, resolve } from 'node:path';
import { fromisoformat, isRecord, pyDumps, pyLoads, pyTimestamp } from '../lib/py.ts';
import { HISTORY_NETWORK, open, write } from './db.ts';
import { channelOfChat } from './discord.ts';
import { backupBeside, packed, sha256 } from './importing.ts';

type Json = Record<string, unknown>;
type Log = (s: string) => void;

export function openStore(path: string) {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const c = new Database(path, { create: true });
  c.exec('PRAGMA busy_timeout = 60000');
  chmodSync(path, 0o600);
  c.exec(`
    CREATE TABLE IF NOT EXISTS items (
      network TEXT, account TEXT, chat TEXT, id TEXT, ts INTEGER NOT NULL,
      sender TEXT NOT NULL, me INTEGER NOT NULL, body TEXT NOT NULL,
      title TEXT NOT NULL, room TEXT, native TEXT NOT NULL, raw TEXT NOT NULL,
      PRIMARY KEY(network, account, chat, id));
    CREATE TABLE IF NOT EXISTS progress (
      network TEXT, account TEXT, chat TEXT, cursor TEXT NOT NULL DEFAULT '',
      done INTEGER NOT NULL DEFAULT 0, error TEXT, updated REAL NOT NULL,
      PRIMARY KEY(network, account, chat));
    CREATE TABLE IF NOT EXISTS channels (
      network TEXT, account TEXT, chat TEXT, title TEXT, room TEXT, type INTEGER, guild TEXT,
      PRIMARY KEY(network,account,chat));`);
  return c;
}

function keep(c: Database, network: string, account: string, chat: string, ident: unknown, ts: number, sender: string, me: boolean,
  body: string, title: string, room: string | null, native: string[], raw: unknown) {
  c.query(`INSERT INTO items VALUES (?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(network,account,chat,id)
      DO UPDATE SET ts=excluded.ts,sender=excluded.sender,me=excluded.me,body=excluded.body,
      title=excluded.title,room=excluded.room,native=excluded.native,raw=excluded.raw`)
    .run(network, account, chat, String(ident), ts, sender, me ? 1 : 0, body, title, room || null, packed(native), packed(raw));
}

/** Discord's answer other than 2xx, as urllib's HTTPError. */
export class HttpError extends Error {
  constructor(readonly code: number) {
    super(`HTTP Error ${code}`);
  }
}

const HISTORY_PATH = /^\/(?:channels\/\d+\/(?:messages|threads\/archived\/(?:public|private)|users\/@me\/threads\/archived\/private)|guilds\/\d+\/(?:channels|threads\/active)|users\/@me\/channels)(?:\?[^#]*)?$/;

/** GET requests to Discord's API, at most one every 1.1 s, waiting out its rate limits. */
export class Reader {
  requests = 0;
  private last = 0;
  // A fake API (DISCORD_API, tests) is not paced; Discord itself gets one request every 1.1 s.
  constructor(private token: string, private base = process.env.DISCORD_API ?? 'https://discord.com/api/v9', private delay = process.env.DISCORD_API ? 0 : 1100) {}

  async get(path: string): Promise<unknown> {
    // The caller cannot turn this into an arbitrary authenticated request.
    if (!HISTORY_PATH.test(path)) throw new Error('Not a history endpoint');
    for (let attempt = 0; attempt < 6; attempt++) {
      await Bun.sleep(Math.max(0, this.last + this.delay - performance.now()));
      this.last = performance.now();
      this.requests++;
      const res = await fetch(this.base + path, { headers: { Authorization: this.token, 'User-Agent': 'Mozilla/5.0' }, signal: AbortSignal.timeout(45_000) });
      if (res.ok) return pyLoads(await res.text());
      if (res.status === 429) {
        const retry = (pyLoads(await res.text()) as Json).retry_after ?? 5;
        if (typeof retry !== 'number' || retry > 300) throw new Error('Discord requested a long pause');
        await Bun.sleep(Math.max(retry, 1) * 1000);
      } else if (res.status >= 500 && attempt < 5) await Bun.sleep(Math.min(30, 2 ** attempt) * 1000);
      else throw new HttpError(res.status);
    }
    throw new Error('Discord rate limit did not clear');
  }
}

const g = (o: unknown, k: string): unknown => (isRecord(o) ? o[k] : undefined);
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

export function discordBody(m: Json) {
  const parts = [String(m.content || '')];
  for (const a of list(m.attachments)) {
    const kind = String(g(a, 'content_type') ?? '');
    const label = kind.startsWith('image/') ? '[Fotka]' : kind.startsWith('video/') ? '[Video]' : kind.startsWith('audio/') ? '[Zvuková správa]' : '[Súbor]';
    parts.push(`${label} ${g(a, 'filename') ?? ''}`.trim());
  }
  for (const s of list(m.sticker_items)) parts.push(`[Nálepka] ${g(s, 'name') ?? ''}`);
  for (const embed of list(m.embeds)) {
    if (g(embed, 'description') && !m.content) parts.push(String(g(embed, 'description')));
    if (g(embed, 'title') && !m.content) parts.push(String(g(embed, 'title')));
  }
  if (m.poll) parts.push(`[Anketa] ${g(g(m.poll, 'question') ?? {}, 'text') ?? ''}`);
  return parts.filter(Boolean).join('\n') || `[Udalosť Discordu: ${m.type ?? 0}]`;
}

/** int(datetime.fromisoformat(s).timestamp() * 1000) */
const isoMs = (s: unknown) => Math.trunc(pyTimestamp(fromisoformat(String(s))) * 1000);
const qs = (o: Record<string, string | number>) => new URLSearchParams(Object.entries(o).map(([k, v]) => [k, String(v)])).toString();

type Portal = { id: string; title: string; room: string | null; type: number; guild: string | null };

/** `only`: just these channels of the guild (and their threads); an id the guild does not have is an error. */
export async function discord(c: Database, root: string, guild: string, dms = true, log: Log = console.log, only: Set<string> | null = null) {
  const b = new Database(resolve(root, 'discord/bridge.db'), { readonly: true });
  try {
    const user = b.query("SELECT dcid,discord_token FROM user WHERE discord_token IS NOT NULL AND discord_token!=''").values()[0];
    if (!user) throw new Error('No Discord login in the bridge');
    const account = String(user[0]), reader = new Reader(String(user[1]));
    const server = String(b.query('SELECT plain_name FROM guild WHERE dcid=?').values(guild)[0]?.[0] || guild);
    const portals = new Map<string, Portal>();
    for (const [id, title, room, type, g2] of b.query('SELECT dcid,plain_name,mxid,type,dc_guild_id FROM portal WHERE (? AND type IN (1,3)) OR dc_guild_id=?').values(dms ? 1 : 0, guild)) {
      portals.set(String(id), { id: String(id), title: String(title ?? ''), room: room === null ? null : String(room), type: Number(type), guild: g2 === null ? null : String(g2) });
    }
    // Retain previously discovered channels even when Discord omits them from today's inventory. A vanished or
    // inaccessible channel must be checked and reported, never silently counted as complete.
    for (const [channel, title, room, type, oldGuild] of c.query(`SELECT chat,title,room,type,guild FROM channels WHERE network='discord' AND account=?
        AND (guild=? OR (? AND type IN (1,3)))`).values(account, guild, dms ? 1 : 0)) {
      if (!portals.has(String(channel))) portals.set(String(channel), { id: String(channel), title: String(title ?? ''), room: room === null ? null : String(room), type: Number(type), guild: oldGuild === null ? null : String(oldGuild) });
    }
    const native = new Map<string, string[]>();
    for (const [remote, channel, mxid] of b.query("SELECT dcid,COALESCE(NULLIF(dc_thread_id,''),dc_chan_id),mxid FROM message").values()) {
      const k = `${channel}\0${remote}`;
      native.set(k, [...(native.get(k) ?? []), String(mxid)]);
    }
    // Current channels include DMs not yet known to the bridge; never create or join a channel.
    for (const d of dms ? list(await reader.get('/users/@me/channels')) : []) {
      const type = Number(g(d, 'type'));
      if (type !== 1 && type !== 3) continue;
      const id = String(g(d, 'id'));
      if (!portals.has(id)) portals.set(id, { id, room: null, title: '', type, guild: null });
      const p = portals.get(id)!;
      if (!p.title) p.title = String(g(d, 'name') || list(g(d, 'recipients')).map((x) => g(x, 'global_name') || g(x, 'username') || '').join(', ') || id);
    }
    for (const d of list(await reader.get(`/guilds/${guild}/channels`))) {
      const type = Number(g(d, 'type'));
      if (![0, 2, 5, 13, 15, 16].includes(type)) continue;
      const id = String(g(d, 'id'));
      if (!portals.has(id)) portals.set(id, { id, room: null, type, guild, title: '' });
      const p = portals.get(id)!;
      p.title = String(g(d, 'name') || p.title || id);
    }
    if (only) {
      const missing = [...only].filter((id) => portals.get(id)?.guild !== guild);
      if (missing.length) throw new Error(`Not channels of guild ${guild}: ${missing.join(', ')}`);
      for (const [id, p] of portals) if (p.guild === guild && !only.has(id)) portals.delete(id);
    }
    const wanted = (thread: unknown) => !only || only.has(String(g(thread, 'parent_id')));
    // One denied channel must not suppress discovery in every later channel.
    const discoveryErrors: Json[] = [];
    let threads: unknown[] = [];
    try {
      threads = list(g(await reader.get(`/guilds/${guild}/threads/active`), 'threads')).filter(wanted);
    } catch (e) {
      if (!(e instanceof HttpError) || ![403, 404].includes(e.code)) throw e;
      discoveryErrors.push({ scope: 'active_threads', http: e.code });
    }
    for (const parent of [...portals.values()]) {
      if (parent.guild !== guild || ![0, 5, 15, 16].includes(parent.type)) continue;
      const scopes = ['threads/archived/public', ...(parent.type === 0 ? ['users/@me/threads/archived/private'] : [])];
      for (const scope of scopes) {
        let before = '';
        for (;;) {
          let result: unknown;
          try {
            result = await reader.get(`/channels/${parent.id}/${scope}?${qs({ limit: 100, ...(before ? { before } : {}) })}`);
          } catch (e) {
            if (!(e instanceof HttpError) || ![403, 404].includes(e.code)) throw e;
            discoveryErrors.push({ channel: parent.id, scope, http: e.code });
            break;
          }
          const chunk = list(g(result, 'threads'));
          threads.push(...chunk.filter(wanted));
          if (!g(result, 'has_more') || !chunk.length) break;
          // Joined private archives use a thread ID cursor; public archives use archive time.
          const last = chunk.at(-1);
          const cursor = String(scope.startsWith('users/') ? g(last, 'id') : g(g(last, 'thread_metadata'), 'archive_timestamp'));
          if (cursor === before) throw new Error('Archived thread cursor did not advance');
          before = cursor;
        }
      }
    }
    for (const d of threads) {
      const id = String(g(d, 'id'));
      if (!portals.has(id)) portals.set(id, { id, room: null, type: Number(g(d, 'type')), guild, title: String(g(d, 'name') || id) });
    }
    const counts: Json = { channels: portals.size, complete: 0, unavailable: 0, messages: 0 };
    const add = (k: string, n = 1) => (counts[k] = Number(counts[k]) + n);
    write(c, () => {
      const q = c.query("INSERT OR REPLACE INTO channels VALUES ('discord',?,?,?,?,?,?)");
      for (const p of portals.values()) q.run(account, p.id, p.title, p.room, p.type, p.guild);
    });
    const ordered = [...portals].sort(([a, x], [b2, y]) => Number(![1, 3].includes(x.type)) - Number(![1, 3].includes(y.type)) || (a < b2 ? -1 : a > b2 ? 1 : 0));
    const keepMessage = (channel: string, p: Portal, m: Json) => {
      const author = isRecord(m.author) ? m.author : {};
      const title = p.guild ? `${server} / ${p.title || channel}` : p.title || channel;
      keep(c, 'discord', account, channel, m.id, isoMs(m.timestamp), String(author.global_name || author.username || (author.id ?? 'Discord')),
        String(author.id) === account, discordBody(m), title, p.room, native.get(`${channel}\0${m.id}`) ?? [], m);
    };
    for (const [channel, p] of ordered) {
      if (p.type === 15 || p.type === 16) continue; // messages live in their threads
      const state = c.query("SELECT cursor,done FROM progress WHERE network='discord' AND account=? AND chat=?").values(account, channel)[0];
      if (state && state[1]) {
        // A reached historical start does not mean the head stayed unchanged since the last run.
        const newest = BigInt(String(c.query("SELECT CAST(max(CAST(id AS INTEGER)) AS TEXT) FROM items WHERE network='discord' AND account=? AND chat=?").values(account, channel)[0]?.[0] || 0));
        let headBefore = '';
        try {
          for (;;) {
            const data = await reader.get(`/channels/${channel}/messages?${qs({ limit: 100, ...(headBefore ? { before: headBefore } : {}) })}`);
            if (!Array.isArray(data)) throw new Error('Discord did not return a message list');
            write(c, () => {
              for (const m of data as Json[]) {
                if (String(m.channel_id) !== channel) throw new Error('Message belongs to another channel');
                if (BigInt(String(m.id)) <= newest) continue;
                keepMessage(channel, p, m);
                add('messages');
              }
            });
            const cursor = data.length ? (data as Json[]).map((m) => BigInt(String(m.id))).reduce((a, b2) => (b2 < a ? b2 : a)) : null;
            if (cursor === null || cursor <= newest) break;
            if (headBefore && cursor >= BigInt(headBefore)) throw new Error('Discord head cursor did not advance');
            headBefore = String(cursor);
          }
          c.query("UPDATE progress SET error=NULL,updated=? WHERE network='discord' AND account=? AND chat=?").run(Date.now() / 1000, account, channel);
          add('complete');
        } catch (e) {
          if (!(e instanceof HttpError) || ![403, 404].includes(e.code)) throw e;
          c.query("UPDATE progress SET error=?,updated=? WHERE network='discord' AND account=? AND chat=?").run(`HTTP ${e.code}`, Date.now() / 1000, account, channel);
          add('unavailable');
        }
        continue;
      }
      let before = state ? String(state[0]) : '';
      for (;;) {
        let data: unknown;
        try {
          data = await reader.get(`/channels/${channel}/messages?${qs({ limit: 100, ...(before ? { before } : {}) })}`);
        } catch (e) {
          if (!(e instanceof HttpError) || ![403, 404].includes(e.code)) throw e;
          c.query("INSERT OR REPLACE INTO progress VALUES ('discord',?,?,?,?,?,?)").run(account, channel, before, 0, `HTTP ${e.code}`, Date.now() / 1000);
          add('unavailable');
          break;
        }
        if (!Array.isArray(data)) throw new Error('Discord did not return a message list');
        const page = data as Json[];
        const cursor = page.length ? String(page.map((m) => BigInt(String(m.id))).reduce((a, b2) => (b2 < a ? b2 : a))) : before;
        // A short page is not proof of the start; an empty successful page is.
        const done = !page.length;
        write(c, () => {
          for (const m of page) {
            if (String(m.channel_id) !== channel) throw new Error('Message belongs to another channel');
            keepMessage(channel, p, m);
          }
          if (page.length && before && BigInt(cursor) >= BigInt(before)) throw new Error('Discord cursor did not advance');
          c.query("INSERT OR REPLACE INTO progress VALUES ('discord',?,?,?,?,?,?)").run(account, channel, cursor, done ? 1 : 0, null, Date.now() / 1000);
        });
        add('messages', page.length);
        log(packed({ network: 'discord', channel, received: page.length, done }));
        if (done) {
          add('complete');
          break;
        }
        before = cursor;
      }
    }
    counts.discovery_errors = discoveryErrors;
    counts.requests = reader.requests;
    return counts;
  } finally {
    b.close();
  }
}

// ---------------------------------------------------------------- WhatsApp's history sync

type Fields = Map<number, (bigint | Uint8Array)[]>;

/** Bounds-checked protobuf wire reader; raw bytes are also retained without alteration. */
export function fields(data: Uint8Array): Fields {
  const out: Fields = new Map();
  let pos = 0;
  const varint = () => {
    let value = 0n;
    for (let shift = 0n; shift < 70n; shift += 7n) {
      if (pos >= data.length) throw new Error('Truncated protobuf varint');
      const byte = data[pos++]!;
      value |= BigInt(byte & 127) << shift;
      if (byte < 128) return value;
    }
    throw new Error('Protobuf varint is too long');
  };
  while (pos < data.length) {
    const tag = varint(), number = Number(tag >> 3n), kind = Number(tag & 7n);
    if (!number) throw new Error('Invalid protobuf field');
    let value: bigint | Uint8Array;
    if (kind === 0) value = varint();
    else if (kind === 1 || kind === 2 || kind === 5) {
      const size = kind === 2 ? Number(varint()) : kind === 1 ? 8 : 4;
      if (pos + size > data.length) throw new Error('Truncated protobuf field');
      value = data.subarray(pos, pos + size);
      pos += size;
    } else throw new Error('Unsupported protobuf wire type');
    out.set(number, [...(out.get(number) ?? []), value]);
  }
  return out;
}

const bytes = (f: Fields, n: number) => {
  const v = f.get(n)?.[0];
  return v instanceof Uint8Array ? v : new Uint8Array();
};
/** A field as text: Python's bytes.decode("utf-8"), which refuses broken UTF-8. */
const text = (f: Fields, n: number) => {
  const v = f.get(n)?.[0] ?? new Uint8Array();
  return v instanceof Uint8Array ? new TextDecoder('utf-8', { fatal: true }).decode(v) : '';
};

function interactiveBody(raw: Uint8Array) {
  const f = fields(raw);
  const parts = [1, 2, 3].filter((n) => f.has(n)).map((n) => text(fields(bytes(f, n)), 1));
  return parts.filter(Boolean).join('\n') || '[Interaktívna správa WhatsAppu]';
}

export function waBody(raw: Uint8Array, depth = 0): string {
  if (depth > 10) throw new Error('Nested WhatsApp message is too deep');
  const f = fields(raw);
  if (f.has(1)) return text(f, 1);
  if (f.has(6)) return text(fields(bytes(f, 6)), 1);
  if (f.has(25)) {
    const template = fields(bytes(f, 25));
    const hydrated = template.get(4) ?? template.get(2);
    if (hydrated) {
      const h = fields(hydrated[0] as Uint8Array);
      return [text(h, 2), text(h, 6), text(h, 7)].filter(Boolean).join('\n') || '[Šablóna WhatsAppu]';
    }
    if (template.has(5)) return interactiveBody(bytes(template, 5));
  }
  if (f.has(45)) return interactiveBody(bytes(f, 45));
  for (const wrapper of [37, 40, 53, 55, 58, 59, 62, 67, 74, 85, 87, 91, 92, 93, 95, 96]) {
    if (f.has(wrapper)) {
      const nested = fields(bytes(f, wrapper)).get(1);
      if (nested) return waBody(nested[0] as Uint8Array, depth + 1);
    }
  }
  for (const [n, label, caption] of [[3, '[Fotka]', 3], [7, '[Súbor]', 8], [8, '[Zvuková správa]', 0], [9, '[Video]', 7], [26, '[Nálepka]', 0], [66, '[Video]', 7]] as const) {
    if (f.has(n)) return label + (caption ? ` ${text(fields(bytes(f, n)), caption)}` : '');
  }
  return '[Položka WhatsAppu]';
}

export function whatsapp(c: Database, root: string) {
  const b = new Database(resolve(root, 'whatsapp/bridge.db'), { readonly: true, safeIntegers: true });
  try {
    const portals = new Map(b.query('SELECT id,name,mxid FROM portal').values().map(([id, name, mxid]) => [String(id), [name, mxid] as const]));
    const contacts = new Map(b.query('SELECT their_jid,full_name,push_name,first_name,business_name FROM whatsmeow_contacts').values()
      .map(([jid, ...names]) => [String(jid), String(names.find((v) => v) ?? jid)]));
    const lids = new Map(b.query('SELECT pn,lid FROM whatsmeow_lid_map').values().map(([pn, lid]) => [String(pn), String(lid)]));
    const native = new Map<string, string[]>();
    for (const [ident, chat, mxid] of b.query('SELECT id,room_id,mxid FROM message').values()) {
      const k = `${chat}\0${ident}`;
      native.set(k, [...(native.get(k) ?? []), String(mxid)]);
    }
    let messages = 0, linked = 0;
    const chats = new Set<string>();
    write(c, () => {
      for (const [account, chat, sender, ident, ts, raw] of arrayRows<[string, string, string, string, bigint, Uint8Array]>(
        b.query('SELECT user_login_id,chat_jid,sender_jid,message_id,timestamp,data FROM whatsapp_history_sync_message'))) {
        const info = fields(bytes(fields(raw), 1)); // HistorySyncMsg.message -> WebMessageInfo
        const key = fields(bytes(info, 1));
        let canonical = chat;
        if (chat.endsWith('@s.whatsapp.net')) {
          const lid = lids.get(chat.split('@')[0]!);
          if (lid) canonical = `${lid}@lid`;
        }
        const portal = portals.get(canonical);
        const [title, room] = portal ? [portal[0], portal[1]] : [contacts.get(chat) ?? chat, null];
        const content = info.get(2);
        const body = content ? waBody(content[0] as Uint8Array) : `[Udalosť WhatsAppu: ${info.get(24)?.[0] ?? 0}]`;
        keep(c, 'whatsapp', account, canonical, ident, Number(ts) * 1000, text(info, 19) || (contacts.get(sender) ?? sender),
          Boolean(key.get(2)?.[0]), body, (title ? String(title) : '') || (contacts.get(chat) ?? chat), room === null ? null : String(room),
          native.get(`${canonical}\0${ident}`) ?? [],
          { encoding: 'HistorySyncMsg.protobuf.base64', data: Buffer.from(raw).toString('base64'), chat_jid: chat, sender_jid: sender });
        messages++;
        chats.add(canonical);
        if (room) linked++;
      }
    });
    return { messages, chats: chats.size, linked, coverage: 'Only history retained by the linked device; a phone export is needed for missing older chats.' };
  } finally {
    b.close();
  }
}

/** A KEY=value line of ~/.config/weft/weft.env, the local values kept out of the repo; null when it is not there. */
export function localSetting(name: string) {
  try {
    const line = readFileSync(`${homedir()}/.config/weft/weft.env`, 'utf8').split(/\r\n|[\n\r\v\f\x1c-\x1e\x85\u2028\u2029]/).find((l) => l.startsWith(`${name}=`));
    return line === undefined ? null : line.slice(name.length + 1).trim();
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------- into archive.db

/** The archive's chat and message id of a collected item: sha256 of json.dumps([...], ensure_ascii=False). */
export const ids = (network: string, account: string, chat: string, remoteId: string) => [
  `history:${network}:${sha256(pyDumps([account, chat], null))}`,
  `history:${network}:${sha256(pyDumps([account, chat, remoteId], null))}`,
];

/** A chat still on its own archive view (never linked, joined elsewhere or unlinked) takes the live room the collector
 *  learned, with the old chats joined to it, as linkChat takes them. In Discord only when every one of them is that
 *  very channel's (linkAllowed's rule); otherwise it waits for Weft's guarded link. */
function learnRoom(c: Database, chat: string, room: string, network: string, channel: [string, string]) {
  if (!c.query("SELECT 1 FROM chats AS c WHERE id = ? AND c.room = 'archive:' || c.id AND id NOT IN (SELECT chat FROM unlinked)").get(chat)) return;
  const along = c.query('SELECT id FROM chats WHERE room = ? AND id != ?').values(`archive:${chat}`, chat).map((r) => String(r[0]));
  if (network === 'discord' && along.some((x) => {
    const got = channelOfChat(c, x);
    return got === null || got[0] !== channel[0] || got[1] !== channel[1];
  })) return;
  c.query('UPDATE chats SET room = ? WHERE id = ? OR room = ?').run(room, chat, `archive:${chat}`);
}

type Item = { network: string; account: string; chat: string; id: string; ts: unknown; sender: string; me: number; body: string; title: string; room: string | null; native: string; raw: string };

export function importHistory(source: string, target: string, dryRun = false) {
  source = resolve(source);
  target = resolve(target);
  if (source === target) throw new Error('Source and target must differ');
  const src = new Database(source, { readonly: true });
  try {
    // One consistent read snapshot even while the collector is committing new pages.
    src.exec('BEGIN');
    const counts = Object.fromEntries(src.query("SELECT network,count(*),count(DISTINCT account||':'||chat) FROM items GROUP BY network").values()
      .map(([n, count, chats]) => [String(n), { messages: count, chats }]));
    // Validate every row before making a backup or changing the destination.
    for (const row of src.query('SELECT * FROM items').iterate() as IterableIterator<Item>) {
      if (!['discord', 'whatsapp', 'edupage'].includes(row.network)) throw new Error('Unknown network');
      if (!row.chat || !row.id || typeof row.ts !== 'number' || !Number.isInteger(row.ts)) throw new Error('Invalid identity/timestamp');
      pyLoads(row.raw);
      const native = pyLoads(row.native);
      if (!Array.isArray(native) || native.some((i) => typeof i !== 'string' || !i.startsWith('$'))) throw new Error('Invalid native mapping');
    }
    if (dryRun) return { dry_run: true, source: counts };
    const backup = backupBeside(target, 'history');
    const c = open(target);
    let added = 0;
    try {
      c.exec(`
        CREATE TABLE IF NOT EXISTS history_data (
            message TEXT PRIMARY KEY, network TEXT NOT NULL, account TEXT NOT NULL,
            chat TEXT NOT NULL, remote_id TEXT NOT NULL, raw TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS history_native (
            message TEXT NOT NULL, native_id TEXT NOT NULL, PRIMARY KEY(message,native_id));
        CREATE INDEX IF NOT EXISTS history_native_message ON history_native(message);
        ${HISTORY_NETWORK};`);
      write(c, () => {
        // The collector keeps each channel's current room in `channels`; its items keep the room of their day.
        let learned = new Map<string, string>();
        try {
          learned = new Map(src.query('SELECT network,account,chat,room FROM channels').values().filter((r) => r[3]).map(([n, a, ch, r]) => [`${n}\0${a}\0${ch}`, String(r)]));
        } catch {
          // a source archive from before `channels`
        }
        const learn = new Map<string, [string, string, string, string]>(); // chat → (live room, network, account, channel)
        const chat = c.query(`INSERT INTO chats VALUES (?,?,?,?, 'history') ON CONFLICT(id) DO UPDATE SET title=excluded.title`);
        const message = c.query('INSERT OR IGNORE INTO messages VALUES (?,?,?,?,?,?)');
        const data = c.query('INSERT INTO history_data VALUES (?,?,?,?,?,?) ON CONFLICT(message) DO UPDATE SET raw=excluded.raw');
        const nat = c.query('INSERT OR IGNORE INTO history_native VALUES (?,?)');
        for (const row of src.query('SELECT * FROM items ORDER BY network,account,chat,id').iterate() as IterableIterator<Item>) {
          const [id, ident] = ids(row.network, row.account, row.chat, row.id) as [string, string];
          // An unlinked conversation has its own read-only archive view, never a fake Matrix room. The channel's
          // newest room first: a portal made again replaces the one the old items name.
          let room = learned.get(`${row.network}\0${row.account}\0${row.chat}`) || row.room || `archive:${id}`;
          if (row.network === 'edupage') room = `archive:${id}`;
          if (!room.startsWith('archive:')) learn.set(id, [room, row.network, row.account, row.chat]);
          // An existing chat keeps its room here (a link, a join, an unlink); a new one starts in the room known.
          chat.run(id, row.network, row.title, room);
          added += message.run(ident, id, row.ts as number, row.sender, row.me, row.body).changes;
          data.run(ident, row.network, row.account, row.chat, row.id, row.raw);
          for (const n of pyLoads(row.native) as string[]) nat.run(ident, n);
        }
        for (const [id, [room, network, account, channel]] of learn) learnRoom(c, id, room, network, [account, channel]);
      });
    } finally {
      c.close();
    }
    return { source: counts, added_messages: added, backup };
  } finally {
    src.close();
  }
}

/** The source archive's default place. */
export const STORE = `${homedir()}/exports/weft-history/history.db`;
export const storeExists = (path: string) => existsSync(path);
