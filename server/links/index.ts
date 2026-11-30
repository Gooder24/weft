// Weft's link reader: what a shared link points to, for the app and for `weft read/search`.
//
//   GET /_links/resolve?url=<link>   the link as one normalized result (see `result()`), for this server's people
//   GET /_links/image?url=<image>    a preview image that a resolved result named (no open proxy)
//
// It reads only what anyone may read without logging in: YouTube and TikTok oEmbed, X's publish oEmbed, YouTube's watch
// page for the description and the caption languages, TikTok's video page for the caption, author and subtitles (read
// when TikTok hands them out), and the Open Graph tags of any other page (Instagram, Facebook, the web). Nothing is
// fetched unless a message with the link is shown or read; there is no polling.
//
// Every fetch goes through `fetchPage()`: http(s) on ports 80/443 only, every address the name resolves to must be
// public (no localhost, private, link-local or reserved ranges), the connection is pinned to the checked address, each
// of at most 5 redirects is checked again, the whole fetch ends within 8 s and reads at most a capped number of bytes.
// Results are cached (a day, failures half an hour), a link asked for twice at once is fetched once, and fetches are
// limited per minute overall and per host.
//
//   bun server/links/index.ts resolve <url>...   prints the results, for checks
import { promises as dns } from 'node:dns';
import http from 'node:http';
import https from 'node:https';
import { isIP } from 'node:net';
import { decodeHTML } from 'entities';
import type { Service } from '../api/service.ts';
import { env, envInt } from '../lib/config.ts';
import { bearer } from '../lib/http.ts';
import { isGlobal, nat64 } from '../lib/public-net.ts';
import { PY_SPACE, pyStrip } from '../lib/py.ts';
import { Users } from '../lib/users.ts';

const UA = 'Mozilla/5.0 (X11; Linux x86_64) WeftLinkReader/1.0';
const DEADLINE = 8_000; // ms for one fetch, redirects included
const MAX_REDIRECTS = 5;
const PAGE_CAP = 2_500_000; // bytes read from a page (YouTube's watch page is about 1.4 MB)
const JSON_CAP = 300_000;
const IMAGE_CAP = 3_000_000;
const TTL_OK = 24 * 3600;
const TTL_FAIL = 1800;
export const limits = { CACHE_MAX: 2000, RATE_ALL: 30, RATE_HOST: 8, RATE_PERSON: 10 };
// The owner's RATE_ALL and RATE_HOST count fetch starts per minute of his own only: everyone else shares a budget of
// the same size, and one person other than the owner starts at most RATE_PERSON a minute.

/** A URL this reader will not fetch (scheme, port, a non-public address). */
export class Refused extends Error {}
export class TooBig extends Error {}
export class Timeout extends Error {}

// Python's whitespace (str.isspace, \s in str patterns), which the cards were cut with.
const SPACES = new RegExp(`[${PY_SPACE}]+`, 'g');
const strip = pyStrip;
const clip = (s: string, n: number) => [...s].slice(0, n).join('');
const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const obj = (v: unknown) => (isRecord(v) ? v : {});
const t = (v: unknown) => (Array.isArray(v) ? v.length > 0 : isRecord(v) ? Object.keys(v).length > 0 : Boolean(v));
const str = (v: unknown) => (t(v) ? String(v) : '');
/** Python's urllib.parse.quote(s, safe=""). */
const quote = (s: string) => encodeURIComponent(s).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
/** Bytes as a string of one character per byte, for patterns written for bytes. */
const latin1 = (b: Uint8Array) => Buffer.from(b).toString('latin1');
const utf8 = (s: string) => Buffer.from(s, 'latin1').toString('utf8');

// ------------------------------------------------------------------ safe fetch

const parse = (url: string) => {
  try {
    return new URL(url);
  } catch {
    return null;
  }
};

