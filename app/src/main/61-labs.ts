import { REPLY_DAYS, asksForReply, estimateImportance, needsNoReply, replyWindow, type Estimate, type Importance } from '../attention.ts';
import { T } from '../i18n.ts';
import { icon } from '../icons.ts';
import type { CallError, Child, Entry, Ev, Obj, Overlay, Room, RoomModel } from '../types.ts';
import { founderCard, founderNote, FOUNDERS } from './72-founders.ts';
import { openThings, thingsSoon, thingsView } from './70-my-things.ts';
import { INVITE, LABS, S, appOf, call, cmdInput, connectorProfile, contentOf, copyUnsure, dayLabel, dmPartner, drawnList, entries, entryAvatar, entryRooms,
  h, hiddenApps, isConnector, isNetGroup, isRedacted, jumpTo, lastFailed, messageSummary, mirrorMark, norm, openOverlay,
  pickResults, plainBody, putAccount, refreshNews, render, renderPanel, resultRow, roomModel, select, shownPart, sk, timeLabel } from './all.ts';

const GROUPS = 'sk.karchi.communities';
const LEVELS = 'sk.karchi.importance';
const SKIP = 'sk.karchi.reply.dismissed';
type Lab = 'communities' | 'importance' | 'replies' | 'things';
const labels = () => ({
  communities: T('Spoločenstvá'), importance: T('Dôležité správy'), replies: T('Bez odpovede'), things: T('Moje veci'),
});
const labs: Lab[] = ['communities', 'importance', 'replies', 'things'];
export const labOn = (id: Lab) => S.account[LABS]?.[id] === true;
const DAYS = [3, REPLY_DAYS, 14];
const replyDays = () => DAYS.find((n) => String(n) === S.account[LABS]?.repliesAfter) ?? REPLY_DAYS;
const daysWord = (n: number) => (n < 5 ? T`${n} dni` : T`${n} dní`);
// Each PUT replaces the whole account-data key. While one is in flight, show
// edits immediately and send only the latest snapshot once it has settled.
const saving = new Map<string, { token: string | null; latest: Obj }>();
export function save(key: string, value: Obj) {
  const active = saving.get(key);
  if (active && active.token === S.token) {
    S.account[key] = active.latest = value;
  } else {
    const state = { token: S.token, latest: value };
    saving.set(key, state);
    void flush(key, state);
  }
  render();
}
async function flush(key: string, state: { token: string | null; latest: Obj }) {
  let confirmed = S.account[key];
  while (S.token === state.token && saving.get(key) === state) {
    const sent = state.latest;
    try {
      await putAccount(key, sent);
      confirmed = sent;
    } catch {
      if (S.token === state.token && S.account[key] === sent) {
        S.account[key] = confirmed;
        render();
        alert(T('Zmena sa neuložila.'));
      }
    }
    if (state.latest === sent) break;
  }
  if (saving.get(key) === state) saving.delete(key);
}
export const saveLab = (id: string, value: boolean | string | undefined) => save(LABS, { ...S.account[LABS], [id]: value });

export function attentionSettings() {
  const notes = {
    communities: T('Zaraď ľudí do vlastných spoločenstiev. Nájdeš ich pod zoznamom chatov alebo cez Ctrl+J.'),
    importance: T('Weft odhadne dôležitosť správy. Pravým klikom na správu ju zmeníš. Dôležité správy nájdeš pod chatmi.'),
    replies: T('Keď otázka alebo prosba v osobnom chate ostane po prečítaní dlho bez odpovede, navrhne, komu odpísať alebo sa pripomenúť. Nič neodošle.'),
    things: T('Videá, odkazy a poznámky z chatu so sebou a z nástenky zoradí podľa témy. Otvoríš ich pod kalendárom alebo cez Ctrl+J.'),
  };
  return sk.section(T('Ľudia a správy'), ...labs.flatMap((id) => [sk.toggle({
    label: labels()[id], note: notes[id], on: labOn(id), input: { 'data-root': 'labs:' + id },
    change: (on) => saveLab(id, on || undefined),
  }), id === 'replies' && labOn(id) ? sk.choice({ label: T('Bez odpovede ukázať po'), value: String(replyDays()), options: DAYS.map((n): [string, string] => [String(n), daysWord(n)]),
    change: (n) => saveLab('repliesAfter', n === String(REPLY_DAYS) ? undefined : n) }) : null]));
}
const openLab = (lab: Lab, extra: Obj = {}) => { openOverlay('labs', { lab, ...extra }); if (lab === 'things') openThings(); };
export const openMyThings = () => openLab('things');
export const labTools = () => labs.filter(labOn).map((id) => [labels()[id], 'labs', '', () => openLab(id)]);

