import type { Ev, Room } from '../types.ts';
import { S, deviceAsk, keepable, kept, roomModel, serverSearch, renderPanelSoon } from './all.ts';
// ------------------------------------------------------------------ Ctrl+K's old messages from the device

/* The device keeps every chat's whole history (main/03-offline.ts). Ctrl+K finds old messages in those copies, not
 * on asus: a worker (search-worker.ts) holds their words (device-search.ts) and answers each query. It starts with
 * the first Ctrl+K, in the desktop app a while after the start, and reads a chat's copy again when it is written.
 * Asus is asked as before only while the device lacks something: a chat not whole yet, messages that came past a
 * chat's copy and are not loaded, the index still being read or a copy written since (deviceHoldsAll). Offline it finds what the copies hold. */

/** A message found in a copy, with the text it is listed by and the id of the edit that text is from. */
export interface DeviceHit { ev: Ev; text: string; by?: string }
/** `ready`: every copy is read. */
export const deviceSearch = { ready: false };

let worker: Worker | null = null, seq = 0;
/** How many times a copy was written again, and how many of those the index holds. */
let written = 0, indexed = 0;
/** The question the worker is answering, and the newest one that came meanwhile (an older one in between is dropped). */
let asked: { n: number; done: (hits: DeviceHit[] | null) => void } | null = null;
let waits: { stems: string[]; limit: number; rooms?: string[]; done: (hits: DeviceHit[] | null) => void } | null = null;
/** A message as its chat's copy holds it: its sender, whether it was removed, and its edits by that sender that were
 *  not removed, newest first, each with what the message says by it. */
export interface DeviceSaid { sender: string; gone?: boolean; edits: { id: string; at: number; text: string }[] }
/** What the copies say of some messages: the questions the worker has not answered yet. */
const saidAsked = new Map<number, (said: (DeviceSaid | null)[] | null) => void>();

function send(stems: string[], limit: number, rooms: string[] | undefined, done: (hits: DeviceHit[] | null) => void) {
  asked = { n: ++seq, done };
  worker!.postMessage({ op: 'find', n: asked.n, stems, limit, rooms });
}

export function deviceSearchStart() {
  worker?.postMessage({ op: 'soon' });
  if (worker || !S.token || !globalThis.Worker || !globalThis.indexedDB) return;
  let w: Worker;
  try { w = new Worker('/search-worker.js'); } catch { return; }
  worker = w;
  w.onmessage = (e: MessageEvent<{ op: 'ready'; upTo: number } | { op: 'found'; n: number; hits: DeviceHit[] | null } | { op: 'said'; n: number; said: (DeviceSaid | null)[] | null } | { op: 'failed' }>) => {
    if (w !== worker) return;
    const m = e.data;
    if (m.op === 'failed') return deviceSearchForget(); // the copies cannot be read: asus is asked as before
    if (m.op === 'ready') {
      const first = !deviceSearch.ready, was = indexed === written;
      deviceSearch.ready = true;
      indexed = m.upTo;
      // typed while the copies were read; later, a copy was written again: its words may answer the open question
      if (S.overlay?.kind === 'search') (first ? serverSearch : deviceAsk)(S.overlay);
      if ((first || (!was && indexed === written)) && S.panel === 'settings') renderPanelSoon();
      return;
    }
    if (m.op === 'said') { const done = saidAsked.get(m.n); saidAsked.delete(m.n); return void done?.(m.said); }
    if (m.n !== asked?.n) return;
    const { done } = asked;
    asked = null;
    done(m.hits);
    if (waits) { const next = waits; waits = null; send(next.stems, next.limit, next.rooms, next.done); }
  };
  w.onerror = () => { if (w === worker) deviceSearchForget(); };
  w.postMessage({ op: 'load' });
}

/** Signed out, or the worker failed: nothing of the copies stays in memory. */
export function deviceSearchForget() {
  worker?.terminate();
  worker = null;
  written = indexed = 0;
  deviceSearch.ready = false;
  asked?.done(null);
  waits?.done(null);
  asked = waits = null;
  for (const done of saidAsked.values()) done(null);
  saidAsked.clear();
}

/** hist:<id> was written (main/03-offline.ts keepHistory): its words are read again. */
export function deviceSearchRoom(id: string) {
  if (!worker) return;
  written++;
  worker.postMessage({ op: 'room', id }); // after its first read, when that still runs, and not while Karchi types a search
}

/** These messages (`[room id, event id]`) as the chats' copies hold them: null for one no copy holds, and null for all
 *  while the copies are not read. */
export function deviceSaid(ids: [string, string][]): Promise<(DeviceSaid | null)[] | null> {
  if (!worker || !deviceSearch.ready) return Promise.resolve(null);
  return new Promise((done) => {
    saidAsked.set(++seq, done);
    worker!.postMessage({ op: 'said', n: seq, ids });
  });
}

/** The newest `limit` kept messages (of `rooms` alone, when given) in which every stem starts a word; null while the copies are not read (or a
 *  newer question took this one's place). */
export function deviceFind(stems: string[], limit = 100, rooms?: string[]): Promise<DeviceHit[] | null> {
  if (!worker || !deviceSearch.ready || !stems.length) return Promise.resolve(null);
  return new Promise((done) => {
    if (!asked) return send(stems, limit, rooms, done);
    waits?.done(null);
    waits = { stems, limit, rooms, done };
  });
}

/** The copy holds the chat up to what is loaded: whole, and nothing came past it that the room does not hold. Not a
 *  room with messages loaded apart from its timeline (Room.island: the copy's newest may be among them, with a gap
 *  above), nor one where an edit or a removal came since the copy for something that is not loaded (a message's new words, or
 *  the words it has again once its edit is removed, are in neither). */
function covers(r: Room) {
  const upTo = kept.whole.get(r.id);
  if (upTo === undefined) return false;
  if (r.archiveOnly) return upTo >= (r.archiveLast || 0);
  const tip = kept.tips.get(r.id);
  if (r.island || tip === undefined || (tip ? !r.events.has(tip) : !!r.tip)) return false;
  return roomModel(r).apartAt <= upTo;
}
/** Whether every old message is on the device, so Ctrl+K need not ask asus: the index holds every copy as written, every chat's copy
 *  reaches its loaded messages, and EduPage's room (kept whole in memory) is loaded. */
export function deviceHoldsAll() {
  if (!deviceSearch.ready || indexed !== written || !kept.ready || (S.roomId ? !S.historyDone || S.eduPartial : S.edupage !== false)) return false;
  for (const r of S.rooms.values()) if (keepable(r) && !covers(r)) return false;
  return true;
}
/** Whether every old message of these chats is on the device, so Ctrl+F's whole conversation need not ask asus. The
 *  index is waited for when only it lacks (its first read, a copy written just now). */
export async function deviceHolds(rooms: Room[]) {
  const holds = () => kept.ready && rooms.every((r) => keepable(r) && covers(r));
  if (!S.offline && !holds()) return false;
  if (!deviceSearch.ready) deviceSearchStart();
  for (let i = 0; i < 60 && worker && !(deviceSearch.ready && indexed === written); i++) await new Promise((done) => setTimeout(done, 250));
  return deviceSearch.ready && (S.offline || (indexed === written && holds()));
}
