import { T } from '../i18n.ts';
import { icon } from '../icons.ts';
import { stemOf } from '../words.ts';
import type { Content, Ev, Room } from '../types.ts';
import { S, afterEvents, contentOf, finished, h, jumpToArchived, loadContext, loadRoomHistory, norm, oldestTs, render, renderChat, roomModel, runFor, searchChats, timelineOf } from './all.ts';
// ------------------------------------------------------------------ Ctrl+F: find in the open chat

/* Ctrl+F in an open chat opens a bar above its messages: what Karchi types marks the newest message that has every
 * word (as Ctrl+K matches them: without diacritics, a word's start), the chat jumps there and the words are marked.
 * Enter goes to an older one, Shift+Enter (or ↑ ↓) between them. Only the loaded messages are looked through by
 * themselves; the whole conversation is once Karchi presses its button (Karchi, 2026-12-31: older history loaded by
 * itself made Weft stutter), in the device's copies or on asus (searchChats), and an old message is loaded only when he
 * goes to it. Esc closes the bar and gives the message box back. Without an open chat Ctrl+F is not Weft's. */
const NONE = { query: '', hits: [] as Ev[], at: 0, seeking: false, failed: false, msgs: null as Ev[] | null,
  /** The matches of the whole conversation that the chat does not show yet, newest first; null: it was not searched. */ old: null as Ev[] | null,
  /** There may be more of them than were given. */ cut: false,
  /** The old message being loaded into the chat (goOld). */ going: null as Ev | null,
  /** The search of the chat for what is typed, still going (find). */ work: null as Generator<void, void, void> | null };
export const chatFind = { room: null as string | null, ...NONE };

const wordsOf = new WeakMap<Content, string[]>(); // a message's words, read once
const tokensOf = (query: string) => norm(query).split(/\s+/).filter(Boolean).map(stemOf);
/** Every word of the query starts a word of the message, as it reads now. */
function matches(r: Room, ev: Ev, tokens: string[]) {
  if (ev.pending) return false;
  const c = contentOf(roomModel(r), ev);
  let words = wordsOf.get(c);
  if (!words) wordsOf.set(c, (words = norm(String(c.body || '')).match(/[\p{L}\p{N}]+/gu) || []));
  return tokens.every((t) => words!.some((w) => w.startsWith(t)));
}

/** The open chat's messages that have every word, newest first; at each `yield` a key or a frame may come between. */
function* hitSteps(r: Room): Generator<void, Ev[], void> {
  const tokens = tokensOf(chatFind.query);
  if (!tokens.length) return [];
  const t = timelineOf(r);
  const out: Ev[] = [];
  for (let i = t.msgs.length - 1; i >= 0; i--) {
    if (!(i % 50)) yield;
    const ev = t.msgs[i]! as Ev;
    if (matches(t.roomOf(ev), ev, tokens)) out.push(ev);
  }
  return out;
}
/** The loaded messages' matches, and the whole conversation's once it was searched, newest first. */
function hitsIn(r: Room): Ev[] {
  const loaded = finished(hitSteps(r)), t = timelineOf(r);
  if (!chatFind.old?.length) return loaded;
  const shown = new Set(t.msgs.map((ev) => ev.event_id)), said = new Set(loaded.map(twin));
  const old = chatFind.old.filter((ev) => {
    if (shown.has(ev.event_id) || said.has(twin(ev))) return false;
    const x = S.rooms.get(ev.room_id!);
    return !!x && (!x.events.has(ev.event_id) || !!x.events.get(ev.event_id)!.archivePreview || roomModel(x).byId.has(ev.event_id)); // else removed since
  });
  return old.length ? [...loaded, ...old].sort((a, b) => b.origin_server_ts - a.origin_server_ts) : loaded;
}
/** The archive may give a loaded message under another id. */
const twin = (ev: Ev) => `${ev.origin_server_ts}|${ev.content?.body}`;

