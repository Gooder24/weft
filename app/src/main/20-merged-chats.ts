import { keptFor, perDraw } from '../keep.ts';
import type { Ev, Entry, Inbox, InboxEntry, MergeGroup, Obj, Overlay, Room, RoomModel } from '../types.ts';
import type { InboxPatch } from './19-inbox.ts';
import { T } from '../i18n.ts';
import * as Cal from '../calendar.ts';
import { inIdle, refreshNews, renderChat, renderPanel, mirrorMark, shipmentAway, APPS, FRIENDS, FRIEND_EDITS, INBOX, MAIL_APPS, NICKS, S, SEEN, batchWindow, bubbleMemo, cal, cmdInput, deleteDraft, dmPartner, downAccounts, endEdit, entryOf, entryStash, entryWork, h, hasDraft, highlighted, inboxLast, inboxState, isRedacted, isChat, isUnread, listScroll, markRoomRead, mutedRooms, networkName, nickOf, norm, openOverlay, patchInbox, putAccount, refresh, render, resultRow, roomPic, roomModel, roomNick, roomTitle, roomUnread, rowMemo, saveInboxSoon, saveSeen, select, selectAfter, serverOff, serversOff, setChatState, setDraft, stashedRooms, threads, titleOf, workMailNew, workMailUnread, workTimes, workspaceUrl, unsentIn, draftAt, entryRooms, stashFor, MAIL, EDU_NEW } from './all.ts';
// ------------------------------------------------------------------ merged chats
/** Account data sk.karchi.merges (the header below): `groups` is missing until the first merge. */
type MergeData = { groups?: MergeGroup[]; dismissed?: string[]; auto?: boolean };
/** A person of the people map as the friends account data keeps them (main/44-people-map.ts). */
type Person = { id: string; name: string; rooms?: string[] };
/** Why two chats are one person: the same full name, or the people map. */
type Clue = 'name' | 'people';
/** nameIndex(): each live one-to-one chat's name words, its alike chats, and the likely ones. */
type NameIndex = { key: number; exact: Map<Room, Set<string>>; near: Map<Room, Room[]>; likely: Map<Room, Room[]> };
type MergeMemo = { data: MergeData | null; size: number; byRoom: Map<string, MergeGroup> };
type HintMemo = { key: string; names?: NameIndex; data?: MergeData | null; friends?: unknown; hints: Room[] };
/** An old chat's inbox row, kept while its history and name do not change (archiveEntries). */
type ArchiveMemo = { nicks: Obj | undefined; name: string | undefined; e: Entry };

// One person's one-to-one chats on several networks as one chat, like Beeper's Merge Chats: one inbox row, one history,
// and a switch for the network a message goes out on. Only Weft knows about it (account data): bridges, rooms and the
// people in them see nothing, and „Rozpojiť“ gives the chats back as they were.
// { groups: [{ id, rooms: [room id], name?, via?: room id Karchi picked to write to, viaAt?, at, auto?: 'name'|'people' }],
//   dismissed: ['a|b'], auto?: false (Settings → Správy: no automatic merging) }
export const MERGES = 'sk.karchi.merges';
export const MERGE_APPS = ['messenger', 'instagram', 'whatsapp', 'telegram', 'discord', 'teams', 'matrix', 'priamo', 'x', 'snapchat', 'tiktok', 'threads', 'bump', 'bereal', 'locket'];
export const mergeData = (): MergeData => (S.account[MERGES] || {}) as MergeData;
/** A chat that can be merged: a live one-to-one chat on a messaging network (no group, EduPage, mail or archive). */
export const canMerge = (r: Room | null | undefined) => !!r && isChat(r) && !r.archiveOnly && MERGE_APPS.includes(r.app as string) && !!dmPartner(r);
export const liveChat = (r: Room | null | undefined) => !!r && isChat(r) && !r.archiveOnly;
export let mergeMemo: MergeMemo = { data: null, size: -1, byRoom: new Map<string, MergeGroup>() };
/** Room id -> its group, for groups of which at least two chats are here. */
export function mergeIndex(): Map<string, MergeGroup> {
  const data = mergeData();
  if (mergeMemo.data === data && mergeMemo.size === S.rooms.size) return mergeMemo.byRoom;
  const byRoom = new Map<string, MergeGroup>();
  for (const g of data.groups || []) {
    const live = (g.rooms || []).filter((id) => liveChat(S.rooms.get(id)) && !byRoom.has(id));
    if (live.length > 1) for (const id of live) byRoom.set(id, g);
  }
  mergeMemo = { data, size: S.rooms.size, byRoom };
  return byRoom;
}
export const groupOf = (id: string | null | undefined) => (id && mergeIndex().get(id)) || null;
export const mergeKey = (g: MergeGroup) => `merge:${g.id}`;
/** The key a room's chat has in the inbox: its group's while it is merged. */
export const keyOfRoom = (id: string) => { const g = groupOf(id); return g ? mergeKey(g) : id; };
/** The inbox key of the open chat (S.selected is always a room: in a merged chat the one it writes to). */
export const selKey = () => keyOfRoom(S.selected as string);
export const groupRooms = (g: MergeGroup): Room[] => (g.rooms || []).map((id) => S.rooms.get(id)).filter(liveChat) as Room[];
export const appOf = (id: string | null | undefined) => APPS.find((a) => a.id === id);
export const pairKey = (a: string, b: string) => [a, b].sort().join('|');

/** Where a merged chat writes: a chat with an unsent draft (it stays where it was left), else the network Karchi picked,
 *  until the person writes from another one (answers on it keep it), else Priamo, the two homes' own servers, when the person has it, else the network the
 *  person last wrote from. A network whose account is down comes last. */
