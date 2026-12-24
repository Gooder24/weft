import { T } from '../i18n.ts';
import { BEACON_INFO } from '../location.ts';
import type { KeptPage } from '../keep-worker.ts';
import type { ArchiveChat } from './05-sync.ts';
import type { CallError, Content, Ev, Login, Logins, Member, Obj, Room } from '../types.ts';
import { pause, renderSoon, roomModel, inboxLate, saveSeen, INBOX, SEEN, accountPending, accountSending, preview, S, accountOut, call, deviceSearchForget, deviceSearchRoom, deviceSearchStart, eduOutShow, failLocal, feed, flushEdu, filesForget, flushCal, forgetAvatars, h, heldReply, historyPage, keepAllFiles, loadCalendar, mediaCache, newStashId, prefetchSoon, pumpMedia, putAccount, q, refresh, refreshNews, resumeFrom, roomState, syncedTo, takeArchiveChats, refreshLinks, refreshLogins, render, roomCut, roomOf, seenLabel, sendAgain, sendReceipt, stashDo, talkOf, timelineOf, olderOnly, atKeys, renderPanelSoon, renderOwn } from './all.ts';
// ------------------------------------------------------------------ offline
// Weft works without the server. sw.js keeps the app's own files and the photos already seen; the last state
// of the inbox is kept here in IndexedDB, so the window opens and reads offline. Messages written meanwhile
// wait in ep_outbox and account changes (archive, read, settings) in ep_account_out; both go out as soon as
// sync answers again. Every message of a chat Weft ever loaded (scrolled up to) is kept too, in hist:<room id>:
// offline, scrolling up in the chat reads them back (readKeptHistory) instead of asking asus. Online, keepAllHistory
// pages every chat back to its start in the background (the old chats only the archive has and mail threads too), so
// a chat never scrolled is there offline whole as well; and a chat the device holds whole reads its older messages
// from that copy online too (keptReaches, readKept), so scrolling up asks asus only for what is older than the copy.
// The files of those messages (photos, videos, voice messages, attachments) are kept by main/51-files-in-the-device.ts.

if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});

/** The copy of a room that keepNow() writes and hydrate() reads back: the chat's state and its newest 80 messages
 *  (the older ones are in hist:<id>, read when the chat is scrolled up offline). */
export interface SnapRoom {
  id: string; app: string | null; created: number; bridgeName?: string; server?: string; serverId?: string; archiveOnly: boolean;
  readAt: number; readTo?: number; readId?: string; unread: number; state: Map<string, Content>; members: Map<string, Member>; receipts: Map<string, string>;
  receiptAt: Map<string, number>; events: Ev[]; bridgebot: string; sent: [string, Sent][]; talk: number[] | null;
  /** Where the homeserver's older messages go on below `events`, and the newest message sync had brought. */
  prev?: string | null; tip?: string;
}
/** A bridge's word about one of Karchi's messages, as Room.sent keeps it (main/06-bridged-chats.ts sendStatusIn). */
export type Sent = Room['sent'] extends Map<string, infer V> ? V : never;
/** The kept copy of what Weft showed (keepNow writes it, hydrate reads it, readSnapshot gives it back). */
export interface Snapshot {
  user: string | null; at: number; account: Record<string, Obj | undefined>; logins: Login[]; links: Record<string, Logins>;
  roomId: string | null; edu: Ev[]; eduSent: string[]; names: Map<string, string>; rooms: SnapRoom[];
  /** The sync answer the copy holds everything up to, and when a whole sync last came (main/05-sync.ts resumeFrom). */
  since?: string; fullAt?: number;
}
/** A text message waiting in the outbox (ep_outbox): it keeps its transaction id, so sending it again never doubles it. */
export interface Queued { txn: string; room: string; at: number; content: Content }

/** Asus did not answer at all (no network, asleep, a bridge down behind Caddy), as opposed to refusing. */
export const isNetErr = (err: unknown) => !(err as CallError | null | undefined)?.status || (err as CallError).status! >= 500;

export function goOffline(since: number = Date.now()) {
  if (S.offline) return;
  S.offline = true;
  S.offlineSince = since;
  // Who was typing is not known after a gap: the homeserver resends typing only when it changes.
  for (const r of S.rooms.values()) if (r.typing?.length) { r.typing = []; r.version++; }
  refresh();
}
addEventListener('offline', () => S.token && goOffline());

export function offlineBanner() {
  const text = S.offlineSince ? T`Offline od ${seenLabel(S.offlineSince)}. Čo napíšeš, odíde, keď bude sieť.` : T('Offline. Čo napíšeš, odíde, keď bude sieť.');
  return h('div', { class: 'banner offline' }, h('span', {}, text));
}

