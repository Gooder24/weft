// What Feed makes of what its sources answer, without files or network: a feed's HTML as plain text, RSS/Atom items,
// X posts (FxTwitter's JSON), Instagram stories and posts, and the addresses of X profiles and YouTube channels. Moved
// from feed.py with Python's meaning of str(), int(), dates and URLs (server/lib/py.ts), so an item comes out the same;
// overenie/prepis-faza1/feed-diff compares the two.
import { createHash } from 'node:crypto';
import {
  fromisoformat, isRecord, parsedateToDatetime, PyDict, pyEq, parseQs, pyInt, pyIsdecimal, pyIsdigit, pySlice, pyStr, pyStrip,
  pyTimestamp, PyValueError, truthy, urljoin, urlsplit,
} from '../lib/py.ts';
import HTML5 from './html5.json' with { type: 'json' };
import { find, findall, findtext, parseXml } from './xml.ts';

export type Obj = Record<string, unknown>;
export type Item = Obj & { id: string };
export type Source = Obj & { id: string; url: string };

/** Python's AttributeError and KeyError: data of the wrong shape (a failed source, or a 500 where feed.py had one). */
export class PyAttributeError extends Error {
  override name = 'AttributeError';
}
export class PyKeyError extends Error {
  override name = 'KeyError';
}

/** d.get(k, fallback) on a JSON value; a list, string or number has no .get (AttributeError). */
export function get(d: unknown, k: string, fallback: unknown = null): unknown {
  if (!isRecord(d)) throw new PyAttributeError(`'${pyType(d)}' object has no attribute 'get'`);
  return Object.hasOwn(d, k) ? d[k] : fallback;
}

/** d[k]: KeyError when it is not there. */
export function at(d: unknown, k: string): unknown {
  if (!isRecord(d)) throw new TypeError(`'${pyType(d)}' object is not subscriptable`);
  if (!Object.hasOwn(d, k)) throw new PyKeyError(k);
  return d[k];
}

export const pyType = (v: unknown) =>
  v === null || v === undefined ? 'NoneType' : typeof v === 'boolean' ? 'bool' : typeof v === 'number' ? (Number.isInteger(v) ? 'int' : 'float')
    : typeof v === 'string' ? 'str' : Array.isArray(v) ? 'list' : 'dict';

/** `for x in v` (no `or []`): a list, a string's characters, a dict's keys; else TypeError. */
export function iter(v: unknown): unknown[] {
  if (Array.isArray(v)) return v;
  if (typeof v === 'string') return [...v];
  if (isRecord(v)) return Object.keys(v);
  throw new TypeError(`'${pyType(v)}' object is not iterable`);
}

/** v[:n] of a list or string; a dict's KeyError, else TypeError. */
export function head(v: unknown, n: number): unknown[] {
  if (Array.isArray(v)) return v.slice(0, n);
  if (typeof v === 'string') return [...v].slice(0, n);
  if (isRecord(v)) throw new PyKeyError(`slice(None, ${n}, None)`); // a slice is a dict key since Python 3.12
  throw new TypeError(`'${pyType(v)}' object is not subscriptable`);
}

/** int(v) of a JSON value: a float truncated, a bool 0 or 1, a string read; else TypeError or ValueError. */
export function int(v: unknown): number {
  if (typeof v === 'boolean') return Number(v);
  if (typeof v === 'number') {
    if (!Number.isFinite(v)) throw new PyValueError('cannot convert float to integer');
    return Math.trunc(v);
  }
  if (typeof v === 'string') return pyInt(v);
  throw new TypeError(`int() argument must be a string, a bytes-like object or a real number, not '${pyType(v)}'`);
}

/** s.lower() of a JSON value: only a string has one. */
export function lower(v: unknown) {
  if (typeof v !== 'string') throw new PyAttributeError(`'${pyType(v)}' object has no attribute 'lower'`);
  return v.toLowerCase();
}

