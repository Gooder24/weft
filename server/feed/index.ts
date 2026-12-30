// Daily RSS/Atom, YouTube, X and Instagram reading for Weft (in weft-api, 127.0.0.1:29328 behind Caddy's /_feed/).
// No scheduled worker or seen events: only an explicit refresh inside a reading window reads the sources. The one exception
// is the owner's daily choice („Výber“, Labs, pick.ts) while it is switched on: `weft pick` asks once a day for the same
// refresh, with the same limits (Instagram's one batch a day is this one, not another), also outside a window.
//
// Reading windows open Feed and Weft's waiting messages together: `count` a day, `minutes` long (policy.json, Weft →
// Nastavenia → Správy; a change applies from the next day). Opening again while one runs, another window or device and
// a restart return the same window; it never grows, and today's count never resets. Each window is mirrored into the
// person's account data (sk.karchi.window) with their own token, so every Weft device learns it through /sync.
//
// Every person of this server has a feed of their own: the owner's files in FEED_DATA, anyone else's in
// FEED_DATA/users/<localpart>/, each with its own windows, sources, Instagram session and locks.
//
// A source is an RSS/Atom address, a YouTube channel (@handle, channel or video address; stored as the channel's feed)
// or an X profile (read without a login through FxTwitter's public API). A source may carry a `category`, Karchi's
// topic, which Feed shows as its own tab. A refresh reads those at most every FEED_WEB_EVERY seconds and Instagram
// once a day; expired stories are never shown. The Instagram feed has its own session (instagram-session.json), never
// the message bridge's; only POST /unfollow changes anything on Instagram, collecting only reads.
// YouTube's notifications (the bell: videos and streams, unlisted ones too, which a channel's RSS never lists) are read
// (YouTube's browse of FEnotifications_inbox) with a session of their own (youtube-session.json) on each refresh of the sources; their videos join the tile of the
// channel's source. Connecting takes YouTube's own cookies, or Google's whole session from a browser that signed in
// (`google`), which YouTube's sign-in redirects turn into YouTube's own, as in a browser; Google's is never kept.
//
//   GET  /_feed/doc                         the feed, its settings and the reading window
//   GET  /_feed/media?id=<item>&n=<index>   a picture or video of an item, cached (100 files), inside a window only
//   POST /_feed/window | /_feed/open        opens the next of today's windows (or returns the running one)
//   POST /_feed/window/close {start?}       ends the running window now
//   POST /_feed/policy {count, minutes}     from tomorrow
//   POST /_feed/settings {sources?, instagram?, hiddenStories?}
//   POST /_feed/refresh {first: true}       inside a window only: reads what is due and answers once RSS, YouTube and its
//                                           bell are in (2.5 s at most); `busy` while X and Instagram are still read
//   POST /_feed/refresh {rest: true}        waits for those (45 s at most, then asked again); {} waits for everything
//   POST /_feed/unfollow {user, username, confirm: true}   inside a window only
//   POST /_feed/instagram/connect {cookies} | /_feed/instagram/disconnect
//   POST /_feed/youtube/connect {cookies} | {google: [{name, value, domain, path}]} | /_feed/youtube/disconnect
//   POST /_feed/pick/settings {on?, off?}   the owner only, as every /pick/: the daily choice's switch and left out sources
//   POST /_feed/pick/mark {id, mark?: yes|no|null, done?}
//   POST /_feed/pick/collect                reads what is due for it (45 s at most, then asked again while `busy`)
//   POST /_feed/finish                      what older clients sent on leaving; changes nothing
//
// Moved from feed.py with its answers and files (core.ts keeps Python's meaning of the data).
import { createHash } from 'node:crypto';
import { lookup as dnsLookup } from 'node:dns/promises';
import { closeSync, existsSync, fsyncSync, mkdirSync, openSync, readdirSync, readFileSync, renameSync, statSync, unlinkSync, writeSync } from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import { dirname, join } from 'node:path';
import { domainToASCII } from 'node:url';
import { logger, type Service } from '../api/service.ts';
import { env, envInt, expandHome } from '../lib/config.ts';
import { holdFlock } from '../lib/lock.ts';
import { isGlobal, publicOnce } from '../lib/public-net.ts';
import { isRecord, parseQs, pyDumps, pyInt, pySlice, pyStr, pyStrip, PyValueError, truthy, urljoin, urlsplit } from '../lib/py.ts';
import { home, Users } from '../lib/users.ts';
import type { PickSource } from '../../app/src/truth.ts';
import {
  at, channelInPage, clean, expired, get, head, igItem, iter, lower, parseFeed, pyType, quote, sha256, urlencode, X_MEDIA,
  xHandle, xHost, xItems, youtubeAddress, youtubeNotices, channelKey, type Item, type Obj, type YoutubeNotice,
} from './core.ts';
import { changedMarks, changedSettings, instagramHome, pickDoc, pickFolder, pickHome, pickSettings, youtubeHome } from './pick.ts';

const MAX_BYTES = 8 * 1024 * 1024;
const MEDIA_MAX = 25 * 1024 * 1024;
const COUNTS = [1, 2, 3, 4, 5, 6, 7, 8]; // Karchi chooses 1–8 a day in Weft
const MINUTES = [5, 10, 15, 20, 30];
const WINDOW_TYPE = 'sk.karchi.window'; // account data the message list reads through /sync
const YT_FEED = 'https://www.youtube.com/feeds/videos.xml?channel_id=';
const DEFAULTS = { sources: [], instagram: true, hiddenStories: {} };
const REDIRECTS = [301, 302, 303, 307, 308];
// Fields by which Instagram marks an ad or a post it recommends (on the post or its feed_items wrapper): the following
// feed shows neither. A followed person's post often has no friendship_status at all, so that alone keeps nothing out.
const RECOMMENDED = ['ad_id', 'is_ad', 'injected', 'is_sponsored', 'explore', 'explore_context', 'explore_source_token',
  'is_suggested', 'suggested', 'suggested_users', 'end_of_feed_demarcator', 'stories_netego'];

// ------------------------------------------------------------------ errors, as feed.py's handlers tell them apart

/** OSError: the network or a file failed (a source that did not load, a 404 of a picture). */
export class OSErr extends Error {
  override name = 'OSError';
}
export class HTTPError extends OSErr {
  override name = 'HTTPError';
  constructor(readonly code: number, readonly body: Uint8Array = new Uint8Array()) {
    super(`HTTP Error ${code}`);
  }
}
export class InstagramError extends Error {
  override name = 'InstagramError';
}
export class YouTubeError extends Error {
  override name = 'YouTubeError';
}
class InvalidSources extends PyValueError {
  constructor(readonly indices: number[]) {
    super('Niektoré zdroje sa nedajú pridať. Skontroluj adresu RSS, kanála YouTube alebo profilu na X.');
  }
}

/** The Python class an error stands for: ValueError, TypeError, KeyError, OSError, ParseError or another. */
function kind(e: unknown) {
  if (!(e instanceof Error)) return 'other';
  if (e.name === 'ValueError' || e instanceof SyntaxError) return 'ValueError'; // JSON.parse: json.JSONDecodeError
  if (e.name === 'TypeError' || e.name === 'KeyError' || e.name === 'ParseError') return e.name;
  if (e instanceof OSErr || typeof (e as NodeJS.ErrnoException).code === 'string') return 'OSError';
  return 'other';
}

// ------------------------------------------------------------------ the network

export type Reply = { status: number; headers: Record<string, string | string[] | undefined>; body: Uint8Array };
export type Net = {
  /** Every address of a name (socket.getaddrinfo). */
  lookup(host: string): Promise<string[]>;
  /** One GET of a public address (every connection checked), no redirect followed; over maxBytes is an error. */
  publicGet(url: string, headers: Record<string, string>, timeoutMs: number, maxBytes: number): Promise<Reply>;
  /** A request anywhere (Instagram, its pictures, the homeserver), no redirect followed; at most maxBytes + 1 bytes. */
  request(url: string, init: { method: string; headers: Record<string, string>; body?: string; timeoutMs: number; maxBytes: number }): Promise<Reply>;
};

function plainRequest(url: string, init: Parameters<Net['request']>[1]) {
  return new Promise<Reply>((resolve, reject) => {
    const u = new URL(url);
    const lib = u.protocol === 'https:' ? https : http;
    const headers = init.body === undefined ? init.headers : { ...init.headers, 'Content-Length': String(Buffer.byteLength(init.body)) };
    const req = lib.request(u, { method: init.method, headers, timeout: init.timeoutMs, agent: false }, (res) => {
      const chunks: Buffer[] = [];
      let size = 0;
      const done = () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(chunks) });
      res.on('data', (chunk: Buffer) => {
        if (size > init.maxBytes) return;
        chunks.push(chunk);
        size += chunk.length;
        if (size > init.maxBytes) {
          done(); // enough to tell it is too large
          res.destroy();
        }
      });
      res.on('end', done);
      res.on('error', (e) => reject(new OSErr(e.message)));
    });
    req.on('timeout', () => req.destroy(new OSErr('timed out')));
    req.on('error', (e) => reject(e instanceof OSErr ? e : new OSErr(e.message)));
    if (init.body !== undefined) req.write(init.body);
    req.end();
  });
}

export const realNet: Net = {
  async lookup(host) {
    try {
      return (await dnsLookup(domainToASCII(host) || host, { all: true })).map((a) => a.address);
    } catch (e) {
      throw new OSErr(e instanceof Error ? e.message : String(e)); // socket.gaierror
    }
  },
  async publicGet(url, headers, timeoutMs, maxBytes) {
    let u: URL;
    try {
      u = new URL(url);
    } catch {
      throw new PyValueError(`URL can't contain control characters. ${url}`); // http.client.InvalidURL
    }
    try {
      return await publicOnce(u, headers, timeoutMs, maxBytes);
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      if (message === 'response too large') throw new PyValueError('Zdroj je priveľký (maximum 8 MB).');
      if ((e as NodeJS.ErrnoException).code === 'ENOTPUBLIC' || message.includes('not on the internet')) throw new PyValueError('that address is not on the internet');
      throw new OSErr(message);
    }
  },
  request: plainRequest,
};