export const downApps = () => perDraw('down', () => new Set(downAccounts().map((d) => d.id)));
/** `down`: the networks whose account is down, when the caller already has them (one inbox pass asks once). */
export function viaRoom(g: MergeGroup, rooms: Room[] = groupRooms(g), down: Set<string> | null = null) {
  const drafted = rooms.find((r) => hasDraft(r.id) || S.attach.get(r.id)?.length);
  if (drafted) return drafted;
  down ||= downApps();
  const up = rooms.filter((r) => !down!.has(r.app as string));
  const pool = up.length ? up : rooms;
  const picked = pool.find((r) => r.id === g.via);
  let theirs: Room | null = null; let theirTs = -1; let any: Room | undefined = pool[0]; let anyTs = -1; let elsewhere = false;
  for (const r of pool) {
    const msgs = roomModel(r).messages;
    const last = msgs.at(-1);
    if (last && last.origin_server_ts > anyTs) { any = r; anyTs = last.origin_server_ts; }
    const their = msgs.findLast((ev) => ev.sender !== S.userId);
    if (their && their.origin_server_ts > theirTs) { theirs = r; theirTs = their.origin_server_ts; }
    if (their && r !== picked && their.origin_server_ts > (g.viaAt || 0)) elsewhere = true;
  }
  // Karchi's pick is gone for good once the person wrote from another network after it.
  if (picked && !elsewhere) return picked;
  return (!down.has('priamo') && pool.find((r) => r.app === 'priamo')) || theirs || any;
}

/** The people map's person of each room (the first there, with their place in it), kept until the map changes. */
const peopleByRoom = keptFor<Map<string, [number, Person]>>();
/** The person a merged chat is with: the name Karchi gave it (a nickname), the people map's, or the fullest name among the chats. */
export function mergedTitle(g: MergeGroup, rooms: Room[]): string {
  if (g.name) return g.name;
  const nick = rooms.map((r) => roomNick(r)).find(Boolean);
  if (nick) return nick;
  const byRoom = peopleByRoom([S.account[FRIENDS]], () => {
    const out = new Map<string, [number, Person]>();
    ((S.account[FRIENDS]?.people || []) as Person[]).forEach((p, i) => { for (const id of p.rooms || []) if (!out.has(id)) out.set(id, [i, p]); });
    return out;
  });
  const person = rooms.map((r) => byRoom.get(r.id)).filter((x) => !!x).sort((a, b) => a[0] - b[0])[0]?.[1];
  if (person) return (S.account[FRIEND_EDITS]?.[person.id] as { name?: string } | undefined)?.name || person.name;
  return rooms.map(roomTitle as (r: Room) => string).reduce((a, b) => (b.split(/\s+/).length > a.split(/\s+/).length ? b : a));
}

/** One inbox entry for a group, from its chats' entries. `room` is the chat it writes to. */
export function mergedEntry(g: MergeGroup, parts: Entry[], down: Set<string> | null = null): Entry {
  const newest = parts.reduce((a, b) => (b.last > a.last ? b : a));
  const rooms = parts.map((p) => p.room) as Room[];
  return {
    key: mergeKey(g), kind: 'room', merged: g, rooms, app: newest.app, apps: [...new Set(rooms.map((r) => r.app))],
    room: rooms.find((r) => r.id === S.selected) || viaRoom(g, rooms, down), lastRoom: newest.room,
    title: mergedTitle(g, rooms), lastMsg: newest.lastMsg, last: newest.last, count: parts.reduce((n, p) => n + p.count, 0),
    counts: parts.map((p): [Room, number] => [p.room as Room, p.count]),
  };
}

/** A merged chat's inbox state: its own, with the newest "wrote while messages waited" of its chats. */
export function entryState(e: Entry | null | undefined): InboxEntry {
  const st = inboxState();
  if (!e?.merged) return st[e?.key as string] || {};
  const held = Math.max(0, ...e.rooms!.map((r) => st[r.id]?.held || 0));
  return { ...st[e.key], ...(held ? { held } : {}) };
}
/** Changes an entry's inbox state; clearing `held` of a merged chat clears it on each of its chats. */
export function setEntryState(e: Entry, patch: InboxPatch) {
  if (e.merged && 'held' in patch && patch.held == null) for (const r of e.rooms!) if (inboxState()[r.id]?.held) setChatState(r.id, { held: null });
  setChatState(e.key, patch);
}

export const ENTRY_FIELDS: (keyof InboxEntry)[] = ['done', 'low', 'remind', 'unread'];
/** Merges chats (and any groups they are in) into one; their inbox state goes with them. */
export function mergeChats(ids: string[]): MergeGroup {
  const { data, inbox, g } = mergeInto(mergeData(), inboxState(), ids);
  saveMerges(data);
  S.account[INBOX] = inbox;
  saveInboxSoon();
  if (g.rooms.includes(S.selected as string)) S.focusComposer = true;
  return g;
}

/** `data` and `inbox` (merges and inbox state) after merging `ids` and the groups they are in, written nowhere.
 *  `extra` goes on a new group (an automatic one's id and reason). */
export function mergeInto(data: MergeData, inbox: Inbox, ids: string[], extra: Partial<MergeGroup> = {}) {
  const groups = data.groups || [];
  const touched = groups.filter((g) => g.rooms.some((id) => ids.includes(id)));
  const rooms = [...new Set([...touched.flatMap((g) => g.rooms), ...ids])];
  const g = { ...(touched[0] || extra), id: touched[0]?.id || extra.id || `m${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`, rooms, at: Date.now() };
  // Each chat or old group as it stood in the inbox: still unread if any was, archived or snoozed only if all were
  // away (a reminder on one chat must not hide the other network's messages), back at the earliest reminder.
  // Archived counts as away only while nothing came after it, as in entries().
  const lastOf = (ids: string[]) => Math.max(0, ...ids.map((id) => S.rooms.get(id)).filter(Boolean).map((r) => roomModel(r as Room).messages.at(-1)?.origin_server_ts || 0));
  const parts: [InboxEntry, number][] = [...touched.map((x): [InboxEntry, number] => [inbox[mergeKey(x)] || {}, lastOf(x.rooms)]),
    ...ids.filter((id) => !touched.some((x) => x.rooms.includes(id))).map((id): [InboxEntry, number] => [inbox[id] || {}, lastOf([id])])];
  const states = parts.map(([st]) => st);
  const reminds = states.map((s) => s.remind).filter(Boolean) as number[];
  const away = parts.every(([st, last]) => st.remind || (st.done && last <= st.done));
  const state = {
    unread: states.some((s) => s.unread || (s.remind && s.remind <= Date.now())) || null, // a due reminder shows as unread
    remind: away && reminds.length ? Math.min(...reminds) : null,
    done: parts.every(([st, last]) => st.done && last <= st.done) ? Math.max(...(states.map((s) => s.done) as number[])) : null,
    low: states.every((s) => s.low) || null,
  };
  let next: Inbox = { ...inbox };
  for (const x of touched) if (x.id !== g.id) next = patchInbox(next, mergeKey(x), Object.fromEntries(ENTRY_FIELDS.map((f): [keyof InboxEntry, null] => [f, null])));
  next = patchInbox(next, mergeKey(g), state);
  return { data: { ...data, groups: [...groups.filter((x) => !touched.includes(x)), g] }, inbox: next, g };
}

