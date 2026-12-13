import { icon } from '../icons.ts';
import { T } from '../i18n.ts';
import type { ArchiveTo, CallError, Child, ChatTimeline, Entry, Ev, Holder, LinkApp, MergedTimeline, Room, RoomModel } from '../types.ts';
import { fitActs, keysTakeBar, mailReason, APPS, CHAT_FIRST, CONNECTORS, LINKS, MAIL_APPS, S, appOf, avatar, copyMessage, bubbleKept, calSuggestions, callButtonTarget, callWhere, canEdit, chatAwayCheck, chatCompose, chatFrom, chatIntro, chatNearTop, chatStatus, chatTint, chatToNew, closeThread, contentOf, dayLabel, dayTitle, discordCompose, dismissHint, dmGhosts, dmPartner, entryOf, firstName, forwardBar, forwardContent, forwardMessage, fullDate, ghostKey, h, heldBar, igThreadCompose, igThreadOf, inDiscordThread, isAnnouncements, isChat, isConnector, isRedacted, joinedPeople, laterBubbles, loadRoomHistory, mailAccounts, memberCount, memberName, membersHover, mergeChats, mergeHints, messageSummary, norm, oldestTs, openCall, openMenu, openProfile, personChat, phoneChat, phoneTarget, prov, pruneGifs, q, readMarks, receiptLogFor, ref, refreshLinks, relayBar, render, renderSoon, roomAvatar, roomModel, roomTitle, seenOf, selKey, sendState, sendWords, setSpotWant, shareLink, shipmentCard, shutMembers, spotWant, startEdit, stashView, threadNote, timeLabel, timelineOf, togglePanel, writeArchived, writeIn, writeOther, writeTo, chatFindBar } from './all.ts';
// ------------------------------------------------------------------ blocks, the rail beside a chat, the keyboard's message

// A chat falls into blocks: each day, and within a day whatever comes after an hour of silence. A block starts under
// its separator (the day, or the time), has a tick on the rail at the chat's right edge, and Ctrl+↑ ↓ step by them.
export const BLOCK_GAP = 60 * 60e3;
export const dayOf = (ts: number) => { const d = new Date(ts); return d.getFullYear() * 400 + d.getMonth() * 32 + d.getDate(); };
/** Indices of the messages of `msgs` that start a block, each with whether it starts a day: [[i, day]]. */
export const blocksMemo = new WeakMap<Ev[], { n: number; list: [number, boolean][] }>();
export function blocksOf(msgs: Ev[]): [number, boolean][] {
  let out = blocksMemo.get(msgs);
  if (out && out.n === msgs.length) return out.list;
  const list: [number, boolean][] = [];
  for (let i = 0; i < msgs.length; i++) {
    const ts = msgs[i]!.origin_server_ts;
    const prev = msgs[i - 1]?.origin_server_ts!;
    const day = i === 0 || dayOf(ts) !== dayOf(prev);
    if (day || ts - prev >= BLOCK_GAP) list.push([i, day]);
  }
  blocksMemo.set(msgs, (out = { n: msgs.length, list }));
  return list;
}
export const startsBlock = (msgs: Ev[], i: number): boolean => i === 0 || dayOf(msgs[i]!.origin_server_ts) !== dayOf(msgs[i - 1]!.origin_server_ts)
  || msgs[i]!.origin_server_ts - msgs[i - 1]!.origin_server_ts >= BLOCK_GAP;

/** The rail (T3 Code's outline): one tick per block of the loaded chat, evenly spaced, a day's longer. The pointer
 *  anywhere on it rests on the nearest tick, which grows with its neighbours and shows its day, time and first
 *  message; a click (or a finger let go, which felt each tick pass) brings that message under the header. No pick:
 *  the keys stay for typing. The ticks of the blocks in view are lit (railMark), the wheel over it scrolls the chat,
 *  and the arrow on top loads older history while the server has more. */
