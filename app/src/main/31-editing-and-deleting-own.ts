import { canRate, editImportance } from './61-labs.ts';
import { T } from '../i18n.ts';
import type { CallError, ChatSpot, ChatTimeline, Child, Content, Ev, Holder, MergeView, MsgRules, Overlay, Room, RoomModel, State } from '../types.ts';
import { icon } from '../icons.ts';
import { atKeys, drawOlder, renderChat, LINKS, ROOM_FEATURES, S, appOf, call, callOf, contentOf, isConnector, copyKind, copyLink, copyMessage, copyPlain, deleteDraft, dmPartner, downloadVoice, forwardContent, forwardMessage, groupOf, groupRooms, h, isBot, isRedacted, keepPicks, loadRoomHistory, memberName, mergeKey, networkName, noteHeldReply, onIdle, openForward, openNickFor, openRelay, persistDrafts, phoneChat, picked, pollIn, prov, q, render, roomModel, setDraft, shareLink, textMessage, txnId, writeIn, renderOwn } from './all.ts';
// ------------------------------------------------------------------ editing and deleting own messages

/** How long, and how many times, a network lets a sent message be edited or deleted (seconds), for a room
 *  whose bridge announces nothing in com.beeper.room_features. Discord has no limits. */
export const LIMITS: Record<string, { edit?: number; delete?: number; edits?: number }> = {
  whatsapp: { edit: 900, delete: 172800 },
  messenger: { edit: 900, edits: 5 },
  instagram: { edit: 900, edits: 5 },
};
/** A room's own announcement of what a message may do (com.beeper.room_features). */
type RoomFeatures = { edit?: number; edit_max_age?: number; edit_max_count?: number; delete?: number; delete_max_age?: number; delete_for_me?: boolean; member_actions?: { invite?: number } };
/** What the room's bridge announces, if anything. Of several announcements the one under the same state key as the
 *  room's m.bridge wins, else the first by key; an empty one announces nothing. */
export function roomFeatures(r: Room): RoomFeatures | undefined {
  const bridgeKey = [...r.state.keys()].find((k) => k.startsWith('m.bridge|'))?.slice('m.bridge|'.length);
  const found = [...r.state].filter(([k, c]) => k.startsWith(`${ROOM_FEATURES}|`) && c && Object.keys(c).length)
    .map(([k, c]): [string, Content] => [k.slice(ROOM_FEATURES.length + 1), c]).sort(([a], [b]) => (a === bridgeKey ? -1 : b === bridgeKey ? 1 : a < b ? -1 : a > b ? 1 : 0));
  return found[0]?.[1] as RoomFeatures | undefined;
}
/** What Karchi may do with a sent message: what the room's bridge says (a level above 0 is allowed, ages in seconds),
 *  or LIMITS by network when it says nothing. */
export function msgRules(r: Room): MsgRules {
  if (phoneChat(r)) return { editOk: false, deleteOk: false }; // what the phone sent stays as it went
  if (r.postRoom) return { editOk: false, deleteOk: false }; // a channel of Teams: only there
  const f = roomFeatures(r);
  if (!f) return { editOk: true, deleteOk: true, ...(LIMITS[r.app!] || {}) };
  return { editOk: f.edit! > 0, edit: f.edit_max_age, edits: f.edit_max_count, deleteOk: f.delete! > 0, delete: f.delete_max_age };
}
export const ageOk = (ev: Ev, maxSec: number | undefined) => !maxSec || Date.now() - ev.origin_server_ts < maxSec * 1000;
export function canEdit(r: Room, m: RoomModel, ev: Ev) {
  const l = msgRules(r);
  return ev.sender === S.userId && !ev.pending && !ev.archived && !r.archiveOnly && !isRedacted(m, ev) && ev.type === 'm.room.message' && l.editOk
    && ['m.text', 'm.emote', 'm.notice'].includes(contentOf(m, ev).msgtype!) && !pollIn(ev, ev.content) && !callOf(ev) && ageOk(ev, l.edit) && !(m.editCount.get(ev.event_id)! >= l.edits!);
}
// A call's line is the network's record of it, not a message Karchi wrote: it is never edited or deleted from here; nor
// is a copy the archive keeps (an older message, a mail).
const removable = (r: Room, m: RoomModel, ev: Ev) => !ev.pending && !ev.archived && !r.archiveOnly && !isRedacted(m, ev) && !callOf(ev);
export const canDelete = (r: Room, m: RoomModel, ev: Ev) => { const l = msgRules(r); return ev.sender === S.userId && removable(r, m, ev) && l.deleteOk && ageOk(ev, l.delete); };
/** „Odstrániť u mňa“: any message, own or theirs, however old, leaves Karchi's side only. WhatsApp does it through Weft's
 *  own route of its bridge (server/bridges/whatsapp-weft-delete.patch), X by a plain deletion, as its bridge announces. */