const header = (r: Reply, name: string) => {
  const v = r.headers[name];
  return Array.isArray(v) ? v[0] : v;
};

/** email.message's get_content_type(): the type without parameters, lower case; text/plain when there is none. */
function contentType(value: string | undefined) {
  if (value === undefined) return 'text/plain';
  const type = pyStrip(value.split(';')[0]!).toLowerCase();
  return type.split('/').length === 2 ? type : 'text/plain';
}

/** A JSON body or file as json.loads reads it: UTF-8 (a BOM allowed); else ValueError. */
function loads(bytes: Uint8Array): unknown {
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    throw new PyValueError("'utf-8' codec can't decode");
  }
  return JSON.parse(text);
}

// ------------------------------------------------------------------ the service

type Ctx = { user: string; folder: string; token: string };
/** `feedOnly`: opened by Feed for itself, the waiting messages stay held; `msgEnd`: the end of the last window that
 *  showed them, so what it showed stays seen. */
type Window = { day: string; start: number; end: number; used: number; count?: number; minutes?: number; feedOnly?: boolean; msgEnd?: number };
/** What window.json keeps of a window (today's policy is added when it is read). */
const kept = (w: Window) => ({ day: w.day, start: w.start, end: w.end, used: w.used, ...(w.feedOnly ? { feedOnly: true, msgEnd: w.msgEnd || 0 } : {}) });

/** One holder at a time; `locked` while it runs (Python's Lock.locked()). */
class Mutex {
  private tail: Promise<void> = Promise.resolve();
  private waiting = 0;
  locked = false;

  async run<T>(work: () => T | Promise<T>): Promise<T> {
    const before = this.tail;
    let release = () => {};
    this.tail = new Promise<void>((r) => (release = r));
    this.waiting++;
    await before;
    this.waiting--;
    this.locked = true;
    try {
      return await work();
    } finally {
      this.locked = false;
      release();
    }
  }

  /** acquire(blocking=False): null when it is taken. */
  try<T>(work: () => Promise<T>): Promise<T> | null {
    return this.locked || this.waiting ? null : this.run(work);
  }
}

export type FeedOptions = {
  hs: string; owner: string; port: number; data: string; igSession: string; igPaused: boolean; windowMinutes: number;
  windowCount: number; webEvery: number; xApi: string; igApi: string; xPause?: number; soon?: () => Promise<void>; net?: Net; now?: () => number;
};

/** A refresh under way: `first` when its quick part is in feed.json, `done` when all of it is. */
type Refresh = { first: Promise<void>; done: Promise<void> };
/** What only the daily choice may read (outside a window): the sources switched on for it. */
type Only = { has: (s: PickSource) => boolean };