export let railMemo: { sig: string; el: HTMLElement | null; holder?: Holder } = { sig: '', el: null };
export let railAt = -1; // the tick the pointer or finger rests on
export let railPtr: { y?: number; more?: boolean } | null = null; // where the pointer rests on the rail ({ y } on the strip, { more } on the arrow), for a rebuilt rail
export let railDrag: HTMLElement | null = null; // the strip a finger or the held mouse drags: its rail is not rebuilt until let go
export function chatRail(t: ChatTimeline): Child {
  const list = blocksOf(t.msgs);
  const more = t.parts.some((x) => !x.historyDone);
  const busy = t.parts.some((x) => x.loading);
  if (list.length < 2 && !more) return null;
  // Rebuilt only when its ticks or its arrow change, not for every message or receipt.
  const sig = `${more}${busy}${list.map(([i, day]) => (day ? '+' : '-') + t.msgs[i]!.event_id).join('')}`;
  const kept = railMemo.el?.isConnected && railMemo.holder === t.holder;
  if (kept && (railMemo.sig === sig || railMemo.el!.contains(railDrag))) return ref(railMemo.el!);
  railAt = -1;
  const step = list.length > 1 ? 100 / (list.length - 1) : 0;
  const el = h('div', { class: 'crail', 'aria-hidden': 'true', onwheel: railWheel },
    more ? h('button', { class: `rmore${busy ? ' busy' : ''}`, type: 'button', tabindex: -1, onclick: railOlder, onpointerenter: railMoreCard, onpointerleave: railLeave }, icon('arrow-up')) : null,
    list.length ? h('div', { class: 'rstrip', style: { height: `${(list.length - 1) * 8 + 12}px` }, onpointerdown: railDown, onpointermove: railMove, onpointerup: railUp, onpointercancel: railLeave, onpointerleave: railLeave, onlostpointercapture: railLost },
      list.map(([i, day], k) => h('span', { class: `rtick${day ? ' day' : ''}`, 'data-key': t.msgs[i]!.event_id, style: { top: `calc(6px + (100% - 12px) * ${(k * step / 100).toFixed(5)})` } }))) : null,
    h('div', { class: 'rcard' }));
  railMemo = { sig, el, holder: t.holder };
  el._live = (live: HTMLElement) => { if (railMemo.el === el) railMemo.el = live; };
  return el;
}
/** The tick nearest to the pointer: the strip's height spread evenly over its ticks. */
export function railIndex(strip: HTMLElement, y: number): number {
  const n = strip.children.length;
  const a = strip.getBoundingClientRect();
  const span = a.height - 12;
  if (n < 2 || span <= 0) return 0;
  return Math.max(0, Math.min(n - 1, Math.round(((y - a.top - 6) / span) * (n - 1))));
}
export function railRest(strip: HTMLElement, k: number, touch: boolean) {
  if (k === railAt) return;
  const ticks = strip.children;
  const from = railAt;
  for (let d = -2; d <= 2; d++) ticks[railAt + d]?.removeAttribute('data-near');
  railAt = k;
  for (let d = -2; d <= 2; d++) ticks[k + d]?.setAttribute('data-near', Math.abs(d) as unknown as string);
  const tick = ticks[k] as HTMLElement;
  // A buzz for each tick the finger passed (a day's longer), however fast it went: one pulse, or a pattern of them.
  if (touch) {
    const passed: number[] = [];
    const dir = from < 0 ? 0 : Math.sign(k - from);
    for (let j = from < 0 ? k : from + dir; passed.length < 8; j += dir) { passed.push(ticks[j]!.classList.contains('day') ? 12 : 5); if (j === k) break; }
    navigator.vibrate?.(passed.length === 1 ? passed[0]! : passed.flatMap((ms, j) => (j ? [20, ms] : [ms])));
  }
  const r = S.rooms.get(S.selected!);
  const t = r && timelineOf(r);
  const ev = t?.msgs.find((x) => x.event_id === tick.dataset.key);
  if (!ev) return;
  const er = t!.roomOf(ev);
  const who = ev.sender === S.userId ? T('Ty') : firstName(memberName(er, ev.sender));
  railCard(strip.parentNode as HTMLElement, tick, [h('b', {}, `${dayTitle(ev.origin_server_ts)} ${timeLabel(ev.origin_server_ts)}`),
    h('span', {}, `${who}: ${messageSummary(roomModel(er), ev).slice(0, 160)}`)]);
}
/** The rail's one card, to the left of `at`, inside the window. */
export function railCard(rail: HTMLElement, at: HTMLElement, content: HTMLElement[]) {
  const card = rail.querySelector<HTMLElement>(':scope > .rcard')!;
  card.replaceChildren(...content);
  card.classList.add('on');
  const a = at.getBoundingClientRect();
  card.style.left = `${Math.max(8, rail.getBoundingClientRect().left - card.offsetWidth - 6)}px`;
  card.style.top = `${Math.max(8, Math.min(a.top + a.height / 2 - card.offsetHeight / 2, innerHeight - card.offsetHeight - 8))}px`;
}
export function railLeave(e: PointerEvent & { currentTarget: HTMLElement }) {
  if (e.type === 'pointerleave' && e.currentTarget.hasPointerCapture?.(e.pointerId)) return; // a drag goes on outside it
  const rail = e.currentTarget.closest<HTMLElement>('.crail')!;
  rail.querySelector(':scope > .rcard')?.classList.remove('on');
  for (const tick of rail.querySelectorAll('.rtick[data-near]')) tick.removeAttribute('data-near');
  railAt = -1;
  railPtr = null;
  if (e.type === 'pointercancel') railFree();
}
/** The browser took the drag away without a pointerup or pointercancel: it is over all the same. */
export function railLost(e: { currentTarget: HTMLElement }) {
  if (railDrag === e.currentTarget) railFree();
}
/** A drag ended: the rail catches up with the ticks and the arrow that came meanwhile. */
export function railFree() {
  railDrag = null;
  renderSoon();
}
export function railDown(e: PointerEvent & { currentTarget: HTMLElement }) {
  if (e.button !== 0) return;
  e.preventDefault(); // no text selection, no scrolling under a finger
  e.currentTarget.setPointerCapture(e.pointerId);
  railDrag = e.currentTarget;
  railPtr = { y: e.clientY };
  railRest(e.currentTarget, railIndex(e.currentTarget, e.clientY), e.pointerType !== 'mouse');
}
export function railMove(e: PointerEvent & { currentTarget: HTMLElement }) {
  railPtr = { y: e.clientY };
  railRest(e.currentTarget, railIndex(e.currentTarget, e.clientY), e.pointerType !== 'mouse' && e.buttons > 0);
}
export function railUp(e: PointerEvent & { currentTarget: HTMLElement }) {
  const strip = e.currentTarget;
  if (!strip.hasPointerCapture(e.pointerId)) return;
  strip.releasePointerCapture(e.pointerId);
  railFree();
  const tick = strip.children[railIndex(strip, e.clientY)] as HTMLElement | undefined;
  const over = e.pointerType === 'mouse' && document.elementFromPoint(e.clientX, e.clientY)?.closest('.rstrip') === strip;
  if (!over) railLeave({ type: 'pointerup', currentTarget: strip } as PointerEvent & { currentTarget: HTMLElement });
  if (tick) railJump(tick.dataset.key!);
}
export function railWheel(e: WheelEvent & { currentTarget: HTMLElement }) {
  const box = e.currentTarget.parentNode!.querySelector<HTMLElement>(':scope > [data-scroll=chat]');
  if (box) box.scrollTop += e.deltaY * (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? box.clientHeight : 1);
}
/** The arrow's card says what it does; a mouse only (a tapped finger never leaves it, the card would stay). */
export function railMoreCard(e: PointerEvent & { currentTarget: HTMLElement }) {
  if (e.pointerType !== 'mouse') return;
  railPtr = { more: true };
  moreCard(e.currentTarget);
}
export const moreCard = (b: HTMLElement) => railCard(b.parentNode as HTMLElement, b, [h('span', {}, b.classList.contains('busy') ? T('Načítavam staršie správy…') : T('Načítať staršie správy'))]);
/** The rail's arrow: older history from the server, a page at a time until a new tick comes (or nothing is left).
 *  The chat stays where it is. */