/** `entry`: whose picture stands before it; `pic`: another one. */
export type Row = { title: string; note?: string; tag?: string; run: () => void; entry?: Entry; pic?: Child; action?: string; act?: () => void };
/** A long list gives its rows as functions: only those shown are built. */
export function picker(o: Overlay, title: string, hint: string, rows: (Row | (() => Row))[], empty: string, foot = '') {
  const list = shownPart(o, rows, 30).map((row) => (typeof row === 'function' ? row() : row));
  o.flat = list.map((row) => row.run);
  if (o.index! >= list.length) o.index = 0;
  return [
    h('div', { class: 'rsec' }, title), cmdInput(o, hint),
    pickResults(o, list.length ? list.map((row, i) => h('div', { class: 'rrow' },
      resultRow(o, row, i, [
        row.entry ? entryAvatar(row.entry) : row.pic || null,
        h('div', { class: 'rmeta' }, h('b', { title: row.title }, row.title), row.note ? h('small', {}, row.note) : null),
        row.tag ? h('kbd', {}, row.tag) : null,
      ]), row.act ? h('button', { class: 'linkbtn rlink', onclick: row.act, 'aria-label': row.action + ' · ' + row.title }, row.action) : null))
      : h('div', { class: 'empty' }, empty)),
    foot ? h('div', { class: 'rnote dim' }, foot) : null,
  ];
}
export const lookFor = (o: Overlay) => {
  const words = norm(o.query).split(/\s+/).filter(Boolean);
  return (text: string) => {
    if (!words.length) return true;
    const plain = norm(text);
    return words.every((word) => plain.includes(word));
  };
};
const peopleOfEntry = (e: Entry) => {
  const rooms = entryRooms(e);
  return rooms.some((r) => r.archiveOnly || isConnector(r) || isNetGroup(r)) ? [] : rooms.map((r) => dmPartner(r)![0]);
};
/** Whom a community can hold, by the id it is kept under. A person of Co-Founder Matching is kept by their chat: a
 *  connector makes it from mails, its members are the platform's own account with or without the person's. */
const membersOf = (e: Entry) => {
  const founders = entryRooms(e).filter((r) => r.app === 'cofounder' && (connectorProfile(r) || r.state.has(`${INVITE}|`)));
  return founders.length ? founders.map((r) => r.id) : peopleOfEntry(e);
};
export const canCategorize = (e: Entry) => labOn('communities') && membersOf(e).length > 0;
export const editCommunities = (e: Entry) => openLab('communities', { key: e.key });
const groupsOf = (id: string) => {
  const groups = S.account[GROUPS]?.[id];
  return Array.isArray(groups) ? groups.filter((x): x is string => typeof x === 'string') : [];
};
const allGroups = () => [...new Set(Object.keys(S.account[GROUPS] || {}).flatMap(groupsOf))].sort((a, b) => a.localeCompare(b));
function communities(o: Overlay, chats: Entry[]) {
  const matches = lookFor(o);
  const edit = o.key && chats.find((e) => e.key === o.key);
  if (edit) {
    const ids = membersOf(edit);
    if (!ids.length) return unavailable();
    const own = new Set(ids.flatMap(groupsOf));
    const groups = [FOUNDERS, ...allGroups().filter((g) => g !== FOUNDERS)];
    const name = o.query!.trim().replace(/\s+/g, ' ');
    const exact = groups.find((g) => norm(g) === norm(name));
    const choices = groups.filter((g) => g !== exact && matches(g));
    if (exact) choices.unshift(exact);
    else if (name.length <= 48 && name) choices.unshift(name);
    const toggle = (group: string) => {
      const next = { ...S.account[GROUPS] };
      for (const id of ids) {
        const tags = new Set(groupsOf(id));
        if (own.has(group)) tags.delete(group); else tags.add(group);
        if (tags.size) next[id] = [...tags]; else delete next[id];
      }
      o.query = ''; o.index = 0;
      save(GROUPS, next);
    };
    const [head, input, list, foot] = picker(o, edit.title, T('Názov spoločenstva'), choices.map((g) => ({
      title: g, tag: own.has(g) ? T('Odobrať') : T('Pridať'), run: () => toggle(g),
    })), name.length > 48 ? T('Najviac 48 znakov.') : T('Napíš názov a stlač Enter.'), T('Enter pridá alebo odoberie spoločenstvo. Esc zavrie zoznam.'));
    return [head, input, own.has(FOUNDERS) ? founderCard(o, ids) : null, list, foot];
  }
  const rows: Row[] = [], count = new Map<string, number>();
  const only = allGroups().find((g) => g === o.community); // the picked one, while anyone is in it
  for (const e of chats) {
    const ids = membersOf(e);
    if (!ids.length) continue;
    const own = [...new Set(ids.flatMap(groupsOf))];
    for (const g of own) count.set(g, (count.get(g) || 0) + 1);
    if (only && !own.includes(only)) continue;
    const tags = [...own, own.includes(FOUNDERS) ? founderNote(ids) : ''].filter(Boolean).join(' · ');
    const net = entryRooms(e).map((r) => appOf(r.app)?.name).filter(Boolean).join(' / ');
    if (matches(e.title + ' ' + tags + ' ' + net)) rows.push({ title: e.title, entry: e, note: tags || T('Bez spoločenstva'), tag: net,
      run: () => { S.overlay = null; select(e.key); }, action: T('Upraviť'), act: () => editCommunities(e) });
  }
  const [head, input, ...rest] = picker(o, labels().communities, T('Meno alebo spoločenstvo'), rows, T('Nenašiel sa žiadny človek.'));
  const chip = (g: string | undefined, text: string) => h('button', { type: 'button', class: `chip${only === g ? ' on' : ''}`, 'aria-pressed': String(only === g),
    'data-key': `community:${g || ''}`, onclick: () => { o.community = g; o.index = 0; o.shown = 0; renderPanel(); } }, text);
  return [head, input, count.size ? h('div', { class: 'chips' }, chip(undefined, T('Všetci')),
    allGroups().filter((g) => count.has(g)).map((g) => chip(g, `${g} ${count.get(g)}`))) : null, ...rest];
}