// ---- what Karchi read or archived after the copy was last written
// The copy is up to 15 s behind (keepSoon), so a window closed right after he read a chat opened with it unread again.
// Both are noted at once in localStorage, laid over the copy at the next start (hydrate) and forgotten once a newer copy
// holds them; a read whose receipt never left (closed or offline meanwhile) goes out after the next first sync.
interface SinceCopy { reads: Record<string, { ev: string; at: number; sent?: boolean }>; account: Record<string, { at: number; content: Obj }> }
const sinceKey = () => `ep_since_copy:${S.userId}`;
const sinceCopy = (): SinceCopy => ({ reads: {}, account: {}, ...readJson<Partial<SinceCopy>>(sinceKey(), {}) });
function sinceSave(it: SinceCopy) {
  try {
    if (Object.keys(it.reads).length || Object.keys(it.account).length) localStorage.setItem(sinceKey(), JSON.stringify(it));
    else localStorage.removeItem(sinceKey());
  } catch { /* no room: the copy alone, as late as it is */ }
}
/** Karchi read the room up to this event; `sent` once the server took the receipt. */
export function noteRead(room: string, ev: string, sent = false) {
  const it = sinceCopy();
  if (sent && it.reads[room]?.ev !== ev) return;
  it.reads[room] = sent ? { ...it.reads[room]!, sent } : { ev, at: Date.now() };
  sinceSave(it);
}
/** Account data that says what is read or archived (the inbox state, EduPage's seen threads) changed here. */
export function noteAccount(type: string) {
  const it = sinceCopy();
  it.account[type] = { at: Date.now(), content: S.account[type] as Obj };
  sinceSave(it);
}
/** The copy written now holds what was noted up to `at`. */
function sinceKept(at: number) {
  const it = sinceCopy();
  for (const [id, x] of Object.entries(it.reads)) if (x.at <= at && (x.sent || at - x.at > 7 * 864e5)) delete it.reads[id];
  for (const [type, x] of Object.entries(it.account)) if (x.at <= at) delete it.account[type];
  sinceSave(it);
}
/** After the first sync: reads whose receipt never left go out, unless the server already knows a later one. */
function resumeReads() {
  for (const [id, x] of Object.entries(sinceCopy().reads)) {
    const r = S.rooms.get(id);
    if (x.sent || !r || S.readLater?.has(id)) continue;
    const known = r.receipts.get(S.userId!), to = r.events.get(x.ev)?.origin_server_ts;
    // Only a receipt the server told of counts: hydrate sets the noted one without a time (a chat may have none yet).
    if (r.receiptAt.has(S.userId!) && (known === x.ev || (r.receiptAt.get(S.userId!) || 0) >= x.at || (to && (r.events.get(known!)?.origin_server_ts || 0) >= to))) { noteRead(id, x.ev, true); continue; }
    (S.readLater ||= new Map<string, string>()).set(id, x.ev);
    // Nothing came after it: the chat is read here at once, not only when the receipt comes back.
    if (to && ![...r.events.values()].some((ev) => ev.sender !== S.userId && ev.origin_server_ts > to)) { r.unread = 0; r.readAt = Math.max(r.readAt, x.at); r.readTo = Math.max(r.readTo, to); r.version++; }
  }
}
// Closed while a change waited for its debounce or the server's answer: it goes out after the next first sync, laid over
// what the server has by then, chat by chat, so what another device changed meanwhile stays.
interface Late { inbox: typeof inboxLate; seen?: Record<string, number> }
const lateKey = () => `ep_late:${S.userId}`;
addEventListener('pagehide', () => {
  if (!S.userId) return;
  const seen = S.account[SEEN] && (accountPending.has(SEEN) || accountSending.has(SEEN)) ? S.account[SEEN] as Record<string, number> : lateSeen;
  try {
    if (inboxLate.length || seen) localStorage.setItem(lateKey(), JSON.stringify({ inbox: inboxLate, ...(seen ? { seen } : {}) } satisfies Late));
    else localStorage.removeItem(lateKey());
  } catch { /* no room */ }
});
let lateSeen: Record<string, number> | undefined;
/** With the copy drawn: what the window before left, for the first sync (applySync sends previewPatches). */
function takeLate() {
  const it = readJson<Partial<Late>>(lateKey(), {});
  if (it.inbox?.length) {
    inboxLate.unshift(...it.inbox);
    (S.previewPatches ||= []).unshift(...it.inbox);
    (S.previewOut ||= new Map<string, unknown>()).set(INBOX, S.account[INBOX]);
  }
  lateSeen = it.seen;
}
/** At the first sync, before it is drawn: reads, and EduPage threads seen, that never reached the server. */
export function resumeLate() {
  resumeReads();
  const server = (S.account[SEEN] || {}) as Record<string, number>;
  const more = Object.entries(lateSeen || {}).filter(([id, ts]) => ts > (server[id] || 0));
  lateSeen = undefined;
  if (more.length) saveSeen({ ...server, ...Object.fromEntries(more) });
}

/** A start online draws the inbox from the copy seconds before asus says what Karchi read since, also on his phone: an
 *  unread chat of the copy waits for that answer (Karchi, 2026-12-17: „vždy keď nanovo launchne weft tak sa zobrazí
 *  nejaké recent seen správy“). Offline, or when asus takes longer than this, the copy is all there is and shows. */
const COPY_WAIT = 15000;
let copyShown = 0;
export const copyUnsure = () => preview() && Date.now() - copyShown < COPY_WAIT;

export function flushAll() {
  resumeReads();
  for (const [room, ev] of S.readLater || []) {
    const r = S.rooms.get(room);
    if (r && r.readCheck !== `${ev} ${roomCut(r)}`) sendReceipt(r, ev);
  }
  S.readLater = null;
  for (const [type, content] of Object.entries(accountOut())) putAccount(type, content as Obj).catch(() => {});
  flushOut();
  flushEdu();
  flushCal();
}

export function reconnected() {
  S.offlineSince = null;
  for (const r of S.rooms.values()) {
    r.histRead = false;
    if (r.keptDone) { r.historyDone = r.keptDone = false; r.version++; } // only the kept copy was read: asus has more
  }
  for (const key of S.mediaMissed || []) mediaCache.delete(key);
  S.mediaMissed = null;
  if (S.homeSynced) prefetchSoon(); // put off while offline
  pumpMedia(); // prefetches wait while offline
  flushAll();
  if (S.panel === 'calendar' || !S.selected) loadCalendar();
  feed.load();
  if (S.bootedOffline) { S.bootedOffline = false; refreshLogins().then(refresh); }
  refreshLinks().then(renderSoon);
}

