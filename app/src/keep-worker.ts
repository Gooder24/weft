// The worker that keeps chats' whole histories on the device (main/03-offline.ts starts it and asks it): adding what
// was loaded to a copy and reading older messages back go through all of a chat, tens of thousands of messages in a
// long one, so neither happens on the window's own thread.
//   in:  { op: 'part', id, events }                more messages of the next 'add' of this chat (sent in pieces)
//        { op: 'add', n, id, sent }                the pieces join hist:<id>, `sent` sent:<id>   out: { n, ok, full? }
//        { op: 'page', n, id, have, need?, limit } the copy's next older messages that the room (`have`, its loaded ids,
//                                                  one a line) lacks                              out: { n, page }
import { mergeKept } from './page-order.ts';

export type KeptMsg = { event_id: string; origin_server_ts: number; [k: string]: unknown };
/** `take`: a message of the copy, or the id of a loaded one that enters its place again (same time); `left`: the copy
 *  has older ones still. */
export type KeptPage = { take: (KeptMsg | string)[]; taken: number; sent: [string, unknown][]; left: boolean };
type Ask = { op: 'part'; id: string; events: KeptMsg[] } | { op: 'add'; n: number; id: string; sent: [string, unknown][] }
  | { op: 'page'; n: number; id: string; have: string; need?: string; limit: number };
const say = (m: unknown) => (self as unknown as { postMessage: (m: unknown) => void }).postMessage(m);

let db: Promise<IDBDatabase> | null = null;
const open = () => (db ||= new Promise<IDBDatabase>((resolve, reject) => {
  const req = indexedDB.open('weft-offline', 1);
  req.onupgradeneeded = () => req.result.createObjectStore('kv');
  req.onsuccess = () => resolve(req.result);
  req.onerror = () => reject(req.error);
}));
async function kv<T>(mode: IDBTransactionMode, fn: (st: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const tx = (await open()).transaction('kv', mode);
  return new Promise<T>((resolve, reject) => {
    const req = fn(tx.objectStore('kv'));
    tx.oncomplete = () => resolve(req.result);
    tx.onerror = tx.onabort = () => reject(tx.error);
  });
}

const parts = new Map<string, KeptMsg[]>();
async function add(id: string, sent: [string, unknown][]) {
  const events = parts.get(id) || [];
  parts.delete(id);
  if (last?.id === id) last = null;
  await kv('readwrite', (st) => {
    const get = st.get(`hist:${id}`) as IDBRequest<KeptMsg[] | undefined>;
    get.onsuccess = () => { st.put(mergeKept(get.result || [], events), `hist:${id}`); };
    if (sent.length) {
      const was = st.get(`sent:${id}`) as IDBRequest<[string, unknown][] | undefined>;
      was.onsuccess = () => { st.put([...new Map([...(was.result || []), ...sent])], `sent:${id}`); };
    }
    return get;
  });
}

/** The chat read last, so one scrolled up reads its copy once. */
let last: { id: string; events: KeptMsg[]; sent: [string, unknown][] } | null = null;
async function page(id: string, have: Set<string>, need: string | undefined, limit: number): Promise<KeptPage> {
  if (last?.id !== id) {
    last = { id, events: (await kv('readonly', (st) => st.get(`hist:${id}`) as IDBRequest<KeptMsg[] | undefined>)) || [],
      sent: (await kv('readonly', (st) => st.get(`sent:${id}`) as IDBRequest<[string, unknown][] | undefined>)) || [] };
  }
  const all = last.events;
  const taking = new Set<string>();
  // a message the copy does not hold (found under another id) is not looked for through all of it
  let i = all.length - 1, found = !need || !all.some((ev) => ev.event_id === need);
  for (; i >= 0 && (taking.size < limit || !found); i--) {
    const ev = all[i]!;
    if (have.has(ev.event_id)) continue;
    taking.add(ev.event_id);
    found ||= ev.event_id === need;
  }
  // Oldest first. The timeline sorts by time alone, so messages of one millisecond show in the order they entered
  // the room in: each such run with a message from the copy enters again in the copy's order, the loaded ones too.
  const take: (KeptMsg | string)[] = [];
  for (let j = i + 1, k = j; j < all.length; j = k + 1) {
    for (k = j; k + 1 < all.length && all[k + 1]!.origin_server_ts === all[j]!.origin_server_ts;) k++;
    if (k === j) { if (taking.has(all[j]!.event_id)) take.push(all[j]!); continue; }
    const run = all.slice(j, k + 1);
    if (run.some((ev) => taking.has(ev.event_id))) take.push(...run.map((ev) => (taking.has(ev.event_id) ? ev : ev.event_id)));
  }
  return { take, taken: taking.size, sent: last.sent.filter(([ev]) => taking.has(ev) || have.has(ev)), left: i >= 0 };
}

let queue: Promise<unknown> = Promise.resolve();
self.onmessage = (e: MessageEvent<Ask>) => {
  const m = e.data;
  if (m.op === 'part') { parts.set(m.id, [...(parts.get(m.id) || []), ...m.events]); return; }
  queue = queue.then(async () => {
    if (m.op === 'add') { await add(m.id, m.sent); say({ n: m.n, ok: true }); }
    else say({ n: m.n, page: await page(m.id, new Set(m.have.split('\n')), m.need, m.limit) });
  }).catch((err: unknown) => say({ n: m.n, ok: false, full: (err as DOMException | null)?.name === 'QuotaExceededError' }));
};