const levels: Importance[] = ['high', 'normal', 'low'];
const levelName = (level: Importance) => ({ high: T('Dôležitá'), normal: T('Bežná'), low: T('Nízka') })[level];
const reason = (why: Estimate['reason']) => ({
  urgent: T('Naliehavé slová'), deadline: T('Otázka alebo prosba s termínom'), ack: T('Krátke potvrdenie'), other: T('Bez známok naliehavosti'),
})[why];
const manual = (id: string) => {
  const level = S.account[LEVELS]?.[id] as Importance;
  return levels.includes(level) ? level : undefined;
};
export const importanceKey = (id: string) => labOn('importance') ? manual(id) || 'auto' : '';
export const canRate = (m: RoomModel, ev: Ev) => labOn('importance') && !ev.pending && !ev.waiting && !ev.failed && !isRedacted(m, ev);
export const editImportance = (r: Room, ev: Ev) => openLab('importance', { room: r.id, event: ev.event_id });
function estimate(m: RoomModel, ev: Ev) {
  const c = contentOf(m, ev);
  return estimateImportance(c.msgtype === 'm.text' ? plainBody(c) : '');
}
export function importanceMark(r: Room, m: RoomModel, ev: Ev) {
  if (!canRate(m, ev)) return null;
  const chosen = manual(ev.event_id), guess = !chosen && estimate(m, ev);
  if (guess && guess.level === 'normal') return null;
  return h('button', { class: 'linkbtn mthread', style: { color: 'inherit' }, title: guess ? reason(guess.reason) : T('Zmeniť dôležitosť'),
    onclick: () => editImportance(r, ev) }, guess ? T`Odhad · ${levelName(guess.level)}` : levelName(chosen!));
}
function importance(o: Overlay) {
  const r = S.rooms.get(o.room!), m = r && roomModel(r), ev = m?.byId.get(o.event!);
  if (!r || !m || !ev || !canRate(m, ev)) return unavailable();
  const guess = estimate(m, ev), current = manual(ev.event_id);
  const rows = [...levels, undefined].map((level) => ({
    title: level ? levelName(level) : T`Odhad · ${levelName(guess.level)}`,
    note: level ? '' : reason(guess.reason), tag: level === current ? T('Vybrané') : '',
    run: () => {
      const next = { ...S.account[LEVELS] };
      if (level) next[ev.event_id] = level; else delete next[ev.event_id];
      S.overlay = null;
      save(LEVELS, next);
    },
  }));
  return picker(o, T('Dôležitosť správy'), T('Vyber dôležitosť'), rows.filter((x) => lookFor(o)(x.title)), T('Žiadna zhoda.'), messageSummary(m, ev).slice(0, 160));
}
export function openMessage(r: Room, ev: Ev) {
  S.overlay = null;
  select(r.id);
  jumpTo(r, ev.event_id);
}
const stamp = (ts: number) => dayLabel(ts) + ' ' + timeLabel(ts);
const importantCache = new WeakMap<RoomModel, { choices?: Obj; events: Ev[] }>();
function important(o: Overlay, chats: Entry[]) {
  const rows: (Row & { at: number })[] = [], matches = lookFor(o);
  for (const e of chats) for (const r of entryRooms(e)) {
    const m = roomModel(r), choices = S.account[LEVELS];
    let hits = importantCache.get(m);
    if (!hits || hits.choices !== choices) {
      hits = { choices, events: m.messages.filter((ev) => canRate(m, ev) && (manual(ev.event_id) || estimate(m, ev).level) === 'high') };
      importantCache.set(m, hits);
    }
    for (const ev of hits.events) {
      const text = messageSummary(m, ev);
      if (matches(e.title + ' ' + text)) rows.push({ title: e.title, entry: e, at: ev.origin_server_ts,
        note: text.slice(0, 160), tag: stamp(ev.origin_server_ts), run: () => openMessage(r, ev), action: T('Zmeniť'), act: () => editImportance(r, ev) });
    }
  }
  return picker(o, labels().importance, T('Meno alebo text správy'), rows.sort((a, b) => b.at - a.at), T('Žiadne dôležité správy.'),
    T('Len načítané správy. Pravým klikom na správu zmeníš jej dôležitosť.'));
}

