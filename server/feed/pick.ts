// The daily choice of Karchi's feed („Výber“, Labs; Karchi, 2026-12-30): what of it the feed service keeps. `weft pick`
// (server/cli/pick.ts) reads the collected posts and writes a file a day; this one holds the switch, what the networks
// recommend, and the buttons. All in <feed's folder>/pick/, for the owner only:
//
//   settings.json  {on, off: [source]}
//   home.json      what YouTube's and Instagram's start pages recommended, never mixed into feed.json
//   marks.json     {id: {mark, done, at, …}}: „Toto áno“, „Toto nie“, „Hotové“
//   days/<day>.json   PickDay with everything the run chose and dropped
//   state.json     the run's own: the last try and why it failed
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { isPickSource, type PickDay, type PickDoc, type PickSource } from '../../app/src/truth.ts';
import { arr, isRecord, obj } from '../lib/py.ts';
import { igItem, type Item, type Obj } from './core.ts';

export const DAYS = 7; // how long an unfinished pick stays in sight
const KEEP_MARKS = 400;
export type Mark = { mark?: 'yes' | 'no'; done?: boolean; at: number; title: string; text: string; author: string; kind: string };
export type Home = {
  youtubeDay?: string; youtube?: Item[]; youtubeError?: string;
  instagramDay?: string; instagram?: Item[]; instagramError?: string;
  instagramSaw?: Record<string, number>; // what stood in the home timeline, by its sort, so an empty day says why
};

