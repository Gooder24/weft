import type { Content, Obj, Overlay, Pick, Room } from '../types.ts';
import type { StashItem, StashOp } from '../stash.ts';
import type { LaterItem } from './13-send-later.ts';
import { STASH, applyStash, stashOf, stashHas, GONE_MS } from '../stash.ts';
import { T } from '../i18n.ts';
import { icon } from '../icons.ts';
import { AGENT_DRAFTS, S, appOf, autosize, bcRecord, call, dayLabel, deleteDraft, entryOf, fileContent, goOffline, groupOf, h, imageSize, isMailDraft, isNetErr, keyOfRoom, laterItems, listScroll, liveChat, noteHeldReply, offered, openOverlay, persistDrafts, picked, preview, q, readJson, rec, remindChoices, render, renderSoon, resultRow, saveLater, selKey, selectAfter, setChatState, setDraft, takeMailDraft, textMessage, timeLabel } from './all.ts';
// ------------------------------------------------------------------ stash („Odložené“, app/stash.js)
// What Karchi stashes, and what agents draft, lives in account data on asus and shows in every window. This window
// writes it only through operations kept in localStorage (ep_stash_ops): they are applied to the server's latest copy
// until a sync shows them there, and checked again for a while after, in case a slower window wrote an older copy.
/** A stashed item as this window draws and takes it: stash.ts's fields and the ones the chat box and the list read. */
type Item = StashItem & { body: string; files?: StashFile[]; picks?: Pick[]; remind?: number; by?: string; relay?: { title?: string }; elsewhere?: boolean };
type StashFile = { url: string; name: string; mimetype?: string; size?: number };
/** A stash operation, with the time this window made it and, once the server has it there, when it was seen. */
type Op = StashOp & { at?: number; ok?: number };
type AddOp = Extract<Op, { op: 'add' }>;
type DelOp = Extract<Op, { op: 'del' }>;
/** An agent's draft in sk.karchi.drafts (`weft draft`, the relay), before it lands in its chat's stash. */
type AgentDraft = { id?: string; room?: string; body?: string; files?: StashFile[]; at?: number; by?: string; relay?: { title?: string }; mail?: unknown };
/** A draft handed over to the send-later service (ep_stash_send): what it sends and when, `old` its failure then. */
type StashSend = { id: string; room: string; content: Content; at: number; old?: number };
/** What a failed request brings: asus's status, its message and its JSON error. */
type ApiError = { status?: number; message?: string; data?: { error?: string } };
/** Account data as stash.ts reads it, and the stash as this window shows it. */
type Stored = Parameters<typeof applyStash>[0];
type View = { items: Item[]; gone: Record<string, number> };
/** A DOM event with the element it was handled on typed (the page's handlers read `target` as an element). */
type Hit<E extends Event, T extends HTMLElement = HTMLElement> = E & { target: T; currentTarget: T };
export const RECHECK_MS = 10 * 60000;
export const stashOpsKey = () => `ep_stash_ops:${S.userId}`;
// Read fresh before every change (another tab of this browser shares the list); what is drawn uses `stashRaw`.
export const stashOps = (): Op[] => (S.userId ? readJson(stashOpsKey(), []) : []);
export let stashRaw: { user: string | null; raw: string } | null = null; // { user, raw }: this window's operations as last read or written
export function saveStashOps(ops: Op[]) {
  const raw = JSON.stringify(ops);
  try { localStorage.setItem(stashOpsKey(), raw); } catch { return false; }
  stashRaw = { user: S.userId, raw };
  return true;
}
addEventListener('storage', (e: StorageEvent) => { if (S.userId && e.key === stashOpsKey()) { stashRaw = null; renderSoon(); } });
export let stashMemo: { server: Stored; raw: string; view: View | null; of: Map<string, Item[]> } = { server: null, raw: '', view: null, of: new Map() };
/** The stash as this window shows it: the server's copy with this window's operations on top. */
export function stashNow(): View {
  if (stashRaw?.user !== S.userId) stashRaw = { user: S.userId, raw: S.userId ? localStorage.getItem(stashOpsKey()) || '[]' : '[]' };
  const server = S.account[STASH] as Stored;
  if (stashMemo.server !== server || stashMemo.raw !== stashRaw.raw) {
    let ops: Op[] = [];
    try { ops = JSON.parse(stashRaw.raw); } catch { /* unreadable: none */ }
    stashMemo = { server, raw: stashRaw.raw, view: applyStash(server, ops) as View, of: new Map<string, Item[]>() };
  }
  return stashMemo.view!;
}
export const hiddenHere = new Set<string>(); // items whose files are on their way into (or sit in) this window's box: they leave when it is sent
/** The items of these rooms, kept until the stash changes (every inbox row asks). */
export function stashFor(rooms: string[]): Item[] {
  const view = stashNow();
  const key = rooms.join('|');
  let list = stashMemo.of.get(key);
  if (!list) stashMemo.of.set(key, (list = (stashOf(view, rooms) as Item[]).filter((it) => !hiddenHere.has(it.id))));
  return list;
}
/** Records operations (durable here first), then sends them. False when this browser could not keep them. */
export function stashDo(...ops: Op[]) {
  const at = Date.now();
  if (!saveStashOps([...stashOps(), ...ops.map((op) => ({ ...op, at }))])) return false;
  flushStash();
  return true;
}
export let stashBusy: Promise<void> | null = null;
export let stashAgain = false;
/** Puts this window's operations missing on the server there. Read first: the PUT replaces the whole copy. */
export async function flushStash() {
  if (stashBusy) { stashAgain = true; return stashBusy; }
  if (!S.homeSynced || !S.userId || preview()) return;
  const user = S.userId;
  stashBusy = (async () => {
    try {
      const ops = stashOps();
      if (!ops.length) return;
      const now = (await call('GET', `/user/${q(user)}/account_data/${STASH}`).catch((err) => (err.status === 404 ? {} : Promise.reject(err)))) as Stored;
      const todo = ops.filter((op) => !stashHas(now, op));
      if (todo.length) await call('PUT', `/user/${q(user)}/account_data/${STASH}`, applyStash(now, todo));
      // Seen on the server: kept a while longer to be checked against later copies, then forgotten.
      if (S.userId === user) saveStashOps(stashOps().map((op) => (ops.some((o) => o.at === op.at && sameOp(o, op)) ? { ...op, ok: op.ok || Date.now() } : op)));
      S.stashError = null;
    } catch (err) {
      if (isNetErr(err)) goOffline();
      // Refused (too big, a bad answer): said in the chat, and tried again a minute later, not on every sync.
      else { S.stashError = { at: Date.now(), text: (err as ApiError)?.data?.error || (err as ApiError)?.message || String((err as ApiError)?.status) }; render(); }
    } finally {
      stashBusy = null;
      if (stashAgain) { stashAgain = false; flushStash(); }
    }
  })();
  return stashBusy;
}
export const sameOp = (a: Op, b: Op) => a.op === b.op && (a.op === 'add' ? (a as AddOp).item.id === (b as AddOp).item.id : (a as DelOp).id === (b as DelOp).id);
/** After a sync: operations the server's copy lacks go out again; confirmed ones are forgotten after a while. */
export function checkStash() {
  if (!S.homeSynced || !S.userId) return;
  const server = (S.account[STASH] || {}) as Stored;
  const ops = stashOps();
  const keep = ops.filter((op) => !(op.ok && Date.now() - op.ok > RECHECK_MS && stashHas(server, op)));
  if (keep.length !== ops.length) saveStashOps(keep);
  adoptAgentDrafts();
  checkStashSends();
  bcRecord();
  if (S.stashError && Date.now() - S.stashError.at < 60000) return;
  if (stashOps().some((op) => !stashHas(server, op))) flushStash();
}