// The rule in attention.ts knows question marks and the usual words. A message it lets go is asked about once: the
// calendar judge's model on asus (server/when, POST /_when/reply) says whether its sender waits for an answer. One at a time; with
// no answer from it (down, not offered) the rule alone decides for ten minutes.
const waits = new Map<string, boolean | undefined>(); // text -> its word, undefined while asked
const waitQueue: string[] = [];
let waitBusy = false, waitDownUntil = 0;
function waitsForReply(text: string) {
  if (!text.trim() || S.offline || Date.now() < waitDownUntil) return waits.get(text) === true;
  if (!waits.has(text)) {
    waits.set(text, undefined);
    waitQueue.push(text);
    queueMicrotask(askWaits);
  }
  return waits.get(text) === true;
}
async function askWaits() {
  if (waitBusy) return;
  waitBusy = true;
  let found = false;
  while (waitQueue.length && labOn('replies')) {
    const text = waitQueue.shift()!;
    try {
      const said = await call<{ reply: boolean }>('POST', '/reply', { text: [...text].slice(0, 500).join('') }, '/_when', AbortSignal.timeout(30e3));
      if (typeof said.reply !== 'boolean') throw new Error('no answer'); // a body cut short reads as {}
      waits.set(text, said.reply);
      found ||= said.reply;
    } catch (e) {
      waitDownUntil = Date.now() + ((e as CallError).status === 503 ? 60e3 : 10 * 60e3);
      for (const t of [text, ...waitQueue.splice(0)]) waits.delete(t);
    }
  }
  for (const t of waitQueue.splice(0)) waits.delete(t); // switched off meanwhile
  waitBusy = false;
  if (found) refreshNews('list');
}

