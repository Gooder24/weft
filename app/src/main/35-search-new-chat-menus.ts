import { T } from '../i18n.ts';
import { plain, stemOf, wordsIn } from '../words.ts';
import { APPS, BOXES, LINKS, S, archivedEvent, bareName, batchWindow, bodyOf, call, contentOf, createGroup, cutOf, deviceFind, deviceHolds, deviceHoldsAll, deviceSaid, discordContacts, dmPartner, entries, entryAvatar, entryLists, entryListSteps, entryPreview, finished, groupOf, h, hiddenApps, iconOf, isChat, isHeld, isRedacted, joinedPeople, jumpTo, jumpToArchived, listDate, listScroll, loadEduSchool, memberName, mergedTitle, messageSummary, mixedMail, nameOf, networkName, opened, pointerMoved, prov, q, refreshArchiveChats, refreshLinks, relayOpts, relayToggle, remoteAsk, remoteSearch, remoteSwitch, remoteTargets, render, roomAvatar, roomPic, roomModel, searchGifs, select, targetKey, threads, afterEvents, renderPanel } from './all.ts';
import type { Archived } from './all.ts';
import type { BridgeContact, Child, Entry, Ev, MergeGroup, Overlay, Room, RoomModel, SearchBase, SearchHit, SearchItem, SearchNarrow, SearchRow, NameParts, SearchScan } from '../types.ts';
// ------------------------------------------------------------------ search, new chat, menus

/** A section of Ctrl+K's results: its title and its rows. */
type Section = [string, SearchRow[]];
/** A message row of Ctrl+K's results: it has its event, its text and, once drawn, its sender. */
type MsgRow = SearchRow & { ev: Ev; text: string };
/** The homeserver's full-text search answer: the events it found. */
interface SearchReply { search_categories?: { room_events?: { results?: { result: Ev }[]; next_batch?: string } } }
/** The archive's search answer: the old messages it found, each with its chat's id. */
interface ArchiveSearch { results?: (Archived & { room: string })[] }
/** The rows Ctrl+K has not drawn yet (searchView): the results box they go into and the builders still to run. */
interface SearchRest { box: HTMLElement; make: (() => Node)[] }
/** A row of Ctrl+N's contact list (contactList): a chat's person, an EduPage person or a bridge's contact. */
export interface ContactRow { name: string; app: string | null | undefined; avatar?: string; key?: string; sortTs?: number; contact?: BridgeContact; note?: string }

// Search runs over every message at each keystroke: the same texts are normalised and split once, not every time.
export const memo = <R>(fn: (text: string) => R, limit = 50000) => { const seen = new Map<string, R>(); return (text?: string | null): R => { const key = String(text || ''); let v = seen.get(key); if (v === undefined) { if (seen.size >= limit) seen.clear(); v = fn(key); seen.set(key, v); } return v; }; };
export const norm = memo(plain);
export const wordsOf = memo(wordsIn);
/** How well a name matches: 0 starts with the whole query, 1 every word of it starts a word, 2 contained, -1 not. */
export function nameScore(text: string, query: string): number {
  return partsScore(partsOf(text), query, query.split(/\s+/).filter(Boolean));
}
/** Beeper's name match: the word is anywhere in the name; from five letters on, one typo is forgiven
 * (a letter changed, added, dropped, or two neighbours swapped). One pass over the name: the edit distance of the
 * word to the best piece of the name ending at each letter, without cutting the name into pieces. */
export const typoRows: [Int32Array, Int32Array, Int32Array] = [new Int32Array(64), new Int32Array(64), new Int32Array(64)];
export function tokenIn(text: string, tok: string): boolean {
  if (text.includes(tok)) return true;
  const m = tok.length;
  if (m < 5) return false;
  // One typo leaves the word's first or second half as it is, or swaps the two letters where they meet: a name with
  // none of the three needs no closer look.
  const half = m >> 1;
  if (!text.includes(tok.slice(0, half)) && !text.includes(tok.slice(half)) && !text.includes(tok.slice(0, half - 1) + tok[half] + tok[half - 1] + tok.slice(half + 1))) return false;
  if (m >= typoRows[0].length) for (let k = 0; k < 3; k++) typoRows[k] = new Int32Array(m + 1);
  let [before, prev, cur] = typoRows; // rows for the name's letters i-2, i-1 and i
  for (let j = 0; j <= m; j++) prev[j] = j; // the word against nothing of the name
  for (let i = 1; i <= text.length; i++) {
    const c = text.charCodeAt(i - 1);
    cur[0] = 0; // the piece may start anywhere
    for (let j = 1; j <= m; j++) {
      const p = tok.charCodeAt(j - 1);
      let d = Math.min(prev[j]! + 1, cur[j - 1]! + 1, prev[j - 1]! + (c === p ? 0 : 1));
      if (i > 1 && j > 1 && c === tok.charCodeAt(j - 2) && text.charCodeAt(i - 2) === p) d = Math.min(d, before[j - 2]! + 1);
      cur[j] = d;
    }
    if (cur[m]! <= 1) return true;
    [before, prev, cur] = [prev, cur, before];
  }
  return false;
}

export let searchTimer: ReturnType<typeof setTimeout> | undefined;
/** The words old messages are asked for, as the archive reads them: each word of the query stemmed, then cut where
 *  it holds anything but letters and digits („e-mail“ asks for „e“ and „mail“). `query` is normalized (norm). */
export const oldStems = (query: string): string[] => query.split(/\s+/).map(stemOf).flatMap((t) => t.split(/[^\p{L}\p{N}]+/u)).filter(Boolean);
/** The id of the message this event is an edit of. */
const editedId = (ev: Ev) => (ev.content?.['m.relates_to']?.rel_type === 'm.replace' ? ev.content['m.relates_to'].event_id : undefined);
/** Answers of the device, asus and its archive come one after another: they are listed together. */
let answersTimer: ReturnType<typeof setTimeout> | 0 = 0;
const answered = (o: Overlay) => { answersTimer ||= setTimeout(() => { answersTimer = 0; if (S.overlay === o) overlayRedraw(o); }, 40); };
export function deviceAsk(o: Overlay) {
  const query = (o.query || '').trim();
  if (query.length < 2) return;
  deviceFind(oldStems(norm(query).trim())).then((hits) => {
    if (!hits || S.overlay !== o || o.query!.trim() !== query) return;
    o.device = hits;
    answered(o);
  });
}
/** Older messages than the app holds come from the device's copies of the chats (main/52-search-in-the-device.ts).
 * While the device lacks some of them, also as before: from the homeserver's full-text search, and those older than
 * the homeserver has (the bridges' older pages, the exports) from the archive's (server/archive on asus). */
