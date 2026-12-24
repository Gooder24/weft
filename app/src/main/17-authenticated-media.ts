import type { Entry, Ev } from '../types.ts';
import { settleTies } from '../page-order.ts';
import { runFor, viewerArrived, renderBeside, renderList, ARCHIVE_URL, S, SEEN, SEND_STATUS, call, eduOutDone, eduSettled, fileGet, isChat, joinedPeople, keepSoon, mediaPath, opened, q, render, retryEchoed, groupFaces, roomAvatar, roomModel, saveSeen, missedUnder, viewerNews, renderChat, entrySteps, mailBox, voice, bubbleMemo } from './all.ts';
// ------------------------------------------------------------------ authenticated media
/** A file job in the media queue: its key, mxc, thumbnail size, and whether it is a quiet prefetch. */
type MediaJob = [string, string, number, boolean];
/** A placeholder waiting for its file: where it sits and what takes its place when the file arrives. */
type Spot = [HTMLElement, (url: string) => Element];
/** A profile picture kept on this computer (IndexedDB weft-avatars); blob null when asus has no such file. */
type AvatarRec = { key: string; blob: Blob | null; at: number };
/** One page of a room's history (loadHistory). */
type HistoryPage = { chunk?: Ev[]; state?: Ev[]; end?: string };
/** A room's members as joined_members gives them. */
type Members = { joined?: Record<string, { display_name?: string }> };

export const mediaCache = new Map<string, string>(); // `${mxc}|${size}` -> blob url, '' while loading or when it failed
export const mediaQueue: MediaJob[] = []; // [key, mxc, size, quiet]: what a view asks for first, quiet prefetches after it
export let mediaActive = 0;
export let quietActive = 0;
export let renderQueued = false;
export let renderEpoch = 0; // counts render() calls; work done once per render is kept for the same epoch
export function renderSoon() {
  if (renderQueued) return;
  renderQueued = true;
  requestAnimationFrame(() => { renderQueued = false; refresh(); });
}
let chatQueued = false;
/** The same when only the open chat shows it: its messages, its message box, the lists over it. */
export function renderChatSoon() {
  if (chatQueued) return;
  chatQueued = true;
  requestAnimationFrame(() => { chatQueued = false; if (!renderQueued && S.view === 'main' && S.panel !== 'link') renderChat(); });
}
// News nobody asked for (a sync, a history page, a link's card) waits for a gap between the keys while Karchi types;
// when the keys never rest, it is drawn right after a letter, so drawing it never stands between a key and its letter.
const KEY_GAP = 350, NEWS_WAIT = 800;
let lastKey = -Infinity;
let newsTimer: ReturnType<typeof setTimeout> | 0 = 0;
let newsFrom = 0;
addEventListener('keydown', () => { lastKey = performance.now(); }, true);
/** News waited long enough while the keys never rested: it is drawn right after the next letter is on the screen. */
let newsDue = false;
addEventListener('input', () => {
  if (newsDue) requestAnimationFrame(() => afterEvents(() => { if (newsDue) newsDraw(); }));
}, true);
/** As soon as the page can, but after the keys and frames that wait (a timer would come 4 ms later, a hidden page's a second). */
export function afterEvents(run: () => void) {
  const c = new MessageChannel();
  c.port1.onmessage = run;
  c.port2.postMessage(0);
}
let newsWhole = false; // something but the open chat's older messages waits too
let newsBeside = false; // … and it may show in what stands beside the chats
/** The chats were drawn, what stands beside them (the open chat, the calendar) not yet: it comes next, before any newer
 *  news, in the next gap between the keys or after the next letter. */
export let besideOwed = false;
/** The chats of the list, gathered for the next draw 8 ms at a time so a key never waits for them; `again`: news came
 *  meanwhile, which may not be in it. */
