// Weft opens without the server: its own files come from the network while asus answers and from this
// cache when it does not, and photos stay here once seen. The messages themselves are kept by app.js, and with
// them every file of theirs on a device that keeps those (main/51-files-in-the-device.ts).
import { patched } from './release-patch.ts';
// The worker's own globals, only what it uses (the DOM library has no service worker; WebWorker's clashes with it).
type ExtendableEvent = Event & { waitUntil(p: Promise<unknown>): void };
type FetchEvent = ExtendableEvent & { request: Request; respondWith(r: Response | Promise<Response>): void };
type NotificationEvent = ExtendableEvent & { notification: Notification };
type WindowClient = { url: string; focus(): Promise<WindowClient | null>; postMessage(message: unknown): void };
type WorkerEvents = { install: ExtendableEvent; activate: ExtendableEvent; fetch: FetchEvent; push: ExtendableEvent; notificationclick: NotificationEvent };
declare const self: {
  addEventListener<K extends keyof WorkerEvents>(type: K, listener: (e: WorkerEvents[K]) => void): void;
  skipWaiting(): Promise<void>;
  registration: ServiceWorkerRegistration;
  clients: {
    claim(): Promise<void>;
    matchAll(options: { type: 'window'; includeUncontrolled: boolean }): Promise<WindowClient[]>;
    openWindow(url: string): Promise<WindowClient | null>;
  };
};

const RELEASE = ''; // filled by tools/build-app.ts
const RELEASE_FILES: string[] = []; // filled by tools/build-app.ts
const SHELL = RELEASE ? `weft-shell-${RELEASE}` : 'weft-shell-v2';
const MEDIA = 'weft-media-v1';
const MEDIA_MAX = 3000; // photos and thumbnails; the oldest go first
const MEDIA_FILE_MAX = 8e6; // larger downloads (videos) are not kept
const WAIT = 4000; // a sleeping asus never answers: after this the cached copy opens
let downUntil = 0;
const FILES: string[] = []; // filled by tools/build-app.ts: the root's copies, for a worker without a release

self.addEventListener('install', (e) => {
  self.skipWaiting();
  e.waitUntil(byDifference(RELEASE).then(async (done) => {
    if (done) return;
    const shell = await caches.open(SHELL);
    await Promise.all((RELEASE ? RELEASE_FILES : FILES).map((f) => shell.add(f)));
    if (RELEASE) await shell.add('/'); // last: a release with it is whole (main/47 prepare waits for it)
  }));
});

const shellOf = (id: string) => `weft-shell-${id}`;
/** The releases this device has, the newest first. */
const releases = async () => (await caches.keys()).flatMap((k) => /^weft-shell-([a-f0-9]{20})$/.exec(k)?.[1] ?? []).reverse();

const making = new Map<string, Promise<boolean>>();
/** Makes release `id` from one the device has and what differs (release-patch.ts): a few kB instead of all of it. Says
 *  whether the device has it whole now. */
function byDifference(id: string) {
  if (!id) return Promise.resolve(false);
  let made = making.get(id);
  if (!made) {
    making.set(id, made = make(id).catch(() => false));
    void made.then((done) => { if (!done) setTimeout(() => making.delete(id), 30000); }); // the release's other files do not ask again at once
  }
  return made;
}
async function make(id: string) {
  const shell = await caches.open(shellOf(id));
  if (await shell.match('/')) { // whole; its `/` may be the page of a later release that was taken back
    const own = await shell.match(`/releases/${id}/index.html`);
    if (own) await shell.put('/', own);
    return true;
  }
  for (const old of (await releases()).filter((x) => x !== id).slice(0, 2)) {
    const had = await caches.open(shellOf(old));
    try {
      const got = await fetch(`/releases/patches/${id}/${old}.bin`, { cache: 'no-store', signal: AbortSignal.timeout(WAIT) });
      const files = await patched(new Uint8Array(await got.arrayBuffer()), old, id, async (path) => {
        const kept = await had.match(`/releases/${old}/${path}`);
        if (!kept) throw new Error(`no ${path}`);
        return new Uint8Array(await kept.arrayBuffer());
      });
      const put = (path: string, f: (typeof files)[number]) => shell.put(path, new Response(f.bytes as BlobPart, { headers: { 'Content-Type': f.type } }));
      await Promise.all(files.map((f) => put(`/releases/${id}/${f.path}`, f)));
      await put('/', files.find((f) => f.path === 'index.html')!);
      return true;
    } catch { /* an older release may still fit; else all of it is downloaded */ }
  }
  return false;
}

self.addEventListener('activate', (e) => {
  e.waitUntil(Promise.all([self.clients.claim(), dropOld()]));
});

/** Two releases before this one stay, for windows still open on them and for the next difference, and any a window
 *  names in its address; asus has the rest. */
