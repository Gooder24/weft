// The worker that keeps chats' whole histories on the device (main/03-offline.ts starts it and asks it): adding what
// was loaded to a copy and reading older messages back go through all of a chat, tens of thousands of messages in a
// long one, so neither happens on the window's own thread.
//   in:  { op: 'part', id, events }                more messages of the next 'add' of this chat (sent in pieces)
//        { op: 'add', n, id, sent }                the pieces join hist:<id>, `sent` sent:<id>   out: { n, ok, full? }
//        { op: 'page', n, id, have, need?, limit } the copy's next older messages that the room (`have`, its loaded ids,
//                                                  one a line) lacks                              out: { n, page }
//        { op: 'archive', n, user, token? }        the archive's list of old chats: the kept one first (once), with
//                                                  `token` what asus has new                      out: { n, chats, gone, more } …, { n, ok, … }
import { findCode } from './mail-code.ts';
import { mergeKept } from './page-order.ts';

export type KeptMsg = { event_id: string; origin_server_ts: number; [k: string]: unknown };
/** `take`: a message of the copy, or the id of a loaded one that enters its place again (same time); `left`: the copy
 *  has older ones still. */
export type KeptPage = { take: (KeptMsg | string)[]; taken: number; sent: [string, unknown][]; left: boolean };
type Ask = { op: 'part'; id: string; events: KeptMsg[] } | { op: 'add'; n: number; id: string; sent: [string, unknown][] }
  | { op: 'archive'; n: number; user: string; token?: string }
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
    st.put(Date.now() + Math.random(), `words:${id}`); // its kept index is of the copy before (search-worker.ts)
    if (sent.length) {
      const was = st.get(`sent:${id}`) as IDBRequest<[string, unknown][] | undefined>;
      was.onsuccess = () => { st.put([...new Map([...(was.result || []), ...sent])], `sent:${id}`); };
    }
    return get;
  });
}

/** The chat read last, so one scrolled up reads its copy once; forgotten once nobody asked for a minute, as a long
 *  chat's copy takes tens of MB. */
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

// The archive's list of old chats, thousands of them: kept in the store as `archive`, read, compared and written here.
// The window gets only the rows it does not have as they are, some at a time.
interface OldChat { id: string; network?: string; title?: string; last?: { body?: unknown; me?: boolean; code?: boolean; [k: string]: unknown } | null; [k: string]: unknown }
interface OldChats { user: string; chats: OldChat[]; mark?: string; etag?: string }
let old: { user: string; rows: Map<string, { chat: OldChat; sig: number }>; mark: string; etag: string } | null = null;
/** As kept: a preview cut short (the archive has the rest, read once the chat is opened). */
const slim = (c: OldChat): OldChat => ({ ...c, last: c.last && { ...c.last, body: String(c.last.body || '').slice(0, 200) } });
/** A text as a number of 53 bits (cyrb53): enough to say whether a chat changed, without keeping its text twice. */
const hashOf = (s: string) => {
  let a = 0xdeadbeef, b = 0x41c6ce57;
  for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); a = Math.imul(a ^ c, 2654435761); b = Math.imul(b ^ c, 1597334677); }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return 4294967296 * (2097151 & b) + (a >>> 0);
};
const row = (c: OldChat) => { const chat = slim(c); return { chat, sig: hashOf(JSON.stringify(chat)) }; };
/** Whether a mail thread's newest mail carries a one-time code: the archive's word (it read the whole mail), else read
 *  here from the preview. Never written into the kept list, so newer rules hold for the old mails too. */
const coded = (c: OldChat): OldChat => {
  if (!c.last || c.last.me || typeof c.last.code === 'boolean' || !['gmail', 'outlook'].includes(c.network || '')) return c;
  const title = c.title || '';
  return { ...c, last: { ...c.last, code: !!findCode(title.includes(' · ') ? title.slice(title.indexOf(' · ') + 3) : title, String(c.last.body || '')) } };
};
async function archive(n: number, user: string, token: string | undefined) {
  // `more`: another lot follows at once, so the window draws after the last one
  const give = (chats: OldChat[], gone: string[] = []) => {
    for (let i = 0; i < chats.length || (!i && gone.length); i += 150) say({ n, chats: chats.slice(i, i + 150).map(coded), gone: i ? [] : gone, more: i + 150 < chats.length });
  };
  if (old?.user !== user) {
    const kept = await kv('readonly', (st) => st.get('archive') as IDBRequest<OldChats | undefined>).catch(() => undefined);
    const mine = kept?.user === user && Array.isArray(kept.chats) ? kept : undefined;
    old = { user, rows: new Map((mine?.chats || []).map((c) => [c.id, row(c)])), mark: mine?.mark || '', etag: mine?.etag || '' };
    give(mine?.chats || []);
  }
  if (!token) return say({ n, ok: true, count: old.rows.size });
  const res = await fetch(`/_archive/chats${old.mark ? `?since=${encodeURIComponent(old.mark)}` : ''}`, { cache: 'no-store', signal: AbortSignal.timeout(120_000),
    headers: { Authorization: `Bearer ${token}`, ...(old.etag ? { 'If-None-Match': old.etag } : {}) } });
  const done = { n, ok: res.ok || res.status === 304, imports: res.headers.get('X-Weft-Imports') || '' };
  if (res.status === 304) old.mark = res.headers.get('X-Weft-Mark') || old.mark; // the same list, maybe under another run of the archive
  if (!res.ok) return say(done);
  // `gone`: only what changed since the mark came; without it the list is whole
  const got = await res.json() as { chats?: OldChat[]; gone?: string[] };
  const chats = got.chats || [], now = new Set(chats.map((c) => c.id));
  const gone = (got.gone || [...old.rows.keys()].filter((id) => !now.has(id))).filter((id) => old!.rows.delete(id));
  const fresh = chats.filter((c) => { const was = old!.rows.get(c.id)?.sig, is = row(c); old!.rows.set(c.id, is); return is.sig !== was; });
  give(fresh, gone);
  old.mark = res.headers.get('X-Weft-Mark') || '';
  old.etag = res.headers.get('ETag') || '';
  say(done);
  await kv('readwrite', (st) => st.put({ user, chats: [...old!.rows.values()].map((r) => r.chat), mark: old!.mark, etag: old!.etag } satisfies OldChats, 'archive')).catch(() => {});
}

// One at a time, but the archive's list on its own: asus may take seconds with it, and no chat's older messages wait for that.
const queues: Record<'chats' | 'archive', Promise<unknown>> = { chats: Promise.resolve(), archive: Promise.resolve() };
let resting: ReturnType<typeof setTimeout> | undefined;
self.onmessage = (e: MessageEvent<Ask>) => {
  const m = e.data;
  if (m.op === 'page') {
    clearTimeout(resting);
    resting = setTimeout(() => { last = null; }, 60_000);
  }
  if (m.op === 'part') { parts.set(m.id, [...(parts.get(m.id) || []), ...m.events]); return; }
  const of = m.op === 'archive' ? 'archive' : 'chats';
  queues[of] = queues[of].then(async () => {
    if (m.op === 'add') { await add(m.id, m.sent); say({ n: m.n, ok: true }); }
    else if (m.op === 'archive') await archive(m.n, m.user, m.token);
    else say({ n: m.n, page: await page(m.id, new Set(m.have.split('\n')), m.need, m.limit) });
  }).catch((err: unknown) => say({ n: m.n, ok: false, full: (err as DOMException | null)?.name === 'QuotaExceededError' }));
};