export async function railOlder() {
  const r = S.rooms.get(S.selected!);
  if (!r) return;
  const chat = selKey();
  const count = () => blocksOf(timelineOf(r).msgs).length;
  const before = count();
  for (let k = 0; k < 8 && S.selected && selKey() === chat; k++) {
    const next = timelineOf(r).parts.filter((x) => !x.historyDone).sort((a, b) => oldestTs(b) - oldestTs(a))[0];
    if (!next || S.offline || Date.now() < (next.archiveRetry || 0)) break; // all there, or the archive asks to wait
    const page = loadRoomHistory(next); // a page already coming is waited for
    render(); // the arrow shows it is loading
    await page;
    if (count() > before) break;
  }
}
export function railJump(id: string) {
  const r = S.rooms.get(S.selected!);
  if (!r) return;
  const t = timelineOf(r);
  const i = t.msgs.findIndex((ev) => ev.event_id === id);
  if (i < 0) return;
  showMsg(t, i);
  S.pick = null; // a message picked before, now out of sight, must not take R, F or E
  S.pickScroll = { how: 'top', id };
  render();
}
/** Message `i` of the open chat gets drawn: older ones are drawn down to it when it is above them. */
export function showMsg(t: ChatTimeline, i: number) {
  setSpotWant(null);
  let from = t.holder.drawFrom ? t.msgs.findIndex((x) => x.event_id === t.holder.drawFrom) : -1;
  if (from < 0) from = Math.max(0, t.msgs.length - CHAT_FIRST);
  if (i < from) t.holder.drawFrom = t.msgs[Math.max(0, i - 10)]!.event_id;
}
/** Lights the ticks of the blocks in the open chat's view: from the one its top is in to the last one starting above
 *  its bottom. */
export let railFrame = 0;
export function railMark(box: HTMLElement) {
  if (railFrame) return;
  railFrame = requestAnimationFrame(() => {
    railFrame = 0;
    const rail = box.isConnected && box.parentNode!.querySelector<HTMLElement>(':scope > .crail');
    if (!rail) return;
    // Between the floating header and the message box, however tall the box has grown.
    const d = (box.parentNode as HTMLElement).getBoundingClientRect(), b = box.getBoundingClientRect();
    const top = b.top + parseFloat(getComputedStyle(box).paddingTop) + 8;
    rail.style.top = `${top - d.top + 12}px`;
    rail.style.bottom = `${d.bottom - b.bottom + 12}px`;
    let cur: string | null | undefined = null;
    const seen = new Set<string | undefined>();
    for (const sep of box.querySelectorAll<HTMLElement>('.cday[data-block]')) {
      const y = sep.getBoundingClientRect().top;
      if (y <= top) cur = sep.dataset.block;
      else if (y < b.bottom) seen.add(sep.dataset.block);
      else break;
    }
    // No separator above the view: the block of the first message drawn.
    if (!cur) {
      const r = S.rooms.get(S.selected!);
      const first = box.querySelector<HTMLElement>('.msg[data-event]')?.dataset.event;
      const t = r && timelineOf(r);
      const i = t ? t.msgs.findIndex((ev) => ev.event_id === first) : -1;
      if (i >= 0) cur = t!.msgs[blocksOf(t!.msgs).findLast(([b]) => b <= i)?.[0] ?? 0]?.event_id;
    }
    if (cur) seen.add(cur);
    for (const tick of rail.querySelectorAll<HTMLElement>('.rtick')) tick.classList.toggle('on', seen.has(tick.dataset.key));
    // A rail rebuilt under the pointer (new ticks, the arrow loading) shows the pointer's tick and card again, only
    // over the part it rested on (another chat's rail may have its arrow or strip elsewhere).
    const more = rail.querySelector<HTMLElement>(':scope > .rmore');
    const strip = rail.querySelector<HTMLElement>(':scope > .rstrip');
    const under = railPtr?.more ? more : strip;
    if (railPtr && !(under && (under === railDrag || under.matches(':hover')))) railPtr = null;
    if (!railPtr || rail.querySelector(':scope > .rcard.on')) return;
    if (railPtr.more) moreCard(more!); else railRest(strip!, railIndex(strip!, railPtr.y!), false);
  });
}