export function serverSearch(o: Overlay): void {
  clearTimeout(searchTimer);
  const query = o.query!.trim();
  if (query.length < 2) { o.server = []; o.archive = []; o.device = []; o.said = undefined; return; }
  const current = () => S.overlay === o && o.query!.trim() === query;
  deviceAsk(o);
  // Every old message is on the device: asus is not asked.
  if (deviceHoldsAll()) { o.server = []; o.archive = []; return; }
  searchTimer = setTimeout(() => {
    call<SearchReply>('POST', '/search', { search_categories: { room_events: { search_term: query, order_by: 'recent', event_context: { before_limit: 0, after_limit: 0 } } } }).then(async (data) => {
      if (!current()) return;
      // The server searches everything; a message waiting for its batch stays out of sight here too.
      // Filtered where they are listed: a window or a „Práca“ mark changes what is held while the search stays open.
      const found = (data.search_categories?.room_events?.results || []).map((x) => x.result);
      // The homeserver finds a message by any text it ever had, and an edit as an event of its own. What it found
      // of messages that are not loaded is read against the device's copies (foundNow): who wrote it, what it says now.
      const apart = found.filter((ev) => ev.room_id !== S.roomId && S.rooms.get(ev.room_id!)?.events.has(editedId(ev) ?? ev.event_id) === false);
      const said = apart.length ? await deviceSaid(apart.map((ev): [string, string] => [ev.room_id!, editedId(ev) ?? ev.event_id])) : null;
      if (!current()) return;
      o.server = found;
      o.said = new Map(apart.flatMap((ev, i) => (said?.[i] ? [[ev.event_id, said[i]] as const] : [])));
      answered(o);
    }, () => {}); // local results stay
    fetch(`/_archive/search?q=${q(norm(query).split(/\s+/).map(stemOf).join(' '))}&limit=100`, { headers: { Authorization: `Bearer ${S.token}` } })
      .then((res) => (res.ok ? res.json() as Promise<ArchiveSearch> : null)).then(async (data) => {
        if (!current() || !data) return;
        await refreshArchiveChats((data.results || []).some((a) => !S.rooms.has(a.room)));
        if (!current()) return;
        o.archive = (data.results || []).map((a): [Room | undefined, Archived] => [S.rooms.get(a.room), a]).filter(([r]) => r).map(([r, a]) => archivedEvent(r!, a));
        answered(o);
      }, () => {});
  }, 250);
}

// Each chat's messages as search sees them (summary, its words, resolved content): a keystroke then only compares words
// instead of summarising and splitting every message again. A new message costs one row, the others stay as they are.
const searchRowsOf = new WeakMap<RoomModel, SearchHit[]>();
const rowOf = new WeakMap<Ev, SearchHit>();
const rowWords = (text: string) => wordsIn(text).map((w) => ` ${w}`).join('');
/** One chat's rows, gathered some messages at a time: at each `yield` a key or a frame may come between. */
function* searchRows(m: RoomModel): Generator<void, SearchHit[], void> {
  const had = searchRowsOf.get(m);
  if (had) return had;
  const rows: SearchHit[] = [];
  let done = 0; // since the last pause: a row made takes as long as eight only looked at
  for (const ev of m.messages) {
    if (++done >= 256) { done = 0; yield; }
    if (ev.pending || isRedacted(m, ev)) continue;
    const content = contentOf(m, ev);
    let row = rowOf.get(ev);
    // a voice message's length is known once its player measured it
    if (!row || row.content !== content || content.msgtype === 'm.audio') {
      const text = messageSummary(m, ev);
      rowOf.set(ev, row = { ev, text, words: rowWords(text), content });
      done += 7;
    }
    rows.push(row);
  }
  searchRowsOf.set(m, rows);
  return rows;
}
/** A key or click waits for the page to be free (Chromium says so; elsewhere nobody does). */
export const keyWaits = (): boolean => !!(navigator as { scheduling?: { isInputPending?: () => boolean } }).scheduling?.isInputPending?.();
/** Goes on with work cut into steps for `ms` at most, less when a key waits: whether it is done. */
export const runFor = (work: Generator<void, unknown, void>, ms: number): boolean => {
  const end = performance.now() + ms;
  while (!work.next().done) if (performance.now() > end || (ms < Infinity && keyWaits())) return false;
  return true;
};
const idleWork: Generator<void, unknown, void>[] = [];
/** Works something out ahead in the page's idle moments, 8 ms at a time; what was asked for first is done first. */
export function inIdle(work: Generator<void, unknown, void>) {
  if (idleWork.push(work) > 1) return;
  const idle = globalThis.requestIdleCallback || ((fn) => setTimeout(() => fn({ timeRemaining: () => 8 } as IdleDeadline), 50));
  const step = (deadline: IdleDeadline) => {
    try { if (runFor(idleWork[0]!, Math.min(8, deadline.timeRemaining() - 2))) idleWork.shift(); }
    catch (err) { idleWork.shift(); console.error(err); }
    if (idleWork.length) idle(step);
  };
  idle(step);
}

/** What search reads of Weft's data: when none of it changed, a render (a picture loaded, the list scrolled) leaves
 *  search what it gathered. Rooms change their version, account data is replaced, never changed in place. */
export function searchSig(): unknown[] {
  let v = 0;
  for (const r of S.rooms.values()) v += r.version;
  // The minute: a reminder that came due brings its chat back.
  return [S.rooms.size, v, S.archiveGen, localStorage.getItem('ep_hidden_apps'), S.events.size, S.names.size, S.selected, batchWindow().cut, Math.floor(Date.now() / 60e3), S.userId, ...Object.keys(S.account), ...Object.values(S.account)];
}
export const sameSig = (a: unknown[], b: unknown[]): boolean => a.length === b.length && a.every((x, i) => x === b[i]);
/** The chats Ctrl+K gathered last: opened again, it starts from them. */
let lastBase: SearchBase | null = null;
/** What search needs of every chat, gathered once while Weft's data stays the same: typing redraws only the
 *  overlay, so each keystroke just compares words. `recent`: only what the empty field lists (recent chats). */
export function searchBase(o: Overlay, recent = false): SearchBase {
  const sig = searchSig();
  const last = lastBase?.user === S.userId ? lastBase : null;
  for (const b of [o.base, last]) if (b && (b.all || recent) && sameSig(b.sig, sig)) return (o.base = b);
  if (!recent) {
    // A key never waits for all chats to be gathered again: it searches what was, and what came since follows
    // (searchRedrawSoon).
    const was = o.base?.all && o.base.user === S.userId ? o.base : last;
    if (was) { searchRedrawSoon(o); return (o.base = was); }
    return (o.base = lastBase = finished(searchBaseSteps()));
  }
  // The empty field needs no old chat only the archive has, except one opened lately.
  const both = entryLists(false, new Set(opened())), hidden = hiddenApps();
  return (o.base = { sig, user: S.userId, all: false, list: both.flat.filter((e) => !hidden.has(e.app as string)), merged: new Map(both.merged.map((e): [string, Entry] => [e.merged!.id, e])), items: [] });
}
/** Every chat for search, gathered some at a time. Each chat of a merged person on its own (its name and messages);
 *  `onePerPerson` shows the person as one row. */