/** What was typed is looked for right after the letter is on the screen, in steps a next letter never waits for. */
function find(r: Room) {
  let hits: Ev[] = [];
  const work = chatFind.work = (function* () { hits = yield* hitSteps(r); })();
  Object.assign(chatFind, { msgs: timelineOf(r).msgs, old: null, cut: false, going: null, seeking: false, failed: false }); // other words: the button is there again
  const on = () => {
    if (chatFind.work !== work) return; // another letter came, or Enter finished it (found)
    if (runFor(work, 8)) found(hits); else afterEvents(on);
  };
  requestAnimationFrame(() => afterEvents(on));
}
function found(hits: Ev[]) {
  chatFind.work = null;
  chatFind.hits = hits;
  chatFind.at = 0;
  show();
}

/** The matches again when the chat's messages changed (history loaded meanwhile, by scrolling or a jump), on the same one. */
function fresh(r: Room) {
  const msgs = timelineOf(r).msgs;
  if (msgs === chatFind.msgs || chatFind.work) return;
  chatFind.msgs = msgs;
  const cur = chatFind.hits[chatFind.at];
  chatFind.hits = hitsIn(r);
  // No match was shown (none found yet): the new ones wait for Enter, which goes to the first („0 z N“).
  chatFind.at = cur ? Math.max(0, placeOf(cur.event_id)) : -1;
}

const placeOf = (id: string | null) => chatFind.hits.findIndex((ev) => ev.event_id === id);

function show() {
  const ev = chatFind.hits[chatFind.at], id = ev?.event_id;
  chatFind.going = null;
  if (ev && chatFind.old?.includes(ev)) return void goOld(ev);
  S.findQuery = id ? chatFind.query : '';
  S.focusEvent = id || null;
  S.focusScrolled = null;
  renderChat();
}

/** Esc closes the bar wherever the keys are (its arrows, the messages), before it would close the chat. */
export const chatFindOpen = () => !!chatFind.room && chatFind.room === S.selected && !S.panel;

/** Ctrl+F: only while a chat is open and nothing covers it. */
export const chatFindable = () => !!S.selected && S.rooms.has(S.selected) && !S.overlay && !S.panel;

export function openChatFind() {
  if (chatFind.room !== S.selected) Object.assign(chatFind, { room: S.selected, ...NONE });
  render();
  const box = document.querySelector<HTMLInputElement>('.chatfind input');
  box?.focus();
  box?.select();
}

export function closeChatFind() {
  chatFind.room = null;
  chatFind.work = null;
  S.findQuery = '';
  S.focusEvent = null;
  S.focusComposer = true;
  render();
}

/** An old match: its chat takes the messages down to it, in a merged chat the others as far too, then it shows. */
async function goOld(ev: Ev) {
  const chat = S.rooms.get(chatFind.room!), r = S.rooms.get(ev.room_id!);
  if (!chat || !r) return;
  chatFind.going = ev;
  const here = () => chatFind.going === ev && chatFind.room === chat.id && S.selected === chat.id;
  S.findQuery = chatFind.query;
  S.focusEvent = ev.event_id;
  S.focusScrolled = null;
  renderChat();
  if (ev.archived) await jumpToArchived(r, ev);
  else if (!r.events.has(ev.event_id)) await loadContext(r, ev.event_id);
  const shown = () => timelineOf(chat).msgs.some((x) => x.event_id === S.focusEvent);
  while (here() && r.events.has(S.focusEvent!) && !shown()) {
    const next = timelineOf(chat).parts.filter((x) => !x.historyDone && oldestTs(x) > ev.origin_server_ts).sort((a, b) => oldestTs(b) - oldestTs(a))[0];
    if (!next || Date.now() < (next.archiveRetry || 0)) break;
    await loadRoomHistory(next);
  }
  if (!here()) return;
  chatFind.going = null;
  // It may have come under another id; it is one of the loaded matches now.
  if (shown()) chatFind.old = chatFind.old!.filter((x) => x !== ev);
  chatFind.msgs = timelineOf(chat).msgs;
  chatFind.hits = hitsIn(chat);
  const at = placeOf(S.focusEvent);
  chatFind.at = at >= 0 ? at : Math.max(0, chatFind.hits.findIndex((x) => x.origin_server_ts <= ev.origin_server_ts));
  renderChat();
}

/** One step: +1 to an older match, -1 to a newer one. */
function step(r: Room, dir: 1 | -1) {
  if (chatFind.work) return found(hitsIn(r)); // Enter right after a letter: to the first match
  fresh(r);
  chatFind.at = Math.max(0, Math.min(chatFind.hits.length - 1, chatFind.at + dir)); // from „0 z N“ both go to the first
  show();
}