export function feedService(opts: FeedOptions): Service {
  const { owner, data, igPaused } = opts;
  const net = opts.net ?? realNet;
  const nowMs = opts.now ?? (() => Date.now());
  const xPause = opts.xPause ?? 1.5; // seconds between FxTwitter tries
  const soon = opts.soon ?? (() => Bun.sleep(2500)); // how long a refresh waits before it shows what it has
  const log = logger('feed');
  const users = new Users({ hs: opts.hs, owner, ttl: 0 }); // asked every time: a logout ends access at once
  const locks = new Map<string, { collect: Mutex; unfollow: Mutex; mirror: Mutex; going: Refresh | null }>();
  let ready = false;
  let stopped = false;

  const lock = (ctx: Ctx) => {
    let l = locks.get(ctx.folder);
    if (!l) locks.set(ctx.folder, (l = { collect: new Mutex(), unfollow: new Mutex(), mirror: new Mutex(), going: null }));
    return l;
  };
  const igSession = (ctx: Ctx) => (ctx.folder === data ? opts.igSession : join(ctx.folder, 'instagram-session.json'));
  const seconds = () => nowMs() / 1000;

  /** The local date (the unit's TZ) of a moment, as YYYY-MM-DD. */
  const today = (ms = nowMs()) => {
    const d = new Date(ms);
    return `${String(d.getFullYear()).padStart(4, '0')}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  };
  const tomorrow = () => {
    const [y, m, d] = today().split('-').map(Number) as [number, number, number];
    const t = new Date(Date.UTC(y, m - 1, d + 1));
    return t.toISOString().slice(0, 10);
  };

  // -------------------------------------------------------------- files

  function read<T>(ctx: Ctx, name: string, fallback: T): T {
    let bytes: Uint8Array;
    try {
      bytes = readFileSync(join(ctx.folder, name));
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') return structuredClone(fallback);
      throw e;
    }
    return loads(bytes) as T;
  }

  /** Atomically, mode 600 in a folder of mode 700, as json.dump(ensure_ascii=False) writes it. */
  function writeFile(folder: string, path: string, text: string | Uint8Array) {
    mkdirSync(folder, { recursive: true, mode: 0o700 });
    const tmp = join(folder, `tmp${process.pid}${Math.random().toString(36).slice(2, 10)}`);
    try {
      const fd = openSync(tmp, 'wx', 0o600);
      try {
        writeSync(fd, typeof text === 'string' ? Buffer.from(text) : text);
        fsyncSync(fd);
      } finally {
        closeSync(fd);
      }
      renameSync(tmp, path);
    } finally {
      if (existsSync(tmp)) unlinkSync(tmp);
    }
  }
  const write = (ctx: Ctx, name: string, value: unknown) => writeFile(ctx.folder, join(ctx.folder, name), pyDumps(value, null));

  const isHidden = (cfg: ReturnType<typeof settings>, user: unknown) => typeof user === 'string' && Object.hasOwn(cfg.hiddenStories, user);

  function settings(ctx: Ctx) {
    const stored = read<unknown>(ctx, 'settings.json', {});
    if (!isRecord(stored)) throw new TypeError(`'${pyType(stored)}' object is not a mapping`);
    return { ...structuredClone(DEFAULTS), ...stored } as Obj & { sources: Obj[]; instagram: unknown; hiddenStories: Obj };
  }

  // -------------------------------------------------------------- reading windows

  function policy(ctx: Ctx) {
    let p = read<Obj>(ctx, 'policy.json', {});
    const next = get(p, 'next') as Obj | null;
    if (truthy(next) && (at(next, 'from') as string) <= today()) {
      p = { count: at(next, 'count'), minutes: at(next, 'minutes'), next: null };
      write(ctx, 'policy.json', p);
    }
    return { count: get(p, 'count', opts.windowCount) as number, minutes: get(p, 'minutes', opts.windowMinutes) as number, next: get(p, 'next') };
  }

  /** A new count or length applies from tomorrow, so changing it never opens anything today. */
  function setPolicy(ctx: Ctx, body: Obj) {
    const count = get(body, 'count');
    const minutes = get(body, 'minutes');
    const among = (v: unknown, list: number[]) => typeof v === 'number' && list.includes(v);
    if (!among(count, COUNTS) || !among(minutes, MINUTES)) throw new PyValueError('Neplatný počet alebo dĺžka okna.');
    const now = policy(ctx);
    const next = count === now.count && minutes === now.minutes ? null : { count, minutes, from: tomorrow() };
    write(ctx, 'policy.json', { count: now.count, minutes: now.minutes, next });
  }

  /** The latest window {day, start, end, used} in server milliseconds with today's policy (count, minutes), or null. */
  function readingWindow(ctx: Ctx): Window | null {
    let w = read<Obj | null>(ctx, 'window.json', null);
    const day = today();
    // A feed session opened before the shared window existed already used one of today's.
    if ((!truthy(w) || get(w, 'day') !== day) && get(read<Obj>(ctx, 'opened.json', {}), 'day') === day) w = { day, start: 0, end: 0, used: 1 };
    if (!truthy(w)) return null;
    const p = policy(ctx);
    return { ...(w as Window), used: get(w, 'used', 1) as number, count: p.count, minutes: p.minutes };
  }

  const windowActive = (w: Window | null, now = nowMs()) => truthy(w) && w!.start <= now && now < w!.end;
  const canOpen = (w: Window | null) => !windowActive(w) && (!truthy(w) || w!.day !== today() || w!.used < w!.count!);
  const hasAccess = (ctx: Ctx) => windowActive(readingWindow(ctx));

  /** Opens the next of today's windows; while one runs (also past midnight) or when today's are used, the latest.
   *  `feedOnly` (Feed's own, Weft → Nastavenia → Správy): the waiting messages stay held. The eye asking while Feed's
   *  own window runs lets the messages into it: the same window, no new one counted, never longer. */
  function openWindow(ctx: Ctx, feedOnly = false) {
    const w = readingWindow(ctx);
    if (windowActive(w) && w!.feedOnly && !feedOnly) {
      write(ctx, 'window.json', kept({ ...w!, feedOnly: false }));
      return readingWindow(ctx);
    }
    if (!canOpen(w)) return w;
    const start = nowMs();
    const used = w && w.day === today(start) ? w.used + 1 : 1;
    const msgEnd = !w ? 0 : w.feedOnly ? w.msgEnd || 0 : Math.min(w.end, start);
    write(ctx, 'window.json', kept({ day: today(start), start, end: start + policy(ctx).minutes * 60000, used, feedOnly, msgEnd }));
    return readingWindow(ctx);
  }

  /** Ends the running window now ("Skončiť okno"); `start` keeps a late offline close from ending a newer one. */
  function closeWindow(ctx: Ctx, start: unknown) {
    let w = readingWindow(ctx);
    if (windowActive(w) && (start === null || start === undefined || start === w!.start)) {
      w = { ...w!, end: nowMs() };
      write(ctx, 'window.json', kept(w));
    }
    return w;
  }

  /** The window into the person's account data with their own token. In order, and read once it is this one's
   *  turn, so the last write always carries the newest window; a failure is left alone (clients also take the window
   *  from every answer). */
  async function mirrorWindow(ctx: Ctx) {
    await lock(ctx).mirror.run(async () => {
      const w = readingWindow(ctx);
      if (!w) return;
      try {
        await net.request(`${opts.hs}/_matrix/client/v3/user/${quote(ctx.user)}/account_data/${WINDOW_TYPE}`, {
          method: 'PUT', headers: { Authorization: `Bearer ${ctx.token}`, 'Content-Type': 'application/json' },
          body: pyDumps(w, null, { ascii: true }), timeoutMs: 5000, maxBytes: 65536,
        });
      } catch {}
    });
  }

  // -------------------------------------------------------------- the document

  function due(ctx: Ctx, cfg: ReturnType<typeof settings>, attempt: Obj): [boolean, boolean] {
    return [
      (truthy(cfg.sources) || ytConnected(ctx)) && seconds() - (get(attempt, 'webAt', 0) as number) >= opts.webEvery,
      truthy(cfg.instagram) && get(attempt, 'day') !== today() && seconds() - (get(attempt, 'at', 0) as number) >= 300,
    ];
  }

  type FeedDoc = Obj & { items: Item[]; users: Obj[] };

  function document(ctx: Ctx) {
    const cfg = settings(ctx);
    const doc = read<FeedDoc>(ctx, 'feed.json', { day: '', items: [], users: [], errors: [], at: 0 });
    const locked = !windowActive(readingWindow(ctx));
    const sources = new Set(iter(cfg.sources).map((s) => at(s, 'id')));
    const now = nowMs();
    const youtube = ytConnected(ctx);
    const available = iter(at(doc, 'items')).filter((i) =>
      (get(i, 'source') === 'instagram' ? truthy(cfg.instagram) : get(i, 'source') === 'youtube' ? youtube : sources.has(get(i, 'source'))) && !expired(i as Obj, now)) as Item[];
    const hidden = (i: Item) => at(i, 'kind') === 'story' && isHidden(cfg, get(i, 'user'));
    return {
      ...doc,
      items: locked ? [] : available.filter((i) => !hidden(i)),
      // The authenticated person keeps hidden stories for reversible offline filters.
      hiddenItems: locked ? [] : available.filter(hidden),
      settings: cfg, busy: lock(ctx).going !== null, today: today(), due: due(ctx, cfg, read<Obj>(ctx, 'attempt.json', {})).some(Boolean),
    };
  }

  /** The daily choice (pick.ts) is the owner's; for everybody else Feed's document has no word of it. */
  const picks = (ctx: Ctx) => ctx.user === owner;
  const picksFrom = (ctx: Ctx, source: PickSource) => {
    if (!picks(ctx)) return false;
    const s = pickSettings(ctx.folder);
    return s.on && !s.off.includes(source);
  };
  const writePick = (ctx: Ctx, name: string, value: unknown) => {
    mkdirSync(pickFolder(ctx.folder), { recursive: true, mode: 0o700 });
    writeFile(ctx.folder, join(pickFolder(ctx.folder), name), JSON.stringify(value));
  };
  let picking: Promise<void> | null = null;
  /** What a network recommended goes with its account. */
  function clearHome(ctx: Ctx, net: 'youtube' | 'instagram') {
    if (existsSync(join(pickFolder(ctx.folder), 'home.json'))) writePick(ctx, 'home.json', { ...pickHome(ctx.folder), [net]: [], [`${net}Error`]: '' });
  }

  function publicDocument(ctx: Ctx) {
    const doc = document(ctx);
    const w = readingWindow(ctx);
    const access = windowActive(w);
    return {
      ...doc, policy: policy(ctx), items: access ? doc.items : [], hiddenItems: access ? doc.hiddenItems : [], access, canOpen: canOpen(w),
      locked: !access && !canOpen(w), window: w, now: nowMs(), instagramPaused: igPaused,
      instagramConnected: !igPaused && isFile(igSession(ctx)), youtubeConnected: ytConnected(ctx),
      ...(picks(ctx) ? { pick: pickDoc(ctx.folder, access, nowMs()) } : {}),
    };
  }

  // -------------------------------------------------------------- sources

  /** The address when it is a public http(s) one on port 80 or 443 without a login; else ValueError. */
  async function safeUrl(url: string) {
    const u = urlsplit(url);
    if ((u.scheme !== 'https' && u.scheme !== 'http') || !u.hostname || u.username || u.password) throw new PyValueError('Použi verejnú HTTP alebo HTTPS adresu.');
    const port = u.port();
    if (port !== null && port !== 80 && port !== 443) throw new PyValueError('RSS používa port 80 alebo 443.'); // feed.py let :0 through
    const addresses = await net.lookup(u.hostname);
    if (!addresses.length || addresses.some((a) => !isGlobal(a))) throw new PyValueError('Zdroj musí byť na verejnej adrese.');
    return url;
  }

  /** A public address's body, following redirects like urllib (301/302/303/307/308, at most 10, each checked again);
   *  any other answer than 2xx is HTTPError. */
  async function publicBytes(url: string, cookie?: string) {
    const headers: Record<string, string> = { 'User-Agent': 'Weft feed/1.0', Accept: 'application/rss+xml, application/atom+xml, */*' };
    if (cookie) headers.Cookie = cookie;
    let current = await safeUrl(url);
    const visited = new Map<string, number>();
    for (;;) {
      const res = await net.publicGet(current, headers, 20_000, MAX_BYTES);
      const location = header(res, 'location') ?? header(res, 'uri');
      if (REDIRECTS.includes(res.status) && location !== undefined) {
        const next = urljoin(current, location);
        if (!['http', 'https', 'ftp'].includes(urlsplit(next).scheme)) throw new HTTPError(res.status);
        await safeUrl(next);
        if (visited.size >= 10 || (visited.get(next) ?? 0) >= 4) throw new HTTPError(res.status);
        visited.set(next, (visited.get(next) ?? 0) + 1);
        current = next;
        continue;
      }
      if (res.status < 200 || res.status >= 300) throw new HTTPError(res.status, res.body);
      return res.body;
    }
  }

  /** FxTwitter now and then answers 404 or 5xx for an account that exists, so it is asked up to three times. */
  async function xPosts(handle: string, tries = 3): Promise<unknown[]> {
    for (let attempt = 0; attempt < tries; attempt++) {
      try {
        const data = loads(await publicBytes(`${opts.xApi}${quote(handle)}/statuses`));
        if (isRecord(data) && data.code === 200 && Array.isArray(data.results)) return data.results;
      } catch (e) {
        if (!(e instanceof HTTPError) || (e.code !== 404 && e.code !== 429 && e.code < 500)) throw e;
      }
      if (attempt + 1 < tries) await Bun.sleep(xPause * 1000);
    }
    throw new PyValueError('X profile not found');
  }

  /** The channel id behind a YouTube address (feed, /channel/, /@handle, a video), null for other sites. */
  async function youtubeChannel(url: string) {
    const address = youtubeAddress(url);
    if (!address) return null;
    if ('id' in address) return address.id;
    // Without SOCS YouTube sends EU visitors to its consent page instead of the channel.
    return channelInPage(new TextDecoder().decode(await publicBytes(url, 'SOCS=CAI')));
  }

  /** A pasted address as a stored source, checked that it answers: an X profile, a YouTube channel's feed, or an
   *  RSS/Atom address as it is. */
  async function resolveSource(url: string, name: string): Promise<Obj> {
    let handle = xHandle(url);
    if (['x.com', 'twitter.com'].includes(xHost(url)) && !handle) throw new PyValueError('not an X profile');
    if (handle) {
      const posts = await xPosts(handle);
      const wanted = handle.toLowerCase();
      for (const p of posts) {
        const author = get(p, 'author');
        if (lower(get(truthy(author) ? author : {}, 'screen_name', '')) === wanted) {
          handle = at(at(p, 'author'), 'screen_name') as string;
          break;
        }
      }
      return { url: `https://x.com/${handle}`, name: name || `@${handle}`, kind: 'x', handle };
    }
    const channel = await youtubeChannel(url);
    if (channel) {
      const feed = YT_FEED + channel;
      const items = parseFeed(await publicBytes(feed), { id: '', url: feed });
      return { url: feed, name: name || (items.length ? at(items[0], 'author') : ''), kind: 'youtube' };
    }
    return { url, name };
  }

  async function sourceItems(source: Obj, follows: Set<string>) {
    if (get(source, 'kind') === 'x') {
      const handle = at(source, 'handle');
      lower(handle); // what x_items asks first, before the network
      return xItems(await xPosts(handle as string), source, follows);
    }
    return parseFeed(await publicBytes(at(source, 'url') as string), source);
  }

  // -------------------------------------------------------------- Instagram

  class Instagram {
    readonly cookies: Obj;
    readonly headers: Record<string, string>;

    constructor(readonly ctx: Ctx, cookies?: Obj) {
      if (igPaused) throw new InstagramError('Instagram feed je pozastavený. Prihlásenie správ sa obnovuje samostatne v Nastaveniach → Účty.');
      try {
        if (cookies === undefined) cookies = at(loads(readFileSync(igSession(ctx))), 'cookies') as Obj;
        this.cookies = cookies;
        if (!truthy(get(cookies, 'sessionid'))) throw new PyValueError('missing session');
      } catch (e) {
        if (['ValueError', 'KeyError', 'OSError'].includes(kind(e))) throw new InstagramError('Feed potrebuje vlastné prihlásenie do Instagramu. Prihlásenie správ nepoužíva.');
        throw e;
      }
      const c = this.cookies;
      const token = Buffer.from(pyDumps({ ds_user_id: at(c, 'ds_user_id'), sessionid: at(c, 'sessionid') }, null, { ascii: true, compact: true })).toString('base64');
      const cookie = Object.entries(c).map(([k, v]) => {
        if (typeof v !== 'string') throw new TypeError('can only concatenate str');
        return `${k}=${v}`;
      });
      this.headers = {
        'User-Agent': 'Instagram 361.0.0.35.82 (iPad13,8; iOS 18_0; en_US; en-US; scale=2.00; 2048x2732; 674117118) AppleWebKit/420+',
        'X-IG-App-ID': '124024574287414', 'X-IG-Capabilities': '36r/F/8=',
        Authorization: `Bearer IGT:2:${token}`, Cookie: cookie.join('; '),
        'X-CSRFToken': pyStr(get(c, 'csrftoken', '')), 'IG-Intended-User-ID': pyStr(at(c, 'ds_user_id')),
        'IG-U-DS-User-ID': pyStr(at(c, 'ds_user_id')), 'X-IG-Device-ID': pyStr(get(c, 'ig_did', '')), 'X-Mid': pyStr(get(c, 'mid', '')),
        'X-IG-WWW-Claim': '0', Accept: 'application/json',
      };
    }

    async request(path: string, body?: Obj): Promise<Obj> {
      if (igPaused) throw new InstagramError('Instagram feed je pozastavený.');
      if (path.startsWith('friendships/destroy/') && body !== undefined) {
        body = { signed_body: `SIGNATURE.${pyDumps({ ...body, _uuid: get(this.cookies, 'ig_did', '') }, null, { ascii: true, compact: true })}` };
      }
      const data = body !== undefined ? urlencode(Object.entries(body)) : undefined;
      const headers = { ...this.headers, ...(data !== undefined ? { 'Content-Type': 'application/x-www-form-urlencoded' } : {}) };
      let res: Obj;
      // Never forward credentials to a redirect or report a raw error with an address or token in it.
      try {
        const r = await net.request(opts.igApi + path, { method: data !== undefined ? 'POST' : 'GET', headers, body: data, timeoutMs: 25_000, maxBytes: MAX_BYTES });
        if (r.status < 200 || r.status >= 300) throw new HTTPError(r.status, r.body);
        if (r.body.length > MAX_BYTES) throw new InstagramError('Instagram vrátil priveľkú odpoveď.');
        res = loads(r.body) as Obj;
      } catch (e) {
        if (e instanceof HTTPError) {
          let reason = '';
          try {
            const message = get(loads(e.body.subarray(0, 65536)), 'message');
            reason = pySlice(truthy(message) ? pyStr(message) : '', 80);
          } catch {}
          log.info('instagram', path.split('?')[0], e.code, reason); // never the headers: they carry the session
          if (e.code === 429) throw new InstagramError('Instagram obmedzil požiadavky. Ďalší pokus bude zajtra.');
          if (reason === 'login_required') throw new InstagramError('Instagram odhlásil feed. Prihlás ho znova cez Zdroje a filtre → Znova prihlásiť feed.');
          if (reason === 'challenge_required' || reason === 'checkpoint_required') {
            throw new InstagramError('Instagram chce overiť prihlásenie. Dokonči to cez Zdroje a filtre → Znova prihlásiť feed.');
          }
          throw new InstagramError(`Instagram odmietol požiadavku (HTTP ${e.code}). Ak to trvá, prihlás feed znova cez Zdroje a filtre.`);
        }
        if (kind(e) === 'ValueError' || kind(e) === 'OSError') throw new InstagramError('Instagram neodpovedal. Uložený feed ostal zachovaný.');
        throw e;
      }
      if (get(res, 'status') !== 'ok' || truthy(get(res, 'challenge')) || truthy(get(res, 'checkpoint_url'))) {
        throw new InstagramError('Instagram feed odmietol. Prihlás feed znova cez Zdroje a filtre; dnes ho automaticky neopakujem.');
      }
      return res;
    }

    refused = ''; // why the following feed was not given, when it was not

    /** The home timeline, where Instagram puts what it recommends: one more reading request of the same daily batch, only
     *  when the daily choice wants it and nothing before it was refused. */
    async home(following: Set<string>, saw: Record<string, number>) {
      return instagramHome(await this.timeline([['count', 30]]), following, saw);
    }

    private timeline(query: [string, unknown][]) {
      // The app POSTs this one (a GET is refused with 405 Method Not Allowed), with the device's ids and why it asks.
      const device = pyStr(get(this.cookies, 'ig_did', ''));
      return this.request(`feed/timeline/?${urlencode(query)}`, {
        reason: 'cold_start_fetch', is_pull_to_refresh: '0', feed_view_info: '[]', _uuid: device, device_id: device, phone_id: device,
        _csrftoken: pyStr(get(this.cookies, 'csrftoken', '')), timezone_offset: String(-new Date().getTimezoneOffset() * 60),
        battery_level: '100', is_charging: '0', will_sound_on: '0', is_dark_mode: '0',
      });
    }

    async collect(): Promise<[Item[], Obj[], Obj]> {
      const tray = await this.request('feed/reels_tray/');
      const people = new Map<string, Obj>();
      const ids: string[] = [];
      const pkOf = (reel: unknown) => {
        const user = get(reel, 'user');
        const u = truthy(user) ? user : {};
        const pk = get(u, 'pk');
        const id = get(reel, 'id');
        return [u, pyStr(truthy(pk) ? pk : truthy(id) ? id : '')] as const;
      };
      for (const reel of iter(get(tray, 'tray', []))) {
        const [u, pk] = pkOf(reel);
        if (!/^\d+$/.test(pk) || pk === at(this.cookies, 'ds_user_id')) continue;
        people.set(pk, { id: pk, username: get(u, 'username', ''), name: get(u, 'full_name', ''), following: true });
        ids.push(pk); // what the filters need stays; pictures load only when seen
      }
      const out: Item[] = [];
      // One bounded daily batch: never the following list or older history.
      if (ids.length) {
        const reels = await this.request(`feed/reels_media/?${urlencode([['reel_ids', ids.slice(0, 25).join(',')]])}`);
        let values = get(reels, 'reels', get(reels, 'reels_media', []));
        if (isRecord(values)) values = Object.values(values);
        for (const reel of iter(values)) {
          const [, pk] = pkOf(reel);
          if (!people.has(pk)) continue;
          for (const item of head(get(reel, 'items', []), 30)) out.push(igItem(item, people.get(pk)!, 'story'));
        }
      }
      const bounded = () => ids.length > 25 || truthy(get(tray, 'remaining_reel_ids_to_fetch')) || truthy(get(tray, 'cursor'));
      let timeline: Obj;
      try {
        timeline = await this.timeline([['count', 30], ['pagination_source', 'following'], ['variant', 'following']]);
      } catch (e) {
        if (!(e instanceof InstagramError)) throw e;
        // The feed endpoint may refuse a web-derived login even when stories work: keep the stories, never retry
        // with another identity.
        this.refused = e.message;
        return [out, [...people.values()], {
          stories: ids.length, storyBatch: Math.min(ids.length, 25), posts: 0, bounded: bounded(),
          postsError: 'Instagram neposkytol príspevky sledovaných; stories ostali dostupné.',
        }];
      }
      // A recommendation or an ad says so on the post or on its feed_items wrapper; such a wrapper drops the post.
      const pushed = (o: unknown) => RECOMMENDED.some((k) => truthy(get(o, k)));
      const feedItems = iter(get(timeline, 'feed_items', [])).filter((f) => !pushed(f)).map((f) => get(f, 'media_or_ad')).filter(truthy);
      const items = get(timeline, 'items', []);
      if (!Array.isArray(items)) throw new TypeError('can only concatenate list');
      for (const item of [...items, ...feedItems].slice(0, 100)) {
        const user = get(item, 'user');
        const u = truthy(user) ? user : {};
        const pkRaw = get(u, 'pk');
        const pk = pyStr(truthy(pkRaw) ? pkRaw : '');
        const friendship = get(u, 'friendship_status');
        // Never ads or someone Karchi does not follow. The following feed often leaves friendship_status out of a
        // followed person's post (it once kept only pages' posts), so only an explicit „not following“ is dropped.
        if (!pk || pushed(item) || (truthy(friendship) && get(friendship, 'following') === false)) continue;
        people.set(pk, { id: pk, username: get(u, 'username', ''), name: get(u, 'full_name', ''), following: true });
        // What a private account shows its followers never goes to the daily choice's AI.
        out.push({ ...igItem(item, people.get(pk)!, 'post'), ...(get(u, 'is_private') === true ? { private: true } : {}) });
      }
      return [out, [...people.values()], {
        stories: ids.length, storyBatch: Math.min(ids.length, 25), posts: out.filter((i) => i.kind === 'post').length,
        bounded: bounded() || truthy(get(timeline, 'more_available')),
      }];
    }

    async unfollow(pk: string) {
      const res = await this.request(`friendships/destroy/${pk}/`, {
        _uid: at(this.cookies, 'ds_user_id'), _csrftoken: get(this.cookies, 'csrftoken', ''), user_id: pk, container_module: 'profile',
      });
      const status = get(res, 'friendship_status');
      if (get(truthy(status) ? status : {}, 'following') !== false) throw new InstagramError('Instagram nepotvrdil zrušenie sledovania. Stav sa nezmenil.');
    }
  }

  // -------------------------------------------------------------- YouTube's notifications

  const ytSession = (ctx: Ctx) => join(ctx.folder, 'youtube-session.json');
  const ytConnected = (ctx: Ctx) => isFile(ytSession(ctx));

  const YT_UA = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36';
  /** Asks www.youtube.com as the signed-in account: never a redirect followed (it would carry the cookies on), any
   *  failure a YouTubeError in Karchi's words. */
  async function ytRequest(cookies: Obj, path: string, body?: Obj) {
    const origin = 'https://www.youtube.com';
    const jar: Obj = { SOCS: 'CAI', ...cookies }; // without SOCS YouTube sends the EU to its consent page
    const headers: Record<string, string> = {
      'User-Agent': YT_UA, 'Accept-Language': 'en', Cookie: Object.entries(jar).map(([k, v]) => `${k}=${pyStr(v)}`).join('; '),
    };
    if (body !== undefined) {
      // SAPISIDHASH: what YouTube's own page signs a signed-in request with, one hash a SAPISID cookie it has.
      const ts = Math.floor(seconds());
      const hash = (id: unknown) => `${ts}_${createHash('sha1').update(`${ts} ${pyStr(id)} ${origin}`).digest('hex')}`;
      const auth = [['SAPISIDHASH', 'SAPISID'], ['SAPISID1PHASH', '__Secure-1PAPISID'], ['SAPISID3PHASH', '__Secure-3PAPISID']]
        .filter(([, c]) => truthy(get(cookies, c!))).map(([name, c]) => `${name} ${hash(cookies[c!])}`);
      Object.assign(headers, { Authorization: auth.join(' '), Origin: origin, 'X-Origin': origin, 'X-Goog-AuthUser': '0', 'Content-Type': 'application/json' });
    }
    try {
      const r = await net.request(origin + path, { method: body === undefined ? 'GET' : 'POST', headers, body: body === undefined ? undefined : JSON.stringify(body), timeoutMs: 25_000, maxBytes: MAX_BYTES });
      log.info('youtube', path.split('?')[0], r.status); // never the headers: they carry the session
      if (r.status === 401 || r.status === 403) throw new YouTubeError('YouTube odhlásil feed. Prihlás ho znova cez Zdroje a filtre → YouTube.');
      if (r.status < 200 || r.status >= 300) throw new YouTubeError(`YouTube odmietol požiadavku (HTTP ${r.status}).`);
      if (r.body.length > MAX_BYTES) throw new YouTubeError('YouTube vrátil priveľkú odpoveď.');
      return r.body;
    } catch (e) {
      if (e instanceof YouTubeError) throw e;
      if (kind(e) === 'OSError' || kind(e) === 'ValueError') throw new YouTubeError('YouTube neodpovedal. Uložený feed ostal zachovaný.');
      throw e;
    }
  }

  /** The web client's version from YouTube's start page, which also says whether the cookies are signed in. */
  async function ytClient(cookies: Obj) {
    const page = new TextDecoder().decode(await ytRequest(cookies, '/?hl=en&persist_hl=1'));
    const version = /"INNERTUBE_CLIENT_VERSION":"(\d[\d.]*\d)/.exec(page)?.[1]; // „2.20261214.00.00-canary_…“ too
    if (!version) throw new YouTubeError('YouTube neposlal svoju stránku. Skús to neskôr.');
    if (!/"LOGGED_IN":true/.test(page)) throw new YouTubeError('YouTube odhlásil feed. Prihlás ho znova cez Zdroje a filtre → YouTube.');
    return version;
  }

  /** The bell's newest videos and streams, unlisted ones too, which no channel's RSS lists. */
  async function ytNotices(cookies: Obj) {
    const clientVersion = await ytClient(cookies);
    // The bell as YouTube's web opens it (2026-12): a browse of FEnotifications_inbox; get_notification_menu now
    // answers only the comments' inbox.
    const answer = await ytRequest(cookies, '/youtubei/v1/browse?prettyPrint=false', {
      context: { client: { clientName: 'WEB', clientVersion, hl: 'en', gl: 'SK' } },
      browseId: 'FEnotifications_inbox',
    });
    try {
      return youtubeNotices(loads(answer));
    } catch {
      throw new YouTubeError('YouTube poslal notifikácie, ktorým feed nerozumie.');
    }
  }

  /** The notifications as Feed's YouTube items: a channel that is a source gets its video in that source's tile, any
   *  other one a tile of its own name. A video its channel's RSS already has never comes twice; an item read before
   *  keeps its time, and one gone from the bell stays a week. */
  function ytItems(notices: YoutubeNotice[], sources: Obj[], rss: Item[], prev: Item[]) {
    const channels = new Map(sources.filter((s) => get(s, 'kind') === 'youtube').map((s) => [channelKey(get(s, 'name')), pyStr(at(s, 'id'))] as const));
    const inRss = new Set(rss.map((i) => /[?&]v=([\w-]{11})/.exec(pyStr(get(i, 'url', '')))?.[1]).filter(Boolean));
    const before = new Map(prev.map((i) => [i.id, i] as const));
    const now = nowMs();
    const fresh: Item[] = notices.filter((n) => !inRss.has(n.videoId)).map((n) => {
      const id = `ytn:${n.videoId}`;
      const old = before.get(id);
      return {
        id, kind: 'youtube', source: channels.get(channelKey(n.channel)) ?? 'youtube', author: n.channel, title: n.title, text: '',
        url: `https://www.youtube.com/watch?v=${n.videoId}`, at: truthy(old) ? (get(old, 'at', now) as number) : n.ago === null ? now : now - n.ago,
        short: false, media: [], notice: true, ...(n.live ? { live: true } : {}),
      };
    });
    const ids = new Set(fresh.map((i) => i.id));
    const stay = prev.filter((i) => !ids.has(i.id) && !inRss.has(i.id.slice(4)) && now - (get(i, 'at', 0) as number) < 7 * 86400000);
    return [...fresh, ...stay];
  }

  const YT_COOKIES = ['SID', 'HSID', 'SSID', 'APISID', 'SAPISID', '__Secure-1PSID', '__Secure-3PSID', '__Secure-1PAPISID', '__Secure-3PAPISID',
    '__Secure-1PSIDTS', '__Secure-3PSIDTS', '__Secure-1PSIDCC', '__Secure-3PSIDCC', 'SIDCC', 'LOGIN_INFO', 'PREF', 'SOCS', 'VISITOR_INFO1_LIVE'];

  type Cookie = { name: string; value: string; domain: string; path: string };
  const cookieValue = (v: unknown): v is string => typeof v === 'string' && [...v].length <= 8192 && !/[\r\n;]/.test(v);
  const complete = (c: Obj) => truthy(c.SAPISID) && (truthy(c.SID) || truthy(c['__Secure-3PSID']));
  const YT_SIGNIN = 'https://accounts.google.com/ServiceLogin?service=youtube&passive=true&uilel=3&continue='
    + encodeURIComponent('https://www.youtube.com/signin?action_handle_signin=true&app=desktop&hl=en&next=https%3A%2F%2Fwww.youtube.com%2F');
  const SIGNIN_HOSTS = ['accounts.google.com', 'accounts.youtube.com', 'www.youtube.com'];

  /** Google's session → YouTube's own cookies: YouTube's sign-in (ServiceLogin → accounts.youtube.com/SetSID →
   *  youtube.com) sets them as in a browser. Only those hosts are asked, each cookie only where its domain and path go. */
  async function ytHandOver(google: Cookie[]) {
    const jar = google.map((c) => ({ ...c }));
    const goes = (c: Cookie, u: URL) => (c.domain.startsWith('.') ? u.hostname === c.domain.slice(1) || u.hostname.endsWith(c.domain) : u.hostname === c.domain)
      && u.pathname.startsWith(c.path || '/');
    let url = YT_SIGNIN;
    for (let hop = 0; hop < 8; hop++) {
      const u = new URL(url);
      if (u.protocol !== 'https:' || !SIGNIN_HOSTS.includes(u.hostname)) break;
      const cookie = jar.filter((c) => goes(c, u)).map((c) => `${c.name}=${c.value}`).join('; ');
      let r: Reply;
      try {
        r = await net.request(url, { method: 'GET', headers: { 'User-Agent': YT_UA, 'Accept-Language': 'en', ...(cookie ? { Cookie: cookie } : {}) }, timeoutMs: 25_000, maxBytes: MAX_BYTES });
      } catch (e) {
        if (kind(e) === 'OSError' || kind(e) === 'ValueError') throw new YouTubeError('Google neodpovedal. Skús to neskôr.');
        throw e;
      }
      log.info('youtube sign-in', u.hostname + u.pathname, r.status); // never the cookies
      const set = r.headers['set-cookie'];
      for (const line of Array.isArray(set) ? set : set ? [set] : []) {
        const [pair = '', ...attrs] = line.split(';').map((a) => a.trim());
        const eq = pair.indexOf('=');
        if (eq < 1) continue;
        const name = pair.slice(0, eq), value = pair.slice(eq + 1);
        const attr = (key: string) => attrs.find((a) => a.toLowerCase().startsWith(key + '='))?.slice(key.length + 1);
        const named = attr('domain');
        const domain = named ? '.' + named.replace(/^\./, '').toLowerCase() : u.hostname;
        const path = attr('path') || '/';
        const gone = !value || attr('max-age') === '0' || /1970/.test(attr('expires') ?? '');
        const at = jar.findIndex((c) => c.name === name && c.domain === domain && c.path === path);
        if (at >= 0) jar.splice(at, 1);
        if (!gone) jar.push({ name, value, domain, path });
      }
      const location = r.headers.location;
      if (r.status < 300 || r.status >= 400 || typeof location !== 'string') break;
      url = new URL(location, url).toString();
    }
    const cookies: Obj = {};
    for (const c of jar) if (c.domain === '.youtube.com' && YT_COOKIES.includes(c.name)) cookies[c.name] = c.value;
    if (!complete(cookies)) throw new YouTubeError('YouTube prihlásenie z Googlu neprevzal. Prihlás sa znova.');
    return cookies;
  }

  async function connectYoutube(ctx: Ctx, body: Obj) {
    const google = get(body, 'google');
    let cookies = get(body, 'cookies');
    if (google != null) {
      if (!Array.isArray(google) || google.length > 200 || google.some((c) => !isRecord(c) || typeof c.name !== 'string' || !/^[\w.-]{1,128}$/.test(c.name)
        || !cookieValue(c.value) || typeof c.domain !== 'string' || !/^\.?([a-z0-9-]+\.)*(google|youtube)\.com$/.test(c.domain)
        || typeof c.path !== 'string' || !c.path.startsWith('/') || /[\r\n;]/.test(c.path))) throw new PyValueError('Invalid cookies');
    } else {
      if (!isRecord(cookies) || Object.entries(cookies).some(([k, v]) => !YT_COOKIES.includes(k) || !cookieValue(v))) throw new PyValueError('Invalid cookies');
      if (!complete(cookies)) throw new PyValueError('Incomplete cookies');
    }
    await lock(ctx).collect.run(async () => {
      if (google != null) cookies = await ytHandOver(google as Cookie[]);
      await ytClient(cookies as Obj); // signed in, or the cookies are never kept
      const path = ytSession(ctx);
      writeFile(dirname(path), path, pyDumps({ cookies }, null, { ascii: true }));
      clearYoutubeContent(ctx);
      // The next refresh reads the bell at once, not in ten minutes.
      write(ctx, 'attempt.json', { ...read<Obj>(ctx, 'attempt.json', {}), webAt: 0 });
    });
  }

  async function disconnectYoutube(ctx: Ctx) {
    await lock(ctx).collect.run(async () => {
      try {
        unlinkSync(ytSession(ctx));
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e;
      }
      clearYoutubeContent(ctx);
    });
  }

  function clearYoutubeContent(ctx: Ctx) {
    clearHome(ctx, 'youtube');
    const doc = read<Obj>(ctx, 'feed.json', { items: [], users: [] });
    doc.items = iter(get(doc, 'items', [])).filter((i) => !pyStr(get(i, 'id', '')).startsWith('ytn:'));
    doc.errors = iter(get(doc, 'errors', [])).filter((e) => get(e, 'source') !== 'youtube');
    write(ctx, 'feed.json', doc);
  }

  // -------------------------------------------------------------- changes

  function clearInstagramContent(ctx: Ctx) {
    clearHome(ctx, 'instagram');
    const doc = read<Obj>(ctx, 'feed.json', { items: [], users: [] });
    const fresh = get(doc, 'fresh');
    Object.assign(doc, {
      items: iter(at(doc, 'items')).filter((i) => get(i, 'source') !== 'instagram'), users: [], coverage: {},
      fresh: Object.fromEntries(Object.entries((truthy(fresh) ? fresh : {}) as Obj).filter(([k]) => k !== 'instagram')),
    });
    doc.errors = iter(get(doc, 'errors', [])).filter((e) => get(e, 'source') !== 'instagram');
    doc.day = ''; // the next refresh reads the new account at once, not tomorrow
    write(ctx, 'feed.json', doc);
    write(ctx, 'unfollowed.json', {});
    // Pictures belong to the account that left.
    const folder = join(ctx.folder, 'media');
    if (isDir(folder)) for (const name of readdirSync(folder)) if (isFile(join(folder, name))) unlinkSync(join(folder, name));
    write(ctx, 'media-types.json', {});
  }

  async function connectInstagram(ctx: Ctx, body: Obj) {
    if (igPaused) throw new InstagramError('Instagram feed je vypnutý na serveri.');
    const cookies = get(body, 'cookies');
    const allowed = ['sessionid', 'ds_user_id', 'csrftoken', 'ig_did', 'mid', 'rur'];
    if (!isRecord(cookies) || Object.entries(cookies).some(([k, v]) => !allowed.includes(k) || typeof v !== 'string' || [...v].length > 8192 || /[\r\n;]/.test(v))) {
      throw new PyValueError('Invalid cookies');
    }
    if (!truthy(cookies.sessionid) || !truthy(cookies.csrftoken) || !/^[0-9]+$/.test((get(cookies, 'ds_user_id', '') as string))) throw new PyValueError('Incomplete cookies');
    await lock(ctx).collect.run(async () => {
      // A closed checkpoint window may already have cookies: they are checked before they are kept.
      const account = await new Instagram(ctx, cookies).request('accounts/current_user/?edit=true');
      const user = get(account, 'user');
      const pk = get(truthy(user) ? user : {}, 'pk');
      if (pyStr(truthy(pk) ? pk : '') !== cookies.ds_user_id) throw new InstagramError('Instagram nepotvrdil prihlásenie. Dokonči ho v prihlasovacom okne.');
      // Never the message bridge's credentials: the desktop hands this service its own login.
      const path = igSession(ctx);
      writeFile(dirname(path), path, pyDumps({ cookies }, null, { ascii: true }));
      clearInstagramContent(ctx);
      await updateSettings(ctx, { instagram: true });
      // A feed that was off reads the new account's first batch; the reading window stays as it is.
      write(ctx, 'attempt.json', {});
    });
  }

  async function disconnectInstagram(ctx: Ctx) {
    await lock(ctx).collect.run(async () => {
      try {
        unlinkSync(igSession(ctx));
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e;
      }
      await updateSettings(ctx, { instagram: false });
      clearInstagramContent(ctx);
    });
  }

  /** At most `n` at a time, the answers in order. */
  async function pool<T, R>(list: T[], n: number, work: (x: T) => Promise<R>) {
    const out: R[] = new Array(list.length);
    let next = 0;
    await Promise.all(Array.from({ length: Math.min(n, list.length) }, async () => {
      while (next < list.length) {
        const i = next++;
        out[i] = await work(list[i]!);
      }
    }));
    return out;
  }

  /** One refresh at a time for each person: `first` is when the quick part can be read, `done` when all of it can.
   *  Null while the sources are being connected or disconnected. */
  function refresh(ctx: Ctx, only?: Only): Refresh | null {
    const l = lock(ctx);
    if (l.going) return l.going;
    let show = () => {};
    const shown = new Promise<void>((r) => (show = r));
    const done = l.collect.try(async () => {
      try {
        await collect(ctx, show, only);
      } finally {
        l.going = null;
      }
    });
    if (!done) return null;
    const first = Promise.race([shown, done]);
    // Whoever asked may have left meanwhile: a failure is logged, never an unhandled rejection.
    first.catch(() => {});
    done.catch((e) => log.error('refresh', e));
    return (l.going = { first, done });
  }

  /** Reads what is due, everything at once. feed.json is written as soon as RSS, YouTube's channels and its bell are
   *  in, or after `soon` with what came till then (`show`), and again once the slow ones (X, Instagram) are. */
  async function collect(ctx: Ctx, show: () => void, only: Only = { has: () => true }) {
    const started = seconds();
    const cfg = settings(ctx);
    const prev = read<Obj>(ctx, 'feed.json', { items: [], users: [] });
    const attempt = read<Obj>(ctx, 'attempt.json', {});
    const wants = due(ctx, cfg, attempt);
    const web = wants[0] && (['x', 'youtube', 'rss'] as const).some((s) => only.has(s)), ig = wants[1] && (only.has('instagram') || only.has('instagramHome'));
    if (!web && !ig) return;
    // A source left out by the daily choice is still due when Karchi opens Feed.
    const whole = (['x', 'youtube', 'rss'] as const).every((s) => only.has(s));
    // Kept before the network is asked: failed attempts and concurrent windows never hammer Instagram.
    write(ctx, 'attempt.json', { ...attempt, ...(web && whole ? { webAt: started } : {}), ...(ig ? { day: today(), at: started } : {}) });
    const freshRaw = get(prev, 'fresh');
    const fresh: Record<string, number> = { ...((truthy(freshRaw) ? freshRaw : {}) as Record<string, number>) };
    const lastRead = (source: string) => (truthy(fresh[source]) ? ` Naposledy sa načítal ${shortTime(fresh[source]!)}.` : '');
    const sources = iter(cfg.sources) as Obj[];
    const follows = new Set(sources.filter((s) => get(s, 'kind') === 'x').map((s) => String(get(s, 'handle', '')).toLowerCase()));

    // What each one gave, or the sentence why it did not; missing while it is still being read or is not due.
    const answers = new Map<Obj, Item[] | string>();
    let bell: YoutubeNotice[] | string | null = null;
    let insta: [Item[], Obj[], Obj] | string | null = null;

    const readSource = async (source: Obj) => {
      try {
        answers.set(source, await sourceItems(source, follows));
        fresh[pyStr(source.id)] = nowMs();
      } catch {
        const what = source.kind === 'x' ? 'Profil na X' : source.kind === 'youtube' ? 'YouTube kanál' : 'RSS';
        const name = get(source, 'name');
        answers.set(source, `${what} ${pyStr(truthy(name) ? name : at(source, 'url'))} sa nenačítal${what === 'RSS' ? 'o' : ''}.`);
      }
    };
    const readBell = async () => {
      try {
        bell = await ytNotices(at(loads(readFileSync(ytSession(ctx))), 'cookies') as Obj);
        fresh.youtube = nowMs();
      } catch (e) {
        if (!(e instanceof YouTubeError) && !['ValueError', 'KeyError', 'OSError'].includes(kind(e))) throw e;
        bell = (e instanceof YouTubeError ? e.message : 'Feed potrebuje vlastné prihlásenie do YouTube.') + lastRead('youtube');
      }
    };
    const readInstagram = async () => {
      try {
        const instagram = new Instagram(ctx);
        insta = await instagram.collect();
        fresh.instagram = nowMs();
        if (picksFrom(ctx, 'instagramHome')) {
          const home = { ...pickHome(ctx.folder), instagramDay: today() };
          try {
            if (instagram.refused) throw new InstagramError(instagram.refused); // nothing more is asked today
            const saw: Record<string, number> = {}, posts = await instagram.home(new Set(insta[1].map((u) => pyStr(u.id))), saw);
            writePick(ctx, 'home.json', { ...home, instagram: posts, instagramSaw: saw, instagramError: '' });
          } catch (e) {
            if (!(e instanceof InstagramError)) throw e;
            writePick(ctx, 'home.json', { ...home, instagram: [], instagramError: e.message });
          }
        }
      } catch (e) {
        if (!(e instanceof InstagramError)) throw e;
        insta = e.message + lastRead('instagram');
      }
    };

    const save = () => {
      const kept = (source: unknown) => iter(at(prev, 'items')).filter((i) => get(i, 'source') === source && !pyStr(get(i, 'id', '')).startsWith('ytn:') && !expired(i as Obj, nowMs())) as Item[];
      const oldErrors = (source: unknown) => iter(get(prev, 'errors', [])).filter((e) => get(e, 'source') === source) as Obj[];
      const out: Item[] = [];
      const errors: Obj[] = [];
      let people = get(prev, 'users', []) as Obj[];
      const coverageRaw = get(prev, 'coverage');
      let coverage = truthy(coverageRaw) ? coverageRaw : {};
      const take = (source: unknown, got: Item[] | string | null | undefined) => {
        out.push(...(Array.isArray(got) ? got : kept(source)));
        errors.push(...(got == null ? oldErrors(source) : typeof got === 'string' ? [{ source, message: got }] : []));
      };
      for (const source of sources) take(source.id, answers.get(source));
      if (ytConnected(ctx)) {
        // Against the channels' items, so a video their RSS already has is left out of the bell's.
        const notified = iter(at(prev, 'items')).filter((i) => pyStr(get(i, 'id', '')).startsWith('ytn:')) as Item[];
        take('youtube', Array.isArray(bell) ? ytItems(bell, sources, out, notified) : bell);
        if (!Array.isArray(bell)) out.push(...notified);
      }
      if (truthy(cfg.instagram)) {
        take('instagram', Array.isArray(insta) ? insta[0] : insta);
        if (Array.isArray(insta)) [, people, coverage] = insta;
        else if (insta) coverage = {};
      }
      const unique = new Map<unknown, Item>();
      for (const i of out) unique.set(at(i, 'id'), i);
      const removed = read<Obj>(ctx, 'unfollowed.json', {});
      const latest = read<Obj>(ctx, 'feed.json', { users: [] });
      const removedAt = (user: unknown) => (typeof user === 'string' && Object.hasOwn(removed, user) ? (removed[user] as number) : 0);
      for (const user of people) if (removedAt(at(user, 'id')) >= started) user.following = false;
      const known = new Set(people.map((u) => at(u, 'id')));
      people = [...people, ...(iter(get(latest, 'users', [])) as Obj[]).filter((u) => get(u, 'following') === false && !known.has(at(u, 'id'))).slice(-100)];
      const items = [...unique.values()].filter((i) => removedAt(get(i, 'user')) < started);
      items.sort((a, b) => (get(b, 'at', 0) as number) - (get(a, 'at', 0) as number));
      // `at` is the last time anything was actually read, never a failed attempt.
      write(ctx, 'feed.json', {
        day: today(), at: Object.values(fresh).length ? Math.max(...Object.values(fresh)) : 0, fresh, items: items.slice(0, 1500), users: people, errors, coverage,
      });
    };

    const isX = (s: Obj) => get(s, 'kind') === 'x';
    const wanted = sources.filter((s) => only.has(isX(s) ? 'x' : get(s, 'kind') === 'youtube' ? 'youtube' : 'rss'));
    let left = 0;
    const job = async (work: Promise<unknown>) => { left++; await work; left--; };
    const quick = web ? [job(pool(wanted.filter((s) => !isX(s)), 12, readSource)), ...(ytConnected(ctx) && only.has('youtube') ? [job(readBell())] : [])] : [];
    const slow = [...(web ? [job(pool(wanted.filter(isX), 6, readSource))] : []), ...(truthy(cfg.instagram) && ig ? [job(readInstagram())] : [])];
    const all = Promise.all([...quick, ...slow]);
    await Promise.race([Promise.all(quick), soon(), all]);
    if (left) {
      save();
      show();
      await all;
    }
    save();
  }

  /** What the daily choice reads, once a day and outside a window (Karchi, 2026-12-30: the only thing that may): Feed's own
   *  refresh with its limits, only for the sources switched on, and what YouTube's start page recommends. */
  async function collectForPick(ctx: Ctx) {
    const only: Only = { has: (s) => picksFrom(ctx, s) };
    await lock(ctx).going?.done.catch(() => {});
    await refresh(ctx, only)?.done;
    const home = pickHome(ctx.folder);
    if (only.has('youtubeHome') && home.youtubeDay !== today()) {
      const base = { ...home, youtubeDay: today() };
      try {
        if (!ytConnected(ctx)) throw new YouTubeError('YouTube nie je pripojený (Feed → Zdroje a filtre → YouTube).');
        const cookies = at(loads(readFileSync(ytSession(ctx))), 'cookies') as Obj;
        const answer = loads(await ytRequest(cookies, '/youtubei/v1/browse?prettyPrint=false', {
          context: { client: { clientName: 'WEB', clientVersion: await ytClient(cookies), hl: 'en', gl: 'SK' } }, browseId: 'FEwhat_to_watch',
        }));
        const found = youtubeHome(answer, nowMs());
        if (!found.length) throw new YouTubeError('YouTube neposlal žiadne odporúčania.');
        writePick(ctx, 'home.json', { ...base, youtube: found, youtubeError: '' });
      } catch (e) {
        if (!(e instanceof YouTubeError) && !['ValueError', 'KeyError', 'OSError'].includes(kind(e))) throw e;
        writePick(ctx, 'home.json', { ...base, youtube: [], youtubeError: e instanceof YouTubeError ? e.message : 'Odporúčania YouTube sa nenačítali.' });
      }
    }
  }

  /** 30. 11. o 08:05 in the unit's time zone. */
  const shortTime = (ms: number) => {
    const d = new Date(ms);
    return `${d.getDate()}. ${d.getMonth() + 1}. o ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  };

  async function updateSettings(ctx: Ctx, body: Obj) {
    const cfg = settings(ctx);
    if (Object.hasOwn(body, 'instagram')) {
      if (typeof body.instagram !== 'boolean') throw new PyValueError('Nastavenie musí byť zapnuté alebo vypnuté.');
      cfg.instagram = body.instagram;
    }
    if (Object.hasOwn(body, 'sources')) {
      if (!Array.isArray(body.sources)) throw new PyValueError('RSS zdroje musia byť zoznam.');
      const sources: Obj[] = [];
      const invalid = Array.from({ length: Math.max(0, body.sources.length - 100) }, (_, n) => n + 100);
      const stored = new Map<unknown, Obj>();
      for (const x of iter(cfg.sources)) stored.set(at(x, 'url'), x as Obj);
      for (const [index, source] of (body.sources as unknown[]).slice(0, 100).entries()) {
        let found: Obj;
        try {
          if (!isRecord(source)) throw new PyValueError('Neplatný zdroj.');
          let url = pyStrip(pyStr(get(source, 'url', '')));
          url = url.includes('://') ? url : `https://${url}`;
          const name = pySlice(clean(get(source, 'name')), 120);
          // A source already saved is not looked up again on every change of settings.
          const saved = stored.get(url);
          found = truthy(saved) ? saved! : await resolveSource(await safeUrl(url), name);
        } catch (e) {
          if (!['ValueError', 'OSError', 'KeyError', 'ParseError'].includes(kind(e))) throw e;
          invalid.push(index);
          continue;
        }
        const sid = sha256(pyStr(at(found, 'url'))).slice(0, 16);
        if (sources.some((x) => x.id === sid)) continue;
        // Karchi's own topic for the source, a Feed tab beside the networks; empty removes it.
        const category = Object.hasOwn(source as Obj, 'category') ? pySlice(clean((source as Obj).category), 40) : get(found, 'category', '');
        const { category: _, ...rest } = found;
        const name = get(rest, 'name');
        sources.push({ ...rest, id: sid, name: truthy(name) ? name : '', ...(truthy(category) ? { category } : {}) });
      }
      if (invalid.length) throw new InvalidSources(invalid);
      cfg.sources = sources;
    }
    if (Object.hasOwn(body, 'hiddenStories')) {
      const hidden = body.hiddenStories;
      if (!isRecord(hidden) || Object.keys(hidden).length > 5000) throw new PyValueError('Neplatný zoznam účtov.');
      cfg.hiddenStories = Object.fromEntries(Object.entries(hidden).filter(([k]) => /^\d+$/.test(k)).map(([k, v]) => [k, pySlice(clean(v), 80)]));
    }
    write(ctx, 'settings.json', cfg);
  }

  async function unfollow(ctx: Ctx, body: Obj) {
    const pk = pyStr(get(body, 'user', ''));
    if (!/^\d+$/.test(pk) || get(body, 'confirm') !== true) throw new PyValueError('Potvrď konkrétny účet.');
    // Only changes wait for each other, never reading the feed, while Instagram takes its time.
    await lock(ctx).unfollow.run(async () => {
      const doc = read<Obj>(ctx, 'feed.json', { users: [] });
      const user = iter(at(doc, 'users')).find((u) => at(u, 'id') === pk) as Obj | undefined;
      if (!user) throw new PyValueError('Účet nie je v načítanom feede.');
      if (get(user, 'following') === false) return;
      if (get(body, 'username') !== at(user, 'username')) throw new PyValueError('Účet sa zmenil. Obnov feed.');
      await new Instagram(ctx).unfollow(pk);
      const now = read<Obj>(ctx, 'feed.json', { users: [], items: [] });
      const removed = read<Obj>(ctx, 'unfollowed.json', {});
      removed[pk] = seconds();
      write(ctx, 'unfollowed.json', removed);
      const list = iter(at(now, 'users')) as Obj[];
      for (const current of list) if (at(current, 'id') === pk) current.following = false;
      if (!list.some((u) => at(u, 'id') === pk)) list.push({ ...user, following: false });
      now.items = iter(at(now, 'items')).filter((i) => get(i, 'user') !== pk);
      write(ctx, 'feed.json', now);
    });
  }

  async function mediaFile(ctx: Ctx, itemId: string, index: number): Promise<[Uint8Array, string]> {
    const doc = read<Obj>(ctx, 'feed.json', { items: [] });
    const cfg = settings(ctx);
    if (!hasAccess(ctx)) throw new PyValueError('Okno na čítanie je zatvorené.');
    const item = iter(at(doc, 'items')).find((i) => at(i, 'id') === itemId) as Obj | undefined;
    const instagram = !!item && get(item, 'source') === 'instagram';
    const enabled = !!item && (instagram ? truthy(cfg.instagram) : iter(cfg.sources).some((s) => at(s, 'id') === get(item, 'source')));
    if (!enabled || expired(item!, nowMs()) || (at(item, 'kind') === 'story' && isHidden(cfg, get(item, 'user')))) {
      throw new PyValueError('Médium nie je v dnešnom feede.');
    }
    const mediaRaw = get(item, 'media');
    const assets = iter(truthy(mediaRaw) ? mediaRaw : []);
    if (index < 0 || index >= assets.length) throw new PyValueError('Neplatné médium.');
    const asset = assets[index];
    const url = at(asset, 'url') as string;
    const parsed = urlsplit(url);
    const host = parsed.hostname || '';
    const allowed = instagram ? host.endsWith('.cdninstagram.com') || host.endsWith('.fbcdn.net') : at(item, 'kind') === 'x' ? X_MEDIA.includes(host) : false;
    if (parsed.scheme !== 'https' || !allowed) throw new PyValueError('Neplatná adresa média.');
    const digest = sha256(url);
    const folder = join(ctx.folder, 'media');
    mkdirSync(folder, { recursive: true, mode: 0o700 });
    const filename = join(folder, digest);
    let type = at(asset, 'type') === 'video' ? 'video/mp4' : 'image/jpeg';
    if (isFile(filename)) {
      const known = read<Obj>(ctx, 'media-types.json', {});
      return [readFileSync(filename), (Object.hasOwn(known, digest) ? known[digest] : type) as string];
    }
    if (igPaused && instagram) throw new PyValueError('Instagram feed je pozastavený.');
    const r = await net.request(url, { method: 'GET', headers: { 'User-Agent': 'Python-urllib/3.13' }, timeoutMs: 25_000, maxBytes: MEDIA_MAX });
    if (r.status < 200 || r.status >= 300) throw new HTTPError(r.status); // a redirect too: never followed
    type = contentType(header(r, 'content-type'));
    if (r.body.length > MEDIA_MAX || !(type.startsWith('image/') || type.startsWith('video/'))) throw new PyValueError('Médium je priveľké alebo má nepodporovaný formát.');
    writeFile(folder, filename, r.body);
    let types = read<Obj>(ctx, 'media-types.json', {});
    types[digest] = type;
    if (Object.keys(types).length > 150) types = Object.fromEntries(Object.entries(types).slice(-100));
    write(ctx, 'media-types.json', types);
    // A bounded cache of what was looked at, never a download of history.
    const files = readdirSync(folder).map((f) => join(folder, f)).map((f) => [f, mtime(f)] as const).sort((a, b) => b[1] - a[1]);
    for (const [old] of files.slice(100)) {
      try {
        unlinkSync(old);
      } catch {}
    }
    return [r.body, type];
  }

  // -------------------------------------------------------------- HTTP

  const send = (status: number, body: unknown) =>
    new Response(pyDumps(body, null), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' } });

  async function who(req: Request): Promise<Ctx | null> {
    const raw = req.headers.get('authorization') ?? '';
    const token = pyStrip(raw.startsWith('Bearer ') ? raw.slice(7) : raw);
    const user = await users.who(token);
    return user ? { user, folder: home(data, user, owner), token } : null;
  }

  async function get_(req: Request, ctx: Ctx) {
    const u = new URL(req.url);
    if (u.pathname === '/_feed/media') {
      if (!hasAccess(ctx)) return send(403, { error: 'Okno na čítanie je zatvorené.' });
      try {
        const args = parseQs(u.search.slice(1));
        const [bytes, type] = await mediaFile(ctx, args.get('id')?.[0] ?? '', pyInt(args.get('n')?.[0] ?? '0'));
        return new Response(Buffer.from(bytes), { headers: { 'Content-Type': type, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' } });
      } catch (e) {
        if (kind(e) === 'ValueError' || kind(e) === 'OSError') return send(404, { error: 'Médium sa nenačítalo alebo už vypršalo.' });
        throw e;
      }
    }
    if (u.pathname !== '/_feed/doc') return send(404, { error: 'not found' });
    return send(200, publicDocument(ctx));
  }

  async function post(req: Request, ctx: Ctx) {
    try {
      const n = pyInt(req.headers.get('content-length') ?? '0');
      if (n < 0 || n > 65536) throw new PyValueError('Požiadavka je priveľká.');
      const bytes = n ? new Uint8Array(await req.arrayBuffer()).subarray(0, n) : new Uint8Array();
      const body = bytes.length ? loads(bytes) : {};
      if (!isRecord(body)) throw new PyValueError('Neplatná požiadavka.');
      const path = new URL(req.url).pathname;
      if (path === '/_feed/youtube/connect' || path === '/_feed/youtube/disconnect') {
        if (path.endsWith('/connect')) await connectYoutube(ctx, body);
        else await disconnectYoutube(ctx);
        return send(200, publicDocument(ctx));
      }
      if (path === '/_feed/instagram/connect' || path === '/_feed/instagram/disconnect') {
        if (path.endsWith('/connect')) await connectInstagram(ctx, body);
        else await disconnectInstagram(ctx);
        return send(200, publicDocument(ctx));
      }
      // /open is the name clients before the shared window used; they still open the same window.
      if (path === '/_feed/window' || path === '/_feed/open' || path === '/_feed/window/close') {
        if (path.endsWith('/close')) {
          const start = get(body, 'start');
          if (start !== null && !(typeof start === 'boolean' || Number.isInteger(start))) throw new PyValueError('Neplatné okno.');
          closeWindow(ctx, start);
        } else openWindow(ctx, get(body, 'feedOnly') === true);
        await mirrorWindow(ctx);
        return send(200, publicDocument(ctx));
      }
      if (path === '/_feed/policy') {
        setPolicy(ctx, body);
        await mirrorWindow(ctx);
        return send(200, publicDocument(ctx));
      }
      if (path.startsWith('/_feed/pick/') && picks(ctx)) {
        if (path === '/_feed/pick/settings') {
          const next = changedSettings(pickSettings(ctx.folder), body);
          if (!next) throw new PyValueError('Neplatné nastavenie.');
          writePick(ctx, 'settings.json', next);
          return send(200, publicDocument(ctx));
        }
        if (path === '/_feed/pick/mark') {
          const next = changedMarks(ctx.folder, body, nowMs());
          if (!next) throw new PyValueError('Neznáma vec.');
          writePick(ctx, 'marks.json', next);
          return send(200, publicDocument(ctx));
        }
        if (path === '/_feed/pick/collect') {
          if (!pickSettings(ctx.folder).on) return send(403, { error: 'Výber je vypnutý.' });
          picking ??= collectForPick(ctx).finally(() => (picking = null));
          await Promise.race([picking, Bun.sleep(45_000)]);
          return send(200, { busy: picking !== null });
        }
      }
      if (path === '/_feed/settings') {
        await updateSettings(ctx, body);
        return send(200, publicDocument(ctx));
      }
      // Older clients closed their feed session on leaving; leaving no longer ends the shared window.
      if (path === '/_feed/finish') return send(200, publicDocument(ctx));
      if (path === '/_feed/refresh' || path === '/_feed/unfollow') {
        if (!hasAccess(ctx)) return send(403, { error: 'Okno na čítanie je zatvorené.' });
        if (path.endsWith('/unfollow')) await unfollow(ctx, body);
        // {first}: starts a refresh and answers once its quick part is in, `busy` while the rest is being read.
        // {rest}: waits for the rest, under the server's 60 s without an answer, so it is asked again while `busy`.
        // Neither (a window of an older Weft): the whole refresh at once.
        else if (get(body, 'rest') === true) await Promise.race([lock(ctx).going?.done, Bun.sleep(45_000)]);
        else if (get(body, 'first') === true) await refresh(ctx)?.first;
        else await refresh(ctx)?.done;
        return send(200, publicDocument(ctx));
      }
      return send(404, { error: 'not found' });
    } catch (e) {
      if (e instanceof InvalidSources) return send(400, { error: e.message, field: 'sources', invalidIndices: e.indices });
      if (['ValueError', 'TypeError', 'KeyError'].includes(kind(e))) return send(400, { error: 'Neplatné nastavenie alebo účet. Obnov feed a skús znova.' });
      if (e instanceof InstagramError || e instanceof YouTubeError) return send(409, { error: e.message });
      log.error('POST', new URL(req.url).pathname, e);
      return send(500, { error: 'Feed sa nepodarilo uložiť. Skús neskôr.' });
    }
  }

  return {
    name: 'feed',
    port: opts.port,
    async start() {
      // One instance per data folder, as feed.py's .instance lock.
      mkdirSync(data, { recursive: true, mode: 0o700 });
      while (!stopped && !holdFlock(join(data, '.instance'))) await Bun.sleep(1000);
      ready = true;
    },
    stop() {
      stopped = true;
    },
    async fetch(req) {
      if (!ready) return send(503, { error: 'Feed sa ešte spúšťa.' });
      if (req.method !== 'GET' && req.method !== 'POST') return send(501, { error: 'unsupported method' });
      const ctx = await who(req);
      if (!ctx) return send(401, { error: 'Prihlás sa do Weftu.' });
      return req.method === 'GET' ? get_(req, ctx) : post(req, ctx);
    },
  };
}

function isFile(path: string) {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
}
function isDir(path: string) {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}
const mtime = (path: string) => {
  try {
    return statSync(path).mtimeMs;
  } catch {
    return 0;
  }
};

export default function feed() {
  const data = expandHome(env('FEED_DATA', '~/matrix-spike/feed/data'));
  return feedService({
    hs: env('FEED_HS', 'http://127.0.0.1:8008'),
    owner: env('OWNER'), // the owner's Matrix ID, ~/.config/weft/weft.env
    port: envInt('FEED_PORT', 29328),
    data,
    igSession: expandHome(env('FEED_IG_SESSION', join(data, 'instagram-session.json'))),
    igPaused: env('FEED_INSTAGRAM_PAUSED', '0') !== '0',
    windowMinutes: envInt('FEED_WINDOW_MINUTES', 10),
    windowCount: envInt('FEED_WINDOW_COUNT', 3),
    webEvery: envInt('FEED_WEB_EVERY', 600),
    xApi: env('FEED_X_API', 'https://api.fxtwitter.com/2/profile/'),
    igApi: env('FEED_IG_API', 'https://i.instagram.com/api/v1/'), // a stand-in in tests
  });
}