function* searchBaseSteps(): Generator<void, SearchBase, void> {
  const sig = searchSig(), user = S.userId, hidden = hiddenApps();
  const both = yield* entryListSteps(true);
  const list = both.flat.filter((e) => !hidden.has(e.app as string));
  const items: SearchItem[] = [];
  for (const e of list) { items.push(searchItem(e)); if (!(items.length % 50)) yield; }
  return { sig, user, all: true, list, merged: new Map(both.merged.map((e): [string, Entry] => [e.merged!.id, e])), items };
}
/** A name as search compares it: plain, and its words. The names of thousands of chats are read once, not at each letter. */
const nameParts = new Map<string, NameParts>();
function partsOf(name: string): NameParts {
  let x = nameParts.get(name);
  if (!x) {
    if (nameParts.size > 50_000) nameParts.clear();
    nameParts.set(name, x = { name, plain: norm(name), words: wordsOf(name) });
  }
  return x;
}
/** nameScore of a name read before. */
const partsScore = (x: NameParts, query: string, tokens: string[]) => (x.plain.startsWith(query) ? 0 : tokens.every((t) => x.words.some((w) => w.startsWith(t))) ? 1 : x.plain.includes(query) ? 2 : -1);
/** Per chat: its names, a group's members and how its messages are gathered. */
function searchItem(e: Entry): SearchItem {
  const partner = e.kind === 'room' ? dmPartner(e.room) : null;
  return {
    e, partner,
    name: e.kind === 'thread' ? nameOf(e.thread!.root.sender) : e.title,
    partnerName: partner ? networkName(e.room, partner[0]) : '', // a nicknamed person is found by their own name too
    // A merged person is found also by the name the inbox shows for them (the people map's, or one Karchi gave).
    groupName: (() => { const g = e.kind === 'room' && groupOf(e.key); return g ? mergedTitle(g, g.rooms.map((id) => S.rooms.get(id)).filter(Boolean) as Room[]) : ''; })()
      // A mail thread's row is its subject: it is still found by the account it came to.
      || e.room?.mailAddress
      || (e.room?.archiveOnly && e.room.bridgeName && e.room.bridgeName !== e.title ? e.room.bridgeName : ''),
    members: e.kind === 'room' && !partner ? joinedPeople(e.room!).map(([id]) => memberName(e.room, id)) : [],
    rows: e.kind === 'room' ? function* () { return previewOnly(e.room!) ? [] : yield* searchRows(roomModel(e.room!)); }
      : function* () { return [e.thread!.root, ...e.thread!.replies].filter((ev) => !ev.pending).map((ev) => { const text = bodyOf(ev); return { ev, text, words: rowWords(text), content: ev.content }; }); },
  };
}

/** An old chat only the archive has, with nothing loaded but its last message: found here by its name, while its
 *  words asus's archive search finds (thousands of previews would make every first letter slow). */
export const previewOnly = (r: Room) => r.archiveOnly && [...r.events.values()].every((ev) => ev.archivePreview);
// Every chat's search rows are kept ready in idle moments after the data changes, chat by chat, so the first
// letter typed into Ctrl+K does not wait for thousands of messages to be summarised.
export let warmQueued = false;
export function warmSearch() {
  if (warmQueued) return;
  warmQueued = true;
  inIdle((function* () {
    try {
      // the chats' names for the first Ctrl+K; later ones start from what the one before gathered
      if (lastBase?.user !== S.userId) lastBase = yield* searchBaseSteps();
      for (const r of [...S.rooms.values()]) if (isChat(r) && !previewOnly(r)) { yield; yield* searchRows(roomModel(r)); }
    } finally { warmQueued = false; }
  })());
}

const tidy = (body: string) => body.replace(/^(> .*\n)+\n/, '').replace(/\s+/g, ' ').trim();
/** What the homeserver found (a message, or an edit of one) as Ctrl+K lists it: the message, with what it says now.
 *  A loaded message is found in memory as it reads now, so its edit is nothing here; for one that is not loaded the
 *  device's copy (Overlay.said) says who wrote it and what it says, and what sync brought since goes over that.
 *  null: nothing to list (removed in the copy or since, an edit removed since, somebody else's edit). Without the copy's word the result
 *  stays what the homeserver gave. */
function foundNow(o: Pick<Overlay, 'said'>, r: Room, ev: Ev): { ev: Ev; text: string } | null {
  const of = editedId(ev), id = of ?? ev.event_id, m = roomModel(r), copy = o.said?.get(ev.event_id);
  if (r.events.has(id) || m.redacted.has(ev.event_id) || m.redacted.has(id) || copy?.gone) return null;
  let hit = ev, text = String(ev.content.body).replace(/^(> .*\n)+\n/, '');
  // the newest edit of the message in the copy that was not removed since
  const kept = copy?.edits.find((x) => !m.redacted.has(x.id));
  if (of && copy) {
    const says = ev.content['m.new_content'];
    if (copy.sender !== ev.sender || typeof says?.body !== 'string') return null;
    hit = { ...ev, event_id: of, content: says };
    text = kept && kept.id !== ev.event_id && kept.at > ev.origin_server_ts ? kept.text : tidy(says.body);
  } else if (kept) text = kept.text;
  const since = m.editsApart.get(id), says = since?.sender === (copy?.sender ?? hit.sender) ? since.content?.['m.new_content']?.body : undefined;
  return { ev: hit, text: typeof says === 'string' ? tidy(says) : text };
}
/** What a found message that is not loaded says now. Sync may have brought, since its copy was written or the server
 *  indexed it, its removal or the removal of the edit (`edit`) the copy found it by (null: it is not found here;
 *  asus, asked meanwhile, finds it by what it says again) or an edit (it is found by its new words). */
function saysNow(r: Room, ev: Ev, text: string, edit?: string) {
  if (r.archiveOnly) return text;
  const m = roomModel(r);
  if (m.redacted.has(ev.event_id) || (edit && m.redacted.has(edit))) return null;
  const by = m.editsApart.get(ev.event_id), now = by?.sender === ev.sender ? by.content?.['m.new_content']?.body : undefined;
  return typeof now === 'string' ? tidy(now) : text;
}
/** So many old messages of one conversation are listed at most, the newest ones. */
const CHAT_HITS = 1000;
/** The messages of these chats that have every word of `query` and are not loaded, newest first (Ctrl+F's whole
 *  conversation, main/49-chat-find.ts): from the device's copies when they hold the chats, else asus's two searches, as
 *  in Ctrl+K. Nothing is loaded into the chats and no bridge is asked. `cut`: there may be more; null: nobody answered. */
