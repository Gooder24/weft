// The archive's HTTP for Weft on 127.0.0.1:29324 (Caddy: /_archive/), only for Karchi (the account of ./token, or with
// ARCHIVE_OWNER_FILE the server's first account that calls it), and its background work: every hour a copy of the
// homeserver (mirror), its photos, thumbnails and ./local; every read receipt of others as it comes.
//
//   GET  /_archive/rooms/{room}/messages?before=&id=&limit=[&local=1][&stored=1]   older messages Weft's room does not have
//        (stored=1: only what archive.db has, a bridge is never asked for more: Weft's offline copy pages with it;
//        `end: true` beside a short page of a room no bridge serves: nothing is older)
//   GET  /_archive/rooms/{room}/media?kind=&before=&id=&limit=          the gallery, newest first
//   GET  /_archive/rooms/{room}/receipts?since=                         every receipt of others the archive saw
//   GET  /_archive/rooms/{room}/people                                  Meta ghosts' names and usernames
//   GET  /_archive/media/{id}[?w=320[&fit=scale]]                       a file or its thumbnail
//   GET  /_archive/voice/{message id}                                   a Messenger or Instagram voice message kept without its file
//   GET  /_archive/search?q=&limit=&room=   GET /_archive/chats (X-Weft-Imports: importsStamp)   GET /_archive/stats?room=…
//   GET  /_archive/discord/{dms,channels,people}
//   POST /_archive/chats/link {chat, room}   POST /_archive/beeper/{upload,plan,import,forget}
import type { Database } from 'bun:sqlite';
import { existsSync, fsyncSync, linkSync, closeSync, openSync, readFileSync, statSync, unlinkSync, writeSync, chmodSync } from 'node:fs';
import { join } from 'node:path';
import { homeserver, MINT, q, tokenLogin, type Call } from '../lib/hs.ts';
import { fail, json } from '../lib/http.ts';
import { isRecord, parseQs, PY_SPACE, pyDumps, pyInt, pySlice, unquote } from '../lib/py.ts';
import { Beeper, BadPiece, DiskFull, ImportFailed, NoUpload, OtherOffset, TooLong } from './beeper.ts';
import { BridgeDown, bridgeState, fetchMore, fetchOutlookFile, StillEmpty, voiceFile, type Bridges } from './bridges.ts';
import { acceptsGzip, askable, DISCORD_CDN, etagMatches, exportUntil, indexDiscordMedia, linkChat, mediaName, messageExtras, monthCounts,
  NATIVE_DUPLICATE, historyPage, PROTOCOLS, roomExportEnd, roomMedia, roomPeople, roomReceipts } from './core.ts';
import { open, write } from './db.ts';
import * as discord from './discord.ts';
import { NotPicture, TooLarge, cacheMatrixMedia, fetchDiscordFile, hsGet, mxcPath, thumbnail, warmThumbs, type Paths } from './media.ts';
import { freshRooms, mirror, watchReceipts, whoami } from './mirror.ts';
import { Reader, type ChatsBody } from './query-worker.ts';

export type Config = {
  home: string; spike: string; hs: string; db: string; media: string; thumbs: string; port: number; ownerFile: string | null;
  discordDb: string; beeperSpare: number; beeperMemory: string;
};

export function config(env = process.env): Config {
  const home = env.ARCHIVE_HOME ?? join(process.env.HOME ?? '', 'matrix-spike', 'archive');
  const spike = env.ARCHIVE_SPIKE ?? join(process.env.HOME ?? '', 'matrix-spike');
  const db = env.ARCHIVE_DB ?? join(home, 'archive.db');
  return {
    home, spike, db, hs: env.HS ?? 'http://127.0.0.1:8008', media: env.ARCHIVE_MEDIA ?? join(home, 'media'), thumbs: env.ARCHIVE_THUMBS ?? join(home, 'thumbs'),
    port: Number(env.ARCHIVE_PORT ?? 29324), ownerFile: env.ARCHIVE_OWNER_FILE ?? null,
    discordDb: env.DISCORD_BRIDGE_DB ?? join(spike, 'discord', 'bridge.db'),
    beeperSpare: Number(env.ARCHIVE_BEEPER_SPARE ?? 2 * 2 ** 30), beeperMemory: env.ARCHIVE_BEEPER_MEMORY ?? '2G',
  };
}

const ROOM = new RegExp(`^![^/:${PY_SPACE}]+(?::[^/${PY_SPACE}]+)?$`);
const log = (...a: unknown[]) => console.log(...a);
/** Sources whose messages Weft sees come by itself. */
const LIVE = "('matrix', 'bridge', 'gmail', 'outlook')";
const errText = (e: unknown) => (e instanceof Error ? `${e.name} ${e.message}` : String(e));