export const canForget = (r: Room, m: RoomModel, ev: Ev) => removable(r, m, ev)
  && ((r.app === 'whatsapp' && !!r.bridgebot && !r.statusRoom) || !!roomFeatures(r)?.delete_for_me);
/** The text of a message without the quote of the message it answers (the reply fallback). */
export function plainBody(c: Content) {
  const body = c.body || '';
  if (!c['m.relates_to']?.['m.in_reply_to'] || !body.startsWith('> ')) return body;
  const lines = body.split('\n');
  const i = lines.findIndex((l) => !l.startsWith('>'));
  return lines.slice(i < 0 ? lines.length : i).join('\n').replace(/^\n/, '');
}

/** The message box takes the message's text; Enter saves the edit, Esc puts back what was being written. */
export function startEdit(r: Room, ev: Ev) {
  const m = roomModel(r);
  if (!canEdit(r, m, ev)) return;
  writeIn(r); // a merged chat edits in the message's own chat
  if (S.editing?.room !== r.id) S.editing = { room: r.id, draft: S.drafts.get(r.id) || '', picks: picked.get(r.id) } as State['editing'];
  S.editing!.event = ev.event_id;
  S.replyTo = null;
  const text = plainBody(contentOf(m, ev));
  setDraft(r.id, text);
  keepPicks(r.id, contentOf(m, ev), text);
  S.focusComposer = true;
  S.caret = text.length;
  const box = document.querySelector<HTMLTextAreaElement>(`[data-root="${CSS.escape(r.id)}"]`);
  if (box) box.value = text; // render keeps a focused field's own value
  render();
}
export function endEdit() {
  const e = S.editing;
  if (!e) return;
  S.editing = null;
  if (e.draft) setDraft(e.room, e.draft);
  else deleteDraft(e.room);
  if (e.picks) { picked.set(e.room, e.picks); persistDrafts(); } // the draft's own picks come back with it
  const box = document.querySelector<HTMLTextAreaElement>(`[data-root="${CSS.escape(e.room)}"]`);
  if (box) box.value = e.draft;
  S.focusComposer = true;
  render();
}
export async function saveEdit(r: Room) {
  const m = roomModel(r);
  const ev = m.byId.get(S.editing?.event!);
  const text = (S.drafts.get(r.id) || '').trim();
  const before = ev && plainBody(contentOf(m, ev));
  const said = textMessage(r, text, (S.drafts.get(r.id) || '').search(/\S|$/)); // before endEdit brings the draft back
  if (!ev && S.editing?.event) return alert(T('Upravovaná správa sa ešte načítava. Skús to o chvíľu.')); // the editor stays
  // What the network allows may have changed while the editor was open: the editor stays, nothing is sent.
  if (ev && text !== before && !(text ? canEdit(r, m, ev) : canDelete(r, m, ev))) {
    return alert(text ? T('Túto správu už sieť nedovolí upraviť.') : T('Túto správu sieť nedovolí odstrániť.'));
  }
  endEdit();
  if (!ev || text === before) return;
  if (!text) return deleteMessage(r, ev); // an emptied message is one to delete, as in Beeper
  const msgtype = contentOf(m, ev).msgtype;
  const content = { msgtype, body: `* ${text}`, 'm.new_content': { ...said, msgtype }, 'm.relates_to': { rel_type: 'm.replace', event_id: ev.event_id } };
  await sendLocal(r, 'm.room.message', content, T('Úprava sa neuložila.'));
}
export async function deleteMessage(r: Room, ev: Ev) {
  if (!confirm(T('Odstrániť správu pre všetkých?'))) return;
  await sendLocal(r, 'm.room.redaction', { redacts: ev.event_id }, T('Správu sa nepodarilo odstrániť.'));
}
export async function forgetMessage(r: Room, ev: Ev) {
  const net = appOf(r.app)?.name || '', days = Math.round((msgRules(r).delete || 0) / 86400);
  const late = ev.sender === S.userId && days && !canDelete(r, roomModel(r), ev) ? ' ' + T`Pre všetkých to ${net} dovolí len ${days} dni od odoslania.` : '';
  if (!confirm(T`Odstrániť správu len u teba? Zmizne z Weftu aj z tvojho telefónu, ostatní ju uvidia ďalej.` + late)) return;
  if (r.app !== 'whatsapp') return sendLocal(r, 'm.room.redaction', { redacts: ev.event_id }, T('Správu sa nepodarilo odstrániť.'));
  const local = { event_id: txnId(), type: 'm.room.redaction', content: { redacts: ev.event_id }, redacts: ev.event_id, sender: S.userId!, origin_server_ts: Date.now() };
  const show = (on: boolean) => { if (on) r.events.set(local.event_id, local); else r.events.delete(local.event_id); r.version++; renderOwn(); };
  show(true);
  try {
    await prov(LINKS.find((a) => a.id === 'whatsapp')!, 'POST', `/weft/delete-for-me/${q(r.id)}/${q(ev.event_id)}`);
    setTimeout(() => show(false), 10e3); // the bridge's own deletion came by sync long before
  } catch (err) {
    show(false);
    const e = err as CallError;
    alert(e.status === 404 && e.errcode !== 'M_NOT_FOUND' ? T('Tento WhatsApp most to ešte nevie. Odstráň ju v telefóne, zmizne aj tu.')
      : e.errcode === 'M_NOT_FOUND' ? T('WhatsApp túto správu už nemá alebo nie je pripojený, takže ju nejde odstrániť.') : T('Správu sa nepodarilo odstrániť, WhatsApp neodpovedal. Skús to o chvíľu.'));
  }
}
/** Shows an edit or a deletion at once and sends it; the server's copy replaces it when it comes back. */
export async function sendLocal(r: Room, type: string, content: Content, failed: string) {
  if (r?.archiveOnly) return;
  noteHeldReply(r);
  const txn = txnId();
  const local = { event_id: txn, type, content, sender: S.userId!, origin_server_ts: Date.now(), ...(type === 'm.room.redaction' ? { redacts: content.redacts } : {}) };
  r.events.set(txn, local);
  r.version++;
  renderOwn();
  try {
    const res = type === 'm.room.redaction'
      ? await call<{ event_id?: string }>('PUT', `/rooms/${q(r.id)}/redact/${q(content.redacts!)}/${txn}`, {})
      : await call<{ event_id?: string }>('PUT', `/rooms/${q(r.id)}/send/${type}/${txn}`, content);
    if (r.events.has(txn) && res.event_id) { r.events.delete(txn); r.events.set(res.event_id, { ...local, event_id: res.event_id }); }
  } catch {
    r.events.delete(txn);
    alert(failed);
  }
  r.version++;
  renderOwn();
}
/** Karchi's last editable message in the open chat, a merged one included: [its room, the message] (Ctrl+J). */
export function lastEditableIn(r: Room) {
  const t = timelineOf(r);
  const ev = t.msgs.findLast((x) => { const xr = t.roomOf(x); return canEdit(xr, roomModel(xr), x); });
  return ev ? [t.roomOf(ev), ev] : [r, null];
}

