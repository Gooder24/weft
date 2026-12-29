import { chatNote } from '../chat-note.ts';
import { icon } from '../icons.ts';
import { T } from '../i18n.ts';
import type { Ev, Room } from '../types.ts';
import { S, h, listDate, memberName, render, roomModel, showPop, timelineOf } from './all.ts';
// ------------------------------------------------------------------ what changed in a chat

/* Karchi, 2026-12-29: „tieto random oznamy dávať do infa a nie ako message“. A new group photo, a nickname, who came or
 * left, a vote, „Reacted … to your message“: whichever way it came (a bridge's member event, a bridge's notice, a line of
 * old history), it is no message. The chat's info has them all, newest first: under a group's name with its members, in a
 * person's profile, and in the chat's menu. Calls stay in the chat. */

/** The live bridges' own lines of this kind: a changed timer of disappearing messages, a pinned message. */
const TIMER = 'disappearing_timer';
const known = new WeakMap<Ev, boolean>();
/** Whether an event is such a line, not something a person wrote. The archive's newest message of an old chat counts
 *  as a message always: it gives another one unless the chat has nothing else. */
export function isChatNote(ev: Ev): boolean {
  let hit = known.get(ev);
  if (hit === undefined) known.set(ev, (hit = readNote(ev)));
  return hit;
}
function readNote(ev: Ev) {
  const c = ev.content || {}, body = String(c.body || '');
  if (ev.archived) return !ev.archivePreview && ev.type === 'm.room.message' && !ev.archiveFiles?.length && (ev.note === true || chatNote(body));
  if (c.msgtype !== 'm.notice') return false;
  return (c['com.beeper.action_message'] as { type?: string } | undefined)?.type === TIMER || /^(?:Unp|P)inned a message\.?$/.test(body);
}

/** Lines that do not say who: the person's name goes before them. */
const NOBODY = /^(?:Liked|Reacted|Pinned|Unpinned|Set|Turned|Disappearing) /;
type Change = { id: string; ts: number; text: string };
/** Everything that changed in a chat (a merged one: in all of its chats), newest first. */
export const chatChanges = (rooms: Room[]): Change[] => rooms.flatMap((r) => {
  const m = roomModel(r);
  return [...m.notes, ...m.infos.map((ev) => {
    const body = String(ev.content?.body || '');
    return { id: ev.event_id, ts: ev.origin_server_ts, text: NOBODY.test(body) ? `${memberName(r, ev.sender)}: ${body}` : body };
  })];
}).sort((a, b) => b.ts - a.ts);

const rows = (list: Change[]) => list.map((x) => h('div', { class: 'chg', 'data-key': x.id }, h('span', {}, x.text), h('small', {}, listDate(x.ts))));
/** Older ones are found as the chat loads its older messages. */
const more = (rooms: Room[]) => (rooms.some((r) => !r.historyDone) ? h('p', { class: 'chgmore', 'data-key': 'more' }, T('Staršie sa ukážu, keď v chate prejdeš na staršie správy.')) : null);

/** „Zmeny v chate“ of the open chat for its menu and its members' list; null when nothing changed. */
export function changesItem(r: Room | null | undefined) {
  if (!r || S.selected !== r.id) return null;
  const n = chatChanges(timelineOf(r).parts).length;
  return n ? { label: T`Zmeny v chate (${n})`, run: () => openChanges(r) } : null;
}
export function openChanges(r: Room) {
  const head = document.querySelector('.chead .cwho');
  if (!head || S.selected !== r.id) return;
  const parts = timelineOf(r).parts;
  const list = h('div', { class: 'mplist', tabindex: 0 }, rows(chatChanges(parts)), more(parts));
  showPop(r, h('div', { class: 'mpop chgpop' }, h('div', { class: 'mphead' }, T('Zmeny v chate')), list), head.getBoundingClientRect());
  list.focus(); // the arrows and PageDown read on
}

let whole: string | null = null; // the chat whose profile shows all of them
/** The same in a person's profile: the newest five, the rest on a click. */
export function profileChanges(rooms: Room[]) {
  const list = chatChanges(rooms), key = rooms[0]?.id || '';
  if (!list.length) return null;
  const all = whole === key || list.length <= 5;
  return h('div', { class: 'prof-sec', 'data-key': 'changes' }, h('h3', {}, icon('clipboard-note'), T('Zmeny v chate')),
    rows(all ? list : list.slice(0, 5)),
    all ? more(rooms) : h('button', { type: 'button', class: 'ghost', onclick: () => { whole = key; render(); } }, T`Ukázať všetky (${list.length})`));
}