let gather: { of: string; steps: Generator<void, void, void>; list: Entry[] | null; again: boolean } | null = null;
let gatherNext = false;
/** The gathered list once it is whole, else null and it goes on by itself. */
function gathered(): Entry[] | null {
  const of = `${S.selected}|${S.box}`;
  if (gather?.of !== of) gather = { of, steps: (function* () { gather!.list = yield* entrySteps(mailBox()); })(), list: null, again: false };
  try { runFor(gather.steps, 8); } catch (err) { gather = null; throw err; }
  if (!gather.list && !gatherNext) {
    gatherNext = true;
    afterEvents(() => {
      gatherNext = false;
      if (!gather || gather.list || !gathered()) return;
      if (!newsDue || performance.now() - lastKey >= KEY_GAP) return newsDraw();
      clearTimeout(newsTimer); // after the next letter, or once the keys rest
      newsTimer = setTimeout(newsTick, KEY_GAP);
    });
  }
  return gather.list;
}
function newsDraw() {
  if (S.view !== 'main' || S.panel === 'link') return newsDrawn();
  const owed = besideOwed || !newsWhole, list = owed ? null : gathered();
  if (!owed && !list) return;
  const due = newsDue, more = (newsWhole && besideOwed) || !!gather?.again, beside = newsBeside;
  newsDrawn();
  if (owed && S.overlay?.kind === 'image') { if (more) missedUnder(); return viewerNews(); } // older messages: the chat under the viewer waits for its end
  if (owed) renderBeside();
  else if (renderList(list)) besideOwed = beside;
  if (!besideOwed && !more) return;
  newsWhole = more;
  newsBeside = beside;
  newsDue = due;
  newsTimer = setTimeout(newsTick);
}
/** Redraws for news: at once, or in the next gap between the keys. `chat`: older messages of a chat came, which only
 *  the open chat shows; `list`: messages of the other chats, which only the list shows. */
export function refreshNews(shows: 'all' | 'chat' | 'list' = 'all') {
  newsWhole ||= shows !== 'chat';
  newsBeside ||= shows !== 'list';
  if (gather) { gather.again ||= shows !== 'chat'; return; } // the open chat is drawn after the list
  if (newsTimer) return;
  const gap = performance.now() - lastKey;
  if (gap >= KEY_GAP) return newsDraw();
  newsFrom = performance.now();
  newsTimer = setTimeout(newsTick, KEY_GAP - gap);
}
function newsTick() {
  newsTimer = 0; // a draw that fails does not hold back the next news
  const now = performance.now(), gap = now - lastKey;
  if (gap >= KEY_GAP) return newsDraw();
  newsDue ||= now - newsFrom >= NEWS_WAIT;
  newsTimer = setTimeout(newsTick, KEY_GAP - gap);
}
/** What the letters just typed change outside the message box (the chat's row with „Koncept: …“, its place in the
 *  list) is drawn once the keys rest. */
let typedTimer: ReturnType<typeof setTimeout> | 0 = 0;
export function typedSoon() {
  clearTimeout(typedTimer);
  typedTimer = setTimeout(() => refreshNews('list'), 400);
}
/** He types or searches just now: what can wait (the copies of old chats) waits. */
export const atKeys = () => S.overlay?.kind === 'search' || performance.now() - lastKey < 1500;
/** News came that is not drawn yet. */
export const newsWaits = () => !!newsTimer || newsDue || !!gather;
/** Drawn: nothing waits any more, but the chat drawn alone does not stand in for the list beside it. */
export function newsDrawn(chatOnly = false) {
  if (chatOnly && newsWhole && newsWaits()) return;
  clearTimeout(newsTimer);
  newsTimer = 0;
  newsDue = newsWhole = newsBeside = besideOwed = false;
  gather = null;
  if (chatOnly) return; // the row of the letters just typed is still to be drawn
  clearTimeout(typedTimer);
  typedTimer = 0;
}
// A file that arrives re-renders the window only when something drawn without it asked for it plainly.
// Avatars and message pictures leave a placeholder instead and take the file in place: rebuilding the
// whole window for each of the hundreds of thumbnails at start kept Weft busy for tens of seconds.
export const mediaLoading = new Set<string>(); // keys queued or being fetched
export const mediaFailed = new Map<string, number>(); // key -> when a fetch failed for a passing reason; asked again a minute later
export const MEDIA_RETRY = 60000;
/** A file that failed a minute ago for a passing reason (503, a dropped connection) may be asked for again. */
export function mediaRetry(key: string) {
  const at = mediaFailed.get(key);
  if (at === undefined || Date.now() - at < MEDIA_RETRY || mediaLoading.has(key)) return;
  mediaFailed.delete(key);
  if (mediaCache.get(key) !== '') return;
  mediaCache.delete(key);
  mediaRedraw.add(key); // its spot shows initials: when it comes, the view is drawn again
}
export const mediaRedraw = new Set<string>(); // keys still loading that a plain media() call is waiting for
export const mediaSpots = new Map<string, Spot[]>(); // key -> [[placeholder element, url => element in its place]]
/** Blob url of a Matrix file (thumbnail when `size` is set); '' until it is loaded. `avatar`: a profile picture,
 *  kept on this computer (see avatarSeen). An old message's photo or video in the archive comes as `archive:<id>`. */