/** The "⋯" of a message, also by a right click: what can be done with it. */
export function openMsgMenu(e: MouseEvent, r: Room, ev: Ev) {
  const at = (e.currentTarget as HTMLElement).getBoundingClientRect?.();
  const sel = getSelection();
  const marked = sel && !sel.isCollapsed && (e.currentTarget as HTMLElement).closest?.('.msg')?.contains(sel.anchorNode) ? sel.toString().trim() : '';
  const o = { kind: 'msgmenu', room: r.id, event: ev.event_id, marked, x: e.type === 'contextmenu' ? e.clientX : at.left, y: e.type === 'contextmenu' ? e.clientY : at.bottom + 4 };
  if (!msgMenuView(o)) return; // nothing to offer (a bot's name): the browser's own menu
  e.preventDefault();
  e.stopPropagation();
  S.overlay = o;
  render();
}
/** An EduPage message's right-click menu (its thread on the right, 22-view.ts eduMenu): its text or the part marked. */
export function eduMenuView(o: Overlay) {
  const item = (label: string, key: string | null, text: string) => ctxItem(icon('copy'), label, key, () => { S.overlay = null; render(); void copyPlain(text); });
  const marked = String(o.marked || '');
  const text = String(o.text || '');
  return ctxMenu(o, [[marked ? item(T('Kopírovať označené'), 'Ctrl+C', marked) : null,
    text ? item(T('Kopírovať text'), !marked && o.root ? 'Ctrl+C' : null, text) : null]]);
}
export function msgMenuView(o: Overlay) {
  const r = S.rooms.get(o.room!)!;
  const m = r && roomModel(r);
  const ev = m?.byId.get(o.event!);
  if (!ev) return null;
  const item = (glyph: Child, label: string, key: string | null, fn: () => void, danger?: boolean) => ctxItem(glyph, label, key, () => { S.overlay = null; render(); fn(); }, danger);
  const c = contentOf(m, ev);
  const kind = copyKind(m, ev);
  // Text marked inside the message (a right click on it) copies that part, as the browser's own menu would.
  const marked = String(o.marked || '');
  const picked = S.pick?.event === ev.event_id;
  return ctxMenu(o, [
    [marked ? item(icon('copy'), T('Kopírovať označené'), 'Ctrl+C', () => { void copyPlain(marked); }) : null,
      kind ? item(icon('copy'), kind === 'image' ? T('Kopírovať fotku') : kind === 'file' ? T('Kopírovať súbor') : T('Kopírovať text'), !marked && picked ? 'Ctrl+C' : null, () => copyMessage(r, ev)) : null,
      c.msgtype === 'm.audio' && c.url ? item(icon('download'), T('Stiahnuť hlasovku'), 'Ctrl+S', () => downloadVoice(r, ev, c)) : null],
    [canRate(m, ev) ? item(icon('label'), T('Dôležitosť správy'), null, () => editImportance(r, ev)) : null,
      canEdit(r, m, ev) ? item(icon('pencil'), T('Upraviť'), S.pick?.event === ev.event_id ? 'E' : null, () => startEdit(r, ev)) : null,
      !r.archiveOnly && !shareLink(c) && forwardContent(m, ev) ? item(icon('forward'), T('Preposlať…'), null, () => forwardMessage(r, ev)) : null,
      ev.sender === S.userId && !r.archiveOnly && !ev.archived ? item(icon('eye'), T('Keď odpíše, ukázať kamošovi…'), null, () => openRelay(r, ev)) : null,
      ev.sender !== S.userId && !ev.archived && !r.archiveOnly && !isConnector(r) && !isBot(ev.sender) && !dmPartner(r) ? item(icon('label'), T`Prezývka pre ${memberName(r, ev.sender)}…`, null, () => openNickFor([ev.sender], networkName(r, ev.sender))) : null],
    // A shared post or reel: the one place besides Preposlať where its address shows.
    ((link) => (link ? [item(icon('forward'), T('Preposlať…'), null, () => openForward(link)), item(icon('link'), T('Kopírovať odkaz'), null, () => copyLink(link))] : []))(isRedacted(m, ev) ? '' : shareLink(contentOf(m, ev))),
    // What cannot be undone: last, apart; the one that reaches other people under it in the error colour.
    [canForget(r, m, ev) ? item(icon('trash'), T('Odstrániť u mňa'), null, () => forgetMessage(r, ev)) : null,
      canDelete(r, m, ev) ? item(icon('trash'), T('Odstrániť pre všetkých'), null, () => deleteMessage(r, ev), true) : null],
  ]);
}