export let kvDb: Promise<IDBDatabase> | null = null;
/** One transaction on the offline store (`kv`): `fn` makes its request, the result comes once the transaction is done. */
export function kvDo<T>(mode: IDBTransactionMode, fn: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  kvDb ||= new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open('weft-offline', 1);
    req.onupgradeneeded = () => req.result.createObjectStore('kv');
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return kvDb.then((db) => new Promise<T>((resolve, reject) => {
    const tx = db.transaction('kv', mode);
    const req = fn(tx.objectStore('kv'));
    tx.oncomplete = () => resolve(req.result);
    tx.onerror = tx.onabort = () => reject(tx.error);
  }));
}
// The copy lies in the store in pieces, so what did not change is not written again: `snap-head` (who, when, how far
// sync was; written last), `snap-account`, `snap-edu` and a `snap:<id>` for each room. `snapshot` was the whole copy in
// one piece until 2026-12-24; now only when it was written, for no user, so a window of an older release leaves it be.
const SNAP_ROOMS = () => IDBKeyRange.bound('snap:', 'snap:\uffff');
type SnapHead = Omit<Snapshot, 'rooms' | 'edu' | 'names' | 'account'> & { rooms: string[] };
export async function readSnapshot(): Promise<Snapshot | null | undefined> {
  try {
    let head: SnapHead | undefined, old: Snapshot | undefined, account: Snapshot['account'] | undefined, edu: Pick<Snapshot, 'edu' | 'names'> | undefined;
    const rooms: SnapRoom[] = [];
    await kvDo('readonly', (st) => {
      const a = st.get('snap-head'), b = st.get('snap-account'), c = st.get('snap-edu'), d = st.get('snapshot');
      a.onsuccess = () => {
        head = a.result;
        // A few chats at a time, as unpacking them all at once held the window for a second; all asked for at once, so
        // no lot waits for the one before it to come.
        const keys = (head?.rooms || []).map((id) => `snap:${id}`).sort();
        for (let i = 0; i < keys.length; i += 12) {
          const some = st.getAll(IDBKeyRange.bound(keys[i], keys[Math.min(i + 11, keys.length - 1)])) as IDBRequest<SnapRoom[]>;
          some.onsuccess = () => { rooms.push(...some.result); };
        }
      };
      d.onsuccess = () => { old = d.result; };
      b.onsuccess = () => { account = b.result; };
      c.onsuccess = () => { edu = c.result; };
      return a;
    });
    if (!head) return old?.user ? old : undefined;
    const ids = new Set((head as SnapHead).rooms);
    return { ...(head as SnapHead), account: account || {}, edu: edu?.edu || [], names: edu?.names || new Map(), rooms: rooms.filter((r) => ids.has(r.id)) };
  } catch { return null; }
}
export function forgetSnapshot() {
  globalThis.caches?.delete('weft-media-v1');
  keepWorkerEnd();
  snapKept.clear();
  snapParts = [];
  keptRead = null;
  keptLife++;
  deviceSearchForget();
  Object.assign(kept, { ready: false, whole: new Map(), tips: new Map(), imports: undefined, full: false });
  return Promise.all([forgetAvatars(), filesForget(true), kvDo('readwrite', (st) => st.clear()).catch(() => {})]);
}

export let keepTimer: ReturnType<typeof setTimeout> | null = null;
/** The copy is rewritten at most every 15 s and only from live data, never from itself. With a moment of its own,
 *  but within 5 s also when none comes: a window nobody sees (the display off) gets no idle time, and the copies
 *  are taken while Karchi is away. */
export function keepSoon() {
  if (keepTimer) return;
  keepTimer = setTimeout(() => { keepTimer = null; (globalThis.requestIdleCallback || setTimeout)(keepNow, { timeout: 5000 }); }, 15000);
}