/** Agents (`weft draft`, the relay) write drafts to sk.karchi.drafts; each lands in its chat's stash once. Only `weft`
 *  removes them there (a window writing that list could lose a draft an agent wrote meanwhile). */
export function adoptAgentDrafts() {
  const view = stashNow();
  const ops = stashOps();
  const add: Op[] = [];
  for (const it of (S.account[AGENT_DRAFTS]?.items || []) as AgentDraft[]) {
    if (!it?.id || !it.room || !(it.body || it.files?.length) || Date.now() - (it.at || 0) > GONE_MS) continue;
    const op: Op = { op: 'add', item: { id: `agent:${it.id}`, room: it.room, body: it.body || '', at: it.at, pos: it.at, by: it.by || 'agent', ...(it.files?.length ? { files: it.files } : {}), ...(it.relay ? { relay: it.relay } : {}), ...(it.mail ? { mail: it.mail } : {}) } };
    if (!stashHas(view, op) && !ops.some((o) => sameOp(o, op))) add.push(op);
  }
  if (add.length) stashDo(...add);
}

/** A chat's stash: a merged chat's from all its networks. */
export const stashRooms = (r: Room): string[] => { const g = groupOf(r.id); return g ? g.rooms || [r.id] : [r.id]; };
export const chatStash = (r: Room): Item[] => stashFor(stashRooms(r));
export const newStashId = () => `s${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;

/** The message box goes to the stash and empties (after Ctrl+S or „Odložiť“ asked when to remind). Files are uploaded
 *  first (to asus only; they go to nobody); if that fails, everything stays in the box. With `remind` the chat also
 *  goes away until then, like Ctrl+L, and comes back with this item chosen. */
export async function stashBox(r: Room, remind = 0) {
  const draft = S.drafts.get(r.id) || '';
  const text = draft.trim();
  const files = [...(S.attach.get(r.id) || [])];
  if ((!text && !files.length) || S.stashing) return;
  // Names picked from the list go along (two people of the chat share them), relative to the stashed text.
  const lead = draft.search(/\S|$/);
  const picks = (picked.get(r.id) || []).filter((x: Pick) => x.at >= lead && x.at + x.key.length <= lead + text.length).map((x) => ({ ...x, at: x.at - lead }));
  let up: StashFile[] = [];
  if (files.length) {
    S.stashing = r.id;
    render();
    try {
      up = await Promise.all(files.map(async (f) => { const c = await fileContent(f); return { url: c.url, name: f.name, mimetype: c.info.mimetype, size: f.size }; }));
    } catch {
      S.stashing = null;
      S.stashNote = { room: r.id, text: T('Prílohy sa nepodarilo odložiť (asus neodpovedá). Ostali v poli.') };
      render();
      return;
    }
    S.stashing = null;
  }
  const item: Item = { id: newStashId(), room: r.id, body: text, at: Date.now(), pos: Date.now(), ...(up.length ? { files: up } : {}), ...(picks.length ? { picks } : {}), ...(remind ? { remind } : {}) };
  if (!stashDo({ op: 'add', item })) return render();
  const e = remind ? entryOf(r.id) : null;
  if (e) {
    if (selKey() === e.key) selectAfter(e);
    setChatState(e.key, { remind });
  }
  // Only what was stashed leaves the box: text typed or files added during the upload stay.
  const now = S.drafts.get(r.id) || '';
  if (now === draft) deleteDraft(r.id);
  else if (now.startsWith(draft)) setDraft(r.id, now.slice(draft.length).replace(/^\s+/, ''));
  const left = (S.attach.get(r.id) || []).filter((f) => !files.includes(f));
  if (left.length) S.attach.set(r.id, left);
  else S.attach.delete(r.id);
  if (!(S.drafts.get(r.id) || '').trim() && !left.length) {
    boxFrom.delete(r.id);
    if (S.replyTo?.room === r.id) S.replyTo = null; // the box is empty: the next message is no answer
  }
  S.stashNote = null;
  S.focusComposer = true;
  render();
}

export const boxFrom = new Map<string, string>(); // room id -> „Odpoveď z chatu …“: the box holds a relayed answer taken from the stash
export const boxStash = new Map<string, string[]>(); // room id -> ids of items with files in its box: they leave the stash once it is sent or emptied
/** The item goes into the chat's message box after what is typed there and leaves the stash. One with files stays
 *  there (hidden in this window) until the box is sent or emptied: files in a box do not survive a reload. */
export function takeStashed(r: Room, it: Item) {
  if (isMailDraft(it)) return takeMailDraft(it);
  if (S.editing?.room === r.id) return;
  S.stashSel = null;
  S.stashEdit = null;
  if (it.files?.length) return takeStashFiles(r, it);
  if (!stashDo({ op: 'del', id: it.id })) return;
  putInBox(r, it);
}
export function putInBox(r: Room, it: Item) {
  const now = S.drafts.get(r.id) || '';
  const before = now.trimEnd() ? `${now.trimEnd()}\n` : '';
  if (it.body) {
    setDraft(r.id, before + it.body);
    if (it.picks?.length) { picked.set(r.id, [...(picked.get(r.id) || []), ...it.picks.map((x) => ({ ...x, at: x.at + before.length }))]); persistDrafts(); }
  }
  if (it.relay) boxFrom.set(r.id, T`Odpoveď z chatu ${it.relay.title || 'chat'}, pripravil Weft · pošli, uprav alebo odober`);
  S.focusComposer = true;
  render();
}
/** Sent or emptied: the items whose files were in this box are done. */
export function doneBoxStash(roomId: string) {
  const ids = boxStash.get(roomId) || [];
  boxStash.delete(roomId);
  if (ids.length) stashDo(...ids.map((id): Op => ({ op: 'del', id })));
}
/** A stashed item's files, downloaded from asus. */
export const stashedFiles = (it: Item) => Promise.all((it.files || []).map(async (f) => {
  const [server, id] = f.url.slice(6).split('/') as [string, string];
  const res = await fetch(`/_matrix/client/v1/media/download/${q(server)}/${q(id)}`, { headers: { Authorization: `Bearer ${S.token}` } });
  if (!res.ok) throw new Error(res.status as unknown as string);
  const blob = await res.blob();
  return new File([blob], f.name || 'subor', { type: f.mimetype || blob.type });
}));
/** A taken item's files come down into the box's attachments, then its text; if they do not come, it stays stashed. */
export async function takeStashFiles(r: Room, it: Item) {
  hiddenHere.add(it.id);
  stashMemo.of.clear();
  render();
  try {
    const files = await stashedFiles(it);
    S.attach.set(r.id, [...(S.attach.get(r.id) || []), ...files]);
    for (const f of files) imageSize(f);
    boxStash.set(r.id, [...(boxStash.get(r.id) || []), it.id]);
    putInBox(r, it);
  } catch {
    hiddenHere.delete(it.id);
    stashMemo.of.clear();
    S.stashNote = { room: r.id, text: T('Prílohy sa nepodarilo stiahnuť, ostali odložené.') };
    render();
  }
}
/** „Poslať“: the item goes out now, beside whatever is in the box, once however many devices press it. A window's
 *  own send cannot promise that (each device has its own transaction ids), so the item goes to the send-later
 *  service: it sends with its one device and the item's id as the transaction id, and the homeserver lets one
 *  transaction id through once. Two devices hand over the same id, so a repeated write changes nothing. The service's
 *  list is one blob another window may overwrite with an older copy, so the hand-over is kept (ep_stash_send) and
 *  made again after every sync that lacks it, and the draft leaves the stash only once the service says it is sent. */
export function sendStashed(r: Room, it: Item) {
  if (isMailDraft(it)) return takeMailDraft(it); // a mail goes from the mail form, where Karchi sees whom it goes to
  const to: Room = S.rooms.get(it.room) && liveChat(S.rooms.get(it.room)) ? S.rooms.get(it.room) as Room : r;
  // Files come down first: they go out from the box; so does everything where the send-later service is not offered.
  if (it.files?.length || !offered.later()) return takeStashed(r, it);
  const sends = stashSends();
  if (S.editing?.room === r.id || !it.body.trim() || sends[it.id]) return;
  const key = `stash:${it.id}`;
  if (it.picks?.length) picked.set(key, it.picks);
  let content: Content;
  try { content = textMessage(to, it.body.trim(), 0, key); } finally { picked.delete(key); }
  if (!saveStashSends({ ...sends, [it.id]: { id: `stash-${it.id}`, room: to.id, content, at: Date.now() } })) return;
  noteHeldReply(to);
  render();
  pushStashSends();
}
export const stashSendsKey = () => `ep_stash_send:${S.userId}`;
export const stashSends = (): Record<string, StashSend> => (S.userId ? readJson(stashSendsKey(), {}) : {});
export function saveStashSends(sends: Record<string, StashSend>) {
  try { localStorage.setItem(stashSendsKey(), JSON.stringify(sends)); return true; } catch { return false; }
}
export let stashPushing: Promise<void> | null = null;
export let stashPushAgain = false;
/** Puts every waiting hand-over on the service's list as it is on the server now (one failed before this press is
 *  tried again, like its „Skúsiť znova“). */
export function pushStashSends() {
  if (!Object.keys(stashSends()).length) return;
  if (stashPushing) { stashPushAgain = true; return; } // a press during a write: written right after it
  stashPushing = saveLater((list) => {
    const sends = Object.values(stashSends());
    let out = list;
    const olds: Record<string, number> = {};
    for (const s of sends) {
      const x = out.find((y) => y.id === s.id);
      // `old`, noted at the first write from the server's list: a failure from before this press, retried here and
      // told apart from a new one without comparing this device's clock with the server's.
      if (s.old === undefined) olds[s.id] = x?.failed || 0;
      if (!x) out = [...out, { id: s.id, room: s.room, at: s.at, seq: 0, content: s.content }];
      else if (x.failed && x.failed === (s.old ?? x.failed)) out = out.map((y) => (y === x ? { ...x, at: s.at, failed: undefined, error: undefined } : y));
    }
    const cur = stashSends();
    for (const v of Object.values(cur)) if (v.old === undefined && v.id in olds) v.old = olds[v.id];
    saveStashSends(cur);
    return out;
  }).finally(() => {
    stashPushing = null;
    if (stashPushAgain) { stashPushAgain = false; pushStashSends(); }
  });
}
/** After a sync: a sent hand-over takes its draft out of the stash, a refused one leaves it with the reason, one the
 *  list lacks (another window wrote over it) is made again. Older than the service keeps its record: never again. */
export function checkStashSends() {
  const sends = stashSends();
  // A draft another window handed over and the service sent (that window may be closed by now) leaves here too.
  const sentHere = (stashNow().items || []).filter((it: Item) => !sends[it.id] && laterItems().some((y) => y.id === `stash-${it.id}` && y.sent));
  if (sentHere.length) stashDo(...sentHere.map((it): Op => ({ op: 'del', id: it.id })));
  const ids = Object.keys(sends);
  if (!ids.length) return;
  const left = { ...sends };
  let missing = false;
  for (const sid of ids) {
    const s = sends[sid]!;
    const x = laterItems().find((y) => y.id === s.id);
    if (x?.sent) { stashDo({ op: 'del', id: sid }); delete left[sid]; }
    else if (x?.failed && s.old !== undefined && x.failed !== s.old) { delete left[sid]; S.stashNote = { room: s.room, text: T`Koncept neodišiel (${x.error || '?'}), ostáva v Odložených.` }; }
    else if (Date.now() - s.at > 6 * 864e5) delete left[sid];
    else if (!x || x.failed) missing = true; // the list lacks it, or still has the old failure: made again
  }
  if (Object.keys(left).length !== ids.length) { saveStashSends(left); render(); }
  if (missing) pushStashSends();
}
/** Saves an edited item as a new one in its place; a window that changed the same item meanwhile keeps its version too. */
export function saveStashEdit(it: Item, body: string) {
  S.stashEdit = null;
  if (body.trim() === it.body.trim()) return render();
  const id = newStashId();
  // Under a millisecond off the old place (a ms timestamp still tells it apart): two windows' versions never tie.
  const item: Item = { ...it, id, body: body.trim(), from: it.from || it.id, at: Date.now(), pos: (it.pos ?? it.at ?? 0) + Math.random() };
  delete item.twin;
  delete item.elsewhere; // only how this window showed it
  if (!body.trim()) stashDo({ op: 'del', id: it.id });
  else stashDo({ op: 'add', item }, { op: 'del', id: it.id });
  S.stashSel = body.trim() ? id : null;
  render();
}
/** Alt+↑/↓: the item swaps places with its neighbour (as a new item, so moves from two windows never fight). */
export function moveStashed(r: Room, it: Item, by: number) {
  const list = chatStash(r);
  const i = list.findIndex((x) => x.id === it.id);
  const j = i + by;
  if (i < 0 || j < 0 || j >= list.length) return;
  const other = list[j]!;
  const near = list[j + by];
  const pa = other.pos ?? other.at ?? 0;
  const pb = near ? near.pos ?? near.at ?? 0 : pa + (by < 0 ? 1000 : -1000);
  const mid = (pa + pb) / 2;
  let pos = mid;
  const ops: Op[] = [];
  if (mid === pa || mid === pb) {
    // The neighbour and the next one tie (old data), so nothing fits between: the neighbour steps aside, by more than
    // a timestamp's rounding, and the item takes its place.
    const step = 0.01 + Math.random() / 100;
    const { twin: t, elsewhere: x, ...o } = other;
    ops.push({ op: 'add', item: { ...o, id: newStashId(), pos: pa + 2 * by * step } }, { op: 'del', id: other.id });
    pos = pa + by * step;
  }
  const id = newStashId();
  const { twin, elsewhere, ...rest } = it;
  stashDo({ op: 'add', item: { ...rest, id, pos } }, { op: 'del', id: it.id }, ...ops);
  S.stashSel = id;
  render();
}
/** Delete: gone from the stash; „Vrátiť“ (or Ctrl+Z in the list) brings it back for a while. */
export function dropStashed(r: Room, it: Item) {
  if (!stashDo({ op: 'del', id: it.id })) return;
  const list = chatStash(r);
  S.stashSel = list[0]?.id || null;
  const { twin, elsewhere, ...rest } = it;
  S.stashUndo = { room: r.id, item: rest, until: Date.now() + 15000 };
  setTimeout(() => { if (S.stashUndo?.item === rest && Date.now() >= S.stashUndo.until) { S.stashUndo = null; render(); } }, 15100);
  render();
}
export function undoStashDrop() {
  const u = S.stashUndo;
  if (!u) return;
  S.stashUndo = null;
  const id = newStashId();
  stashDo({ op: 'add', item: { ...u.item, id } as Item });
  S.stashSel = id;
  render();
}
/** Ctrl+S anywhere in an open chat: a box with something in it asks when to remind (Ctrl+S or Enter again: no
 *  reminder) and goes to the stash; an empty one takes the only item, or opens the list with the keyboard on it. */
export function stashShortcut() {
  const r = S.rooms.get(S.selected as string);
  if (!r || !liveChat(r) || S.editing || rec) return;
  if ((S.drafts.get(r.id) || '').trim() || S.attach.get(r.id)?.length) return openStashAsk(r);
  const list = chatStash(r);
  if (list.length === 1) return takeStashed(r, list[0]!);
  if (!list.length) return;
  S.stashOpen = { ...S.stashOpen, [keyOfRoom(r.id)]: true };
  S.stashSel = list[0]!.id;
  render();
  document.querySelector<HTMLElement>('.stashlist')?.focus();
}
export const openStashAsk = (r: Room) => { if (!S.stashing) openOverlay('stashask', { room: r.id }); };
/** „Odložiť: …“ – only stash, or stash and remind at one of Ctrl+L's times (the same numbers). */
export function stashAskView(o: Overlay) {
  const r = S.rooms.get(o.room as string);
  const choices: [string, number][] = remindChoices();
  const go = (ts: number) => { S.overlay = null; render(); if (r) stashBox(r, ts); };
  o.flat = [() => go(0), ...choices.map(([, ts]) => () => go(ts))];
  return [
    h('div', { class: 'rsec' }, T`Odložiť koncept a pripomenúť: ${entryOf(o.room)?.title || ''}`),
    h('div', { class: 'results', ...listScroll(o), tabindex: -1, 'data-root': '__overlay', onkeydown: (ev: KeyboardEvent) => {
      const n = Number(ev.key);
      if (n >= 1 && n <= choices.length) { ev.preventDefault(); o.flat![n]!(); }
      else if (ev.key === 'ArrowDown' || ev.key === 'ArrowUp') { ev.preventDefault(); o.index = ((o.index as number) + (ev.key === 'ArrowDown' ? 1 : -1) + o.flat!.length) % o.flat!.length; render(); }
      else if (ev.key === 'Enter') { ev.preventDefault(); o.flat![o.index as number]!(); }
    } },
    resultRow(o, null, 0, [h('kbd', { class: 'num' }, 'Ctrl+S'), h('div', { class: 'rmeta' }, h('b', {}, T('Len odložiť'))), h('time', {}, T('bez pripomienky'))]),
    choices.map(([label, ts], i) => resultRow(o, null, i + 1, [h('kbd', { class: 'num' }, String(i + 1)), h('div', { class: 'rmeta' }, h('b', {}, label)), h('time', {}, `${dayLabel(ts)} ${timeLabel(ts)}`)]))),
  ];
}
export function startStashEdit(it: Item) {
  S.stashSel = it.id;
  S.stashEdit = { id: it.id, text: it.body, item: it };
  render();
  const box = document.querySelector<HTMLTextAreaElement>('.stashedit');
  if (box) { box.focus(); box.setSelectionRange(box.value.length, box.value.length); autosize(box); }
}
/** The list has the keyboard (its rows have no focus of their own): ↑ ↓ choose, Enter takes, Ctrl+Enter sends, E edits,
 *  Alt+↑ ↓ moves, Delete removes, Ctrl+Z brings it back, Esc goes back to the message box. */
export function stashKey(e: Hit<KeyboardEvent>, r: Room) {
  if (e.target.tagName === 'TEXTAREA' || e.isComposing) return;
  if (e.target !== e.currentTarget && e.target.closest('button')) return; // a focused action button keeps its own keys
  const list = chatStash(r);
  if (!list.length) return;
  keepStashOpen(r);
  const i = Math.max(0, list.findIndex((x) => x.id === S.stashSel));
  const it = list[i]!;
  const mod = e.ctrlKey || e.metaKey;
  const key = e.key.toLowerCase();
  // After each key the chosen row is brought into sight inside the list (it may be a newly drawn list).
  const done = (fn: () => void) => {
    e.preventDefault(); e.stopPropagation(); fn();
    requestAnimationFrame(() => document.querySelector('.stashlist .stashrow.on')?.scrollIntoView({ block: 'nearest' }));
  };
  if (e.altKey && (key === 'arrowup' || key === 'arrowdown')) return done(() => moveStashed(r, it, key === 'arrowup' ? -1 : 1));
  if (key === 'arrowdown' || key === 'arrowup') return done(() => { S.stashSel = list[(i + (key === 'arrowdown' ? 1 : -1) + list.length) % list.length]!.id; render(); });
  if (key === 'enter' && mod) return done(() => sendStashed(r, it));
  if (key === 'enter' || (mod && key === 's')) return done(() => takeStashed(r, it));
  if (key === 'delete' || key === 'backspace') return done(() => dropStashed(r, it));
  if ((key === 'e' || key === 'f2') && !mod && !e.altKey) return done(() => startStashEdit(it));
  if (mod && key === 'z') return done(undoStashDrop);
  if (key === 'escape') return done(() => { S.focusComposer = true; render(); });
}
/** Once Karchi works in the list it stays open, whatever comes on top. */
export const keepStashOpen = (r: Room) => { const key = keyOfRoom(r.id); if (S.stashOpen?.[key] === undefined) S.stashOpen = { ...S.stashOpen, [key]: true }; };
/** The chat's stash over its message box: „Odložené N“, open by itself when an agent's draft is on top. */
export function stashView(r: Room) {
  if (S.editing?.room === r.id) return null; // the box holds a sent message being edited: nothing goes into it
  let list = chatStash(r);
  // An item being edited here that another window took, changed or moved meanwhile: the editor stays, and saving
  // keeps this version as a new item.
  const ed = S.stashEdit;
  if (ed && stashRooms(r).includes(ed.item.room as string) && !list.some((x) => x.id === ed.id)) list = [{ ...ed.item, elsewhere: true } as Item, ...list];
  const undo = S.stashUndo?.room === r.id && S.stashUndo.until > Date.now() ? S.stashUndo : null;
  const note = S.stashNote?.room === r.id ? S.stashNote.text : S.stashError ? T`Odložené sa na asus neuložili (${S.stashError.text}); skúsim to znova o minútu.` : '';
  if (!list.length && !undo && !note && S.stashing !== r.id) return null;
  const key = keyOfRoom(r.id);
  const open = S.stashOpen?.[key] ?? !!list[0]?.by;
  const sel = list.find((x) => x.id === S.stashSel) || list[0];
  const toggle = () => { S.stashOpen = { ...S.stashOpen, [key]: !open }; render(); };
  return h('div', { class: 'stash', 'data-key': 'stash' },
    list.length ? h('button', { class: 'stashhead', 'aria-expanded': String(open), title: open ? T('Skryť odložené') : T('Ukázať odložené (Ctrl+S v prázdnom poli)'), onclick: toggle },
      icon('clipboard-note'), h('span', {}, T('Odložené')), h('b', {}, String(list.length)), icon(open ? 'arrow-down' : 'arrow-right')) : null,
    open && list.length ? h('div', {
      class: 'stashlist', tabindex: 0, role: 'listbox', 'aria-label': T('Odložené koncepty'),
      'aria-activedescendant': sel ? `stash-${sel.id}` : undefined, onkeydown: (e: Hit<KeyboardEvent>) => stashKey(e, r),
    }, list.map((it) => stashRow(r, it, it === sel)),
    h('small', { class: 'stashkeys' }, r.archiveOnly ? T('Enter do mailu · E upraviť · Alt+↑↓ posunúť · Del zmazať') : T('Enter vziať · Ctrl+Enter poslať · E upraviť · Alt+↑↓ posunúť · Del zmazať · Esc späť'))) : null,
    S.stashing === r.id ? h('div', { class: 'stashinfo' }, h('span', {}, T('Odkladám prílohy…'))) : null,
    note ? h('div', { class: 'stashinfo' }, h('span', {}, note), S.stashNote ? h('button', { class: 'ghost', title: T('Zavrieť'), onclick: () => { S.stashNote = null; render(); } }, icon('close')) : null) : null,
    undo ? h('div', { class: 'stashinfo' }, h('span', {}, T('Odložený koncept je zmazaný.')),
      h('button', { class: 'ghost', title: 'Ctrl+Z', onclick: undoStashDrop }, icon('undo'), h('span', {}, T('Vrátiť')))) : null);
}
export function stashRow(r: Room, it: Item, on: boolean) {
  const editing = S.stashEdit?.id === it.id;
  const net = it.room !== r.id ? appOf(S.rooms.get(it.room)?.app)?.name : '';
  const meta = [
    it.by ? T`od ${it.by === 'agent' ? T('agenta') : it.by}` : '',
    it.twin ? T('iná verzia (upravené v dvoch oknách)') : '',
    (it.remind as number) > Date.now() && entryOf(it.room)?.remind ? T`pripomenie sa ${dayLabel(it.remind as number)} ${timeLabel(it.remind as number)}` : '',
    it.elsewhere ? T('medzitým zmenené v inom okne; uloží sa ako nový') : '',
    stashSends()[it.id] || laterItems().some((y) => y.id === `stash-${it.id}` && !y.sent && !y.failed) ? T('odosiela sa…') : '',
    it.relay ? T`odpoveď z chatu ${it.relay.title || 'chat'}` : '',
    it.files?.length ? T`súbory: ${it.files.length}` : '',
    net ? T`cez ${net}` : '',
    it.at ? `${dayLabel(it.at)} ${timeLabel(it.at)}` : '',
  ].filter(Boolean).join(' · ');
  return h('div', {
    class: `stashrow${on ? ' on' : ''}${it.twin ? ' twin' : ''}`, id: `stash-${it.id}`, 'data-key': it.id, role: 'option', 'aria-selected': String(on),
    onclick: (e: Hit<MouseEvent>) => {
      keepStashOpen(r);
      if (e.target.closest('button, textarea')) return;
      S.stashSel = it.id;
      const list = e.currentTarget.closest<HTMLElement>('.stashlist');
      render();
      list?.focus();
    },
  },
  editing ? h('textarea', {
    class: 'stashedit', rows: 1, value: S.stashEdit!.text, 'aria-label': T('Upraviť odložený koncept'),
    oninput: (e: Hit<Event, HTMLTextAreaElement>) => { S.stashEdit!.text = e.target.value; autosize(e.target); },
    onkeydown: (e: Hit<KeyboardEvent, HTMLTextAreaElement>) => {
      if (e.isComposing) return;
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); const list = e.target.closest<HTMLElement>('.stashlist'); S.stashEdit = null; render(); list?.focus(); return; }
      if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); e.stopPropagation(); const list = e.target.closest<HTMLElement>('.stashlist'); saveStashEdit(it, e.target.value); list?.focus(); }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') { e.preventDefault(); e.stopPropagation(); saveStashEdit(it, e.target.value); }
    },
  }) : h('div', { class: 'stashtext' }, it.body || (it.files || []).map((f) => f.name).join(', ')),
  meta ? h('small', {}, meta) : null,
  on && !editing ? h('div', { class: 'stashacts' },
    isMailDraft(it) ? h('button', { class: 'ghost', title: T('Otvoriť ako mail, odošleš ho tam (Enter)'), onclick: () => takeMailDraft(it) }, icon('mail'), h('span', {}, T('Do mailu')))
      : h('button', { class: 'ghost', title: T('Do poľa správy (Enter)'), onclick: () => takeStashed(r, it) }, icon('arrow-down'), h('span', {}, T('Vziať'))),
    it.files?.length || isMailDraft(it) ? null : h('button', { class: 'ghost', title: T('Poslať hneď, pole správy ostane (Ctrl+Enter)'), onclick: () => sendStashed(r, it) }, icon('arrow-up'), h('span', {}, T('Poslať'))),
    h('button', { class: 'ghost', title: T('Upraviť tu (E)'), onclick: () => startStashEdit(it) }, icon('pencil'), h('span', {}, T('Upraviť'))),
    h('button', { class: 'ghost', title: T('Posunúť vyššie (Alt+↑)'), onclick: () => moveStashed(r, it, -1) }, icon('arrow-up'), h('span', {}, T('Vyššie'))),
    h('button', { class: 'ghost', title: T('Posunúť nižšie (Alt+↓)'), onclick: () => moveStashed(r, it, 1) }, icon('arrow-down'), h('span', {}, T('Nižšie'))),
    h('button', { class: 'ghost', title: T('Zmazať (Delete), dá sa vrátiť'), onclick: () => dropStashed(r, it) }, icon('trash'), h('span', {}, T('Zmazať')))) : null);
}

export const accountOut = (): Obj => readJson('ep_account_out', {});
/** Type → the content last sent and not answered yet: sync's echo of an older one must not undo it (quick clicks). */
export const accountSending = new Map<string, Obj | undefined>();
/** Saves account data; offline the change stays here and goes out once the server answers. */
export function putAccount(type: string, content: Obj | undefined) {
  S.account[type] = content;
  // Online before the first sync the copy's account data may be old: the change goes out once sync has brought the
  // server's (applySync), so it never overwrites what another device changed meanwhile.
  if (preview()) { (S.previewOut ||= new Map<string, unknown>()).set(type, content); return Promise.resolve(); }
  accountSending.set(type, content);
  const answered = () => { if (accountSending.get(type) === content) accountSending.delete(type); };
  return call('PUT', `/user/${q(S.userId as string)}/account_data/${type}`, content).finally(answered).then(() => {
    const out = accountOut();
    if (JSON.stringify(out[type]) !== JSON.stringify(content)) return;
    delete out[type];
    localStorage.setItem('ep_account_out', JSON.stringify(out));
  }, (err) => {
    if (!isNetErr(err)) throw err;
    localStorage.setItem('ep_account_out', JSON.stringify({ ...accountOut(), [type]: content }));
    goOffline();
  });
}
