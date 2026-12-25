import { classify, siteName } from '../links.ts';
import { thingOf, type Thing } from '../things.ts';
import { T } from '../i18n.ts';
import { icon } from '../icons.ts';
import type { BoardItem } from '../board.ts';
import type { CallError, Ev, Obj, Overlay, Room } from '../types.ts';
import { labOn, openMessage, picker, save, lookFor, unavailable, type Row } from './61-labs.ts';
import { S, board, call, contentOf, dayLabel, h, historyPage, isRedacted, keptReaches, loadRoomHistory, notOffered, plainBody, renderPanel, roomModel, toggleBoard } from './all.ts';
// ------------------------------------------------------------------ „Moje veci“ (Labs): what Karchi sends to themselves, by topic

/* Karchi's own chats (a bridge's chat with themselves) of the last 30 days and the board of the desktop app. The links'
 * topics come from a model on asus (server/things), a few seconds each; which topic a thing has can be changed by hand
 * (account data, every device). Nothing is sent, moved or deleted. */
const PLACED = 'sk.karchi.things'; // key of a thing -> the topic picked by hand
const DAYS = 30;
const TOPICS = ['ai', 'app', 'firma', 'predaj', 'rast', 'ine', 'none'] as const;
type Topic = (typeof TOPICS)[number];
type Shelf = Topic | 'notes' | 'files';
type Item = Thing & { key: string; at: number; site?: string; from: { r: Room; ev: Ev } | { board: BoardItem } };
const NAMES: Record<Shelf, string> = {
  ai: 'AI', app: T('Appky a technika'), firma: T('Firma a startup'), predaj: 'Marketing', rast: T('Učenie'), ine: T('Iné'), none: T('Nezaradené'),
  notes: T('Poznámky'), files: T('Fotky a súbory'),
};
const shelfName = (id: Shelf) => NAMES[id];

/** A bridge's chat with oneself: its id on the network is the account's own. */
export const isOwnChat = (r: Room) => {
  for (const [key, c] of r.state) if (key.startsWith('m.bridge|') && c.channel?.id && c.channel.id === c.channel['fi.mau.receiver']) return true;
  return false;
};
const ownChats = () => [...S.rooms.values()].filter((r) => !r.archiveOnly && isOwnChat(r));
const since = () => Date.now() - DAYS * 864e5;

const listed = new WeakMap<Room, { version: number; day: number; items: Item[] }>();
function ofChat(r: Room): Item[] {
  const day = Math.floor(Date.now() / 36e5), hit = listed.get(r); // an hour's list: what turns 30 days old leaves it
  if (hit && hit.version === r.version && hit.day === day) return hit.items;
  const m = roomModel(r), from = since(), items: Item[] = [];
  for (const ev of m.messages) {
    if (ev.origin_server_ts < from || isRedacted(m, ev) || ev.type !== 'm.room.message') continue;
    const c = contentOf(m, ev), t = thingOf(c, plainBody(c));
    if (t) items.push({ ...t, key: ev.event_id, at: ev.origin_server_ts, from: { r, ev } });
  }
  listed.set(r, { version: r.version, day, items });
  return items;
}
function things(): Item[] {
  const out = ownChats().flatMap(ofChat);
  if (board.available) for (const it of board.items()) {
    if (it.priamo) continue; // that went to someone else
    const t = it.text != null ? thingOf({ msgtype: 'm.text' }, it.text) : { kind: 'file' as const, url: '', text: (it.files || []).map((f) => f.name).join(', '), own: '' };
    if (t) out.push({ ...t, key: `board:${it.id}`, at: it.at, from: { board: it } });
  }
  return out.sort((a, b) => b.at - a.at);
}

// url -> its topic from asus; kept for this window, asus answers again at once for what it has sorted.
const sorted = new Map<string, { group: Topic; title: string }>();
let waiting = 0, asking = false, absent = false, askNext = 0, pace = 4000; // pace: how long until the next asking while some wait
let timer: ReturnType<typeof setTimeout> | undefined;