/** A right-click menu row: an icon() or a network's picture, the label (whole on hover when it is cut), a muted
 *  note on the right (shortcut, time). */
export const ctxItem = (glyph: Child, label: string, note: string | null | undefined, onclick: () => void, danger?: boolean) =>
  h('button', { class: danger ? 'mi danger' : 'mi', onclick }, glyph, h('span', { class: 'ml', title: label.length > 34 ? label : null }, label), note ? h('kbd', {}, note) : null);
/** A right-click menu at the pointer, or null when it has nothing: groups of rows (null = absent), a divider between
 *  those that are not empty, kept inside the window by its height counted from its rows (32 px each, a divider 9, a
 *  note its wrapped lines, counted generously for a phone's larger font: rather a little higher than cut off). */
export function ctxMenu(o: Overlay, groups: Child[][]) {
  const close = () => { S.overlay = null; render(); };
  const parts = groups.map((g) => g.flat().filter(Boolean)).filter((g) => g.length);
  if (!parts.length) return null;
  const rows = parts.flat();
  const height = 12 + rows.reduce<number>((n, el) => n + ((el as HTMLElement).classList.contains('mnote') ? 8 + 19 * Math.ceil((el as HTMLElement).textContent!.length / 28) : 32), 0) + 9 * (parts.length - 1);
  const x = Math.max(8, Math.min(o.x!, innerWidth - Math.min(348, innerWidth - 8)));
  const y = Math.max(8, Math.min(o.y!, innerHeight - height - 8));
  return h('div', { class: 'veil clear', onclick: close, oncontextmenu: (e: MouseEvent) => { e.preventDefault(); close(); } },
    h('div', { class: 'menu ctx', style: { left: `${x}px`, top: `${y}px` }, onclick: (e: MouseEvent) => e.stopPropagation() },
      parts.flatMap((g, i) => (i ? [h('hr'), ...g] : g))));
}

