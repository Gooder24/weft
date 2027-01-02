import { T } from '../i18n.ts';
import { S, mediaInPlace, cmdInput, h, norm, openOverlay, pointerMoved, quickReacts, readJson, render, renderSoon, roomModel, setDraft, toggleReact, renderChat, renderChatSoon, drawBoxSoon } from './all.ts';
import type { Ev, Overlay, Room } from '../types.ts';
// ------------------------------------------------------------------ emoji

/** One emoji of the list: the emoji, its Slovak name, and its search words (Slovak and English, without diacritics). */
export type EmojiEntry = [string, string, string];
/** A group of the list: its name and its emoji. */
export type EmojiGroup = [string, EmojiEntry[]];
/** The emoji picker's overlay: the emoji goes into `room`'s draft at `at`..`to`, or with `react` it reacts to that message. */
export type EmojiOverlay = Overlay & {
  room: string; react: string | null; at: number; to: number; query: string; index: number;
  items: string[]; rows: number[][]; cells: HTMLElement[]; name: HTMLElement; grid?: HTMLElement; gridFor?: string;
};

// The list (app/emoji.json, built by tools/make-emoji.ts) loads the first time it is needed:
// groups of [emoji, Slovak name, search words in Slovak and English without diacritics].
export let emojiData: EmojiGroup[] | null = null;
/** Every emoji with its words as the search reads them, made once: a key must not normalise 1900 names. */
let emojiWords: { c: string; name: string; own: string; terms: string; run: string }[] | null = null;
export let emojiLoad: Promise<void> | null = null;
export function loadEmoji() {
  emojiLoad ||= fetch('/emoji.json').then((res) => res.json() as Promise<{ groups: EmojiGroup[] }>).then((d) => { emojiData = d.groups;
    emojiWords = d.groups.flatMap(([, list]) => list.map(([c, name, terms]) => (
      { c, name, own: ` ${norm(name).replace(/[^\p{L}\p{N}]+/gu, ' ')}`, terms: ` ${terms}`, run: terms.replace(/ /g, '') })));
    if (S.overlay) renderSoon();
    else if (S.colon) drawBoxSoon(S.rooms.get(S.colon.room)!);
    else renderChatSoon(); })
    .catch(() => { emojiLoad = null; });
  return emojiLoad;
}
export const emojiName = new Map<string, string>(); // emoji -> Slovak name, once the list is loaded
export const emojiNameOf = (e: string) => {
  if (!emojiName.size && emojiData) for (const [, list] of emojiData) for (const [c, name] of list) emojiName.set(c, name);
  return emojiName.get(e) || '';
};

// A server's own emoji (Discord) has no character: its reaction's key is the picture's address, its name comes beside it.
const ownEmoji = new Map<string, string>(); // mxc address -> „:peepolove:“
export const isOwnEmoji = (key: string) => key.startsWith('mxc://');
export function noteReact(ev: Ev) {
  const key = ev.content?.['m.relates_to']?.key, name = ev.content?.['com.beeper.reaction.shortcode'];
  if (key && isOwnEmoji(key) && typeof name === 'string' && name) ownEmoji.set(key, name);
}
/** A reaction in words: the emoji itself, a server's own one by its name. */
export const reactText = (key: string) => (isOwnEmoji(key) ? ownEmoji.get(key) || T('vlastné emoji') : key);
/** A reaction as it is drawn: a server's own emoji is its picture, its name until the picture came. */
export const reactFace = (key: string) => (!isOwnEmoji(key) ? key
  : mediaInPlace(key, 0, (url) => h('img', { class: 'ownemoji', src: url, alt: reactText(key) }), () => h('span', {}, reactText(key))));

/** Emoji whose words start with every word typed. The name counts before the other search words,
 *  then what Karchi picked or reacts with most, then the shorter name. */