export function media(mxc: string | null | undefined, size = 0, redraw = true, avatar = false): string {
  if (!mxc?.startsWith('mxc://') && !ARCHIVE_URL.test(mxc || '')) return ''; // past it mxc is a string
  const key = `${mxc}|${size}`;
  if (avatar) avatarSeen(key);
  mediaRetry(key);
  if (!mediaCache.has(key) && avatarKept(key)) mediaCache.set(key, avatarUrl(key)); // kept on this computer
  if (!mediaCache.has(key)) {
    mediaCache.set(key, '');
    mediaLoading.add(key);
    const quiet = mediaQueue.findIndex((x) => x[3]); // a view's file goes before every prefetch
    mediaQueue.splice(quiet < 0 ? mediaQueue.length : quiet, 0, [key, mxc!, size, false]);
    pumpMedia();
  }
  if (redraw && mediaLoading.has(key)) { mediaRedraw.add(key); mediaAwaited = true; }
  const bytes = heldFiles.get(key);
  if (bytes !== undefined) { heldFiles.delete(key); heldFiles.set(key, bytes); } // drawn now, so let go last
  if (mediaFailed.has(key) && !mediaCache.get(key)) mediaAwaited = true; // asked for again later, by a bubble built anew
  return mediaCache.get(key)!;
}
/** How many bytes of photos, videos and files may stay in memory for the next look at them. */
const MEDIA_HELD = 150e6;
const heldFiles = new Map<string, number>(); // mediaCache's key -> bytes, the one drawn last at the end
let heldBytes = 0;
let lettingGo: ReturnType<typeof setTimeout> | 0 = 0;
/** A file that came: its address, under which its bytes stay in memory. Over MEDIA_HELD those not drawn for the longest
 *  go; drawn again, they are read again (the device's copy first). Profile pictures are small and stay. */