type Suggestion = { e: Entry; r: Room; ev: Ev; mine: boolean; read: number; hidden: boolean; guess: boolean };
let wake: ReturnType<typeof setTimeout> | undefined, wakeAt = Infinity;
// One candidate per person, after merging the networks. Never infer a read from
// unread counts, delivery, a reaction, or merely opening a chat.
function suggestions(chats: Entry[]) {
  const now = Date.now(), days = replyDays(), list: Suggestion[] = [];
  let next = Infinity;
  if (labOn('replies') && !copyUnsure()) for (const e of chats) {
    const ev = e.lastMsg, r = e.lastRoom || e.room;
    if (!ev || !r || e.archived || e.low || e.unread || ev.type !== 'm.room.message' || ev.pending || ev.waiting || ev.archived ||
      now - ev.origin_server_ts > 30 * 864e5 || mirrorMark(ev)) continue;
    const mine = ev.sender === S.userId;
    const reader = mine ? dmPartner(r)?.[0] : S.userId;
    if (!reader) continue;
    const receipt = r.receipts.get(reader), read = r.receiptAt.get(reader);
    if (!read || !receipt || !peopleOfEntry(e).length || (!mine && ev.sender !== dmPartner(r)?.[0])) continue;
    const m = roomModel(r), edit = m.edits.get(ev.event_id);
    if ((receipt !== ev.event_id && receipt !== edit?.event_id) || isRedacted(m, ev) || m.messages.at(-1) !== ev ||
      lastFailed(e) || entryRooms(e).some((part) => roomModel(part).held)) continue;
    if ([...(m.reactions.get(ev.event_id)?.values() || [])].some((users) => users.includes(reader))) continue;
    const timing = replyWindow(edit?.origin_server_ts || ev.origin_server_ts, read, now, days);
    if (!timing) continue;
    next = Math.min(next, timing.next);
    if (!timing.due) continue; // the model is asked only about what is to be shown
    const content = contentOf(m, ev);
    if (content.msgtype !== 'm.text') continue;
    const body = plainBody(content), guess = !asksForReply(body), hidden = S.account[SKIP]?.[r.id] === ev.event_id;
    if (guess && !hidden && (needsNoReply(body) || !waitsForReply(body))) continue; // a hidden one was suggested before
    list.push({ e, r, ev, mine, read, hidden, guess });
  }
  if (next !== wakeAt) {
    clearTimeout(wake);
    wakeAt = next;
    if (next === Infinity) wake = undefined; else wake = setTimeout(() => { wakeAt = Infinity; if (S.view === 'main') render(); }, Math.min(next - now + 1, 864e5)); // setTimeout takes 24 days at most
  }
  return list;
}
function replies(o: Overlay, chats: Entry[]) {
  const all = suggestions(chats), matches = lookFor(o);
  const rows: Row[] = [];
  for (const { e, r, ev, mine, read, hidden, guess } of all) {
    const text = messageSummary(roomModel(r), ev);
    if (hidden !== !!o.hidden || !matches(e.title + ' ' + text)) continue;
    rows.push({ title: e.title + ' · ' + (mine ? T('Pripomenúť sa?') : T('Odpísať?')), entry: e,
      note: (mine ? T('Ty') + ' · ' : '') + text.slice(0, 130) + ' · ' + (mine ? T`Druhá strana prečítala ${stamp(read)}` : T`Prečítal si ${stamp(read)}`),
      tag: guess ? T('Odhad') : '', run: () => openMessage(r, ev), action: hidden ? T('Obnoviť') : T('Skryť'),
      act: () => {
        const next = { ...S.account[SKIP] };
        if (hidden) delete next[r.id]; else next[r.id] = ev.event_id;
        if (hidden && all.filter((x) => x.hidden).length === 1) o.hidden = false;
        save(SKIP, next);
      } });
  }
  const view = picker(o, o.hidden ? T('Skryté návrhy') : labels().replies, T('Meno alebo text správy'), rows,
    T('Žiadne návrhy.'), T`Prečítané otázky a prosby, ktoré sú bez odpovede ${daysWord(replyDays())} a viac, najviac mesiac staré. Nič sa neodošle.`);
  if (o.hidden || all.some((x) => x.hidden)) view.push(h('button', { class: 'ghost', onclick: () => {
    o.hidden = !o.hidden; o.query = ''; o.index = 0; renderPanel();
  } }, o.hidden ? T('Späť na návrhy') : T('Skryté návrhy')));
  return view;
}
export const unavailable = () => h('div', { class: 'empty' }, T('Táto možnosť už nie je dostupná.'));
export function labView(o: Overlay) {
  const id = o.lab as Lab;
  if (!labOn(id)) return unavailable();
  if (id === 'things') return thingsView(o);
  if (id === 'importance' && o.event) return importance(o);
  const hidden = hiddenApps(), chats = (drawnList() || entries()).filter((e) => e.kind === 'room' && !hidden.has(e.app!));
  return id === 'communities' ? communities(o, chats) : id === 'replies' ? replies(o, chats) : important(o, chats);
}
export function labLinks(chats: Entry[]) {
  thingsSoon();
  const enabled = labs.filter((id) => id !== 'things' && labOn(id)); // „Moje veci“ are opened under the calendar (homeView)
  if (!enabled.length && !wake) return null;
  const count = suggestions(chats).filter((x) => !x.hidden).length;
  return enabled.map((id) => h('button', { class: 'sidesec', 'data-key': 'lab:' + id, onclick: () => openLab(id) },
    h('b', {}, labels()[id]), id === 'replies' ? h('span', { class: 'n' }, String(count)) : null,
    h('span', { class: 'chev' }, icon('chevron-right'))));
}