export function findEmoji(query: string, limit = 90): string[] {
  const words: string[] = norm(query).split(/[\s_]+/).filter(Boolean);
  if (!words.length || !emojiWords) return [];
  const joined = words.join('');
  const recent = [...recentEmoji(), ...quickReacts()];
  const hits: [number, number, number, string][] = [];
  for (const { c, name, own, terms, run } of emojiWords) {
    const score = words.every((w) => own.includes(` ${w} `) || own.endsWith(` ${w}`)) ? 0
      : words.every((w) => own.includes(` ${w}`)) ? 1
        : words.every((w) => terms.includes(` ${w}`)) ? 2
          : joined.length > 3 && run.includes(joined) ? 3 : -1; // "thumbsup"
    const used = recent.indexOf(c);
    if (score >= 0) hits.push([score, used < 0 ? 99 : used, name.length, c]);
  }
  return hits.sort((a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2]).slice(0, limit).map((x) => x[3]);
}

export const recentEmoji = (): string[] => readJson<string[]>('ep_emoji_recent', []);
export function useEmojiRecent(e: string) {
  localStorage.setItem('ep_emoji_recent', JSON.stringify([e, ...recentEmoji().filter((x) => x !== e)].slice(0, 18)));
}

/** Puts an emoji into the message box where the cursor was, replacing `from`..`to` of the draft. */
export function insertEmoji(r: Room, e: string, from: number, to: number) {
  const draft = S.drafts.get(r.id) || '';
  setDraft(r.id, draft.slice(0, from) + e + draft.slice(to));
  S.caret = from + e.length;
  S.focusComposer = true;
  useEmojiRecent(e);
}

/** The emoji picker, for the message box or, with `react`, for a reaction to that message. */
export function openEmoji(r: Room, react: string | null = null) {
  if (r?.archiveOnly) return;
  const box = document.querySelector<HTMLTextAreaElement>(`[data-root="${CSS.escape(r.id)}"]`);
  const at = box ? box.selectionStart : (S.drafts.get(r.id) || '').length;
  const to = box ? box.selectionEnd : at;
  openOverlay('emoji', { room: r.id, react, at, to });
  loadEmoji();
}

export function pickEmoji(o: EmojiOverlay, e: string, keep: boolean) {
  const r = S.rooms.get(o.room);
  if (!r) return;
  if (o.react) {
    S.overlay = null;
    const ev = roomModel(r).byId.get(o.react);
    useEmojiRecent(e);
    if (ev) toggleReact(r, ev, e);
    else render();
    return;
  }
  insertEmoji(r, e, o.at, o.to);
  o.at = o.to = o.at + e.length;
  if (keep) { render(); return; } // Shift: several in a row
  S.overlay = null;
  render();
}

export const EMOJI_COLS = 9;
/** The grid is built once per query and kept across renders: moving the selection only moves a class,
 *  so ~1900 emoji are not rebuilt on every arrow key or every sync. */
export function emojiGrid(o: EmojiOverlay) {
  if (o.grid && o.gridFor === o.query) return o.grid;
  const sections: [string, string[]][] = o.query.trim() ? [['', findEmoji(o.query)]]
    : [[T('Nedávne'), recentEmoji()], ...emojiData!.map(([name, list]): [string, string[]] => [name, list.map((x) => x[0])])];
  o.items = [];
  o.rows = [];
  o.cells = [];
  const body: HTMLElement[] = [];
  for (const [title, list] of sections) {
    if (!list.length) continue;
    if (title) body.push(h('div', { class: 'rsec' }, title));
    const cells = list.map((c, k) => {
      const i = o.items.length;
      if (k % EMOJI_COLS === 0) o.rows.push([]); // every section starts a fresh row
      o.rows.at(-1)!.push(i);
      o.items.push(c);
      const cell = h('button', { class: 'ecell', 'data-i': i }, c);
      o.cells.push(cell);
      return cell;
    });
    body.push(h('div', { class: 'egrid' }, cells));
  }
  o.name = h('div', { class: 'ename' });
  const grid = h('div', {
    class: 'emojis', 'data-scroll': `emoji:${o.query}`,
    onmousemove: (ev: MouseEvent) => { const i = (ev.target as Element).closest<HTMLElement>('.ecell')?.dataset.i; if (i != null && pointerMoved(o, ev)) markEmoji(o, Number(i), false); },
    onclick: (ev: MouseEvent) => { const i = (ev.target as Element).closest<HTMLElement>('.ecell')?.dataset.i; if (i != null) pickEmoji(o, o.items[Number(i)]!, ev.shiftKey); },
  }, o.cells.length ? body : h('div', { class: 'empty' }, T('Nič sa nenašlo.')));
  Object.assign(o, { grid, gridFor: o.query, index: Math.min(o.index, Math.max(0, o.cells.length - 1)) });
  markEmoji(o, o.index, false);
  return grid;
}