export class Archive {
  private db: Database | null = null;
  /** The archive's database, opened (and made) on first use: as archive.py's db(), a command that fails first leaves none. */
  get c(): Database {
    return (this.db ??= open(this.cfg.db));
  }
  readonly call: Call;
  readonly paths: Paths;
  readonly bridges: Bridges;
  readonly beeper: Beeper;
  owner: string | null = null;
  hsToken: string | null = null; // the archive's own login, for attachments on the homeserver
  private tokens = new Map<string, number>(); // access token -> when it was last confirmed as Karchi's; a minute
  private chats = { key: '', at: -Infinity, raw: new Uint8Array(), gz: new Uint8Array(), tag: '', rows: [] as ChatsBody['rows'], gen: 0 };
  // What of the list changed when, so a Weft that has it takes only that (?since=): a chat's row hash and the number of
  // the list it came with; `gone` the chats no longer in it. Kept while the service runs, then everyone takes it whole.
  private chatRows = { run: Date.now().toString(36), n: 0, tag: '', has: new Map<string, { hash: string; n: number }>(), gone: new Map<string, number>() };
  private building: { key: string; p: Promise<ChatsBody> } | null = null;
  private imports = { at: -Infinity, top: -1, stamp: '' };
  private news = { top: -1, old: 0, imported: 0 };
  // The slow reads, each in a worker of its own (query-worker.ts): the chat list, and search with stats.
  readonly chatReader: Reader;
  readonly queries: Reader;

  constructor(readonly cfg: Config) {
    this.chatReader = new Reader(cfg.db);
    this.queries = new Reader(cfg.db);
    this.call = homeserver(cfg.hs);
    this.paths = { media: cfg.media, thumbs: cfg.thumbs, hs: cfg.hs, discordDb: join(cfg.spike, 'discord', 'bridge.db') };
    this.bridges = { media: cfg.media, tokenFile: join(cfg.home, 'bridge-token') };
    this.beeper = new Beeper({ uploads: join(cfg.db, '..', 'beeper-uploads'), db: cfg.db, spike: cfg.spike, media: cfg.media,
      importer: join(import.meta.dir, 'main.ts'), spare: cfg.beeperSpare, memory: cfg.beeperMemory });
  }

  login() {
    return tokenLogin(this.call, { tokenFile: join(this.cfg.home, 'token'), mint: MINT, device: 'Weft archive' });
  }

  /** A link bumps gen, also during a build, which then is not taken as current. */
  chatsChanged() {
    this.chats.gen++;
  }

  /** How many messages came since the start into the old chats and mail of the list (old) and from an import or a
   *  collection (imported). Nearly all new ones are in live rooms and change neither, but each one used to rebuild
   *  the list, which reads 110 MB: about 300 GB from the disk a day on asus (2026-12-24). */
  private arrived() {
    const top = Number(this.c.query('SELECT max(rowid) FROM messages').values()[0]![0]);
    if (this.news.top < 0) this.news.top = top;
    else if (top < this.news.top) this.news = { top, old: this.news.old + 1, imported: this.news.imported + 1 }; // the newest was deleted: rowids start over
    else if (top > this.news.top) {
      const [old, imported] = this.c.query(`SELECT count(*) FILTER (WHERE c.room IS NULL OR c.room LIKE 'archive:%'), count(*) FILTER (WHERE c.source NOT IN ${LIVE})
          FROM messages m CROSS JOIN chats c ON c.id = m.chat WHERE m.rowid > ?`).values(this.news.top)[0]!;
      this.news = { top, old: this.news.old + Number(old), imported: this.news.imported + Number(imported) };
    }
    return this.news;
  }

  /** (json bytes, gzip bytes, hash for the ETags) of {"chats": conversations}, kept while the archive is unchanged and
   *  at most ten minutes (another process that rewrites a message in place). Built in its own worker; requests
   *  meanwhile share the build. */
  async chatsBody(): Promise<ChatsBody> {
    const [chats, gone] = this.c.query(`SELECT (SELECT count(*) || '/' || total(length(title)) || '/' || count(DISTINCT coalesce(room, 'archive:' || id)) FROM chats WHERE room IS NULL OR room LIKE 'archive:%'),
        (SELECT count(*) || '/' || coalesce(max(at), 0) FROM mail_gone)`).values()[0]!;
    const key = `${this.chats.gen}|${this.arrived().old}|${chats}|${gone}`;
    if (this.chats.key === key && performance.now() - this.chats.at <= 600_000) return this.chats;
    if (this.building?.key !== key) {
      const at = performance.now();
      const p = this.chatReader.ask({ op: 'chats' }).then((b) => {
        if (at >= this.chats.at) this.chats = { ...this.chats, ...b, key, at };
        return b;
      }).finally(() => {
        if (this.building?.p === p) this.building = null;
      });
      this.building = { key, p };
    }
    return this.building.p;
  }