// The keyboard's message (Beeper's): ↑ in an empty message box picks the newest, ↑ ↓ move by one, Ctrl+↑ ↓ by blocks,
// → to Karchi's previous message, ← to the previous one of someone else; R answers it, F forwards it, E edits his own,
// Ctrl+C copies it (its text, photo or file),
// Tab walks its bar (reactions, reply, forward, ⋯), Esc or ↓ past the newest gives the keys back to the message box.
// S.pick = { chat: inbox key, event }; the message box taking the keys drops it.
export function pickedIn() {
  const r = S.rooms.get(S.selected!);
  if (!r || !S.pick || S.pick.chat !== selKey()) return null;
  const t = timelineOf(r);
  const i = t.msgs.findIndex((ev) => ev.event_id === S.pick!.event);
  return i < 0 ? null : { r, t, i, ev: t.msgs[i]!, er: t.roomOf(t.msgs[i]!) };
}
/** Picks message `i` of the open chat, drawing older messages first when it is above the drawn ones. `where`: 'top'
 *  brings it under the header, otherwise only as far as it takes to see it. */
export function pickAt(r: Room, t: ChatTimeline, i: number, where: 'top' | 'near' = 'near') {
  const ev = t.msgs[i];
  if (!ev) return;
  S.pick = { chat: selKey(), event: ev.event_id };
  S.pickScroll = { how: where, id: ev.event_id };
  keysTakeBar();
  showMsg(t, i);
  const box = document.querySelector<HTMLElement>('[data-scroll=chat]');
  if (box && document.activeElement !== box) box.focus({ preventScroll: true }); // the keys leave the message box
  render();
}
/** The picked message (or the rail's) comes into sight, after render has placed the chat. */
export function pickScroll(box: HTMLElement) {
  const { how, id } = S.pickScroll!;
  S.pickScroll = null;
  const el = box.querySelector<HTMLElement>(`.msg[data-event="${CSS.escape(id)}"]`);
  if (!el) return;
  const a = el.getBoundingClientRect(), b = box.getBoundingClientRect();
  const top = b.top + parseFloat(getComputedStyle(box).paddingTop) + 8;
  const bottom = b.bottom - 8;
  if (how === 'top' || a.top < top || a.height > bottom - top) box.scrollTop -= top - a.top;
  else if (a.bottom > bottom) box.scrollTop += a.bottom - bottom;
  // The keyboard's message shows its bar without the mouse: placed like a hovered one, so it never leaves the chat.
  const row = el.querySelector<HTMLElement>(':scope > .mrow');
  if (S.pick?.event === id && row?.querySelector(':scope > .macts')) fitActs(row, id);
  chatAwayCheck(box);
  railMark(box);
}
/** Gives the keys back to the message box, at the newest messages when `toEnd`. */
export function unpick(toEnd?: boolean) {
  S.pick = null;
  S.focusComposer = true;
  render();
  if (toEnd) chatToNew();
}
export const pickable = (ev: Ev) => !ev.pending;
/** The chat's keys while a message is picked, and ↑ / Ctrl+↑ that pick one; true when the key was used. */
export function chatKey(e: KeyboardEvent, key: string, typing: boolean) {
  const r = S.rooms.get(S.selected!);
  const pane = document.querySelector<HTMLElement>('[data-scroll=chat]');
  if (!r || !pane || S.menu || e.defaultPrevented || e.isComposing || e.altKey) return false;
  const ctrl = e.ctrlKey || e.metaKey;
  const p = pickedIn();
  if (!p) {
    if (key !== 'arrowup' || e.shiftKey) return false;
    // From an empty message box, or with the keys nowhere in particular (the chat itself, the page).
    const el = document.activeElement;
    const box = el?.matches('.ccompose textarea') ? el as HTMLTextAreaElement : null;
    if (box ? box.value || (S.attach.get(r.id) || []).length || S.editing : typing || !(el === document.body || el?.closest('.detail.chat'))) return false;
    const t = timelineOf(r);
    let last = t.msgs.findLastIndex(pickable);
    if (last < 0) return false;
    // From the chat itself (scrolled up and clicked): the lowest message in sight, so the view does not jump.
    if (!box) {
      const b = pane.getBoundingClientRect();
      const top = b.top + parseFloat(getComputedStyle(pane).paddingTop);
      const low = [...pane.querySelectorAll<HTMLElement>('.msg[data-event]')].findLast((x) => { const a = x.getBoundingClientRect(); return a.bottom <= b.bottom + 1 && a.top >= top; });
      const j = low ? t.msgs.findIndex((x) => x.event_id === low.dataset.event) : -1;
      if (j >= 0 && j < last && pickable(t.msgs[j]!)) last = j;
    }
    if (ctrl) pickAt(r, t, blocksOf(t.msgs).findLast(([b]) => b <= last)![0], 'top');
    else pickAt(r, t, last);
    return true;
  }
  if (typing) return false;
  const { t, i, ev, er } = p;
  const m = roomModel(er);
  const older = () => { if (t.parts.some((x) => !x.historyDone)) chatNearTop(r); }; // nothing above yet: load more
  const go = (j: number, where?: 'top' | 'near') => { if (j >= 0) pickAt(r, t, j, where); else older(); };
  const before = (test: (x: Ev) => boolean): number => { for (let j = i - 1; j >= 0; j--) if (test(t.msgs[j]!)) return j; return -1; };
  if (key === 'arrowup' && !e.shiftKey) {
    if (ctrl) go(blocksOf(t.msgs).findLast(([b]) => b < i)?.[0] ?? -1, 'top');
    else go(before(pickable));
  } else if (key === 'arrowdown' && !e.shiftKey) {
    const j = ctrl ? blocksOf(t.msgs).find(([b]) => b > i)?.[0] ?? -1 : t.msgs.findIndex((x, k) => k > i && pickable(x));
    if (j >= 0 && pickable(t.msgs[j]!)) pickAt(r, t, j, ctrl ? 'top' : 'near');
    else unpick(true);
  } else if (key === 'arrowright' && !ctrl && !e.shiftKey) go(before((x) => x.sender === S.userId && pickable(x)));
  else if (key === 'arrowleft' && !ctrl && !e.shiftKey) go(before((x) => x.sender !== S.userId && pickable(x)));
  else if (key === 'escape') {
    // From its bar back to the message; from the message back to the message box.
    if (document.activeElement?.closest('.macts')) pane.focus({ preventScroll: true });
    else unpick(false);
  } else if (key === 'tab' && !ctrl) {
    const bar = [...pane.querySelectorAll<HTMLButtonElement>('.msg.picked .macts button')];
    if (!bar.length) return true; // nothing to walk: the keys stay on the message
    const at = bar.indexOf(document.activeElement as HTMLButtonElement);
    bar[at < 0 ? (e.shiftKey ? bar.length - 1 : 0) : (at + (e.shiftKey ? -1 : 1) + bar.length) % bar.length]!.focus();
  } else if (key === 'r' && !e.shiftKey) { // R, or Ctrl+R as for the newest message
    if (er.archiveOnly || ev.archived || isRedacted(m, ev)) return true;
    if (inDiscordThread(er, ev.event_id)) { alert(threadNote()); return true; }
    writeIn(er); // a merged chat answers through the chat the message came in
    S.replyTo = { room: er.id, event: ev.event_id };
    unpick(false);
  } else if (key === 'f' && !ctrl && !e.shiftKey) {
    if (!er.archiveOnly && ((shareLink(contentOf(m, ev)) && !isRedacted(m, ev)) || forwardContent(m, ev))) forwardMessage(er, ev);
  } else if (key === 'e' && !ctrl && !e.shiftKey) {
    if (canEdit(er, m, ev)) { S.pick = null; startEdit(er, ev); }
  } else if (key === 'c' && ctrl && !e.shiftKey) {
    if (!getSelection()?.isCollapsed) return false; // marked text copies as everywhere
    void copyMessage(er, ev);
  } else return false;
  return true;
}