export async function searchChats(rooms: Room[], query: string): Promise<{ found: Ev[]; cut: boolean } | null> {
  const stems = oldStems(norm(query).trim()), fits = (text: string) => stems.every((s) => wordsOf(text).some((w) => w.startsWith(s)));
  const of = new Map(rooms.map((r) => [r.id, r])), found = new Map<string, Ev>();
  if (!stems.length) return { found: [], cut: false };
  const add = (r: Room, ev: Ev, text: string | null) => { if (text !== null && fits(text) && (ev.archived || !isHeld(ev, cutOf(r.id)))) found.set(ev.event_id, ev); };
  const list = (cut: boolean) => ({ found: [...found.values()].sort((a, b) => b.origin_server_ts - a.origin_server_ts), cut });
  const hits = await deviceHolds(rooms) ? await deviceFind(stems, CHAT_HITS, [...of.keys()]) : null;
  if (hits) {
    for (const { ev, text, by } of hits) {
      const r = of.get(ev.room_id!), cur = r?.events.get(ev.event_id);
      if (!r || (cur && !cur.archivePreview)) continue; // a loaded one is looked for as it reads now
      if (ev.sender.startsWith('@archive/') && !S.names.has(ev.sender)) S.names.set(ev.sender, ev.sender.slice(9)); // as archivedEvent names it
      add(r, ev, saysNow(r, ev, text, by));
    }
    return list(hits.length >= CHAT_HITS);
  }
  if (S.offline) return null;
  let answers = 0, cut = false;
  const live = rooms.filter((r) => !r.archiveOnly).map((r) => r.id);
  const server = async () => {
    const got = (await call<SearchReply>('POST', '/search', { search_categories: { room_events: { search_term: query.trim(), filter: { rooms: live, limit: 500 }, order_by: 'recent', event_context: { before_limit: 0, after_limit: 0 } } } })).search_categories?.room_events;
    const evs = (got?.results || []).map((x) => x.result).filter((ev) => of.has(ev.room_id!) && ev.content?.body);
    const said = await deviceSaid(evs.map((ev): [string, string] => [ev.room_id!, editedId(ev) ?? ev.event_id]));
    const o = { said: new Map(evs.flatMap((ev, i) => (said?.[i] ? [[ev.event_id, said[i]] as const] : []))) };
    for (const ev of evs) { const r = of.get(ev.room_id!)!, now = foundNow(o, r, ev); if (now) add(r, now.ev, now.text); }
    if (got?.next_batch) cut = true;
    answers++;
  };
  const archive = async (r: Room) => {
    const res = await fetch(`/_archive/search?q=${q(stems.join(' '))}&limit=500&room=${q(r.id)}`, { headers: { Authorization: `Bearer ${S.token}` } });
    if (!res.ok) throw new Error('Archive search unavailable');
    const { results = [] } = await res.json() as ArchiveSearch;
    for (const a of results) if (a.room === r.id && !r.events.has(a.id)) add(r, archivedEvent(r, a), a.body);
    if (results.length >= 500) cut = true;
    answers++;
  };
  const asks = [...(live.length ? [server()] : []), ...rooms.map(archive)];
  await Promise.allSettled(asks);
  return answers ? list(cut || answers < asks.length) : null;
}
export function searchResults(o: Overlay): Section[] {
  const query = norm(o.query).trim();
  const base = searchBase(o, !query);
  const { list } = base;
  if (!query) {
    // The chats you had open last come first (even archived ones, Ctrl+Enter archives), the open one is skipped,
    // then the rest by their last message.
    const byKey = new Map(list.map((e): [string, Entry] => [e.key, e]));
    const recent = opened().filter((k) => k !== S.selected).map((k) => byKey.get(k)).filter(Boolean) as Entry[];
    const rest = list.filter((e) => !e.archived && !e.room?.archiveOnly && e.key !== S.selected && !recent.includes(e));
    const open = (x: SearchRow) => x.e.merged?.rooms.includes(S.selected as string);
    // Five at first; going down past the last one (or „Ukáž viac“, or scrolling to the end) shows 20 more.
    const rows = shownPart(o, onePerPerson([...recent, ...rest].map((e) => ({ e })), base.merged).filter((x) => !open(x)), 5, 20);
    // A grown list is drawn whole: a tall window shows all of it with nothing to scroll that would draw the rest.
    if (o.grow) { const grow = o.grow; o.grow = () => grow() && (overlayRedraw(o), searchDrawRest(Infinity), true); }
    o.sections = undefined;
    o.whole = true;
    return [[T('Nedávne'), rows]];
  }
  o.grow = null;
  // Chats whose name matches, then chats with someone whose name matches, then messages. Among the chats a person
  // (a one-to-one chat) comes first, then EduPage messages by their sender (a teacher is a person too), then groups
  // (Karchi, 20. 11.: the teacher above a group named after her); within each the closer
  // name match (the name starts with it, a word does, it is inside) and then the newest. Names that match only with
  // a typo come after all of them ("anna" finds Anna first, Jana and Zuzana last), in the same order of kinds.
  // The names and then the messages are looked through a few milliseconds at a time, so the next key never waits for
  // them; until the names are, what was found before stays.
  const scan = searchStart(o, base, query);
  if (scan.named ? !scan.done : !runFor(scan.work, 8)) searchOn(o, scan);
  // News came under the same words: the whole list on the screen, and the row chosen in it, stay until the new one is whole.
  if (!scan.done && o.whole && o.drawn === o.query) return o.sections!;
  o.whole = scan.done;
  if (!scan.named) return o.sections || [];
  const seen = new Set<string>(), chats = [...scan.chats], groups = scan.groups;
  const messages: MsgRow[] = newest(scan.found, 30);
  // The sender's name is looked up only for the messages shown: a single letter matches thousands.
  const add = (e: Entry, ev: Ev, text: string) => { if (!scan.ids.has(ev.event_id) && !seen.has(ev.event_id)) { seen.add(ev.event_id); messages.push({ e, ev, text }); } };
  const byKey = new Map(list.map((e): [string, Entry] => [e.key, e]));
  const old = oldStems(query), fits = (text: string) => old.every((s) => wordsOf(text).some((w) => w.startsWith(s)));
  for (const ev of o.server || []) {
    if (isHeld(ev, cutOf(ev.room_id!))) continue;
    const e = ev.room_id === S.roomId ? byKey.get(S.rootOf?.get(ev.event_id) as string) : byKey.get(ev.room_id!);
    if (!e || !ev.content?.body) continue;
    const r = S.rooms.get(ev.room_id!), body = String(ev.content.body).replace(/^(> .*\n)+\n/, '');
    if (!r || ev.room_id === S.roomId) { add(e, ev, body); continue; }
    if (r.events.has(ev.event_id) && !editedId(ev)) {
      // a loaded message: listed as it reads now, and not for what it said before its edit or its removal
      const m = roomModel(r), says = m.edits.get(ev.event_id)?.content?.['m.new_content']?.body, text = typeof says === 'string' ? tidy(says) : body;
      if (!m.redacted.has(ev.event_id) && fits(text)) add(e, ev, text);
      continue;
    }
    const now = foundNow(o, r, ev);
    // The homeserver finds a message by what it said once, and a reply by the words it quotes: a result stays only
    // when what it lists fits, by the rule the device's copies are searched with.
    if (now && fits(now.text)) add(e, now.ev, now.text);
  }
  for (const ev of o.archive || []) {
    const e = byKey.get(ev.room_id!);
    if (e?.kind === 'room') add(e, ev, ev.content.body!);
  }
  for (const { ev, text, by } of o.device || []) {
    const e = byKey.get(ev.room_id!), r = e?.kind === 'room' ? e.room! : null;
    // A loaded message is searched above as it is now (edited, removed, held): the copy speaks for the others.
    const cur = r?.events.get(ev.event_id);
    if (!r || (cur && !cur.archivePreview)) continue;
    if (!ev.archived && isHeld(ev, cutOf(r.id))) continue;
    const says = saysNow(r, ev, text, by);
    if (says === null) continue;
    if (ev.sender.startsWith('@archive/') && !S.names.has(ev.sender)) S.names.set(ev.sender, ev.sender.slice(9)); // as archivedEvent names it
    // an answer to what was typed before stays only as far as it fits what is typed now
    if (fits(says)) add(e!, ev, says);
  }
  messages.sort((a, b) => b.ev.origin_server_ts - a.ev.origin_server_ts);
  chats.sort((a, b) => a.rank! - b.rank!); // stable: the newest first within a rank
  const shown = messages.slice(0, 30);
  for (const x of shown) x.sender = x.e.kind === 'room' ? memberName(x.e.room, x.ev.sender) : nameOf(x.ev.sender);
  // Names that match only with a typo come last and few: they are guesses, the messages are not.
  const sure = chats.filter((x) => x.rank! < 9), typo = chats.filter((x) => x.rank! >= 9);
  return o.sections = [[T('Chaty'), onePerPerson(sure, base.merged, query).slice(0, 30)], [T('V skupinách'), groups.slice(0, 30)], [T('Správy'), shown],
    [T('Podobné mená'), onePerPerson(typo, base.merged, query).slice(0, 5)]];
}

