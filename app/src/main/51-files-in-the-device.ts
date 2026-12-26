import type { Ev } from '../types.ts';
import { ARCHIVE_URL, S, archiveMedia, carouselOf, eduParts, keepable, kept, keptLoad, kvDo, mediaPath, refresh, renderPanelSoon } from './all.ts';
// ------------------------------------------------------------------ files in the device
// The photos, videos, voice messages and attachments of the messages the device keeps (main/03-offline.ts) are kept on
// it too, in the cache `weft-files-v1`, each under the path Weft asks asus for it: the picture a bubble shows and the
// whole file the viewer, the player or a download takes. keepAllFiles takes them in the background after the chats'
// history, only from asus (the homeserver and the archive: a file asus has not, like a Discord attachment never opened,
// is never asked for, so no network is); fileGet reads the copy before asus, so an old photo opens without the server,
// offline too. Per device (localStorage ep_files): on by itself only in the desktop app of the account the archive
// answers (the server's owner; an invited person's Weft.exe takes nothing unasked), elsewhere once Settings → Správy
// turns it on; turning it off deletes the copy.

const FILES = 'weft-files-v1';
/** kv of weft-offline: chat id → kept.whole's value when every file of its kept messages was on the device. */
const FILES_DONE = 'files-whole';

/** What Settings → Správy says: the chats whose files are all here, a pass running, the device full, and how many files
 *  asus did not give in the last pass (asked again in the next one). */
export const files = { done: new Map<string, number>(), running: false, full: false, missed: 0 };
/** The device's choice; without one, on in the desktop app of the account the archive answers: its imports stamp
 *  (kept.imports) stays with the device's copies, so it is known offline too. */
export const filesOn = () => (localStorage.getItem('ep_files') ?? (window.desktop && kept.imports !== undefined ? '1' : '0')) === '1';

let store: Promise<Cache> | null = null;
const filesStore = () => store ||= caches.open(FILES);
/** The device's copy of a file, by the path it is asked for (mediaPath); nothing when it keeps none. */
export const keptFile = async (path: string): Promise<Response | undefined> => {
  if (window.desktop && localStorage.getItem('ep_files') === null) await keptLoad(); // the stamp is read a moment after the start
  return filesOn() && globalThis.caches ? filesStore().then((c) => c.match(path, { ignoreVary: true })).catch(() => undefined) : undefined;
};
/** A message's file: the device's copy, else from asus. */
export const fileGet = async (path: string) => (await keptFile(path)) || fetch(path, { headers: { Authorization: `Bearer ${S.token}` } });

/** The paths a message's files are asked for by: what its bubble draws (main/24-open-chat.ts) and what the viewer, the
 *  player and a download take. Only files asus has. */
export function filesOf(ev: Ev): string[] {
  if (ev.pending) return [];
  const out: string[] = [];
  const want = (url: unknown, ...sizes: number[]) => {
    if (typeof url === 'string' && (url.startsWith('mxc://') || ARCHIVE_URL.test(url))) for (const size of sizes) out.push(mediaPath(url, size));
  };
  const shown = archiveMedia(ev);
  for (const f of ev.archiveFiles || []) {
    if (f?.here !== true) continue; // not on asus: asking would send the archive to the network for it
    const picture = shown.find((x) => x.file === f);
    if (picture) want(picture.content.url, f.mime === 'image/gif' ? 0 : 480, 0);
    else out.push(`/_archive/media/${f.id}`);
  }
  // an edit carries the message as it is now (a shared reel's video comes so)
  for (const c of [ev.content, ev.content?.['m.new_content']]) {
    if (!c || typeof c !== 'object') continue;
    if (ev.type === 'm.sticker' || c.msgtype === 'm.image') want(c.url, c.info?.mimetype === 'image/gif' ? 0 : 480, 0);
    else if (c.msgtype === 'm.video') { want(c.url, 0); want(c.info?.thumbnail_url, 480); }
    else if (c.msgtype === 'm.audio' || c.msgtype === 'm.file') want(c.url, 0);
    for (const it of carouselOf(ev, c)) {
      if (it.content.msgtype === 'm.video') { want(it.content.url, 0); want(it.content.info?.thumbnail_url, 96); }
      else want(it.content.url, 96, 0);
    }
  }
  return out;
}
/** An EduPage notice's files the bridge has already copied to the homeserver. */
const eduPaths = (ev: Ev) => eduParts(ev).files.flatMap((f) => (typeof f?.url === 'string' && f.url.startsWith('mxc://') ? [mediaPath(f.url)] : []));

let marks: Promise<void> | null = null;
const marksLoad = () => marks ||= ((at) => kvDo<Record<string, number> | undefined>('readonly', (st) => st.get(FILES_DONE))
  .then((m) => { if (at === epoch) files.done = new Map(Object.entries(m || {})); }, () => {}))(epoch); // not after they were dropped
let dirty = 0, savedAt = 0;
/** Writes the marks: at once (`now`), else after 25 changes or 20 s. */
async function marksSave(now = false) {
  if (!dirty || (!now && dirty < 25 && Date.now() - savedAt < 20e3)) return;
  dirty = 0;
  savedAt = Date.now();
  await kvDo('readwrite', (st) => st.put(Object.fromEntries(files.done), FILES_DONE)).catch(() => {});
}
/** Raised when the marks are dropped: a pass that runs marks nothing more. */
let epoch = 0;
/** No chat counts as having its files any more: an import brought old messages (main/03-offline.ts importsSeen), so
 *  every chat is looked through again. `gone`: the files go too (signing out, or the copy turned off). */