export function mediaHold(key: string, blob: Blob): string {
  const url = URL.createObjectURL(blob);
  mediaCache.set(key, url);
  if (avatarKeys.has(key)) return url;
  heldBytes += blob.size - (heldFiles.get(key) ?? 0);
  heldFiles.set(key, blob.size);
  if (heldBytes > MEDIA_HELD) lettingGo ||= setTimeout(letGo, 5000);
  return url;
}
function letGo() {
  lettingGo = 0;
  // What is on the screen, in a kept message, playing or a chat's background keeps its address.
  const used = new Set([voice.el.getAttribute('src')]);
  let styles = document.getElementById('look-custom')?.textContent || '';
  for (const root of [document, ...[...bubbleMemo.values()].map((b) => b.el).filter((el) => !el.isConnected)]) {
    for (const el of root.querySelectorAll('[src^="blob:"], [poster^="blob:"]')) used.add(el.getAttribute('src')).add(el.getAttribute('poster'));
    for (const el of root.querySelectorAll('[style*="blob:"]')) styles += el.getAttribute('style');
  }
  for (const [key, bytes] of heldFiles) {
    if (heldBytes <= MEDIA_HELD) return;
    const url = mediaCache.get(key);
    if (url && (used.has(url) || styles.includes(url))) continue;
    heldFiles.delete(key);
    heldBytes -= bytes;
    if (!url || avatarKeys.has(key)) continue;
    mediaCache.delete(key);
    URL.revokeObjectURL(url);
  }
}
export let mediaAwaited = false; // set when a view asked for a file that will redraw the window on arrival, or failed
/** `make(url)` for a loaded file, or `empty()`, which is replaced by `make(url)` when the file arrives. */
export function mediaInPlace(mxc: string | null | undefined, size: number, make: (url: string) => Element, empty: () => HTMLElement & { _id?: string }, avatar = false): Element {
  const url = media(mxc, size, false, avatar);
  if (url) return make(url);
  const placeholder = empty();
  const key = `${mxc}|${size}`;
  if (!mediaLoading.has(key)) return placeholder; // no file, or it failed: nothing will arrive
  placeholder._id = key; // a patch keeps a waiting placeholder only for the same file
  if (!mediaSpots.has(key)) mediaSpots.set(key, []);
  mediaSpots.get(key)!.push([placeholder, make]);
  return placeholder;
}
export function mediaArrived(key: string, url: string | null) {
  mediaLoading.delete(key);
  const spots = mediaSpots.get(key) || [];
  mediaSpots.delete(key);
  if (!url) { // failed: nothing new to draw, but the message is built anew with the next draw, so that it asks again
    for (const [el] of spots) bubbleMemo.delete(el.closest<HTMLElement>('.msg')?.dataset.event || '');
    return void mediaRedraw.delete(key);
  }
  for (const [el, make] of spots) if (el.isConnected) el.replaceWith(make(url));
  viewerArrived(key);
  if (mediaRedraw.delete(key)) renderSoon();
}
export function pumpMedia() {
  if (avatarsRead && !avatarsDone) { // what this computer may keep is not asked of asus before the read ends
    avatarsHeld ||= Promise.race([avatarsRead, new Promise((resolve) => setTimeout(resolve, 2000))])
      .then(() => { avatarsDone = true; avatarsHeld = null; pumpMedia(); });
    return;
  }
  while (mediaActive < 4 && mediaQueue.length) {
    const quiet = mediaQueue[0]![3];
    if (quiet && (quietActive >= 2 || S.offline)) break; // prefetches leave room for what comes into sight
    const [key, mxc, size] = mediaQueue.shift()!;
    if (quiet) quietQueued.delete(key);
    if (quiet) {
      if (mediaCache.has(key) || avatarKept(key)) continue; // a view asked for it meanwhile, or it was kept
      mediaCache.set(key, '');
      mediaLoading.add(key);
      quietActive++;
    }
    mediaActive++;
    const gen = avatarGen;
    const stale = () => { // fetched for a session that has ended: nothing of it is kept
      if (S.token && (mediaSpots.has(key) || mediaRedraw.has(key))) { // the new login waits for it: ask again
        const first = mediaQueue.findIndex((x) => x[3]);
        return void mediaQueue.splice(first < 0 ? mediaQueue.length : first, 0, [key, mxc, size, false]);
      }
      mediaCache.delete(key);
      mediaArrived(key, null);
    };
    const path = mediaPath(mxc, size);
    // Offline only what the device kept is shown (sw.js what was seen, main/51-files-in-the-device.ts every file); the
    // rest is asked for again after reconnecting. Online the device's copy of the file comes before asus.
    const got = (S.offline ? ((globalThis.caches?.match(path) || Promise.resolve()) as Promise<Response | undefined>).then((res) => res || Promise.reject(new Error('offline')))
      : fileGet(path)) as Promise<Response>;
    got.then((res) => {
      // asus has no such file: a kept "none" keeps a profile picture from being asked for at every start.
      if (res.status === 404 && gen === avatarGen) avatarKeep(key, null);
      else if (!res.ok && gen === avatarGen) mediaFailed.set(key, Date.now());
      return res.ok ? res.blob() : null;
    })
      .then((blob) => {
        if (gen !== avatarGen) return stale();
        if (!blob) return mediaArrived(key, null);
        // A prefetched picture nobody waits for is only kept: its blob url is made when it is drawn.
        if (quiet && gen === avatarGen && !mediaSpots.has(key) && !mediaRedraw.has(key)) {
          avatarKeep(key, blob, false);
          mediaCache.delete(key);
          return void mediaLoading.delete(key);
        }
        mediaArrived(key, mediaHold(key, blob));
        if (gen === avatarGen) avatarKeep(key, blob);
      })
      .catch(() => {
        if (gen !== avatarGen) return stale();
        (S.mediaMissed ||= []).push(key);
        mediaFailed.set(key, Date.now());
        mediaArrived(key, null);
      })
      .finally(() => { mediaActive--; if (quiet) quietActive--; pumpMedia(); });
  }
}