/** What the kept copy holds: the version of each room, and what its account and EduPage pieces were made from. */
const snapKept = new Map<string, string>();
let snapParts: unknown[][] = [];
/** When this window wrote the copy last (SnapHead.at). */
let snapAt = 0;
let keeping = false;
const same = (a: unknown[] | undefined, b: unknown[]) => !!a && a.length === b.length && a.every((x, i) => x === b[i]);
export async function keepNow() {
  if (!S.token || S.offline || S.eduKept || !S.historyDone || keeping) return;
  keeping = true;
  try { await keepPieces(); } catch { /* no room on the device, or signed out meanwhile: the copy before stays */ } finally { keeping = false; }
  histAll ||= keepAllHistory().catch(() => {}).then(keepAllFiles).catch(() => {}).then(() => new Promise((done) => setTimeout(done, 3600e3))).then(() => { histAll = null; });
}
async function keepPieces() {
  const life = keptLife, user = S.userId, at = Date.now();
  const { since, fullAt } = syncedTo(); // before the rooms are read: one that changes meanwhile comes again after it
  const write = (key: string, value: unknown) => { if (life !== keptLife || S.userId !== user) throw new Error('signed out'); return kvDo('readwrite', (st) => st.put(value, key)); };
  // Another window of Weft wrote the copy meanwhile, maybe from an older state: what this one wrote may be gone.
  if ((await kvDo<SnapHead | undefined>('readonly', (st) => st.get('snap-head')))?.at !== snapAt) { snapKept.clear(); snapParts = []; }
  const ids: string[] = [];
  let busy = performance.now();
  for (const r of [...S.rooms.values()]) {
    if (r.archiveOnly) continue; // old chats only in the archive (thousands) come back from asus
    ids.push(r.id);
    const version = `${r.version}|${r.unread}|${r.readAt}|${r.readTo}`;
    if (snapKept.get(r.id) === version) continue;
    if (performance.now() - busy > 6) { await new Promise((done) => setTimeout(done)); busy = performance.now(); } // the keys and the screen go between
    const chat = !!r.app && !r.space && !r.statusRoom;
    const { events, prev } = snapEvents(r);
    if (chat && r.events.size > 80 && histDue(r)) void keepHistory(r.id, loadedOf(r), r.sent, life);
    const has = new Set(events.map((ev) => ev.event_id));
    await write(`snap:${r.id}`, { id: r.id, app: r.app, created: r.created, bridgeName: r.bridgeName, server: r.server, serverId: r.serverId, archiveOnly: false,
      readAt: r.readAt, readTo: r.readTo, readId: r.readId, unread: r.unread, state: r.state, members: r.members, receipts: r.receipts, receiptAt: r.receiptAt, events, prev, tip: r.tip,
      bridgebot: r.bridgebot, sent: [...r.sent].filter(([id]) => has.has(id)), talk: talkOf(r) } satisfies SnapRoom);
    snapKept.set(r.id, version);
  }
  const account = Object.entries(S.account).flat();
  if (!same(snapParts[0], account)) { await write('snap-account', S.account); snapParts[0] = account; }
  const edu = [S.events, S.events.ver, S.names.ver, S.eduPartial];
  if (!same(snapParts[1], edu)) {
    let list: Ev[] = [...S.events.values()];
    if (S.eduPartial) { const have = new Set(list.map((ev) => ev.event_id)); list = [...((await kvDo('readonly', (st) => st.get('snap-edu') as IDBRequest<Pick<Snapshot, 'edu'> | undefined>) || await readSnapshot())?.edu || []).filter((ev) => !have.has(ev.event_id)), ...list]; }
    await write('snap-edu', { edu: list, names: new Map(S.names) });
    snapParts[1] = edu;
  }
  await write('snap-head', { user, at, logins: S.logins, links: S.links, roomId: S.roomId, eduSent: [...S.eduSent].filter((id) => S.events.has(id)),
    rooms: ids, ...(S.eduPartial || S.fromSnapshot ? {} : { since, fullAt }) } satisfies SnapHead);
  snapAt = at;
  await write('snapshot', { user: null, at });
  sinceKept(at);
  // rooms left since: their pieces go
  const gone = ((await kvDo('readonly', (st) => st.getAllKeys(SNAP_ROOMS()))) as string[]).filter((key) => !S.rooms.has(key.slice(5)));
  if (gone.length && life === keptLife) await kvDo('readwrite', (st) => { for (const key of gone) st.delete(key); return st.count(); });
}
/** A room's newest messages for the copy: whole sync answers from the newest back, at least 80 messages when it has
 *  them, so `prev` (the homeserver's mark below the oldest of them) says where older ones go on. */
function snapEvents(r: Room): { events: Ev[]; prev: string | null } {
  const runs = r.runs || [];
  let from = runs.length, n = 0;
  while (from > 0 && n < 80) n += runs[--from]!.ids.length;
  if (from > 0) runs.splice(0, from); // never needed again
  const ids = new Set(runs.flatMap((run) => run.ids));
  // A live share's beacon_info stays however many beacons came after it (56-location.ts reads them through it).
  const events = [...r.events.values()].filter((ev) => !ev.pending && (ids.has(ev.event_id) || BEACON_INFO.includes(ev.type))).sort(byTime);
  return { events, prev: runs[0]?.prev ?? null };
}

/** The messages of each room hist:<id> was given this session: only new ones (and those of their millisecond, whose
 *  order they may change) go again. */
const histKept = new Map<string, WeakSet<Ev>>();
/** When hist:<id> of each was last written. */
const histAt = new Map<string, number>();
/** Whether the copy of a chat is written now. Even one message more writes the whole copy (tens of MB in a long chat)
 *  and its search index, so they wait until 40 came or ten minutes passed. Meanwhile snap:<id> has them (its newest
 *  80), and what a closed window or a limited sync took is paged by keepAllHistory, which goes by hist-tip. */
function histDue(r: Room) {
  const had = histKept.get(r.id);
  if (!had || Date.now() - (histAt.get(r.id) ?? 0) > 600e3) return true;
  let n = 0;
  for (const ev of r.events.values()) if (!had.has(ev) && ++n >= 40) return true;
  return false;
}
const byTime = (a: Ev, b: Ev) => a.origin_server_ts - b.origin_server_ts;
const loadedOf = (r: Room) => [...r.events.values()].filter((ev) => !ev.pending).sort(byTime);
/** hist:<id> of a room holds every message from its start up to this time (keepAllHistory paged it to the start). */
const HIST_WHOLE = 'hist-whole';
/** The newest message sync had brought (Room.tip) when hist:<id> last held the chat whole: every message older than it
 *  in the room's timeline is in the copy. '' for a chat sync brought no message of. */
const HIST_TIP = 'hist-tip';
/** `{ v, imports }`: the form of the copies (2: with sent:<id>, the bridges' word on Karchi's messages; 3: messages of
 *  one time in the order they were sent in, page-order.ts) and the archive's
 *  imports stamp they were taken at (X-Weft-Imports of /_archive/chats). Another of either: every chat is taken again. */
const HIST_STAMP = 'hist-stamp';
const HIST_FORM = 3;

/** What the device holds whole, for the paging (keepAllHistory), the reading (keptReaches) and Settings → Správy.
 *  `ready`: the marks are read and the archive said no import came since; until then asus is asked as before.
 *  `full`: the device had no room for more, the paging stopped. */
export const kept = { ready: false, whole: new Map<string, number>(), tips: new Map<string, string>(), imports: undefined as string | undefined,
  full: false, running: false, bytes: 0, quota: 0 };
let keptRead: Promise<void> | null = null;
/** Raised when the copies are forgotten (forgetSnapshot: signing out): a read or an archive's answer still on its way
 *  for the account before leaves no mark, so the next account of this device does not get its imports stamp. */