/** The search of `query`: the one under way, or a new one not yet begun. */
function searchStart(o: Overlay, base: SearchBase, query: string): SearchScan {
  if (o.scan?.base === base && o.scan.query === query) return o.scan;
  const scan: SearchScan = { base, query, chats: [], groups: [], named: false, found: [], ids: new Set(), done: false, work: null! };
  scan.work = searchSteps(o, base, query, scan);
  return (o.scan = scan);
}
/** A letter was typed: it is on the screen first, then its search begins. */
export function searchTyped(o: Overlay) {
  const query = norm(o.query).trim();
  // What is searched is gathered with the first letter, the recent chats come back with none.
  if (!query || !o.base?.all) return requestAnimationFrame(() => afterEvents(() => { if (S.overlay === o && o.drawn !== o.query) overlayRedraw(o); }));
  const scan = searchStart(o, searchBase(o), query);
  requestAnimationFrame(() => searchOn(o, scan));
}
/** The chats and people whose names match, then the messages. */
function* searchSteps(o: Overlay, base: SearchBase, query: string, scan: SearchScan): Generator<void, void, void> {
  const { chats, groups } = scan;
  const tokens = query.split(/\s+/), stems = tokens.map(stemOf);
  // People are matched on the words of the query only; a lone bracket or dash says nothing about a name.
  const wordTokens = tokens.filter((t) => /[\p{L}\p{N}]/u.test(t));
  const matchName = (x: NameParts, ts: string[]) => ts.every((tok) => tokenIn(x.plain, tok));
  // Typing on narrows: what matches the longer query matched the shorter one too, so only the chats and messages
  // that matched it are looked at again. Not across four to five letters, where a typo starts to be forgiven.
  const last = o.narrow;
  // Every earlier word must hold a letter or digit: a lone "(" leaves names unchecked against a chat's person.
  const narrower = last && last.base === base && tokens.length >= last.tokens.length
    && last.tokens.every((t, i) => /[\p{L}\p{N}]/u.test(t) && tokens[i]!.startsWith(t) && (t.length >= 5 || tokens[i]!.length < 5));
  const from: SearchNarrow['pool'] = narrower ? last!.pool : base.items.map((it) => ({ it }));
  const named = new Set<SearchItem>();
  let n = 0;
  for (const { it } of from) {
    if (!(++n % 25)) yield;
    const { e, partner, name: title, partnerName, groupName, members } = it;
    let hit = false;
    // An EduPage message is found by who wrote it, not by whom it went to ("→ Ján" matched every one).
    // A one-to-one chat is its person, also when the chat is named otherwise (a Discord display name), and a merged
    // person is found by the name the inbox shows; the closest of these names counts (a title matching only with a
    // typo loses to the person's exact name).
    const closeness = (x: NameParts): number => { const sc = partsScore(x, query, tokens); return sc < 0 ? 3 : sc; };
    const own = partsOf(title);
    let name = title;
    let best = matchName(own, tokens) ? closeness(own) : 4;
    for (const alt of [partner && partnerName, groupName]) {
      if (best === 0 || !alt || !wordTokens.length || !matchName(partsOf(alt), wordTokens)) continue;
      const c = closeness(partsOf(alt));
      if (c < best) { name = alt; best = c; }
    }
    if (best < 4) {
      hit = true;
      const score = best === 3 ? -1 : best;
      const kind = e.kind === 'thread' ? 1 : partner ? 0 : 2;
      // `person`: the name that matched when it is not the chat's title, shown under it (a mail's account shows anyway).
      chats.push({ e, rank: score < 0 ? 9 + kind : kind * 3 + score, person: name !== e.title && e.kind === 'room' && !e.room!.mailAddress ? name : '' });
    }
    if (e.kind === 'room' && !partner) {
      // A member is found by the words as typed, never by a typo: a forgiven letter matched half the groups.
      const who = wordTokens.length ? members.find((member) => wordTokens.every((tok) => partsOf(member).plain.includes(tok))) : undefined;
      if (who) hit = true;
      // A group already found by its name is not shown a second time.
      if (who && chats.at(-1)?.e !== e) groups.push({ e, who });
    }
    if (hit) named.add(it);
  }
  scan.named = true;
  yield;
  o.narrow = { base, tokens, pool: yield* searchMessages(from, stems, named, scan) };
  scan.done = true;
}

/** The messages of `from` in which every stem starts a word, chat by chat, and the pool a longer query goes on from. */
function* searchMessages(from: SearchNarrow['pool'], stems: string[], named: Set<SearchItem>, { found, ids }: SearchScan): Generator<void, SearchNarrow['pool'], void> {
  const pool: SearchNarrow['pool'] = [], starts = stems.map((s) => ` ${s}`);
  let n = 0;
  for (const { it, rows: had } of from) {
    if (!(++n % 100)) yield; // thousands of old chats have no rows here
    const rows: SearchHit[] = [];
    for (const row of had || (yield* it.rows())) {
      if (!(++n % 100)) yield;
      if (!starts.every((s) => row.words.includes(s))) continue;
      rows.push(row);
      if (!ids.has(row.ev.event_id)) { ids.add(row.ev.event_id); found.push({ e: it.e, ev: row.ev, text: row.text }); }
    }
    if (rows.length || named.has(it)) pool.push({ it, rows });
  }
  return pool;
}
/** The rest of a search, between keys and frames; the results are drawn again once it is through. */
function searchOn(o: Overlay, scan: SearchScan) {
  if (scan.going) return;
  scan.going = true;
  afterEvents(() => {
    scan.going = false;
    if (S.overlay !== o || o.scan !== scan) return;
    const named = scan.named;
    if (!runFor(scan.work, 8)) searchOn(o, scan);
    // The names first, the messages once all are looked through; a letter typed meanwhile goes before them.
    if (scan.done || (scan.named && !named)) afterEvents(() => { if (S.overlay === o && o.scan === scan) overlayRedraw(o); });
  });
}
/** Enter opens a row of the whole list for what is typed now: unless that is on the screen, it is finished and drawn first. */
export function searchFinish(o: Overlay) {
  if (o.whole && o.drawn === o.query) return;
  const query = norm(o.query).trim();
  if (query) runFor(searchStart(o, searchBase(o), query).work, Infinity);
  overlayRedraw(o);
}
/** The `n` newest of the found messages (more when some share a time). */
function newest(found: MsgRow[], n: number): MsgRow[] {
  if (found.length <= n) return [...found];
  const from = Float64Array.from(found, (x) => x.ev.origin_server_ts).sort()[found.length - n]!;
  return found.filter((x) => x.ev.origin_server_ts >= from);
}