  /** The first account to call an install.sh archive becomes its owner, for good (the file is written once). */
  private claimOwner(who: string) {
    const file = this.cfg.ownerFile!;
    if (this.owner !== null) return;
    if (existsSync(file) && !readFileSync(file, 'utf8').trim()) unlinkSync(file); // an older empty one
    // Written whole beside it, then linked in (which fails if another got there first): never an empty owner file.
    const tmp = `${file}.${process.pid}`;
    try {
      const fd = openSync(tmp, 'w', 0o600);
      try {
        writeSync(fd, who);
        fsyncSync(fd);
      } finally {
        closeSync(fd);
      }
      chmodSync(tmp, 0o600);
      try {
        linkSync(tmp, file);
        this.owner = who;
      } catch {
        this.owner = readFileSync(file, 'utf8').trim() || null;
      }
    } finally {
      try {
        unlinkSync(tmp);
      } catch {
        // gone already
      }
    }
    log('archive: owned by', this.owner);
  }

  private async karchi(req: Request) {
    const token = (req.headers.get('authorization') ?? '').replace(/^Bearer /, '').trim();
    if (!token) return false;
    const now = Date.now();
    for (const [t, at] of this.tokens) if (now - at >= 60_000) this.tokens.delete(t);
    if (this.tokens.has(token)) return true;
    let who: string;
    try {
      who = String((await this.call('GET', '/_matrix/client/v3/account/whoami', undefined, token, 10_000) as Record<string, unknown>).user_id);
    } catch {
      return false;
    }
    if (this.owner === null && this.cfg.ownerFile) this.claimOwner(who);
    if (who !== this.owner) return false;
    this.tokens.set(token, now);
    return true;
  }

  async fetch(req: Request): Promise<Response> {
    const url = new URL(req.url);
    const path = url.pathname, query = url.search.slice(1);
    if (req.method === 'POST') {
      if (path !== '/_archive/chats/link' && !path.startsWith('/_archive/beeper/')) return fail(404, 'not found');
      if (!(await this.karchi(req))) return fail(401, 'not Karchi');
      if (path.startsWith('/_archive/beeper/')) {
        // dict(parse_qsl(...)): the last value of each name
        const args = new Map([...parseQs(query)].map(([k, v]) => [k, v.at(-1)!]));
        return this.beeperRoute(path.slice('/_archive/beeper/'.length), args, req);
      }
      return this.link(req);
    }
    if (req.method !== 'GET') return fail(404, 'not found');
    const m = /^\/_archive\/rooms\/([^/]+)\/messages$/.exec(path);
    const g = /^\/_archive\/rooms\/([^/]+)\/media$/.exec(path);
    const f = /^\/_archive\/media\/(\p{Nd}+)$/u.exec(path);
    const rc = /^\/_archive\/rooms\/([^/]+)\/receipts$/.exec(path);
    const pp = /^\/_archive\/rooms\/([^/]+)\/people$/.exec(path);
    const dc = ['/_archive/discord/dms', '/_archive/discord/channels', '/_archive/discord/people'].includes(path);
    const vo = /^\/_archive\/voice\/([^/]+)$/.exec(path);
    if (!(m || g || f || vo || rc || pp || dc) && !['/_archive/search', '/_archive/chats', '/_archive/stats'].includes(path)) return fail(404, 'not found');
    if (!(await this.karchi(req))) return fail(401, 'not Karchi');
    const all = parseQs(query);
    if (path === '/_archive/stats') {
      const rooms = [...new Set(all.get('room') ?? [])];
      if (!rooms.length) return fail(400, 'room=… missing');
      if (this.hsToken) await freshRooms(this.c, this.call, rooms, this.hsToken, this.owner!, log);
      void this.c; // db(): archive.db with its tables before the read-only worker opens it
      return json(await this.queries.ask({ op: 'stats', rooms }));
    }
    const args = new Map([...all].map(([k, v]) => [k, v[0]!]));
    const room = (r: RegExpExecArray) => unquote(r[1]!);
    if (dc) return this.discordRoute(path.slice(path.lastIndexOf('/') + 1), args);
    if (g) return this.gallery(room(g), args);
    if (f) return this.mediaFile(pyInt(f[1]!), args);
    if (vo) return this.voice(unquote(vo[1]!));
    if (rc) {
      let since: number;
      try {
        since = pyInt(args.get('since') ?? '0');
      } catch {
        return fail(400, 'since is a number');
      }
      return json({ receipts: roomReceipts(this.c, room(rc), since) });
    }
    if (pp) {
      try {
        return json({ people: roomPeople(this.c, room(pp), this.cfg.spike) });
      } catch (e) {
        log('archive: people', errText(e));
        return fail(503, 'cannot read the bridge');
      }
    }
    if (path === '/_archive/chats') return this.chatList(req, args.get('since') ?? '');
    if (!m) {
      let limit: number;
      try {
        limit = Math.max(1, Math.min(500, pyInt(args.get('limit') ?? '100')));
      } catch {
        return fail(400, 'limit is a number');
      }
      void this.c; // db(), as for stats
      return json({ results: await this.queries.ask({ op: 'search', text: args.get('q') ?? '', limit, room: args.get('room') }) });
    }
    return this.messages(room(m), args);
  }