// Profile pictures stay on this computer, so the inbox, Ctrl+K and chats draw them in their first frame, also
// offline. avatar() marks its files; they are kept in IndexedDB `weft-avatars` (its own database: raising
// weft-offline's version would be blocked by older windows that still hold it open), read whole at start, and the
// first frame waits for that at most AVATAR_WAIT; what the read brings later replaces initials in place. A blob url is
// made only when its picture is drawn: making one is what costs (about 100 ms for 300 at 4x CPU), reading is quick. Records are { key, blob, at }: blob null when asus has no such
// file (asked again after a week), at when it was last drawn (renewed once a day); over AVATAR_MAX the least
// recently drawn go. A changed
// picture has a new mxc, so a new key: it is fetched as it shows, the old one ages out. Blob urls are never revoked:
// a session holds at most a few thousand small ones.
export const AVATAR_MAX = 2000;
export const AVATAR_WAIT = 150;
export const AVATAR_NONE_DAYS = 7;
export const avatarRecs = new Map<string, AvatarRec>(); // key -> record as stored (blob handles: the bytes stay on disk)
export const avatarKeys = new Set<string>(); // keys avatar() asked for, or prefetched: what arrives for them is kept
export const avatarDirty = new Map<string, AvatarRec>(); // key -> record still to write
export let avatarsDone = true; // the kept pictures were read (or the read gave up); pumpMedia waits for it
export let avatarsHeld: Promise<void> | null = null;
export let avatarGen = 0; // a logout ends the reads, fetches and writes started before it
export let avatarDb: Promise<IDBDatabase> | null = null;
export let avatarsRead: Promise<void> | null = null;
export function avatarTx<T = undefined>(mode: IDBTransactionMode, fn: (st: IDBObjectStore) => IDBRequest<T> | void): Promise<T | undefined> {
  avatarDb ||= new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open('weft-avatars', 1);
    req.onupgradeneeded = () => req.result.createObjectStore('pics', { keyPath: 'key' });
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return avatarDb.then((db) => new Promise<T | undefined>((resolve, reject) => {
    const tx = db.transaction('pics', mode);
    const req = fn(tx.objectStore('pics')) as IDBRequest<T> | undefined;
    tx.oncomplete = () => resolve(req?.result);
    tx.onerror = tx.onabort = () => reject(tx.error);
  }));
}
/** Puts the kept pictures into mediaCache, once per session; ones a view is already waiting for take their place. */
export function readAvatars() {
  const gen = avatarGen;
  if (avatarsRead) return avatarsRead;
  avatarsDone = false;
  avatarsRead = avatarTx<AvatarRec[]>('readonly', (st) => st.getAll() as IDBRequest<AvatarRec[]>).then((list) => {
    if (gen !== avatarGen) return;
    const waiting = new Map<string, string>();
    let missed = false;
    for (const rec of list || []) {
      if (!avatarRecs.has(rec.key)) avatarRecs.set(rec.key, rec);
      avatarKeys.add(rec.key);
      if (!mediaCache.has(rec.key) || mediaCache.get(rec.key) || !avatarKept(rec.key)) continue;
      // Asked for before this read ended: a view waits for it, or (offline) already gave up and shows initials.
      if (mediaLoading.has(rec.key)) waiting.set(rec.key, avatarUrl(rec.key));
      else if (rec.blob) { mediaCache.set(rec.key, avatarUrl(rec.key)); missed = true; }
    }
    if (missed) renderSoon();
    warmAvatars();
    if (!waiting.size) return;
    for (let i = mediaQueue.length; i--;) if (waiting.has(mediaQueue[i]![0])) mediaQueue.splice(i, 1);
    for (const [key, url] of waiting) { mediaCache.set(key, url); mediaArrived(key, url || null); }
  }).catch(() => {}).finally(() => { if (gen === avatarGen) avatarsDone = true; });
  return avatarsRead;
}
/** Kept on this computer: a picture, or asus's "none" from the last week. */
export function avatarKept(key: string) {
  const rec = avatarRecs.get(key);
  return !!rec && (!!rec.blob || Date.now() - rec.at < AVATAR_NONE_DAYS * 864e5);
}
export const avatarUrl = (key: string): string => (avatarRecs.get(key)?.blob ? URL.createObjectURL(avatarRecs.get(key)!.blob!) : '');
/** Whether a picture shows at once: loaded, or kept on this computer. */
export const mediaReady = (key: string) => !!(mediaCache.get(key) || (!mediaCache.has(key) && avatarRecs.get(key)?.blob));
/** The kept pictures, or nothing after AVATAR_WAIT: a slow disk never holds the window back longer. */
export const avatarsReady = () => Promise.race([readAvatars(), new Promise((resolve) => setTimeout(resolve, AVATAR_WAIT))]);
/** avatar() drew `key`: it is kept when it arrives, and a kept one counts as used today. */
export function avatarSeen(key: string) {
  avatarKeys.add(key);
  const rec = avatarRecs.get(key);
  if (rec?.blob && Date.now() - rec.at > 864e5) avatarWrite({ ...rec, at: Date.now() });
}
/** `drawn` false: prefetched, never drawn yet; such ones go first over the cap (their first drawing renews them). */
export function avatarKeep(key: string, blob: Blob | null, drawn = true) {
  if (avatarKeys.has(key)) avatarWrite({ key, blob, at: drawn || !blob ? Date.now() : 0 });
}
export let avatarSaveTimer: ReturnType<typeof setTimeout> | null = null;
export let avatarPersist: Promise<unknown> | boolean | null = null;
export function avatarWrite(rec: AvatarRec) {
  avatarRecs.set(rec.key, rec);
  avatarDirty.set(rec.key, rec);
  avatarSaveTimer ||= setTimeout(avatarSave, 2000);
}
/** Writes what arrived in one transaction, and lets the least recently drawn go over AVATAR_MAX, counted in the
 *  database itself (another window may have added its own). */