let keptLife = 0;
/** The marks, read once. Copies of an older form are not whole: their chats are paged again. */
export const keptLoad = () => keptRead ||= (async () => {
  const life = keptLife;
  const [whole, tips, stamp] = await Promise.all([HIST_WHOLE, HIST_TIP, HIST_STAMP].map((key) => kvDo<unknown>('readonly', (st) => st.get(key)).catch(() => undefined)));
  const form = stamp as { v?: number; imports?: string } | undefined;
  if (form?.v !== HIST_FORM || life !== keptLife) return;
  kept.whole = new Map(Object.entries((whole || {}) as Record<string, number>));
  kept.tips = new Map(Object.entries((tips || {}) as Record<string, string>));
  kept.imports = form.imports;
})();
/** Chats that held older messages when an import came while Weft ran: what they hold may lack it, so they are read from
 *  asus as before and their copies are taken at the next start. */
const stale = new WeakSet<Room>();
let marksDirty = 0, marksAt = 0;
/** Writes the marks: at once (`now`), else after 25 changes or 20 s, as thousands of old chats are marked one by one. */
async function saveMarks(now = false) {
  if (!marksDirty || (!now && marksDirty < 25 && Date.now() - marksAt < 20e3)) return;
  marksDirty = 0;
  marksAt = Date.now();
  await kvDo('readwrite', (st) => {
    st.put(Object.fromEntries(kept.whole), HIST_WHOLE);
    st.put(Object.fromEntries(kept.tips), HIST_TIP);
    return st.put({ v: HIST_FORM, imports: kept.imports }, HIST_STAMP);
  }).catch(() => {});
}
/** The archive's imports stamp came with its list of old chats (main/05-sync.ts). Another than the copies were taken
 *  at: an import brought old messages they lack, so no chat counts as whole until it is paged again. */
export async function importsSeen(stamp: string) {
  const life = keptLife;
  await keptLoad();
  if (life !== keptLife) return;
  if (kept.imports !== stamp) {
    if (kept.imports !== undefined) {
      kept.whole.clear();
      kept.tips.clear();
      filesForget(); // the old messages it brought have files too
      if (kept.ready) for (const r of S.rooms.values()) if (r.paged) stale.add(r);
    }
    kept.imports = stamp;
    marksDirty++;
    await saveMarks(true);
    if (life !== keptLife) return;
  }
  kept.ready = true;
}
/** How many chats the device holds whole, of how many it keeps (Settings → Správy). */
export function keptCount() {
  let whole = 0, all = 0;
  for (const r of S.rooms.values()) {
    if (!keepable(r)) continue;
    all++;
    if (kept.whole.has(r.id)) whole++;
  }
  return { whole, all };
}
/** The chats whose history the device keeps: every network's, the old ones only the archive has and mail threads too.
 *  EduPage's own room keeps its whole copy by itself (Snapshot.edu). */
export const keepable = (r: Room) => !!r.app && (r.app !== 'edupage' || !!r.archiveOnly) && !r.space && !r.statusRoom;

// The copies are read and written by a worker (keep-worker.ts): a long chat's has tens of thousands of messages.
let keeper: Worker | null = null, keeperSeq = 0;
type KeepAnswer = { n: number; ok?: boolean; full?: boolean; page?: KeptPage; imports?: string; count?: number; chats?: ArchiveChat[]; gone?: string[]; more?: boolean };
const keeperAsked = new Map<number, (a: KeepAnswer) => void>();
function keepWorker() {
  if (!keeper) {
    const w = keeper = new Worker('/keep-worker.js');
    w.onmessage = (e: MessageEvent<KeepAnswer>) => {
      if (e.data.chats) { if (w === keeper) takeArchiveChats(e.data.chats, e.data.gone || [], e.data.more); return; } // some of the archive's list, more or the answer comes
      const done = keeperAsked.get(e.data.n); keeperAsked.delete(e.data.n); done?.(e.data);
    };
    w.onerror = () => { if (w === keeper) keepWorkerEnd(); };
  }
  return keeper;
}
/** Signed out, or the worker failed: whoever waits hears that it did not go. */
export function keepWorkerEnd() {
  keeper?.terminate();
  keeper = null;
  histKept.clear();
  for (const [n, done] of keeperAsked) done({ n, ok: false });
  keeperAsked.clear();
}
const keepAsk = (m: Record<string, unknown>) => new Promise<KeepAnswer>((done) => { const n = ++keeperSeq; keeperAsked.set(n, done); keepWorker().postMessage({ ...m, n }); });
/** The archive's old chats: the kept list the first time, and with `token` what asus has new; each lot goes to
 *  takeArchiveChats as it comes. */
export const keepArchive = (user: string, token?: string) => keepAsk({ op: 'archive', user, token });
/** Writes of one chat go one after another, so the pieces of two never mix. */
const keepQueue = new Map<string, Promise<unknown>>();

/** Adds a room's loaded messages to hist:<id>, and the bridges' word on Karchi's own to sent:<id>. Never shrinks them:
 *  a session that loaded less (a limited sync emptied the room, Weft was just opened) keeps what an earlier one scrolled
 *  to; the same message is kept as it is now (edited, removed). false: it was not written (no room on the device: `kept.full`,
 *  or signed out since `life`). */
function keepHistory(id: string, events: Ev[], sent: Room['sent'], life = keptLife): Promise<boolean> {
  const run = (keepQueue.get(id) || Promise.resolve()).then(async () => {
    if (life !== keptLife) return false;
    let had = histKept.get(id);
    if (!had) histKept.set(id, (had = new WeakSet()));
    const times = new Set(events.filter((ev) => !had.has(ev)).map((ev) => ev.origin_server_ts));
    if (!times.size) return true;
    const fresh = events.filter((ev) => times.has(ev.origin_server_ts));
    for (let i = 0; i < fresh.length; i += 200) {
      if (i) await new Promise((done) => setTimeout(done));
      if (histKept.get(id) !== had) return false; // the copies were forgotten meanwhile
      keepWorker().postMessage({ op: 'part', id, events: fresh.slice(i, i + 200) });
    }
    const { ok, full } = await keepAsk({ op: 'add', id, sent: [...sent] });
    if (full) kept.full = true;
    if (!ok) return false;
    for (const ev of fresh) had.add(ev);
    histAt.set(id, Date.now());
    deviceSearchRoom(id);
    return true;
  }).catch(() => false);
  keepQueue.set(id, run);
  void run.then(() => { if (keepQueue.get(id) === run) keepQueue.delete(id); });
  return run;
}
/** The background paging of every chat (keepAllHistory) and the taking of their files after it (keepAllFiles) while
 *  they run, and an hour after them, then they run again. */