async function dropOld() {
  if (!RELEASE) return;
  const open = (await self.clients.matchAll({ type: 'window', includeUncontrolled: true })).map((w) => /\/releases\/([a-f0-9]{20})\//.exec(w.url)?.[1]);
  for (const id of (await releases()).filter((x) => x !== RELEASE).slice(2)) if (!open.includes(id)) await caches.delete(shellOf(id));
}

self.addEventListener('fetch', (e) => {
  const req = e.request;
  const url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== location.origin) return;
  if (url.pathname.startsWith('/_matrix/client/v1/media/')) {
    // app.js taking every file of the kept chats into its own cache (main/51-files-in-the-device.ts): no second copy here
    if (req.cache === 'no-store') return;
    return e.respondWith(media(req));
  }
  // The API, bridges and archive are live data: app.js keeps its own copy of what it needs.
  if (url.pathname.startsWith('/_') || url.pathname === '/sw.js' || url.pathname === '/release.json') return;
  e.respondWith(shell(req));
});

/** Network first, so a deploy shows at once; the cache when the network fails or is too slow. */
async function shell(req: Request) {
  const path = new URL(req.url).pathname;
  const pinned = /^\/releases\/([a-f0-9]{20})\//.exec(path);
  const cache = await caches.open(pinned ? shellOf(pinned[1]!) : SHELL);
  if (pinned) {
    const hit = await cache.match(req.url) ?? (await byDifference(pinned[1]!) ? await cache.match(req.url) : undefined);
    if (hit) return hit;
  }
  // Fresh URL keys avoid serializing fetch-event Request headers, which crashes Electron 44.
  const key = req.mode === 'navigate' && (path === '/' || path === '/index.html') ? '/' : req.url;
  const stop = new AbortController();
  const net = fetch(req, { signal: stop.signal }).then((res) => {
    if (res.ok && res.type === 'basic') cache.put(key, res.clone());
    return res;
  });
  const late = new Promise<null>((resolve) => setTimeout(() => resolve(null), Date.now() < downUntil ? 300 : WAIT));
  const first = await Promise.race([net.catch(() => null), late]);
  if (first) { downUntil = 0; return first; }
  downUntil = Date.now() + 15000; // the page's other files do not wait the full time again
  const cached = await cache.match(key, { ignoreSearch: req.mode === 'navigate' });
  if (!cached) return net;
  stop.abort(); // a hanging request would hold one of the few connections the page has
  return cached;
}

/** Media is content-addressed: once seen it never changes. Profile pictures (64 px thumbnails) are kept by app.js. */
async function media(req: Request) {
  const url = new URL(req.url);
  if (url.searchParams.get('width') === '64') return fetch(req, { signal: AbortSignal.timeout(60000) });
  const cache = await caches.open(MEDIA);
  const hit = await cache.match(req.url);
  if (hit) return hit;
  const res = await fetch(req, { signal: AbortSignal.timeout(60000) });
  const size = Number(res.headers.get('content-length') || 0);
  // asus sends thumbnails chunked, with no length; they are small, so they are kept too.
  if (res.ok && (size ? size <= MEDIA_FILE_MAX : url.pathname.includes('/thumbnail/'))) cache.put(req.url, res.clone()).then(() => trim(cache));
  return res;
}

let trimming: Promise<void> | null = null;
function trim(cache: Cache) {
  trimming ||= cache.keys().then(async (keys) => {
    for (const k of keys.slice(0, Math.max(0, keys.length - MEDIA_MAX))) await cache.delete(k);
  }).finally(() => { trimming = null; });
}

// Web Push from the Gmail bridge: a one-time code came for an account set to „okno a notifikácia“. The push carries
// nothing, so the code never passes through the push service; opening Weft shows it. Tag "weft-code" is the one
// app.js uses too, so a device that gets both shows one, and app.js closes it once the code is closed or expired.
self.addEventListener('push', (e) => {
  e.waitUntil(pushTexts().then((t) => self.registration.showNotification(t.title, { body: t.body, tag: 'weft-code', renotify: true, icon: '/icon.svg' } as NotificationOptions)));
});

// A calendar reminder (app.js calNotify) names its event: the window it focuses opens it, a new one gets it in its address.
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const event = e.notification.data?.calendar;
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true })
    .then((list): Promise<unknown> => (list[0] ? list[0].focus().then((client) => { if (event) client?.postMessage({ calendar: event }); })
      : self.clients.openWindow(event ? `/?event=${encodeURIComponent(event)}` : '/'))));
});

async function pushTexts(): Promise<{ title: string; body: string }> {
  try {
    const saved = await (await caches.open('weft-prefs')).match('/push-texts');
    if (saved) return await saved.json();
  } catch { /* the default below */ }
  return { title: 'Prišiel overovací kód', body: 'Otvor Weft, kód je v jeho okne.' };
}

export {}; // a module, so its names stay its own
