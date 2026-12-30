// Explicit daily reading inside the shared reading windows: the feed server opens a few a day (policy: count and
// minutes, changed in Settings from tomorrow on) for Feed and Weft's waiting messages together (readingWindow/onWindow).
// Leaving Feed keeps one; it ends by itself or with "Skončiť okno", and nothing on this device (reload, cleared
// storage) gives back a used one.
import { createPicks } from './picks.ts';
import type { PickDoc } from './truth.ts';
import { T, LOCALE } from './i18n.ts';
import { icon } from './icons.ts';
import { setKit } from './set-kit.ts';
import type { CallError, Child, H, Kv, ViewNode } from './types.ts';

type Source = { id: string; url: string; name: string; category?: string };
type Asset = { type?: string; role?: string; poster?: number };
/** One tile of the feed server's doc (server/feed/core.ts makes them). */
export type FeedItem = {
  id: string; source?: string; kind?: string; at?: number; expires?: number; user?: string; author?: string; name?: string;
  title?: string; text?: string; url?: string; via?: string; short?: boolean; media?: Asset[];
  /** From YouTube's notifications (`notice`), a stream or premiere (`live`). */
  notice?: boolean; live?: boolean;
  quote?: { name?: string; handle?: string; text?: string };
  counts?: { views?: number; replies?: number; reposts?: number; likes?: number };
};
/** A reading window: from `start` to `end` (ms), `minutes` long. */
export type ReadingWindow = { start: number; end: number; minutes?: number; feedOnly?: boolean };
type Settings = { sources: Source[]; hiddenStories: Record<string, string | undefined>; instagram: boolean };
type FeedDoc = {
  items?: FeedItem[]; hiddenItems?: FeedItem[]; access?: boolean; window?: ReadingWindow; settings?: Partial<Settings>;
  /** The slow sources (X, Instagram) are still being read. */
  busy?: boolean;
  due?: boolean; day?: string; today?: string; at?: number; errors?: { source: string; message: string }[];
  instagramPaused?: boolean; instagramConnected?: boolean; youtubeConnected?: boolean; policy?: { count: number; minutes: number } | null;
  users?: { username: string; following?: boolean }[];
  /** The daily choice (picks.ts), only the owner's. */
  pick?: PickDoc;
};
type Media = { busy?: boolean; url?: string; error?: string };
type Tile = HTMLElement & ViewNode & { _watched?: boolean };
type Deps = {
  h: H; kv: Kv; refresh: () => void;
  /** Draws in the next frame, once for all that came before it: for answers nobody waits for in sight. */
  soon: () => void;
  /** Draws Feed alone, not the window around it. */
  redraw: () => void;
  /** Stands for an element that is on the screen already and stays as it is. */
  ref: (el: Node) => Node;
  /** Draws the open Settings alone. */
  redrawSettings: () => void;
  offline: () => boolean; user: () => string; settingsPanel: () => void;
  schedule: (item: FeedItem) => void; close: () => void; isOpen: () => boolean; readingWindow: () => ReadingWindow | null;
  /** Whether the reading window changed, which the messages show too. */
  onWindow: (w: ReadingWindow) => boolean; windowsLeft: () => number;
  /** Feed opens a window for itself only; the waiting messages stay for the eye. */
  feedOnly: () => boolean;
  /** The feed server's API; 'MEDIA' fetches a picture or video as a Blob. */
  api: { (method: 'MEDIA', path: string): Promise<Blob>; (method: string, path: string, body?: unknown): Promise<FeedDoc> };
};
/** Tiles drawn at once; „Zobraziť ďalšie“ adds as many again (sixty YouTube channels bring hundreds of videos). */
const PAGE = 120;
/** Tiles that come to the screen at one go; the rest of the page follows a frame at a time. */
const STEP = 16;
/** What the feed service answers a refused setting with. */
type SettingsError = CallError & { status: number; details?: { field?: string; invalidIndices?: number[] } };
export function createFeed({ h, api, kv, refresh, soon, redraw, ref, redrawSettings, offline, user, settingsPanel, schedule, close, isOpen, readingWindow, onWindow, windowsLeft, feedOnly }: Deps) {
  const sk = setKit(h, () => redrawSettings());
  const state: {
    doc: FeedDoc | null; busy: boolean; error: string; addUrl: string; addName: string; addCat: string;
    catDraft: Record<string, string>; reader: string | null; sel: string | null; limit: number;
    /** waiting for the slow sources; what came first already shows */
    rest: boolean;
    /** the pasted subscriptions text, set as it is typed */
    _opml?: string;
  } = { doc: null, busy: false, rest: false, error: '', addUrl: '', addName: '', addCat: '', catDraft: {}, reader: null, sel: null, limit: PAGE };
  const media = new Map<string, Media>();
  let generation = 0;
  let flushing: Promise<void> | null = null;
  let opening: Promise<void> | null = null;
  const key = () => `ep_feed_settings:${user()}`;
  const closeKey = () => `ep_window_close:${user()}`;
  const parse = (value: string | null) => { try { return JSON.parse(value || 'null'); } catch { return null; } };
  const active = () => { const w = readingWindow(); const now = Date.now(); return !!w && now >= w.start && now < w.end; };
  const minutes = () => readingWindow()?.minutes || 10;
  // Made once: toLocaleTimeString makes a new one for every tile.
  const clock = new Intl.DateTimeFormat(LOCALE, { hour: '2-digit', minute: '2-digit' }), day = new Intl.DateTimeFormat(LOCALE, { weekday: 'short', day: 'numeric', month: 'numeric' });
  const pending = () => { try { return JSON.parse(localStorage.getItem(key()) || 'null'); } catch { return null; } };
  const cfg = (): Settings => ({ sources: [], hiddenStories: {}, instagram: false, ...state.doc?.settings, ...pending() });
  let windowMoved = false;
  /** Draws what an answer brought: Feed alone, unless the reading window changed. */
  function drawAnswer() { if (windowMoved) { windowMoved = false; refresh(); } else if (isOpen()) redraw(); else soon(); }
  function accept(doc: FeedDoc) {
    if (doc.window && onWindow(doc.window)) windowMoved = true;
    state.doc = { ...doc, items: doc.access === false ? state.doc?.items || [] : [...new Map([...(doc.items || []), ...(doc.hiddenItems || [])].map((item) => [item.id, item] as const)).values()].sort((a, b) => (b.at || 0) - (a.at || 0)) };
    const now = new Set(state.doc.items!.map((i) => i.id));
    for (const id of tileOf.keys()) if (!now.has(id)) tileOf.delete(id);
    kv('readwrite', (st) => st.put({ user: user(), doc: state.doc }, 'feed')).catch(() => {});
  }
  async function load() {
    if (state.busy) return;
    state.busy = true;
    const run = generation;
    try {
      if (!state.doc) {
        const saved = await kv<{ user: string; doc: FeedDoc } | undefined>('readonly', (st) => st.get('feed')).catch(() => null);
        if (run !== generation) return;
        if (saved?.user === user()) state.doc = saved.doc;
        soon();
      }
      if (!offline()) {
        let settingError = '';
        if (pending() || localStorage.getItem(closeKey())) {
          try { await flush(); } catch (err) { settingError = T`Nastavenie sa neuložilo: ${(err as Error).message}`; }
        }
        if (run !== generation) return;
        const doc = await api('GET', '/doc');
        if (run !== generation) return;
        accept(doc);
        // Collection only happens inside Feed, never because the eye opened the window for messages.
        if (isOpen() && doc.access && (doc.due ?? doc.day !== doc.today)) { const updated = await api('POST', '/refresh', { first: true }); if (run !== generation) return; accept(updated); }
        state.error = settingError;
        void readRest();
      }
    } catch (err) { if (run === generation) state.error = T`Feed sa nenačítal: ${(err as Error).message}`; }
    finally { if (run === generation) { state.busy = false; drawAnswer(); } }
  }
  /** After a refresh answered with its quick part: X and Instagram join by themselves once the server has read them. */
  async function readRest() {
    if (state.rest || !state.doc?.busy || !isOpen() || !active() || offline()) return;
    const run = generation;
    state.rest = true;
    try {
      while (state.doc?.busy && isOpen() && active() && !offline()) {
        const doc = await api('POST', '/refresh', { rest: true });
        if (run !== generation) return;
        accept(doc);
      }
    } catch (err) { if (run === generation && active()) state.error = T`Feed sa nenačítal: ${(err as Error).message}`; }
    finally { if (run === generation) { state.rest = false; drawAnswer(); } }
  }
  function flush(): Promise<void> {
    if (flushing) return flushing.catch(() => {}).then(flush);
    const task = flushOnce().finally(() => { if (flushing === task) flushing = null; });
    flushing = task;
    return task;
  }
  async function flushOnce() {
    if (offline()) return;
    const run = generation;
    const ownerKey = key();
    const doneKey = closeKey();
    const value = pending();
    let rejected: CallError | null = null;
    if (value) {
      let doc: FeedDoc | undefined;
      try { doc = await api('POST', '/settings', value); }
      catch (err) {
        if (run !== generation) return;
        // Invalid settings need correction, not an endless queue that blocks unrelated choices.
        if (JSON.stringify(pending()) === JSON.stringify(value) && (err as SettingsError).status >= 400 && (err as SettingsError).status < 500 && ![401, 403, 429].includes((err as SettingsError).status)) {
          const rest = { ...value };
          if (Array.isArray(rest.sources) && (err as SettingsError).details?.field === 'sources' && Array.isArray((err as SettingsError).details!.invalidIndices)) {
            rest.sources = rest.sources.filter((_: unknown, i: number) => !(err as SettingsError).details!.invalidIndices!.includes(i));
          } else if ('sources' in rest) delete rest.sources;
          else for (const k of Object.keys(rest)) delete rest[k];
          if (Object.keys(rest).length) {
            localStorage.setItem(ownerKey, JSON.stringify(rest));
            const kept = await api('POST', '/settings', rest);
            if (run === generation) { if (JSON.stringify(pending()) === JSON.stringify(rest)) localStorage.removeItem(ownerKey); doc = kept; }
          } else localStorage.removeItem(ownerKey);
          rejected = (err as SettingsError);
        } else throw err;
      }
      if (run !== generation) return;
      if (!rejected && JSON.stringify(pending()) === JSON.stringify(value)) localStorage.removeItem(ownerKey);
      if (doc) accept(doc);
    }
    // "Skončiť okno" made offline: ends that window (by its start, never a newer one) once online.
    const closingText = localStorage.getItem(doneKey);
    const closing = parse(closingText);
    if (Number.isInteger(closing?.start)) {
      const doc = await api('POST', '/window/close', { start: closing.start });
      if (run !== generation) return;
      accept(doc);
    }
    if (closingText && localStorage.getItem(doneKey) === closingText) localStorage.removeItem(doneKey);
    if (rejected) throw rejected;
  }
  async function configure(patch: Partial<Settings>) {
    const run = generation;
    localStorage.setItem(key(), JSON.stringify({ ...pending(), ...patch }));
    refresh();
    try { await flush(); if (run === generation) state.error = ''; } catch (err) { if (run === generation) state.error = `${(err as SettingsError).status >= 400 && (err as SettingsError).status < 500 && ![401, 403, 429].includes((err as SettingsError).status) ? T('Nastavenie nebolo prijaté') : T('Nastavenie čaká na uloženie')}: ${(err as Error).message}`; }
    refresh();
  }
  async function clearInstagramCache() {
    for (const m of media.values()) if (m.url) URL.revokeObjectURL(m.url);
    media.clear(); state.doc = null;
    await kv('readwrite', (st) => {
      const keys = st.getAllKeys();
      keys.onsuccess = () => { for (const k of keys.result) if (String(k).startsWith('feed-media:')) st.delete(k); };
      return keys;
    }).catch(() => {});
  }
  async function connectInstagram() {
    if (state.busy || offline() || !window.desktop?.collect) return;
    const run = generation;
    state.busy = true; state.error = ''; refresh();
    try {
      const cookies = await window.desktop.collect({
        url: 'https://www.instagram.com/', title: T('Instagram: feed a stories'),
        wait_for_url_pattern: '^https://www\\.instagram\\.com/$',
        fields: ['sessionid', 'ds_user_id', 'csrftoken', 'ig_did', 'mid', 'rur'].map((id) => ({
          id, required: ['sessionid', 'ds_user_id', 'csrftoken'].includes(id),
          sources: [{ type: 'cookie', name: id, cookie_domain: '.instagram.com' }],
        })),
      });
      if (run !== generation) return;
      const doc = await api('POST', '/instagram/connect', { cookies });
      if (run !== generation) return;
      await clearInstagramCache();
      if (run !== generation) return;
      accept(doc);
      // Do not let an older queued setting disable the newly connected Instagram.
      const p = pending();
      if (p) localStorage.setItem(key(), JSON.stringify({ ...p, instagram: true }));
    } catch (err) { if (run === generation) state.error = T`Instagram sa nepripojil: ${(err as Error).message}`; }
    finally { if (run === generation) { state.busy = false; refresh(); } }
  }
  async function disconnectInstagram() {
    if (state.busy || offline()) return;
    const run = generation;
    state.busy = true; refresh();
    try {
      const doc = await api('POST', '/instagram/disconnect', {});
      if (run !== generation) return;
      await clearInstagramCache();
      if (run !== generation) return;
      accept(doc); state.error = '';
      const p = pending();
      if (p) localStorage.setItem(key(), JSON.stringify({ ...p, instagram: false }));
    } catch (err) { if (run === generation) state.error = T`Instagram sa neodpojil: ${(err as Error).message}`; }
    finally { if (run === generation) { state.busy = false; refresh(); } }
  }
  // YouTube's notifications: the bell's videos and streams, unlisted ones too, through a Google sign-in of Feed's own.
  // Google refuses the shell's login window, so the shell opens the computer's own browser with a fresh profile and
  // hands back Google's cookies once Karchi closes it; Feed turns them into YouTube's (POST /youtube/connect {google}).
  // The sign-in continues to Google's account page, not YouTube, which this computer's browser may block.
  const YT_SIGNIN = 'https://accounts.google.com/ServiceLogin?continue=https%3A%2F%2Fmyaccount.google.com%2F';
  let ytWaiting = false;
  async function connectYoutube() {
    if (state.busy || offline() || !window.desktop?.googleSignIn) return;
    const run = generation;
    state.busy = true; ytWaiting = true; state.error = ''; refresh();
    try {
      const google = await window.desktop.googleSignIn(YT_SIGNIN);
      ytWaiting = false;
      if (run !== generation) return;
      if (!google.some((c) => c.name === 'SID')) throw new Error(T('v prehliadači si sa neprihlásil'));
      const doc = await api('POST', '/youtube/connect', { google });
      if (run !== generation) return;
      accept(doc);
    } catch (err) { if (run === generation) state.error = T`YouTube sa nepripojil: ${(err as Error).message}`; }
    finally { ytWaiting = false; if (run === generation) { state.busy = false; refresh(); } }
  }
  async function disconnectYoutube() {
    if (state.busy || offline()) return;
    const run = generation;
    state.busy = true; refresh();
    try {
      const doc = await api('POST', '/youtube/disconnect', {});
      if (run !== generation) return;
      accept(doc); state.error = '';
    } catch (err) { if (run === generation) state.error = T`YouTube sa neodpojil: ${(err as Error).message}`; }
    finally { if (run === generation) { state.busy = false; refresh(); } }
  }
  function hide(item: Pick<FeedItem, 'user' | 'author'> & { id?: string }, hidden = true) {
    const next = { ...cfg().hiddenStories };
    if (hidden) next[item.user!] = item.author; else delete next[item.user!];
    configure({ hiddenStories: next });
  }
  async function unfollow(item: FeedItem) {
    if (!active() || state.doc?.instagramPaused || offline() || state.busy || !confirm(T`Prestať sledovať @${item.author} na Instagrame? Prestaneš vidieť aj jeho príspevky.`)) return;
    const run = generation;
    state.busy = true; refresh();
    try {
      const doc = await api('POST', '/unfollow', { user: item.user, username: item.author, confirm: true });
      if (run !== generation) return;
      accept(doc);
      state.error = '';
    } catch (err) { if (run === generation) state.error = T`Sledovanie sa nezrušilo: ${(err as Error).message}`; }
    finally { if (run === generation) { state.busy = false; refresh(); } }
  }
  // Pictures load when their tile comes into sight, at most four at a time, and stay in IndexedDB (the newest 200)
  // for offline reading. A video is fetched only when it is played in the reader.
  const queue: [FeedItem, number, number][] = [];
  let loading = 0;
  function want(item: FeedItem, index: number) {
    const id = `${item.id}:${index}`;
    if (!active() || media.has(id)) return;
    media.set(id, { busy: true });
    queue.push([item, index, generation]);
    pump();
  }
  function pump() {
    while (loading < 4 && queue.length) {
      const [item, index, run] = queue.shift()!;
      if (run !== generation) continue;
      loading++;
      fetchMedia(item, index, run).finally(() => { loading--; pump(); });
    }
  }
  async function fetchMedia(item: FeedItem, index: number, run: number) {
    const id = `${item.id}:${index}`;
    try {
      let blob = await kv<Blob | undefined>('readonly', (st) => st.get(`feed-media:${user()}:${id}`)).catch(() => null);
      if (!blob && !offline()) {
        blob = await api('MEDIA', `/media?id=${encodeURIComponent(item.id)}&n=${index}`);
        if (run !== generation) return;
        // Keep only a bounded set of viewed media, not an ever-growing history.
        await kv('readwrite', (st) => { const put = st.put(blob!, `feed-media:${user()}:${id}`); const keys = st.getAllKeys(); keys.onsuccess = () => { const old = keys.result.filter((k) => String(k).startsWith('feed-media:')); for (const k of old.slice(0, Math.max(0, old.length - 200))) st.delete(k); }; return put; }).catch(() => {});
      }
      if (run !== generation) return;
      if (!blob) throw new Error(T('Toto médium ešte nie je uložené offline.'));
      media.set(id, { url: URL.createObjectURL(blob) });
    } catch (err) { if (run === generation) media.set(id, { error: (err as Error).message }); }
    if (run === generation) redrawSoon();
  }
  let frame = 0;
  /** Pictures come several at a time: one draw a frame shows them all. */
  function redrawSoon() { frame ||= requestAnimationFrame(() => { frame = 0; if (isOpen()) redraw(); }); }
  function retry(item: FeedItem, index: number) { media.delete(`${item.id}:${index}`); want(item, index); }
  // Which category an item is in, and the pictures of one role (avatar, media, quote …) with their index.
  // Karchi's own topics (a source's `category`, set in Zdroje a filtre) follow the networks as `topic:<name>`;
  // an item stays in its network's tab too.
  // The AI's choice is a tab of its own before them (key 0), so theirs keep their numbers.
  const picks = createPicks({ h, logo: (net) => logo(net), doc: () => state.doc?.pick, offline,
    draw: () => { if (isOpen()) redraw(); else soon(); }, send: async (path, body) => accept(await api('POST', path, body)) });
  const NETS = ['all', 'x', 'youtube', 'instagram', 'rss'];
  const topics = () => [...new Set(cfg().sources.map((s) => s.category).filter(Boolean))];
  const cats = () => [...NETS, ...topics().map((t) => `topic:${t}`)];
  const catName = (c: string) => (c.startsWith('topic:') ? c.slice(6) : ({ all: T('Všetko'), x: 'X', youtube: 'YouTube', instagram: 'Instagram', rss: T('Novinky') } as Record<string, string>)[c]);
  const cat = (i: FeedItem) => (i.kind === 'story' || i.kind === 'post' ? 'instagram' : i.kind === 'youtube' ? 'youtube' : i.kind === 'x' ? 'x' : 'rss');
  const assets = (item: FeedItem, role: string) => (item.media || []).map((a, n) => [a, n] as const).filter(([a]) => (a.role || 'media') === role);
  const posterOf = (a: Asset) => (Number.isInteger(a.poster) ? a.poster! : null);
  /** What a tile shows, loaded once it is in sight: avatars, the first pictures (a video's poster), a quote's. */
  function needed(item: FeedItem) {
    const pics = (role: string, max: number) => assets(item, role).slice(0, max).map(([a, n]) => (a.type === 'video' ? posterOf(a) : n)).filter((n): n is number => n != null);
    return [...pics('avatar', 1), ...pics('media', 4), ...pics('quote-avatar', 1), ...pics('quote', 1)];
  }
  const logo = (c: string) => h('span', { class: `feed-logo feed-logo-${c}`, role: 'img', 'aria-label': catName(c) });
  function pic(item: FeedItem, n: number | null, cls: string, alt = '') {
    const v = n == null ? null : media.get(`${item.id}:${n}`);
    return v?.url ? h('img', { class: cls, src: v.url, alt, decoding: 'async' }) : h('span', { class: `${cls} feed-ph`, 'aria-hidden': 'true' });
  }
  const hm2 = (t: number | undefined) => (t ? clock.format(t) : '');
  /** A tile's time, always to the minute: „16:00“ today, „včera 23:21“, „pi 20. 11. 16:40“ before that. */
  function when(t: number | undefined) {
    if (!t) return '';
    const d = new Date(t); const y = new Date(); y.setDate(y.getDate() - 1);
    if (d.toDateString() === new Date().toDateString()) return hm2(t);
    if (d.toDateString() === y.toDateString()) return T`včera ${hm2(t)}`;
    return `${day.format(d)} ${hm2(t)}`;
  }
  /** When a video came out, exactly: „22. 11. 2026 16:00“ (YouTube itself only says how long ago). */
  const stamp = (t: number | undefined) => (t ? new Date(t).toLocaleString(LOCALE, { day: 'numeric', month: 'numeric', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '');
  const views = (item: FeedItem) => (item.counts?.views != null ? T`${item.counts.views.toLocaleString(LOCALE)} zhliadnutí` : null);
  /** A video's line under its title as YouTube's own list writes it (Karchi wanted it native): channel, when it came
   *  out, views, Shorts. */
  const videoMeta = (item: FeedItem, channel = true) => h('div', { class: 'feed-video-meta' },
    // avoid-ai-design-ignore: SD4d
    [channel ? item.author : null, stamp(item.at), item.live ? T('stream') : null, views(item), item.short ? 'Shorts' : null, item.notice ? T('z notifikácie') : null].filter(Boolean).join(' · '));
  /** An article's text without the title it often repeats at its start. */
  const articleText = (item: FeedItem) => { const t = String(item.text || ''); return item.title && t.startsWith(item.title) ? t.slice(item.title.length).trim() : t; };
  // URLs in a post become links in the reader; the tile itself is one click target.
  const linkify = (text: string | undefined) => String(text || '').split(/(https?:\/\/[^\s]+)/g).map((part, i) => (i % 2 ? h('a', { href: part, target: '_blank', rel: 'noopener noreferrer' }, part.replace(/^https?:\/\//, '')) : part));
  async function update() {
    if (!active() || state.busy || state.rest || offline()) return;
    const run = generation;
    state.busy = true; redraw();
    try { const doc = await api('POST', '/refresh', { first: true }); if (run !== generation) return; accept(doc); state.error = ''; void readRest(); }
    catch (err) { if (run === generation) state.error = T`Feed sa neobnovil: ${(err as Error).message}`; }
    finally { if (run === generation) { state.busy = false; drawAnswer(); } }
  }
  /** Showing Feed. `open` (its button or shortcut, a conscious choice) also opens one of today's windows if any is
   *  left; a reload or link onto #feed only shows whether one can still open. */
  function enter(open = false) {
    generation++; state.busy = false; state.rest = false; state.error = ''; ready = STEP;
    if (open && !opening && !active() && windowsLeft() > 0 && !offline()) return void openWindow(); // draws it too
    load();
    refresh();
  }
  /** Asks the feed server for the next of today's windows (the eye, the chat's bar, the palette and Feed's button).
   *  While one runs, a double click or another device get the same one back; the server never makes it longer. */
  function openWindow(only: boolean = feedOnly()): Promise<void> {
    if (opening) return opening;
    if (offline()) { state.error = T('Okno na čítanie sa otvorí, keď budeš online.'); refresh(); return Promise.resolve(); }
    opening = api('POST', '/window', only ? { feedOnly: true } : {})
      .then((doc) => { accept(doc); state.error = ''; if (isOpen()) { generation++; state.busy = false; state.rest = false; return load(); } })
      .catch((err) => { state.error = T`Okno sa neotvorilo: ${(err as Error).message}`; if (!isOpen()) alert(state.error); })
      .finally(() => { opening = null; refresh(); });
    refresh();
    return opening;
  }
  function leave() { state.reader = null; }
  /** Today's {count, minutes} and a change from tomorrow ({count, minutes, from}) or null, as the server last said. */
  const policy = () => state.doc?.policy || null;
  /** Settings → Správy: the number and length of windows from tomorrow on. Needs the server, so never offline. */
  async function setPolicy(p: { count?: number; minutes?: number; [k: string]: unknown }) {
    if (offline()) { alert(T('Nastavenie okien sa uloží, keď budeš online.')); return refresh(); }
    try { accept(await api('POST', '/policy', p)); }
    catch (err) { alert(T`Nastavenie okien sa neuložilo: ${(err as Error).message}`); }
    refresh();
  }
  /** "Skončiť okno": ends the running window for Feed and messages now, also offline (sent once online). */
  function finish() {
    const w = readingWindow();
    if (w && active()) {
      onWindow({ ...w, end: Date.now() });
      localStorage.setItem(closeKey(), JSON.stringify({ start: w.start }));
      flush().catch((err) => { state.error = T`Ukončenie čaká na uloženie: ${(err as Error).message}`; refresh(); });
    }
    close();
  }
  /** The items Feed shows in every category, newest first; hidden and expired stories never. */
  function visible() {
    const c = cfg();
    const now = Date.now();
    return (state.doc?.items || []).filter((i) => (i.source === 'instagram' ? c.instagram : i.source === 'youtube' ? !!state.doc?.youtubeConnected : c.sources.some((s) => s.id === i.source)) && !(i.kind === 'story' && (c.hiddenStories[i.user!] || (i.expires || (i.at || 0) + 86400000) <= now)));
  }
  const filterKey = () => `ep_feed_filter:${user()}`;
  const filter = () => { const saved = localStorage.getItem(filterKey()); return picks.on() && (saved === 'pick' || !saved) ? 'pick' : saved && cats().includes(saved) ? saved : 'all'; };
  /** Whether an item belongs in tab `f`: everything, its network, or its source's topic. */
  function inCat(i: FeedItem, f: string, topicOf: Map<string, string | undefined>) { return f === 'all' || cat(i) === f || (topicOf.get(i.source!) && `topic:${topicOf.get(i.source!)}` === f); }
  // A new tab starts at its first tile (or its button when empty), so 1–9 and the arrows go on without a click.
  function setFilter(c: string) {
    localStorage.setItem(filterKey(), c); state.reader = null; state.limit = PAGE; ready = STEP; redraw(); readerAt = 0;
    requestAnimationFrame(() => { document.querySelector('.daily-feed')?.closest<HTMLElement>('.feed-drawer')?.scrollTo({ top: 0 }); if (c !== 'pick' || !picks.focus()) focusTile(null, false); });
  }
  /** YouTube's own list as one row a video: the title, then its line. */
  function videoRow(item: FeedItem) {
    return h('article', { class: `feed-tile feed-row${state.sel === item.id ? ' sel' : ''}`, tabindex: '0', 'data-feed-id': item.id, 'data-key': item.id,
      'aria-label': `YouTube: ${item.title}`, onclick: (e: MouseEvent) => { if (!(e.target as Element).closest('a')) openReader(item.id); }, onfocus: () => { state.sel = item.id; } },
      logo('youtube'), h('div', {}, h('p', { class: 'feed-text feed-text-title' }, item.title), videoMeta(item)), moreChip(item));
  }
  // `shown` is every item in reading order, a profile's together; `tiles` one item a profile, its newest.
  let shown: FeedItem[] = [];
  let tiles: FeedItem[] = [];
  const profileOf = new Map<string, FeedItem[]>();
  /** Whose an item is: an Instagram account, an X profile or a YouTube channel shows as one tile with all of its
   *  posts under it (Karchi, 2026-12-06); an article of a news source stays its own tile. */
  const profileKey = (i: FeedItem) => { const c = cat(i); return c === 'instagram' ? `ig:${i.user || i.author}` : c === 'rss' ? `id:${i.id}` : i.source === 'youtube' ? `youtube:@${i.author}` : `${c}:${i.source}`; };
  /** Groups `items` (newest first) by profile: profiles by their newest item, each profile's items newest first. */
  function byProfile(items: FeedItem[]) {
    const groups = new Map<string, FeedItem[]>();
    for (const i of items) { const k = profileKey(i); const g = groups.get(k); if (g) g.push(i); else groups.set(k, [i]); }
    profileOf.clear();
    for (const g of groups.values()) for (const i of g) profileOf.set(i.id, g);
    return [...groups.values()];
  }
  /** How many posts a profile's tile holds, as a word; nothing for one. */
  function moreWord(item: FeedItem) {
    const mine = profileOf.get(item.id) || [item];
    const n = mine.length;
    if (n < 2) return '';
    return cat(item) === 'youtube' ? (n < 5 ? T`${n} videá` : T`${n} videí`) : mine.every((i) => i.kind === 'story') ? T`${n} stories` : n < 5 ? T`${n} príspevky` : T`${n} príspevkov`;
  }
  function moreChip(item: FeedItem) {
    const word = moreWord(item);
    return word ? h('span', { class: 'feed-more-chip' }, word) : null;
  }
  /** Instagram's problem in one sentence, or '' when it reads fine. */
  function instagramProblem(doc: FeedDoc | null) {
    if (!cfg().instagram) return '';
    if (doc?.instagramPaused) return T('Instagram feed je pozastavený.');
    if (!doc?.instagramConnected) return T('Instagram nie je pripojený.');
    return (doc?.errors || []).find((e) => e.source === 'instagram')?.message || '';
  }
  function instagramRow(doc: FeedDoc | null, problem: string) {
    return h('div', { class: 'feed-ig-state', role: 'status' }, logo('instagram'), h('span', {}, problem),
      window.desktop?.collect ? h('button', { class: 'primary', disabled: state.busy || offline() || doc?.instagramPaused, onclick: connectInstagram }, state.busy ? T('Pripájam…') : T('Znova prihlásiť feed'))
        : h('span', { class: 'feed-muted' }, T('Prihlásiš ho v desktopovej appke Weft.')));
  }
  function head(item: FeedItem, big = false) {
    const c = cat(item);
    const [avatar] = assets(item, 'avatar');
    return h('div', { class: 'feed-tile-head' }, logo(c),
      avatar ? pic(item, avatar[1], 'feed-avatar') : null,
      h('b', {}, c === 'x' ? item.name || item.author : item.author),
      c === 'x' ? h('span', { class: 'feed-handle' }, item.author) : null,
      item.kind === 'story' ? h('span', { class: 'feed-chip' }, 'story') : item.short ? h('span', { class: 'feed-chip' }, 'Shorts') : null,
      h('time', { datetime: item.at ? new Date(item.at).toISOString() : undefined }, big && item.at ? new Date(item.at).toLocaleString(LOCALE, { day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit' }) : when(item.at)));
  }
  const via = (item: FeedItem) => (item.via ? h('div', { class: 'feed-via' }, icon('forward'), T`zdieľal @${item.via}`) : null);
  /** A tile's pictures: up to four in a mosaic, a video as its poster with a play mark. */
  function pics(item: FeedItem, role: string, cls: string) {
    const list = assets(item, role).slice(0, 4);
    if (!list.length) return null;
    return h('div', { class: `${cls} n${list.length}` }, list.map(([a, n]) => h('span', { class: 'feed-pic' },
      pic(item, a.type === 'video' ? posterOf(a) : n, 'feed-img'), a.type === 'video' ? h('span', { class: 'feed-play' }, icon('play')) : null)));
  }
  function quoteBox(item: FeedItem, full = false) {
    const q = item.quote;
    if (!q) return null;
    const [avatar] = assets(item, 'quote-avatar');
    const [first] = assets(item, 'quote');
    return h('div', { class: 'feed-quote' },
      h('div', { class: 'feed-quote-body' },
        h('div', { class: 'feed-tile-head' }, avatar ? pic(item, avatar[1], 'feed-avatar feed-avatar-s') : null, h('b', {}, q.name || '@' + q.handle), h('span', { class: 'feed-handle' }, '@' + q.handle)),
        h('p', { class: 'feed-text' }, full ? linkify(q.text) : q.text),
        full ? pics(item, 'quote', 'feed-read-pics') : null),
      !full && first ? h('span', { class: 'feed-pic feed-quote-thumb' }, pic(item, first[0].type === 'video' ? posterOf(first[0]) : first[1], 'feed-img')) : null);
  }
  function tile(item: FeedItem) {
    const c = cat(item);
    const own = assets(item, 'media');
    const text = (c === 'x' ? item.title : c === 'rss' ? item.title : '')!;
    // A short post with nothing else is the tile: 22 px; the rest wraps in the reading font and is clamped.
    const big = (c === 'x' && !own.length && !item.quote && text.length <= 110) || (c === 'rss' && text.length <= 70);
    let body: Child;
    if (c === 'x') body = [via(item), h('p', { class: `feed-text${big ? ' feed-text-big' : ''}`, style: { '--lines': String(own.length ? 4 : item.quote ? 7 : 14) } }, text), own.length ? pics(item, 'media', 'feed-pics') : null, quoteBox(item)];
    else if (c === 'youtube') body = [h('p', { class: 'feed-text feed-text-title feed-text-big', style: { '--lines': '6' } }, item.title), videoMeta(item, false)];
    else if (c === 'instagram') body = [own.length ? pics(item, 'media', 'feed-pics feed-pics-ig') : null, item.kind === 'post' && item.title ? h('p', { class: 'feed-text', style: { '--lines': '3' } }, item.title) : null];
    else body = [h('p', { class: `feed-text feed-text-title${big ? ' feed-text-big' : ''}`, style: { '--lines': '5' } }, item.title || item.url), articleText(item) ? h('p', { class: 'feed-text feed-muted', style: { '--lines': '8' } }, articleText(item)) : null];
    return h('article', { class: `feed-tile feed-tile-${c}${state.sel === item.id ? ' sel' : ''}${!own.length ? ' textual' : ''}`, tabindex: '0', 'data-feed-id': item.id, 'data-key': item.id,
      'aria-label': `${catName(c)}: ${c === 'x' ? item.name || item.author : item.author}`,
      onclick: (e: MouseEvent) => { if (!(e.target as Element).closest('a')) openReader(item.id); }, onfocus: () => { state.sel = item.id; } }, head(item), body, moreChip(item));
  }
  /** The tiles as they were last built, each kept until something it shows changes. */
  const tileOf = new Map<string, { sig: string; el: Tile }>();
  const itemText = new WeakMap<FeedItem, string>();
  function keptTile(item: FeedItem, list: boolean): Node {
    let text = itemText.get(item);
    if (!text) itemText.set(item, text = JSON.stringify(item));
    const sig = [list, state.sel === item.id, new Date().toDateString(), moreWord(item), needed(item).map((n) => media.get(`${item.id}:${n}`)?.url || '').join(), text].join('|');
    const had = tileOf.get(item.id);
    if (had?.sig === sig) {
      if (had.el.isConnected) return ref(had.el);
      had.el._watched = false; // back on the page: a picture it came without is asked for again
      return had.el;
    }
    const el = (list ? videoRow : tile)(item) as Tile;
    const kept = { sig, el };
    el._live = (live) => { if (tileOf.get(item.id) === kept) kept.el = live; };
    tileOf.set(item.id, kept);
    return el;
  }
  /** How many tiles are drawn so far: after opening the page fills up a few tiles a frame. */
  let ready = STEP;
  let filling = false;
  function fillPage() {
    if (filling) return;
    filling = true;
    requestAnimationFrame(() => setTimeout(() => { filling = false; ready += STEP; if (isOpen() && !state.reader) redraw(); }));
  }
  // Where the read profile's tile stood, so the keys land on its neighbour when the profile goes (hidden, unfollowed).
  let readerAt = 0;
  function focusTile(own: string | null, scroll = true) {
    // Never out of a box being typed in elsewhere; the calendar under the Feed takes an empty focus on render.
    const at = document.activeElement;
    if (at && !at.closest('.daily-feed') && at.matches('input, textarea, select, [contenteditable]')) return;
    const all = document.querySelectorAll<HTMLElement>('.daily-feed .feed-tile');
    // No tile left in the tab: its button, so 1–9 and the arrows still reach the Feed.
    const el = (own && document.querySelector<HTMLElement>(`.feed-tile[data-feed-id="${CSS.escape(own)}"]`)) || all[Math.min(readerAt, all.length - 1)]
      || document.querySelector<HTMLElement>('.daily-feed .feed-filters button.on');
    if (scroll) el?.scrollIntoView({ block: 'nearest' });
    el?.focus({ preventScroll: true });
  }
  function openReader(id: string) {
    yt.id = ''; // the same video opened again gets a new address, which starts where it was left
    state.reader = id; state.sel = id; redraw(); requestAnimationFrame(() => document.querySelector<HTMLElement>('.feed-read')?.focus());
  }
  function closeReader() {
    const id = state.reader; state.reader = null;
    // A post read past the drawn tiles gets its page drawn, so the focus has somewhere to land.
    const own = (id && profileOf.get(id)?.[0]?.id) || id;
    const at = tiles.findIndex((x) => x.id === own);
    if (at >= 0) readerAt = at;
    if (at >= state.limit) state.limit = (Math.floor(at / PAGE) + 1) * PAGE;
    ready = Math.max(ready, at + 1);
    if (at >= 0) state.sel = own;
    redraw();
    requestAnimationFrame(() => focusTile(at >= 0 ? own : null));
  }
  function step(d: number) { const i = shown.findIndex((x) => x.id === state.reader); const next = shown[i + d]; if (next) openReader(next.id); }
  // ------------------------------------------------------------ YouTube in the reader (the desktop app only)
  // The video plays here, alone: YouTube's embedded player, whose title, logo and suggestions the shell hides. It spends
  // the one hour a day the computer counts (desktop/youtube.js); while that does not run, there is no player.
  const PLAYER = 'https://www.youtube-nocookie.com';
  const yt: {
    hour: YoutubeHour | null; busy: boolean; id: string; src: string;
    /** the player answered; it plays (or loads); the video whose owner does not let it play outside YouTube */
    heard: boolean; plays: boolean; refused: string; timer: number;
  } = { hour: null, busy: false, id: '', src: '', heard: false, plays: false, refused: '', timer: 0 };
  /** Where each video was left, in seconds: a pause of the hour, or another item, comes back to it. */
  const watchedTo = new Map<string, number>();
  /** The video of a YouTube item, '' for an address that names none. */
  function videoOf(item: FeedItem) {
    try {
      const u = new URL(item.url || '');
      const id = u.searchParams.get('v') || (u.hostname === 'youtu.be' ? u.pathname.slice(1) : /^\/(?:shorts|live|embed)\/([^/]+)/.exec(u.pathname)?.[1]) || '';
      return /^[\w-]{6,}$/.test(id) ? id : '';
    } catch { return ''; }
  }
  const player = () => document.querySelector<HTMLIFrameElement>('.feed-yt iframe');
  const tell = (message: Record<string, unknown>) => player()?.contentWindow?.postMessage(JSON.stringify({ id: 1, channel: 'widget', ...message }), PLAYER);
  const minutesLeft = () => Math.ceil((yt.hour?.left ?? 0) / 60);
  let presses = 0; // of start and pause
  async function askHour(what: 'status' | 'start' | 'pause' | 'seen') {
    const pressed = what === 'start' || what === 'pause';
    if (pressed) { presses++; yt.busy = true; }
    const press = presses;
    const shows = () => JSON.stringify([yt.hour?.open, yt.hour?.broken, yt.hour?.error, minutesLeft(), yt.busy]);
    const was = shows();
    const hour = await window.desktop!.youtube!(what).catch(() => ({ counted: true, open: false, left: 0, broken: true }));
    if (press !== presses) return; // asked before the last press: its answer is old
    yt.hour = hour;
    yt.busy = false;
    if (shows() !== was) redraw();
    // The pressed button is gone; without this Enter and Space would have no reader to land in.
    if (pressed && document.activeElement === document.body) document.querySelector<HTMLElement>('.feed-read')?.focus();
  }
  /** Every 2 s while a YouTube item is read: the hour may start, pause or end elsewhere, and it runs only while a video
   *  plays or stands in the focused window, as in the browser (a minimized Weft still says it is visible). */
  function followHour() {
    if (yt.timer) return;
    const look = async () => {
      const item = isOpen() && state.reader ? byId.get(state.reader) : null;
      if (!item || cat(item) !== 'youtube') { Object.assign(yt, { timer: 0, plays: false, id: '', hour: null }); return; }
      const on = !!player();
      if (on && !yt.heard) tell({ event: 'listening' });
      if (!yt.busy) await askHour(on && (yt.plays || document.hasFocus()) ? 'seen' : 'status');
      yt.timer = window.setTimeout(look, 2000);
    };
    yt.timer = window.setTimeout(look, 0);
  }
  function startHour() { if (yt.busy) return; void askHour('start'); redraw(); }
  window.addEventListener('message', (e) => {
    const frame = player();
    if (!frame || e.source !== frame.contentWindow) return;
    // Escape pressed in the player (desktop/main.js): the keyboard comes back to the reader.
    if (e.data === 'weft-youtube-escape') { document.querySelector<HTMLElement>('.feed-read')?.focus(); return; }
    if (e.origin !== PLAYER) return;
    let said: { event?: string; info?: unknown };
    try { said = JSON.parse(String(e.data)); } catch { return; }
    yt.heard = true;
    if (said.event === 'onError') { if ([101, 150, 153].includes(Number(said.info))) { yt.refused = yt.id; redraw(); } return; }
    const info = said.info as { currentTime?: number; playerState?: number } | undefined;
    if (typeof info?.playerState === 'number') { yt.plays = info.playerState === 1 || info.playerState === 3; if (info.playerState === 0) watchedTo.delete(yt.id); }
    if (typeof info?.currentTime === 'number' && info.currentTime > 0 && info.playerState !== 0) watchedTo.set(yt.id, Math.floor(info.currentTime));
  });
  function youtubePlayer(item: FeedItem) {
    const id = videoOf(item);
    if (!window.desktop?.youtube || !id) return null;
    if (yt.id !== id) Object.assign(yt, { id, src: '', heard: false, plays: false });
    followHour();
    const hour = yt.hour;
    if (!hour) return h('div', { class: 'feed-yt', 'data-key': `yt:${id}` }, h('div', { class: 'feed-yt-closed' }, T('Zisťujem, koľko z hodiny YouTube ostáva…')));
    if (!hour.open) Object.assign(yt, { src: '', heard: false, plays: false });
    // One address for as long as it is drawn: a new one would load the player again.
    else yt.src ||= `${PLAYER}/embed/${id}?${new URLSearchParams({ autoplay: '1', rel: '0', playsinline: '1', enablejsapi: '1', iv_load_policy: '3', origin: location.origin, ...(watchedTo.has(id) ? { start: String(watchedTo.get(id)) } : {}) })}`;
    const left = hour.counted ? T`Dnes zostáva ${minutesLeft()} min YouTube` : '';
    const closed = hour.error || (hour.broken ? T('Počítadlo YouTube nebeží, preto je zavretý.') : !hour.counted ? T('YouTube je na tomto počítači zavretý.')
      : !minutesLeft() ? T('Dnešná hodina YouTube je minutá. Ďalšia je zajtra.') : '');
    return h('div', { class: 'feed-yt', 'data-key': `yt:${id}` },
      yt.refused === id ? h('div', { class: 'feed-yt-closed' }, T('Autor nedovolil prehrať toto video mimo YouTube. Otvor originál.'))
        : hour.open ? h('iframe', { class: 'feed-yt-video', 'data-key': `yt-video:${id}`, src: yt.src, title: item.title || T('Prehrať video'), allow: 'autoplay; fullscreen; encrypted-media; picture-in-picture',
          allowFullscreen: true, referrerPolicy: 'strict-origin-when-cross-origin', onload: () => tell({ event: 'listening' }) })
          : h('div', { class: 'feed-yt-closed' }, closed ? h('span', {}, closed)
            : [h('button', { class: 'primary', disabled: yt.busy, onclick: startHour }, icon('play'), T('Spustiť hodinu a prehrať'), h('kbd', {}, 'Enter')), h('span', {}, left)]),
      hour.open && hour.counted ? h('div', { class: 'feed-yt-time' }, h('span', { role: 'status' }, left),
        h('button', { class: 'ghost', onclick: () => void askHour('pause') }, T('Zastaviť čas'))) : null);
  }
  /** One item at a time, whole: full text with links, every picture large, videos played here, counts and actions. */
  function reader(item: FeedItem) {
    const c = cat(item);
    const i = shown.findIndex((x) => x.id === item.id);
    const mine = profileOf.get(item.id) || [item];
    const k = mine.indexOf(item);
    for (const [a, n] of (item.media || []).map((a, n) => [a, n] as const)) if (a.type === 'image') want(item, n);
    const big = (role: string) => assets(item, role).map(([a, n]) => {
      const v = media.get(`${item.id}:${n}`);
      if (a.type === 'video') return v?.url ? h('video', { class: 'feed-read-img', src: v.url, controls: true, autoplay: true, playsinline: true })
        : h('button', { class: 'feed-pic feed-read-video', onclick: () => want(item, n), 'aria-label': T('Prehrať video') }, pic(item, posterOf(a), 'feed-img'), h('span', { class: 'feed-play' }, v?.busy ? '…' : icon('play')));
      if (v?.error) return h('div', { class: 'feed-muted' }, v.error, ' ', h('button', { class: 'ghost', onclick: () => retry(item, n) }, T('Skúsiť znova')));
      return pic(item, n, 'feed-read-img', item.author);
    });
    const counts = item.counts || {};
    const doc = state.doc;
    return h('article', { class: `feed-read feed-read-${c}`, tabindex: '-1', 'aria-label': T`Čítanie: ${item.title || item.author}` },
      h('div', { class: 'feed-read-nav' },
        h('button', { class: 'ghost', disabled: i <= 0, onclick: () => step(-1) }, icon('chevron-left'), T('Novšie')),
        // Where in this profile's posts; Novšie/Staršie go on to the next profile past its last.
        h('span', { class: 'feed-muted' }, `${k + 1} / ${mine.length}`),
        h('button', { class: 'ghost', disabled: i >= shown.length - 1, onclick: () => step(1) }, T('Staršie'), icon('chevron-right')),
        h('button', { class: 'ghost feed-read-close', onclick: closeReader, 'aria-label': T('Späť na feed') }, icon('close'), h('kbd', {}, 'Esc'))),
      head(item, true), via(item),
      c === 'youtube' ? [h('p', { class: 'feed-text feed-text-title feed-text-big' }, item.title), videoMeta(item), youtubePlayer(item), item.text ? h('p', { class: 'feed-text feed-muted' }, linkify(item.text)) : null]
        : c === 'rss' ? [h('p', { class: 'feed-text feed-text-title feed-text-big' }, item.title || item.url), articleText(item) ? h('p', { class: 'feed-text' }, linkify(articleText(item))) : null]
          : [item.title && item.title !== 'Story' ? h('p', { class: 'feed-text' }, linkify(item.title)) : null, h('div', { class: 'feed-read-pics' }, big('media')), quoteBox(item, true)],
      Object.keys(counts).length ? h('div', { class: 'feed-counts' },
        counts.replies != null ? h('span', {}, T`${counts.replies} odpovedí`) : null, counts.reposts != null ? h('span', {}, T`${counts.reposts} zdieľaní`) : null,
        counts.likes != null ? h('span', {}, T`${counts.likes} páči sa`) : null, counts.views != null && c !== 'youtube' ? h('span', {}, T`${counts.views} zobrazení`) : null) : null,
      h('div', { class: 'feed-actions' },
        item.url ? h('a', { class: 'ghost button', href: item.url, target: '_blank', rel: 'noopener noreferrer' }, icon('link'), T('Otvoriť originál'), h('kbd', {}, 'O')) : null,
        c === 'youtube' ? h('button', { class: 'ghost', onclick: () => schedule(item) }, icon('calendar'), T('Naplánovať pozeranie')) : null,
        item.kind === 'story' ? h('button', { class: 'ghost', onclick: () => { hide(item); closeReader(); } }, T`Skryť stories od @${item.author}`) : null,
        item.user ? h('button', { class: 'ghost danger', disabled: state.busy || offline() || doc?.instagramPaused, onclick: () => unfollow(item) }, T('Prestať sledovať')) : null));
  }
  // Tiles are watched once each; when one nears the screen its pictures are fetched.
  let io: IntersectionObserver | null = null;
  const byId = new Map<string, FeedItem>();
  function watchTiles() {
    if (!('IntersectionObserver' in window)) { for (const item of shown) for (const n of needed(item)) want(item, n); return; }
    io ||= new IntersectionObserver((entries) => {
      for (const e of entries) if (e.isIntersecting) { io!.unobserve(e.target); const item = byId.get((e.target as HTMLElement).dataset.feedId!); if (item) for (const n of needed(item)) want(item, n); }
    }, { rootMargin: '300px' });
    for (const el of document.querySelectorAll<Tile>('.feed-tile[data-feed-id]')) if (!el._watched) { el._watched = true; io.observe(el); }
  }
  /** Feed's keys while it has the keyboard: 1–9 categories, arrows move between tiles, Enter reads, O opens the
   *  original; in the reader ←/→ move and Esc goes back. Returns whether the key was Feed's. */
  function onKey(e: KeyboardEvent) {
    if (!isOpen() || e.ctrlKey || e.metaKey || e.altKey) return false;
    const k = e.key;
    const item = shown.find((x) => x.id === (state.reader || state.sel));
    if (state.reader) {
      if (k === 'Escape') { closeReader(); return true; }
      // Arrows on a focused video seek it.
      if ((e.target as Element | null)?.tagName === 'VIDEO') return false;
      // YouTube's player: Enter on the item starts the hour, Space plays and pauses the video.
      const onItem = !!(e.target as Element | null)?.matches?.('.feed-read');
      if (k === 'Enter' && onItem) { const start = document.querySelector<HTMLButtonElement>('.feed-yt-closed button'); if (start) { start.click(); return true; } }
      if (k === ' ' && onItem && player()) { tell({ event: 'command', func: yt.plays ? 'pauseVideo' : 'playVideo', args: [] }); return true; }
      if (k === 'ArrowRight' || k === 'j') { step(1); return true; }
      if (k === 'ArrowLeft' || k === 'k') { step(-1); return true; }
    }
    if (!document.activeElement?.closest?.('.daily-feed')) return false;
    if (filter() !== 'pick' && (k === 'o' || k === 'O') && item?.url) { window.open(item.url, '_blank', 'noopener'); return true; }
    if (state.reader) return false;
    if (k === '0' && picks.on()) { setFilter('pick'); return true; }
    if (/^[1-9]$/.test(k)) { const c = cats()[Number(k) - 1]; if (c) setFilter(c); return true; }
    if (filter() === 'pick') return picks.key(e);
    if (k === 'Enter' && item && document.activeElement?.classList.contains('feed-tile')) { openReader(item.id); return true; }
    const moves: Record<string, number> = { ArrowRight: 1, ArrowLeft: -1, j: 1, k: -1 };
    const grid = document.querySelector('.feed-grid');
    const cols = grid ? getComputedStyle(grid).gridTemplateColumns.split(' ').length : 1;
    const d = moves[k] ?? (k === 'ArrowDown' ? cols : k === 'ArrowUp' ? -cols : 0);
    if (!d) return false;
    const i = tiles.findIndex((x) => x.id === state.sel);
    const next = tiles[Math.max(0, Math.min(tiles.length - 1, i < 0 ? 0 : i + d))];
    if (!next) return true;
    state.sel = next.id;
    const go = () => { const el = document.querySelector<HTMLElement>(`.feed-tile[data-feed-id="${CSS.escape(next.id)}"]`); el?.focus(); el?.scrollIntoView({ block: 'nearest' }); };
    // Past the drawn tiles: draw the next page first.
    const at = tiles.indexOf(next);
    if (at >= Math.min(state.limit, ready)) { if (at >= state.limit) state.limit += PAGE; ready = Math.max(ready, at + 1); redraw(); requestAnimationFrame(go); } else go();
    return true;
  }
  function view() {
    const doc = state.doc;
    const w = readingWindow();
    const open = active();
    // Today's windows were all used (a window still running from before midnight leaves today's free).
    const locked = !open && windowsLeft() === 0;
    const p = policy();
    const all = visible();
    const f = filter();
    const topicOf = new Map(cfg().sources.filter((s) => s.category).map((s) => [s.id, s.category] as const));
    const tabs = cats();
    const chosen = f === 'pick';
    const groups = chosen ? [] : byProfile(all.filter((i) => inCat(i, f, topicOf)));
    shown = groups.flat();
    tiles = groups.map((g) => g[0]!);
    byId.clear(); for (const i of shown) byId.set(i.id, i);
    const count = (c: string) => all.filter((i) => inCat(i, c, topicOf)).length;
    const igProblem = instagramProblem(doc);
    const otherErrors = (doc?.errors || []).filter((e) => e.source !== 'instagram');
    const current = state.reader && shown.find((i) => i.id === state.reader);
    if (state.reader && !current) { state.reader = null; requestAnimationFrame(() => focusTile(null)); }
    else if (current) readerAt = Math.max(0, tiles.findIndex((x) => x.id === (profileOf.get(current.id)?.[0]?.id || current.id)));
    if (open && !current) requestAnimationFrame(watchTiles);
    // One grid, newest first: a heading per day would break rows (one video a day left a row each); tiles carry the day.
    // YouTube alone is a list of titles, like its app without thumbnails.
    const list = f === 'youtube';
    const page = Math.min(state.limit, tiles.length);
    const grid = open && !current ? tiles.slice(0, Math.min(page, ready)).map((i) => keptTile(i, list)) : [];
    if (open && !current && ready < page) fillPage();
    // Many failed sources make one line, not a wall of them.
    const failed = otherErrors.length > 2 ? [{ message: T`${otherErrors.length} zdrojov sa nenačítalo: ${otherErrors.map((e) => e.message.replace(/ sa nenačítal[o]?\.$/, '')).join(', ')}.` }] : otherErrors;
    return h('section', { class: 'daily-feed', 'aria-label': T('Denný feed') },
      h('div', { class: 'feed-head' }, h('h2', {}, 'Feed'),
        h('span', { class: 'feed-date' }, doc?.at ? T`obnovené ${new Date(doc.at).toLocaleString(LOCALE, { day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit' })}` : ''),
        open ? h('span', { class: 'feed-window', title: w!.feedOnly ? T('Feed je otvorený do tohto času, nové správy čakajú na oko. Odchodom sa okno nezavrie.') : T('Feed a nové správy sú otvorené do tohto času. Odchodom sa okno nezavrie.') }, T`okno do ${hm2(w!.end)}`) : null,
        h('button', { class: 'ghost', disabled: state.busy || state.rest || offline() || !open, title: state.rest ? T('X a Instagram sa ešte čítajú, pribudnú sami.') : '', onclick: update }, state.busy ? T('Načítavam…') : state.rest ? T('Dočítavam…') : T('Obnoviť')),
        h('button', { class: 'ghost', onclick: settingsPanel }, T('Zdroje a filtre'))),
      state.error ? h('p', { class: 'err', role: 'status' }, state.error) : null,
      !open ? h('p', { class: 'feed-note' }, T`Okná na čítanie sú spoločné pre feed aj nové správy${p ? T`: ${p.count}× denne po ${p.minutes} min` : ''}.${windowsLeft() ? T` Dnes ešte ${windowsLeft()}, nové o polnoci.` : ''}${feedOnly() ? T(' Feed otvorí okno len pre seba, správy ukáže oko.') : ''}`) : null,
      locked ? h('p', { class: 'feed-empty' }, w?.end ? T`Dnešné okná sa minuli, posledné skončilo o ${hm2(w.end)}. Ďalšie sa otvorí zajtra.` : T('Dnešné okná sa minuli. Ďalšie sa otvorí zajtra.'))
        : !open ? h('button', { class: 'primary', disabled: !!opening || offline(), onclick: () => openWindow() }, opening ? T('Otváram…') : feedOnly() ? T`Otvoriť feed na ${minutes()} min` : T`Otvoriť feed a správy na ${minutes()} min`)
        : [
          h('div', { class: 'feed-filters', role: 'radiogroup', 'aria-label': T('Kategória') }, picks.on() ? h('button', { class: chosen ? 'on' : '', role: 'radio', 'aria-checked': String(chosen), title: T`Kláves ${0}`, onclick: () => setFilter('pick') }, T('Výber'), h('span', { class: 'n' }, String(picks.waiting()))) : null, tabs.map((c, n) => {
            const warn = c === 'instagram' && igProblem;
            return h('button', { class: f === c ? 'on' : '', role: 'radio', 'aria-checked': String(f === c), title: warn ? igProblem : n < 9 ? T`Kláves ${n + 1}` : '', onclick: () => setFilter(c) },
              c === 'all' || c.startsWith('topic:') ? null : logo(c), catName(c), h('span', { class: warn ? 'n warn' : 'n' }, warn ? '!' : String(count(c))));
          }), h('span', { class: 'feed-keys' }, chosen ? T('Šípky, Enter originál, A áno, N nie, H hotové') : T`1–${Math.min(9, tabs.length)} kategória, šípky, Enter čítať, O originál`)),
          igProblem && (f === 'all' || f === 'instagram') ? instagramRow(doc, igProblem) : null,
          chosen ? null : failed.map((err) => h('p', { class: 'feed-note', role: 'status' }, err.message)),
          chosen ? picks.view() : current ? reader(current)
            : !shown.length ? h('div', { class: 'feed-empty' }, state.busy ? T('Načítavam dnešný feed…') : f === 'all' ? T('Zatiaľ žiadne položky. Zdroje pridáš v Zdroje a filtre.') : T`V kategórii ${catName(f)} dnes nič nie je.`)
              : [h('div', { class: list ? 'feed-grid feed-list' : 'feed-grid' }, grid),
                tiles.length > state.limit && ready >= page ? h('button', { class: 'ghost feed-more', onclick: () => { state.limit += PAGE; redraw(); } }, T`Zobraziť ďalšie (${tiles.length - state.limit})`) : null],
        ],
      open ? h('button', { class: 'ghost feed-finish', onclick: finish }, T('Skončiť okno')) : null);
  }
  // Settings → Feed: the sources first, then what is hidden, then how Feed behaves, in short notes.
  const AI_SOURCES = [
    { url: 'https://openai.com/news/rss.xml', name: 'OpenAI News' },
    { url: 'https://deepmind.google/blog/rss.xml', name: 'Google DeepMind' },
    { url: 'https://blog.google/innovation-and-ai/technology/ai/rss/', name: 'Google AI' },
    { url: 'https://huggingface.co/blog/feed.xml', name: 'Hugging Face' },
    { url: 'https://www.theverge.com/rss/ai-artificial-intelligence/index.xml', name: 'The Verge AI' },
    { url: 'https://techcrunch.com/category/artificial-intelligence/feed/', name: 'TechCrunch AI' },
    { url: 'https://www.technologyreview.com/feed/', name: 'MIT Technology Review' },
    { url: 'https://simonwillison.net/atom/everything/', name: 'Simon Willison' },
    { url: 'https://feeds.arstechnica.com/arstechnica/technology-lab', name: 'Ars Technica' },
  ];
  const PAYMENTS_TOPIC = 'Open-source platby'; // i18n-ignore: the topic's name is data, the same in every language
  // Open-source payments: open secure chips (TROPIC01, OpenTitan), GNU Taler, Bolt Card, Flipper and Chameleon.
  const PAYMENT_SOURCES = [
    { url: 'https://taler.net/en/rss.xml', name: 'GNU Taler' },
    { url: 'https://x.com/tropicsquare', name: 'Tropic Square' },
    { url: 'https://github.com/tropicsquare/libtropic/releases.atom', name: 'TROPIC01 libtropic (vydania)' },
    { url: 'https://lowrisc.org/feed/', name: 'lowRISC (OpenTitan)' },
    { url: 'https://github.com/boltcard/boltcard/releases.atom', name: 'Bolt Card (vydania)' },
    { url: 'https://github.com/lnbits/boltcards/releases.atom', name: 'LNbits Boltcards (vydania)' },
    { url: 'https://blog.flipper.net/rss/', name: 'Flipper blog' },
    { url: 'https://www.kickstarter.com/projects/flipper-devices/flipper-one/posts.atom', name: 'Flipper One (Kickstarter)' },
    { url: 'https://github.com/RfidResearchGroup/ChameleonUltra/releases.atom', name: 'Chameleon Ultra (vydania)' },
  ];
  /** Adds a preset's sources not yet there; with `category` each one, new or already added, gets that topic. */
  async function addPreset(list: { url: string; name: string }[], category?: string) {
    const c = cfg();
    const wanted = new Map(list.map((s) => [s.url, s]));
    const kept = c.sources.map((s) => (category && wanted.has(s.url) ? { ...s, category } : s));
    const existing = new Set(c.sources.map((s) => s.url));
    const added = list.filter((s) => !existing.has(s.url)).map((s) => ({ id: s.url, url: s.url, name: s.name, ...(category ? { category } : {}) }));
    await configure({ sources: [...kept, ...added] });
  }
  // Whether a mouse button or finger is down: a save then waits until the click is over, or its render would
  // replace the button between press and release and swallow the click.
  let pressed = false;
  document.addEventListener('pointerdown', () => { pressed = true; }, true);
  for (const type of ['pointerup', 'pointercancel']) document.addEventListener(type, () => { setTimeout(() => { pressed = false; }); }, true);
  /** Saves a row's typed category a tick later, once focus has settled. A field that a render replaced while it
   *  had focus (a sync) is not left: the new field carries the draft on and saves when Karchi leaves it. */
  function saveCategory(id: string, field: HTMLElement) {
    const run = () => {
      if (!(id in state.catDraft)) return;
      if (!field.isConnected && (document.activeElement as HTMLElement | null)?.dataset?.root === field.dataset.root) return;
      const category = state.catDraft[id]!.trim();
      delete state.catDraft[id];
      const source = cfg().sources.find((x) => x.id === id);
      if (source && category !== (source.category || '')) configure({ sources: cfg().sources.map((x) => (x.id === id ? { ...x, category } : x)) });
    };
    if (!pressed) { setTimeout(run); return; }
    const go = () => { document.removeEventListener('pointerup', go, true); document.removeEventListener('pointercancel', go, true); setTimeout(run); };
    document.addEventListener('pointerup', go, true); document.addEventListener('pointercancel', go, true);
  }
  function extractYouTubeUrls(text: string) {
    const urls = new Set<string>();
    const opml = text.match(/xmlUrl="([^"]+)"/gi) || [];
    for (const m of opml) { const u = m.match(/xmlUrl="([^"]+)"/i)?.[1]; if (u) urls.add(u); }
    const direct = text.match(/https:\/\/www\.youtube\.com\/feeds\/videos\.xml\?channel_id=[A-Za-z0-9_-]+/g) || [];
    direct.forEach((u) => urls.add(u));
    // Google Takeout CSV: find channel IDs (UC...)
    for (const line of text.split(/\r?\n/)) {
      for (const col of line.split(/[;,]/)) {
        const id = col.trim().replace(/^"|"$/g, '');
        if (/^UC[A-Za-z0-9_-]{20,}$/.test(id)) urls.add(`https://www.youtube.com/feeds/videos.xml?channel_id=${id}`);
      }
    }
    return [...urls];
  }
  async function importOpml(text: string) {
    const urls = extractYouTubeUrls(text);
    if (!urls.length) { state.error = T('V súbore/texte sa nenašli žiadne YouTube kanály.'); refresh(); return; }
    const c = cfg();
    const existing = new Set(c.sources.map((s) => s.url));
    const merged = [...c.sources, ...urls.filter((u) => !existing.has(u)).map((u) => ({ id: u, url: u, name: '' }))];
    await configure({ sources: merged });
    state.error = T`Importovaných ${urls.length} YouTube kanálov.`;
    refresh();
  }
  function settings() {
    const c = cfg();
    const hidden = Object.entries(c.hiddenStories);
    const unfollowed = (state.doc?.users || []).filter((u) => u.following === false);
    const ig = !!state.doc?.instagramConnected;
    const yt = !!state.doc?.youtubeConnected;
    const busy = state.busy || offline();
    return [
      state.error ? h('p', { class: 'err', role: 'status' }, state.error) : null,
      sk.section('Instagram',
        sk.row({ label: ig ? T('Pripojený pre feed a stories') : T('Nepripojený'),
          note: !window.desktop?.collect ? (ig ? T('Znova prihlásiť sa dá len v desktopovej appke Weft.') : T('Pripojíš ho v desktopovej appke Weft.')) : T('Správy pripája prihlásenie v Účtoch, toto len feed.'),
          control: [
            h('button', { class: 'primary', disabled: state.busy || offline() || !window.desktop?.collect || state.doc?.instagramPaused, onclick: connectInstagram }, state.busy ? T('Pripájam…') : ig ? T('Znova prihlásiť') : T('Pripojiť')),
            ig ? h('button', { class: 'ghost', disabled: busy, onclick: disconnectInstagram }, T('Odpojiť')) : null] }),
        sk.more({ id: 'feed-how', label: T('Ako funguje Feed') }, () => [
          h('p', {}, T`Feed sa otvára spolu s novými správami v oknách na čítanie. Koľko ich je denne a ako dlho trvajú, nastavíš v Nastavenia → Správy (platí od zajtra). Odchodom sa okno nezavrie a ďalšie kliknutie ho nepredĺži. Stories sa neoznačujú za videné.`),
          h('p', {}, T('Pripojenie a odpojenie feedu nemení prihlásenie správ. Instagram môže príspevky obmedziť; vtedy ostanú dostupné stories.'))])),
      sk.section('YouTube',
        sk.row({ label: yt ? T('Notifikácie sa čítajú do feedu') : T('Notifikácie nepripojené'),
          note: ytWaiting ? T('Prihlás sa do Googlu v okne prehliadača, ktoré sa otvorilo, a potom ho zavri.')
            : !window.desktop?.googleSignIn ? T('Pripojíš ich v desktopovej appke Weft.') : T('Aj nezaradené streamy, ktoré kanál v RSS nemá.'),
          control: ytWaiting ? h('button', { class: 'ghost', onclick: () => window.desktop?.cancelGoogleSignIn?.() }, T('Zrušiť')) : [
            h('button', { class: 'primary', disabled: busy || !window.desktop?.googleSignIn, onclick: connectYoutube }, state.busy ? T('Pripájam…') : yt ? T('Znova prihlásiť') : T('Pripojiť')),
            yt ? h('button', { class: 'ghost', disabled: busy, onclick: disconnectYoutube }, T('Odpojiť')) : null] })),
      sk.section(T('Zdroje'),
        c.sources.length ? sk.list('feed-sources', c.sources.map((s) => sk.row({ key: s.id, cls: 'feed-source', attrs: { 'data-feed-source': s.id },
          label: s.name || h('span', { class: 'one-line', title: s.url }, s.url),
          note: s.name ? s.url : null, noteAttrs: { class: 'set-note one-line', title: s.url },
          control: [
            // A draft per row and a data-root keep focus and typing through a re-render (a sync); Enter or leaving saves.
            h('input', { class: 'feed-source-cat', value: state.catDraft[s.id] ?? s.category ?? '', placeholder: T('Kategória'), 'aria-label': T`Kategória zdroja ${s.name || s.url}`, list: 'feed-topics', 'data-root': `__feedCat:${s.id}`, 'data-focus': `cat:${s.id}`,
              oninput: (e: InputEvent) => { state.catDraft[s.id] = (e.target as HTMLInputElement).value; },
              onkeydown: (e: KeyboardEvent) => { if (e.key === 'Enter') saveCategory(s.id, e.target as HTMLElement); },
              onblur: (e: FocusEvent) => saveCategory(s.id, e.target as HTMLElement) }),
            h('button', { class: 'ghost danger', 'data-focus': `del:${s.id}`, onclick: () => configure({ sources: cfg().sources.filter((x) => x.id !== s.id) }) }, T('Odstrániť'))] })))
          : sk.row({ label: T('Zatiaľ žiadny zdroj.') }),
        h('datalist', { id: 'feed-topics' }, topics().map((t) => h('option', { value: t }))),
        sk.more({ id: 'feed-add', label: T('Pridať zdroj'), note: T('RSS, kanál YouTube alebo profil na X.') }, () => [
          h('form', { class: 'feed-add', onsubmit: (e: SubmitEvent) => { e.preventDefault(); if (!state.addUrl.trim()) return; const s = { id: state.addUrl, url: state.addUrl.trim(), name: state.addName.trim(), category: state.addCat.trim() }; state.addUrl = ''; state.addName = ''; state.addCat = ''; configure({ sources: [...c.sources, s] }); } },
            h('input', { value: state.addUrl, required: true, placeholder: T('RSS, kanál YouTube alebo profil na X'), 'aria-label': T('Adresa zdroja'), 'data-root': '__feedUrl', oninput: (e: InputEvent) => { state.addUrl = (e.target as HTMLInputElement).value; } }),
            h('input', { value: state.addName, placeholder: T('Názov (nepovinné)'), 'aria-label': T('Názov zdroja'), 'data-root': '__feedName', oninput: (e: InputEvent) => { state.addName = (e.target as HTMLInputElement).value; } }),
            h('input', { value: state.addCat, placeholder: T('Kategória (nepovinné)'), 'aria-label': T('Kategória nového zdroja'), list: 'feed-topics', 'data-root': '__feedCat', oninput: (e: InputEvent) => { state.addCat = (e.target as HTMLInputElement).value; } }),
            h('button', { class: 'primary', type: 'submit' }, T('Pridať zdroj'))),
          h('p', {}, T('Napríklad youtube.com/@theo, odkaz na video z kanála, x.com/theo alebo adresa RSS. Videá YouTube sú iba textové; X sa číta bez prihlásenia. Obnoviť ich načíta znova najskôr po 10 minútach, Instagram raz denne.'))]),
        sk.more({ id: 'feed-bulk', label: T('Pridať hromadne'), note: T('Odbery YouTube, AI novinky, open-source platby.') }, () => [
          sk.row({ label: T('YouTube odbery'), note: T('Z takeout.google.com: iba YouTube → odbery, súbor subscriptions.csv.'), wide: true, control: [
            h('textarea', { rows: 3, placeholder: T('Vlož sem obsah subscriptions.csv…'), 'aria-label': T('Odbery YouTube'), oninput: (e: InputEvent) => { state._opml = (e.target as HTMLTextAreaElement).value; } }),
            h('button', { class: 'ghost', disabled: busy, onclick: () => { if (state._opml) importOpml(state._opml); } }, T('Importovať z textu')),
            // A real button, so the keyboard reaches it; it opens the hidden file input right after it.
            h('button', { class: 'ghost', type: 'button', disabled: busy, onclick: (e: MouseEvent) => ((e.currentTarget as Element).nextElementSibling as HTMLElement | null)?.click() }, T('Nahrať súbor')),
            h('input', { type: 'file', accept: '.csv,.opml,.xml,.txt', hidden: true, 'aria-label': T('Nahrať súbor'), onchange: (e: Event) => { const f = (e.target as HTMLInputElement).files && (e.target as HTMLInputElement).files![0]; if (!f) return; const r = new FileReader(); r.onload = () => importOpml(r.result as string); r.readAsText(f); (e.target as HTMLInputElement).value = ''; } })] }),
          sk.row({ label: T('AI novinky'), note: T('OpenAI, Google DeepMind, Hugging Face, The Verge, Simon Willison a ďalší.'),
            control: h('button', { class: 'ghost', disabled: busy, onclick: () => addPreset(AI_SOURCES) }, T('Pridať')) }),
          sk.row({ label: T('Open-source platby'), note: T('GNU Taler, Tropic Square, lowRISC, Bolt Card, Flipper a ďalší, v kategórii Open-source platby.'),
            control: h('button', { class: 'ghost', disabled: busy, onclick: () => addPreset(PAYMENT_SOURCES, PAYMENTS_TOPIC) }, T('Pridať')) })])),
      sk.section(T('Skryté stories'),
        hidden.length ? sk.list('feed-hidden', hidden.map(([id, name]) => sk.row({ key: id, label: `@${name}`, control: h('button', { class: 'ghost', onclick: () => hide({ user: id }, false) }, T('Znova zobrazovať')) })))
          : sk.row({ label: T('Žiadne'), note: T('Účet skryješ pri jeho story; skrytie platí iba vo Wefte.') })),
      unfollowed.length ? [sk.section(T('Zrušené sledovanie'), sk.list('feed-unfollowed', unfollowed.map((u) => sk.row({ key: u.username,
        label: h('a', { href: `https://www.instagram.com/${encodeURIComponent(u.username)}/`, target: '_blank', rel: 'noopener noreferrer' }, T`@${u.username} na Instagrame`) })))),
        sk.foot(T('Znova sledovať účet môžeš na jeho profile.'))] : null,
    ];
  }
  /** Settings → Labs: the choice's switch. Whether this account has one says the feed's document, asked for once. */
  let askedLabs = '';
  function labs() {
    if (!state.doc?.pick && askedLabs !== user() && !offline()) { askedLabs = user(); void load().then(redrawSettings); }
    return picks.labs(sk, { instagram: !!state.doc?.instagramConnected && cfg().instagram, youtube: !!state.doc?.youtubeConnected }, () => { redrawSettings(); soon(); });
  }
  function clear() { picks.clear(); askedLabs = ''; leave(); generation++; flushing = null; queue.length = 0; for (const m of media.values()) if (m.url) URL.revokeObjectURL(m.url); media.clear(); state.doc = null; state.busy = false; state.rest = false; state.error = ''; }
  return { load, enter, leave, openWindow, policy, setPolicy, view, settings, labs, clear, key: onKey };
}