export function avatarSave() {
  avatarSaveTimer = null;
  const gen = avatarGen;
  const recs = [...avatarDirty.values()];
  avatarDirty.clear();
  if (!recs.length || gen !== avatarGen) return;
  if (recs.some((r) => r.blob)) warmAvatars(); // the new ones too, before they show
  if (!avatarPersist) avatarPersist = globalThis.navigator?.storage?.persist?.().catch(() => {}) || true; // kept from eviction, if the browser agrees
  avatarTx('readwrite', (st) => {
    for (const rec of recs) st.put(rec);
    const n = st.count();
    n.onsuccess = () => {
      if (n.result <= AVATAR_MAX) return;
      const all = st.getAll() as IDBRequest<AvatarRec[]>;
      all.onsuccess = () => {
        for (const rec of all.result.sort((a, b) => a.at - b.at).slice(0, n.result - AVATAR_MAX)) { st.delete(rec.key); avatarRecs.delete(rec.key); }
      };
    };
  }).catch(() => {});
}
/** Logging out: nothing kept stays, and nothing still on its way is written afterwards, in any open window (each
 *  drops what it would still write when another one forgets). */
export const avatarPeers = globalThis.BroadcastChannel ? new BroadcastChannel('weft-avatars') : null;
if (avatarPeers) avatarPeers.onmessage = (e) => { if (e.data === 'forget') forgetAvatars(false); };
export function forgetAvatars(tell = true) {
  if (tell) avatarPeers?.postMessage('forget');
  avatarGen++;
  clearTimeout(avatarSaveTimer!);
  avatarSaveTimer = null;
  avatarsRead = null;
  avatarsDone = true;
  for (const key of avatarKeys) if (!mediaLoading.has(key)) mediaCache.delete(key); // a new login keeps them again
  for (let i = mediaQueue.length; i--;) if (mediaQueue[i]![3]) mediaQueue.splice(i, 1);
  quietQueued.clear();
  avatarImgs.clear();
  avatarRecs.clear();
  avatarDirty.clear();
  avatarKeys.clear();
  return avatarTx('readwrite', (st) => st.clear()).catch(() => {});
}
/** Kept pictures are decoded ahead in idle time, the most recently drawn first: an <img> of an already decoded url is
 *  complete at once, so Ctrl+K's results and a newly opened chat show their pictures in the first frame instead of
 *  empty circles. The Image objects are held so the decoded copies stay (about 16 KB each). */