/** Chat results with a merged person's chats as one row, the merged chat, where its first chat came. */
export function onePerPerson(rows: SearchRow[], merged: Map<string, Entry>, query = ''): SearchRow[] {
  const seen = new Set<string>();
  return rows.flatMap((x): SearchRow[] => {
    const g = x.e.kind === 'room' && groupOf(x.e.key);
    const e = g && merged.get(g.id);
    if (!e) return [x];
    if (seen.has((g as MergeGroup).id)) return [];
    seen.add((g as MergeGroup).id);
    // The name that matched, when the merged row's own title does not match the query without a typo („zorka“ finds
    // Zora through her Messenger chat „Zorka …“). Only a search hit has a rank.
    // Never the row's own title again („Ján Novák | Ján Novák“ when a typo found him through a chat of that name).
    const matched = x.rank === undefined || nameScore(e.title, query) >= 0 ? '' : x.person || x.e.title;
    return [{ ...x, e, person: matched && norm(bareName(matched)) !== norm(bareName(e.title)) ? matched : '' }];
  });
}

export function openResult(x: SearchRow) {
  const query = S.overlay?.query?.trim() || '';
  S.overlay = null;
  // Ctrl+K goes first, so the picked chat is drawn alone (renderOpened), as one picked in the list is.
  if (!S.panel) document.querySelector('#app > .veil.search')?.remove();
  if (!x.e.room?.archiveOnly) S.box = BOXES.find(([, , has]) => has(x.e))?.[0] || 'inbox';
  if (!x.ev) S.findQuery = ''; // also of the chat already open, which select() draws at once
  select(x.e.key);
  if (x.ev) S.findQuery = query;
  if (x.ev?.archived && x.e.kind === 'room') jumpToArchived(x.e.room!, x.ev);
  else if (x.ev && x.e.kind === 'room') jumpTo(x.e.room!, x.ev.event_id);
  else if (x.ev) { S.focusEvent = x.ev.event_id; S.focusScrolled = null; render(); }
}

/** A text with the query's words marked (bold in results, underlined as `found` in the chat). */
export function highlighted(text: string, query: string | null | undefined, cls = ''): Child {
  const tokens = norm(query).split(/\s+/).filter(Boolean).map(stemOf);
  if (!tokens.length) return text;
  const out: Child[] = [];
  const re = /[\p{L}\p{N}]+|[^\p{L}\p{N}]+/gu;
  for (const [part] of String(text).matchAll(re)) out.push(tokens.some((t) => norm(part).startsWith(t)) ? h('mark', cls ? { class: cls } : {}, part) : part);
  return out;
}

/** A long message cut so that its first matching word shows, as Beeper does in results. */
export function snippet(text: string, query: string | null | undefined, lead = 16): string {
  const flat = String(text).replace(/\s+/g, ' ');
  const tokens = norm(query).split(/\s+/).filter(Boolean).map(stemOf);
  for (const m of flat.matchAll(/[\p{L}\p{N}]+/gu)) {
    if (!tokens.some((t) => norm(m[0]).startsWith(t))) continue;
    if (m.index <= lead) return flat;
    // Start a few words before the match; a long link in front is cut rather than shown whole.
    let from = m.index - lead;
    const space = flat.indexOf(' ', from);
    if (space >= 0 && space < m.index) from = space + 1;
    return `…${flat.slice(from)}`;
  }
  return flat;
}

export function resultRow(o: Overlay, x: unknown, i: number, body: Child, extra = '') {
  return h('button', { class: `res${extra}${i === o.index ? ' on' : ''}`, onmousemove: (ev: MouseEvent) => { if (pointerMoved(o, ev) && o.index !== i) { o.index = i; o.navigated = true; overlayMark(o, true); } }, onclick: () => o.flat![i]!() }, body);
}

/** One redraw of Ctrl+K's results for any number of renders under it, once the typing rests; until then typing
 *  searches what it had. */
export function searchRedrawSoon(o: Overlay) {
  if (o.redrawSoon) return;
  o.redrawSoon = true;
  const work = (function* () { lastBase = yield* searchBaseSteps(); })();
  const go = () => {
    if (S.overlay !== o) { o.redrawSoon = false; return; }
    if (!runFor(work, 8)) return void setTimeout(go);
    show(lastBase!);
  };
  const show = (base: SearchBase) => {
    const rest = 200 - (performance.now() - (o.typed || -1e9));
    if (rest > 0 && S.overlay === o) return void setTimeout(() => show(base), rest);
    o.redrawSoon = false;
    if (S.overlay === o) { o.base = base; overlayRedraw(o); }
  };
  setTimeout(go);
}
/** Search typing redraws only the overlay's results, never the window under it; the field keeps its caret. */
export function overlayRedraw(o: Overlay) {
  const box = document.querySelector<HTMLElement>('.cmd.search');
  const input = box?.querySelector<HTMLInputElement>('.cmdinput');
  if (S.overlay !== o || o.kind !== 'search' || !input) return render();
  // New data under the same text keeps the results where they were scrolled; new text starts at the top.
  const was = o.drawn === o.query ? box!.querySelector('.results')?.scrollTop || 0 : 0;
  const sections = searchResults(o);
  if (o.drawn === o.query && o.shows === rowsSig(o, sections) && box!.querySelector('.results')) return;
  const [, ...rest] = searchView(o, sections);
  while (input.nextSibling) input.nextSibling.remove();
  input.after(...rest.flat().filter(Boolean));
  if (was) { searchDrawRest(Infinity); box!.querySelector('.results')!.scrollTop = was; }
  // A list that does not reach past the window (a tall one) gets no scroll to draw the rest: it is drawn now.
  const list = box!.querySelector('.results')!;
  while (searchRest?.box === list && list.clientHeight && list.scrollTop + list.clientHeight > list.scrollHeight - 100) searchDrawRest(8);
}
/** Moves the highlighted result: Ctrl+K's and Ctrl+J's rows without redrawing anything else, other lists drawn alone.
 *  The keyboard's choice comes into sight; the mouse's is under the pointer already, so the list never moves under it. */