  /** How much the archive holds of what only an import or a collection brings (exports, collected history), counted
   *  again when one of those came or ten minutes passed. Weft keeps whole chats on the device and reads them there (app/src/main/03-offline.ts): when
   *  this changes, old messages came that its copies lack, and it takes every chat from here again. Live messages,
   *  a bridge's pages and mail are left out: Weft sees those come by itself. */
  importsStamp() {
    const top = this.arrived().imported;
    if (top !== this.imports.top || performance.now() - this.imports.at > 600_000) {
      const stamp = String(this.c.query(`SELECT count(*) FROM chats c CROSS JOIN messages m ON m.chat = c.id
          WHERE c.source NOT IN ${LIVE}`).values()[0]![0]);
      // Outlook mail kept by its files' names only got the files (matrix-microsoft files.go): once for each account.
      const [files] = this.c.query("SELECT count(*) FROM sqlite_master WHERE name = 'outlook_files'").values()[0]![0]
        ? this.c.query('SELECT count(*) FROM outlook_files WHERE done').values()[0]! : [0];
      this.imports = { at: performance.now(), top, stamp: files ? `${stamp}+${files}` : stamp };
    }
    return this.imports.stamp;
  }

  /** Numbers the list `b` and what is new in it since the one before; its mark. */
  private chatsMark(b: ChatsBody) {
    const k = this.chatRows;
    if (k.tag !== b.tag) {
      k.tag = b.tag;
      k.n++;
      const now = new Set<string>();
      for (const [id, hash] of b.rows) {
        now.add(id);
        if (k.has.get(id)?.hash !== hash) k.has.set(id, { hash, n: k.n });
        k.gone.delete(id);
      }
      for (const id of k.has.keys()) if (!now.has(id)) { k.has.delete(id); k.gone.set(id, k.n); }
    }
    return `${k.run}.${k.n}`;
  }

  /** The list; with `since` (X-Weft-Mark of an earlier answer) only the chats that changed after it, and `gone`. */
  private async chatList(req: Request, since = '') {
    const body = await this.chatsBody(), { raw, gz, tag: sha } = body, mark = this.chatsMark(body);
    const zipped = acceptsGzip(req.headers.get('accept-encoding'));
    const tag = `W/"${sha}"`; // weak: the gzip and plain lists are the same list, also when Caddy unzips it
    const inm = req.headers.get('if-none-match');
    const same = { ETag: tag, Vary: 'Accept-Encoding', 'X-Weft-Imports': this.importsStamp(), 'X-Weft-Mark': mark };
    if (inm !== null && etagMatches([inm], tag)) return new Response(null, { status: 304, headers: same });
    const [run, n] = since.split('.');
    if (run === this.chatRows.run && /^\d+$/.test(n ?? '')) {
      const of = Buffer.from(raw.buffer, raw.byteOffset, raw.byteLength);
      const chats = body.rows.filter(([id]) => this.chatRows.has.get(id)!.n > Number(n)).map(([, , a, b]) => of.toString('utf8', a, b));
      const gone = [...this.chatRows.gone].filter(([, at]) => at > Number(n)).map(([id]) => id);
      return new Response(`{"chats":[${chats.join(',')}],"gone":${JSON.stringify(gone)}}`, { headers: { 'Content-Type': 'application/json', ...same } });
    }
    return new Response(zipped ? gz : raw, { headers: { 'Content-Type': 'application/json', ...same, ...(zipped ? { 'Content-Encoding': 'gzip' } : {}) } });
  }