/** The button: the whole conversation is searched. The match on the screen stays, with none the newest one shows. */
async function findWhole(r: Room) {
  if (chatFind.seeking || !chatFind.query.trim()) return;
  if (chatFind.work) found(hitsIn(r));
  const { query } = chatFind;
  Object.assign(chatFind, { seeking: true, failed: false });
  document.querySelector<HTMLInputElement>('.chatfind input')?.focus(); // Enter goes on through what is found
  renderChat();
  const got = await searchChats(timelineOf(r).parts, query).catch(() => null);
  if (chatFind.room !== r.id || chatFind.query !== query || !chatFind.seeking) return;
  chatFind.seeking = false;
  if (!got) { chatFind.failed = true; return void renderChat(); }
  fresh(r);
  const was = chatFind.hits[chatFind.at];
  // A merged chat holds back loaded messages older than what its other chats have loaded: they count too.
  const t = timelineOf(r), shown = new Set(t.msgs), tokens = tokensOf(query);
  const back = t.g ? t.parts.flatMap((x) => roomModel(x).messages.filter((ev) => !shown.has(ev) && matches(x, ev, tokens)).map((ev) => ({ ...ev, room_id: x.id }))) : [];
  chatFind.old = [...back, ...got.found];
  chatFind.cut = got.cut;
  chatFind.hits = hitsIn(r);
  chatFind.at = was ? Math.max(0, placeOf(was.event_id)) : 0;
  if (was) renderChat(); else show();
}

/** The bar above the open chat's messages, while Ctrl+F is open in it. */
export function chatFindBar(r: Room) {
  if (chatFind.room !== r.id) return null;
  fresh(r);
  const n = chatFind.hits.length;
  const done = timelineOf(r).parts.every((x) => x.historyDone);
  const whole = done || !!chatFind.old;
  const state = chatFind.seeking || chatFind.going ? T('Hľadám…')
    : chatFind.failed ? T('Nepodarilo sa')
    : !chatFind.query.trim() ? ''
    : n ? T`${Math.max(0, chatFind.at + 1)} z ${n}${whole && !chatFind.cut ? '' : '+'}`
    : whole ? T('Nič sa nenašlo') : T('V novších nič');
  const more = !whole && !!chatFind.query.trim();
  return h('div', { class: `chatfind${more ? ' chatfind-ask' : ''}`, role: 'search', 'aria-label': T('Hľadať v tomto chate') },
    icon('search'),
    h('input', { type: 'text', value: chatFind.query, placeholder: T('Hľadať v tomto chate'), 'aria-label': T('Hľadať v tomto chate'), 'data-root': '__chatFind',
      oninput: (e: Event & { target: HTMLInputElement }) => { chatFind.query = e.target.value; find(r); },
      onkeydown: (e: KeyboardEvent) => {
        if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeChatFind(); }
        else if (e.key === 'Enter' || e.key === 'ArrowUp' || e.key === 'ArrowDown') {
          e.preventDefault();
          step(r, (e.key === 'Enter' && !e.shiftKey) || e.key === 'ArrowUp' ? 1 : -1);
        }
      } }),
    h('span', { class: 'chatfind-n', 'aria-live': 'polite' }, state),
    !more ? null : h('button', { type: 'button', class: 'ghost chatfind-all', disabled: chatFind.seeking, onclick: () => void findWhole(r) }, T('Hľadať v celej konverzácii')),
    h('button', { type: 'button', class: 'ghost', title: T('Staršia (Enter)'), 'aria-label': T('Staršia'), disabled: !chatFind.query.trim(), onclick: () => step(r, 1) }, '↑'),
    h('button', { type: 'button', class: 'ghost', title: T('Novšia (Shift+Enter)'), 'aria-label': T('Novšia'), disabled: !n || chatFind.at === 0, onclick: () => step(r, -1) }, '↓'),
    h('button', { type: 'button', class: 'ghost', title: T('Zavrieť (Esc)'), 'aria-label': T('Zavrieť hľadanie'), onclick: closeChatFind }, '×'));
}