export const AVATAR_WARM = 800;
/** So many before the inbox is first drawn (about what its first rows show): the rest would hold that back. */
const AVATAR_FIRST = 24;
export const avatarImgs = new Map<string, HTMLImageElement>(); // key -> decoded Image
export let warming = false;
export let warmAgain = false;
export function warmAvatars() {
  if (warming) return void (warmAgain = true);
  const gen = avatarGen;
  const todo = [...avatarRecs.values()].filter((r) => r.blob && !avatarImgs.has(r.key)).sort((a, b) => b.at - a.at).slice(0, Math.max(0, (S.view === 'main' ? AVATAR_WARM : AVATAR_FIRST) - avatarImgs.size)).map((r) => r.key);
  if (!todo.length) return;
  warming = true;
  const idle: (cb: (d: IdleDeadline) => void, o?: IdleRequestOptions) => unknown = globalThis.requestIdleCallback || ((fn: (d: IdleDeadline) => void) => setTimeout(() => fn({ timeRemaining: () => 8 } as IdleDeadline), 50));
  // A busy start gets no idle time: every 25 ms some are decoded for 12 ms anyway, so Ctrl+K soon after start (whose
  // results may be any chat) has them too. All at once would hold Ctrl+K back ~250 ms on a slow computer, and it
  // begins after the next frame, never holding the first one back.
  const step = (deadline: IdleDeadline) => {
    const until = deadline.didTimeout ? performance.now() + 12 : 0;
    while (todo.length && (deadline.timeRemaining() > 2 || performance.now() < until) && gen === avatarGen) {
      const key = todo.shift()!;
      if (!avatarRecs.get(key)?.blob) continue;
      if (!mediaCache.get(key)) {
        if (mediaLoading.has(key)) continue; // its fetch brings it
        mediaCache.set(key, avatarUrl(key));
      }
      const img = new Image();
      img.src = mediaCache.get(key)!;
      img.decode().catch(() => {});
      avatarImgs.set(key, img);
    }
    if (todo.length && gen === avatarGen) return void idle(step, { timeout: 25 });
    warming = false;
    if (warmAgain && gen === avatarGen) { warmAgain = false; warmAvatars(); }
  };
  requestAnimationFrame(() => idle(step, { timeout: 25 }));
}
/** Every sync may bring a new or changed picture (a new mxc): the prefetch runs again, at most once a minute. */
export let prefetchTimer: ReturnType<typeof setTimeout> | null = null;
export let prefetchAt = 0;
export function prefetchSoon() {
  if (prefetchTimer || S.offline) return;
  const wait = prefetchAt ? Math.max(2000, prefetchAt + 60e3 - Date.now()) : 2000;
  prefetchTimer = setTimeout(() => ((globalThis.requestIdleCallback || ((fn: () => void) => setTimeout(fn, 100))) as (cb: () => void, o?: IdleRequestOptions) => unknown)(() => {
    prefetchTimer = null;
    prefetchAt = Date.now();
    prefetchAvatars();
  }, { timeout: 5000 }), wait);
}
/** The pictures of every chat (the inbox rows, what Ctrl+K finds) and of the people in the open and the last opened
 *  chats are fetched quietly, so they are here the first time they show. */