  private messages(room: string, args: Map<string, string>) {
    let before: number, after: number, limit: number;
    try {
      before = pyInt(args.get('before') ?? String(2 ** 62));
      after = pyInt(args.get('after') ?? '0');
      limit = Math.max(1, Math.min(500, pyInt(args.get('limit') ?? '200')));
    } catch {
      return fail(400, 'before, after and limit are numbers');
    }
    const afterId = args.get('id') ?? ''; // paging on: older than this archived message, also within the same ms
    const c = this.c;
    const page = (where: string, ...a: (string | number)[]) => historyPage(c, room, where, a, before, afterId, limit);
    const answer = (rows: unknown[][], until: number | null | undefined, end = false) => {
      const extras = messageExtras(c, rows.map((r) => String(r[0])));
      const messages = rows.map(([i, ts, s, me, b]) => ({ id: i, ts, sender: s, me: Boolean(me), body: b, ...extras.get(String(i)) }));
      return json(until === undefined ? { messages } : { until, messages, ...(end ? { end: true } : {}) });
    };
    if (args.get('local') === '1') {
      // Exported messages missing inside a loaded Matrix history page. Only reads SQLite: never asks a bridge.
      return answer(page(`(c.source='history' OR (c.source='messenger-export' AND NOT ${NATIVE_DUPLICATE})) AND m.ts >= ?`, after), undefined);
    }
    // `end`: a room no bridge serves (an old chat, a mail thread) has nothing below a page that came short
    return this.olderMessages(room, afterId, page, args.get('stored') === '1').then(([rows, until, plain]) => answer(rows, until, plain && rows.length < limit), (e) => {
      if (!(e instanceof BridgeDown || e instanceof StillEmpty)) throw e;
      log('archive:', room, errText(e));
      return fail(503, 'the bridge cannot fetch now');
    });
  }

  /** Only what came from elsewhere: the room's own messages are on the homeserver already. */
  private async olderMessages(room: string, afterId: string, page: (where: string, ...a: (string | number)[]) => unknown[][], stored = false): Promise<[unknown[][], number | null, boolean?]> {
    const c = this.c;
    let state = bridgeState(c, this.bridges, room);
    let until: number | null = null;
    if (!state) return [page("c.source != 'matrix'"), exportUntil(c, room), true];
    // The bridge's pages run back without gaps from the room's first message. Exports only fill in below the oldest
    // one, once the bridge has nothing older (or is resting). Weft pages on from an export row: stay in the exports.
    const inExports = Boolean(afterId) && !afterId.startsWith('bridge:');
    const low = () => c.query(`SELECT min(m.ts) FROM messages m JOIN chats c ON c.id = m.chat
        WHERE c.room = ? AND c.source IN ('bridge', 'matrix')`).values(room)[0]![0] as number | null;
    // Once the bridge's pages (or the room's first message on the homeserver) reach the room's newest exported
    // message, the export has the rest: no more fetching.
    const lowest = low(), expEnd = roomExportEnd(c, room);
    if (lowest !== null && expEnd !== null && lowest <= expEnd) state = [state[0], true, true];
    let rows = inExports ? [] : page("c.source = 'bridge'");
    if (!rows.length && !state[1] && !inExports && !stored) {
      await fetchMore(c, this.bridges, state[0], room, this.owner!, () => page("c.source = 'bridge'").length > 0);
      rows = page("c.source = 'bridge'");
      state = bridgeState(c, this.bridges, room)!;
    }
    // stored: what the bridge has not brought yet stays out; the exports below it are there already
    if (!rows.length && (state[1] || inExports || stored)) {
      // below both the bridge's oldest page and the room's first message on the homeserver
      const floor = low();
      rows = page("c.source NOT IN ('matrix', 'bridge') AND m.ts < ?", floor ?? 2 ** 62);
      if (!state[2]) until = exportUntil(c, room);
    }
    return [rows, until];
  }

  /** The gallery: newest first; the first page (no before) also has every month's count and the total, so Weft can
   *  lay the whole gallery out at once. */
  private gallery(room: string, args: Map<string, string>) {
    let limit: number, before: number, afterId: number;
    try {
      limit = Math.max(1, Math.min(2000, pyInt(args.get('limit') ?? '500')));
      before = pyInt(args.get('before') ?? String(2 ** 62));
      afterId = pyInt(args.get('id') ?? String(2 ** 62));
    } catch {
      return fail(400, 'before, id and limit are numbers');
    }
    const k = args.get('kind');
    const items = roomMedia(this.c, room, k === 'image' || k === 'video' ? k : null);
    const page = items.filter((it) => it.ts < before || (it.ts === before && it.id < afterId)).slice(0, limit);
    return json(args.has('before') ? { items: page } : { items: page, total: items.length, months: monthCounts(items) });
  }

