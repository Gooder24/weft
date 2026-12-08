import { T } from '../i18n.ts';
import { icon } from '../icons.ts';
import type { Ev, Room } from '../types.ts';
import { S, contentOf, h, loadRoomHistory, norm, render, roomModel, stemOf, timelineOf } from './all.ts';
// ------------------------------------------------------------------ Ctrl+F: find in the open chat

/* Ctrl+F in an open chat opens a bar above its messages: what Karchi types marks the newest message that has every
 * word (as Ctrl+K matches them: without diacritics, a word's start), the chat jumps there and the words are marked.
 * Enter goes to an older one, Shift+Enter (or ↑ ↓) between them; past the oldest loaded one Enter loads older history
 * and goes on. Esc closes the bar and gives the message box back. Without an open chat Ctrl+F is not Weft's. */
export const chatFind = { room: null as string | null, query: '', hits: [] as string[], at: 0, seeking: false };

/** Every word of the query starts a word of the text. */
function matches(text: string, tokens: string[]) {
  const words = norm(text).match(/[\p{L}\p{N}]+/gu) || [];
  return tokens.every((t) => words.some((w) => w.startsWith(t)));
}

/** The open chat's messages that have every word, newest first. */
function hitsIn(r: Room) {
  const tokens = norm(chatFind.query).split(/\s+/).filter(Boolean).map(stemOf);
  if (!tokens.length) return [];
  const t = timelineOf(r);
  const out: string[] = [];
  for (let i = t.msgs.length - 1; i >= 0; i--) {
    const ev = t.msgs[i]! as Ev;
    const c = contentOf(roomModel(t.roomOf(ev)), ev);
    if (!ev.pending && matches(String(c.body || ''), tokens)) out.push(ev.event_id);
  }
  return out;
}

function show() {
  const id = chatFind.hits[chatFind.at];
  S.findQuery = id ? chatFind.query : '';
  S.focusEvent = id || null;
  S.focusScrolled = null;
  render();
}

/** Ctrl+F: only while a chat is open and nothing covers it. */
export const chatFindable = () => !!S.selected && S.rooms.has(S.selected) && !S.overlay && !S.panel;

export function openChatFind() {
  if (chatFind.room !== S.selected) Object.assign(chatFind, { room: S.selected, query: '', hits: [], at: 0, seeking: false });
  render();
  const box = document.querySelector<HTMLInputElement>('.chatfind input');
  box?.focus();
  box?.select();
}

export function closeChatFind() {
  chatFind.room = null;
  S.findQuery = '';
  S.focusEvent = null;
  S.focusComposer = true;
  render();
}

/** One step: +1 to an older match, -1 to a newer one; past the oldest, older history is loaded until one comes. */
async function step(r: Room, dir: 1 | -1) {
  if (dir < 0 || chatFind.at + 1 < chatFind.hits.length) {
    chatFind.at = Math.max(0, Math.min(chatFind.hits.length - 1, chatFind.at + dir));
    return show();
  }
  const parts = timelineOf(r).parts;
  if (chatFind.seeking || !chatFind.query.trim() || parts.every((x) => x.historyDone)) return show();
  chatFind.seeking = true;
  render();
  const had = new Set(chatFind.hits);
  const query = chatFind.query;
  try {
    while (chatFind.room === r.id && chatFind.query === query) {
      const before = parts.map((x) => x.events.size).join();
      await Promise.all(parts.filter((x) => !x.historyDone).map((x) => loadRoomHistory(x)));
      chatFind.hits = hitsIn(r);
      const older = chatFind.hits.findIndex((id) => !had.has(id) && chatFind.hits.indexOf(id) > chatFind.at);
      if (older >= 0) { chatFind.at = older; break; }
      // Nothing more came (the start, offline, a bridge that does not answer): stop at the oldest found.
      if (parts.every((x) => x.historyDone) || parts.map((x) => x.events.size).join() === before) break;
    }
  } finally {
    chatFind.seeking = false;
  }
  if (chatFind.room === r.id) show();
}

/** The bar above the open chat's messages, while Ctrl+F is open in it. */
export function chatFindBar(r: Room) {
  if (chatFind.room !== r.id) return null;
  const n = chatFind.hits.length;
  const done = timelineOf(r).parts.every((x) => x.historyDone);
  const state = chatFind.seeking ? T('Hľadám v starších…')
    : !chatFind.query.trim() ? ''
    : n ? T`${chatFind.at + 1} z ${n}${done ? '' : '+'}`
    : done ? T('Nič sa nenašlo') : T('Nič · Enter hľadá v starších');
  return h('div', { class: 'chatfind', role: 'search', 'aria-label': T('Hľadať v tomto chate') },
    icon('search'),
    h('input', { type: 'text', value: chatFind.query, placeholder: T('Hľadať v tomto chate'), 'aria-label': T('Hľadať v tomto chate'), 'data-root': '__chatFind',
      oninput: (e: Event & { target: HTMLInputElement }) => { chatFind.query = e.target.value; chatFind.hits = hitsIn(r); chatFind.at = 0; show(); },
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