/** `e`: the open chat's inbox entry; a merged one shows all of its chats and writes to `r`. */
export function chatView(r: Room, e: Entry | null = null) {
  const t = timelineOf(r);
  const merged = !!t.g;
  const m = roomModel(r);
  const partner = dmPartner(r);
  const app = APPS.find((a) => a.id === r.app);
  for (const x of t.parts) {
    const mx = roomModel(x);
    if (!x.historyDone && !x.loading && (mx.messages.length < 30 || mx.messages.some((ev) => ev.archivePreview))) setTimeout(() => loadRoomHistory(x));
    if (mx.messages.length) receiptLogFor(x, mx.messages[0]!.origin_server_ts);
  }
  const msgs = t.msgs;
  const from = chatFrom(t.holder, msgs);
  const items: Child[] = [];
  let day = '';
  let dayLine = null as HTMLElement | null; // the day's separator, a note's when a note opened the day
  let prev: Ev | null = null;
  let last: Ev | null = msgs[from - 1] || null; // the message before, even across day and note rows
  let lastRoom: Room | null = last && t.roomOf(last);
  let n = 0;
  // Notes older than the first drawn message are not drawn either. A merged chat is one-to-one chats: no notes.
  const notes = merged ? [] : m.notes;
  const sugs = calSuggestions(t, msgs, from);
  const read = readMarks(t);
  if (from > 0) while (n < notes.length && notes[n]!.ts <= last!.origin_server_ts) n++;
  let open: { at: number; room: Room; ev: Ev; grouped: boolean } | null = null; // the bubble waiting for its next message
  const finish = (more: boolean) => {
    if (!open) return;
    const { at, room, ev, grouped } = open;
    items[at] = bubbleKept(room, roomModel(room), ev, grouped, !partner, sugs.get(ev.event_id), read, more);
    open = null;
  };
  const notesUntil = (ts: number) => {
    for (; n < notes.length && notes[n]!.ts <= ts; n++) {
      const note = notes[n]!;
      if (dayTitle(note.ts) !== day) { day = dayTitle(note.ts); items.push((dayLine = h('div', { class: 'cday' }, day))); }
      items.push(h('div', { class: 'cnote' }, note.text));
      prev = null;
    }
  };
  for (let i = from; i < msgs.length; i++) {
    const ev = msgs[i]!;
    const er = t.roomOf(ev);
    notesUntil(ev.origin_server_ts);
    // Between the end of the exports and the bridge's first message nobody has the messages: say so.
    if (last?.archived && !ev.archived && lastRoom === er && er.archiveUntil && ev.origin_server_ts - er.archiveUntil > 6 * 3600e3) {
      items.push(h('div', { class: 'cnote' }, T`Tu chýbajú správy od ${fullDate(er.archiveUntil)} do ${fullDate(ev.origin_server_ts)}`));
      prev = null;
      day = '';
    }
    const label = dayTitle(ev.origin_server_ts);
    // A block (blocksOf) starts under its separator: the day, or after an hour of silence its time. railMark finds them.
    const block = startsBlock(msgs, i) ? ev.event_id : null;
    if (label !== day) { items.push(h('div', { class: 'cday', 'data-block': block }, label)); prev = null; }
    else if (block && i > 0 && dayOf(msgs[i - 1]!.origin_server_ts) === dayOf(ev.origin_server_ts)) { items.push(h('div', { class: 'cday', 'data-block': block }, timeLabel(ev.origin_server_ts))); prev = null; }
    else if (block && dayLine) dayLine.setAttribute('data-block', block); // a note's day line heads this day's block
    day = label;
    // A merged chat says where the conversation goes on whenever the network changes, and where it starts.
    if (merged && er !== lastRoom) {
      items.push(h('div', { class: 'cnote via', 'data-key': `via:${ev.event_id}` }, h('img', { src: appOf(er.app)?.icon, alt: '' }), T`cez ${appOf(er.app)?.name}`));
      prev = null;
    }
    // The chat opened with unread messages: they start below this line, and the chat opens on it.
    if (S.newFrom?.room === er.id && S.newFrom.event === ev.event_id) { items.push(h('div', { class: 'cnew' }, T('Nové správy'))); prev = null; }
    const grouped = !!prev && prev.sender === ev.sender && ev.origin_server_ts - prev.origin_server_ts < 5 * 60e3;
    // A run of one person's messages wears their picture at its last message, as Messenger does: a bubble is built
    // once the next message says whether the run goes on.
    finish(grouped);
    open = { at: items.length, room: er, ev, grouped };
    items.push(null);
    prev = last = ev;
    lastRoom = er;
  }
  finish(false);
  notesUntil(Infinity);
  const mineLast = msgs.findLast((ev) => ev.sender === S.userId);
  const mineRoom = mineLast && t.roomOf(mineLast);
  const atEnd = !!mineLast && mineLast === msgs.at(-1); // after someone's answer the footer would say what the answer says
  // Seen needs no word: the face is in the bubble.
  const state = atEnd && !seenOf(mineRoom!, mineLast!).length && !mineLast!.failed && !roomModel(mineRoom!).failed.has(mineLast!.event_id) ? sendState(mineRoom!, mineLast!) : null;
  const status = chatStatus(t.parts, partner, state && sendWords(mineRoom!, state));
  for (const x of t.parts) items.push(...laterBubbles(x, roomModel(x)));
  items.push(...relayBar(t.parts));
  pruneGifs(r);
  const group = !partner && joinedPeople(r).length > 0;
  const held = t.parts.reduce((sum, x) => sum + roomModel(x).held, 0);
  const done = t.parts.every((x) => x.historyDone);
  // A mail thread: its subject, the account it came to beside Gmail's or Outlook's mark, and the sender's picture
  // (Karchi, 2026-12-07: he has to see which account it is, but not his own address as the thread's name).
  const mail = r.archiveOnly && MAIL_APPS.includes(r.app as string);
  const mailFrom = mail ? m.messages.findLast((ev) => ev.sender !== S.userId) : null;
  const title = merged && e?.merged ? e.title : mail ? (r.bridgeName?.includes(' · ') ? r.bridgeName.slice(r.bridgeName.indexOf(' · ') + 3) : '') || T('(bez predmetu)') : roomTitle(r);
  const apps: LinkApp[] = merged ? t.parts.map((x) => appOf(x.app)).filter((a, i, all) => a && all.indexOf(a) === i) as LinkApp[] : app ? [app] : [];
  const hint = !r.archiveOnly && mergeHints(r)[0];
  const call = callButtonTarget(r);
  const rail = chatRail(t);
  return h('div', { class: `detail chat${hint ? ' hinted' : ''}${rail ? ' railed' : ''}` },
    // No header bar, as in Beeper: the chat's picture and name float centered above the messages.
    h('div', { class: 'chead float' },
      h('button', { class: 'back', title: T('Späť'), onclick: closeThread }, '‹'),
      h('button', {
        class: `cwho${personChat(entryOf(r.id)) ? ' person' : ''}`,
        title: group ? null : apps.map((a) => a.name).join(', '),
        // A person's picture opens their profile, the name the chat's menu.
        onclick: (ev: MouseEvent & { target: HTMLElement }) => {
          shutMembers();
          const x = entryOf(r.id);
          if (ev.target.closest('.av') && personChat(x)) openProfile(x); else openMenu(ev, x);
        },
        ...(group ? membersHover(r, 'head') : {}),
      }, mailFrom ? avatar(r.members.get(mailFrom.sender)?.avatar!, memberName(r, mailFrom.sender), 36) : avatar(roomAvatar(merged ? t.parts.find(roomAvatar) || r : r), title, 36),
      h('span', { class: 'ctitle' }, h('b', {}, title), apps.map((a) => h('img', { src: a.icon, alt: a.name })),
        mail && r.mailAddress ? h('small', { title: T`Prišlo na účet ${r.mailAddress}` }, r.mailAddress) : null,
        group ? h('small', { title: memberCount(joinedPeople(r).length + 1) }, icon('users'), joinedPeople(r).length + 1) : null,
        isAnnouncements(r) ? h('small', { title: T('Oznamový kanál na Discorde') }, T('oznamy')) : null, '›')),
      // Beeper's prompt under the name: the same person on another network, one click to merge.
      hint ? h('div', { class: 'mergehint' },
        h('img', { src: appOf(hint.app)?.icon, alt: '' }), h('span', {}, T`Aj na ${appOf(hint.app)?.name}: `, h('b', {}, roomTitle(hint))),
        h('button', { class: 'ghost', onclick: () => mergeChats([...(t.g ? t.g.rooms : [r.id]), hint.id]) }, T('Spojiť')),
        h('button', { class: 'ghost', title: T('Neponúkať znova'), onclick: () => dismissHint(r.id, hint.id) }, T('Nie'))) : null,
      call ? h('button', { class: 'callbtn', type: 'button', title: callWhere(call.network), 'aria-label': callWhere(call.network), onclick: () => openCall(r) }, icon('phone')) : null,
      h('button', { class: 'more', title: T('Možnosti'), onclick: (ev: MouseEvent) => openMenu(ev, entryOf(r.id)) }, '⋯')),
    chatFindBar(r),
    // tabindex: the chat itself holds the keys while a message is picked.
    h('div', { class: `msgs${chatTint(r)}`, 'data-scroll': 'chat', tabindex: -1, onscroll: (ev: Event & { target: HTMLElement }) => { chatAwayCheck(ev.target); railMark(ev.target); if (ev.target.scrollTop < 300) chatNearTop(r); } },
      from > 0 ? h('div', { class: 'cstart' }) : done ? chatIntro(r, app, group) : h('div', { class: 'cstart' }, t.parts.some((x) => x.loading) ? T('Načítavam staršie správy…') : ''),
      items,
      heldBar(r, held === m.held ? m : { held } as RoomModel),
      h('div', { class: 'tonew', 'data-key': '__tonew' }, h('button', { type: 'button', title: T('Na najnovšie správy (Ctrl+↓)'), 'aria-label': T('Na najnovšie správy'), hidden: !S.chatAway, onclick: chatToNew }, icon('arrow-down'), h('kbd', {}, 'Ctrl+↓')))),
    rail,
    forwardBar(t.parts),
    status,
    r.archiveOnly ? archiveCompose(r) : phoneChat(r) ? [phoneNote(r, m), chatCompose(r, m)] : isConnector(r) ? [shipmentCard(r), connectorCompose(r)] : chatCompose(r, m, merged ? t as MergedTimeline : null));
}