/** sha256 hex of a string's UTF-8. */
export const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');

const ALWAYS_SAFE = /[A-Za-z0-9_.\-~]/;

/** urllib.parse.quote(s, safe): UTF-8, %XX upper case. */
export function quote(s: string, safe = '/') {
  let out = '';
  for (const byte of new TextEncoder().encode(s)) {
    const ch = String.fromCharCode(byte);
    out += byte < 0x80 && (ALWAYS_SAFE.test(ch) || safe.includes(ch)) ? ch : `%${byte.toString(16).toUpperCase().padStart(2, '0')}`;
  }
  return out;
}

/** quote() of a JSON value: only a string (TypeError otherwise, as quote_from_bytes). */
export function quoteStr(v: unknown, safe = '/') {
  if (typeof v !== 'string') throw new TypeError('quote_from_bytes() expected bytes');
  return quote(v, safe);
}

/** urllib.parse.urlencode(pairs): quote_plus of str() of each name and value. */
export const urlencode = (pairs: [string, unknown][]) =>
  pairs.map(([k, v]) => `${quote(k, ' ').replace(/ /g, '+')}=${quote(pyStr(v), ' ').replace(/ /g, '+')}`).join('&');

/** urlsplit of whatever a JSON field holds: a string as itself, a list or dict the TypeError of urlsplit's cache, another
 *  falsy value as "" (Python decodes it to b""), anything else is the AttributeError Python meets. */
export function splitAny(v: unknown) {
  if (typeof v === 'string') return urlsplit(v);
  if (typeof v === 'object' && v !== null) throw new TypeError(`unhashable type: '${pyType(v)}'`); // urlsplit's cache
  if (!truthy(v)) return urlsplit('');
  throw new PyAttributeError(`'${pyType(v)}' object has no attribute 'decode'`);
}

// ------------------------------------------------------------------ text