export function overlayMark(o: Overlay, mouse = false) {
  const own = S.overlay === o && (o.kind === 'search' || o.kind === 'tools');
  // The rows past the first screenful are drawn once the highlight reaches them.
  while (own && o.kind === 'search' && searchRest?.box.isConnected && document.querySelectorAll('.cmd.search .res').length <= o.index!) searchDrawRest();
  const rows = own ? document.querySelectorAll<HTMLElement>(`.cmd.${o.kind} .res`) : [];
  if (rows[o.index!]) rows.forEach((el, i) => el.classList.toggle('on', i === o.index));
  else renderPanel();
  if (!mouse) document.querySelector('.cmd .res.on')?.scrollIntoView({ block: 'nearest' });
}

export function cmdInput(o: Overlay, placeholder: string) {
  return h('input', {
    class: 'cmdinput',
    placeholder,
    value: o.query,
    'data-root': '__overlay',
    // Typing in Ctrl+N only filters what Weft has; the network mode asks its network on Enter alone.
    oninput: (e: Event) => { o.query = (e.target as HTMLInputElement).value; o.typed = performance.now(); o.index = 0; o.navigated = false; o.shown = 0; o.touched = false; (e.target as Element).closest('.cmd')?.querySelectorAll('[data-scroll]').forEach((el) => { (el as HTMLElement).scrollTop = 0; }); if (o.kind === 'search') { serverSearch(o); searchTyped(o); } else { if (o.kind === 'gif') searchGifs(o); renderPanel(); } },
    onkeydown: (e: KeyboardEvent) => {
      const opt = o.kind === 'relay' && e.altKey && !e.ctrlKey && relayOpts.find(([, keys]) => e.code === `Key${keys.at(-1)}`);
      if (opt) { e.preventDefault(); return relayToggle(o, opt[0]); }
      if (o.kind === 'new' && o.group && e.key === 'Enter' && (e.ctrlKey || e.metaKey) && !e.isComposing) { e.preventDefault(); return createGroup(o); }
      const rem = o.kind === 'new' && o.remote;
      if (rem && e.key === 'Tab') {
        e.preventDefault();
        const all = remoteTargets().map(targetKey);
        return remoteSwitch(o, all[(all.indexOf(rem.target) + (e.shiftKey ? -1 : 1) + all.length) % all.length]!);
      }
      if (rem && e.key === 'Enter' && !e.isComposing) {
        e.preventDefault();
        // A result Karchi moved to opens; otherwise Enter asks the network about what is typed now.
        const ask = remoteAsk(rem.target.split('|')[0]!, o.query!);
        const shown = rem.state === 'done' && rem.query === o.query!.trim() && rem.asked === (ask.kind ? `${rem.target}|${ask.kind}:${ask.value.toLowerCase()}` : '');
        return shown && o.flat?.length ? o.flat[o.index!]?.() : remoteSearch(o);
      }
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        o.touched = false; // its scrolling into sight is no finger's
        o.navigated = true;
        const n = o.flat?.length || 0;
        // Down from the last row shows more where a list has more (o.grow), else goes round to the top.
        if (n) { o.index = e.key === 'ArrowDown' && o.index === n - 1 && o.grow?.() ? n : (o.index! + (e.key === 'ArrowDown' ? 1 : -1) + n) % n; overlayMark(o); }
      } else if (e.key === 'Enter') {
        e.preventDefault();
        if (o.kind === 'search') searchFinish(o);
        o.flat?.[o.index!]?.();
      }
    },
  });
}

/** The first rows of a list (`first`, then `step` more each time): going down past the last one or the wheel at the
 *  end shows more (o.grow), so a long list never stops short and never builds every row at once. */
export function shownPart<T>(o: Overlay, all: T[], first: number, step = first): T[] {
  const shown = o.shown || first;
  o.grow = all.length > shown ? () => { o.shown = shown + step; return true; } : null;
  return all.slice(0, shown);
}
// Only the wheel or a finger (a scroll after a touch): the scrolls Weft makes itself (the keyboard's choice coming into
// sight, a redraw keeping its place, a new query at the top) must not show more on their own.
export function growAtEnd(o: Overlay, e: Event) {
  const b = e.currentTarget as HTMLElement;
  if (!b.isConnected || !b.clientHeight) return; // a list a redraw already took away (its late scroll reads as the end)
  // A finger pushing a list that does not scroll (five rows) up by 30 px counts as going down too.
  const down = e.type === 'wheel' ? (e as WheelEvent).deltaY > 0 : e.type === 'touchmove' ? o.touchY! - ((e as TouchEvent).touches[0]?.clientY ?? o.touchY!) > 30 : !!o.touched;
  if (down && searchRest?.box === b && b.scrollTop + b.clientHeight > b.scrollHeight - 40) searchDrawRest(); // rows not drawn yet come first
  if (down && o.grow && S.overlay === o && !(searchRest?.box === b) && b.scrollTop + b.clientHeight > b.scrollHeight - 40 && o.grow()) renderPanel();
}
/** A picker's list of chats; more of them come as it is scrolled. */
export const growsAtEnd = (o: Overlay) => ({ onwheel: (e: WheelEvent) => growAtEnd(o, e), ontouchstart: (e: TouchEvent) => { o.touched = true; o.touchY = e.touches[0]?.clientY ?? 0; },
  ontouchmove: (e: TouchEvent) => growAtEnd(o, e), onscroll: (e: Event) => growAtEnd(o, e) });
export const pickResults = (o: Overlay, body: Child) => h('div', { class: 'results', ...listScroll(o), ...growsAtEnd(o) }, body);

// Results past the first screenful are drawn only when they are reached: a keystroke lays out one screenful.
export const SEARCH_FIRST_ROWS = 16;
export let searchRest: SearchRest | null = null; // { results element, row builders still to draw }
export function searchDrawRest(n = 16) {
  const rest = searchRest;
  if (!rest?.box.isConnected) { searchRest = null; return; }
  rest.box.append(...rest.make.splice(0, n).map((make) => make()));
  if (!rest.make.length) searchRest = null;
}

/** What the list shows of its results: the same text again draws the same rows. */
const rowsSig = (o: Overlay, sections: Section[]) => JSON.stringify([o.query, o.index, !!o.grow, o.whole, sections.map(([title, rows]) =>
  [title, rows.map((x) => [x.e.key, x.e.title, x.e.sortTs, x.e.apps, x.ev?.event_id, x.text, x.sender, x.who, x.person, x.ev ? 0 : x.e.last])])]);