let histAll: Promise<void> | null = null;

/** Pages each chat back to its start, newest chat first, and adds what came to hist:<id>; the chat itself
 *  holds only what it held before. Only what asus has: a bridge is never asked (historyPage `stored`). A chat whose copy reaches
 *  its loaded messages is skipped (what came since is added without asking); one that grew past them pages only down
 *  to its copy. Stops offline, signed out, or when the device has no room for more. */
async function keepAllHistory() {
  if ((navigator as { connection?: { saveData?: boolean; type?: string } }).connection?.type === 'cellular') return; // a phone's data
  const token = S.token;
  await keptLoad();
  // the archive's list says whether an import came; without an archive (a guest's account) the paging goes on as before
  for (let i = 0; i < 60 && !kept.ready && S.token === token; i++) await new Promise((done) => setTimeout(done, 500));
  navigator.storage?.persist?.().catch(() => {}); // the copies are not the browser's to drop when the disk fills
  if (window.desktop) deviceSearchStart(); // the desktop app has Ctrl+K's old messages ready before the first search
  const edge = (r: Room, pick: (a: number, b: number) => number, from: number) => {
    let t = from;
    for (const ev of r.events.values()) if (!ev.pending && ev.origin_server_ts) t = pick(t, ev.origin_server_ts);
    return t;
  };
  const rooms = [...S.rooms.values()].filter(keepable).map((r) => [r, edge(r, Math.max, 0)] as const).sort((a, b) => b[1] - a[1]).map(([r]) => r);
  kept.full = false;
  kept.running = true;
  try {
    for (const r of rooms) {
      if (S.offline || S.token !== token || kept.full) return;
      await keepRoom(r, token!);
      await saveMarks();
    }
  } finally {
    kept.running = false;
    await saveMarks(true);
    if (S.panel === 'settings') renderPanelSoon();
  }
}
/** Chats paged whole this session whose loaded messages cannot say where the copy joins (Room.island): not paged
 *  again every hour; the next start joins them. */
const pagedApart = new WeakSet<Room>();
/** One chat of keepAllHistory. */
async function keepRoom(r: Room, token: string) {
  if ((r.island && pagedApart.has(r)) || stale.has(r)) return;
  const upTo = kept.whole.get(r.id), tip = r.archiveOnly ? undefined : kept.tips.get(r.id);
  // `tip`: Room.tip when `all` was read, as sync may bring a message while the copy is written
  const mark = (all: Ev[], tip: string | undefined) => {
    kept.whole.set(r.id, all.at(-1)?.origin_server_ts ?? 0);
    if (!r.archiveOnly) kept.tips.set(r.id, tip || '');
    marksDirty++;
  };
  if (r.archiveOnly) {
    if (upTo !== undefined && upTo >= (r.archiveLast || 0)) return; // no message came since
  } else if (tip !== undefined && upTo !== undefined && !r.island && (tip ? r.events.has(tip) : !r.tip)) {
    // the copy reaches what is loaded: the chat is whole; what sync brought since joins the copy without asking asus
    if (r.tip && r.tip !== tip) {
      const all = loadedOf(r), now = r.tip, imports = kept.imports;
      // an import that came during the write cleared the marks: the chat is paged again, or read from asus (stale)
      if (await keepHistory(r.id, all, r.sent) && kept.imports === imports) mark(all, now);
    }
    return;
  }
  await pageRoom(r, token, upTo, tip, mark);
}
/** Its pages go into a room of their own (`p`), dropped once they are written: the chat, maybe an open one, holds and
 *  draws only what Karchi has scrolled to. */
async function pageRoom(r: Room, token: string, upTo: number | undefined, tip: string | undefined, mark: (all: Ev[], tip: string | undefined) => void) {
  const imports = kept.imports, before = new Set(r.events.keys());
  const epoch = r.epoch, p: Room = { ...r, events: new Map(r.events), loading: false };
  let reached = false, failed = false, still = 0;
  while (!p.historyDone && !reached && !failed) {
    if (S.offline || S.token !== token) return;
    while (r.loading || atKeys()) await new Promise((done) => setTimeout(done, 500)); // Karchi scrolls it himself meanwhile, or types
    if (r.epoch !== epoch) return; // emptied by a limited sync: its pages may not join what it has now
    const had = p.events.size;
    failed = (await historyPage(p, true)) === false || (p.events.size === had && ++still >= 5); // no answer, or no step
    // down to the copy: a live chat at the message its copy was whole up to, an old one below its copy's newest
    if (r.archiveOnly ? upTo !== undefined : tip && !r.island) reached = r.archiveOnly ? [...p.events.values()].some((ev) => !before.has(ev.event_id) && ev.origin_server_ts <= upTo!) : p.events.has(tip!);
    await new Promise((done) => setTimeout(done, r.archiveOnly ? 60 : 300)); // asus serves Karchi's own clicks in between
  }
  if (r.epoch !== epoch || S.token !== token) return;
  for (const [id, ev] of r.events) if (!p.events.has(id)) p.events.set(id, ev); // what sync brought meanwhile
  const all = loadedOf(p), now = r.tip;
  if (all.length > before.size || upTo === undefined) {
    const written = await keepHistory(r.id, all, r.sent);
    if (r.epoch !== epoch || S.token !== token) return; // a limited sync emptied it during the write: the room is the sync's now
    // an import that came meanwhile may lie between its pages: it is paged again
    if (written && !failed && kept.imports === imports && (p.historyDone || reached)) { mark(all, now); if (r.island) pagedApart.add(r); }
  }
}

