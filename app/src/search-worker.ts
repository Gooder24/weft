// The worker that searches old messages on the device (main/52-search-in-the-device.ts starts it and asks it): it
// reads every chat's kept history (IndexedDB weft-offline, hist:<id>) into the index of device-search.ts, off the
// window's own thread, and reads a found message back from its copy. Nothing here asks asus. The index of each chat is
// kept beside its copy (words:<id>), as reading and splitting hundreds of thousands of messages at every start took a
// slow laptop's core for 8 s. Whoever writes the copy puts a number there instead (keep-worker.ts), so an index is always
// of the copy beside it.
// A question never waits for a copy: what was written again is indexed while nobody asks, and a question that comes
// meanwhile is answered in between.
//   in:  { op: 'load' }                      read every copy                    out: { op: 'ready', rooms, messages, upTo }
//        { op: 'room', id }                  hist:<id> was written again        out: { op: 'ready', … } once indexed (`upTo`: how many `room`s are in, -1 while some wait)
//        { op: 'soon' }                      Ctrl+K opened: a question is near
//        { op: 'find', n, stems, limit }     the newest messages with the stems out: { op: 'found', n, hits: [{ ev, text, by? }] }
//        { op: 'said', n, ids: [room, id][] } these messages as the copies hold them out: { op: 'said', n, said: ({ sender, gone?, edits: [{ id, at, text }] } | null)[] }
import { WORDS_FORM, chunkOf, chunkSteps, editsFor, editsOf, findIn, goneOf, keptText, slimHit, type Chunk, type KeptEv } from './device-search.ts';

type Question = { op: 'find'; n: number; stems: string[]; limit: number } | { op: 'said'; n: number; ids: [string, string][] };
type Ask = Question | { op: 'load' } | { op: 'soon' } | { op: 'room'; id: string };
const say = (m: unknown) => (self as unknown as { postMessage: (m: unknown) => void }).postMessage(m);

let db: Promise<IDBDatabase> | null = null;
const store = async (mode: IDBTransactionMode = 'readonly') => (await (db ||= new Promise<IDBDatabase>((resolve, reject) => {
  const req = indexedDB.open('weft-offline', 1);
  req.onupgradeneeded = () => req.result.createObjectStore('kv');
  req.onsuccess = () => resolve(req.result);
  req.onerror = () => reject(req.error);
}))).transaction('kv', mode).objectStore('kv');
const ask = <T>(req: IDBRequest<T>) => new Promise<T>((resolve, reject) => { req.onsuccess = () => resolve(req.result); req.onerror = () => reject(req.error); });

const chunks = new Map<string, Chunk>();
/** The copies last read for their found messages (the small chats': a big one's are in its index): at most this many
 *  events, and none once nobody asked for a minute. */
const HELD = 20000;
const held = new Map<string, { events: KeptEv[]; edits: Map<string, KeptEv>; gone: Set<string> }>();

let messages = 0;
function put(id: string, c: Chunk | null) {
  messages += (c?.at.length || 0) - (chunks.get(id)?.at.length || 0);
  if (c) chunks.set(id, c); else chunks.delete(id);
}
const index = (id: string, events: KeptEv[]) => put(id, events.length ? chunkOf(id, events) : null);

/** What lies at words:<id>: a chat's index, or the number its copy was written under since. */
type Words = { v: number; chunk: Chunk } | number | undefined;
const mark = (w: Words) => (typeof w === 'number' ? w : 0);
const isIndex = (w: Words): w is { v: number; chunk: Chunk } => typeof w === 'object' && w.v === WORDS_FORM;
/** These chats' copies, and the mark each was read under. */
async function read(ids: string[]) {
  const st = await store();
  return Promise.all(ids.map(async (id) => {
    const [events, words] = await Promise.all([ask(st.get(`hist:${id}`) as IDBRequest<KeptEv[] | undefined>), ask(st.get(`words:${id}`) as IDBRequest<Words>)]);
    return { id, events: events || [], mark: mark(words) };
  }));
}
/** Keeps these chats' indexes on the device, unless a copy was written since it was read (or another window of Weft
 *  kept its index meanwhile, which may be of a newer one). */
async function keepWords(of: { id: string; mark: number }[]) {
  const st = await store('readwrite');
  await Promise.all(of.map(async ({ id, mark: was }) => {
    const chunk = chunks.get(id), key = `words:${id}`, now = await ask(st.get(key) as IDBRequest<Words>);
    if (chunk && mark(now) === was && !isIndex(now)) await ask(st.put({ v: WORDS_FORM, chunk } satisfies Words, key));
  })).catch(() => {}); // no room on the device: indexed again at the next start
}

const ofKind = (kind: string, after = '') => IDBKeyRange.bound(`${kind}:${after}`, `${kind}:\uffff`, !!after);
async function load() {
  const lack = new Set((await ask((await store()).getAllKeys(ofKind('hist'))) as string[]).map((key) => key.slice(5)));
  // some per transaction: the window's own writes get their turn in between
  for (let after = '', more = true; more;) {
    const st = await store(), range = ofKind('words', after);
    const [keys, words] = await Promise.all([ask(st.getAllKeys(range, 200)) as Promise<string[]>, ask(st.getAll(range, 200) as IDBRequest<Words[]>)]);
    words.forEach((w, i) => { const id = keys[i]!.slice(6); if (isIndex(w) && lack.delete(id)) put(id, w.chunk); });
    more = keys.length === 200;
    after = keys.at(-1)?.slice(6) || '';
  }
  const ids = [...lack];
  for (let i = 0; i < ids.length; i += 50) {
    const got = await read(ids.slice(i, i + 50));
    for (const { id, events } of got) index(id, events);
    await keepWords(got);
  }
}