/** A contact the bridge found (a search hit or an identifier lookup), as its fields are used here. */
type ReachContact = { id?: string; name?: string; avatar_url?: string; dm_room_mxid?: string; identifiers?: string[] };
/** One person an old chat can reach: the live chat's room, or the id to start one with. */
type ReachHit = { id?: string; name: string; avatar: string; handle: string; room: string };
/** An old chat's reach (reachOf): loading, the people found, the login used, or why nobody could be found. */
type Reach = { state: 'loading' | 'done' | 'down' | 'error'; hits: ReachHit[]; login?: string; error?: string; at: number };
/* An old chat only the archive has (an export) knows its person by name alone: Instagram's export keeps a slug of
 * the display name, never the username or id, so three accounts called "paulinka" are equally likely. Weft never
 * guesses: under the old chat it shows at once whom the network can reach under that name, and one click opens
 * that person's live chat, which from then on carries the old history (linkArchived). The bridge is asked once
 * per old chat (remembered for ten minutes) and never while its login is down. Gmail and Outlook answer by mail. */
export const REACH_TTL = 10 * 60e3;
export const reachOf = new Map<string, Reach>(); // old chat id -> { state: 'loading'|'done'|'down'|'error', hits, login, error, at }
/** A bridge that never answers must not leave the old chat waiting. */
export const inTime = <R>(app: LinkApp, promise: Promise<R>): Promise<Awaited<R>> => Promise.race([promise, new Promise<never>((_, no) => setTimeout(() => no(new Error(T`${app.name} neodpovedá`)), 20e3))]);