const { html5, invalidCharrefs, invalidCodepoints } = HTML5 as { html5: Record<string, string>; invalidCharrefs: Record<string, string>; invalidCodepoints: number[] };
const INVALID = new Set(invalidCodepoints);
const CHARREF = /&(#[0-9]+;?|#[xX][0-9a-fA-F]+;?|[^\t\n\f <&#;]{1,32};?)/gu;

/** html.unescape. */
export function unescape(s: string) {
  if (!s.includes('&')) return s;
  return s.replace(CHARREF, (_, ref: string) => {
    if (ref[0] === '#') {
      const hex = ref[1] === 'x' || ref[1] === 'X';
      const digits = ref.slice(hex ? 2 : 1).replace(/;$/, '');
      const num = hex ? parseInt(digits, 16) : Number(digits);
      if (Object.hasOwn(invalidCharrefs, String(num))) return invalidCharrefs[String(num)]!;
      if ((num >= 0xd800 && num <= 0xdfff) || num > 0x10ffff) return '�';
      if (INVALID.has(num)) return '';
      return String.fromCodePoint(num);
    }
    if (Object.hasOwn(html5, ref)) return html5[ref]!;
    const chars = [...ref];
    for (let x = chars.length - 1; x > 1; x--) {
      const name = chars.slice(0, x).join('');
      if (Object.hasOwn(html5, name)) return html5[name]! + chars.slice(x).join('');
    }
    return `&${ref}`;
  });
}

/** Plain text of a feed's HTML: tags gone, entities like &lt;select&gt; read as the characters they stand for
 *  (Weft shows text, never HTML), runs of spaces and blank lines made one. */
export function clean(s: unknown) {
  const text = unescape(pyStr(truthy(s) ? s : '').replace(/<[^>]*>/g, ''));
  const spaced = text.replace(/[ \t\r\f\v]+/g, ' ').replace(/ *\n */g, '\n');
  return pyStrip(spaced.replace(/\n{3,}/g, '\n\n'));
}

/** The address when it is an http(s) one with a host and no login, else "". */
export function webUrl(url: unknown) {
  try {
    const u = splitAny(url);
    return (u.scheme === 'http' || u.scheme === 'https') && u.hostname && !u.username ? url : '';
  } catch (e) {
    if (e instanceof PyValueError) return '';
    throw e;
  }
}

/** A feed's date as milliseconds: ISO 8601 (fromisoformat after every Z became +00:00), else RFC 2822; 0 when it is
 *  neither. A time without a zone is this machine's local time. */
export function timestamp(text: unknown) {
  const s = pyStr(truthy(text) ? text : '');
  const ms = (t: Parameters<typeof pyTimestamp>[0]) => Math.trunc(pyTimestamp(t) * 1000);
  try {
    return ms(fromisoformat(s.replaceAll('Z', '+00:00')));
  } catch (e) {
    if (!(e instanceof PyValueError)) throw e;
  }
  try {
    return ms(parsedateToDatetime(s));
  } catch (e) {
    if (e instanceof PyValueError) return 0;
    throw e;
  }
}

// ------------------------------------------------------------------ RSS and Atom

const ASCII_UPPER = (b: Uint8Array) => Buffer.from(b.map((c) => (c >= 0x61 && c <= 0x7a ? c - 32 : c)));

/** The items of an RSS, Atom or RDF document (at most 200); PyValueError or XmlError when it is none. */
export function parseFeed(data: Uint8Array, source: Obj) {
  const upper = ASCII_UPPER(data);
  if (upper.includes('<!DOCTYPE') || upper.includes('<!ENTITY')) throw new PyValueError('RSS s externými entitami nie je podporované.');
  const root = parseXml(data);
  const feedLike = root.tag === 'rss' || root.tag === 'RDF';
  const channel = feedLike ? find(root, 'channel') : root;
  if (channel === null || !['rss', 'feed', 'RDF'].includes(root.tag)) throw new PyValueError('Adresa neobsahuje RSS alebo Atom.');
  const titled = clean(findtext(channel, 'title'));
  const named = get(source, 'name');
  const name = titled || (truthy(named) ? named : at(source, 'url'));
  const entries = [...findall(channel, 'item'), ...findall(channel, 'entry'), ...(root.tag === 'RDF' ? findall(root, 'item') : [])];
  const or = (...xs: (string | null)[]) => xs.find((x) => x) || xs[xs.length - 1] || null;
  const out: Item[] = [];
  for (const e of entries.slice(0, 200)) {
    const href = findall(e, 'link').find((x) => x.attrib.href && (Object.hasOwn(x.attrib, 'rel') ? x.attrib.rel : 'alternate') === 'alternate')?.attrib.href ?? null;
    const base = at(source, 'url');
    if (typeof base !== 'string') throw new TypeError('urljoin needs a string');
    const link = webUrl(urljoin(base, href || findtext(e, 'link') || '')) as string;
    if (!link) continue;
    const uid = findtext(e, 'guid') || findtext(e, 'id') || link;
    const youtube = link.includes('youtube.com/') || link.includes('youtu.be/');
    // YouTube's Atom keeps the description and view count in media:group.
    const stats = youtube ? find(e, 'group/community/statistics') : null;
    const views = stats !== null && pyIsdigit(stats.attrib.views || '') ? pyInt(stats.attrib.views!) : null;
    const text = or(findtext(e, 'description'), findtext(e, 'summary'), findtext(e, 'content'), findtext(e, 'group/description'));
    out.push({
      id: `rss:${sha256(pyStr(at(source, 'id')) + uid).slice(0, 24)}`,
      kind: youtube ? 'youtube' : 'rss',
      source: at(source, 'id'), author: name, title: pySlice(clean(findtext(e, 'title')), 1000),
      text: pySlice(clean(text), 2000),
      url: link, at: timestamp(or(findtext(e, 'pubDate'), findtext(e, 'published'), findtext(e, 'updated'), findtext(e, 'date'))),
      short: link.includes('/shorts/'), media: [], ...(views !== null ? { counts: { views } } : {}),
    });
  }
  return out;
}

// ------------------------------------------------------------------ X and YouTube addresses

const X_RESERVED = ['home', 'i', 'search', 'explore', 'notifications', 'messages', 'settings', 'intent', 'share', 'hashtag'];
const bareHost = (u: { hostname: string | null }, prefixes: string[]) => {
  let host = (u.hostname || '').toLowerCase();
  for (const p of prefixes) if (host.startsWith(p)) host = host.slice(p.length);
  return host;
};
/** str.removeprefix('www.').removeprefix('mobile.'), one after the other as Python does. */
export const xHost = (url: string) => bareHost(urlsplit(url), ['www.', 'mobile.']);

/** The account of an X profile address (x.com/<name>, twitter.com/<name>), else null. */
export function xHandle(url: string) {
  const u = urlsplit(url);
  const host = bareHost(u, ['www.', 'mobile.']);
  const parts = u.path.split('/').filter(Boolean);
  if ((host !== 'x.com' && host !== 'twitter.com') || !parts.length || !/^[A-Za-z0-9_]{1,15}$/.test(parts[0]!)) return null;
  return X_RESERVED.includes(parts[0]!.toLowerCase()) ? null : parts[0]!;
}

const W = '[\\p{L}\\p{N}_-]'; // Python's [\w-] on str
const CHANNEL_PATH = new RegExp(`^/channel/(UC${W}{22})`, 'u');
const CHANNEL_ID = new RegExp(`^(UC${W}{22})$`, 'u');
export const CHANNEL_PAGE = [
  new RegExp(`"videoDetails":\\{[^}]*?"channelId":"(UC${W}{22})"`, 'u'),
  new RegExp(`<link rel="canonical" href="https://www\\.youtube\\.com/channel/(UC${W}{22})"`, 'u'),
  new RegExp(`feeds/videos\\.xml\\?channel_id=(UC${W}{22})`, 'u'),
  new RegExp(`"externalId":"(UC${W}{22})"`, 'u'),
];

/** A YouTube address: { id } when the address names its channel, { page: true } when the page must be read for it;
 *  null for other sites. */
export function youtubeAddress(url: string): { id: string } | { page: true } | null {
  const u = urlsplit(url);
  const host = bareHost(u, ['www.', 'm.']);
  if (host !== 'youtube.com' && host !== 'youtu.be') return null;
  const qs = parseQs(u.query).get('channel_id')?.[0] ?? '';
  const m = CHANNEL_PATH.exec(u.path) ?? CHANNEL_ID.exec(qs);
  return m ? { id: m[1]! } : { page: true };
}

/** The channel id in a YouTube page, else PyValueError. */
export function channelInPage(page: string) {
  for (const p of CHANNEL_PAGE) {
    const m = p.exec(page);
    if (m) return m[1]!;
  }
  throw new PyValueError('YouTube channel not found');
}

// ------------------------------------------------------------------ X posts (FxTwitter)

export const X_MEDIA = ['pbs.twimg.com', 'video.twimg.com'];
const onXMedia = (url: unknown) => {
  const u = splitAny(url);
  return u.scheme === 'https' && X_MEDIA.includes(u.hostname as string);
};

/** Appends a post's photos and videos (a video with its poster frame) to `assets`, all on X's media hosts. */
export function xMedia(post: unknown, role: string, assets: Obj[]) {
  const media = get(post, 'media');
  const all = get(truthy(media) ? media : {}, 'all');
  for (const m of head(truthy(all) ? all : [], 4)) {
    if (pyEq(get(m, 'type'), 'photo')) {
      // 680 px: a tile's width, about 60 KB
      const url = reSubOrig(get(m, 'url', ''));
      if (onXMedia(url)) assets.push({ url, type: 'image', role, w: get(m, 'width'), h: get(m, 'height') });
      continue;
    }
    const formats = get(m, 'formats');
    const mp4 = iter(truthy(formats) ? formats : []).filter((f) => pyEq(get(f, 'container'), 'mp4') && truthy(get(f, 'bitrate')));
    let url: unknown;
    if (mp4.length) {
      let best = mp4[0];
      let bestKey = distance(at(best, 'bitrate'));
      for (const f of mp4.slice(1)) {
        const k = distance(at(f, 'bitrate'));
        if (k < bestKey) [best, bestKey] = [f, k];
      }
      url = at(best, 'url');
    } else url = get(m, 'url', '');
    const poster = get(m, 'thumbnail_url', '');
    if (!onXMedia(url)) continue;
    const hasPoster = onXMedia(poster);
    if (hasPoster) assets.push({ url: poster, type: 'image', role: `${role}-poster` });
    assets.push({ url, type: 'video', role, w: get(m, 'width'), h: get(m, 'height'), poster: hasPoster ? assets.length - 1 : null });
  }
}

/** abs(bitrate - 832000): numbers (and bools) only, as Python's subtraction. */
function distance(bitrate: unknown) {
  if (typeof bitrate !== 'number' && typeof bitrate !== 'boolean') throw new TypeError(`unsupported operand type(s) for -: '${pyType(bitrate)}' and 'int'`);
  return Math.abs(Number(bitrate) - 832000);
}

/** re.sub(r'([?&]name=)orig\b', r'\1small', url); a URL that is not a string is Python's TypeError. */
function reSubOrig(url: unknown) {
  if (typeof url !== 'string') throw new TypeError('expected string or bytes-like object');
  return url.replace(/([?&]name=)orig(?![\p{L}\p{N}_])/gu, '$1small');
}

/** An X profile's recent posts and reposts, and its replies within its own threads; replies to others are left out.
 *  `media` holds every picture the card shows, each with its `role`: avatar, media (the post's own, a video with its
 *  poster), quote-avatar and quote (the quoted post's). */
export function xItems(posts: unknown[], source: Obj) {
  const handleName = at(source, 'handle');
  const handle = lower(handleName);
  const out: Item[] = [];
  for (const p of posts.slice(0, 40)) {
    const userRaw = get(p, 'author');
    const user = truthy(userRaw) ? userRaw : {};
    const screen = get(user, 'screen_name');
    const author = truthy(screen) ? screen : handleName;
    const replying = get(p, 'replying_to');
    const to = get(truthy(replying) ? replying : {}, 'screen_name');
    if ((truthy(to) && lower(to) !== handle) || !pyIsdecimal(pyStr(get(p, 'id', '')))) continue;
    const assets: Obj[] = [];
    const avatar = get(user, 'avatar_url');
    if (X_MEDIA.includes((splitAny(truthy(avatar) ? avatar : '').hostname || '') as string)) assets.push({ url: at(user, 'avatar_url'), type: 'image', role: 'avatar' });
    xMedia(p, 'media', assets);
    const quoteRaw = get(p, 'quote');
    let quote: unknown = truthy(quoteRaw) ? quoteRaw : {};
    if (truthy(quote)) {
      const qa = get(quote, 'author');
      const q = truthy(qa) ? qa : {};
      const qAvatar = get(q, 'avatar_url');
      if (X_MEDIA.includes((splitAny(truthy(qAvatar) ? qAvatar : '').hostname || '') as string)) assets.push({ url: at(q, 'avatar_url'), type: 'image', role: 'quote-avatar' });
      xMedia(quote, 'quote', assets);
      const created = get(quote, 'created_timestamp');
      quote = {
        handle: get(q, 'screen_name', ''), name: pySlice(clean(get(q, 'name')), 100), text: pySlice(clean(get(quote, 'text')), 2000),
        url: webUrl(get(quote, 'url', '')), at: int(truthy(created) ? created : 0) * 1000,
      };
    }
    const id = pyStr(at(p, 'id'));
    if (typeof author !== 'string') throw new TypeError('can only concatenate str (not "' + pyType(author) + '") to str');
    const authorLower = author.toLowerCase();
    const counts: Obj = {};
    for (const k of ['replies', 'reposts', 'likes', 'views']) {
      const v = get(p, k);
      if (typeof v === 'boolean' || (typeof v === 'number' && Number.isInteger(v))) counts[k] = v;
    }
    const created = get(p, 'created_timestamp');
    out.push({
      id: `x:${pyStr(at(source, 'id'))}:${id}`, kind: 'x', source: at(source, 'id'), author: `@${author}`,
      name: pySlice(clean(get(user, 'name')), 100), title: pySlice(clean(get(p, 'text')), 4000), text: '',
      via: authorLower !== handle ? handleName : '', quote: truthy(quote) ? quote : null, counts,
      url: webUrl(get(p, 'url', '')) || `https://x.com/${author}/status/${id}`,
      at: int(truthy(created) ? created : 0) * 1000, media: assets,
    });
  }
  return out;
}

// ------------------------------------------------------------------ Instagram

const onInstagramCdn = (host: string) => host.endsWith('.cdninstagram.com') || host.endsWith('.fbcdn.net');
export const instagramHost = onInstagramCdn;

/** One story or post as Feed keeps it, its pictures and videos only from Instagram's own hosts. */
export function igItem(item: unknown, user: Obj, kind: 'story' | 'post'): Item {
  const pkRaw = get(item, 'pk');
  const idRaw = get(item, 'id');
  const pk = pyStr(truthy(pkRaw) ? pkRaw : truthy(idRaw) ? idRaw : '');
  const carousel = get(item, 'carousel_media');
  const media = truthy(carousel) ? carousel : [item];
  const assets: Obj[] = [];
  for (const m of head(media, 10)) {
    const videosRaw = get(m, 'video_versions');
    const videos = truthy(videosRaw) ? videosRaw : [];
    const imagesRaw = get(m, 'image_versions2');
    const candidates = get(truthy(imagesRaw) ? imagesRaw : {}, 'candidates');
    const images = truthy(candidates) ? candidates : [];
    const variants = truthy(videos) ? videos : images;
    if (!truthy(variants)) continue;
    const all = iter(variants);
    let best = all[0];
    let bestKey = Math.abs(int(get(best, 'width', 720)) - 720);
    for (const x of all.slice(1)) {
      const k = Math.abs(int(get(x, 'width', 720)) - 720);
      if (k < bestKey) [best, bestKey] = [x, k];
    }
    const url = get(best, 'url', '');
    const host = (splitAny(url).hostname || '') as string;
    if (onInstagramCdn(host)) assets.push({ url, type: truthy(videos) ? 'video' : 'image' });
  }
  const username = at(user, 'username');
  const caption = get(item, 'caption');
  const taken = get(item, 'taken_at');
  const expiring = get(item, 'expiring_at');
  const code = get(item, 'code');
  return {
    id: `ig:${kind}:${pk}`, kind, source: 'instagram', user: at(user, 'id'), author: username,
    title: kind === 'story' ? 'Story' : pySlice(clean(get(truthy(caption) ? caption : {}, 'text')), 1000),
    text: '', at: int(truthy(taken) ? taken : 0) * 1000, expires: int(truthy(expiring) ? expiring : 0) * 1000,
    url: `https://www.instagram.com/${kind === 'story' ? `stories/${quoteStr(username)}/${pk.split('_')[0]}/` : `p/${quoteStr(truthy(code) ? code : '')}/`}`,
    media: assets,
  };
}

/** A story past its 24 hours (Instagram's expiring_at, else taken_at + 24 h). */
export function expired(item: Obj, now: number) {
  if (get(item, 'kind') !== 'story') return false;
  const expires = get(item, 'expires');
  const end = truthy(expires) ? expires : (get(item, 'at', 0) as number) + 86400000;
  return (end as number) <= now;
}

export { PyDict };
