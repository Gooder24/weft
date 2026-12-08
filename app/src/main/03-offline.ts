import { T } from '../i18n.ts';
import type { CallError, Content, Ev, Login, Logins, Member, Obj, Room } from '../types.ts';
import { S, accountOut, bridgeChannel, call, failLocal, feed, flushCal, forgetAvatars, h, heldReply, loadCalendar, mediaCache, newStashId, prefetchSoon, pumpMedia, putAccount, q, refresh, refreshLinks, refreshLogins, render, roomCut, roomOf, seenLabel, sendAgain, sendReceipt, stashDo, talkOf } from './all.ts';
// ------------------------------------------------------------------ offline
// Weft works without the server. sw.js keeps the app's own files and the photos already seen; the last state
// of the inbox is kept here in IndexedDB, so the window opens and reads offline. Messages written meanwhile
// wait in ep_outbox and account changes (archive, read, settings) in ep_account_out; both go out as soon as
// sync answers again. Every message of a chat Weft ever loaded (scrolled up to) is kept too, in hist:<room id>:
// offline, scrolling up in the chat reads them back (readKeptHistory) instead of asking asus.

if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});

/** The copy of a room that keepNow() writes and hydrate() reads back: the chat's state and its newest 80 messages
 *  (the older ones are in hist:<id>, read when the chat is scrolled up offline). */
