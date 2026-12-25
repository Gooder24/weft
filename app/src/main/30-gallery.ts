import { importanceKey, importanceMark } from './61-labs.ts';
import { T } from '../i18n.ts';
import { icon } from '../icons.ts';
import type { IconName } from '../icons.ts';
import type { Ev, Member, Obj, Overlay, Room, RoomModel } from '../types.ts';
import { mirrorMark, snoozeNow, AGENTS, FROM_NETWORK, POLL_START, S, copyNote, viewerCopy, SEND_STATUS_SINCE, DISCORD_DM_SINCE, TELLS_MORE, STATUS_APPS, appOf, avatar, bubbleBody, cal, calSugKey, calSuggestion, call, canDelete, canEdit, canForget, contentOf, dayLabel, discordProfileUrl, dmPartner, downloadVoice, dropFailed, firstName, forwardContent, forwardMessage, fullDate, galleryOf, h, inDiscordThread, isChat, isConnector, isRedacted, joinedPeople, jumpTo, jumpToArchived, linkVer, lookClass, mediaAwaited, memberName, messageSummary, noteHeldReply, openEmoji, openForward, openMsgMenu, openPersonCard, pad, playerVideo, pollIn, q, ref, render, renderEpoch, resendFailed, roomModel, roomTitle, seenLabel, setMediaAwaited, setViewerVideo, shareLink, stepViewer, timeLabel, viewerDownload, viewerVideo, viewerWheel, writeIn, zoomStage, mmss, NICKS, refreshNews, closeViewer, renderViewer, renderOwn } from './all.ts';
// ------------------------------------------------------------------ gallery (Ctrl+P)

// The open chat's photos and videos over the whole window, newest first, by month. The archive lists them (the
// homeserver's, the bridges' older pages, the exports) and serves square thumbnails; only the tiles in view and a
// screen above and below are in the DOM. The element lives across renders: scrolling never re-renders the app.
/** The calendar's suggestion as calSuggestion takes it (42-calendar.ts keeps its type). */
type Suggestion = Parameters<typeof calSuggestion>[2];
/** A read receipt as the archive's log keeps it (receiptLogFor): who read up to which event, and when. */
type Receipt = { user: string; event: string; event_ts?: number; ts: number | null; base?: boolean };
/** Where each person of a chat stopped reading Karchi's messages (readMarks). */
export type Reads = { at: Map<string, [string, number | null][]>; far: Map<string, number>; pos: Map<string, number> };
/** How far Karchi's message got, as sendState says it. */
export type SendState = 'sending' | 'server' | 'sent' | 'untold' | 'delivered';

export const GAL_HEAD = 44;
export const GAL_FILTERS: [string, string][] = [['', T('Všetko')], ['image', T('Fotky')], ['video', T('Videá')]];
export const GAL_MONTHS = [T('Január'), T('Február'), T('Marec'), T('Apríl'), T('Máj'), T('Jún'), T('Júl'), 'August', 'September', T('Október'), 'November', 'December'];
/** One picture or video of the gallery: an archive item (`id`), or one the chat has that the archive does not yet (`msg`). */
export type GalItem = { id?: number | null; msg: string; ts: number; sender: string; me?: boolean; kind: string; w?: number; h?: number; dur?: number; mxc?: string; thumb?: string; body?: string };
/** A month's tiles: where its first tile is in the list, how many it has, and where it sits on the page. */
export type GalSection = { mon: string; n: number; start: number; top: number; rows: number };
/** One page of the archive's list. */
type GalPage = { items: GalItem[]; months: [string, number][]; total: number };
/** The open gallery (gal): the list, its layout and the elements it keeps across renders. */
export type Gal = {
  room: string; kind: string; sel: number; items: GalItem[]; months: [string, number][]; total: number; epoch: number;
  shown: Map<number, HTMLElement>; heads: Map<string, HTMLElement>; y: number; failed: boolean; done: boolean;
  width: number; cols: number; size: number; height: number; sections: GalSection[];
  el: HTMLElement; grid: HTMLElement; stick: HTMLElement; scroller: HTMLElement; rail: HTMLElement; tip: HTMLElement;
  mark: HTMLElement; foot: HTMLElement; count: HTMLElement; filters: HTMLElement;
};
export let gal: Gal | null = null;
export const galThumbs = new Map<string, string>(); // item key -> blob url ('' while loading); the oldest are let go past 900
export let galQueue: [GalItem, number][] = [];
export let galActive = 0;