/** The own chats back to 30 days, page by page, from the homeserver alone: past its oldest message a page would have the
 *  archive ask the bridge, and so the network, for more, which only a person scrolling there may do. */
async function fill() {
  for (const r of ownChats()) {
    for (let page = 0; page < 40 && r.prevBatch && !r.matrixDone; page++) {
      const first = roomModel(r).messages[0], from = r.prevBatch;
      if (first && first.origin_server_ts < since()) break;
      await (r.loading || keptReaches(r) ? loadRoomHistory(r) : historyPage(r, true)); // big pages that draw nothing
      if (roomModel(r).messages[0] === first && r.prevBatch === from) break;
    }
  }
}
let openedMeanwhile = false;
/** `whole`: the list was opened, so the older messages of the thirty days are read first. */
async function ask(whole = false) {
  if (asking) { openedMeanwhile ||= whole; return; }
  if (S.offline || !labOn('things')) return;
  asking = true;
  try {
    if (whole) await fill();
    const links = new Map(things().filter((t) => t.url && !sorted.has(t.url)).map((t) => [t.url, { url: t.url, text: t.text }]));
    if (links.size && !absent) {
      const { sorted: now, waiting: left } = await call<{ sorted?: Record<string, { group: Topic; title: string }>; waiting?: number }>('POST', '/sort', { links: [...links.values()].slice(0, 500) }, '/_things', AbortSignal.timeout(30e3));
      const had = sorted.size;
      for (const [url, one] of Object.entries(now || {})) if (TOPICS.includes(one.group)) sorted.set(url, one);
      pace = sorted.size > had ? 4000 : Math.min(30e3, pace * 2);
      waiting = left || 0;
    } else waiting = 0;
  } catch (e) {
    waiting = 0;
    if (notOffered((e as CallError).status)) absent = true; // only the owner's asus sorts: others see their things by kind
  }
  asking = false;
  if (openedMeanwhile) { openedMeanwhile = false; return void ask(true); }
  if (S.overlay?.kind === 'labs' && S.overlay.lab === 'things') renderPanel(); // nothing else shows them
}
/** What came since is sorted before the list is opened: asked after the start and then every ten minutes, only about the
 *  messages Weft already has. The older ones are read when the list opens. */
export function thingsSoon() {
  if (!labOn('things') || Date.now() < askNext) return;
  askNext = Date.now() + 6e5;
  setTimeout(() => void ask(), 10e3); // the start has enough to do
}

const placed = (key: string) => {
  const topic = S.account[PLACED]?.[key] as Topic;
  return TOPICS.includes(topic) ? topic : undefined;
};
const topicOf = (t: Item): Topic => placed(t.key) || sorted.get(t.url)?.group || 'none';
/** A link beside Karchi's own words stands under its topic and among the notes: the words are often what to do with it. */
const shelves = (t: Item): Shelf[] => (t.kind === 'file' ? (t.own ? ['files', 'notes'] : ['files']) : t.kind === 'note' ? ['notes'] : t.own ? [topicOf(t), 'notes'] : [topicOf(t)]);

/** What it is, not whose chat it came by: a list of things, not of messages. */
const kindIcon = (t: Item) => (t.kind === 'file' ? 'file' : t.kind === 'note' ? 'clipboard-note' : ['reel', 'video', 'short'].includes(classify(t.url)[1]) ? 'video' : 'link');
function whence(t: Item) {
  t.site ??= t.kind === 'link' ? `${siteName(t.url)}${classify(t.url)[1] === 'reel' ? ' reel' : ''}` : '';
  return ['board' in t.from ? T('Nástenka') : '', t.site].filter(Boolean).join(' · ');
}
function openThing(t: Item) {
  if ('ev' in t.from) return openMessage(t.from.r, t.from.ev);
  S.overlay = null;
  if (S.panel !== 'board') toggleBoard();
  board.pick(t.from.board.id);
}