  /** A file: ?w=320 its square thumbnail, ?w=480&fit=scale the whole picture within 480 px, else the original. 415 when
   *  no thumbnail of it can ever be made (broken, or too large to decode here): asking again changes nothing, while 502
   *  is a file or a homeserver that could not be read this time. */
  private async mediaFile(ident: number, args: Map<string, string>) {
    const row = this.c.query('SELECT path, kind, original_uri, thumb, mime FROM message_media WHERE rowid=?').values(ident)[0];
    if (!row || !(row[0] || String(row[2]).startsWith('mxc://') || askable(String(row[2])))) return fail(404, 'no such file');
    let [path, kind] = row as [string | null, string];
    const uri = String(row[2]), thumb = row[3] as string | null, mime = String(row[4]);
    try {
      if (!path && DISCORD_CDN.test(uri)) path = await fetchDiscordFile(this.c, this.paths, ident, uri);
      else if (!path && askable(uri)) path = await fetchOutlookFile(this.c, this.bridges, ident, uri);
      if (args.get('w')) {
        if (kind === 'file' && mime.startsWith('video/')) kind = 'video'; // a video kept as a file still has a frame
        const data = await thumbnail(this.paths, { path, kind, uri, thumb }, this.hsToken, args.get('fit') === 'scale' ? 480 : 0);
        return bytes(data, 'image/jpeg');
      }
      if (path) {
        const full = join(this.cfg.media, path);
        const size = statSync(full).size;
        const name = mediaName(uri, path);
        return new Response(Bun.file(full), { headers: {
          'Content-Type': mime, ...(name ? { 'Content-Disposition': `inline; filename*=UTF-8''${q(name)}` } : {}),
          'Content-Length': String(size), 'Cache-Control': 'private, max-age=31536000, immutable',
        } });
      }
      return bytes(await hsGet(this.cfg.hs, mxcPath(uri), this.hsToken), mime);
    } catch (e) {
      if (isRecord(e) && e.code === 'ENOENT') return fail(404, 'file is gone');
      if (e instanceof NotPicture || e instanceof TooLarge) return fail(415, 'no thumbnail of this file');
      log('archive: media', ident, errText(e));
      return fail(502, 'cannot read the file');
    }
  }

  private async voice(id: string) {
    let row: number | null;
    try {
      row = await voiceFile(this.c, this.bridges, id, this.owner!);
    } catch (e) {
      if (!(e instanceof BridgeDown)) throw e;
      log('archive: voice', errText(e));
      return fail(502, 'the bridge cannot fetch now');
    }
    return row === null ? fail(404, 'no such voice message') : this.mediaFile(row, new Map());
  }