/** Whether the device's copy of the chat reaches its loaded messages, so its older ones are read from the copy and
 *  asus is not asked (main/09-ringing.ts historyPage): a live chat once the message its copy was whole up to is
 *  loaded, an old chat or mail thread while no message came since. Never once events were loaded apart from the
 *  timeline (Room.island), nor after the copy was read whole (Room.keptAll). */
export function keptReaches(r: Room) {
  if (!kept.ready || r.keptAll || r.island || !kept.whole.has(r.id)) return false;
  if (r.archiveOnly) return kept.whole.get(r.id)! >= (r.archiveLast || 0);
  const tip = kept.tips.get(r.id);
  return !!tip && r.events.has(tip);
}
/** The next 200 older messages from the device's copy into the room (all down to `need`, a message of it to show); whether
 *  any came. A preview of an old chat's last message gives way to the whole message. Then, with nothing left in the
 *  copy (Room.keptAll): an old chat is at its start; a live one asks asus only for what is older than its copy. */
export async function readKept(r: Room, need?: string) {
  r.loading = true;
  const alone = olderOnly(r);
  const epoch = r.epoch;
  const page = await keptPage(r, need);
  if (page && epoch === r.epoch) {
    if (!page.left) {
      r.keptAll = true;
      if (r.archiveOnly) r.historyDone = true;
      else {
        // the copy held the homeserver's messages and the exports between them: asus is asked only below them
        r.matrixDone = true;
        r.prevBatch = null;
        let floor = Infinity;
        for (const ev of r.events.values()) if (ev.state_key === undefined && !ev.archived && Number.isFinite(ev.origin_server_ts)) floor = Math.min(floor, ev.origin_server_ts);
        r.exportGapEpoch = epoch;
        r.exportGapFloor = floor;
      }
    }
    r.version++;
    await pause(); // taking the page in, its model and the drawing: each by itself, as in historyPage
    roomModel(r);
    await pause();
  }
  r.loading = false;
  refreshNews(alone() ? 'chat' : 'all');
  return !!page?.taken;
}
/** The copy's next page into the room; null when the copy cannot be read (or the room was emptied meanwhile). */
async function keptPage(r: Room, need?: string): Promise<KeptPage | null> {
  const epoch = r.epoch;
  let have = '';
  for (const ev of r.events.values()) if (!ev.archivePreview) have += `${ev.event_id}\n`;
  const { page } = await keepAsk({ op: 'page', id: r.id, have, need, limit: 200 });
  if (!page || epoch !== r.epoch) return null;
  for (const x of page.take) {
    const ev = typeof x === 'string' ? r.events.get(x) : x as unknown as Ev;
    if (!ev) continue;
    if (r.events.has(ev.event_id) && !(typeof x !== 'string' && r.events.get(ev.event_id)!.archivePreview)) r.events.delete(ev.event_id);
    r.events.set(ev.event_id, ev);
  }
  for (const [id, word] of page.sent as [string, Sent][]) if (!r.sent.has(id)) r.sent.set(id, word);
  return page;
}

/** Offline: the room's kept older messages come back into it, a page at a time (main/09-ringing.ts historyPage). */
export async function readKeptHistory(r: Room) {
  r.loading = true;
  const page = await keptPage(r);
  r.loading = false;
  // Nothing older comes until the network does: the chat shows all it has (a merged chat no longer waits for this
  // part's older messages, which would hide the others' older ones). reconnected() takes it back.
  if (!page?.left) { r.histRead = true; if (!r.historyDone) r.historyDone = r.keptDone = true; }
  r.version++;
  refreshNews();
}

/** Whether sync can go on from the copy, so asus sends only what is new; once a week everything comes afresh. */
const WHOLE_EVERY = 7 * 864e5;
export const resumable = (snap: Snapshot) => !!snap.since && Date.now() - (snap.fullAt || 0) < WHOLE_EVERY;

/** Fills Weft from the kept copy, before the first sync (offline, or online while asus answers). */
export function hydrate(snap: Snapshot) {
  S.fromSnapshot = true; // until the first sync: rooms only the copy had are dropped then, nothing is marked read
  S.snapRooms = new Set((snap.rooms || []).map((x) => x.id));
  copyShown = Date.now();
  setTimeout(() => { if (preview()) render(); }, COPY_WAIT);
  const since = sinceCopy();
  const noted = Object.entries(since.account).filter(([, x]) => x.at > snap.at).map(([type, x]) => [type, x.content]);
  S.account = { ...snap.account, ...Object.fromEntries(noted), ...accountOut() } as Record<string, Obj | undefined>;
  if (!S.logins.length) S.logins = snap.logins || [];
  S.links = snap.links || {};
  S.roomId = snap.roomId;
  resumeFrom(resumable(snap) ? snap.since! : null, snap.fullAt || 0);
  S.eduKept = !resumable(snap); // a whole first sync takes the EduPage room over and pages its history again
  for (const [id, name] of snap.names || []) if (!S.names.has(id)) S.names.set(id, name); // the archive's may be in already
  for (const ev of snap.edu || []) S.events.set(ev.event_id, ev);
  for (const id of snap.eduSent || []) S.eduSent.add(id);
  S.historyDone = true;
  for (const x of snap.rooms || []) {
    const r = roomOf(x.id);
    Object.assign(r, { app: x.app, created: x.created || 0, bridgeName: x.bridgeName, server: x.server || '', serverId: x.serverId || '', archiveOnly: x.archiveOnly,
      readAt: x.readAt, readTo: x.readTo || 0, readId: x.readId || '', unread: x.unread || 0, state: x.state || new Map<string, Content>(), members: x.members || new Map<string, Member>(), receipts: x.receipts || new Map<string, string>(), receiptAt: x.receiptAt || new Map<string, number>(),
      bridgebot: x.bridgebot || '', sent: new Map(x.sent || []), talkKept: x.talk || [], tip: x.tip || undefined, prevBatch: x.prev || null,
      runs: [{ prev: x.prev || null, ids: x.events.map((ev) => ev.event_id) }], space: r.state.get('m.room.create|')?.type === 'm.space' });
    for (const [key, c] of x.state || []) if (key.startsWith('m.bridge|')) roomState(r, { type: 'm.bridge', state_key: key.slice(9), content: c } as Ev);
    for (const ev of x.events) r.events.set(ev.event_id, ev);
    if (r.archiveOnly) r.matrixDone = true;
    const read = since.reads[r.id];
    if (read && read.at > snap.at) { r.unread = 0; r.receipts.set(S.userId!, read.ev); r.receiptAt.delete(S.userId!); r.readAt = Math.max(r.readAt, read.at); }
    r.version++;
  }
  takeLate();
  for (const it of outbox()) roomOf(it.room).pending.set(it.txn, waitingEvent(it));
  eduOutShow();
}