export const quietQueued = new Set<string>();
export function prefetchAvatars() {
  if (!S.token || S.offline) return;
  const want = new Set<string | undefined>();
  for (const r of S.rooms.values()) {
    if (r.archiveOnly || !isChat(r)) continue;
    want.add(roomAvatar(r));
    for (const [mxc] of groupFaces(r)) want.add(mxc);
    // The senders of the messages this computer keeps: a group opened offline shows who wrote them.
    for (const ev of roomModel(r).messages.slice(-40)) if (ev.sender !== S.userId) want.add(r.members.get(ev.sender)?.avatar);
  }
  for (const id of [S.selected, ...opened().slice(0, 3)]) {
    const r = S.rooms.get(id as string);
    if (r && isChat(r)) for (const [, mem] of joinedPeople(r).slice(0, 60)) want.add(mem.avatar);
  }
  for (const mxc of want) {
    const key = `${mxc}|64`;
    mediaRetry(key);
    if (!mxc?.startsWith('mxc://') || mediaCache.has(key) || avatarKept(key) || quietQueued.has(key)) continue;
    avatarKeys.add(key);
    quietQueued.add(key);
    mediaQueue.push([key, mxc, 64, true]);
  }
  pumpMedia();
}

/** Re-render for new data, but never under a form being filled in. */
export function refresh() {
  // Not while an account login form is open: re-rendering would clear what is being typed.
  if (S.view === 'main' && S.panel !== 'link') render();
}

export function resetRoom() {
  S.roomId = null;
  S.events.clear();
  S.eduSent.clear();
  S.historyDone = false;
}

export function addEvent(ev: Ev) {
  if (ev.type === SEND_STATUS) {
    const id = ev.content?.['m.relates_to']?.event_id;
    if (id && /^@edupagebot:/.test(ev.sender) && ev.content.status === 'SUCCESS') S.eduSent.add(id);
    return;
  }
  if (ev.type === 'm.room.member') {
    if (ev.content?.displayname) S.names.set(ev.state_key as string, ev.content.displayname);
    return;
  }
  if (ev.type === 'm.room.redaction') { // e.g. the bridge taking back a „neodišla“ once EduPage shows the message after all
    S.events.delete((ev.redacts || ev.content?.redacts) as string);
    return;
  }
  if (ev.type !== 'm.room.message' || !ev.content?.body) return;
  const txn = ev.unsigned?.transaction_id;
  if (txn) { S.pending.delete(txn); retryEchoed(txn); eduOutDone(txn); eduSettled(txn, ev.event_id); }
  S.events.set(ev.event_id, ev);
}

export async function loadHistory(from: string | null) {
  const roomId = S.roomId as string;
  let token = from;
  try {
    while (token && roomId === S.roomId) {
      const data: HistoryPage = await call<HistoryPage>('GET', `/rooms/${q(roomId)}/messages?dir=b&limit=500&from=${q(token)}&filter=${q(JSON.stringify({ lazy_load_members: false }))}`);
      (data.chunk || []).forEach(addEvent);
      settleTies(S.events, (data.chunk || []).map((ev) => ev.event_id));
      (data.state || []).forEach(addEvent);
      token = data.end && data.chunk?.length ? data.end : null;
    }
    const members: Members = await call<Members>('GET', `/rooms/${q(roomId)}/joined_members`);
    for (const [id, m] of Object.entries(members.joined || {})) if (m.display_name) S.names.set(id, m.display_name);
    // First run: what is already here counts as read, only newer messages show as unread.
    if (!S.account[SEEN]) saveSeen({ _all: Date.now() });
  } catch {
    // history is a nicety; new messages keep coming through sync. The kept copy then keeps its older ones.
    S.eduPartial = true;
  }
  S.historyDone = true;
  keepSoon();
  refreshNews();
}


export const setMediaAwaited = (v: typeof mediaAwaited) => (mediaAwaited = v);

export const setRenderEpoch = (v: typeof renderEpoch) => (renderEpoch = v);