// An open chat draws its last CHAT_FIRST messages, a screenful (from the "Nové správy" line or a message search
// opened, when those are older), and more right after it is on screen; scrolling near the top draws CHAT_MORE
// older ones before asking the server for history.
export const CHAT_FIRST = 15;
export const CHAT_MORE = 10;
let moreNow = CHAT_MORE; // fewer on a computer that draws them slowly, so the wheel never waits long
let nearQueued = 0;
let drawnChat: string | null = null;
// Where Karchi was in each chat (by inbox key): the message at the top, how far below the top it was and where the
// chat was drawn from. Kept when he leaves the chat or it is merged, so coming back shows the same place; a chat left
// at its end opens at its end again (or on its „Nové správy“ line).
export const chatSpots = new Map<string, ChatSpot>();
export let spotWant: (ChatSpot & { key: string; tries: number }) | null = null; // the place the open chat still has to come back to
const placesOf = new WeakMap<Ev[], Map<string, number>>(); // of a list of messages -> where those asked for stand in it
/** Where a message stands in a chat's list (-1: nowhere in it): looked for once, however long the chat is. */
function placeIn(msgs: Ev[], id: string | null | undefined | false): number {
  if (!id) return -1;
  const had = placesOf.get(msgs) || placesOf.set(msgs, new Map()).get(msgs)!;
  let i = had.get(id);
  if (i === undefined) had.set(id, (i = msgs.findLastIndex((ev) => ev.event_id === id)));
  return i;
}
/** Index of the first message drawn in the open chat. */
export function chatFrom(v: Holder, msgs: Ev[]) {
  const fresh = drawnChat !== v.id;
  if (fresh) { drawnChat = v.id; v.drawFrom = spotWant?.key === v.id ? spotWant.drawFrom || null : null; v.revealOlder = false; }
  let from = placeIn(msgs, v.drawFrom);
  if (from < 0) from = Math.max(0, msgs.length - CHAT_FIRST);
  const newHere = S.newFrom && (v.rooms ? v.rooms.includes(S.newFrom.room) : S.newFrom.room === v.id);
  const place = (id: string | null | undefined | false) => placeIn(msgs, id);
  const line = place(newHere && S.newFrom!.event), focus = place(S.focusEvent);
  // A jump far out of what is drawn moves the drawn part there, never draws all that lies between.
  const jump = !fresh && focus >= 0 && S.focusScrolled !== S.focusEvent, to = jump ? chatTo(v, msgs) : 0;
  const far = jump && (focus < from - 2 * CHAT_BELOW || focus > to + 2 * CHAT_BELOW);
  if (far) from = Math.max(0, focus - 10);
  if (far || (jump && v.drawTo && focus >= to - 1)) v.drawTo = focus + 2 * CHAT_BELOW < msgs.length ? msgs[focus + CHAT_BELOW]!.event_id : null;
  for (const i of [line, focus]) if (i >= 0 && i - 10 < from) from = Math.max(0, i - 10);
  // It opens far above its end: a screenful from that place is drawn, what is below it a few at a time (chatBelow).
  if (fresh) {
    const spot = spotWant?.key === v.id ? place(spotWant.id) : -1;
    const at = S.focusEvent && S.focusScrolled !== S.focusEvent ? focus : spot >= 0 ? spot : S.scrollNew ? line : -1;
    v.drawTo = at >= 0 && at + 2 * CHAT_BELOW < msgs.length ? msgs[at + CHAT_BELOW]!.event_id : null;
  } else if (v.drawTo && focus >= chatTo(v, msgs) - 1) v.drawTo = null;
  // Older messages came from the server while Karchi waited at the top: they show at once.
  if (v.revealOlder && from > 0) { from = Math.max(0, from - CHAT_MORE); v.revealOlder = false; }
  v.drawFrom = msgs[from]?.event_id || null;
  return from;
}
const CHAT_BELOW = 20;
/** Index after the last message drawn: all of them, but in a chat opened far above its end not yet (`drawTo`). */
export function chatTo(v: Holder, msgs: Ev[]) {
  const at = placeIn(msgs, v.drawTo) + 1;
  if (!at) v.drawTo = null;
  return at || msgs.length;
}
let belowQueued = false;
/** The open chat lacks its newest messages (`data-cut`): some more are drawn in the next idle moment, at once when he nears them. */
export function chatBelow(near = false) {
  if (belowQueued && !near) return;
  const more = () => {
    const r = S.rooms.get(S.selected!); // the chat open by now, maybe another one than when this step was put off
    if (!r || !document.querySelector('[data-scroll=chat][data-cut]')) return;
    const t = timelineOf(r), to = chatTo(t.holder, t.msgs) + (near ? 2 : 1) * CHAT_MORE;
    t.holder.drawTo = to < t.msgs.length ? t.msgs[to - 1]!.event_id : null;
    renderChat();
  };
  if (near) return more();
  belowQueued = true;
  const idle = () => {
    if (atKeys()) return void setTimeout(idle, 500); // he writes in it: a key does not wait for what he does not see
    onIdle(() => { belowQueued = false; more(); }, 300);
  };
  idle();
}

