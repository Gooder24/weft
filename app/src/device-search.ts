// The index Ctrl+K searches old messages in on the device: the copies of every chat's history (IndexedDB hist:<id>,
// main/03-offline.ts) as words, held by search-worker.ts. A message matches as Ctrl+K matches loaded ones: each word of
// the query starts one of its words. No Weft state here: the worker and tests use it as it is.
import { chatNote } from './chat-note.ts';
import { wordsIn } from './words.ts';

/** A kept message as hist:<id> holds it (an Ev), as far as search reads it. */
export interface KeptEv {
  event_id: string; type?: string; sender?: string; origin_server_ts: number; state_key?: string; redacts?: string; archived?: boolean; note?: boolean;
  room_id?: string; unsigned?: { redacted_because?: unknown }; content?: Record<string, unknown>;
}
/** One chat's messages for search. `text`: per message " word word…" (each word once), the messages joined by "\n";
 *  `at`: where each starts in it; `ts`: its time; `pos`: its place in the copy; `total`: how many events the copy held;
 *  `slim`: a big chat's messages as they are listed. */
export interface Chunk { room: string; total: number; text: string; at: Int32Array; ts: Float64Array; pos: Int32Array; slim?: Slim;
  /** message (its place `k`) -> the edit whose words it is found by: its id and time */
  by?: Map<number, [string, number]> }
/** A big chat's messages as Ctrl+K lists them, so a found one is not read back from its copy (a copy of tens of
 *  thousands of messages takes a moment to read): per message its id, its sender (a place in `senders`), whether it
 *  came from the archive, and its text as UTF-8 in `text` from `tat[k]` to `tat[k + 1]`. */
export interface Slim { ids: string[]; who: Uint16Array; senders: string[]; old: Uint8Array; text: Uint8Array; tat: Int32Array }
/** The form a chat's index is kept in on the device (words:<id>, search-worker.ts). What is read of a message (keptText,
 *  words.ts) or a Chunk's shape changed: one more, and every chat is indexed again. Also after a return to a release
 *  from before 2026-12-24 18:43 (deploy-app --back), which writes a chat's copy without marking its index as old. */
export const WORDS_FORM = 3;
/** From this many events on a chat's copy is big. */
export const BIG = 2000;
/** A message found: its chat, its place among the chat's messages (`k`) and in the chat's copy (`pos`), its time. */
export interface Found { room: string; k: number; pos: number; ts: number }

const str = (v: unknown) => (typeof v === 'string' ? v : '');
const relOf = (ev: KeptEv) => ev.content?.['m.relates_to'] as { rel_type?: string; event_id?: string } | undefined;

/** The ids a copy's removals took away (messages and edits alike). */
export function goneOf(events: KeptEv[]) {
  const gone = new Set<string>();
  for (const ev of events) if (ev.type === 'm.room.redaction') gone.add(ev.redacts || str(ev.content?.redacts));
  return gone;
}

/** The newest edit of each edited message of a copy, by the message's id. An edit that was removed itself changes
 *  nothing, nor one by somebody else than the message's sender (as the room's model reads it, main/07-batches.ts). */
export function editsOf(events: KeptEv[], gone = goneOf(events)) {
  const edits = new Map<string, KeptEv>(), by = new Map<string, string | undefined>();
  for (const ev of events) { const rel = relOf(ev); if (rel?.rel_type === 'm.replace' && rel.event_id) by.set(rel.event_id, undefined); }
  if (by.size) for (const ev of events) if (by.has(ev.event_id)) by.set(ev.event_id, ev.sender);
  for (const ev of events) {
    const rel = relOf(ev);
    if (rel?.rel_type !== 'm.replace' || !rel.event_id || gone.has(ev.event_id) || ev.unsigned?.redacted_because || by.get(rel.event_id) !== ev.sender) continue;
    const was = edits.get(rel.event_id);
    if (!was || was.origin_server_ts <= ev.origin_server_ts) edits.set(rel.event_id, ev);
  }
  return edits;
}

/** What a kept message says, as Ctrl+K lists it (messageSummary's text for the kinds that have words): its text as
 *  edited, without the quote it answers; a file's caption or name; a poll's question. '' for what has none, and for an
 *  old line about the chat itself (chat-note.ts), which is no message. */
export function keptText(ev: KeptEv, edit?: KeptEv): string {
  if (ev.state_key !== undefined || ev.unsigned?.redacted_because) return '';
  const c = (edit?.content?.['m.new_content'] as Record<string, unknown> | undefined) || ev.content || {};
  const body = str(c.body);
  if (ev.archived && (ev.note || chatNote(body))) return '';
  if (ev.type !== 'm.room.message') {
    const poll = (c['org.matrix.msc3381.poll.start'] ?? c['m.poll.start']) as { question?: Record<string, unknown> } | undefined;
    return poll ? body || str(poll.question?.['org.matrix.msc1767.text']) || str(poll.question?.['m.text']) : '';
  }
  const kind = str(c.msgtype);
  if (kind === 'm.image' || kind === 'm.video' || kind === 'm.audio' || kind === 'm.file') {
    const name = str(c.filename);
    return (name && body && body !== name ? body : '') || (kind === 'm.file' ? name || body : '');
  }
  return body.replace(/^(> .*\n)+\n/, '').replace(/\s+/g, ' ').trim();
}