// Automatic merging (Karchi, 17. 11. 2026: „aby som sa nemusel zaujímať, na ktorej platforme im píšem“): only where
// it is clear who is who. One person's chats are those under the same full name on different networks, the name on
// each network only once, or one person of the people map. A pair Karchi took apart or said „Nie“ to stays apart.
// Every window and device plans the same groups with the same ids, so two of them at once make no second group.

// Slovak and Czech short forms of first names, folded: „Janka Nováková“ may be „Jana Nováková“. Only suggested,
// never merged on its own: Janko and Ján Novák may be son and father.
export const SHORT_NAMES = Object.fromEntries(Object.entries({
  jan: 'jano janko honza jenda', jana: 'janka janicka', anna: 'anka anicka', hana: 'hanka', branislav: 'brano branko',
  tereza: 'terka terezka', zuzana: 'zuzka zuza', katarina: 'katka', nikol: 'nikola nikolka', michal: 'miso misko',
  peter: 'peto petko', pavol: 'palo pali palko', jakub: 'kubo kuba kubko', tomas: 'tomi tomo', jozef: 'jozo jozko',
  juraj: 'juro jurko', frantisek: 'fero franta', ladislav: 'laco lacko', vladimir: 'vlado', miroslav: 'miro',
  stanislav: 'stano', radoslav: 'rado', rastislav: 'rasto', lubomir: 'lubo', dusan: 'dusko', marian: 'majo',
  lucia: 'lucka', eva: 'evka', barbora: 'barca', veronika: 'vero veronka', monika: 'monca', ivana: 'ivka ivanka',
  natalia: 'natka', nela: 'nelka', sofia: 'sofka', simona: 'simonka', kristina: 'kristinka', alexandra: 'saska', dominika: 'dominka',
}).flatMap(([name, short]) => short.split(' ').map((x): [string, string] => [x, name])));

/** A one-to-one chat partner's name as words to match people by: folded (also 𝓯𝓪𝓷𝓬𝔂 letters), without a „(WA)“ tag
 *  or handles with digits, and (`short`) short first names as the full one. [] when the name is a
 *  guess: an initial or a shortened word („Ján N.“, „J.N. Novák“), a placeholder („Facebook user“) or a „st“, „ml“,
 *  „junior“ (father and son share the rest). */