/** The people an old chat's "Napísať" can reach, each { name, avatar, handle, room?, id? } (room: a chat exists). */
export async function reachArchived(r: Room) {
  const to = r.archiveTo as ArchiveTo & { query: string; id?: string };
  const app = LINKS.find((a) => a.id === to.app)!;
  const got = (x: Omit<Reach, 'at'>) => { reachOf.set(r.id, { ...x, at: Date.now() }); render(); };
  reachOf.set(r.id, { state: 'loading', at: Date.now() } as Reach);
  try {
    if (S.links[app.id] === undefined) await refreshLinks();
    const logins = S.links[app.id] || [];
    const login = logins.find((l) => ['CONNECTED', 'CONNECTING', 'BACKFILLING'].includes((l.state?.state_event as string | undefined) || 'CONNECTED'));
    if (!login) return got({ state: 'down', hits: [] });
    const ask = <R = ReachContact>(method: string, path: string, body?: unknown) => inTime(app, prov<R>(app, method, `${path}${path.includes('?') ? '&' : '?'}login_id=${q(login.id)}`, body));
    const dms = dmGhosts();
    // What tells two people of one name apart: an @username, or a phone number (identifiers like "instagram:x", "tel:+421…").
    const handle = (c: ReachContact) => (c.identifiers || []).map(String).map((x) => (x.startsWith('tel:') ? x.slice(4) : x.includes(':') && !/:\d+$/.test(x) ? `@${x.split(':').slice(1).join(':')}` : ''))
      .find(Boolean) || '';
    const hit = (c: ReachContact) => ({ id: c.id, name: c.name || to.query, avatar: c.avatar_url || '', handle: handle(c), room: c.dm_room_mxid || dms.get(`${app.id}:${c.id}`) || '' });
    if (to.id) {
      // WhatsApp keeps the person's number: exactly one, no choice to make.
      const c = await ask('GET', `/resolve_identifier/${q(to.id)}`);
      return got({ state: 'done', login: login.id, hits: [hit({ ...c, id: c.id || to.id })] });
    }
    const same = (name: string | undefined) => norm(name || '').trim() === norm(r.bridgeName || to.query).trim();
    // Live chats Karchi already has under that name, then whoever else the network finds under it.
    const named = [...S.rooms.values()].filter((x) => x.app === app.id && !x.archiveOnly && isChat(x) && dmPartner(x) && same(memberName(x, dmPartner(x)![0])))
      .map((x) => ({ id: ghostKey(dmPartner(x)![0])?.split(':').slice(1).join(':') || '', name: roomTitle(x), avatar: roomAvatar(x) || '', handle: '', room: x.id }));
    const search = async (query: string) => (await ask<{ results?: ReachContact[] }>('POST', '/search_users', { query })).results?.filter((c) => same(c.name)) || [];
    // The export's folder is the name without accents and spaces, often not the username: then the name itself.
    let results = await search(to.query);
    const title = (r.bridgeName || '').trim();
    if (!results.length && title && title !== to.query) results = await search(title);
    const found = results.map(hit).filter((c) => !named.some((n) => n.room && n.room === c.room));
    return got({ state: 'done', login: login.id, hits: [...named, ...found].slice(0, 6) });
  } catch (err) {
    return got({ state: /not logged in|NOT_LOGGED_IN|login not found/i.test(`${(err as CallError).message} ${(err as CallError).errcode || ''}`) ? 'down' : 'error', hits: [], error: (err as CallError).message });
  }
}

