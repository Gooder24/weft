import type { Ev, Room } from '../types.ts';
import { S, blankRoom, bubbleMemo, bubbleView, chatView, h, nameSteps, roomModel, runFor } from './all.ts';
// ------------------------------------------------------------------ the first chat after a start

// The browser makes a view's code ready the first time it runs and a font's letters the first time they are laid out,
// which on a slow computer took longer than drawing the chat itself. So in the first idle moments a made-up chat is
// drawn out of sight, piece by piece, and thrown away: the first chat Karchi opens is as fast as the next ones.

const LETTERS = 'Príliš žltý kôň úpel ďábelské ódy, vŕba šumí. ABCČDĎEFGHIJKLĽMNŇOPQRSŠTŤUVWXYZŽ 0123456789 +-*/=()?!:;„“ – … https'; // i18n-ignore: nobody sees it, only its letters are laid out
const PEER = '@first:weft';

/** A chat of two people that is in no list and asks nobody for anything. */
function madeUp(): Room {
  const at = Date.now() - 864e5, says = [LETTERS, '👍', 'ano', `${LETTERS}\n${LETTERS}`, '😂❤️ hm', 'Nie', LETTERS, 'ok'];
  const evs = says.map((body, i) => ({
    event_id: `$first${i}`, type: 'm.room.message', sender: i % 3 ? PEER : S.userId!, origin_server_ts: at + i * 40 * 6e4,
    content: { msgtype: 'm.text', body, ...(i === 5 ? { 'm.relates_to': { 'm.in_reply_to': { event_id: '$first0' } } } : {}) },
  }) as Ev);
  evs.push({ event_id: '$firstr', type: 'm.reaction', sender: PEER, origin_server_ts: at + 9e6, content: { 'm.relates_to': { rel_type: 'm.annotation', event_id: '$first3', key: '👍' } } } as unknown as Ev);
  return Object.assign(blankRoom('!first:weft'), {
    app: 'messenger', events: new Map(evs.map((ev) => [ev.event_id, ev])), matrixDone: true, historyDone: true, receiptAsk: true,
    members: new Map([[PEER, { name: 'Weft', avatar: '', membership: 'join' }]]),
  });
}

/** Lays a piece out behind the page and takes it away again, all before anything else runs. */
function layOut(el: HTMLElement) {
  const box = h('div', { class: 'shell has-sel', 'aria-hidden': 'true', style: { position: 'fixed', inset: '0', visibility: 'hidden', zIndex: '-1', contain: 'strict' } },
    h('div', { class: 'workarea' }, h('section', { class: 'workspace-message' }, el)));
  document.body.append(box);
  void box.offsetHeight;
  box.remove();
}

function* drawIt() {
  yield* nameSteps(); // whose chat this may be on another network
  const r = madeUp(), m = roomModel(r);
  yield;
  for (const ev of m.messages) { bubbleView(r, m, ev, false, true); yield; }
  const chat = chatView(r);
  bubbleMemo.clear();
  yield;
  // Its message list a few messages at a time, then everything.
  const msgs = chat.querySelector<HTMLElement>('.msgs')!, all = [...msgs.childNodes];
  for (let i = 0; i < all.length; i += 3) {
    msgs.replaceChildren(...all.slice(i, i + 3));
    layOut(chat);
    yield;
  }
}

let begun = false;
export function warmChat() {
  if (begun || !S.homeReady) return;
  begun = true;
  const idle = globalThis.requestIdleCallback || ((fn) => setTimeout(() => fn({ timeRemaining: () => 8 } as IdleDeadline), 50));
  const work = drawIt();
  // A chat already open made it all ready itself.
  const step = (deadline: IdleDeadline) => { if (S.view === 'main' && !S.selected && !runFor(work, Math.min(8, deadline.timeRemaining() - 2))) idle(step); };
  idle(step);
}