/** A message's edits in its chat's copy that count (by its sender, not removed), newest first. */
export function editsFor(events: KeptEv[], ev: KeptEv, gone = goneOf(events)) {
  return events.filter((x) => {
    const rel = relOf(x);
    return rel?.rel_type === 'm.replace' && rel.event_id === ev.event_id && x.sender === ev.sender && !gone.has(x.event_id) && !x.unsigned?.redacted_because;
  }).sort((a, b) => b.origin_server_ts - a.origin_server_ts);
}

/** A chat's copy as search reads it: edits and reactions are no messages, a removed message has no words. */
export function chunkOf(room: string, events: KeptEv[]): Chunk {
  for (const work = chunkSteps(room, events); ;) { const step = work.next(); if (step.done) return step.value; }
}
/** The same some messages at a time: at each `yield` a question may come between. */
export function* chunkSteps(room: string, events: KeptEv[]): Generator<void, Chunk, void> {
  const gone = goneOf(events), edits = editsOf(events, gone);
  const parts: string[] = [], at: number[] = [], ts: number[] = [], pos: number[] = [];
  const big = events.length >= BIG, texts: Uint8Array[] = [], senders = new Map<string, number>(), who: number[] = [];
  const by = new Map<number, [string, number]>();
  const enc = new TextEncoder();
  let len = 0;
  for (let i = 0; i < events.length; i++) {
    if (i % 256 === 255) yield;
    const ev = events[i]!;
    if (gone.has(ev.event_id) || relOf(ev)?.rel_type === 'm.replace') continue;
    const edit = edits.get(ev.event_id), text = keptText(ev, edit);
    const words = text && [...new Set(wordsIn(text))].join(' ');
    if (!words) continue;
    if (edit) by.set(at.length, [edit.event_id, edit.origin_server_ts]);
    at.push(len);
    ts.push(ev.origin_server_ts);
    pos.push(i);
    parts.push(` ${words}`);
    len += words.length + 2;
    if (!big) continue;
    texts.push(enc.encode(text));
    const sender = ev.sender || '';
    if (!senders.has(sender)) senders.set(sender, senders.size);
    who.push(senders.get(sender)!);
  }
  const c: Chunk = { room, total: events.length, text: parts.join('\n'), at: Int32Array.from(at), ts: Float64Array.from(ts), pos: Int32Array.from(pos) };
  if (by.size) c.by = by;
  if (big) {
    const tat = new Int32Array(texts.length + 1);
    texts.forEach((t, k) => { tat[k + 1] = tat[k]! + t.length; });
    const text = new Uint8Array(tat[texts.length]!);
    texts.forEach((t, k) => text.set(t, tat[k]!));
    c.slim = { ids: pos.map((i) => events[i]!.event_id), who: Uint16Array.from(who), senders: [...senders.keys()], old: Uint8Array.from(pos, (i) => (events[i]!.archived ? 1 : 0)), text, tat };
  }
  return c;
}

/** A found message of a big chat as its copy holds it, as far as Ctrl+K reads it, with the text it lists. */
export function slimHit(c: Chunk, k: number): { ev: KeptEv; text: string; by?: string } {
  const s = c.slim!, text = new TextDecoder().decode(s.text.subarray(s.tat[k]!, s.tat[k + 1]!)), by = c.by?.get(k);
  return { text, ...(by ? { by: by[0] } : {}), ev: { event_id: s.ids[k]!, room_id: c.room, type: 'm.room.message', sender: s.senders[s.who[k]!]!, origin_server_ts: c.ts[k]!,
    content: { msgtype: 'm.text', body: text }, ...(s.old[k] ? { archived: true } : {}) } };
}

/** The newest `limit` messages in which every stem starts a word, newest first. The longest stem is looked for
 *  through each chat's text; the others only inside a message that has it. */
export function findIn(chunks: Iterable<Chunk>, stems: string[], limit: number): Found[] {
  const needles = [...new Set(stems)].filter(Boolean).map((s) => ` ${s}`).sort((a, b) => b.length - a.length);
  const first = needles[0];
  if (!first) return [];
  const rest = needles.slice(1);
  const found: Found[] = [];
  for (const c of chunks) {
    const { text, at } = c;
    let k = 0;
    for (let p = text.indexOf(first); p >= 0;) {
      while (k + 1 < at.length && at[k + 1]! <= p) k++;
      const end = k + 1 < at.length ? at[k + 1]! : text.length + 1; // where the next message starts
      if (!rest.length || rest.every((n) => text.substring(at[k]!, end - 1).includes(n))) found.push({ room: c.room, k, pos: c.pos[k]!, ts: c.ts[k]! });
      if (end > text.length) break;
      p = text.indexOf(first, end);
    }
  }
  return found.sort((a, b) => b.ts - a.ts).slice(0, limit);
}