export function markEmoji(o: EmojiOverlay, i: number, scroll = true) {
  const cell = o.cells[i];
  if (!cell) { o.name.textContent = ''; return; }
  o.cells[o.index]?.classList.remove('on');
  o.index = i;
  cell.classList.add('on');
  o.name.textContent = `${o.items[i]}  ${emojiNameOf(o.items[i]!)}`;
  if (scroll) cell.scrollIntoView({ block: 'nearest' });
}

/** Arrows move through the grid row by row; a shorter row keeps the nearest column. */
export function emojiKey(o: EmojiOverlay, e: KeyboardEvent) {
  const row = o.rows.findIndex((r) => r.includes(o.index));
  if (row < 0) return;
  const col = o.rows[row]!.indexOf(o.index);
  if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
    const i = o.index + (e.key === 'ArrowRight' ? 1 : -1);
    if (o.cells[i]) markEmoji(o, i);
  } else {
    const next = o.rows[row + (e.key === 'ArrowDown' ? 1 : -1)];
    if (next) markEmoji(o, next[Math.min(col, next.length - 1)]!);
  }
}

export function emojiView(o: EmojiOverlay) {
  if (!emojiData) return [cmdInput(o, T('Hľadať emoji…')), h('div', { class: 'empty' }, emojiLoad ? T('Načítavam…') : T('Emoji sa nenačítali.'))];
  o.flat = null; // the grid below handles Enter and the arrows itself
  const input = cmdInput(o, o.react ? T('Reagovať emoji…') : T('Hľadať emoji…'));
  // The grid takes the arrows and Enter before the shared field's own list handling.
  input.addEventListener('keydown', (e: KeyboardEvent) => {
    if (/^Arrow/.test(e.key)) { e.preventDefault(); e.stopImmediatePropagation(); emojiKey(o, e); }
    else if (e.key === 'Enter') { e.preventDefault(); e.stopImmediatePropagation(); if (o.items[o.index]) pickEmoji(o, o.items[o.index]!, e.shiftKey); }
  }, { capture: true });
  return [input, emojiGrid(o), h('div', { class: 'efoot' }, o.name, h('small', {}, o.react ? T('Enter reaguje') : T('Enter vloží · Shift viac')))];
}

/** ":smi" right before the cursor, the start of an emoji typed by name; '' otherwise. */
export function colonWord(text: string, at: number): string {
  const m = /(?:^|\s):([^\s:]{2,})$/.exec(text.slice(0, at));
  return m ? m[1]! : '';
}
/** What the message box suggests for the ":name" being typed. */
export function colonHits(r: Room): string[] {
  const c = S.colon;
  if (!c || c.room !== r.id || c.off) return [];
  if (!emojiData) { loadEmoji(); return []; }
  return findEmoji(c.word, 6);
}
export function useColon(r: Room, e: string) {
  const c = S.colon!;
  insertEmoji(r, e, c.at - c.word.length - 1, c.at);
  S.colon = null;
  renderChat();
}