/** A merged chat's view: its chats' models and messages in time order, with where it is drawn from. */
export const mergeViews = new Map<string, MergeView>(); // by merge key
export const oldestTs = (r: Room) => roomModel(r).messages[0]?.origin_server_ts ?? Infinity;
/** What a chat shows: its room's messages, or a merged chat's from all its chats in time order. A chat's messages
 *  older than what another one has loaded so far wait, so the history never seems to skip a network. `holder` keeps
 *  where drawing starts (the room, or the merged chat whichever of its chats it writes to). */
export function timelineOf(r: Room): ChatTimeline {
  const g = groupOf(r.id);
  if (!g) return { holder: r, msgs: roomModel(r).messages, roomOf: () => r, parts: [r], g: null };
  const parts = groupRooms(g);
  const key = mergeKey(g);
  let v = mergeViews.get(key);
  if (!v) mergeViews.set(key, (v = { id: key, rooms: [], models: [] }));
  const models = parts.map(roomModel);
  if (models.length !== v.models.length || models.some((m, i) => m !== v!.models[i])) {
    const floor = Math.max(...parts.map((x) => (x.historyDone ? -Infinity : oldestTs(x))).filter(Number.isFinite), -Infinity);
    const roomOf = new Map<string, Room>();
    const msgs: Ev[] = [];
    parts.forEach((x, i) => { for (const ev of models[i]!.messages) if (ev.origin_server_ts >= floor || ev.pending) { msgs.push(ev); roomOf.set(ev.event_id, x); } });
    msgs.sort((a, b) => a.origin_server_ts - b.origin_server_ts); // stable: an album keeps its order
    Object.assign(v, { rooms: parts.map((x) => x.id), models, msgs, roomOf });
  }
  return { holder: v, msgs: v.msgs!, roomOf: (ev) => v!.roomOf!.get(ev.event_id) || r, parts, g };
}