function checkUrl(url: string) {
  const u = parse(url);
  // An address no browser could open ("http://[::1") is refused as such, anything else not http(s) by its scheme.
  if (!u && /^https?:\/\/[^/?#]/i.test(strip(url))) throw new Refused('neplatná adresa');
  if (!u || (u.protocol !== 'http:' && u.protocol !== 'https:') || !u.hostname) throw new Refused('iba odkazy http a https');
  if (u.username || u.password) throw new Refused('odkaz s menom a heslom');
  const port = u.port ? Number(u.port) : u.protocol === 'https:' ? 443 : 80;
  if (port !== 80 && port !== 443) throw new Refused('iba štandardné webové porty');
  return { u, port };
}

/** The address as a browser writes it (WHATWG URL.href, as Weft's app sends it). */
function asciiUrl(url: string) {
  const u = parse(url);
  if (!u) throw new Refused('neplatná adresa');
  return u.href;
}

/** Whether Python's urllib.parse.urlsplit refuses the address (broken or odd brackets, a netloc NFKC turns into
 *  another one): links.py answered those at once as „Neplatná adresa.“. */
export function splitRefuses(url: string) {
  const s = url.replace(/^[\x00-\x20]+/, '').replace(/[\t\r\n]/g, '');
  const scheme = /^[a-zA-Z][a-zA-Z0-9+.-]*:/.exec(s);
  const rest = scheme ? s.slice(scheme[0].length) : s;
  if (!rest.startsWith('//')) return false;
  const netloc = /^[^/?#]*/.exec(rest.slice(2))![0];
  const open = netloc.includes('['), close = netloc.includes(']');
  if (open !== close) return true;
  if (open) {
    // _check_bracketed_netloc: nothing before the bracket, nothing but a port after it, an IPv6 or IPvFuture inside.
    const hostPort = netloc.slice(netloc.lastIndexOf('@') + 1);
    const at = hostPort.indexOf('[');
    let host: string;
    if (at >= 0) {
      if (at > 0) return true;
      const inner = hostPort.slice(at + 1);
      const end = inner.indexOf(']');
      host = end >= 0 ? inner.slice(0, end) : inner;
      const port = end >= 0 ? inner.slice(end + 1) : '';
      if (port && !port.startsWith(':')) return true;
    } else host = hostPort.split(':')[0]!;
    if (host.startsWith('v')) {
      if (!/^v[a-fA-F0-9]+\.[^\n]+$/.test(host)) return true;
    } else if (isIP(host) !== 6) return true;
  }
  if (!/^[\x00-\x7f]*$/.test(netloc)) {
    const n = netloc.replace(/[@:#?]/g, '');
    const folded = n.normalize('NFKC');
    if (n !== folded && /[/?#@:]/.test(folded)) return true;
  }
  return false;
}

const hostOf = (u: URL) => u.hostname.replace(/^\[|\]$/g, '');

function judge(host: string, ip: string) {
  let address = ip;
  const inside = nat64(ip);
  // NAT64 (64:ff9b::/96) carries an IPv4 address in its last 32 bits; the local 64:ff9b:1::/48 is never public.
  if (inside === 'local') throw new Refused(`${host} nie je verejná adresa`);
  if (inside) address = inside;
  if (!isGlobal(address)) throw new Refused(`${host} nie je verejná adresa`);
}

/** The first of the addresses `host` resolves to (within `left` ms), or Refused when any of them is not public. */
async function publicAddress(host: string, left: number) {
  if (isIP(host)) {
    judge(host, host);
    return { address: host, family: isIP(host) };
  }
  let timer: ReturnType<typeof setTimeout> | undefined;
  const found = await Promise.race([
    dns.lookup(host, { all: true }).catch((e: unknown) => {
      throw Object.assign(new Error(`name not found: ${host}`), { code: 'ENOTFOUND', cause: e });
    }),
    new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Timeout('timed out')), Math.max(left, 0));
    }),
  ]).finally(() => clearTimeout(timer));
  for (const a of found) judge(host, a.address);
  const first = found[0];
  if (!first) throw Object.assign(new Error(`name not found: ${host}`), { code: 'ENOTFOUND' });
  return first;
}

export type Answer = { status: number; headers: Record<string, string>; body: Uint8Array };
/** Tests: answers `url` without a network, after the address checks ran. */
export type Connect = (url: string, address: string) => Promise<Answer>;
export type Fetcher = (url: string, cap?: number, accept?: string) => Promise<[string, number, string, Uint8Array]>;

/** One GET to the checked `address`, ending at `end` (ms) and at `cap` bytes. Exported for tests. */
export function once(u: URL, address: { address: string; family: number }, cap: number, accept: string, end: number) {
  return new Promise<Answer>((resolve, reject) => {
    const lib = u.protocol === 'https:' ? https : http;
    const req = lib.request(u, {
      method: 'GET',
      agent: false,
      // Pinned to the checked address; TLS still verifies the host name.
      lookup: (_host, opts, cb) => (opts.all ? cb(null, [address]) : cb(null, address.address, address.family)),
      headers: { 'User-Agent': UA, Accept: accept, 'Accept-Language': 'sk,en;q=0.8', 'Accept-Encoding': 'identity' },
    });
    // A page that trickles its bytes never trips a socket timeout: at the deadline the request ends.
    const timer = setTimeout(() => req.destroy(new Timeout('timed out')), Math.max(end - Date.now(), 0));
    const finish = (f: () => void) => {
      clearTimeout(timer);
      f();
    };
    req.on('error', (e) => finish(() => reject(e)));
    req.on('response', (res) => {
      const status = res.statusCode ?? 0;
      const headers: Record<string, string> = {};
      for (const [k, v] of Object.entries(res.headers)) if (v !== undefined) headers[k] = Array.isArray(v) ? v.join(', ') : v;
      const chunks: Buffer[] = [];
      let size = 0;
      if (status >= 300 && status < 400) {
        res.resume();
        return finish(() => {
          req.destroy();
          resolve({ status, headers, body: new Uint8Array() });
        });
      }
      if (Number(headers['content-length'] || 0) > cap) return finish(() => (req.destroy(), reject(new TooBig('too big'))));
      res.on('data', (chunk: Buffer) => {
        size += chunk.length;
        chunks.push(chunk);
        if (size > cap) finish(() => (req.destroy(), reject(new TooBig('too big'))));
      });
      res.on('end', () => finish(() => resolve({ status, headers, body: Buffer.concat(chunks) })));
      res.on('error', (e) => finish(() => reject(e)));
    });
    req.end();
  });
}

/** GET `url` safely: [final url, status, content type, body]. `connect` replaces the network in tests. */
export async function fetchPage(url: string, cap = PAGE_CAP, accept = 'text/html,application/xhtml+xml,application/json;q=0.9,*/*;q=0.5', connect?: Connect): Promise<[string, number, string, Uint8Array]> {
  const end = Date.now() + DEADLINE;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    url = asciiUrl(url);
    const { u } = checkUrl(url);
    const left = end - Date.now();
    if (left <= 0) throw new Timeout('timed out');
    const address = await publicAddress(hostOf(u), left);
    const res = connect ? await connect(url, address.address) : await once(u, address, cap, accept, end);
    if (res.status >= 300 && res.status < 400 && res.headers.location) {
      const next = parse(url) && URL.parse(res.headers.location, url);
      if (!next) throw new Refused('neplatná adresa');
      url = next.href;
      continue;
    }
    if (res.body.length > cap) throw new TooBig('too big');
    return [url, res.status, res.headers['content-type'] ?? '', res.body];
  }
  throw new Refused('priveľa presmerovaní');
}

// ------------------------------------------------------------------ what a link is

/** [platform, kind] from the address alone. */
export function classify(url: string): [string, string] {
  const u = parse(url);
  if (!u) return ['web', 'page'];
  const host = u.hostname.toLowerCase().replace(/^www\./, '').replace(/^m\./, '');
  const parts = u.pathname.split('/').filter(Boolean);
  const first = parts[0];
  if (host === 'instagram.com' || host === 'instagr.am') {
    if (first === 'p') return ['instagram', 'post'];
    if (first === 'reel' || first === 'reels' || first === 'tv') return ['instagram', 'reel'];
    if (first === 'stories') return ['instagram', 'story'];
    return ['instagram', parts.length ? 'profile' : 'page'];
  }
  if (['youtube.com', 'music.youtube.com', 'youtu.be', 'youtube-nocookie.com'].includes(host)) {
    if (host === 'youtu.be' || first === 'watch' || first === 'live' || first === 'embed') return ['youtube', 'video'];
    if (first === 'shorts') return ['youtube', 'short'];
    return ['youtube', first && (first.startsWith('@') || ['channel', 'c', 'user'].includes(first)) ? 'profile' : 'page'];
  }
  if (host === 'vm.tiktok.com' || host === 'vt.tiktok.com' || (host === 'tiktok.com' && first === 't')) return ['tiktok', 'short_link'];
  if (host === 'tiktok.com') {
    if (parts.length >= 3 && (parts[1] === 'video' || parts[1] === 'photo')) return ['tiktok', parts[1] === 'video' ? 'video' : 'post'];
    return ['tiktok', first?.startsWith('@') ? 'profile' : 'page'];
  }
  if (['facebook.com', 'fb.com', 'fb.watch', 'web.facebook.com'].includes(host)) {
    if (host === 'fb.watch' || parts.includes('videos') || first === 'watch' || first === 'reel') return ['facebook', 'video'];
    if (first === 'share' || parts.includes('posts') || first === 'permalink.php') return ['facebook', 'post'];
    return ['facebook', parts.length ? 'profile' : 'page'];
  }
  if (['x.com', 'twitter.com', 'mobile.twitter.com'].includes(host)) return ['x', parts.includes('status') ? 'post' : parts.length ? 'profile' : 'page'];
  return ['web', 'page'];
}

function youtubeId(url: string) {
  const u = parse(url);
  if (!u) return '';
  const parts = u.pathname.split('/').filter(Boolean);
  if (u.hostname.toLowerCase().endsWith('youtu.be') && parts.length) return parts[0]!;
  if (['shorts', 'live', 'embed'].includes(parts[0] ?? '') && parts.length > 1) return parts[1]!;
  return u.searchParams.get('v') ?? '';
}

const META = /<meta\b(?:[^>"']|"[^"]*"|'[^']*')*>/gi; // a quoted ">" does not end the tag
const ATTR = new RegExp(`([a-zA-Z_:-]+)[${PY_SPACE}]*=[${PY_SPACE}]*("([^"]*)"|'([^']*)'|([^${PY_SPACE}>]+))`, 'g');
const TITLE = /<title[^>]*>(.*?)<\/title>/is;

/** Open Graph / Twitter card / <title> / description from the head of an HTML page. */
export function parseMeta(text: string) {
  const head = text.slice(0, 600_000);
  const out: Record<string, string> = {};
  for (const [tag] of head.matchAll(META)) {
    const attrs: Record<string, string> = {};
    for (const m of tag.matchAll(ATTR)) attrs[m[1]!.toLowerCase()] = decodeHTML(m[3] || m[4] || m[5] || '');
    const key = (attrs.property || attrs.name || '').toLowerCase();
    if (key && 'content' in attrs && !(key in out)) out[key] = strip(attrs.content!);
  }
  const title = TITLE.exec(head);
  if (title && !('title' in out)) out.title = strip(decodeHTML(title[1]!.replace(SPACES, ' ')));
  return out;
}

const clean = (text: unknown, most = 2000) =>
  clip(strip(str(text).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '')), most);

function safeLink(url: string) {
  try {
    checkUrl(url);
    return url;
  } catch {
    return '';
  }
}

type Author = { name: string; url: string } | null;
export type Card = {
  url: string; final_url: string; platform: string; kind: string; author: Author; title: string; description: string;
  image: string; captions: Record<string, unknown> | null; playable: boolean; source: string; status: string; reason: string; fetched_at: number;
};

function result(url: string, kw: Partial<Omit<Card, 'author'>> & { author?: { name?: unknown; url?: unknown } | null } = {}): Card {
  const [platform, kind] = classify(url);
  const out = {
    url, final_url: url, platform, kind, author: null, title: '', description: '', image: '', captions: null, playable: false,
    source: '', status: 'ok', reason: '', fetched_at: Math.floor(Date.now() / 1000), ...kw,
  } as Card & { author: { name?: unknown; url?: unknown } | null };
  out.title = clean(out.title, 300);
  out.description = clean(out.description, 2000);
  if (out.author && t(out.author)) out.author = { name: clean(out.author.name, 200), url: safeLink(str(out.author.url)) };
  else out.author = null;
  out.image = safeLink(out.image || '');
  return out as Card;
}

async function getJson(url: string, fetcher: Fetcher): Promise<[number, Record<string, unknown> | null]> {
  const [, status, , body] = await fetcher(url, JSON_CAP, 'application/json');
  if (status !== 200) return [status, null];
  try {
    const data: unknown = JSON.parse(new TextDecoder().decode(body));
    return [status, isRecord(data) ? data : null];
  } catch {
    return [status, null];
  }
}

async function fromPage(url: string, fetcher: Fetcher, source = 'opengraph') {
  const [final, status, ctype, body] = await fetcher(url, PAGE_CAP, 'text/html,application/xhtml+xml');
  const [platform, kind] = classify(final);
  if (status === 404 || status === 410) return result(url, { final_url: final, status: 'not_found', reason: 'Stránka neexistuje alebo bola odstránená.', source });
  if (status === 401 || status === 403) return result(url, { final_url: final, status: 'private', reason: 'Stránka sa ukazuje iba prihláseným.', source });
  if (status !== 200 || !ctype.toLowerCase().includes('html')) {
    return result(url, { final_url: final, status: 'unavailable', reason: `Stránka odpovedala ${status} (${ctype || 'bez typu'}).`, source });
  }
  const meta = parseMeta(new TextDecoder().decode(body));
  const title = meta['og:title'] || meta['twitter:title'] || meta.title || '';
  const desc = meta['og:description'] || meta['twitter:description'] || meta.description || '';
  const picture = meta['og:image'] || meta['twitter:image'];
  // An absolute address stays as written (Python's urljoin), a relative one is resolved like a browser does.
  const image = !picture ? '' : /^https?:\/\//i.test(picture) ? picture : (URL.parse(picture, final)?.href ?? '');
  const out = result(url, { final_url: final, title, description: desc, image, source });
  out.platform = platform;
  out.kind = kind !== 'short_link' ? kind : out.kind;
  if ((platform === 'instagram' || platform === 'facebook') && !(meta['og:title'] || meta['og:description'])) {
    out.status = 'private';
    out.reason = `${platform === 'instagram' ? 'Instagram' : 'Facebook'} tento obsah bez prihlásenia neukáže (súkromný, zmazaný alebo za prihlásením).`;
  } else if (!(title || desc)) {
    out.status = 'partial';
    out.reason = 'Stránka nemá názov ani popis.';
  }
  return out;
}

async function youtube(url: string, fetcher: Fetcher) {
  const vid = youtubeId(url);
  const [status, data] = await getJson(`https://www.youtube.com/oembed?format=json&url=${quote(url)}`, fetcher);
  if (status === 401 || status === 403) return result(url, { status: 'private', reason: 'Video je súkromné alebo sa nedá vložiť.', source: 'oembed' });
  if (status === 400 || status === 404 || !t(data) || !data) {
    return result(url, { status: 'not_found', reason: 'YouTube také video nepozná (zmazané alebo nesprávny odkaz).', source: 'oembed' });
  }
  const out = result(url, { title: str(data.title), author: { name: data.author_name, url: data.author_url }, image: str(data.thumbnail_url), source: 'oembed' });
  // The watch page carries the description and which caption tracks exist; the tracks themselves need a browser.
  try {
    if (vid && /^[A-Za-z0-9_-]{6,20}$/.test(vid)) {
      const [, st, , body] = await fetcher(`https://www.youtube.com/watch?v=${vid}`, PAGE_CAP, 'text/html');
      const m = /ytInitialPlayerResponse[ \t\n\r\f\v]*=[ \t\n\r\f\v]*(\{[^\n]+?\});[ \t\n\r\f\v]*(?:var |<\/script>)/.exec(latin1(body));
      if (st === 200 && m) {
        const player = obj(JSON.parse(utf8(m[1]!)));
        const details = obj(player.videoDetails);
        out.description = clean(details.shortDescription ?? '', 2000);
        out.source = 'oembed+watch-page';
        const tracklist = obj(obj(player.captions).playerCaptionsTracklistRenderer).captionTracks;
        const tracks = Array.isArray(tracklist) ? tracklist.map(obj) : [];
        const langs = tracks.filter((x) => t(x.languageCode)).map((x) => `${String(x.languageCode)}${x.kind === 'asr' ? ' (auto)' : ''}`);
        out.captions = { state: langs.length ? 'listed' : 'none', languages: langs.slice(0, 8), text: '' };
      }
    }
  } catch {
    // the description and captions stay unknown
  }
  out.captions ??= { state: 'unknown', languages: [], text: '' };
  return out;
}

/** The words of a WebVTT file, without its header, cue numbers, timings and tags. */
export function vttText(raw: Uint8Array, most = 4000) {
  const lines: string[] = [];
  for (let line of new TextDecoder().decode(raw).split(/\r\n|[\n\r\v\f\x1c\x1d\x1e\x85\u2028\u2029]/)) {
    line = strip(line);
    if (!line || line === 'WEBVTT' || line.includes('-->') || /^\p{Nd}+$/u.test(line) || /^(NOTE|Kind:|Language:)/.test(line)) continue;
    line = line.replace(/<[^>]+>/g, '');
    if (!lines.length || lines.at(-1) !== line) lines.push(line);
  }
  return clean(lines.join(' '), most);
}

/** TikTok's video page carries the caption, author, cover and subtitle tracks (its oEmbed no longer has them). */
async function tiktok(url: string, fetcher: Fetcher): Promise<Card> {
  let [final, status, , body] = await fetcher(url, PAGE_CAP, 'text/html');
  final = final.split('?')[0]!;
  const kind = classify(final)[1];
  if (kind !== 'video' && kind !== 'post') return { ...(await fromPage(final, fetcher)), url };
  const m = /<script id="__UNIVERSAL_DATA_FOR_REHYDRATION__"[^>]*>([\s\S]*?)<\/script>/.exec(latin1(body));
  let detail: Record<string, unknown> = {};
  if (status === 200 && m) {
    try {
      detail = obj(obj(obj(JSON.parse(utf8(m[1]!))).__DEFAULT_SCOPE__)['webapp.video-detail']);
    } catch {
      detail = {};
    }
  }
  const item = obj(obj(detail.itemInfo).itemStruct);
  if (t(detail) && detail.statusCode !== 0 && detail.statusCode != null && !t(item)) {
    return result(url, { final_url: final, status: detail.statusCode === 10204 ? 'not_found' : 'private', reason: 'TikTok video neukáže (zmazané, súkromné alebo obmedzené).', source: 'video-page' });
  }
  if (!t(item)) {
    const [, data] = await getJson(`https://www.tiktok.com/oembed?url=${quote(final)}`, fetcher);
    if (!data || !(t(data.title) || t(data.author_name))) {
      return result(url, { final_url: final, status: 'unavailable', reason: 'TikTok o videu bez prihlásenia nič nepovedal.', source: 'oembed' });
    }
    const out = result(url, { final_url: final, title: str(data.title), author: { name: data.author_name, url: data.author_url }, image: str(data.thumbnail_url), source: 'oembed' });
    out.kind = kind;
    out.captions = { state: 'unknown', languages: [], text: '' };
    return out;
  }
  const author = obj(item.author);
  const video = obj(item.video);
  const out = result(url, {
    final_url: final, title: str(item.desc), image: str(video.cover) || str(video.originCover),
    author: { name: str(author.nickname) || str(author.uniqueId), url: t(author.uniqueId) ? `https://www.tiktok.com/@${String(author.uniqueId)}` : '' },
    source: 'video-page',
  });
  out.kind = kind;
  const subs = (Array.isArray(video.subtitleInfos) ? video.subtitleInfos : []).filter((x): x is Record<string, unknown> => isRecord(x) && t(x.Url));
  const langs = subs.map((x) => `${String(x.LanguageCodeName ?? 'None')}${x.Source === 'ASR' || x.Source === 'MT' ? ' (auto)' : ''}`);
  out.captions = { state: subs.length ? 'listed' : 'none', languages: langs.slice(0, 8), text: '' };
  // The speaker's own language (speech recognition) before a machine translation.
  const pick = subs.find((x) => x.Source === 'ASR') ?? subs[0];
  if (pick) {
    try {
      const [, st, , raw] = await fetcher(String(pick.Url), 300_000, 'text/vtt,*/*');
      const text = st === 200 ? vttText(raw) : '';
      if (text) {
        out.captions = { state: 'read', languages: langs.slice(0, 8), text, language: str(pick.LanguageCodeName) };
        out.source = 'video-page+subtitles';
      }
    } catch {
      // listed, not read
    }
  }
  return out;
}

async function xPost(url: string, fetcher: Fetcher) {
  const [status, data] = await getJson(`https://publish.twitter.com/oembed?omit_script=1&url=${quote(url)}`, fetcher);
  if (status === 404 || (status && status >= 400 && status !== 429)) {
    return result(url, { status: status === 404 ? 'not_found' : 'private', reason: 'X príspevok neukáže (zmazaný, súkromný alebo obmedzený).', source: 'oembed' });
  }
  if (!data || !t(data)) return result(url, { status: 'unavailable', reason: 'X neodpovedal.', source: 'oembed' });
  const text = (str(data.html).split('&mdash;')[0] ?? '').replace(/<[^>]+>/g, ' ');
  return result(url, {
    title: strip(`Príspevok od ${String(data.author_name ?? '')}`), description: decodeHTML(text).replace(SPACES, ' '),
    author: { name: data.author_name, url: data.author_url }, source: 'oembed',
  });
}

/** The normalized result for one link; never throws. */
export async function resolve(url: string, fetcher: Fetcher = (u, cap, accept) => fetchPage(u, cap, accept)): Promise<Card> {
  try {
    checkUrl(url);
    const [platform, kind] = classify(url);
    if (platform === 'instagram' && kind === 'story') return result(url, { status: 'unsupported', reason: 'Instagram príbehy sa bez prihlásenia čítať nedajú a po 24 hodinách zmiznú.' });
    if (platform === 'youtube' && (kind === 'video' || kind === 'short')) return await youtube(url, fetcher);
    if (platform === 'tiktok') return await tiktok(url, fetcher);
    if (platform === 'x' && kind === 'post') return await xPost(url, fetcher);
    return await fromPage(url, fetcher);
  } catch (e) {
    if (e instanceof Refused) return result(url, { status: 'blocked', reason: `Weft tento odkaz nečíta: ${e.message}.` });
    if (e instanceof Timeout) return result(url, { status: 'timeout', reason: 'Stránka neodpovedala do 8 s.' });
    if (e instanceof TooBig) return result(url, { status: 'unavailable', reason: 'Stránka je príliš veľká na náhľad.' });
    const name = (e as { code?: unknown }).code ?? (e as Error).name ?? 'Error';
    return result(url, { status: 'error', reason: `Odkaz sa nepodarilo načítať (${String(name)}).` });
  }
}

// ------------------------------------------------------------------ cache, dedup, limits

export class Reader {
  // Keyed by person and url: "" is the owner, anyone else their Matrix ID, so nobody can tell from a fast answer which
  // links another person opened.
  private cache = new Map<string, { expires: number; card: Card }>();
  private flying = new Map<string, Promise<unknown>>();
  private starts: { at: number; host: string; person: string }[] = [];
  private images = new Map<string, number>(); // only images a result named may be proxied
  fetches = 0;

  constructor(readonly fetcher: Fetcher = (u, cap, accept) => fetchPage(u, cap, accept), readonly clock = () => Date.now() / 1000) {}

  allowed(host: string, person = '') {
    const now = this.clock();
    this.starts = this.starts.filter((s) => now - s.at < 60);
    const mine = this.starts.filter((s) => Boolean(s.person) === Boolean(person));
    if (mine.length >= limits.RATE_ALL || mine.filter((s) => s.host === host).length >= limits.RATE_HOST) return false;
    if (person && this.starts.filter((s) => s.person === person).length >= limits.RATE_PERSON) return false;
    this.starts.push({ at: now, host, person });
    return true;
  }

  async get(url: string, person = ''): Promise<Card> {
    url = strip(url);
    const key = JSON.stringify([person, url]);
    for (;;) {
      const hit = this.cache.get(key);
      if (hit && hit.expires > this.clock()) return hit.card;
      const wait = this.flying.get(key);
      if (!wait) break;
      await Promise.race([wait, Bun.sleep(DEADLINE * 3)]);
    }
    // An address with broken brackets ("http://[::1") is answered at once, without a fetch, a limit or the cache.
    if (splitRefuses(url)) return result(url, { status: 'error', reason: 'Neplatná adresa.' });
    const host = parse(url)?.hostname.toLowerCase() ?? '';
    if (!this.allowed(host, person)) return result(url, { status: 'limited', reason: 'Weft teraz číta priveľa odkazov naraz; skús o minútu.' });
    const run = (async () => {
      this.fetches++;
      const out = await resolve(url, this.fetcher);
      const ok = ['ok', 'partial', 'not_found', 'private', 'unsupported', 'blocked'].includes(out.status);
      this.cache.set(key, { expires: this.clock() + (ok ? TTL_OK : TTL_FAIL), card: out });
      if (out.image) {
        const image = JSON.stringify([person, out.image]);
        this.images.delete(image); // renewed goes to the end: the newest are kept
        this.images.set(image, this.clock() + TTL_OK);
        // Expired ones go, and each side keeps at most CACHE_MAX (others' never push out the owner's).
        const now = this.clock();
        for (const [k, until] of this.images) if (until <= now) this.images.delete(k);
        this.trim(this.images, person);
      }
      // The owner's cards and everyone else's are kept apart, so others' links never push his out.
      this.trim(this.cache, person);
      return out;
    })();
    this.flying.set(key, run);
    try {
      return await run;
    } finally {
      this.flying.delete(key);
    }
  }

  private trim(map: Map<string, unknown>, person: string) {
    const side = [...map.keys()].filter((k) => Boolean((JSON.parse(k) as [string])[0]) === Boolean(person));
    for (const old of side.slice(0, Math.max(0, side.length - limits.CACHE_MAX))) map.delete(old);
  }

  imageOk(url: string, person = '') {
    return (this.images.get(JSON.stringify([person, url])) ?? 0) > this.clock();
  }
}

// ------------------------------------------------------------------ HTTP

const HEADERS = { 'Vary': 'Authorization', 'X-Content-Type-Options': 'nosniff' }; // one browser, two accounts: each gets only its own
const send = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...HEADERS } });