export function nameWords(r: Room, short = false): string[] {
  const name: string = norm((networkName(r, dmPartner(r)![0], false) || '').normalize('NFKC')).replace(/\s*\((wa|ig|fb)\)\s*$/, '');
  if (/[.…]/.test(name)) return [];
  const words = name.split(/\s+/).filter((w) => !/\d/.test(w)).map((w) => w.replace(/[^\p{L}'-]/gu, '')).filter((w) => /\p{L}/u.test(w));
  if (words.some((w) => (w.match(/\p{L}/gu) || []).length < 2 || /^(user|pouzivatel|uzivatel|st|ml|jr|sr|junior|senior|starsi|mladsi|ii|iii)$/.test(w))) return [];
  return [...new Set(words.map((w) => (short && SHORT_NAMES[w]) || w))];
}

export const inName = (a: Set<string>, b: Set<string>) => [...a].every((x) => b.has(x));
/** One full name inside the other („Peter Kováč“, „Peter Pavol Kováč“), or a first name alone as a full name's first
 *  or last word („Mia“, „Mia Kováčová“), never a middle name. */
export const alikeNames = (a: Set<string>, b: Set<string>): boolean => (a.size >= 2 && b.size >= 2 ? inName(a, b) || inName(b, a)
  : a.size + b.size > 2 && (([one, full]: [Set<string>, Set<string>]) => one.has([...full][0]!) || one.has([...full].at(-1)!))(a.size === 1 ? [a, b] : [b, a]));
/** For each chat with name words, the chats of other networks whose names are alike. */
function* alikeChats(words: Map<Room, Set<string>>): Generator<void, Map<Room, Room[]>> {
  const byWord = new Map<string, Room[]>();
  for (const [r, w] of words) for (const x of w) { const rs = byWord.get(x); if (rs) rs.push(r); else byWord.set(x, [r]); }
  const near = new Map<Room, Room[]>();
  let n = 0;
  for (const [r, w] of words) {
    if (!(++n % 32)) yield;
    near.set(r, [...new Set([...w].flatMap((x) => byWord.get(x)!))].filter((y) => y !== r && y.app !== r.app && alikeNames(w, words.get(y)!)));
  }
  return near;
}

export let nameMemo = { key: -1 } as NameIndex;
const nameOf = new WeakMap<Room, { version: number; sig: string; words: { exact: string[]; loose: string[] } | null }>();
/** Each live one-to-one chat's name words as last compared; a change is compared in idle moments, so nobody waits. `exact` and `near`: the names as
 *  written, for automatic merging. `likely`: with short first names too, the chats to suggest, each the only such chat
 *  of its network both ways. */
const nameIndex = () => perDraw('names', () => { if (nameMemo.key !== nameKey()) compareNames(); return nameMemo; });
const nameKey = () => { let key = S.rooms.size; for (const r of S.rooms.values()) key += r.version || 0; return key; };
let nameNew = false; // a name in `nameOf` that nameMemo does not know yet
let comparing = false;
/** Compares the names anew in idle moments; a suggestion that is another one then is drawn. */
export function compareNames() {
  if (comparing) return;
  comparing = true;
  inIdle((function* () {
    const said = () => { const r = S.rooms.get(S.selected!); return r ? mergeHints(r).map((x) => x.id).join() : ''; };
    const was = nameMemo, hints = said();
    try { do yield* nameSteps(); while (nameMemo.key === -1); } finally { comparing = false; }
    if (nameMemo === was) return;
    if (S.panel) renderPanel();
    else if (said() !== hints) renderChat();
  })());
}
/** nameIndex() worked out in steps. */
export function* nameSteps(): Generator<void, NameIndex> {
  const key = nameKey(), was = nameMemo;
  if (nameMemo.key === key) return nameMemo;
  // A message changes its room, not its people's names: the chats are compared again only when a name did.
  let named = 0, n = 0;
  for (const r of [...S.rooms.values()]) {
    if (!(++n % 32)) yield;
    const had = nameOf.get(r);
    if (had?.version === (r.version || 0)) { if (had.words) named++; continue; }
    const w = canMerge(r) ? nameWords(r) : [];
    const words = w.length ? { exact: w, loose: nameWords(r, true) } : null;
    const sig = `${r.app}|${canMerge(r)}|${words ? `${words.exact.join(' ')}|${words.loose.join(' ')}` : ''}`;
    if (had?.sig !== sig) nameNew = true;
    nameOf.set(r, { version: r.version || 0, sig, words });
    if (words) named++;
  }
  if (!nameNew && nameMemo.exact?.size === named) { nameMemo.key = key; return nameMemo; }
  const exact = new Map<Room, Set<string>>();
  const loose = new Map<Room, Set<string>>();
  for (const r of S.rooms.values()) {
    const words = nameOf.get(r)?.words;
    if (!words) continue;
    exact.set(r, new Set(words.exact));
    loose.set(r, new Set(words.loose));
  }
  const near = yield* alikeChats(exact);
  const all = yield* alikeChats(loose);
  const likely = new Map<Room, Room[]>();
  for (const [r, ys] of all) likely.set(r, ys.filter((y) => ys.filter((z) => z.app === y.app).length === 1 && all.get(y)!.filter((z) => z.app === r.app).length === 1));
  // A chat changed or somebody else worked it out between the steps: what is here may be old already.
  if (nameMemo !== was || nameKey() !== key) return nameMemo;
  nameNew = false;
  nameMemo = { key, exact, near, likely };
  return nameMemo;
}
export const hash36 = (text: string): string => { let x = 2166136261; for (const c of text) x = Math.imul(x ^ c.codePointAt(0)!, 16777619) >>> 0; return x.toString(36); };

type MergePlan = { id: string; rooms: string[]; add: string[]; auto: Clue | null }[];
/** The merges automatic merging would make from `data`, in order: [{ id, rooms, add, auto }]. Pure: writes nothing. */
function* autoMergePlan({ exact, near }: NameIndex, data: MergeData = mergeData()): Generator<void, MergePlan> {
  const live = [...S.rooms.values()].filter(canMerge);
  const sets: { why: Clue; rooms: Room[] }[] = [];
  const oneEach = (list: Room[]) => list.length > 1 && new Set(list.map((r) => r.app)).size === list.length;
  // Full names: the same one, or one inside the other, and the chat's only such match on every network (two
  // „Peter Novák“ on Messenger make every Peter Novák unclear). A first name alone is never clear.
  const full = (r: Room) => (exact.get(r)?.size || 0) >= 2;
  const fullNear = (r: Room): Room[] => (full(r) ? near.get(r)!.filter(full) : []);
  const clear = (r: Room) => fullNear(r).length === new Set(fullNear(r).map((y) => y.app)).size;
  let n = 0;
  for (const r of live) {
    if (!(++n % 32)) yield;
    for (const y of fullNear(r)) if (r.id < y.id && clear(r) && clear(y)) sets.push({ why: 'name', rooms: [r, y] });
  }
  const inPeople = new Set();
  for (const person of (S.account[FRIENDS]?.people || []) as Person[]) {
    const list = (person.rooms || []).map((id) => S.rooms.get(id)).filter(canMerge) as Room[];
    if (oneEach(list)) { sets.push({ why: 'people', rooms: list }); for (const r of list) inPeople.add(r.id); }
  }
  // Sets that share a chat are one person; a person with two chats on one network is not clear.
  const comps: { ids: Set<string>; why: Clue }[] = [];
  for (const set of sets) {
    if (!(++n % 16)) yield;
    const ids = new Set(set.rooms.map((r) => r.id));
    const hit = comps.filter((c) => [...ids].some((id) => c.ids.has(id)));
    const comp: { ids: Set<string>; why: Clue } = { ids: new Set([...ids, ...hit.flatMap((c) => [...c.ids])]), why: hit.some((c) => c.why === 'people') || set.why === 'people' ? 'people' : 'name' };
    for (const c of hit) comps.splice(comps.indexOf(c), 1);
    comps.push(comp);
  }
  const plan: MergePlan = [];
  let groups = data.groups || [];
  const dismissed = new Set(data.dismissed || []);
  const appOfRoom = (id: string) => S.rooms.get(id)?.app;
  for (const comp of comps.map((c) => ({ ...c, ids: [...c.ids].sort() })).sort((a, b) => (a.ids[0]! < b.ids[0]! ? -1 : 1))) {
    if (!(++n % 16)) yield;
    if (new Set(comp.ids.map(appOfRoom)).size !== comp.ids.length) continue;
    // „Martin Horák“ is in both „Martin Ján Horák“ and „Martin Peter Horák“, who need not be one person: a chat
    // only a name brought in stays out unless its name is alike with every full name of the person.
    const w = (id: string) => exact.get(S.rooms.get(id) as Room);
    const named = comp.ids.filter((id) => (w(id)?.size || 0) >= 2);
    comp.ids = comp.ids.filter((a) => inPeople.has(a) || !named.some((b) => b !== a && !alikeNames(w(a)!, w(b)!)));
    const touched = groups.filter((g) => g.rooms.some((id) => comp.ids.includes(id)));
    if (touched.length > 1) continue;
    const members = [...(touched[0]?.rooms || [])];
    const apps = new Set(members.map(appOfRoom).filter(Boolean));
    const add: string[] = [];
    for (const id of comp.ids) {
      if (members.includes(id) || apps.has(appOfRoom(id)) || members.some((m) => dismissed.has(pairKey(m, id)))) continue;
      members.push(id); apps.add(appOfRoom(id)); add.push(id);
    }
    if (!add.length || members.length < 2) continue;
    const g = touched[0] ? { ...touched[0], rooms: members } : { id: `a${hash36(comp.ids.join(' '))}`, rooms: members, auto: comp.why };
    plan.push({ id: g.id, rooms: members, add, auto: touched[0] ? null : comp.why });
    groups = [...groups.filter((x) => x !== touched[0]), g];
  }
  return plan;
}

let nonePlanned: unknown[] | null = null;
export let autoTimer: ReturnType<typeof setTimeout> | 0 = 0;
/** After a sync: merge what has become clear, a moment later and once for many syncs. */
export function autoMergeSoon() {
  if (!autoTimer && S.homeSynced && mergeData().auto !== false) autoTimer = setTimeout(autoMerge, 2000);
}
export function autoMerge() {
  autoTimer = 0;
  inIdle((function* () {
    let names: NameIndex;
    do names = yield* nameSteps(); while (names.key === -1);
    if (!S.homeSynced || mergeData().auto === false) return;
    // The chat Karchi is typing in changes under him only after he leaves it (the next sync tries again).
    const typedIn = (x: { rooms: string[] }) => !!document.activeElement?.closest?.('.ccompose') && x.rooms.includes(S.selected as string);
    // Nothing to merge last time, and since then no chat, name or person of the map changed: still nothing.
    const from = [names, S.account[MERGES], S.account[FRIENDS], S.rooms.size];
    if (nonePlanned?.every((x, i) => x === from[i])) return;
    const all = yield* autoMergePlan(names);
    const plan = all.filter((x) => !typedIn(x));
    let data = mergeData();
    let inbox = inboxState();
    const was = S.account[INBOX];
    for (const x of plan) { yield; ({ data, inbox } = mergeInto(data, inbox, x.rooms, x.auto ? { id: x.id, auto: x.auto } : {})); }
    // Something changed between the steps: what was worked out may be old, the next round starts anew.
    if ([nameMemo, S.account[MERGES], S.account[FRIENDS], S.rooms.size].some((x, i) => x !== from[i]) || S.account[INBOX] !== was || plan.some(typedIn) || (plan.length && nameKey() !== names.key)) return autoMergeSoon();
    nonePlanned = all.length ? null : from;
    if (!plan.length) return;
    putMerges(data);
    S.account[INBOX] = inbox;
    saveInboxSoon();
    refreshNews();
  })());
}

/** Takes one chat out of its group, or (`roomId` null) the whole group apart. Each chat that leaves gets the group's
 *  inbox state, and the pair is not suggested again. */
export function unmergeChats(g: MergeGroup, roomId: string | null = null) {
  const data = mergeData();
  const leaving = roomId ? [roomId] : g.rooms;
  const rest = g.rooms.filter((id) => !leaving.includes(id));
  const keep = rest.length > 1;
  const back = keep ? leaving : g.rooms;
  const state: InboxEntry = inboxState()[mergeKey(g)] || {};
  const dismissed = new Set(data.dismissed || []);
  for (const a of leaving) for (const b of g.rooms) if (a !== b) dismissed.add(pairKey(a, b));
  saveMerges({ ...data, groups: (data.groups || []).flatMap((x) => (x.id !== g.id ? [x] : keep ? [{ ...x, rooms: rest, via: rest.includes(x.via as string) ? x.via : null }] : [])), dismissed: [...dismissed] });
  for (const id of back) setChatState(id, Object.fromEntries(ENTRY_FIELDS.map((f) => [f, state[f] ?? null])));
  if (!keep) setChatState(mergeKey(g), Object.fromEntries([...ENTRY_FIELDS, 'held'].map((f) => [f, null])));
}

function putMerges(next: Obj) {
  for (const k of Object.keys(next)) if (next[k] == null) delete next[k];
  putAccount(MERGES, next).catch(() => alert(T('Spojenie chatov sa neuložilo.')));
}
export function saveMerges(next: Obj) {
  putMerges(next);
  render();
}

/** Writes the open merged chat through another of its chats: the draft, files and a reply go along. */
export function switchVia(e: Entry | null | undefined, to: string) {
  const from = S.selected as string;
  if (!e?.merged || !to || to === from) return;
  const text = [S.drafts.get(from), S.drafts.get(to)].filter((x) => x?.trim()).join('\n');
  if (S.editing?.room === from) endEdit();
  deleteDraft(from);
  if (text) setDraft(to, text);
  const files = S.attach.get(from);
  if (files?.length) { S.attach.set(to, [...(S.attach.get(to) || []), ...files]); S.attach.delete(from); }
  if (S.replyTo?.room === from) S.replyTo = null;
  S.selected = to;
  S.focusComposer = true;
  history.replaceState({ thread: to }, '', workspaceUrl(to, S.surface === 'feed'));
  saveMerges({ ...mergeData(), groups: (mergeData().groups || []).map((x) => (x.id === e.merged!.id ? { ...x, via: to, viaAt: Date.now() } : x)) });
}
/** Reply or edit a message of another chat of the open merged chat: the composer moves to that chat first. */
export function writeIn(r: Room) {
  if (r.id === S.selected || !groupOf(r.id) || groupOf(r.id) !== groupOf(S.selected)) return;
  switchVia(entryOf(r.id), r.id);
}

/** Other chats that are likely the same person as `r` (its group): from the people map, else a matching name on
 *  another network (`nameIndex`), also a first name alone. Merged only by Karchi's click; „Nie“ is remembered. */
const keptPeople = keptFor<Map<string, Person>>();
/** Whose chat each room is, by the people map. */
const personOf = () => keptPeople([S.account[FRIENDS]], () => {
  const of = new Map<string, Person>();
  for (const p of (S.account[FRIENDS]?.people || []) as Person[]) for (const id of p.rooms || []) if (!of.has(id)) of.set(id, p);
  return of;
});
export let hintMemo = { key: '', hints: [] } as HintMemo;
export function mergeHints(r: Room): Room[] {
  if (!canMerge(r)) return [];
  const g = groupOf(r.id);
  const memoKey = `${r.id}|${S.rooms.size}|${r.version}`;
  const names = nameIndex();
  if (hintMemo.key === memoKey && hintMemo.names === names && hintMemo.data === mergeData() && hintMemo.friends === S.account[FRIENDS]) return hintMemo.hints;
  const mine = new Set(g ? g.rooms : [r.id]);
  const apps = new Set([...mine].map((id) => S.rooms.get(id)?.app));
  const dismissed = new Set(mergeData().dismissed || []);
  const found = new Map<string, Room>();
  const consider = (x: Room) => {
    if (canMerge(x) && !mine.has(x.id) && !apps.has(x.app) && !groupOf(x.id) && ![...mine].some((id) => dismissed.has(pairKey(id, x.id)))) found.set(x.id, x);
  };
  const people = personOf(), whose = [...mine].map((id) => people.get(id)).filter(Boolean) as Person[];
  // Chats of several people of the map: the first of them there, as the map lists them.
  const person = whose.length < 2 ? whose[0] : ((S.account[FRIENDS]?.people || []) as Person[]).find((p) => whose.includes(p));
  for (const id of person?.rooms || []) consider(S.rooms.get(id) as Room);
  for (const id of mine) for (const x of names.likely?.get(S.rooms.get(id) as Room) || []) consider(x);
  hintMemo = { key: memoKey, names, data: mergeData(), friends: S.account[FRIENDS], hints: [...found.values()] };
  return hintMemo.hints;
}
export function dismissHint(a: string, b: string) {
  const data = mergeData();
  saveMerges({ ...data, dismissed: [...new Set([...(data.dismissed || []), pairKey(a, b)])] });
}

/** „Spojiť s…“: the open one-to-one chat with another one, picked by name. */
export function openMergePick(r: Room) {
  if (!canMerge(r)) return;
  openOverlay('merge', { room: r.id });
}
export function mergePickView(o: Overlay) {
  const r = S.rooms.get(o.room as string) as Room;
  const g = groupOf(o.room);
  const mine = new Set(g ? g.rooms : [o.room as string]);
  const hints = mergeHints(r);
  const words: string[] = norm(o.query as string).split(/\s+/).filter(Boolean);
  const pool = [...hints, ...[...S.rooms.values()].filter((x) => canMerge(x) && !mine.has(x.id) && !hints.includes(x))
    .sort((a, b) => (roomModel(b).messages.at(-1)?.origin_server_ts || 0) - (roomModel(a).messages.at(-1)?.origin_server_ts || 0))];
  const list = pool.filter((x) => words.every((w) => norm(`${roomTitle(x)} ${appOf(x.app)?.name}`).includes(w))).slice(0, 40);
  o.flat = list.map((x) => () => { S.overlay = null; mergeChats([...mine, x.id]); });
  if (o.index! >= o.flat!.length) o.index = 0;
  return [
    cmdInput(o, T`Spojiť ${g ? T('spojený chat') : roomTitle(r)} s… (meno alebo sieť)`),
    h('div', { class: 'results', ...listScroll(o) }, list.length
      ? list.map((x, i) => resultRow(o, null, i, [roomPic(x, roomTitle(x), 28),
        h('div', { class: 'rmeta' }, h('b', {}, highlighted(roomTitle(x), o.query)), h('small', {}, hints.includes(x) ? T`${appOf(x.app)?.name} · asi ten istý človek` : appOf(x.app)?.name)),
        h('img', { class: 'rnet', src: appOf(x.app)?.icon, alt: '' })]))
      : h('div', { class: 'empty' }, T('Žiadny iný chat s jedným človekom sa nenašiel.'))),
  ];
}

/** „Prezývka…“: Karchi names a chat's person (on each network of a merged chat) or a group as he likes. */
export function openNick(e: Entry | null | undefined) {
  if (e?.kind !== 'room') return;
  const rooms = (e.rooms || [e.room]) as Room[];
  const ids = rooms.map((r) => dmPartner(r)?.[0] || r.id);
  openNickFor(ids, [...new Set(rooms.map((r) => roomTitle(r, false)))].join(' / '));
}
export const openNickFor = (ids: string[], was: string) => openOverlay('nick', { ids, was, query: ids.map(nickOf).find(Boolean) || '' });
export function nickView(o: Overlay) {
  const name = o.query!.trim();
  o.flat = [() => { S.overlay = null; saveNick(o.ids as string[], name); }];
  return [
    cmdInput(o, T`Prezývka pre ${o.was}`),
    h('div', { class: 'results', ...listScroll(o) }, h('div', { class: 'empty' }, name
      ? T`Enter: „${name}“ namiesto ${o.was}. Vidíš ju len ty, vo Wefte.`
      : T`Enter s prázdnym poľom vráti meno zo siete: ${o.was}`)),
  ];
}
/** Kept inbox rows, messages and group notes show names: a changed nickname builds them anew. */
export const namesChanged = () => { rowMemo.clear(); bubbleMemo.clear(); for (const r of S.rooms.values()) r.model = null; }; // models hold the group notes
export function saveNick(ids: string[], name: string) {
  const next = { ...S.account[NICKS] };
  for (const id of ids) if (name) next[id] = name; else delete next[id];
  putAccount(NICKS, next).catch(() => alert(T('Prezývka sa neuložila.')));
  namesChanged();
  render();
}

/** Every chat as an inbox entry, newest first. Old chats only the archive has are in no list, so they are left out
 *  (thousands of them) unless `all` (search, new chat) or one of them is open. A merged person's chats are one
 *  entry, unless `flat` (search lists each chat with its network). */
export function entries(all = false, flat = false): Entry[] {
  const list = chatEntries(all);
  return withState(flat ? list : mergeParts(list, mergeIndex()));
}
/** `entries(all)` in steps, for a redraw that can let the keys go first. */
export function* entrySteps(all: boolean): Generator<void, Entry[], void> {
  const list = yield* chatEntrySteps(all, null);
  yield;
  const parts = mergeParts(list, mergeIndex());
  yield;
  return yield* stateSteps(parts);
}
/** Search wants both lists: each chat on its own, and the merged people's entries; one pass over the chats. */
export const entryLists = (all: boolean, extra: Set<string> | null = null) => finished(entryListSteps(all, extra));
/** The same in steps: at each `yield` a key or a frame may come between. */
export function* entryListSteps(all: boolean, extra: Set<string> | null = null): Generator<void, { flat: Entry[]; merged: Entry[] }, void> {
  const list = yield* chatEntrySteps(all, extra);
  const groups = mergeIndex();
  const merged = groups.size ? mergeParts(list, groups).filter((e) => e.merged) : [];
  yield;
  return { flat: yield* stateSteps([...list]), merged: yield* stateSteps(merged) };
}
/** Work cut into steps, done at once. */
export function finished<T>(work: Generator<void, T, void>): T { for (;;) { const x = work.next(); if (x.done) return x.value; } }
// The thousands of old chats only the archive has change only when their history loads: their entries are kept.
export const archiveEntries = new WeakMap<RoomModel, ArchiveMemo>(); // room model -> { nicks, name, e }
/** `extra`: old chats only the archive has that are wanted anyway (Ctrl+K's recent ones). */
const chatEntries = (all: boolean, extra: Set<string> | null = null) => finished(chatEntrySteps(all, extra));
function* chatEntrySteps(all: boolean, extra: Set<string> | null): Generator<void, Entry[], void> {
  const nicks = S.account[NICKS];
  const list: Entry[] = threads().map((t): Entry => ({ key: t.id, kind: 'thread', app: 'edupage', thread: t, title: titleOf(t), last: t.last, count: isUnread(t) ? 1 : 0 }));
  const muted = mutedRooms();
  const off = serversOff();
  const stashed = stashedRooms();
  let n = 0;
  for (const r of S.rooms.values()) {
    if (!(++n % 50)) yield;
    if (r.archiveOnly && !all && r.id !== S.selected && !extra?.has(r.id) && !stashed.has(r.id) && !unsentIn(r.id) && !workMailNew(r)) continue;
    if (!isChat(r) || serverOff(r, off) || (!all && shipmentAway(r))) continue; // shipments in Feed (50-shipments.ts)
    const m = roomModel(r);
    if (r.archiveOnly) {
      let x = archiveEntries.get(m);
      if (!x || x.nicks !== nicks || x.name !== r.bridgeName || x.e.app !== r.app) {
        const lastMsg = m.messages.at(-1);
        // Nobody writes into them and they are never unread, but a work address's new mail (workMailUnread).
        // A mail thread's row is its subject; the account it came to stays in the open thread's head.
        const title = MAIL_APPS.includes(r.app as string) ? (r.bridgeName?.includes(' · ') ? r.bridgeName.slice(r.bridgeName.indexOf(' · ') + 3) : '') || T('(bez predmetu)') : roomTitle(r);
        x = { nicks, name: r.bridgeName, e: { key: r.id, kind: 'room', app: r.app, room: r, title, lastMsg, last: lastMsg?.origin_server_ts || 0, count: 0 } };
        archiveEntries.set(m, x);
      }
      list.push(r.mailKey ? { ...x.e, count: workMailUnread(r) ? 1 : 0 } : { ...x.e });
      continue;
    }
    const lastMsg = inboxLast(m);
    list.push({ key: r.id, kind: 'room', app: r.app, room: r, title: roomTitle(r), lastMsg, last: lastMsg?.origin_server_ts || 0, count: chatUnread(r, m, lastMsg, muted) });
  }
  return list;
}
function chatUnread(r: Room, m: RoomModel, lastMsg: Ev | undefined, muted: ReturnType<typeof mutedRooms>) {
  // A bubble still sending or that failed is shown last; whether someone else wrote last is the server's order.
  const lastIn = lastMsg?.pending || mirrorMark(lastMsg) ? m.messages.findLast((ev) => !ev.pending && !isRedacted(m, ev) && !mirrorMark(ev)) : lastMsg;
  return lastIn && lastIn.sender !== S.userId ? roomUnread(r, m, muted) : 0;
}
/** The entry was read a moment ago: only its own count changed, the rest of the list stands. */
export function recount(e: Entry) {
  if (e.kind === 'thread') e.count = isUnread(e.thread!) ? 1 : 0;
  else if (e.kind === 'room') {
    const muted = mutedRooms();
    const counts = ((e.rooms || [e.room]) as Room[]).map((r): [Room, number] => {
      const m = roomModel(r);
      return [r, r.archiveOnly ? (r.mailKey && workMailUnread(r) ? 1 : 0) : chatUnread(r, m, inboxLast(m), muted)];
    });
    e.count = counts.reduce((n, [, c]) => n + c, 0);
    if (e.counts) e.counts = counts;
  }
  e.unread = e.count > 0 || !!e.flag;
}
/** A merged person's chats are one entry. */
export function mergeParts(list: Entry[], groups: Map<string, MergeGroup>): Entry[] {
  if (!groups.size) return list;
  const parts = new Map<MergeGroup, Entry[]>();
  const out = list.filter((e) => {
    const g = e.kind === 'room' && groups.get(e.key);
    if (g) parts.set(g, [...(parts.get(g) || []), e]);
    return !g;
  });
  const down = parts.size ? downApps() : null;
  for (const [g, ps] of parts) out.push(mergedEntry(g, ps, down));
  return out;
}
/** The inbox state of each entry (archived, low, reminder, unread mark), newest first. */
export const withState = (list: Entry[]) => finished(stateSteps(list));
function* stateSteps(list: Entry[]): Generator<void, Entry[], void> {
  const now = Date.now();
  const batchCutNow = batchWindow(now).cut;
  let n = 0;
  for (const e of list) {
    if (!(++n % 50)) yield;
    const s = entryState(e);
    const due = !!s.remind && s.remind <= now;
    e.low = !!s.low;
    e.work = workTimes().size ? entryWork(e) : false;
    e.remind = s.remind || 0;
    // Karchi wrote while new messages waited (noteHeldReply): once their batch comes the chat is unread again.
    const heldIn = !!s.held && batchCutNow > s.held;
    // A mail thread's own mark lasts only while its address is work (archiveFixed: never unread in Maily).
    e.flag = (!!s.unread && !(e.room?.archiveOnly && archiveFixed(e))) || due || heldIn;
    // A chat without a message here (an old one of the archive, one just made) stands where its draft was begun.
    const begun = e.kind === 'thread' ? (unsentIn(e.key) && draftAt.get(e.key)) || 0 : entryRooms(e).reduce((at, r) => (unsentIn(r.id) ? Math.max(at, draftAt.get(r.id) || 0) : at), 0);
    e.sortTs = Math.max(e.last, due ? s.remind! : 0, e.room?.archiveOnly || !e.last ? begun : 0);
    e.unread = e.count > 0 || e.flag;
    // Archived until something new arrives; a reminder keeps the chat away until it is due.
    // A message of Karchi's that neither Weft's server nor the network took keeps its chat in the inbox.
    e.done = !!s.done && e.last <= s.done && !due && !heldIn && !lastFailed(e);
    e.snoozed = !!s.remind && !due;
    e.archived = e.done || e.snoozed;
    // A message begun in an archived or low priority chat stands in the inbox until it is sent: a draft is never out of sight.
    e.begun = !e.snoozed && begun > (s.done || 0);
  }
  return list.sort((a, b) => b.sortTs! - a.sortTs!);
}

/** Whether the entry's newest message is Karchi's and did not go (refused by the server or the network). */
export function lastFailed(e: Entry) {
  const ev = e.lastMsg, r = e.lastRoom || e.room;
  return !!ev && !!r && ev.sender === S.userId && (!!ev.failed || roomModel(r).failed.has(ev.event_id));
}

/** Opening a chat reads it: unread marks and a due reminder go away. */
export function clearOnOpen(e: Entry) {
  const s = entryState(e);
  const heldIn = !!s.held && batchWindow().cut > s.held;
  const due = !!s.remind && s.remind <= Date.now();
  if (s.unread || due || heldIn) setEntryState(e, { unread: null, remind: null, held: heldIn ? null : s.held });
  // A draft stashed with this reminder is what brought the chat back: its list opens with that draft chosen.
  const it = due && entryStash(e).find((x) => x.remind === s.remind); // stashed with this very reminder, not a plain Ctrl+L
  if (it) { S.stashSel = it.id; render(); }
}

/** An old chat or mail only the archive has: never unread nor archived, except a work address's new mail. */
export const archiveFixed = (e: Entry | null | undefined) => !!e?.room?.archiveOnly && !workMailNew(e.room);
/** Archived up to: now for a chat; a mail's own date for mail, as the archive may bring an older-dated mail later. */
export const archivedAt = (e: Entry) => (e.room?.archiveOnly ? e.last : Math.max(Date.now(), e.last));
export function toggleArchive(e: Entry | null | undefined) {
  if (!e || archiveFixed(e)) return;
  const archived = e.archived;
  if (!archived && selKey() === e.key) selectAfter(e);
  setEntryState(e, archived ? { done: null, remind: null } : { done: archivedAt(e), remind: null, held: null });
}

export function toggleRead(e: Entry | null | undefined) {
  if (!e) return;
  if (e.unread) {
    const held = entryState(e).held;
    setEntryState(e, { unread: null, remind: e.remind && e.remind <= Date.now() ? null : e.remind || null, held: held && batchWindow().cut > held ? null : held });
    if (e.kind === 'room') for (const r of (e.rooms || [e.room]) as Room[]) markRoomRead(r, true);
    else saveSeen({ ...S.account[SEEN], [e.key]: e.thread!.last });
  } else {
    // An old chat or mail of the archive is never unread (Maily would count it), but a work address's new mail.
    if (archiveFixed(e)) return;
    // An open chat would read itself again at once: close it, as Beeper does.
    if (selKey() === e.key) select(null);
    setChatState(e.key, { unread: true });
  }
}

export const toggleLow = (e: Entry | null | undefined) => e && setChatState(e.key, { low: !e.low || null });

export function remindAt(e: Entry | null | undefined, ts: number | null) {
  if (!e) return;
  if (ts && selKey() === e.key) selectAfter(e);
  setChatState(e.key, { remind: ts || null });
  S.overlay = null;
  render();
}

/** Reminder choices: [label, timestamp]. */
export function remindChoices(): [string, number][] {
  const at = (days: number, hour: number) => { const d = new Date(); d.setDate(d.getDate() + days); d.setHours(hour, 0, 0, 0); return d.getTime(); };
  const now = new Date();
  const monday = (8 - now.getDay()) % 7 || 7;
  return [
    [T('O hodinu'), Date.now() + 3600e3],
    now.getHours() < 18 ? [T('Dnes večer'), at(0, 18)] : [T('Zajtra večer'), at(1, 18)],
    [T('Zajtra ráno'), at(1, 8)],
    [T('Budúci týždeň'), at(monday, 8)],
  ];
}

// A reminder that comes due brings its chat back without any other event.
setInterval(() => {
  const st = inboxState();
  const now = Date.now();
  if (cal.today !== Cal.dayNumber(now) || [...Object.values(st), ...stashFor([MAIL]), ...stashFor([EDU_NEW])].some((s) => Number(s.remind) <= now && Number(s.remind) > now - 60e3)) refresh();
}, 30e3);