export function searchView(o: Overlay, sections = searchResults(o)) {
  o.shows = rowsSig(o, sections);
  o.drawn = o.query;
  o.flat = [];
  const body: Node[] = [];
  const later: (() => Node)[] = [];
  const put = (make: () => Node) => { if (o.flat!.length <= SEARCH_FIRST_ROWS) body.push(make()); else later.push(make); };
  const mixed = mixedMail(sections.flatMap(([, rows]) => rows.filter((x) => !x.ev && !x.who && !x.e.merged).map((x) => x.e.room)));
  for (const [title, rows] of sections) {
    if (!rows.length) continue;
    const recent = title === T('Nedávne');
    put(() => h('div', { class: 'rsec' }, title,
      // The field keeps the focus, so ↓ and typing go on after a click.
      recent && o.grow ? h('button', { class: 'more', onmousedown: (e: Event) => e.preventDefault(), onclick: () => o.grow?.() }, T('Ukáž viac')) : null));
    for (const x of rows) {
      const i = o.flat!.length;
      o.flat!.push(() => openResult(x));
      // Recent chats and the people and groups a search finds are one line each, as in Beeper: the name (its match
      // in bold), the network, or the person's own name when that matched instead, and the network's icon.
      if (recent || (!x.ev && !x.who && x.e.kind === 'room')) {
        const apps = (x.e.apps || [x.e.app]).map((id) => APPS.find((a) => a.id === id)).filter(Boolean) as (typeof APPS)[number][];
        const account = !x.e.merged && mixed.has(x.e.app) ? x.e.room!.mailAddress : '';
        put(() => resultRow(o, x, i, [
          x.e.kind === 'thread' ? iconOf(x.e.thread!) : roomPic(x.e.merged ? x.e.rooms!.find(roomAvatar) || x.e.room! : x.e.room!, x.e.title, 28),
          h('div', { class: 'rmeta' }, h('b', recent ? {} : { class: 'hit' }, h('span', { class: 'rname' }, recent ? x.e.title : highlighted(x.e.title, o.query)),
            h('small', {}, x.person ? highlighted(x.person, o.query) : [apps.map((a) => a.name).join(', '), account ? ` · ${account}` : null]))),
          apps.map((a) => h('img', { class: 'rnet', src: a.icon, alt: '' })),
        ], ' mini'));
        continue;
      }
      put(() => resultRow(o, x, i, [
        entryAvatar(x.e),
        h('div', { class: 'rmeta' },
          h('b', {}, x.ev ? x.e.title : highlighted(x.e.title, o.query)),
          h('small', {}, x.ev ? [`${x.sender}: `, highlighted(snippet(x.text!, o.query), o.query)] : x.who ? ['obsahuje ', highlighted(x.who, o.query)] : entryPreview(x.e))),
        h('time', {}, x.ev ? listDate(x.ev.origin_server_ts) : x.e.sortTs ? listDate(x.e.sortTs) : ''),
      ]));
    }
  }
  if (o.index! >= o.flat!.length) o.index = 0;
  // The rest comes when the list is scrolled towards its end or the highlight moves past the first screenful.
  const box = h('div', { class: 'results', ...growsAtEnd(o), onscroll: (e: Event) => { const b = e.currentTarget as HTMLElement; if (searchRest?.box === b && b.scrollTop + b.clientHeight > b.scrollHeight - 300) searchDrawRest(); growAtEnd(o, e); } },
    body.length || (o.query!.trim() && !o.whole) ? body : h('div', { class: 'empty' }, T('Nič sa nenašlo.')));
  searchRest = later.length ? { box, make: later } : null;
  return [cmdInput(o, T('Hľadať chaty, ľudí a správy')), box];
}

/** A bridge ghost's network id as `messenger:123`, the way a bridge's search result is `${app}:${id}`. */
export function ghostKey(id: string) {
  const m = id.match(/^@(facebook|instagram|whatsapp|teams|discord)_([a-z0-9-]+):/);
  return m && `${({ facebook: 'messenger', instagram: 'instagram', whatsapp: 'whatsapp', teams: 'teams', discord: 'discord' })[m[1] as 'facebook' | 'instagram' | 'whatsapp' | 'teams' | 'discord']}:${m[2]}`;
}
/** The people Karchi has a one-to-one chat with, by ghostKey, to that chat's room. */
export function dmGhosts(): Map<string, string> {
  const out = new Map<string, string>();
  for (const r of S.rooms.values()) {
    const p = !r.archiveOnly && isChat(r) && dmPartner(r);
    const k = p && ghostKey(p[0]);
    if (k) out.set(k, r.id);
  }
  return out;
}

export function contactList(o: Overlay): ContactRow[] {
  // A letter typed or the mark moved asks for the same people: they are gathered again only when something came.
  const sig = [...searchSig(), S.eduPeople.size, o.contacts?.length, o.found?.length, o.found];
  if (!o.known || !sameSig(o.known.sig, sig)) o.known = { sig, rows: gatherContacts(o) };
  return o.known.rows;
}
function gatherContacts(o: Overlay): ContactRow[] {
  const out: ContactRow[] = [];
  const ghosts: (string | null)[] = [];
  // Per network: picking someone's WhatsApp opens their merged chat writing through WhatsApp.
  for (const e of entries(true, true)) {
    if (e.kind !== 'room') continue;
    const p = dmPartner(e.room);
    if (p) {
      out.push({ name: memberName(e.room, p[0]), app: e.app, avatar: p[1].avatar, key: e.key, sortTs: e.sortTs });
      const gk = ghostKey(p[0]);
      if (gk) ghosts.push(gk);
    }
  }
  // EduPage: everyone who has written to Karchi there; the bridge sends only to people it knows.
  const lastBy = new Map<string, number>();
  for (const t of threads()) lastBy.set(t.root.sender, Math.max(lastBy.get(t.root.sender) || 0, t.last));
  for (const [id, name] of S.names) {
    if (/^@edupage_(ucitel|student|rodic)/.test(id)) out.push({ name, app: 'edupage', key: `edu:${id}`, sortTs: lastBy.get(id) || 0 });
  }
  // Every teacher of the school, also those who never wrote to Karchi.
  for (const [id, name] of S.eduPeople) {
    if (!S.names.has(id)) out.push({ name, app: 'edupage', key: `edu:${id}`, sortTs: 0 });
  }
  // A bridge's contact or search result Karchi already has a chat with is that chat, not a second row.
  const known = new Set<string | null | undefined>([...out.map((x) => x.key), ...ghosts]);
  for (const c of [...(o.contacts || []), ...(o.found || [])]) {
    if ((c.dm_room_mxid && known.has(c.dm_room_mxid)) || known.has(`${c.app}:${c.id}`)) continue;
    known.add(c.dm_room_mxid || `${c.app}:${c.id}`);
    out.push({ name: (c.name || c.id) as string, app: c.app, avatar: c.avatar_url, contact: c, note: c.note || '', sortTs: 0 });
  }
  return out.filter((x) => !hiddenApps().has(x.app as string));
}

/** The bridges that can start chats (Messenger, Instagram) list their contacts once the overlay opens. */
export async function loadContacts(o: Overlay) {
  discordContacts().then((rows) => {
    o.contacts!.push(...rows);
    if (rows.length && S.overlay === o) render();
  });
  loadEduSchool().then(() => { if (S.overlay === o) render(); });
  await refreshLinks();
  for (const app of LINKS.filter((a) => !a.legacy && !a.noContactList && S.links[a.id]?.length)) {
    prov<{ contacts?: BridgeContact[] }>(app, 'GET', '/contacts').then((data) => {
      o.contacts!.push(...(data.contacts || []).map((c) => ({ ...c, app: app.id })));
      if (S.overlay === o) render();
    }).catch(() => {});
  }
}


export const setSearchRest = (v: typeof searchRest) => (searchRest = v);