/** More of the chat can still be drawn or loaded: a remembered place not drawn yet may still come. */
export function spotCanCome(r: Room) {
  const t = timelineOf(r);
  return t.holder.drawFrom !== t.msgs[0]?.event_id || t.parts.some((x) => !x.historyDone);
}

/** Scrolling up nears the first message drawn: older ones already here are drawn before he gets to them. */
let lastTop = 0;
export function chatScrolled(r: Room, box: HTMLElement) {
  const top = box.scrollTop, up = top < lastTop;
  lastTop = top;
  if (!up && box.hasAttribute('data-cut') && box.scrollHeight - top - box.clientHeight < 600) chatBelow(true);
  if (top < 300 || (up && top < 1200 && box.querySelector(':scope > .cstart:empty'))) chatNearTop(r);
}

/** Near the top of the open chat: older messages already here are drawn, else the server is asked for more (in a
 *  merged chat, by the chat that has loaded the least far back). */
export function chatNearTop(r: Room) {
  const t = timelineOf(r);
  const from = chatFrom(t.holder, t.msgs);
  if (from > 0) {
    // A few at a time, once a frame and after it (its own drawing is not added to theirs), so the wheel never waits; a remembered place comes in larger steps.
    if (spotWant) { t.holder.drawFrom = t.msgs[Math.max(0, from - 25)]!.event_id; renderChat(); return; }
    nearQueued ||= requestAnimationFrame(() => setTimeout(() => {
      nearQueued = 0;
      if (S.selected !== r.id) return;
      const v = timelineOf(r), at = chatFrom(v.holder, v.msgs);
      if (at <= 0) return;
      v.holder.drawFrom = v.msgs[Math.max(0, at - moreNow)]!.event_id;
      const began = performance.now();
      if (!drawOlder(r)) renderChat();
      const took = performance.now() - began;
      moreNow = took > 12 ? Math.max(4, moreNow >> 1) : took < 6 ? Math.min(CHAT_MORE, moreNow + 2) : moreNow;
    }));
    return;
  }
  t.holder.revealOlder = true;
  const next = t.parts.filter((x) => !x.historyDone).sort((a, b) => oldestTs(b) - oldestTs(a))[0];
  if (!next) return;
  // A page of nothing but the chat's changes (73-chat-changes.ts) leaves the chat as it was, so no scroll asks for the next.
  const before = roomModel(next);
  void Promise.resolve(loadRoomHistory(next)).then(() => {
    const now = roomModel(next);
    if (S.selected === r.id && now.messages.length === before.messages.length && now.infos.length > before.infos.length) chatNearTop(r);
  });
}