export const json = (path: string): unknown => {
  try {
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch {
    return null;
  }
};
export const pickFolder = (feed: string) => join(feed, 'pick');

export function pickSettings(feed: string): { on: boolean; off: PickSource[] } {
  const s = obj(json(join(pickFolder(feed), 'settings.json')));
  return { on: s.on === true, off: arr(s.off).filter(isPickSource) };
}
export const pickMarks = (feed: string) => obj(json(join(pickFolder(feed), 'marks.json'))) as Record<string, Mark>;
export const pickHome = (feed: string) => obj(json(join(pickFolder(feed), 'home.json'))) as Home;

/** The newest `n` days' files, newest first. */
export function pickDays(feed: string, n: number): PickDay[] {
  const dir = join(pickFolder(feed), 'days');
  if (!existsSync(dir)) return [];
  return readdirSync(dir).filter((f) => /^\d{4}-\d\d-\d\d\.json$/.test(f)).sort().reverse().slice(0, n)
    .map((f) => json(join(dir, f))).filter(isRecord) as unknown as PickDay[];
}

/** What Weft gets. Of each day only what it draws; the dropped posts stay in the file (`weft pick --show`). */
export function pickDoc(feed: string, access: boolean, now: number): PickDoc {
  const { on, off } = pickSettings(feed);
  const marks = pickMarks(feed);
  const days = !on || !access ? [] : pickDays(feed, DAYS).filter((d) => d.at > now - DAYS * 86400_000).map((d): PickDay => ({
    day: d.day, at: d.at, read: d.read, fakes: d.fakes, errors: d.errors, usd: d.usd, tookMs: d.tookMs,
    picks: d.picks.map((p) => ({ ...p, ...(marks[p.id]?.mark ? { mark: marks[p.id]!.mark } : {}), ...(marks[p.id]?.done ? { done: true } : {}) })),
  }));
  return { on, off, error: on ? String(obj(json(join(pickFolder(feed), 'state.json'))).error ?? '') : '', days };
}

/** The switch as changed by {on?, off?}; throws nothing, null for a wrong request. */
export function changedSettings(now: { on: boolean; off: PickSource[] }, body: Obj) {
  if ('on' in body && typeof body.on !== 'boolean') return null;
  if ('off' in body && !(Array.isArray(body.off) && body.off.every(isPickSource))) return null;
  return { on: 'on' in body ? body.on === true : now.on, off: 'off' in body ? [...new Set(body.off as PickSource[])] : now.off };
}

/** The marks with one pick's changed by {id, mark?, done?}; null when no such pick is known. */
export function changedMarks(feed: string, body: Obj, now: number): Record<string, Mark> | null {
  const p = pickDays(feed, 60).flatMap((d) => d.picks).find((x) => x.id === body.id);
  if (!p || ('mark' in body && ![null, 'yes', 'no'].includes(body.mark as null)) || ('done' in body && typeof body.done !== 'boolean')) return null;
  const marks = pickMarks(feed);
  const { mark, done } = { mark: marks[p.id]?.mark, done: marks[p.id]?.done };
  const next = { mark: 'mark' in body ? (body.mark as 'yes' | 'no' | null) ?? undefined : mark, done: 'done' in body ? body.done === true : done };
  delete marks[p.id];
  // The words go along: the day's file may be gone when the taste is told from them.
  if (next.mark || next.done) marks[p.id] = { ...(next.mark ? { mark: next.mark } : {}), ...(next.done ? { done: true } : {}), at: now, title: p.title, text: p.text, author: p.author, kind: p.kind };
  return Object.fromEntries(Object.entries(marks).sort((a, b) => b[1].at - a[1].at).slice(0, KEEP_MARKS));
}

/** Which source of the choice a stored post belongs to. */
export function pickSourceOf(item: Obj, kinds: Map<unknown, unknown>): PickSource {
  if (item.source === 'instagram') return 'instagram';
  if (item.source === 'youtube' || item.source === 'youtubeHome') return item.source;
  if (item.source === 'instagramHome') return 'instagramHome';
  const kind = kinds.get(item.source);
  return kind === 'x' || kind === 'youtube' ? kind : 'rss';
}

// ------------------------------------------------------------------ what the networks recommend

const UNIT: Record<string, number> = { second: 1, minute: 60, hour: 3600, day: 86400, week: 604800, month: 2592000, year: 31536000 };
/** YouTube's start page (browse FEwhat_to_watch): its videos, without ads, shorts' shelves, playlists and mixes. */
export function youtubeHome(page: unknown, now: number): Item[] {
  const out = new Map<string, Item>();
  const walk = (o: unknown, depth: number) => {
    if (depth > 40 || typeof o !== 'object' || o === null) return;
    if (Array.isArray(o)) return o.forEach((x) => walk(x, depth + 1));
    const r = o as Obj;
    if (isRecord(r.adSlotRenderer)) return;
    if (!isRecord(r.lockupViewModel)) return Object.values(r).forEach((x) => walk(x, depth + 1));
    const v = r.lockupViewModel, id = String(v.contentId ?? '');
    if (v.contentType !== 'LOCKUP_CONTENT_TYPE_VIDEO' || !/^[\w-]{11}$/.test(id)) return;
    const m = obj(obj(v.metadata).lockupMetadataViewModel);
    const parts = arr(obj(obj(m.metadata).contentMetadataViewModel).metadataRows).flatMap((row) => arr(obj(row).metadataParts)).map((p) => String(obj(obj(p).text).content ?? '')).filter(Boolean);
    const title = String(obj(m.title).content ?? '').trim();
    const ago = parts.map((p) => /(\d+) (second|minute|hour|day|week|month|year)s? ago/.exec(p)).find(Boolean);
    if (!title || !parts[0]) return;
    out.set(id, {
      id: `yth:${id}`, kind: 'youtube', source: 'youtubeHome', author: parts[0].slice(0, 200), title: title.slice(0, 1000), text: '',
      url: `https://www.youtube.com/watch?v=${id}`, at: ago ? now - Number(ago[1]) * UNIT[ago[2]!]! * 1000 : now, media: [],
    });
  };
  walk(page, 0);
  return [...out.values()].slice(0, 40);
}

const AD = ['ad_id', 'is_ad', 'injected', 'is_sponsored', 'is_paid_partnership', 'stories_netego'];
/** Instagram's home timeline: only posts of people Karchi does not follow, never an ad nor a private account's. */
export function instagramHome(timeline: Obj, following: Set<string>, saw: Record<string, number> = {}): Item[] {
  const count = (what: string) => void (saw[what] = (saw[what] ?? 0) + 1);
  const out = new Map<string, Item>();
  const ad = (o: unknown) => AD.some((k) => !!obj(o)[k]);
  const take = (wrapper: unknown, depth: number) => {
    const w = obj(wrapper);
    if (ad(w)) count('ad');
    if (depth > 4 || ad(w)) return;
    if (isRecord(w.explore_story)) take(w.explore_story, depth + 1);
    for (const g of arr(obj(obj(w.end_of_feed_demarcator).group_set).groups)) for (const x of arr(obj(g).feed_items)) take(x, depth + 1);
    const post = isRecord(w.media_or_ad) ? w.media_or_ad : w.pk && w.user ? w : null;
    if (!post) return count(Object.keys(w).filter((k) => !/^(id|type|tracking_token|ranking_weight)$/.test(k)).slice(0, 2).join('+') || 'empty');
    if (ad(post)) return count('ad');
    const user = obj(post.user), pk = String(user.pk ?? '');
    if (!/^\d+$/.test(pk)) return count('nobody');
    if (following.has(pk) || obj(user.friendship_status).following === true) return count('followed');
    if (user.is_private === true) return count('private');
    count('recommended');
    const item = igItem(post, { id: pk, username: String(user.username ?? ''), name: String(user.full_name ?? '') }, 'post');
    out.set(item.id, { ...item, id: item.id.replace(/^ig:/, 'igh:'), source: 'instagramHome' });
  };
  for (const x of [...arr(timeline.feed_items), ...arr(timeline.items)]) take(x, 0);
  return [...out.values()].slice(0, 40);
}