export interface SnapRoom {
  id: string; app: string | null; created: number; bridgeName?: string; server?: string; serverId?: string; archiveOnly: boolean;
  readAt: number; unread: number; state: Map<string, Content>; members: Map<string, Member>; receipts: Map<string, string>;
  receiptAt: Map<string, number>; events: Ev[]; bridgebot: string; sent: [string, Sent][]; talk: number[] | null;
}
/** A bridge's word about one of Karchi's messages, as Room.sent keeps it (main/06-bridged-chats.ts sendStatusIn). */
export type Sent = Room['sent'] extends Map<string, infer V> ? V : never;
/** The kept copy of what Weft showed (keepNow writes it, hydrate reads it, readSnapshot gives it back). */
export interface Snapshot {
  user: string | null; at: number; account: Record<string, Obj | undefined>; logins: Login[]; links: Record<string, Logins>;
  roomId: string | null; edu: Ev[]; eduSent: string[]; names: Map<string, string>; rooms: SnapRoom[];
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

export function flushAll() {
  for (const [room, ev] of S.readLater || []) {
    const r = S.rooms.get(room);
    if (r && r.readCheck !== `${ev} ${roomCut(r)}`) sendReceipt(r, ev);
  }
  S.readLater = null;
  for (const [type, content] of Object.entries(accountOut())) putAccount(type, content as Obj).catch(() => {});
  flushOut();
  flushCal();
}

export function reconnected() {
  S.offlineSince = null;
  for (const key of S.mediaMissed || []) mediaCache.delete(key);
  S.mediaMissed = null;
  if (S.homeSynced) prefetchSoon(); // put off while offline
  pumpMedia(); // prefetches wait while offline
  flushAll();
  if (S.panel === 'calendar' || !S.selected) loadCalendar();
  feed.load();
  if (S.bootedOffline) { S.bootedOffline = false; refreshLogins().then(refresh); }
  refreshLinks().then(refresh);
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
export const readSnapshot = () => kvDo<Snapshot | undefined>('readonly', (st) => st.get('snapshot')).catch(() => null);
export function forgetSnapshot() {
  globalThis.caches?.delete('weft-media-v1');
  return Promise.all([forgetAvatars(), kvDo('readwrite', (st) => st.clear()).catch(() => {})]);
}

export let keepTimer: ReturnType<typeof setTimeout> | null = null;
/** The copy is rewritten at most every 15 s and only from live data, never from itself. */
export function keepSoon() {
  if (keepTimer) return;
  keepTimer = setTimeout(() => { keepTimer = null; (globalThis.requestIdleCallback || setTimeout)(keepNow); }, 15000);
}

export async function keepNow() {
  if (!S.token || S.offline || S.eduKept || !S.historyDone) return;
  let edu: Ev[] = [...S.events.values()];
  if (S.eduPartial) {
    const have = new Set(edu.map((ev) => ev.event_id));
    edu = [...((await readSnapshot())?.edu || []).filter((ev) => !have.has(ev.event_id)), ...edu];
  }
  const rooms: SnapRoom[] = [];
  for (const r of S.rooms.values()) {
    // Old chats only in the archive (thousands) come back from asus; reading them needs asus anyway.
    if (!r.app || r.space || r.archiveOnly || r.statusRoom) continue;
    const all = [...r.events.values()].filter((ev) => !ev.pending).sort((a, b) => a.origin_server_ts - b.origin_server_ts);
    if (all.length > 80 && histKept.get(r.id) !== all.length) keepHistory(r.id, all);
    const events = all.slice(-80);
    const kept = new Set(events.map((ev) => ev.event_id));
    rooms.push({ id: r.id, app: r.app, created: r.created, bridgeName: r.bridgeName, server: r.server, serverId: r.serverId, archiveOnly: !!r.archiveOnly,
      readAt: r.readAt, unread: r.unread, state: r.state, members: r.members, receipts: r.receipts, receiptAt: r.receiptAt, events,
      bridgebot: r.bridgebot, sent: [...r.sent].filter(([id]) => kept.has(id)), talk: talkOf(r) });
  }
  const eduIds = new Set(edu.map((ev) => ev.event_id));
  const snap: Snapshot = { user: S.userId, at: Date.now(), account: S.account, logins: S.logins, links: S.links,
    roomId: S.roomId, edu, eduSent: [...S.eduSent].filter((id) => eduIds.has(id)), names: S.names, rooms };
  kvDo('readwrite', (st) => st.put(snap, 'snapshot')).catch(() => {});
}

/** How many messages of a room hist:<id> was last merged with: it is written again only when more came. */
const histKept = new Map<string, number>();
const byTime = (a: Ev, b: Ev) => a.origin_server_ts - b.origin_server_ts;
/** Adds a room's loaded messages to hist:<id>. Never shrinks it: a session that loaded less (a limited sync emptied the
 *  room, Weft was just opened) keeps what an earlier one scrolled to; the same message is kept as it is now (edited, removed). */
function keepHistory(id: string, events: Ev[]) {
  histKept.set(id, events.length);
  kvDo('readwrite', (st) => {
    const get = st.get(`hist:${id}`);
    get.onsuccess = () => {
      const all = new Map(((get.result || []) as Ev[]).map((ev) => [ev.event_id, ev]));
      for (const ev of events) all.set(ev.event_id, ev);
      st.put([...all.values()].sort(byTime), `hist:${id}`);
    };
    return get;
  }).catch(() => histKept.delete(id));
}
/** Offline: the room's kept older messages come back into it, once (main/09-ringing.ts historyPage). */
export async function readKeptHistory(r: Room) {
  r.histRead = true;
  r.loading = true;
  const kept = await kvDo<Ev[] | undefined>('readonly', (st) => st.get(`hist:${r.id}`)).catch(() => undefined);
  let added = 0;
  for (const ev of kept || []) if (!r.events.has(ev.event_id)) { r.events.set(ev.event_id, ev); added++; }
  r.loading = false;
  if (added) r.version++;
  refresh();
}

/** Fills Weft from the kept copy, before the first sync (offline, or online while asus answers). */
export function hydrate(snap: Snapshot) {
  S.fromSnapshot = true; // until the first sync: rooms only the copy had are dropped then, nothing is marked read
  S.snapRooms = new Set((snap.rooms || []).map((x) => x.id));
  S.account = { ...snap.account, ...accountOut() } as Record<string, Obj | undefined>;
  if (!S.logins.length) S.logins = snap.logins || [];
  S.links = snap.links || {};
  S.roomId = snap.roomId;
  S.eduKept = true; // the first sync takes the EduPage room over and pages its history again
  for (const [id, name] of snap.names || []) if (!S.names.has(id)) S.names.set(id, name); // the archive's may be in already
  for (const ev of snap.edu || []) S.events.set(ev.event_id, ev);
  for (const id of snap.eduSent || []) S.eduSent.add(id);
  S.historyDone = true;
  for (const x of snap.rooms || []) {
    const r = roomOf(x.id);
    Object.assign(r, { app: x.app, created: x.created || 0, bridgeName: x.bridgeName, server: x.server || '', serverId: x.serverId || '', archiveOnly: x.archiveOnly,
      readAt: x.readAt, unread: x.unread || 0, state: x.state || new Map<string, Content>(), members: x.members || new Map<string, Member>(), receipts: x.receipts || new Map<string, string>(), receiptAt: x.receiptAt || new Map<string, number>(),
      bridgebot: x.bridgebot || '', sent: new Map(x.sent || []), talkKept: x.talk || [] });
    for (const ev of x.events) r.events.set(ev.event_id, ev);
    if (r.archiveOnly) r.matrixDone = true;
    r.statusRoom = r.app === 'whatsapp' && bridgeChannel(r) === 'status@broadcast'; // a copy kept before it was left out
    r.version++;
  }
  for (const it of outbox()) roomOf(it.room).pending.set(it.txn, waitingEvent(it));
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
  render();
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
  if (flushing) return;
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