export function thingsView(o: Overlay) {
  const all = things(), matches = lookFor(o);
  if (o.thing) {
    const t = all.find((x) => x.key === o.thing);
    if (!t) return unavailable();
    const back = () => { o.thing = undefined; o.query = ''; o.index = 0; };
    const guess = sorted.get(t.url)?.group;
    const rows: Row[] = TOPICS.map((id) => ({
      title: shelfName(id), note: id === guess ? T('Odhad') : '', tag: id === topicOf(t) ? T('Vybrané') : '',
      run: () => {
        const next: Obj = { ...S.account[PLACED] };
        if (id === guess) delete next[t.key]; else next[t.key] = id;
        back();
        save(PLACED, next);
      },
    }));
    const view = picker(o, T('Kam to patrí'), T('Vyber tému'), rows.filter((x) => matches(x.title)), T('Žiadna zhoda.'), titleOf(t).slice(0, 160));
    return [...view, h('button', { class: 'ghost', onclick: () => { back(); renderPanel(); } }, T('Späť na moje veci'))];
  }
  if (waiting && !timer) timer = setTimeout(() => { timer = undefined; if (S.overlay === o) void ask(); }, pace);
  const count = new Map<Shelf, number>();
  for (const t of all) for (const s of shelves(t)) count.set(s, (count.get(s) || 0) + 1);
  const shelf = o.shelf as Shelf | undefined;
  const chip = (id: Shelf | undefined, name: string, n: number) => h('button', {
    class: `chip${shelf === id ? ' on' : ''}`, type: 'button', 'aria-pressed': String(shelf === id), 'data-key': `shelf:${id || 'all'}`,
    onclick: () => { o.shelf = id; o.index = 0; o.shown = 0; renderPanel(); },
  }, `${name} ${n}`);
  const noteOf = (t: Item) => {
    const beside = t.own && t.kind !== 'note' ? sorted.get(t.url)?.title || t.text : '';
    return [dayLabel(t.at), t.kind === 'link' ? shelfName(topicOf(t)) : '', whence(t), beside.slice(0, 110)].filter(Boolean).join(' · ');
  };
  const asked = !!o.query?.trim();
  const rows = all.filter((t) => (!shelf || shelves(t).includes(shelf)) && (!asked || matches([titleOf(t), noteOf(t), t.url, t.text].join(' ')))).map((t) => (): Row => ({
    title: titleOf(t), note: noteOf(t), run: () => openThing(t),
    pic: h('div', { class: 'thingpic' }, icon(kindIcon(t))),
    ...(t.kind === 'link' ? { action: T('Presunúť'), act: () => { o.thing = t.key; o.query = ''; o.index = 0; renderPanel(); } } : {}),
  }));
  const foot = absent ? T('Posledných 30 dní.') : waiting ? T`Ešte sa zaraďuje: ${waiting}. Môžeš to zavrieť, pokračuje to samo.` : T('Posledných 30 dní. Tému odhadol model na tvojom serveri; Presunúť ju zmení.');
  const [head, input, ...rest] = picker(o, T('Moje veci'), T('Hľadať v mojich veciach'), rows, all.length ? T('Žiadna zhoda.') : T('Zatiaľ nič. Ukáže sa tu, čo si pošleš do chatu so sebou alebo na nástenku.'), foot);
  return [head, input, h('div', { class: 'chips' }, chip(undefined, T('Všetko'), all.length),
    ...([...TOPICS, 'notes', 'files'] as Shelf[]).filter((id) => count.has(id) || shelf === id).map((id) => chip(id, shelfName(id), count.get(id) || 0))), ...rest];
}
const titleOf = (t: Item) => (t.own || sorted.get(t.url)?.title || t.text || whence(t) || T('Súbor')).slice(0, 200);
export const openThings = () => { askNext = Date.now() + 6e5; pace = 4000; void ask(true); };
export const thingsNote = () => T('Videá, odkazy a poznámky z chatu so sebou a z nástenky zoradí podľa témy. Otvoríš ich pod kalendárom alebo cez Ctrl+J.');