export const galKey = (it: GalItem) => (it.id != null ? `a${it.id}` : `l${it.msg}`);
export const galMonth = (ts: number) => { const d = new Date(ts); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}`; };
export const galLabel = (mon: string) => `${GAL_MONTHS[Number(mon.slice(5)) - 1]} ${mon.slice(0, 4)}`;
/** Where an item's file is: the archive's, or (a picture newer than its hourly copy) the homeserver's. */
export function galUrl(it: GalItem, thumb?: boolean) {
  if (it.id != null) return `/_archive/media/${it.id}${thumb ? '?w=320' : ''}`;
  const mxc = (thumb ? it.thumb || it.mxc : it.mxc)!;
  const [server, id] = mxc.slice(6).split('/') as [string, string];
  return thumb ? `/_matrix/client/v1/media/thumbnail/${q(server)}/${q(id)}?width=320&height=320&method=crop`
    : `/_matrix/client/v1/media/download/${q(server)}/${q(id)}`;
}

export function openGallery(r: Room | undefined) {
  if (!r) return;
  closeGallery(false);
  gal = { room: r.id, kind: '', sel: 0, items: [], months: [], total: 0, epoch: 0, shown: new Map(), heads: new Map(), y: 0 } as unknown as Gal;
  galBuild();
  (document.activeElement as HTMLElement | null)?.blur(); // the message box under it must not take the keys
  S.overlay = { kind: 'gallery' };
  // Laid over the window as it is: the chat under it is not rebuilt (that takes longer than the first thumbnails).
  document.getElementById('app')!.append(gal.el);
  galLoad();
}

export function closeGallery(draw = true) {
  if (!gal) return;
  gal.epoch++;
  gal = null;
  galQueue = [];
  if (S.overlay?.kind === 'gallery' || S.overlay?.gallery) S.overlay = null;
  if (draw) { if (!S.rooms.get(S.selected!)?.archiveOnly) S.focusComposer = true; closeViewer(); }
}

/** The list from the archive: the first page with every month's count lays the whole gallery out at once, the rest
 * follows in the background. */
export async function galLoad() {
  const g = gal!;
  const epoch = ++g.epoch;
  const r = S.rooms.get(g.room);
  const get = async (args: Record<string, string>): Promise<GalPage> => {
    const res = await fetch(`/_archive/rooms/${q(g.room)}/media?${new URLSearchParams({ ...(g.kind ? { kind: g.kind } : {}), ...args })}`,
      { headers: { Authorization: `Bearer ${S.token}` } }).catch(() => null);
    if (!res?.ok) throw new Error('gallery unavailable');
    return res.json();
  };
  Object.assign(g, { items: [], months: [], total: 0, failed: false, done: false });
  let first: GalPage;
  try { first = await get({ limit: '150' }); } catch { first = { items: [], months: [], total: 0 }; g.failed = true; }
  if (epoch !== g.epoch || gal !== g) return;
  g.items = first.items;
  g.months = first.months;
  g.total = first.total;
  if (r) galAddLocal(g, r);
  g.sel = Math.min(g.sel, Math.max(0, g.total - 1));
  galLayout();
  galDraw(true);
  while (g.items.length < g.total && !g.failed) {
    const last = g.items[g.items.length - 1]!;
    let page: GalPage;
    try { page = await get({ before: String(last.ts), id: String(last.id ?? 2 ** 62), limit: '1000' }); } catch { g.failed = true; break; }
    if (epoch !== g.epoch || gal !== g) return;
    if (!page.items.length) break;
    g.items.push(...page.items);
    galDraw();
  }
  g.done = true;
  galDraw();
}

/** Pictures the chat has that the archive's hourly copy does not yet: they join the newest end. */
export function galAddLocal(g: Gal, r: Room) {
  const m = roomModel(r);
  const known = new Set(g.items.map((it) => it.msg));
  const oldest = g.items.length < g.total ? g.items[g.items.length - 1]?.ts ?? Infinity : -Infinity;
  const extra: GalItem[] = [];
  for (const ev of galleryOf(r) as Ev[]) {
    const c = contentOf(m, ev);
    const kind = ({ 'm.image': 'image', 'm.video': 'video' } as Record<string, string>)[c.msgtype!];
    if (!kind || ev.archived || known.has(ev.event_id) || !c.url?.startsWith('mxc://') || (g.kind && g.kind !== kind) || ev.origin_server_ts < oldest) continue;
    extra.push({ msg: ev.event_id, ts: ev.origin_server_ts, sender: ev.sender === S.userId ? '' : memberName(r, ev.sender), me: ev.sender === S.userId,
      kind, w: c.info?.w, h: c.info?.h, dur: c.info?.duration, mxc: c.url, thumb: c.info?.thumbnail_url, body: c.body || '' });
  }
  if (!extra.length) return;
  g.items = [...extra, ...g.items].sort((a, b) => b.ts - a.ts || (b.id ?? 2 ** 62) - (a.id ?? 2 ** 62));
  g.total += extra.length;
  const counts = new Map(g.months);
  for (const it of extra) counts.set(galMonth(it.ts), (counts.get(galMonth(it.ts)) || 0) + 1);
  g.months = [...counts].sort((a, b) => (a[0] < b[0] ? 1 : -1));
}

export function galBuild() {
  const g = gal!;
  const stop = (e: Event) => e.stopPropagation();
  g.grid = h('div', { class: 'ggrid' });
  g.stick = h('div', { class: 'ghead gstick' });
  g.scroller = h('div', { class: 'gscroll', onscroll: () => { g.y = g.scroller.scrollTop; galDraw(); } }, g.grid);
  g.rail = h('div', { class: 'grail', title: T('Ťahom alebo klikom na mesiac'), onpointerdown: (e: PointerEvent) => galRail(e) });
  g.tip = h('div', { class: 'gtip', hidden: true });
  g.mark = h('div', { class: 'gmark' });
  g.foot = h('div', { class: 'gfoot', onclick: stop });
  g.count = h('span', { class: 'vcount' });
  g.filters = h('div', { class: 'gfilters' }, GAL_FILTERS.map(([kind, label]) => h('button', {
    class: `gchip${kind === g.kind ? ' on' : ''}`, 'data-kind': kind, onclick: () => galFilter(kind),
  }, label)));
  const r = S.rooms.get(g.room);
  g.el = h('div', { class: 'veil dark viewer gallery' },
    h('div', { class: 'vhead ghtop' },
      h('div', { class: 'vwho' }, h('b', {}, r ? roomTitle(r) : T('Galéria')), h('small', {}, T('Fotky a videá'))),
      g.filters, g.count,
      h('button', { class: 'vbtn', title: T('Zavrieť (Esc, Ctrl+P)'), onclick: () => closeGallery() }, icon('close'))),
    h('div', { class: 'gbody' }, g.scroller, g.stick, h('div', { class: 'grailbox' }, g.rail, g.mark, g.tip)),
    g.foot);
}

/** Sections by month: where each starts, how many rows its tiles take at the window's width. */
export function galLayout() {
  const g = gal!;
  const width = g.scroller.clientWidth || innerWidth - 60;
  g.width = g.scroller.clientWidth;
  g.cols = Math.max(3, Math.round(width / 150));
  g.size = width / g.cols;
  g.sections = [];
  let top = 0;
  let start = 0;
  for (const [mon, n] of g.months) {
    const rows = Math.ceil(n / g.cols);
    g.sections.push({ mon, n, start, top, rows });
    top += GAL_HEAD + rows * g.size;
    start += n;
  }
  g.height = top + 8;
  g.grid.style.height = `${g.height}px`;
  for (const el of g.shown.values()) el.remove();
  for (const el of g.heads.values()) el.remove();
  g.shown.clear();
  g.heads.clear();
  galRailDraw();
}

export function galSectionOf(i: number): GalSection {
  const s = gal!.sections;
  let lo = 0;
  let hi = s.length - 1;
  while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (s[mid]!.start <= i) lo = mid; else hi = mid - 1; }
  return s[lo]!;
}
export function galPos(i: number) {
  const sec = galSectionOf(i);
  const k = i - sec.start;
  return { sec, row: Math.floor(k / gal!.cols), col: k % gal!.cols, top: sec.top + GAL_HEAD + Math.floor(k / gal!.cols) * gal!.size, left: (k % gal!.cols) * gal!.size };
}

/** Puts in the tiles from a screen above to a screen below the view; the rest leave the DOM. */
export function galDraw(keepSel = false) {
  const g = gal;
  if (!g?.sections || !g.el.isConnected) return;
  if (g.scroller.clientWidth !== g.width) { galLayout(); keepSel = true; } // the window changed size meanwhile
  if (g.scroller.scrollTop !== g.y) g.scroller.scrollTop = g.y; // re-attached by a render
  if (keepSel) galReveal(g.sel);
  const view = g.scroller.clientHeight || innerHeight;
  const from = g.y - view;
  const to = g.y + 2 * view;
  const want = new Set<number>();
  const heads = new Set<string>();
  for (const sec of g.sections) {
    const end = sec.top + GAL_HEAD + sec.rows * g.size;
    if (end < from || sec.top > to) continue;
    heads.add(sec.mon);
    if (!g.heads.has(sec.mon)) {
      const el = h('div', { class: 'ghead', style: { top: `${sec.top}px` } }, h('b', {}, galLabel(sec.mon)), h('small', {}, String(sec.n)));
      g.heads.set(sec.mon, el);
      g.grid.append(el);
    }
    const r0 = Math.max(0, Math.floor((from - sec.top - GAL_HEAD) / g.size));
    const r1 = Math.min(sec.rows - 1, Math.floor((to - sec.top - GAL_HEAD) / g.size));
    for (let row = r0; row <= r1; row++) {
      for (let col = 0; col < g.cols; col++) {
        const i = sec.start + row * g.cols + col;
        if (i < sec.start + sec.n) want.add(i);
      }
    }
  }
  for (const [mon, el] of g.heads) if (!heads.has(mon)) { el.remove(); g.heads.delete(mon); }
  for (const [i, el] of g.shown) if (!want.has(i)) { el.remove(); g.shown.delete(i); }
  // Thumbnails not yet asked for, of tiles that left: asked again when they come back.
  galQueue = galQueue.filter(([it, i]) => want.has(i) || (galThumbs.get(galKey(it)) === '' && !galThumbs.delete(galKey(it))));
  for (const i of want) {
    let el = g.shown.get(i);
    const it = g.items[i];
    if (!el) {
      const p = galPos(i);
      el = h('button', { class: `gtile${i === g.sel ? ' sel' : ''}`, 'data-i': i, tabindex: -1,
        style: { top: `${p.top}px`, left: `${p.left}px`, width: `${g.size}px`, height: `${g.size}px` },
        onclick: () => { galSelect(i); }, ondblclick: () => galOpen(i) });
      g.shown.set(i, el);
      g.grid.append(el);
    }
    if (it && !el.firstChild) {
      el.dataset.msg = it.msg;
      const url = galThumb(it, i);
      el.append(h('img', { alt: '', draggable: false, ...(url ? { src: url } : {}) }));
      // avoid-ai-design-ignore: I2 — Existing media play indicator, not navigation iconography.
      if (it.kind === 'video') el.append(h('span', { class: 'gdur' }, it.dur ? mmss(Math.round(it.dur / 1000)) : '▶'));
    }
  }
  galStick();
  galFoot();
  g.mark.style.transform = `translateY(${Math.round((g.y / Math.max(1, g.height - view)) * Math.max(0, g.rail.clientHeight - 2))}px)`;
  g.count.textContent = g.total ? String(g.total) : '';
  if (!g.total) g.grid.replaceChildren(h('div', { class: 'empty' }, g.failed ? T('Galéria sa nenačítala, skús znova (Ctrl+P).') : T('V tomto chate nie sú fotky ani videá.')));
  else g.grid.querySelector(':scope > .empty')?.remove();
}

/** The month at the top stays there, pushed away by the next one's heading. */
export function galStick() {
  const g = gal!;
  const at = g.sections.findLast((s) => s.top <= g.y);
  if (!at || g.y <= at.top) { g.stick.hidden = true; return; }
  g.stick.hidden = false;
  if (g.stick.dataset.mon !== at.mon) {
    g.stick.dataset.mon = at.mon;
    g.stick.replaceChildren(h('b', {}, galLabel(at.mon)), h('small', {}, String(at.n)));
  }
  const next = g.sections[g.sections.indexOf(at) + 1];
  g.stick.style.transform = `translateY(${next ? Math.min(0, next.top - g.y - GAL_HEAD) : 0}px)`;
}

export function galThumb(it: GalItem, i: number) {
  const key = galKey(it);
  if (galThumbs.get(key)) return galThumbs.get(key);
  if (!galThumbs.has(key)) { galThumbs.set(key, ''); galQueue.push([it, i]); galPump(); }
  return '';
}
export function galPump() {
  while (galActive < 6 && galQueue.length) {
    const [it, i] = galQueue.shift()!;
    const key = galKey(it);
    galActive++;
    fetch(galUrl(it, true), { headers: { Authorization: `Bearer ${S.token}` } })
      .then((res) => (res.ok ? res.blob() : null))
      .then((blob) => {
        if (!blob) { galThumbs.delete(key); return; }
        galThumbs.set(key, URL.createObjectURL(blob));
        const img = gal?.items[i] === it && gal.shown.get(i)?.querySelector<HTMLImageElement>('img');
        if (img) img.src = galThumbs.get(key)!;
        for (const [k, url] of galThumbs) { // keep the most recent 900
          if (galThumbs.size <= 900) break;
          if (url) URL.revokeObjectURL(url);
          galThumbs.delete(k);
        }
      })
      .catch(() => galThumbs.delete(key))
      .finally(() => { galActive--; galPump(); });
  }
}

export function galFoot() {
  const g = gal!;
  const it = g.items[g.sel];
  if (g.foot.dataset.key === (it ? galKey(it) : '')) return;
  g.foot.dataset.key = it ? galKey(it) : '';
  g.foot.replaceChildren(...(it ? [
    h('span', {}, `${fullDate(it.ts)} ${timeLabel(it.ts)}`), h('span', { class: 'gsep' }, '·'), h('b', {}, it.me ? T('Ty') : it.sender || T('Neznámy')),
    h('button', { class: 'gjump', onclick: () => galJump() }, T('Ukázať v chate'), h('kbd', {}, 'J')),
  ] : g.total ? [h('span', {}, T('Načítavam…'))] : []));
}

/** Scrolls just enough for tile i to be whole in view, below the sticky month. */
export function galReveal(i: number) {
  const g = gal!;
  if (!g.sections?.length || i >= g.total) return;
  const p = galPos(i);
  const view = g.scroller.clientHeight;
  if (p.top - GAL_HEAD < g.y) g.y = Math.max(0, p.row === 0 ? p.sec.top : p.top - GAL_HEAD);
  else if (p.top + g.size > g.y + view) g.y = p.top + g.size - view + 8;
  else return;
  g.scroller.scrollTop = g.y;
}

export function galSelect(i: number) {
  const g = gal!;
  if (!g.total) return;
  i = Math.max(0, Math.min(g.total - 1, i));
  g.shown.get(g.sel)?.classList.remove('sel');
  g.sel = i;
  g.shown.get(i)?.classList.add('sel');
  galReveal(i);
  galDraw();
}

/** Up and down keep the column, across a month's short last row too. */
export function galStep(dr: number) {
  const g = gal!;
  if (!g.sections?.length) return; // nothing to move through
  const p = galPos(g.sel);
  const idx = g.sections.indexOf(p.sec);
  let sec: GalSection | undefined = p.sec;
  let row = p.row + dr;
  if (row < 0) { sec = g.sections[idx - 1]; if (!sec) return galSelect(0); row = sec.rows - 1; }
  else if (row >= sec.rows) { sec = g.sections[idx + 1]; if (!sec) return galSelect(g.total - 1); row = 0; }
  galSelect(Math.min(sec.start + sec.n - 1, sec.start + row * g.cols + p.col));
}

export function galMonthStep(d: number) {
  const g = gal!;
  if (!g.sections?.length) return; // nothing to move through
  const idx = g.sections.indexOf(galSectionOf(g.sel));
  const sec = g.sections[Math.max(0, Math.min(g.sections.length - 1, idx + d))]!;
  galSelect(sec.start);
  g.y = sec.top;
  g.scroller.scrollTop = g.y;
  galDraw();
}

export function galFilter(kind: string) {
  const g = gal!;
  if (g.kind === kind) return;
  g.kind = kind;
  g.sel = 0;
  g.y = 0;
  g.scroller.scrollTop = 0;
  for (const b of g.filters.children) b.classList.toggle('on', (b as HTMLElement).dataset.kind === kind);
  galLoad();
}

/** Years along the right edge, a tick per month, placed where their month is in the gallery. */
export function galRailDraw() {
  const g = gal!;
  const H = g.rail.clientHeight || innerHeight - 140;
  let lastY = -99;
  g.rail.replaceChildren();
  for (const sec of g.sections) {
    const y = Math.round((sec.top / Math.max(1, g.height)) * H);
    const year = sec.mon.slice(0, 4);
    const firstOfYear = g.sections.find((s) => s.mon.startsWith(year)) === sec;
    g.rail.append(h('i', { style: { top: `${y}px` } }));
    if (firstOfYear && y - lastY >= 18) {
      g.rail.append(h('button', { class: 'gyear', 'data-year': year, style: { top: `${y}px` }, tabindex: -1,
        onpointerdown: (e: PointerEvent) => e.stopPropagation(), onclick: () => galJumpTo(sec) }, year));
      lastY = y;
    }
  }
}
export function galJumpTo(sec: GalSection) {
  const g = gal!;
  g.y = sec.top;
  g.scroller.scrollTop = sec.top;
  galSelect(sec.start);
}
/** Click or drag along the rail: to the month under the pointer, its name beside it. */
export function galRail(e: PointerEvent) {
  const g = gal!;
  const box = g.rail.getBoundingClientRect();
  const at = (ev: PointerEvent) => {
    const y = Math.max(0, Math.min(box.height, ev.clientY - box.top));
    const sec = g.sections.findLast((s) => s.top <= (y / box.height) * g.height) || g.sections[0];
    if (!sec) return;
    g.tip.hidden = false;
    g.tip.textContent = galLabel(sec.mon);
    g.tip.style.top = `${y}px`;
    if (g.y !== sec.top) galJumpTo(sec);
  };
  g.rail.setPointerCapture(e.pointerId);
  at(e);
  g.rail.onpointermove = at;
  g.rail.onpointerup = () => { g.rail.onpointermove = null; g.tip.hidden = true; };
}

export function galOpen(i = gal!.sel) {
  if (!gal!.items[i]) return;
  galSelect(i);
  S.overlay = { kind: 'image', gallery: true, index: i, zoom: 1, x: 0, y: 0 };
  renderViewer();
}
/** J: the gallery closes and the chat goes to that message. */
export function galJump() {
  const g = gal;
  const it = g?.items[g.sel];
  const r = g && S.rooms.get(g.room);
  if (!it || !r) return;
  closeGallery(false);
  if (it.msg.startsWith('$')) jumpTo(r, it.msg);
  else jumpToArchived(r, { event_id: it.msg, origin_server_ts: it.ts, content: { body: it.body || '' } });
  render();
}

export function galleryKey(e: KeyboardEvent) {
  const g = gal!;
  const key = e.key;
  const mod = e.ctrlKey || e.metaKey || e.altKey;
  if (mod && !(e.ctrlKey && key.toLowerCase() === 'p')) return false;
  if (key === 'ArrowLeft') galSelect(g.sel - 1);
  else if (key === 'ArrowRight') galSelect(g.sel + 1);
  else if (key === 'ArrowUp') galStep(-1);
  else if (key === 'ArrowDown') galStep(1);
  else if (key === 'Home') galSelect(0);
  else if (key === 'End') galSelect(g.total - 1);
  else if (key === 'PageUp') galMonthStep(-1);
  else if (key === 'PageDown') galMonthStep(1);
  else if (key === 'Enter' || key === ' ') galOpen();
  else if (key.toLowerCase() === 'j') galJump();
  else if (key === 'Tab') { const i = GAL_FILTERS.findIndex(([k]) => k === g.kind); galFilter(GAL_FILTERS[(i + (e.shiftKey ? 2 : 1)) % 3]![0]); }
  else if (key === 'Escape' || (e.ctrlKey && key.toLowerCase() === 'p')) closeGallery();
  else return false;
  e.preventDefault();
  return true;
}
addEventListener('resize', () => { if (gal?.sections) galDraw(true); });

/** Full blob url of a gallery item, fetched once; neighbours' pictures ahead of time. */
export const galFiles = new Map<string, string>();
export function galFile(it: GalItem) {
  const key = galKey(it);
  if (!galFiles.has(key)) {
    galFiles.set(key, '');
    fetch(galUrl(it, false), { headers: { Authorization: `Bearer ${S.token}` } })
      .then((res) => (res.ok ? res.blob() : null))
      .then((blob) => {
        if (!blob) { galFiles.delete(key); return; }
        galFiles.set(key, URL.createObjectURL(blob));
        for (const [k, url] of galFiles) { if (galFiles.size <= 12) break; if (k !== key && url) URL.revokeObjectURL(url); galFiles.delete(k); }
        if (S.overlay?.gallery && gal?.items[S.overlay.index!] === it) renderViewer(); // a neighbour's file waits for its turn
      })
      .catch(() => galFiles.delete(key));
  }
  return galFiles.get(key);
}

/** The viewer for a gallery item: the same as a chat's, paging in the gallery's order. */
export function galleryViewerView(o: Overlay & { index: number; zoom: number }) {
  const g = gal!;
  const it = g?.items[o.index];
  const back = () => { S.overlay = { kind: 'gallery' }; renderViewer(); galDraw(true); };
  if (!it) return h('div', { class: 'veil dark', onclick: back }, h('div', { class: 'empty' }, T('Načítavam…')));
  for (const n of [g.items[o.index - 1], g.items[o.index + 1]]) if (n && n.kind === 'image') galFile(n);
  const full = galFile(it);
  let stage;
  if (it.kind === 'video') {
    if (full && viewerVideo?.src !== full) setViewerVideo({ src: full, el: playerVideo(full) });
    stage = full ? viewerVideo!.el : h('div', { class: 'empty' }, T('Načítavam…'));
  } else {
    const src = full || galThumbs.get(galKey(it));
    stage = src ? zoomStage(o, src, !!full, { w: it.w, h: it.h }, '') : h('div', { class: 'empty' }, T('Načítavam…'));
  }
  const stop = (e: Event) => e.stopPropagation();
  const who = it.me ? T('Ty') : it.sender || T('Neznámy');
  return h('div', {
    class: 'veil dark viewer',
    onclick: (e: MouseEvent & { target: Element }) => { if (o.dragged) o.dragged = false; else if (e.target === e.currentTarget || e.target.classList.contains('vstage')) back(); },
    onwheel: (e: WheelEvent) => viewerWheel(e, o),
  },
  h('div', { class: 'vhead', onclick: stop },
    avatar(null, who, 32, 'mav'),
    h('div', { class: 'vwho' }, h('b', {}, who), h('small', {}, `${dayLabel(it.ts)} ${timeLabel(it.ts)}`)),
    h('span', { class: 'vcount' }, T`${o.index + 1} z ${g.total}`),
    copyNote ? h('span', { class: 'vnote', role: 'status' }, copyNote) : null,
    it.kind !== 'video' || window.desktop?.copyFile ? h('button', { class: 'vbtn word', title: it.kind === 'video' ? T('Kopírovať video (Ctrl+C)') : T('Kopírovať fotku (Ctrl+C)'), onclick: () => viewerCopy(o) }, icon('copy'), h('span', {}, T('Kopírovať'))) : null,
    h('button', { class: 'vbtn', title: T('Ukázať v chate (J)'), onclick: () => { g.sel = o.index; galJump(); } }, icon('arrow-right')),
    h('button', { class: 'vbtn', title: T('Stiahnuť (Ctrl+S)'), onclick: () => viewerDownload(o) }, icon('download')),
    h('button', { class: 'vbtn', title: T('Späť do galérie (Esc)'), onclick: back }, icon('close'))),
  h('div', { class: 'vstage' }, stage, o.fast ? h('span', { class: 'vfast' }, '2×') : null),
  o.index > 0 ? h('button', { class: 'vnav vprev', title: T('Predošlý (Ctrl+←)'), onclick: (e: MouseEvent) => { stop(e); stepViewer(-1); } }, icon('chevron-left')) : null,
  o.index < g.total - 1 ? h('button', { class: 'vnav vnext', title: T('Ďalší (Ctrl+→)'), onclick: (e: MouseEvent) => { stop(e); stepViewer(1); } }, icon('chevron-right')) : null);
}

/** `grouped`: the same person's message came just before (no name); `more`: theirs comes just after (no picture). */
export function bubbleView(r: Room, m: RoomModel, ev: Ev, grouped: boolean, group: boolean, sug: Suggestion | null = null, read: Reads | null = null, more = false) {
  const mine = ev.sender === S.userId;
  const gone = isRedacted(m, ev);
  const reply = ev.content?.['m.relates_to']?.['m.in_reply_to']?.event_id;
  const quoted = reply && m.byId.get(reply);
  const reacts = m.reactions.get(ev.event_id);
  const member = r.members.get(ev.sender);
  const acts = !(gone || ev.pending);
  const fail = mine && !gone ? (ev.pending ? (ev.failed ? { reason: ev.failed as string, sure: true } : null) : m.failed?.get(ev.event_id)) : null;
  return h('div', {
    class: `msg${mine ? ' mine' : lookClass(r, ev.sender)}${mirrorMark(ev) ? ' mirrored' : ''}${grouped ? ' grouped' : ''}${ev.pending && !fail ? ' pending' : ''}${fail ? ' failed' : ''}${S.focusEvent === ev.event_id ? ' focus' : ''}${S.actsFor === ev.event_id ? ' acts' : ''}${S.pick?.event === ev.event_id ? ' picked' : ''}`,
    'data-event': ev.event_id,
    oncontextmenu: (e: MouseEvent & { target: Element }) => {
      // Someone else's name or picture in a group: the menu offers a nickname for them.
      // A shared post or reel: anywhere on it, for Preposlať and its address.
      // Any other message: Kopírovať (its text, photo or file) and what else it offers; a link keeps the browser's
      // own menu (its address), and a message with nothing to offer too.
      if (!ev.archived && !ev.pending && !gone && shareLink(contentOf(roomModel(r), ev))) openMsgMenu(e, r, ev);
      else if (!ev.pending && !e.target.closest('a')) openMsgMenu(e, r, ev);
    },
    // Touch screens have no hover: a tap on the message shows its bar.
    onclick: (e: MouseEvent & { target: Element }) => { if (matchMedia('(hover: none)').matches && !e.target.closest('a, button')) { S.actsFor = S.actsFor === ev.event_id ? null : ev.event_id; render(); } },
  },
  !mine && group && !grouped ? h('div', { class: 'mname' }, memberName(r, ev.sender)) : null,
  h('div', {
    class: 'mrow',
    // The bar of reactions and actions is built when the mouse first comes to the message's line, not for every one.
    // A bar from before the receipts came is built again: it says who saw the message.
    onmouseenter: acts ? (e: MouseEvent & { currentTarget: HTMLElement }) => {
      hoverMsg = ev.event_id;
      const row = e.currentTarget;
      const bar = row.querySelector<HTMLElement>(':scope > .macts');
      if (bar?.dataset.seq !== String(receiptSeq)) { bar?.remove(); row.append(msgActs(r, roomModel(r), ev, mine)); }
      fitActs(row, ev.event_id);
    } : null,
  },
    mine ? null : more ? h('div', { class: 'mav' }) : r.archiveOnly ? avatar(member?.avatar!, memberName(r, ev.sender), 28, 'mav') : h('button', {
      class: 'mavbtn', title: T`Profil: ${memberName(r, ev.sender)}`,
      onclick: (e: MouseEvent) => openPersonCard(e, r, ev.sender),
    }, avatar(member?.avatar!, memberName(r, ev.sender), 28, 'mav')),
    // A sticker stands alone, without a bubble, as in Beeper.
    h('div', { class: `bubble${ev.type === 'm.sticker' && !gone ? ' sticker' : ''}` },
      reply && !gone ? h('button', { class: 'quote', onclick: () => jumpTo(r, reply) },
        quoted ? [h('b', {}, memberName(r, quoted.sender)), h('span', {}, messageSummary(m, quoted))] : h('span', {}, T('Odpoveď na správu'))) : null,
      bubbleBody(r, m, ev),
      importanceMark(r, m, ev),
      mirrorMark(ev)?.kind === 'out' && mirrorMark(ev)!.from ? h('small', { class: 'mthread' }, T`${mirrorMark(ev)!.from!} cez teba`) : null,
      inDiscordThread(r, ev.event_id) ? h('small', { class: 'mthread' }, T('vo vlákne · odpovedať sa dá len v appke Discord')) : null,
      // His own message keeps its mark's place left of the time even while empty, so no mark ever resizes a bubble.
      h('span', { class: `mtime${mine && group ? ' wide' : ''}` }, mine ? (fail ? h('span', { class: 'mstate' }) : sendMark(r, ev, read)) : null, h('span', { class: 'mwhen' }, m.edits.has(ev.event_id) && !m.edits.get(ev.event_id)!.content?.['com.beeper.dont_render_edited'] && !gone && !POLL_START.includes(ev.type) && !pollIn(ev, ev.content) ? T('upravené · ') : '', fail ? (fail.sure ? T('neodoslané') : T('možno neodoslané')) : ev.waiting ? T('čaká na sieť') : ev.pending ? 'odosielam' : timeLabel(ev.origin_server_ts)))),
    acts && (hoverMsg === ev.event_id || S.actsFor === ev.event_id || S.pick?.event === ev.event_id) ? msgActs(r, m, ev, mine) : null),
  sug ? calSuggestion(r, ev, sug) : null,
  fail ? h('div', { class: 'lateracts failacts' },
    h('span', { class: 'failwhy' }, fail.reason),
    r.app === 'discord' && /^@discord_\d+:/.test(dmPartner(r)?.[0] || '') && /friends|priateľom/.test(fail.reason) ? h('a', { class: 'linkbtn', href: discordProfileUrl(dmPartner(r)![0].match(/^@discord_(\d+):/)![1]!), target: '_blank', rel: 'noopener noreferrer' }, T('Profil v Discorde ↗')) : null,
    h('button', { onclick: () => resendFailed(r, ev) }, T('Znova odoslať')),
    h('button', { title: ev.pending ? '' : T('Zmaže ju z chatu'), onclick: () => dropFailed(r, ev) }, T('Zahodiť'))) : null,
  reacts ? h('div', { class: 'reacts' }, [...reacts].map(([key, who]) => h('button', {
    class: `react${who.includes(S.userId!) ? ' me' : ''}`, title: who.map((id) => memberName(r, id)).join(', '),
    onclick: () => toggleReact(r, ev, key),
  }, key, who.length > 1 ? ` ${who.length}` : ''))) : null);
}

// The open chat's messages are kept while nothing they show changed: a new message, an older page or another chat's
// sync builds only the bubbles that are new. Voice messages, messages still sending and ones waiting for a file that
// redraws on arrival are always built anew. A bubble's handlers ask for the room's model when they run, never keep it.
export const bubbleMemo = new Map<string, { sig: string; el: HTMLElement }>(); // event id -> { sig, el }
export let bubbleMemoRoom: string | null = null;
const objectIds = new WeakMap<object, number>();
let objectIdsN = 0;
/** A number for each object: the same one as long as it is the same object. */
const idOf = (x: object | null | undefined): number => { if (!x) return 0; let n = objectIds.get(x); if (!n) objectIds.set(x, (n = ++objectIdsN)); return n; };
const PLAIN = ['m.text', 'm.emote', 'm.image', 'm.video', 'm.file'];
/** What a bubble reads of its room: for words, pictures and files exactly that; for the rest (a poll, a place, a
 *  notice) the whole model, so any change in the room builds it again. */
function bubbleReads(r: Room, m: RoomModel, ev: Ev, group: boolean): string {
  const c = contentOf(m, ev);
  if (ev.type !== 'm.room.message' || !PLAIN.includes(c.msgtype as string) || pollIn(ev, c)) return `${idOf(m)}`;
  const reply = ev.content?.['m.relates_to']?.['m.in_reply_to']?.event_id, quoted = reply && m.byId.get(reply);
  const reacts = m.reactions.get(ev.event_id), fail = m.failed?.get(ev.event_id), member = r.members.get(ev.sender);
  return [idOf(ev), idOf(c), isRedacted(m, ev), m.edits.has(ev.event_id), ev.archiveFiles?.length, idOf(ev.archiveFiles), inDiscordThread(r, ev.event_id), S.names.size, idOf(S.account[NICKS] as object),
    group || ev.sender !== S.userId ? `${memberName(r, ev.sender)}|${member?.avatar}` : '', fail ? `${fail.reason}|${fail.sure}` : '',
    quoted ? `${idOf(quoted)}|${idOf(contentOf(m, quoted))}|${isRedacted(m, quoted)}|${memberName(r, quoted.sender)}` : '',
    reacts ? [...reacts].map(([k, who]) => `${k}${who.map((id) => `${id}${memberName(r, id)}`)}`).join() : ''].join('|');
}
export function bubbleKept(r: Room, m: RoomModel, ev: Ev, grouped: boolean, group: boolean, sug: Suggestion | null = null, read: Reads | null = null, more = false) {
  if (bubbleMemoRoom !== S.selected) { bubbleMemo.clear(); bubbleMemoRoom = S.selected as string; }
  const id = ev.event_id;
  const sig = `${bubbleReads(r, m, ev, group)}|${importanceKey(id)}|${snoozeNow().timeFormat}|${lookClass(r, ev.sender)}|${grouped}|${more}|${group}|${S.focusEvent === id}|${S.actsFor === id}|${S.pick?.event === id}|${hoverMsg === id}|${actsPlace.has(id) ? `${actsPlace.get(id)!.tight ?? ''}${actsPlace.get(id)!.top ?? ''}` : ''}|${hoverMsg === id || S.actsFor === id || S.pick?.event === id ? receiptSeq : ''}|${S.focusEvent === id ? S.findQuery || '' : ''}|${!!ev.pending}|${!!ev.waiting}|${linkVer.get(id) || 0}|${sug ? calSugKey(sug) : ''}|${ev.sender === S.userId ? markSig(r, ev, read) : ''}`;
  const hit = bubbleMemo.get(id);
  if (hit?.sig === sig && hit.el.isConnected) return ref(hit.el);
  setMediaAwaited(false);
  const el = bubbleView(r, m, ev, grouped, group, sug, read, more);
  if (ev.pending || ev.waiting || mediaAwaited || ev.content?.msgtype === 'm.audio') { bubbleMemo.delete(id); return el; }
  const memo = { sig, el };
  el._live = (live) => { if (bubbleMemo.get(id) === memo) memo.el = live; };
  bubbleMemo.set(id, memo);
  return el;
}

/** A line between the messages (a day, an hour of silence), kept with them: older messages drawn above it leave it as it is. */
export function lineKept(id: string, block: string | null, text: string): Node {
  if (bubbleMemoRoom !== S.selected) { bubbleMemo.clear(); bubbleMemoRoom = S.selected as string; }
  const key = `line:${id}`, sig = `${block}|${text}`, hit = bubbleMemo.get(key);
  if (hit?.sig === sig && hit.el.isConnected) return ref(hit.el);
  const memo = { sig, el: h('div', { class: 'cday', 'data-block': block, 'data-key': key }, text) };
  memo.el._live = (live) => { if (bubbleMemo.get(key) === memo) memo.el = live; };
  bubbleMemo.set(key, memo);
  return memo.el;
}

/** How far Karchi's message `ev` got, as far as anything says: 'sending' (not yet on Weft's server), 'server' (on it,
 *  the network has not said it took it), 'sent' (the network took it), 'untold' (it took it and is one that never
 *  tells more, neither delivered nor read), 'delivered' (it reached the person's phone), or null when nothing is known (one sent from Weft before the bridges said, an archived one, a network without a
 *  bridge that tells). Seen comes from receipts and reactions (readMarks, seenOf). */
export function sendState(r: Room, ev: Ev): SendState | null {
  if (ev.pending) return 'sending';
  const said = r.sent?.get(ev.event_id);
  if (said?.to.length) return 'delivered';
  const taken = TELLS_MORE.has(r.app as string) ? 'sent' : 'untold';
  if (said?.ok || FROM_NETWORK.some((k) => ev.content?.[k])) return taken;
  if (ev.archived) return null;
  if ((Object.values(AGENTS) as (string | null)[]).includes(r.app)) return 'sent'; // an agent on Weft's own server has it
  if (!STATUS_APPS.has(r.app as string) || ev.origin_server_ts < SEND_STATUS_SINCE) return null;
  // One Discord refused came with the bridge's notice too, which the chat shows (bridgeFailure): the others it took.
  if (r.app === 'discord' && dmPartner(r) && ev.origin_server_ts < DISCORD_DM_SINCE) return taken;
  return 'server';
}
export const SEND_ICONS: Record<SendState, IconName> = { sending: 'send', server: 'send-circle', sent: 'check', untold: 'check-question', delivered: 'check-circle' };
/** One word for the state under Karchi's newest message, and the whole truth for the icon's tooltip. */
export function sendWords(r: Room, state: SendState): [string, string] {
  const net = appOf(r.app)?.name || r.app;
  const tells = r.app === 'whatsapp' || r.app === 'messenger'; // their bridges say when a one-to-one message arrived
  if (state === 'sending') return [T('Odosiela sa'), T('Ide na server Weftu')];
  if (state === 'server') return [T('Na serveri'), T`Je na serveri Weftu, ${net} zatiaľ nepotvrdil, že ju prijal`];
  if (state === 'delivered') return [T('Doručené'), T('Doručené do zariadenia')];
  if (state === 'untold') return [T('Odoslané'), T('Odišla. Či prišla a či ju niekto videl, sa tu nedá zistiť')];
  if (!STATUS_APPS.has(r.app as string)) return [T('Odoslané'), T('Je na serveri Weftu')];
  return [T('Odoslané'), tells && dmPartner(r) ? T`${net} ju prijal, doručenie zatiaľ nehlási` : T`${net} ju prijal, doručenie nehlási`];
}
/** Someone read past the message: their face is lower. */
const readFurther = (r: Room, ev: Ev, read: Reads | null) => (read?.pos.get(ev.event_id) ?? Infinity) <= (read?.far.get(r.id) ?? -1);
/** Left of the time in each of Karchi's bubbles: the face of whoever read up to exactly it (and wrote nothing since;
 *  its title says when), nothing when someone read further (their face is lower), else the 12 px icon of how far it
 *  got (on a network that never tells, ✓?). `read` from readMarks. */
export function sendMark(r: Room, ev: Ev, read: Reads | null) {
  const here = read?.at.get(ev.event_id);
  if (here?.length) {
    const ids = here.map(([id]) => id);
    const label = seenText(r, here, here.length === 1 && dmPartner(r) ? dmPartner(r) : null, Infinity);
    return h('span', { class: 'mstate seen', title: label, 'aria-label': label },
      // At most three faces, or two and the rest counted: they fit the slot a group keeps, so none widens a bubble.
      (ids.length > 3 ? ids.slice(0, 2) : ids).map((id) => avatar(r.members.get(id)?.avatar!, memberName(r, id), 14, 'reader-av')),
      ids.length > 3 ? h('span', { class: 'reader-more' }, ids.length > 101 ? '99+' : `+${ids.length - 2}`) : null);
  }
  if (readFurther(r, ev, read)) return h('span', { class: 'mstate' });
  const state = sendState(r, ev);
  if (!state) return h('span', { class: 'mstate' });
  const [, why] = sendWords(r, state);
  return h('span', { class: `mstate ${state}`, title: why, 'aria-label': why }, icon(SEND_ICONS[state], 12)); // ui-ignore: the mark sits in an 11 px text line
}
export const markSig = (r: Room, ev: Ev, read: Reads | null) => `${sendState(r, ev)}|${(read?.at.get(ev.event_id) || []).map(([id, ts]) => `${id}@${ts}`).join()}|${readFurther(r, ev, read)}`;
/** Where each person of a chat's rooms stopped reading Karchi's messages (receipts and reactions, readsOf): `at`
 *  own event id -> [[mxid, ts]] of the people whose newest read message of his it is (left out when they wrote after
 *  it: their answer says they saw it), `far` room id -> the time of the furthest anyone read. */
const readMemo = new WeakMap<Ev[], { seq: number; reads: Reads }>(); // a chat's messages are a new list after any change in it, a reading too
export function readMarks(t: { msgs: Ev[]; roomOf: (ev: Ev) => Room }): Reads {
  const had = readMemo.get(t.msgs);
  if (had?.seq === receiptSeq) return had.reads;
  const reads = readMarksNow(t);
  readMemo.set(t.msgs, { seq: receiptSeq, reads });
  return reads;
}
function readMarksNow(t: { msgs: Ev[]; roomOf: (ev: Ev) => Room }): Reads {
  const at = new Map<string, [string, number | null][]>(), far = new Map<string, number>(), pos = new Map<string, number>();
  const own = new Map<Room, Ev[]>(), lastBy = new Map<string, number>();
  t.msgs.forEach((ev, i) => {
    const x = t.roomOf(ev);
    pos.set(ev.event_id, i);
    if (ev.sender === S.userId) { if (!ev.pending) (own.get(x) || own.set(x, []).get(x)!).push(ev); }
    else lastBy.set(`${x.id}|${ev.sender}`, i);
  });
  // Where a receipt points in the chat: its message's place, else (a reaction, an event not drawn) after every
  // message before its time and, in its millisecond, those before it in the room (seenWhen's rule; an event Weft
  // does not have reaches none of its millisecond).
  const place = (x: Room, event: string, ts: number | null | undefined): number => {
    if (pos.has(event)) return pos.get(event)!;
    if (ts == null) return -1;
    const order = eventOrder(x);
    return t.msgs.findLastIndex((ev) => ev.origin_server_ts < ts || (ev.origin_server_ts === ts && order.has(event) && t.roomOf(ev) === x && order.get(ev.event_id)! < order.get(event)!));
  };
  for (const [x, mine] of own) {
    // How far each person's logged receipts and reactions reach, in one pass (a group may have hundreds of people).
    const reach = new Map<string, number>();
    for (const e of readsOf(x)) reach.set(e.user, Math.max(reach.get(e.user) ?? -1, place(x, e.event, e.event_ts ?? x.events.get(e.event)?.origin_server_ts)));
    for (const [id] of joinedPeople(x)) {
      let upTo = x.receipts.has(id) ? place(x, x.receipts.get(id)!, x.events.get(x.receipts.get(id)!)?.origin_server_ts) : -1;
      upTo = Math.max(upTo, reach.get(id) ?? -1);
      if (upTo < 0) continue;
      far.set(x.id, Math.max(far.get(x.id) ?? -1, upTo));
      const last = mine.findLast((ev) => pos.get(ev.event_id)! <= upTo);
      if (!last || (lastBy.get(`${x.id}|${id}`) ?? -1) > pos.get(last.event_id)!) continue;
      at.set(last.event_id, [...(at.get(last.event_id) || []), [id, seenWhen(x, last, id) ?? null]]);
    }
  }
  return { at, far, pos };
}

/** Who saw Karchi's message `ev` and when: [[mxid, ts]], ts null when they saw it but when is not known.
 *  Someone saw it once their receipt or reaction reached it, at the time of the first that did. Receipts from the
 *  archive's log (receiptLogFor), else the current one; a base receipt only knows its own message's time. */
export function seenOf(r: Room, ev: Ev): [string, number | null][] {
  if (ev.pending) return [];
  const out: [string, number | null][] = [];
  for (const [id] of joinedPeople(r)) {
    const when = seenWhen(r, ev, id);
    if (when !== undefined) out.push([id, when]);
  }
  return out;
}
/** When `id` saw Karchi's message `ev`: a time, null when they saw it but when is not known, undefined when not. */
export function seenWhen(r: Room, ev: Ev, id: string): number | null | undefined {
  const at = ev.origin_server_ts;
  // A receipt reaches ev when it names ev or a later event; in one millisecond (an album) the order of the chat
  // decides, and a receipt on an event of that millisecond Weft does not have reaches nothing.
  const reaches = (event: string, ts: number) => {
    if (event === ev.event_id) return true;
    if (ts !== at) return ts > at;
    const order = eventOrder(r);
    return order.has(event) && order.get(event)! > order.get(ev.event_id)!;
  };
  const first = (r.receiptLog as Receipt[] | undefined)?.find((x) => x.user === id && reaches(x.event, x.event_ts ?? r.events.get(x.event)?.origin_server_ts ?? -1));
  // Their first reaction to ev or a later message: they saw ev by then (a network may send no receipts at all).
  const react = (roomModel(r).reactBy.get(id) || []).filter((x) => reaches(x.event, x.event_ts ?? -1)).reduce<number | undefined>((a, x) => Math.min(a ?? x.ts, x.ts), undefined);
  const cur = first ? undefined : r.events.get(r.receipts.get(id)!);
  const byReceipt = first ? (!first.base || first.event === ev.event_id ? first.ts : null)
    : cur && reaches(cur.event_id, cur.origin_server_ts) ? (cur.event_id === ev.event_id ? r.receiptAt.get(id) || null : null) : undefined;
  if (react === undefined) return byReceipt;
  // A receipt on a later message (a base one, or one without the log) gives no time of its own, but they had seen ev
  // by when it came.
  const later = byReceipt !== null ? undefined : first ? first.ts : cur && cur.event_id !== ev.event_id ? r.receiptAt.get(id) : undefined;
  return byReceipt == null ? Math.min(react, later ?? react) : Math.min(byReceipt, react);
}
/** Everything that says how far each person of a room read: the archive's receipt log and their reactions. */
const readsOf = (r: Room): Receipt[] => [...(r.receiptLog as Receipt[] | undefined) || [], ...roomModel(r).reactReads];
/** Each event's place in the room, in the order the chat draws them (by time; arrival order within a millisecond). */
export function eventOrder(r: Room): Map<string, number> {
  if (r.orderOf?.version !== r.version) {
    const all = [...r.events.values()].sort((a, b) => a.origin_server_ts - b.origin_server_ts);
    r.orderOf = { version: r.version, map: new Map(all.map((e, i) => [e.event_id, i])) };
  }
  return r.orderOf.map;
}
/** "Videné 14:32" in a one-to-one chat, else "Videli: Jana 14:32, Peter" with at most `most` names. */
export function seenText(r: Room, seen: [string, number | null][], partner: [string, Member] | null, most: number) {
  const when = (ts: number | null | undefined) => (ts ? ` ${seenLabel(ts)}` : '');
  if (partner) return T`Videné${when(seen[0]![1])}`;
  const names = seen.map(([id, ts]) => firstName(memberName(r, id)) + when(ts));
  return T`Videli: ${names.slice(0, most).join(', ')}${names.length > most ? T` a ďalší ${names.length - most}` : ''}`;
}
/** Compact readers, newest known read time first; all names stay available on hover and keyboard focus. */
export function placeReaders(e: { currentTarget: HTMLElement }) {
  const el = e.currentTarget;
  const anchor = el.getBoundingClientRect();
  const chat = el.closest('[data-scroll="chat"]')?.getBoundingClientRect();
  const outside = anchor.bottom <= Math.max(0, chat?.top || 0) || anchor.top >= Math.min(innerHeight, chat?.bottom ?? innerHeight);
  el.toggleAttribute('data-reader-hidden', outside);
  if (outside) { if (el.contains(document.activeElement)) (document.activeElement as HTMLElement).blur(); return; }
  const list = el.querySelector<HTMLElement>('.reader-list')!;
  const width = list.offsetWidth, height = list.offsetHeight;
  list.style.left = `${Math.max(8, Math.min(anchor.right - width, innerWidth - width - 8))}px`;
  const top = anchor.top >= height + 8 ? anchor.top - height : anchor.bottom;
  list.style.top = `${Math.max(8, Math.min(top, innerHeight - height - 8))}px`;
}

document.addEventListener('scroll', (e: Event) => {
  if ((e.target as Element).matches?.('[data-scroll="chat"]')) {
    (e.target as Element).querySelectorAll<HTMLElement>('.readers:hover, .readers:focus-within').forEach((el) => placeReaders({ currentTarget: el }));
  }
}, true);

export function seenView(r: Room, seen: [string, number | null][], partner: [string, Member] | null) {
  if (partner) return seenText(r, seen, partner, 1);
  const sorted = [...seen].sort((a, b) => (b[1] || 0) - (a[1] || 0));
  const el = h('span', { class: 'readers', tabindex: 0, onmouseenter: placeReaders, onfocus: placeReaders, 'aria-label': seenText(r, sorted, null, Infinity) },
    h('span', { class: 'reader-icons', 'aria-hidden': 'true' }, sorted.slice(0, 3).map(([id]) =>
      avatar(r.members.get(id)?.avatar!, memberName(r, id), 24, 'reader-av')),
      sorted.length > 3 ? h('span', { class: 'reader-more' }, `+${sorted.length - 3}`) : null),
    h('span', { class: 'reader-list', role: 'tooltip' }, sorted.map(([id, ts]) => h('span', { class: 'reader-person' },
      avatar(r.members.get(id)?.avatar!, memberName(r, id), 24, 'reader-av'),
      h('span', { class: 'reader-name' }, memberName(r, id)), h('time', {}, ts ? seenLabel(ts) : T('Videné'))))));
  el._live = (live) => queueMicrotask(() => {
    if (live.isConnected && live.matches(':hover, :focus-within')) placeReaders({ currentTarget: live });
  });
  return el;
}

/** Loads the archive's receipts for a chat's loaded messages (from `oldest` on): again when older ones are drawn or a
 *  receipt came, a moment later, so the archive has taken it from its own sync. */
export let receiptSeq = 0;
export function receiptLogFor(r: Room, oldest: number) {
  if (r.receiptAsk || !S.token || Date.now() < (r.receiptRetry || 0)) return;
  if (r.receiptSince != null && oldest >= r.receiptSince && !r.receiptStale) return;
  const wait = r.receiptSince != null && r.receiptStale ? 3000 : 0;
  r.receiptAsk = true;
  r.receiptStale = false;
  setTimeout(async () => {
    try {
      const res = await fetch(`/_archive/rooms/${q(r.id)}/receipts?since=${oldest}`, { headers: { Authorization: `Bearer ${S.token}` } });
      if (!res.ok) throw new Error(res.status as unknown as string);
      r.receiptLog = ((await res.json()) as { receipts: Obj[] }).receipts;
      r.receiptSince = oldest;
      receiptSeq++;
      refreshNews('chat');
    } catch { r.receiptRetry = Date.now() + 60e3; }
    r.receiptAsk = false;
  }, wait);
}

export let hoverMsg: string | null = null; // the message whose bar the mouse last opened: a render keeps that one bar
/** The bar sits beside its bubble, always (never over or under it). One that would leave the chat sideways drops its
 *  „Videné…“ (`.macts.tight`); beside a bubble taller than the chat it moves to the part in sight (`.macts.at`).
 *  Measured when the mouse comes (or the keyboard picks), kept by the message's id so a render draws it the same. */
export const actsPlace = new Map<string, { tight?: boolean; top?: number }>();
export function fitActs(row: HTMLElement, id: string) {
  const bar = row.querySelector<HTMLElement>(':scope > .macts');
  const pane = row.closest('.msgs')?.getBoundingClientRect();
  if (!bar || !pane) return;
  bar.classList.remove('tight', 'at');
  bar.style.top = '';
  const place: { tight?: boolean; top?: number } = {};
  let b = bar.getBoundingClientRect();
  if (b.left < pane.left || b.right > pane.right) {
    bar.classList.add('tight');
    place.tight = true;
    b = bar.getBoundingClientRect();
  }
  const r = row.getBoundingClientRect(), tall = bar.offsetHeight;
  if ((b.top < pane.top + 4 || b.bottom > pane.bottom - 4) && r.height > tall) {
    // Its middle, moved into the chat's sight, never past its own row (the mouse's way to it stays on the message).
    const want = Math.min(Math.max(r.height / 2 - tall / 2, pane.top + 4 - r.top), pane.bottom - 4 - tall - r.top);
    place.top = Math.min(Math.max(want, 0), r.height - tall);
    bar.classList.add('at');
    bar.style.top = `${place.top}px`;
  }
  if (place.tight || place.top !== undefined) actsPlace.set(id, place);
  else actsPlace.delete(id);
}
/** The keyboard picked a message (pickAt): its bar is the one shown, also over the mouse's message, until the mouse
 *  really moves (a scroll under a still mouse is no move). app.css reads html[data-msgkeys]. */
export function keysTakeBar() { document.documentElement.dataset.msgkeys = ''; }
let mouseAt = '';
document.addEventListener('mousemove', (e) => {
  const at = `${e.screenX},${e.screenY}`;
  if (at === mouseAt) return;
  mouseAt = at;
  if ('msgkeys' in document.documentElement.dataset) delete document.documentElement.dataset.msgkeys;
}, { capture: true, passive: true });
// Scrolling under a still mouse moves the bar with its message: placed again once a frame.
let refit = 0;
document.addEventListener('scroll', (e) => {
  if (refit || !(e.target instanceof Element) || !e.target.matches('.msgs')) return;
  refit = requestAnimationFrame(() => {
    refit = 0;
    const row = document.querySelector<HTMLElement>('.msgs .mrow:hover');
    if (row && hoverMsg && row.closest<HTMLElement>('[data-event]')?.dataset.event === hoverMsg && row.querySelector(':scope > .macts')) fitActs(row, hoverMsg);
  });
}, true);
/** The bar over a message: quick reactions, another reaction, reply, and for his own edit or delete. */
export function msgActs(r: Room, m: RoomModel, ev: Ev, mine: boolean) {
  // An older message from the archive, or a chat made from mails or the phone: copying, and in an app's chat from the
  // phone or the Discord bot's an answer to one of its messages (beta).
  if (ev.archived || isConnector(r)) return h('div', { class: 'macts', 'data-seq': receiptSeq },
    (r.app !== 'phone' && r.app !== 'discordbot') || ev.archived || mine || contentOf(m, ev).msgtype === 'm.notice' ? null : h('button', {
      class: 'qreply', title: T('Odpovedať (Ctrl+R)'),
      onclick: () => { writeIn(r); S.replyTo = { room: r.id, event: ev.event_id }; S.focusComposer = true; render(); },
    }, icon('undo')),
    h('button', { class: 'qmenu', title: T('Kopírovať a ďalšie'), onclick: (e: MouseEvent) => openMsgMenu(e, r, ev) }, icon('more-horizontal')));
  const seen = mine ? seenOf(r, ev) : [];
  const place = actsPlace.get(ev.event_id);
  return h('div', { class: `macts${place?.tight ? ' tight' : ''}${place?.top !== undefined ? ' at' : ''}`, 'data-seq': receiptSeq, style: place?.top !== undefined ? { top: `${place.top}px` } : null },
    seen.length ? h('span', { class: 'mseen' }, seenView(r, seen, dmPartner(r))) : null,
    quickReacts().map((key) => h('button', { class: `qr${m.ownReacts.has(`${ev.event_id}|${key}`) ? ' me' : ''}`, onclick: () => toggleReact(r, ev, key) }, key)),
    h('button', { class: 'qmore', title: T('Iná reakcia'), onclick: () => openEmoji(r, ev.event_id) }, icon('smile')),
    inDiscordThread(r, ev.event_id) ? null : h('button', {
      class: 'qreply', title: T('Odpovedať (Ctrl+R)'),
      onclick: () => { writeIn(r); S.replyTo = { room: r.id, event: ev.event_id }; S.focusComposer = true; render(); },
    }, icon('undo')),
    shareLink(contentOf(m, ev)) ? h('button', { class: 'qmenu', title: T('Preposlať…'), onclick: () => openForward(shareLink(contentOf(m, ev))!) }, icon('forward'))
      : forwardContent(m, ev) ? h('button', { class: 'qfwd', title: T('Preposlať'), onclick: () => forwardMessage(r, ev) }, icon('forward')) : null,
    contentOf(m, ev).msgtype === 'm.audio' && contentOf(m, ev).url ? h('button', { class: 'qmenu', title: T('Stiahnuť hlasovku'), onclick: () => downloadVoice(r, ev, contentOf(m, ev)) }, icon('download')) : null,
    h('button', { class: 'qmenu', title: !mine ? T('Kopírovať a ďalšie') : canEdit(r, m, ev) || canDelete(r, m, ev) || canForget(r, m, ev) ? T('Kopírovať, upraviť, odstrániť, počkať na odpoveď') : T('Kopírovať, počkať na odpoveď'), onclick: (e: MouseEvent) => openMsgMenu(e, r, ev) }, icon('more-horizontal')));
}

/** The reactions in the hover bar: the ones Karchi uses most, filled up with common ones. */
export let quickMemo: { epoch: number; list: string[] } = { epoch: -1, list: [] };
export function quickReacts() {
  if (quickMemo.epoch === renderEpoch) return quickMemo.list; // every message's hover bar asks during one render
  const used = new Map<string, number>();
  for (const r of S.rooms.values()) {
    if (r.archiveOnly || !isChat(r) || !r.model) continue;
    for (const id of r.model.ownReacts.keys()) { const key = id.slice(id.indexOf('|') + 1); used.set(key, (used.get(key) || 0) + 1); }
  }
  const top = [...used].sort((a, b) => b[1] - a[1]).map(([key]) => key);
  // avoid-ai-design-ignore: I2 — actual reaction values, not decorative interface icons.
  const list = [...new Set([...top, '❤️', '😂', '👍', '😮', '😢', '🙏'])].slice(0, 6);
  quickMemo = { epoch: renderEpoch, list };
  return list;
}

/** Adds Karchi's reaction, or takes it back when he already gave it; shown at once, sent to the chat. */
export async function toggleReact(r: Room, ev: Ev, key: string) {
  const own = roomModel(r).ownReacts.get(`${ev.event_id}|${key}`);
  if (own && !own.startsWith('$')) return; // still being sent
  noteHeldReply(r);
  const txn = `ep${Date.now()}${Math.random().toString(36).slice(2, 8)}`;
  const local = own
    ? { event_id: txn, type: 'm.room.redaction', redacts: own, content: { redacts: own }, sender: S.userId!, origin_server_ts: Date.now() }
    : { event_id: txn, type: 'm.reaction', content: { 'm.relates_to': { rel_type: 'm.annotation', event_id: ev.event_id, key } }, sender: S.userId!, origin_server_ts: Date.now() };
  r.events.set(txn, local);
  r.version++;
  renderOwn();
  try {
    const res = (own
      ? await call('PUT', `/rooms/${q(r.id)}/redact/${q(own)}/${txn}`, {})
      : await call('PUT', `/rooms/${q(r.id)}/send/m.reaction/${txn}`, local.content)) as { event_id?: string };
    if (r.events.has(txn) && res.event_id) { r.events.delete(txn); r.events.set(res.event_id, { ...local, event_id: res.event_id }); }
  } catch {
    r.events.delete(txn);
    alert(own ? T('Reakciu sa nepodarilo zobrať späť.') : T('Reakcia sa neodoslala.'));
  }
  r.version++;
  renderOwn();
}


export const setGal = (v: typeof gal) => (gal = v);

export const setBubbleMemoRoom = (v: typeof bubbleMemoRoom) => (bubbleMemoRoom = v);