  /** Weft found the person of an old chat on a bridge: the conversation's history then belongs to that room. Karchi
   *  must be in the room. An old Discord chat goes only to the bridge's room of its own channel. */
  private async link(req: Request) {
    const token = (req.headers.get('authorization') ?? '').replace(/^Bearer /, '').trim();
    let chat: string, room: string;
    try {
      const body: unknown = JSON.parse((await capped(req, 65536)) || '{}');
      if (!isRecord(body) || !('chat' in body) || !('room' in body)) throw new Error('missing');
      chat = String(body.chat);
      room = String(body.room);
    } catch {
      return fail(400, 'chat and room are needed');
    }
    if (!chat.startsWith('archive:') || !ROOM.test(room)) return fail(400, 'not an archived chat and a room');
    let joined: unknown[], bridged: unknown[];
    try {
      const j = await this.call('GET', '/_matrix/client/v3/joined_rooms', undefined, token, 15_000);
      joined = isRecord(j) && Array.isArray(j.joined_rooms) ? j.joined_rooms : [];
    } catch {
      return fail(502, 'the homeserver did not answer');
    }
    if (!joined.includes(room)) return fail(403, 'Karchi is not in that room');
    // The room's own m.bridge: a new Discord portal the archive has not mirrored yet counts as Discord too.
    try {
      const state = await this.call('GET', `/_matrix/client/v3/rooms/${q(room)}/state`, undefined, token, 15_000);
      bridged = (Array.isArray(state) ? state : []).filter((ev) => isRecord(ev) && (ev.type === 'm.bridge' || ev.type === 'uk.half-shot.bridge'))
        .map((ev) => {
          const p = isRecord(ev.content) && isRecord(ev.content.protocol) ? ev.content.protocol.id : undefined;
          return typeof p === 'string' && Object.hasOwn(PROTOCOLS, p) ? PROTOCOLS[p] : p;
        });
    } catch {
      return fail(502, 'the homeserver did not answer');
    }
    // The guard and the move in one write transaction: a join in between cannot slip a chat along.
    let b: Database | null = null;
    try {
      b = discord.bridgeDb(this.cfg.discordDb);
    } catch {
      b = null;
    }
    let outcome: 'linked' | 'refused' | 'down' | 'no';
    try {
      outcome = write(this.c, () => {
        let allowed: boolean;
        try {
          allowed = discord.linkAllowed(this.c, b, this.owner!, chat, room, bridged.includes('discord'));
        } catch {
          throw new Error('down'); // the bridge's database is there but did not answer: nothing moves
        }
        if (!allowed) throw new Error('refused');
        return linkChat(this.c, chat, room) ? 'linked' : 'no';
      });
    } catch (e) {
      if (!(e instanceof Error) || !['down', 'refused'].includes(e.message)) throw e;
      outcome = e.message as 'down' | 'refused';
    } finally {
      b?.close();
    }
    if (outcome === 'down') return fail(503, "the Discord bridge's database did not answer");
    if (outcome === 'refused') return fail(409, 'that room is another Discord chat');
    if (outcome === 'linked') {
      this.chatsChanged(); // the chat left the list of old conversations
      return json({ linked: true });
    }
    // Already linked (Weft in another window): say where, so that window opens the live room.
    const now = this.c.query('SELECT room FROM chats WHERE id = ?').values(chat.replace(/^archive:/, ''))[0]?.[0];
    if (typeof now === 'string' && now && !now.startsWith('archive:')) return json({ error: 'already linked', room: now }, 409);
    return fail(409, 'already linked or not in the archive');
  }