async function copyOf(id: string) {
  let c = held.get(id);
  held.delete(id);
  if (!c) {
    const { events } = (await read([id]))[0]!;
    const gone = goneOf(events);
    c = { events, gone, edits: editsOf(events, gone) };
  }
  held.set(id, c); // the newest last; the oldest go once there are too many
  let n = 0;
  for (const h of held.values()) n += h.events.length;
  for (const [key, h] of held) {
    if (n <= HELD || key === id) break;
    held.delete(key);
    n -= h.events.length;
  }
  return c;
}

async function find(stems: string[], limit: number) {
  // A copy written since it was indexed (its `room` is on its way) is indexed again, and the search asked once more.
  for (let turn = 0; ; turn++) {
    const hits: { ev: KeptEv; text: string; by?: string }[] = [];
    let again = false;
    for (const f of findIn(chunks.values(), stems, limit)) {
      const chunk = chunks.get(f.room)!;
      if (chunk.slim) { hits.push(slimHit(chunk, f.k)); continue; }
      const c = await copyOf(f.room);
      if (c.events.length !== chunks.get(f.room)?.total) { index(f.room, c.events); again = true; continue; }
      const ev = c.events[f.pos]!;
      const edit = c.edits.get(ev.event_id);
      hits.push({ ev: { ...ev, room_id: f.room }, text: keptText(ev, edit), ...(edit ? { by: edit.event_id } : {}) });
    }
    if (!again || turn >= 2) return hits;
  }
}

/** Each message as its chat's copy holds it: its sender, whether it was removed, and its edits by that sender that
 *  were not removed, newest first, each with what the message says by it; null for a message no copy holds. */
async function said(ids: [string, string][]) {
  const out: ({ sender: string; gone?: boolean; edits: { id: string; at: number; text: string }[] } | null)[] = [];
  for (const [room, id] of ids) {
    const c = chunks.get(room), k = c?.slim ? c.slim.ids.indexOf(id) : -1;
    // a big chat's message that was never edited is answered from the index, without reading its copy
    if (c && k >= 0 && !c.by?.has(k)) { out.push({ sender: slimHit(c, k).ev.sender || '', edits: [] }); continue; }
    const kept = c ? await copyOf(room) : null, ev = kept?.events.find((x) => x.event_id === id);
    if (!ev) { out.push(null); continue; }
    const gone = kept!.gone.has(id) || !!ev.unsigned?.redacted_because;
    const edits = kept!.edits.has(id) ? editsFor(kept!.events, ev, kept!.gone) : [];
    out.push({ sender: ev.sender || '', ...(gone ? { gone } : {}), edits: edits.map((x) => ({ id: x.event_id, at: x.origin_server_ts, text: keptText(ev, x) })) });
  }
  return out;
}

/** After a question the next letter is near: a copy is read again once it was quiet this long (ms), as reading a long
 *  chat's is one piece of work no question gets into. */
const QUIET = 1000;
const questions: Question[] = [];
/** The chats whose copy was written since it was indexed. */
const behind = new Set<string>();
let quietAt = 0, heard = 0, told = 0, working = false, wake = () => {}, resting: ReturnType<typeof setTimeout> | undefined;
const wait = (ms: number) => new Promise<void>((done) => { wake = done; setTimeout(done, ms); });
const tell = () => { told = performance.now(); say({ op: 'ready', rooms: chunks.size, messages, upTo: behind.size ? -1 : heard }); };

async function answer() {
  for (let m; (m = questions.shift());) {
    try { say(m.op === 'find' ? { op: 'found', n: m.n, hits: await find(m.stems, m.limit) } : { op: 'said', n: m.n, said: await said(m.ids) }); }
    catch { say(m.op === 'find' ? { op: 'found', n: m.n, hits: null } : { op: 'said', n: m.n, said: null }); }
  }
}
async function indexAgain(id: string) {
  const [got] = await read([id]), { events } = got!;
  held.delete(id);
  if (!events.length) return put(id, null);
  const steps = chunkSteps(id, events);
  for (let till = performance.now() + 8; ;) {
    const step = steps.next();
    if (step.done) { put(id, step.value); return keepWords([got!]); }
    if (performance.now() < till) continue;
    await wait(0);
    await answer();
    till = performance.now() + 8;
  }
}
async function work(first?: () => Promise<void>) {
  if (working) return wake();
  working = true;
  try {
    if (first) { await first(); tell(); }
    for (;;) {
      await answer();
      const [id] = behind;
      if (id === undefined) break;
      const rest = quietAt - performance.now();
      if (rest > 0) { await wait(rest); continue; }
      behind.delete(id); // before it is read: a write after that puts it back
      await indexAgain(id);
      if (!behind.size || performance.now() - told > 2000) tell();
    }
  } catch (err) { say({ op: 'failed', why: String(err) }); }
  working = false;
}
self.onmessage = (e: MessageEvent<Ask>) => {
  const m = e.data;
  clearTimeout(resting);
  resting = setTimeout(() => held.clear(), 60_000);
  if (m.op === 'load') return void work(load);
  if (m.op === 'room') { heard++; behind.add(m.id); held.delete(m.id); }
  else { quietAt = performance.now() + QUIET; if (m.op !== 'soon') questions.push(m); }
  void work();
};
