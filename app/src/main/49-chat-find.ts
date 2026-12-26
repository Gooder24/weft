import { T } from '../i18n.ts';
import { icon } from '../icons.ts';
import { stemOf } from '../words.ts';
import type { Content, Ev, Room } from '../types.ts';
import { S, afterEvents, contentOf, finished, h, loadRoomHistory, norm, render, renderChat, roomModel, runFor, timelineOf } from './all.ts';
// ------------------------------------------------------------------ Ctrl+F: find in the open chat

/* Ctrl+F in an open chat opens a bar above its messages: what Karchi types marks the newest message that has every
 * word (as Ctrl+K matches them: without diacritics, a word's start), the chat jumps there and the words are marked.
 * Enter goes to an older one, Shift+Enter (or ↑ ↓) between them; past the oldest loaded one Enter loads older history
 * and goes on. Esc closes the bar and gives the message box back. Without an open chat Ctrl+F is not Weft's. */
export const chatFind = { room: null as string | null, query: '', hits: [] as string[], at: 0, seeking: false, msgs: null as Ev[] | null,
  /** The search of the chat for what is typed, still going (find). */ work: null as Generator<void, void, void> | null };

const wordsOf = new WeakMap<Content, string[]>(); // a message's words, read once
/** Every word of the query starts a word of the message. */
function matches(c: Content, tokens: string[]) {
  let words = wordsOf.get(c);
  if (!words) wordsOf.set(c, (words = norm(String(c.body || '')).match(/[\p{L}\p{N}]+/gu) || []));
  return tokens.every((t) => words!.some((w) => w.startsWith(t)));
}

/** The open chat's messages that have every word, newest first; at each `yield` a key or a frame may come between. */
function* hitSteps(r: Room): Generator<void, string[], void> {
  const tokens = norm(chatFind.query).split(/\s+/).filter(Boolean).map(stemOf);
  if (!tokens.length) return [];
  const t = timelineOf(r);
  const out: string[] = [];
  for (let i = t.msgs.length - 1; i >= 0; i--) {
    if (!(i % 50)) yield;
    const ev = t.msgs[i]! as Ev;
    const c = contentOf(roomModel(t.roomOf(ev)), ev);
    if (!ev.pending && matches(c, tokens)) out.push(ev.event_id);
  }
  return out;
}
const hitsIn = (r: Room) => finished(hitSteps(r));

/** What was typed is looked for right after the letter is on the screen, in steps a next letter never waits for. */
function find(r: Room) {
  let hits: string[] = [];
  const work = chatFind.work = (function* () { hits = yield* hitSteps(r); })();
  chatFind.msgs = timelineOf(r).msgs;
  const on = () => {
    if (chatFind.work !== work) return; // another letter came, or Enter finished it (found)
    if (runFor(work, 8)) found(hits); else afterEvents(on);
  };
  requestAnimationFrame(() => afterEvents(on));
}
function found(hits: string[]) {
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
  chatFind.at = cur ? Math.max(0, chatFind.hits.indexOf(cur)) : -1;
}

function show() {
  const id = chatFind.hits[chatFind.at];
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
  if (chatFind.room !== S.selected) Object.assign(chatFind, { room: S.selected, query: '', hits: [], at: 0, seeking: false, msgs: null, work: null });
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

/** One step: +1 to an older match, -1 to a newer one; past the oldest, older history is loaded until one comes. */
async function step(r: Room, dir: 1 | -1) {
  if (chatFind.work) return found(hitsIn(r)); // Enter right after a letter: to the first match
  fresh(r);
  if (dir < 0 || chatFind.at + 1 < chatFind.hits.length) {
    chatFind.at = Math.max(0, Math.min(chatFind.hits.length - 1, chatFind.at + dir)); // from „0 z N“ both go to the first
    return show();
  }
  const parts = timelineOf(r).parts;
  if (chatFind.seeking || !chatFind.query.trim() || parts.every((x) => x.historyDone)) return show();
  chatFind.seeking = true;
  render();
  const had = new Set(chatFind.hits);
  const query = chatFind.query;
  // What a history page can change: more messages, or the room moving on (Matrix done, then the archive, then done).
  const where = () => parts.map((x) => `${x.events.size}/${x.prevBatch}/${x.matrixDone}/${x.historyDone}`).join();
  try {
    while (chatFind.room === r.id && chatFind.query === query) {
      const before = where();
      await Promise.all(parts.filter((x) => !x.historyDone).map((x) => loadRoomHistory(x)));
      fresh(r);
      // Matches from older history come after every one already found (hits are newest first); a message that
      // arrived meanwhile would come before them.
      const older = chatFind.hits.findIndex((id, i) => !had.has(id) && i >= had.size);
      if (older >= 0) { chatFind.at = older; break; }
      // Nothing moved (the start, offline, a bridge that does not answer): stop at the oldest found.
      if (parts.every((x) => x.historyDone) || where() === before) break;
    }
  } finally {
    chatFind.seeking = false;
  }
  if (chatFind.room === r.id) show();
}

/** The bar above the open chat's messages, while Ctrl+F is open in it. */
export function chatFindBar(r: Room) {
  if (chatFind.room !== r.id) return null;
  fresh(r);
  const n = chatFind.hits.length;
  const done = timelineOf(r).parts.every((x) => x.historyDone);
  const state = chatFind.seeking ? T('Hľadám v starších…')
    : !chatFind.query.trim() ? ''
    : n ? T`${Math.max(0, chatFind.at + 1)} z ${n}${done ? '' : '+'}`
    : done ? T('Nič sa nenašlo') : T('Nič · Enter hľadá v starších');
  return h('div', { class: 'chatfind', role: 'search', 'aria-label': T('Hľadať v tomto chate') },
    icon('search'),
    h('input', { type: 'text', value: chatFind.query, placeholder: T('Hľadať v tomto chate'), 'aria-label': T('Hľadať v tomto chate'), 'data-root': '__chatFind',
      oninput: (e: Event & { target: HTMLInputElement }) => { chatFind.query = e.target.value; find(r); },
      onkeydown: (e: KeyboardEvent) => {
        if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeChatFind(); }
        else if (e.key === 'Enter' || e.key === 'ArrowUp' || e.key === 'ArrowDown') {
          e.preventDefault();
          void step(r, (e.key === 'Enter' && !e.shiftKey) || e.key === 'ArrowUp' ? 1 : -1);
        }
      } }),
    h('span', { class: 'chatfind-n', 'aria-live': 'polite' }, state),
    h('button', { type: 'button', class: 'ghost', title: T('Staršia (Enter)'), 'aria-label': T('Staršia'), disabled: !chatFind.query.trim(), onclick: () => void step(r, 1) }, '↑'),
    h('button', { type: 'button', class: 'ghost', title: T('Novšia (Shift+Enter)'), 'aria-label': T('Novšia'), disabled: !n || chatFind.at === 0, onclick: () => void step(r, -1) }, '↓'),
    h('button', { type: 'button', class: 'ghost', title: T('Zavrieť (Esc)'), 'aria-label': T('Zavrieť hľadanie'), onclick: closeChatFind }, '×'));
}
