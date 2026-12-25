import { labOn, openMyThings } from './61-labs.ts';
import { createFeed } from '../feed.ts';
import type { FeedItem } from '../feed.ts';
import type { Room } from '../types.ts';
import { T, LOCALE } from '../i18n.ts';
import { createBoard, onePerPerson } from '../board.ts';
import { patchChildren, ref, renderPanel, renderSoon, shipmentsNeeding, shipmentsFeedView, LINKS, S, feedOpensMessages, cal, calNew, calendarView, call, dmPartner, fileContent, h, keepAbsent, kvDo, liveChat, notOffered, q, readingWindow, refresh, render, roomTitle, takeWindow, togglePanel, txnId, windowsLeft, workspaceStatus, workspaceUrl } from './all.ts';
// ------------------------------------------------------------------ home and daily reading

export const feed = createFeed({
  h, kv: kvDo, refresh, soon: () => renderSoon(), redraw: redrawFeed, ref, redrawSettings: () => renderPanel(), offline: () => !!S.offline, user: () => S.userId!, windowsLeft,
  settingsPanel: () => togglePanel('settings', 'feed'), close: () => closeFeed(),
  isOpen: () => S.surface === 'feed', readingWindow, onWindow: takeWindow, feedOnly: () => !feedOpensMessages(),
  api: (async (method: string, path: string, body?: unknown) => {
    if (method !== 'MEDIA') {
      // Only GET /doc says whether this account has a feed (a POST may get 404 for other reasons).
      const doc = method === 'GET' && path === '/doc';
      return call(method, path, body, '/_feed', AbortSignal.timeout(method === 'GET' ? 15000 : 120000)).then((res) => {
        S.feedGone = false; // any answer proves the feed is there
        if (S.feedAbsent) { S.feedAbsent = false; keepAbsent(); refresh(); }
        return res;
      }, (err) => {
        if (doc && notOffered(err.status)) { S.feedGone = true; if (!S.feedAbsent) { S.feedAbsent = true; keepAbsent(); } refresh(); }
        throw err;
      });
    }
    const res = await fetch('/_feed' + path, { headers: { Authorization: `Bearer ${S.token}` }, signal: AbortSignal.timeout(30000) });
    if (!res.ok) throw new Error(T('Médium sa nenačítalo alebo už vypršalo.'));
    return res.blob();
  }) as Parameters<typeof createFeed>[0]['api'],
  schedule: (item: FeedItem) => { closeFeed(); if (!calNew()) return; cal.edit!.title = item.title!; cal.edit!.notes = item.url!; render(); document.querySelector('.home-calendar')?.scrollIntoView({ block: 'start' }); },
});

/** The board's send to a contact through Priamo: each file, then the text, as Karchi's own messages in their Priamo chat. */
export async function boardToChat(id: string, { text, files }: { text: string | null; files: File[] }) {
  for (const file of files) await call('PUT', `/rooms/${q(id)}/send/m.room.message/${txnId()}`, await fileContent(file));
  if (text) await call('PUT', `/rooms/${q(id)}/send/m.room.message/${txnId()}`, { msgtype: 'm.text', body: text });
}
export const board = createBoard({
  h, render, isOpen: () => S.view === 'main' && S.panel === 'board', open: () => { if (S.panel !== 'board') toggleBoard(); },
  // Contacts are the people with a Priamo chat: the board sends to them only when picked. One chip a person: with
  // several Priamo chats (a contact who started one again) the one with the newest message takes it.
  contacts: () => onePerPerson(S.rooms.values(), (r: Room) => (r.app === 'priamo' && liveChat(r) ? dmPartner(r)?.[0] : null),
    // a new message: not a reaction, not an edit of an older one
    (r: Room) => {
      let t = 0;
      for (const ev of r.events.values()) {
        const rel = (ev.content as { 'm.relates_to'?: { rel_type?: string } })['m.relates_to'];
        if (ev.type === 'm.room.message' && rel?.rel_type !== 'm.replace') t = Math.max(t, ev.origin_server_ts || 0);
      }
      return t;
    })
    .map((r) => ({ room: r.id, name: roomTitle(r) })).sort((a, b) => a.name.localeCompare(b.name, LOCALE)),
  toChat: boardToChat, keep: () => (S.userId ? `ep_board_priamo:${S.userId}` : ''),
});