export function linksService(opts: { hs: string; owner: string; port: number; reader?: Reader; image?: Fetcher }): Service & { reader: Reader } {
  const reader = opts.reader ?? new Reader();
  const image = opts.image ?? ((u, cap, accept) => fetchPage(u, cap, accept));
  const users = new Users({ hs: opts.hs, owner: opts.owner, ttl: 300 });
  return {
    name: 'links',
    port: opts.port,
    reader,
    async fetch(req) {
      const u = new URL(req.url);
      const url = u.searchParams.get('url') ?? '';
      if (req.method !== 'GET' || (u.pathname !== '/_links/resolve' && u.pathname !== '/_links/image')) return send(404, { error: 'not found' });
      const user = await users.who(bearer(req));
      if (!user) return send(401, { error: "a token of this server's people only" });
      const person = user === opts.owner ? '' : user;
      if (!url || [...url].length > 2048) return send(400, { error: 'url missing or too long' });
      if (u.pathname === '/_links/resolve') return send(200, await reader.get(url, person));
      if (!reader.imageOk(url, person)) return send(404, { error: 'unknown image' });
      let got: [string, number, string, Uint8Array];
      try {
        got = await image(url, IMAGE_CAP, 'image/avif,image/webp,image/png,image/jpeg,image/gif');
      } catch {
        return send(502, { error: 'image unavailable' });
      }
      const [, status, ctype, body] = got;
      const type = strip(ctype.split(';')[0] ?? '');
      if (status !== 200 || !/^image\/(jpeg|png|webp|gif|avif)$/.test(type.toLowerCase())) return send(502, { error: 'not an image' });
      return new Response(body.slice(), { status: 200, headers: { 'Content-Type': type, 'Cache-Control': 'private, max-age=86400', ...HEADERS } });
    },
  };
}

export default function links() {
  return linksService({
    hs: env('LINKS_HS', 'http://127.0.0.1:8008'),
    owner: process.env.LINKS_OWNER || env('OWNER'), // Karchi's Matrix ID, ~/.config/weft/weft.env
    port: envInt('LINKS_PORT', 29329),
  });
}

if (import.meta.main && process.argv[2] === 'resolve') {
  for (const url of process.argv.slice(3)) console.log(JSON.stringify(await resolve(url), null, 1));
}