export const readJson = <R>(key: string, empty: R): R => { try { return JSON.parse(localStorage.getItem(key) as string) || empty; } catch { return empty; } };
export const outbox = (): Queued[] => readJson<Queued[]>('ep_outbox', []);
export const saveOutbox = (list: Queued[]) => localStorage.setItem('ep_outbox', JSON.stringify(list));
/** The server's copy of a queued text came: it went, so it never goes (or waits) again. */
export function leftOutbox(txn: string) {
  const list = outbox();
  if (list.some((x) => x.txn === txn)) saveOutbox(list.filter((x) => x.txn !== txn));
}
export const waitingEvent = (it: Queued): Ev => ({ event_id: it.txn, type: 'm.room.message', pending: true, waiting: true, sender: S.userId!, origin_server_ts: it.at, content: it.content });

/** The send response is enough to settle the local bubble, even before sync echoes it. */
export function settleChat(r: Room, txn: string, res: { event_id?: string }, content: Content) {
  const local = r.pending.get(txn);
  if (!res.event_id) return;
  if (local && !r.events.has(res.event_id)) r.events.set(res.event_id, {
    ...local, event_id: res.event_id, content, pending: false, waiting: false,
    localTs: true, // the time it was sent from here, until sync brings the server's (talkOf does not trust it)
  });
  r.pending.delete(txn);
  r.version++;
  renderOwn();
}

/** A text message that could not go out; it keeps its transaction id, so sending it again never doubles it. */
export function queueOut(r: Room, txn: string, content: Content) {
  const it = { txn, room: r.id, at: Date.now(), content };
  saveOutbox([...outbox(), it]);
  r.pending.set(txn, waitingEvent(it));
  r.version++;
}

export let flushing = false;
export async function flushOut() {
  if (flushing || !outbox().length) return; // nothing waits: nothing to draw either
  flushing = true;
  for (const it of outbox()) {
    if (!outbox().some((x) => x.txn === it.txn)) continue; // its copy came meanwhile (leftOutbox)
    const r = roomOf(it.room);
    if (!r.pending.has(it.txn)) r.pending.set(it.txn, waitingEvent(it)); // written in an earlier window
    const shown = r.pending.get(it.txn)!;
    shown.waiting = false;
    r.version++;
    refresh();
    const to = it.content?.['m.relates_to']?.['m.in_reply_to']?.event_id;
    // Written in an earlier window: the message it answers may not be loaded here yet, so it is read first.
    let thread: Awaited<ReturnType<typeof heldReply>>;
    try { thread = await heldReply(r, it.room, to); } catch {
      shown.waiting = true; r.version++; goOffline(); refresh(); break; // already offline, goOffline draws nothing
    }
    if (thread) {
      // The text is kept in the chat's stash (every window, after a reload too), without the reply.
      const kept = typeof it.content?.body === 'string' && it.content.body.trim()
        && stashDo({ op: 'add', item: { id: newStashId(), room: it.room, body: it.content.body, at: it.at || Date.now(), pos: Date.now() } });
      const why = kept ? `${thread} ${T('Text je v Odložených (Ctrl+S).')}` : thread;
      failLocal(r, it.txn, new Error(why), () => alert(why));
      // Not in the stash: it stays in the outbox (held again on every try) until „Zahodiť“.
      if (kept) saveOutbox(outbox().filter((x) => x.txn !== it.txn));
      continue;
    }
    try {
      const res = await call<{ event_id?: string }>('PUT', `/rooms/${q(it.room)}/send/m.room.message/${it.txn}`, it.content, undefined, AbortSignal.timeout(30000));
      // It went out in that earlier window already and its echo is here: the same transaction id gave the same event.
      settleChat(r, it.txn, res, it.content);
    } catch (err) {
      if (!r.pending.has(it.txn)) { saveOutbox(outbox().filter((x) => x.txn !== it.txn)); continue; } // its copy came first
      if (isNetErr(err)) {
        shown.waiting = true;
        r.version++;
        goOffline();
        refresh(); // already offline, goOffline draws nothing: the bubble (and a forward's note) would stay „sending“
        break;
      }
      // Again as the same bubble (a forward's note follows it), sending what was kept (a reply keeps its relation).
      failLocal(r, it.txn, err, () => sendAgain(r, 'm.room.message', shown.content, async () => it.content, it.txn));
    }
    saveOutbox(outbox().filter((x) => x.txn !== it.txn));
  }
  flushing = false;
  refresh();
}