/** A message not seen yet counts 48 px (content-visibility in app.css). The chat is put on a place only once the
 *  messages from there `px` up have their real height, or the place moves away as they get it: from `el`, or its end. */
export function laidOut(box: HTMLElement, px = box.clientHeight, el: Element | null = box.lastElementChild) {
  while (el && el.parentElement !== box) el = el.parentElement;
  if (el?.matches('.tonew')) el = el.previousElementSibling; // the arrow stands in the view, not after the messages
  for (let done = 0; el && done < px;) {
    const from = el;
    let top = el;
    for (let i = 0; i < 6 && el; i++, el = el.previousElementSibling) {
      top = el;
      if (el.matches('.msg:not([data-near])')) el.setAttribute('data-near', ''); // a redraw keeps it (morphInto)
    }
    done += from.getBoundingClientRect().bottom - top.getBoundingClientRect().top;
  }
}

/** Ctrl+↓ and the floating arrow: down to the „Nové správy“ line when it is still below, else to the newest message. */
export function chatToNew() {
  const box = document.querySelector<HTMLElement>('[data-scroll=chat]');
  if (!box) return;
  spotWant = null;
  const r = S.rooms.get(S.selected!), drawn = box.querySelector('.cnew');
  // From where he stands now; a line not drawn yet is in the end that is not either.
  const under = drawn ? drawn.getBoundingClientRect().top > box.getBoundingClientRect().bottom - 40 : box.hasAttribute('data-cut');
  if (r && box.hasAttribute('data-cut')) { // the end is not drawn yet: from it up, not all the way down to it
    Object.assign(timelineOf(r).holder, { drawFrom: null, drawTo: null });
    renderChat();
    box.scrollTop = 0;
  }
  const line = box.querySelector<HTMLElement>('.cnew');
  if (line && under) {
    laidOut(box, undefined, line);
    box.scrollTop += line.getBoundingClientRect().top - box.getBoundingClientRect().top - parseFloat(getComputedStyle(box).paddingTop) + 8;
    S.onLine = true;
  } else {
    laidOut(box);
    box.scrollTop = box.scrollHeight;
    S.onLine = false;
  }
  chatAwayCheck(box);
}
/** The floating arrow shows while the open chat is scrolled up from its end. */
export function chatAwayCheck(box: HTMLElement) {
  const away = box.hasAttribute('data-cut') || box.scrollHeight - box.scrollTop - box.clientHeight > 200;
  if (away === S.chatAway) return;
  S.chatAway = away;
  const b = box.querySelector<HTMLButtonElement>(':scope > .tonew button');
  if (b && b.hidden === away) b.hidden = !away; // a new chat's arrow is already hidden: no write, no mutation
}

// The message box grows with its text without a render: a chat that stood at its end stays there above it.
let endOf: HTMLElement | null = null, endHeight = 0;
const endWatch = new ResizeObserver(([e]) => {
  const box = e!.target as HTMLElement, less = endHeight - box.clientHeight;
  endHeight = box.clientHeight;
  if (less > 0 && !S.onLine && box.scrollHeight - box.scrollTop - endHeight - less <= 40) box.scrollTop = box.scrollHeight;
});
export function chatKeepsEnd(box: HTMLElement) {
  if (box === endOf) return;
  endWatch.disconnect();
  endOf = box;
  endHeight = box.clientHeight;
  endWatch.observe(box);
}


export const setSpotWant = (v: typeof spotWant) => (spotWant = v);
/** A chat is being opened: it starts from its last messages again, also when it is the one open before. */
export const drawAnew = () => { drawnChat = null; };