export function filesForget(gone = false) {
  epoch++;
  files.done.clear();
  marks = Promise.resolve();
  dirty = 0;
  if (gone) { store = null; globalThis.caches?.delete(FILES).catch(() => {}); }
  return kvDo('readwrite', (st) => st.delete(FILES_DONE)).catch(() => {});
}
/** Settings → Správy: the copy on or off on this device. Off deletes it. */
export function setFilesOn(on: boolean) {
  localStorage.setItem('ep_files', on ? '1' : '0');
  files.full = false;
  if (on) keepAllFiles(); else filesForget(true);
  refresh();
}
/** How many chats have every file of their kept messages on the device, of how many it keeps. */
export function filesCount() {
  if (!marks) marksLoad().then(() => { if (S.panel === 'settings') renderPanelSoon(); }); // read once: Settings is drawn again with them
  let done = 0, all = 0;
  for (const r of S.rooms.values()) {
    if (!keepable(r)) continue;
    all++;
    const whole = kept.whole.get(r.id);
    if (whole !== undefined && files.done.get(r.id) === whole) done++;
  }
  return { done, all };
}

/** Paths asus answered 404, 410 or 415 for: it has no such file; not asked again while Weft runs. */
const none = new Set<string>();
let pass: Promise<void> = Promise.resolve();
/** Takes the files of every chat the device keeps, newest chat first; after the pass that runs now, if one does. A
 *  chat is looked through again only when its copy changed. */
export const keepAllFiles = () => (pass = pass.then(takeAll, takeAll));
/** The files of a chat's copy. The copy itself (tens of MB in a long chat) is let go before they are downloaded. */
const keptFiles = async (id: string) => new Set(((await kvDo<Ev[] | undefined>('readonly', (st) => st.get(`hist:${id}`)).catch(() => undefined)) || []).flatMap(filesOf));
async function takeAll() {
  if (!filesOn() || !globalThis.caches || !S.token || S.offline) return;
  if ((navigator as { connection?: { type?: string } }).connection?.type === 'cellular') return; // a phone's data
  const token = S.token, at = epoch;
  await marksLoad();
  if (at !== epoch) return;
  const cache = await filesStore();
  const stop = () => S.offline || S.token !== token || at !== epoch || files.full || !filesOn();
  Object.assign(files, { running: true, full: false, missed: 0 });
  if (S.panel === 'settings') renderPanelSoon();
  try {
    const rooms = [...S.rooms.values()].filter(keepable).sort((a, b) => (kept.whole.get(b.id) ?? 0) - (kept.whole.get(a.id) ?? 0));
    for (const r of rooms) {
      if (stop()) return;
      const upTo = kept.whole.get(r.id);
      if (upTo !== undefined && files.done.get(r.id) === upTo) continue;
      const all = await take(cache, await keptFiles(r.id), token, stop);
      if (all === null) return;
      // only a chat held whole is marked, and only if no message came into its copy meanwhile
      if (all && upTo !== undefined && kept.whole.get(r.id) === upTo && at === epoch) {
        files.done.set(r.id, upTo);
        dirty++;
        await marksSave();
      }
    }
    await take(cache, new Set([...S.events.values()].flatMap(eduPaths)), token, stop);
  } finally {
    files.running = false;
    if (at === epoch) await marksSave(true);
    if (S.panel === 'settings') renderPanelSoon();
  }
}
/** Takes the files the device lacks, one after another. true: all are here, or asus has none such; false: some did not
 *  come (the next pass asks again); null: stopped (offline, signed out, the device full, asus not answering). */
async function take(cache: Cache, paths: Set<string>, token: string, stop: () => boolean): Promise<boolean | null> {
  let all = true, down = 0;
  for (const path of paths) {
    if (stop()) return null;
    if (none.has(path) || await cache.match(path, { ignoreVary: true }).catch(() => undefined)) continue;
    let res: Response;
    try {
      // no-store: not into the browser's own cache as well, and sw.js keeps no second copy of it
      res = await fetch(path, { cache: 'no-store', headers: { Authorization: `Bearer ${token}` } });
    } catch {
      all = false;
      files.missed++;
      if (++down >= 5) return null; // asus does not answer: the next pass goes on from here
      continue;
    }
    down = 0;
    // gone, or a picture the archive can make no thumbnail of (415): asus has no such file, and will not have it
    if (res.status === 404 || res.status === 410 || res.status === 415) { none.add(path); continue; }
    if (res.status === 401) return null;
    try {
      if (!res.ok) throw new Error(String(res.status));
      await cache.put(path, res);
    } catch (err) {
      if ((err as DOMException | null)?.name === 'QuotaExceededError') { files.full = true; return null; }
      all = false;
      files.missed++;
      // a service of asus is starting again (Caddy's 502–504): a breath, so a pass does not run through every file meanwhile
      if (res.status >= 502 && res.status <= 504) await new Promise((done) => setTimeout(done, 2000));
    }
  }
  return all;
}