  /** upload?file=index.db|index.db-wal|media/<id>&offset=N[&upload=ID] with a piece as the body (without upload: a new
   *  one, from index.db's start) → {upload, size}; a wrong offset answers 409 with the size there, a nearly full disk
   *  507. plan, import, forget {upload}: count only, import (backs up the archive first, then deletes the upload) or
   *  delete it. */
  private async beeperRoute(what: string, args: Map<string, string>, req: Request) {
    const bp = this.beeper;
    bp.prune();
    if (what === 'upload') {
      let offset: number, length: number;
      try {
        offset = pyInt(args.get('offset') ?? '0');
        length = pyInt(req.headers.get('content-length') || '0');
      } catch {
        return fail(400, 'offset and length are numbers');
      }
      const upload = args.get('upload') ?? null, name = args.get('file') ?? '';
      try {
        bp.checkPiece(upload, name, offset, length);
        const [id, size] = await bp.receivePiece(upload, name, offset, length, req.body);
        return json({ upload: id, size });
      } catch (e) {
        if (e instanceof BadPiece) return fail(400, e.message);
        if (e instanceof OtherOffset) return json({ error: 'another offset', size: e.size }, 409);
        if (e instanceof NoUpload) return fail(404, 'no such upload');
        if (e instanceof DiskFull || (isRecord(e) && typeof e.code === 'string')) return fail(507, e instanceof Error ? e.message : String(e));
        throw e;
      }
    }
    if (!['plan', 'import', 'forget'].includes(what)) return fail(404, 'not found');
    let upload: unknown;
    try {
      const body: unknown = JSON.parse((await capped(req, 4096)) || '{}');
      if (!isRecord(body)) throw new Error('not an object');
      upload = body.upload;
    } catch {
      return fail(400, 'upload is needed');
    }
    if (what === 'forget') {
      const folder = bp.folder(upload);
      if (!folder) return fail(404, 'no such upload');
      bp.forget(folder);
      return json({ forgotten: true });
    }
    const folder = bp.take(upload); // marked as read before a prune can take it
    if (!folder) return fail(404, 'no such upload');
    try {
      if (!existsSync(join(folder, 'index.db'))) return fail(400, 'index.db is missing');
      if (bp.isRunning) return fail(409, 'another count or import is running');
      if (what === 'import' && !bp.roomForImport(folder)) return fail(507, "the server's disk is nearly full");
      const report = await bp.run(folder, what === 'plan');
      if (report === null) return fail(409, 'another count or import is running');
      if (what === 'import') this.chatsChanged();
      return new Response(pyDumps(report, null), { headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
    } catch (e) {
      if (e instanceof TooLong) return fail(504, e.message);
      if (e instanceof ImportFailed) return fail(e.message.includes('not Beeper') ? 422 : 500, e.message);
      throw e;
    } finally {
      bp.release(folder);
    }
  }

  /** Read from the bridge's database and the archive only. */
  private discordRoute(what: string, args: Map<string, string>) {
    let b: Database;
    try {
      b = discord.bridgeDb(this.cfg.discordDb);
    } catch {
      return fail(503, 'no Discord bridge');
    }
    try {
      if (what === 'channels') return json({ channels: discord.channels(b, this.owner!) });
      if (what === 'people') {
        const guild = args.get('guild') ?? '';
        if (!/^\p{Nd}{1,25}$/u.test(guild)) return fail(400, 'guild is needed');
        return json({ people: discord.people(this.c, b, this.owner!, guild, pySlice(args.get('q') ?? '', 40)) });
      }
      const account = discord.me(b, this.owner!);
      return json({ me: account, dms: discord.dms(b, this.owner!, discord.archiveTitles(this.c, account)) });
    } catch (e) {
      log('archive: discord', what, errText(e));
      return fail(503, 'cannot read the Discord bridge');
    } finally {
      b.close();
    }
  }

  /** Every hour: Discord attachments' rows, the homeserver's copy, its photos, thumbnails, and ./local (in a process
   *  of its own: writing ~8000 files must not hold up Weft's requests). A restart goes on where the hour was: each
   *  deploy did all of it again. */
  async hourly(token: string) {
    const last = statSync(join(this.cfg.home, 'local'), { throwIfNoEntry: false })?.mtimeMs ?? 0;
    await Bun.sleep(Math.min(3_600_000, Math.max(0, last + 3_600_000 - Date.now())));
    for (;;) {
      const step = async (what: string, work: () => unknown) => {
        try {
          await work();
        } catch (e) {
          log(`${what} failed:`, e instanceof Error ? e.message : e);
        }
      };
      await step('discord attachments', () => indexDiscordMedia(this.c));
      await step('mirror', () => mirror(this.c, this.call, token, log));
      await step('matrix media', () => cacheMatrixMedia(this.c, this.paths, token, log));
      await step('thumbnails', () => warmThumbs(this.c, this.paths, () => {}));
      await step('local copy', async () => {
        const p = Bun.spawn([process.execPath, join(import.meta.dir, 'main.ts'), 'local'], { stdout: 'inherit', stderr: 'inherit', env: process.env });
        const code = await p.exited;
        if (code) throw new Error(`archive local exited ${code}`);
      });
      await Bun.sleep(3_600_000);
    }
  }

  async serve() {
    this.beeper.sweep();
    if (this.cfg.ownerFile) {
      this.owner = existsSync(this.cfg.ownerFile) ? readFileSync(this.cfg.ownerFile, 'utf8').trim() || null : null;
      log('archive: serving', this.cfg.db, 'for', this.owner ?? 'the first account that calls it');
    } else {
      const me = await this.login();
      this.owner = await whoami(this.call, me.token);
      this.hsToken = me.token;
      void this.hourly(me.token);
      void watchReceipts(this.c, this.call, me.token, this.owner, log);
    }
    Bun.serve({
      hostname: '127.0.0.1', port: this.cfg.port, idleTimeout: 255,
      // Every route reads at most what it needs (a Beeper piece streams to disk), so a body too long is answered 400 by
      // the route, as archive.py did, not 413 by Bun.
      maxRequestBodySize: Number.MAX_SAFE_INTEGER,
      fetch: (req) => this.fetch(req).catch((e) => {
        log('archive:', new URL(req.url).pathname, errText(e));
        return fail(500, 'internal error');
      }),
    });
    log(`archive: listening on 127.0.0.1:${this.cfg.port}`);
  }
}

/** The body's first min(Content-Length, n) bytes:
 *  a body without Content-Length (chunked) is empty there, the rest is never read. */
async function capped(req: Request, n: number) {
  const want = Math.min(Number(req.headers.get('content-length') ?? 0) || 0, n);
  const reader = req.body?.getReader();
  const parts: Uint8Array[] = [];
  let got = 0;
  while (reader && got < want) {
    const { done, value } = await reader.read();
    if (done) break;
    parts.push(value);
    got += value.length;
  }
  await reader?.cancel().catch(() => {});
  return new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(parts).subarray(0, want));
}

const bytes = (data: Uint8Array<ArrayBuffer>, mime: string) => new Response(data, { headers: {
  'Content-Type': mime, 'Content-Length': String(data.length), 'Cache-Control': 'private, max-age=31536000, immutable',
} });