/** Ctrl+B: the board opens with the cursor in its text box (on a touch screen without, not to pop the keyboard). */
export function toggleBoard() {
  togglePanel('board');
  if (S.panel !== 'board') return;
  board.entered();
  if (matchMedia('(pointer: fine)').matches) document.querySelector<HTMLElement>('[data-root="__boardText"]')?.focus();
}

export function showFeed() {
  if (S.feedAbsent) return; // this server has no feed for this account
  if (S.panel === 'link') return;
  if (S.surface === 'feed') return closeFeed();
  S.surface = 'feed'; S.panel = null; S.overlay = null;
  history.replaceState(history.state, '', workspaceUrl());
  feed.enter(true); // draws it
}

export function closeFeed() {
  feed.leave(); S.surface = 'calendar';
  history.replaceState(history.state, '', workspaceUrl());
  render();
}

/** Where the calendar would be on a server without one for this account (an invited person's): the way to their chats. */
export function homeStart() {
  const linked = LINKS.some((a) => S.links[a.id]?.length);
  return h('section', { class: 'home-start' },
    h('p', {}, linked ? T('Vyber chat vľavo.') : T('Pripoj Messenger, Instagram, WhatsApp alebo Discord a tvoje správy prídu sem.')),
    linked ? null : h('button', { class: 'primary', type: 'button', onclick: () => togglePanel('settings', 'accounts') }, T('Pripojiť účty')));
}

const feedKids = () => [shipmentsFeedView(), feed.view()].filter(Boolean) as Node[];
/** Draws Feed alone: a picture came, another item is read. With a panel over it, everything is drawn. */
export function redrawFeed() {
  const drawer = S.view === 'main' && S.surface === 'feed' && !S.panel && document.querySelector('.feed-drawer');
  if (drawer) patchChildren(drawer, feedKids()); else refresh();
}

/** The calendar at home. Feed covers all of it: under Feed it stays as it was, and is not built when it was not there. */
function homeCalendar() {
  const under = S.surface === 'feed';
  const was = under && document.querySelector('.home > .home-calendar');
  return was ? ref(was) : h('section', { class: 'home-calendar', tabindex: '0', 'aria-label': T('Kalendár') }, under ? null : calendarView());
}

export function homeView() {
  const needing = shipmentsNeeding(), things = labOn('things');
  return h('main', { class: 'detail home', 'data-scroll': 'home' },
    cal.absent ? homeStart() : homeCalendar(),
    S.feedAbsent && !board.available && !things ? null : h('div', { class: 'feed-launch' }, S.feedAbsent ? null : [h('button', { class: 'ghost', onclick: showFeed, 'aria-expanded': String(S.surface === 'feed') }, S.surface === 'feed' ? T('Zavrieť feed') : T('Otvoriť denný feed')), h('kbd', {}, 'Ctrl+Shift+F'), needing ? h('span', { class: 'shipneed' }, needing === 1 ? T('Zásielka ťa potrebuje') : T`Zásielky ťa potrebujú: ${needing}`) : null],
      things ? h('button', { class: 'ghost', 'data-key': 'lab:things', onclick: openMyThings }, T('Moje veci')) : null,
      board.available ? [h('button', { class: 'ghost', onclick: toggleBoard }, T('Nástenka')), h('kbd', {}, 'Ctrl+B')] : null, h('span', { class: 'mobile-workspace-options' }, workspaceStatus(), h('button', { class: 'ghost', 'aria-label': T('Nastavenia'), onclick: () => togglePanel('settings') }, T('Nastavenia')))),
    S.surface === 'feed' ? h('section', { class: 'feed-drawer', 'aria-label': T('Denný feed') }, feedKids()) : null);
}