/** Under an old chat only the archive has: whom to write to (at once, one click each), or why there is nobody. */
/** A connector's chat takes no message: it says where it comes from and opens the platform. */
export function connectorCompose(r: Room) {
  const c = CONNECTORS.find((x) => x.id === r.app)!;
  const link = 'link' in c ? c.link : undefined;
  return h('div', { class: 'cnote' }, 'note' in c ? c.note : T`Z mailov, ktoré ti posiela ${c.name} · iba na čítanie `,
    link ? h('button', { class: 'primary', type: 'button', onclick: () => window.open(link, '_blank', 'noopener') }, T`Otvoriť ${c.name}`) : null);
}

/** Over the message box of a phone's chat: where the message goes (beta). */
export function phoneNote(r: Room, m: RoomModel) {
  if (r.app === 'sms') return h('div', { class: 'cnote', 'data-key': 'phonenote' }, T('Odíde ako SMS z tvojho telefónu (beta). Ak neodíde, pri správe uvidíš prečo.'));
  const picked = S.replyTo?.room === r.id;
  const to = picked ? m.byId.get(S.replyTo!.event) : phoneTarget(r);
  return h('div', { class: 'cnote', 'data-key': 'phonenote' }, !to ? T('Odpovedať sa dá len na správu, ktorá prišla z telefónu.')
    : picked ? T('Odpoveď odíde cez notifikáciu v telefóne (beta), kým tam ešte je.')
    : (S.drafts.get(r.id) || '').trim() ? T('Vyber správu, na ktorú odpovedáš (Odpovedať pri nej).')
    : T`Odpovieš: ${memberName(r, to.sender)}, cez notifikáciu v telefóne (beta). Inému cez Odpovedať pri jeho správe.`);
}

export function archiveCompose(r: Room) {
  const to = r.archiveTo as ArchiveTo & { app: string };
  const app = to && APPS.find((a) => a.id === to.app);
  if (!app && r.app === 'discord') return discordCompose(r);
  if (!to && igThreadOf(r)) return igThreadCompose(r);
  if (!app) return h('div', { class: 'cnote' }, T('Uložená história · iba na čítanie'));
  if (MAIL_APPS.includes(to.app)) {
    // Only from the app the thread came to: an Outlook thread is never answered from Gmail.
    if (!mailAccounts().some((l) => l.app.id === to.app)) return [stashView(r), h('div', { class: 'cnote' }, T`Odpovedať mailom sa dá po pripojení ${app.name} v Nastaveniach → Účty.`)];
    return [stashView(r), mailReason(r), h('div', { class: 'cnote' }, h('button', { class: 'primary', onclick: () => writeArchived(r) }, T('Odpovedať mailom')))];
  }
  const reach = reachOf.get(r.id);
  if (!reach || (reach.state !== 'loading' && Date.now() - reach.at > REACH_TTL)) {
    if (S.selected === r.id) queueMicrotask(() => S.selected === r.id && reachOf.get(r.id)?.state !== 'loading' && reachArchived(r));
    return h('div', { class: 'cnote reach' }, T`Hľadám, komu napísať cez ${app.name}…`);
  }
  const again = h('button', { class: 'linkbtn', onclick: () => { reachOf.delete(r.id); render(); } }, T('Skúsiť znova'));
  const other = h('button', { class: 'linkbtn', onclick: () => writeOther(r) }, T('Hľadať inak'));
  if (reach.state === 'loading') return h('div', { class: 'cnote reach' }, T`Hľadám, komu napísať cez ${app.name}…`);
  if (reach.state === 'down') {
    return h('div', { class: 'cnote reach' }, T`${app.name} je odpojený, nikomu sa teraz napísať nedá. `,
      h('button', { class: 'linkbtn', onclick: () => togglePanel('settings', 'accounts') }, T('Nastavenia → Účty')), ' · ', again);
  }
  if (reach.state === 'error') return h('div', { class: 'cnote reach' }, T`Nepodarilo sa nájsť, komu napísať: ${reach.error}. `, again);
  if (!reach.hits.length) {
    return h('div', { class: 'cnote reach' }, T`${app.name} nenašiel nikoho s menom „${r.bridgeName || to.query}“. `, other);
  }
  const many = reach.hits.length > 1;
  return h('div', { class: 'reach' },
    h('small', {}, many ? T`Napísať cez ${app.name} — rovnaké meno má ${reach.hits.length} ľudí, vyber toho pravého:` : T`Napísať cez ${app.name}:`),
    h('div', { class: 'reachlist' }, reach.hits.map((c) => h('button', {
      class: 'reachrow', 'data-key': c.room || c.id, disabled: !!r.reaching, onclick: () => writeTo(r, c),
    },
      avatar(c.avatar, c.name, 28),
      h('span', {}, h('b', {}, c.name), h('small', {}, [c.handle, c.room ? T('už máte chat') : T('nový chat')].filter(Boolean).join(' · ')))))),
    many ? h('small', {}, T('Nie je medzi nimi? '), other) : null,
    r.reaching ? h('small', {}, r.reaching) : null);
}
