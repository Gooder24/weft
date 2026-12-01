import { BROADCAST, NAMES, BC_APPS, guessGreeting, dayCounts, BC_DAY, laterItemsOf, addOnce, batchOf, guessRsvp, personalText } from '../broadcast.ts';
import type { Broadcast } from '../broadcast.ts';
import type { Content, Entry, Ev, Overlay, Room } from '../types.ts';
import { T } from '../i18n.ts';
import { icon } from '../icons.ts';
import { LATER, S, appOf, avatar, call, closeOverlay, contentOf, dmPartner, entries, fileContent, fileSize, groupOf, groupRooms, h, highlighted, isBot, isDirect, isHeld, isRedacted, laterItems, liveChat, mergeData, mergeKey, norm, offered, openOverlay, plainBody, putAccount, q, render, roomAvatar, roomCut, roomModel, saveLater, select, talkOf, timeLabel, viaRoom } from './all.ts';
import type { LaterItem } from './all.ts';
// ------------------------------------------------------------------ Rozoslať (beta): one message, each in their own chat

// Four steps in one overlay, as docs/navrhy/2026-11-rozoslat/ukazka.html: Komu (people and saved lists), Správa (one
// template, files uploaded once), Náhľad (every message whole, greetings, a network, an extra sentence) and Rozoslané
// (what went, who answered and how). Confirming hands every message to the send-later service (broadcast.js), which
// paces them; Settings → Správy switches the beta on for every device, and until then Rozoslať shows nowhere.
/** A person of Rozoslať's list: their chats (several for a merged chat) and when they last wrote. */
export type BcPerson = { key: string; name: string; rooms: Room[]; last?: number; gone?: boolean };
/** A saved list of people (sk.karchi.broadcast `lists`). */
export type BcList = { id: string; name: string; people: { key: string; name: string }[] };
export type BcRsvp = 'ano' | 'nie' | 'mozno';
/** One person of a broadcast: where the message goes and how it reads, and once it went what became of it. */
export type BcTo = {
  key: string; name: string; room: string; net: string; greeting: string; extra?: string; guessed?: boolean;
  at?: number; gap?: number; sent?: number; failed?: number; error?: string; event?: string; stopped?: number; rsvp?: BcRsvp;
};
/** A broadcast as sk.karchi.broadcast keeps it: a draft, or sent (its messages are send-later items until they go). */
export type BcItem = { id: string; title: string; text: string; files: Content[]; state: 'draft' | 'sent'; at: number; stopped?: number; to: BcTo[] };
/** sk.karchi.broadcast: the beta switch, the saved lists and the newest broadcasts. */
export type BcData = { beta?: boolean; lists?: BcList[]; items?: BcItem[] };
/** The Rozoslať overlay (bcFresh): its steps, the people picked, the message and the people it goes to. */
export type BcOverlay = Overlay & {
  step: number; id: string; picked: string[]; names: Record<string, string>; tpl: string; files: (File | Content)[];
  to: BcTo[]; psel: number; query: string; index: number; people: BcPerson[] | null; busy?: string | null; sent?: boolean;
};
/** What became of one person's message (bcStatus). */
export type BcStatus = { state: 'sent' | 'wait' | 'failed' | 'stopped'; at?: number; event?: string; error?: string; answer?: string; rsvp?: BcRsvp; held?: boolean };

export const bcData = (): BcData => (S.account[BROADCAST] as BcData | undefined) || {};
export const bcBeta = () => !!bcData().beta && offered.later(); // it sends through the send-later service
export const bcNames = (): Record<string, string> => (S.account[NAMES] as Record<string, string> | undefined) || {};
export let bcSaving = Promise.resolve();
/** Changes sk.karchi.broadcast as it is on the server now (another device may have changed it meanwhile). */
export function saveBroadcast(change: (d: BcData) => BcData) {
  bcSaving = bcSaving.then(async () => {
    const now: BcData = await call<BcData>('GET', `/user/${q(S.userId!)}/account_data/${BROADCAST}`).catch((err) => (err.status === 404 ? {} : Promise.reject(err)));
    const next = change(now);
    if (next !== now) await putAccount(BROADCAST, next);
    render();
  }).catch(() => alert(T('Rozoslanie sa neuložilo.')));
  return bcSaving;
}
/** `item` in the list in place of the one with its id; a broadcast already sent stays as it is (another device). */
export const bcUpsert = (items: BcItem[] = [], item: BcItem): BcItem[] => {
  const was = items.find((x) => x.id === item.id);
  if (was?.state === 'sent') return items;
  // The newest 30 are kept: older ones have nothing left to show (send-later forgets after a week).
  return [item, ...items.filter((x) => x.id !== item.id)].sort((a, b) => b.at - a.at).slice(0, 30);
};

/** Everyone Rozoslať can write to: a one-to-one chat on its networks, a merged chat as one person with those of its
 *  chats, the latest first. */
export function bcPeople() {
  const out: BcPerson[] = [];
  for (const e of entries()) {
    if (e.kind !== 'room') continue;
    const rooms = (e.rooms || [e.room!]).filter((r: Room) => liveChat(r) && BC_APPS.includes(r.app!) && dmPartner(r) && isDirect(r));
    if (rooms.length) out.push({ key: e.merged ? e.key : dmPartner(rooms[0]!)![0], name: e.title, rooms, last: e.last || 0 });
  }
  return out.sort((a, b) => b.last! - a.last!);
}
export const bcRoomOf = (p: BcPerson): Room => (p.rooms.length > 1 ? viaRoom(groupOf(p.rooms[0]!.id)!, p.rooms) || p.rooms[0]! : p.rooms[0]!);
/** The key of an inbox entry's person, when Rozoslať can write to them. */
export function bcKeyOf(e: Pick<Entry, 'kind' | 'key' | 'merged' | 'room' | 'rooms'> | null | undefined) {
  if (e?.kind !== 'room') return null;
  const room = (e.rooms || [e.room!]).find((r: Room) => liveChat(r) && BC_APPS.includes(r.app!) && dmPartner(r) && isDirect(r));
  return room ? (e.merged ? e.key : dmPartner(room)![0]) : null;
}
export const bcTitle = (text: string) => (String(text).split('\n').map((l) => l.replace(/\{oslovenie\}|\{meno\}/g, '').trim()).find(Boolean) || '').slice(0, 48) || T('bez textu');

export const bcFresh = () => ({ kind: 'broadcast', step: 1, id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6), picked: [], names: {}, tpl: '{oslovenie}\n\n', files: [], to: [], psel: 0 });
export let bcOpen: BcOverlay | null = null; // this window's unsent broadcast: closing the overlay keeps it for the next „Rozoslať…“
/** Ctrl+J „Rozoslať…“ or the chat menu (`key`: that chat's person comes picked). */
export function openBroadcast(key: string | null = null) {
  if (!bcBeta()) return;
  openOverlay('broadcast', bcOpen && !bcOpen.sent ? bcOpen : bcFresh());
  const o = (bcOpen = S.overlay as BcOverlay);
  o.people = null;
  if (key && !o.picked.includes(key)) o.picked.push(key);
  if (o.step === 1 && key) o.index = Math.max(0, bcRows(o).findIndex((p) => p.key === key));
  render();
}
/** A broadcast from the list: a draft opens on its preview, a sent one on what became of it. */
export function openBroadcastItem(id: string) {
  const it = (bcData().items || []).find((x) => x.id === id);
  if (!it || !bcBeta()) return;
  const names = bcNames();
  const to = it.to.map((t) => ({ ...t, guessed: !names[t.key] && t.greeting === guessGreeting(t.name) }));
  openOverlay('broadcast', { ...bcFresh(), id: it.id, step: it.state === 'sent' ? 4 : 3, sent: it.state === 'sent', picked: to.map((t) => t.key),
    names: Object.fromEntries(to.map((t) => [t.key, t.name])), tpl: it.text, files: it.files || [], to });
  if (!(S.overlay as BcOverlay).sent) bcOpen = S.overlay as BcOverlay;
}

/** Step 1's rows: the people found by the words typed (the latest 80), then those picked beyond them, also ones
 *  without a chat any more (a saved list remembers them), which are left out. */
export function bcRows(o: BcOverlay): BcPerson[] {
  o.people ||= bcPeople();
  const words: string[] = norm(o.query).split(/\s+/).filter(Boolean);
  const fits = (name: string) => words.every((w) => norm(name).includes(w));
  const rows = o.people.filter((p) => fits(p.name)).slice(0, 80);
  const shown = new Set(rows.map((p) => p.key));
  for (const k of o.picked) {
    if (shown.has(k)) continue;
    const p = o.people.find((x) => x.key === k) || { key: k, name: o.names[k] || k, rooms: [], gone: true };
    if (fits(p.name)) rows.push(p);
  }
  return rows;
}
/** The picked people who have a chat: who will get the message. */
export const bcReach = (o: BcOverlay): BcPerson[] => { o.people ||= bcPeople(); return o.picked.map((k) => o.people!.find((p) => p.key === k)).filter(Boolean) as BcPerson[]; };
export function bcToggle(o: BcOverlay, p: BcPerson | undefined) {
  if (!p) return;
  const i = o.picked.indexOf(p.key);
  if (i >= 0) o.picked.splice(i, 1); else { o.picked.push(p.key); o.names[p.key] = p.name; }
}
/** A saved list's chip: picks all its people, or with all of them picked takes them away again. */
export function bcList(o: BcOverlay, l: BcList) {
  const all = l.people.every((p) => o.picked.includes(p.key));
  for (const p of l.people) {
    const i = o.picked.indexOf(p.key);
    if (all) { if (i >= 0) o.picked.splice(i, 1); }
    else if (i < 0) { o.picked.push(p.key); o.names[p.key] = p.name; }
  }
  render();
}
export function bcSaveList(o: BcOverlay) {
  if (!o.picked.length) return;
  const name = prompt(T('Názov zoznamu'), '')?.trim();
  if (!name) return;
  const people = o.picked.map((k) => ({ key: k, name: o.names[k] || o.people?.find((p) => p.key === k)?.name || k }));
  saveBroadcast((d) => ({ ...d, lists: [...(d.lists || []).filter((l) => l.name !== name), { id: Date.now().toString(36), name, people }] }));
}
export const bcDropList = (id: string) => saveBroadcast((d) => ({ ...d, lists: (d.lists || []).filter((l) => l.id !== id) }));

/** Moves to step `n`. The preview first uploads new files (once, for everyone) and keeps the draft in account data,
 *  so another device can finish it; confirming sends. */
export async function bcGo(o: BcOverlay, n: number) {
  if (o.busy || n === o.step) return;
  if (o.sent) return; // a sent broadcast is only what became of it
  if (n === 4 || (n >= 2 && !bcReach(o).length)) return; // step 4 comes by confirming (bcSend)
  if (n === 3 && !bcHasMessage(o)) { document.querySelector<HTMLElement>('.cmd.broadcast .field textarea')?.focus(); return; }
  if (n === 3) {
    if (o.files.some((f) => f instanceof File)) {
      o.busy = T('Nahrávam prílohy…');
      render();
      try { o.files = await Promise.all(o.files.map((f) => (f instanceof File ? fileContent(f) : f))); }
      catch { alert(T('Prílohu sa nepodarilo nahrať.')); return; }
      finally { o.busy = null; render(); }
    }
    bcBuild(o);
    saveBroadcast((d) => ({ ...d, items: bcUpsert(d.items, bcItem(o, 'draft')) }));
  }
  o.step = n;
  render();
}
/** The preview's messages: one per picked person with a chat; what was changed for someone stays. */
export function bcBuild(o: BcOverlay) {
  const keep = new Map(o.to.map((t): [string, BcTo] => [t.key, t]));
  const names = bcNames();
  o.to = bcReach(o).map((p) => {
    if (keep.has(p.key)) return keep.get(p.key)!;
    const r = bcRoomOf(p);
    return { key: p.key, name: p.name, room: r.id, net: r.app!, greeting: names[p.key] || guessGreeting(p.name), guessed: !names[p.key] };
  });
  o.psel = Math.max(0, Math.min(o.psel, o.to.length - 1));
}
export const bcItem = (o: BcOverlay, state: BcItem['state']): BcItem => ({ id: o.id, title: bcTitle(o.tpl), text: o.tpl, files: o.files.filter((f) => !(f instanceof File)) as Content[], state, at: Date.now(),
  to: o.to.map(({ guessed, ...t }) => t) });
/** Why the preview refuses to send: more than BC_DAY people on one network today. */
export function bcRefusal(o: BcOverlay, later: LaterItem[] = laterItems()) {
  const over = Object.entries(dayCounts({ id: o.id, to: o.to } as Broadcast, later)).filter(([, n]) => n > BC_DAY);
  return over.map(([net, n]) => T`${appOf(net)?.name || net}: dnes by to bolo ${n} ľudí, najviac je ${BC_DAY}. Vyhoď ${n - BC_DAY} (Delete) alebo zvyšok rozošli zajtra.`).join(' ');
}
/** Something to send: text beyond the greeting's slots, or a file. */
export const bcHasMessage = (o: BcOverlay) => !!o.tpl.replace(/\{(oslovenie|meno)\}/g, '').trim() || o.files.length > 0;
/** Confirming: the messages go to send-later first, then the broadcast is noted as sent. */
export async function bcSend(o: BcOverlay) {
  if (o.busy || o.sent || !o.to.length || !bcHasMessage(o) || bcRefusal(o)) return;
  o.busy = T('Odovzdávam správy…');
  render();
  try {
    // What the server says now, not this window: the beta may be off on another device, and another window may
    // have confirmed (and stopped) this broadcast already; then nothing is written again.
    const now: BcData = await call<BcData>('GET', `/user/${q(S.userId!)}/account_data/${BROADCAST}`).catch((err) => (err.status === 404 ? {} : Promise.reject(err)));
    if (!now.beta) { S.overlay = null; bcOpen = null; return; }
    if (now.items?.find((x) => x.id === o.id)?.state !== 'sent') {
      const item = bcItem(o, 'sent');
      const { items, at, gap } = laterItemsOf(item, Date.now() + 3e3);
      // The day's limit once more against the list as the server has it (another tab may have added to it).
      let over = false;
      await saveLater((list) => (bcRefusal(o, list) ? ((over = true), list) : addOnce(list, items as LaterItem[])));
      if (over || !items.every((x) => laterItems().some((y) => y.id === x.id))) return;
      item.to = item.to.map((t) => ({ ...t, at: at[t.key], gap: gap[t.key] }));
      let kept: BcItem | undefined;
      await saveBroadcast((d) => { const out = bcUpsert(d.items, item); kept = out.find((x) => x.id === item.id); return { ...d, items: out }; });
      // Another window confirmed this broadcast with other people a moment before: only its people go, so nobody
      // gets a message the broadcast does not show (and cannot stop).
      const theirs = new Set((kept?.to || []).map((t) => batchOf(kept!, t)));
      if (kept && items.some((x) => !theirs.has(x.batch))) {
        await saveLater((list) => { const out = list.filter((x) => !(x.batch?.startsWith(`bc-${o.id}-`) && !theirs.has(x.batch) && !x.sent)); return out.length === list.length ? list : out; });
      }
    }
    Object.assign(o, { sent: true, step: 4, psel: 0 });
    bcOpen = null;
  } finally {
    o.busy = null;
    render();
  }
}

/** What became of one person's message: { state: 'sent' | 'wait' | 'failed' | 'stopped', at, error?, answer?, rsvp? }.
 *  send-later's items say it while it keeps them (a week); what they said is copied into the broadcast (bcRecord). */
export function bcStatus(it: BcItem, t: BcTo): BcStatus {
  const batch = batchOf(it, t);
  const parts = laterItems().filter((x) => x.batch === batch);
  const first = parts.find((x) => !x.seq) || parts[0]!;
  const bad = parts.find((x) => x.failed && !x.sent);
  const out: BcStatus = t.sent || (parts.length && parts.every((x) => x.sent)) ? { state: 'sent', at: t.sent || first.sent, event: t.event || first.event_id }
    : t.failed || bad ? { state: 'failed', at: t.failed || bad!.failed, error: t.error || bad!.error }
      : parts.length && !t.stopped ? { state: 'wait', at: first.at } : { state: 'stopped', at: t.at };
  if (out.state === 'sent') {
    const ans = bcAnswer(t, out.at!, out.event);
    if (ans?.text) Object.assign(out, { answer: ans.text, rsvp: guessRsvp(ans.text) });
    else if (ans?.held) out.held = true;
  }
  if (t.rsvp) out.rsvp = t.rsvp;
  return out;
}
/** Their first message after Karchi's, in any of the person's chats: { text }, or { held: true } while it waits for
 *  a reading window (its words show only then, like everywhere else), or null. */
export function bcAnswer(t: BcTo, sent: number, event?: string): { text?: string; held?: boolean } | null {
  const g = t.key.startsWith('merge:') && ((mergeData()).groups || []).find((x) => mergeKey(x) === t.key);
  const rooms = g ? groupRooms(g) : [S.rooms.get(t.room)].filter(Boolean) as Room[];
  const theirs = (x: Ev, since: number) => x.origin_server_ts > since && x.sender !== S.userId && !isBot(x.sender) && x.type === 'm.room.message';
  let best: { ts: number; text: string } | null = null;
  let held = false;
  for (const r of rooms) {
    const m = roomModel(r);
    const since = (event && (m.byId.get(event) || r.events.get(event))?.origin_server_ts) || sent;
    const ev = m.messages.find((x: Ev) => theirs(x, since) && !isRedacted(m, x));
    if (ev && (!best || ev.origin_server_ts < best.ts)) best = { ts: ev.origin_server_ts, text: (plainBody(contentOf(m, ev)).trim() || contentOf(m, ev).body || '…').replace(/\s+/g, ' ') };
    if (!ev && m.held) { const cut = roomCut(r), talk = talkOf(r); held ||= [...r.events.values()].some((x) => theirs(x, since) && isHeld(x, cut, talk)); }
  }
  return best || (held ? { held } : null);
}
export let bcRecording = false;
/** After a sync: what send-later says about a sent broadcast's messages is written into it, so it still shows after
 *  the service forgets them. */
export function bcRecord() {
  if (bcRecording || !bcBeta() || !S.account[LATER]) return;
  const marks: Record<string, { sent?: number; event?: string; failed?: number; error?: string }> = {};
  const lost: ReturnType<typeof laterItemsOf>['items'] = [];
  for (const it of bcData().items || []) {
    if (it.state !== 'sent') continue;
    for (const t of it.to) {
      if (t.sent || t.failed) continue;
      const s = bcStatus(it, t);
      if (s.state === 'stopped' && !it.stopped && !t.stopped && Date.now() - it.at < 36e5 && t.at) lost.push(...laterItemsOf({ ...it, to: [t] }, t.at).items);
      if (s.state === 'sent') marks[`${it.id}|${t.key}`] = { sent: s.at, event: s.event };
      else if (s.state === 'failed') marks[`${it.id}|${t.key}`] = { failed: s.at, error: s.error };
    }
  }
  if (lost.length) {
    bcRecording = true;
    saveLater(async (list) => {
      const now: BcData = await call<BcData>('GET', `/user/${q(S.userId!)}/account_data/${BROADCAST}`).catch(() => ({}));
      const live = new Set((now.items || []).filter((x) => x.state === 'sent' && !x.stopped).flatMap((x) => x.to.filter((t) => !t.stopped).map((t) => batchOf(x, t))));
      return addOnce(list, lost.filter((x) => live.has(x.batch)) as LaterItem[]);
    }).finally(() => { bcRecording = false; });
    return;
  }
  if (!Object.keys(marks).length) return;
  bcRecording = true;
  saveBroadcast((d) => ({ ...d, items: (d.items || []).map((it) => ({ ...it, to: (it.to || []).map((t) => ({ ...t, ...marks[`${it.id}|${t.key}`] })) })) }))
    .finally(() => { bcRecording = false; });
}
/** Zastaviť: what has not gone yet never goes. */
export async function bcStop(it: BcItem) {
  await saveBroadcast((d) => ({ ...d, items: (d.items || []).map((x) => (x.id === it.id ? { ...x, stopped: Date.now() } : x)) }));
  await saveLater((list) => { const out = list.filter((x) => !(x.id.startsWith(`bc-${it.id}-`) && !x.sent && !x.failed)); return out.length === list.length ? list : out; });
}
/** Zrušiť on one person's waiting broadcast message in their chat: the broadcast keeps them as stopped first (so it
 *  never writes them again), then their messages leave send-later. */
export async function bcDropPerson(batch: string) {
  await saveBroadcast((d) => ({ ...d, items: (d.items || []).map((x) => (!x.to?.some((t) => batchOf(x, t) === batch) ? x
    : { ...x, to: x.to.map((t) => (batchOf(x, t) === batch ? { ...t, stopped: Date.now() } : t)) })) }));
  await saveLater((list) => { const out = list.filter((x) => !(x.batch === batch && !x.sent)); return out.length === list.length ? list : out; });
}
/** A/N/M in step 4: Karchi's own yes, no or maybe for a person (the same key again takes it back). */
export function bcSetRsvp(it: BcItem, t: BcTo, rsvp: BcRsvp) {
  const next = t.rsvp === rsvp ? undefined : rsvp;
  t.rsvp = next;
  saveBroadcast((d) => ({ ...d, items: (d.items || []).map((x) => (x.id !== it.id ? x : { ...x, to: x.to.map((y) => (y.key === t.key ? { ...y, rsvp: next } : y)) })) }));
}
/** „Pripomenúť tým, čo neodpísali“: a new broadcast for those, with the same text after a line. */
export function bcRemind(it: BcItem) {
  const left = it.to.filter((t) => { const s = bcStatus(it, t); return s.state === 'sent' && !s.answer && !s.held && !t.rsvp; });
  if (!left.length) return;
  const rest = it.text.replace(/^\s*\{oslovenie\}\s*/, '');
  openOverlay('broadcast', { ...bcFresh(), step: 2, picked: left.map((t) => t.key), names: Object.fromEntries(left.map((t) => [t.key, t.name])),
    tpl: `{oslovenie}\n\nešte sa pripomínam:\n\n${rest}`, files: it.files || [] }); // i18n-ignore: text sent to people
  bcOpen = S.overlay as BcOverlay;
}

export const bcKbd = (k: string) => h('kbd', {}, k);
export const bcKey2 = (k: string, label: string) => h('span', {}, bcKbd(k), ' ', label);
export const bcNet = (app: string | null) => (appOf(app) ? h('img', { class: 'net', src: appOf(app)!.icon, alt: appOf(app)!.name }) : null);
export const bcAv = (t: BcTo) => avatar(S.rooms.has(t.room) ? roomAvatar(S.rooms.get(t.room)!) : '', t.name, 32);
/** The overlay: steps on top, the step's own body under them. */
export function bcView(o: BcOverlay) {
  const steps: [number, string][] = [[1, T('Komu')], [2, T('Správa')], [3, T('Náhľad')], [4, T('Rozoslané')]];
  return [
    h('div', { class: 'steps' }, h('h1', {}, T('Rozoslať')),
      steps.map(([n, label]) => h('button', { class: `step${n === o.step ? ' on' : n < o.step ? ' done' : ''}`, disabled: o.sent && n < 4, onclick: () => bcGo(o, n) }, `${n} ${label}`)),
      h('button', { class: 'x', title: T('Zavrieť (Esc)'), onclick: () => closeOverlay() }, icon('close'))),
    o.step === 1 ? bcPickView(o) : o.step === 2 ? bcWriteView(o) : o.step === 3 ? bcPreviewView(o) : bcStatusView(o),
  ];
}
export function bcPickView(o: BcOverlay) {
  const rows = bcRows(o);
  o.index = Math.max(0, Math.min(o.index, rows.length - 1));
  const lists = bcData().lists || [];
  const n = bcReach(o).length;
  return h('div', { class: 'body' },
    h('input', { class: 'cmdinput', placeholder: T('Komu? Meno alebo zoznam…'), value: o.query, 'data-root': '__overlay', autocomplete: 'off',
      oninput: (e: Event) => { o.query = (e.target as HTMLInputElement).value; o.index = 0; render(); } }),
    lists.length ? h('div', { class: 'chips' }, lists.filter((l) => !o.query || norm(l.name).includes(norm(o.query))).map((l) =>
      h('button', { class: `chip${l.people.length && l.people.every((p) => o.picked.includes(p.key)) ? ' on' : ''}`, onclick: () => bcList(o, l) }, l.name, ' ', h('small', {}, String(l.people.length))))) : null,
    h('div', { class: 'pane', 'data-scroll': 'bc:1' }, h('div', { class: 'rsec' }, T('Ľudia')), rows.length ? rows.map((p, i) => {
      const on = o.picked.includes(p.key);
      const sub = p.gone ? T('nemáte spolu chat, vynechá sa') : p.rooms.length > 1 ? T`spojený chat · ${p.rooms.map((r) => appOf(r.app)?.name).join(', ')}` : appOf(p.rooms[0]!.app)?.name;
      return h('button', { class: `res${i === o.index ? ' on' : ''}${on ? ' picked' : ''}${p.gone ? ' dim' : ''}`, 'data-key': p.key,
        onclick: () => { o.index = i; bcToggle(o, p); render(); } },
        h('span', { class: 'check' }, on ? icon('check') : null), avatar(p.gone ? '' : roomAvatar(p.rooms[0]!), p.name, 32),
        h('span', { class: 'rmeta' }, h('b', {}, highlighted(p.name, o.query)), h('small', {}, sub)), h('span', { class: 'nets' }, p.rooms.map((r) => bcNet(r.app))));
    }) : h('div', { class: 'empty' }, T('Taký človek tu nie je. Rozoslať vie len do chatov jeden na jedného na Messengeri, Instagrame, WhatsAppe a Discorde.'))),
    h('div', { class: 'foot' }, h('span', {}, h('b', {}, String(n)), ' ', T('vybraných')),
      h('span', { class: 'keys' }, bcKey2(T('Medzerník'), T('označiť')), h('span', {}, bcKbd('↑↓'))),
      h('button', { class: 'ghost', disabled: !o.picked.length, onclick: () => bcSaveList(o) }, T('Uložiť ako zoznam…')),
      h('button', { class: 'go', disabled: !n, onclick: () => bcGo(o, 2) }, T('Ďalej'), ' ', bcKbd('Enter'))));
}
export function bcWriteView(o: BcOverlay) {
  const insert = (e: MouseEvent, slot: string) => {
    const t = (e.currentTarget as Element).closest('.cmd')!.querySelector<HTMLTextAreaElement>('.field textarea')!;
    const a = t.selectionStart;
    o.tpl = t.value.slice(0, a) + slot + t.value.slice(t.selectionEnd);
    t.value = o.tpl;
    t.focus();
    t.selectionStart = t.selectionEnd = a + slot.length;
  };
  return h('div', { class: 'body' },
    h('div', { class: 'write' },
      h('label', {}, T('Správa.'), ' ', h('span', { class: 'slot' }, '{oslovenie}'), ' ', T('sa každému nahradí jeho oslovením, zvyšok dostanú všetci rovnako.')),
      h('div', { class: 'field' }, h('textarea', { value: o.tpl, 'data-root': '__overlay', 'aria-label': T('Správa'), oninput: (e: Event) => { o.tpl = (e.target as HTMLTextAreaElement).value; } })),
      h('div', { class: 'hint' }, T('Vložiť:'), ' ', h('button', { class: 'chip', onclick: (e: MouseEvent) => insert(e, '{oslovenie}') }, '{oslovenie}'), ' ',
        h('button', { class: 'chip', onclick: (e: MouseEvent) => insert(e, '{meno}') }, '{meno}'), ' · ', T('osobnú vetu navyše pridáš komukoľvek v náhľade')),
      h('div', { class: 'atts' }, o.files.map((f, i) => h('div', { class: 'att' }, h('b', {}, (f as File).name || (f as Content).body),
        h('small', {}, `${fileSize((f as File).size ?? (f as Content).info?.size ?? 0)} · ${T('nahrá sa raz, pôjde každému')}`),
        h('button', { class: 'attx', title: T('Odobrať'), onclick: () => { o.files.splice(i, 1); render(); } }, icon('close')))),
        h('button', { class: 'ghost', onclick: (e: MouseEvent) => ((e.currentTarget as HTMLElement).nextElementSibling as HTMLElement).click() }, T('+ Súbor')),
        h('input', { type: 'file', multiple: true, hidden: true, onchange: (e: Event) => { o.files.push(...(e.target as HTMLInputElement).files!); (e.target as HTMLInputElement).value = ''; render(); } })),
      h('div', { class: 'pace' }, h('span', { class: 'hint' }, T('Tempo:')), ' ', h('span', { class: 'tag' }, T('jedna správa každých 25–70 s')), ' ',
        h('span', { class: 'tag' }, T`najviac ${BC_DAY} ľudí na sieť a deň`))),
    h('div', { class: 'foot' }, h('span', { class: 'keys' }, bcKey2('Esc', T('späť'))), o.busy ? h('span', {}, o.busy) : null,
      h('button', { class: 'go', disabled: !!o.busy, onclick: () => bcGo(o, 3) }, T('Náhľad'), ' ', bcKbd('Ctrl+Enter'))));
}
/** The message as the person gets it, their greeting underlined. */
export function bcBubble(o: BcOverlay, t: BcTo) {
  const text = personalText(o.tpl, t);
  const g = String(t.greeting || '').trim();
  const at = g ? text.indexOf(g) : -1;
  return h('div', { class: 'bubble' }, at < 0 ? text : [text.slice(0, at), h('mark', {}, g), text.slice(at + g.length)]);
}
export const bcPlural = (n: number) => (n === 1 ? T('správa') : n < 5 ? T('správy') : T('správ'));
export function bcPreviewView(o: BcOverlay) {
  const t = o.to[o.psel]!;
  const p = t && bcReach(o).find((x) => x.key === t.key);
  const left = o.picked.filter((k) => !o.to.some((x) => x.key === k));
  const why = bcRefusal(o);
  const n = o.to.length;
  const setGreeting = (e: Event) => { t.greeting = (e.target as HTMLInputElement).value; t.guessed = false; render(); };
  const remember = () => { const g = t.greeting.trim(); if (g && bcNames()[t.key] !== g) putAccount(NAMES, { ...bcNames(), [t.key]: g }).catch(() => alert(T('Oslovenie sa nezapamätalo.'))); };
  return h('div', { class: 'body' },
    h('div', { class: 'split' },
      h('div', { class: 'pane', tabindex: 0, 'data-root': '__overlay', 'data-scroll': 'bc:3' }, h('div', { class: 'rsec' }, T('Správy')),
        o.to.map((x, i) => h('button', { class: `res${i === o.psel ? ' on' : ''}`, 'data-key': x.key, tabindex: -1, onclick: () => { o.psel = i; render(); } },
          bcAv(x), h('span', { class: 'rmeta' }, h('b', {}, x.name), h('small', {}, x.greeting)),
          x.guessed ? h('span', { class: 'tag warn' }, T('uhádnuté')) : null, bcNet(x.net))),
        left.length ? [h('div', { class: 'rsec' }, T('Vynechaní')), left.map((k) => h('div', { class: 'res dim', 'data-key': k }, avatar('', o.names[k] || k, 32),
          h('span', { class: 'rmeta' }, h('b', {}, o.names[k] || k), h('small', {}, T('nemáte spolu chat')))))] : null),
      h('div', { class: 'preview', 'data-scroll': 'bc:3p' }, !t ? h('span', { class: 'hint' }, T('Nikto nezostal. Vráť sa na krok 1.')) : [
        h('div', { class: 'phead' }, bcAv(t), h('span', { class: 'rmeta' }, h('b', {}, t.name), h('small', {}, T`${o.psel + 1} z ${n}`))),
        h('div', { class: 'greet' }, h('span', { class: 'hint' }, T('Oslovenie')),
          h('input', { value: t.greeting, 'data-root': '__overlay-greet', 'aria-label': T('Oslovenie'), oninput: setGreeting, onchange: remember }),
          t.guessed ? h('span', { class: 'tag warn' }, T('uhádnuté – skontroluj')) : h('span', { class: 'tag' }, T('zapamätané'))),
        p?.rooms.length! > 1 ? h('div', { class: 'netpick' }, h('span', { class: 'hint' }, T('Cez')), p!.rooms.map((r) =>
          h('button', { class: `chip${r.id === t.room ? ' on' : ''}`, onclick: () => { t.room = r.id; t.net = r.app!; render(); } }, bcNet(r.app), appOf(r.app)?.name)))
          : h('div', { class: 'hint' }, T`Cez ${appOf(t.net)?.name || t.net}`),
        bcBubble(o, t),
        o.files.map((f) => h('div', { class: 'bubble file' }, (f as File).name || (f as Content).body)),
        h('div', { class: 'extra' }, h('span', { class: 'hint' }, T('Osobná veta navyše, len v tejto správe')),
          h('textarea', { value: t.extra || '', 'data-root': '__overlay-extra', placeholder: T('napr. Ty by si mohol robiť foto?'), oninput: (e: Event) => { t.extra = (e.target as HTMLTextAreaElement).value; render(); } }))])),
    h('div', { class: 'foot' },
      h('span', { class: 'keys' }, bcKey2('↑↓', T('ďalší')), bcKey2('E', T('oslovenie')), bcKey2('←→', T('sieť')), bcKey2('Delete', T('vyhodiť'))),
      why ? h('span', { class: 'refuse' }, why) : h('span', {}, n ? [T('Odíde'), ' ', h('b', {}, String(n)), ` ${bcPlural(n)}, `, T('posledná o ~'), h('b', {}, `${Math.max(1, Math.round((n * 47) / 60))} min`)] : T('Nikto nezostal')),
      o.busy ? h('span', {}, o.busy) : null,
      h('button', { class: 'go', disabled: !n || !!why || !!o.busy, onclick: () => bcSend(o) }, T('Rozoslať'), ` ${n} `, bcKbd('Ctrl+Enter'))));
}
export function bcStatusView(o: BcOverlay) {
  const it = (bcData().items || []).find((x) => x.id === o.id) || bcItem(o, 'sent');
  const rows = it.to.map((t) => ({ t, s: bcStatus(it, t) }));
  o.psel = Math.max(0, Math.min(o.psel, rows.length - 1));
  const c = (st: string) => rows.filter((x) => x.s.state === st).length;
  const r = (v: string) => rows.filter((x) => x.s.rsvp === v).length;
  const num = (n: number, label: string) => h('span', {}, h('b', {}, String(n)), label);
  const st = { sent: ['ok', T('odišlo')], wait: ['wait', T('čaká')], failed: ['no', T('neodišlo')], stopped: ['no', T('zastavené')] };
  const rs = { ano: ['ok', T('áno')], nie: ['no', T('nie')], mozno: ['warn', T('možno')] };
  const waiting = c('wait');
  const quiet = rows.filter((x) => x.s.state === 'sent' && !x.s.answer && !x.s.held && !x.t.rsvp).length;
  return h('div', { class: 'body' },
    h('div', { class: 'sum' }, num(c('sent'), T('odišlo')), num(waiting, T('čaká')), c('stopped') ? num(c('stopped'), T('zastavené')) : null,
      c('failed') ? num(c('failed'), T('neodišlo')) : null, h('i', { class: 'gap' }),
      num(r('ano'), T('áno')), num(r('nie'), T('nie')), num(r('mozno'), T('možno')), num(rows.filter((x) => !x.s.answer && !x.s.held).length, T('bez odpovede'))),
    h('div', { class: 'pane', id: 'bcstatus', tabindex: 0, 'data-root': '__overlay', 'data-scroll': 'bc:4' }, rows.map(({ t, s }, i) =>
      h('div', { class: `res${i === o.psel ? ' on' : ''}`, 'data-key': t.key, title: s.error || '', onclick: () => { o.psel = i; render(); }, ondblclick: () => bcOpenChat(t) },
        h('time', {}, s.at ? timeLabel(s.at) : ''), bcAv(t),
        h('span', { class: 'rmeta' }, h('b', {}, t.name), h('small', {}, appOf(t.net)?.name || t.net)),
        h('span', { class: 'stcol' }, h('span', { class: `tag ${st[s.state][0]}` }, st[s.state][1])),
        h('span', { class: 'ans' }, s.answer ? `„${s.answer}“` : s.held ? T('odpísal(a), ukáže sa v okne na čítanie') : s.state === 'sent' ? T('zatiaľ neodpísal(a)') : s.state === 'failed' ? s.error || '' : ''),
        h('span', { class: 'rscol' }, s.rsvp ? h('span', { class: `tag ${rs[s.rsvp][0]}` }, rs[s.rsvp][1]) : null)))),
    h('div', { class: 'foot' },
      h('span', { class: 'keys' }, bcKey2('Enter', T('otvoriť chat')), bcKey2('A N M', T('áno / nie / možno'))),
      h('button', { class: 'ghost', disabled: !quiet, onclick: () => bcRemind(it) }, T('Pripomenúť tým, čo neodpísali')),
      waiting ? h('button', { class: 'ghost danger', onclick: () => bcStop(it) }, T('Zastaviť')) : null));
}
export function bcOpenChat(t: BcTo) {
  if (!S.rooms.has(t.room)) return;
  S.overlay = null;
  select(t.room);
}
/** Rozoslať's keys, wherever the focus is in its overlay; true when one was taken. */
export function bcKey(e: KeyboardEvent): boolean {
  const o = S.overlay as BcOverlay | null;
  if (o?.kind !== 'broadcast' || e.altKey || e.metaKey) return false;
  const a = document.activeElement as HTMLElement | null;
  const field = a?.matches?.('textarea, input:not([type=file])') && !(o.step === 1 && a.matches('.cmdinput'));
  const take = (fn: () => void) => { e.preventDefault(); e.stopPropagation(); fn(); return true; };
  const toList = () => document.querySelector<HTMLElement>('.cmd.broadcast [data-root="__overlay"]')?.focus({ preventScroll: true });
  const move = (field: 'index' | 'psel', n: number) => take(() => { o[field] = Math.max(0, Math.min(o[field] + n, (o.step === 1 ? bcRows(o).length : o.step === 3 ? o.to.length : (bcData().items || []).find((x) => x.id === o.id)?.to.length || o.to.length) - 1)); render(); document.querySelector('.cmd.broadcast .res.on')?.scrollIntoView({ block: 'nearest' }); });
  const k = e.key;
  if (k === 'Escape') {
    if (field && o.step === 3) return take(toList);
    if (field && a!.matches('.field textarea')) return take(() => a!.blur());
    if (o.step === 2 || (o.step === 3 && !o.sent)) return take(() => bcGo(o, o.step - 1));
    return false; // closes, as any overlay
  }
  if (o.busy) return false;
  if ((k === 'Enter' || k === ' ') && !e.ctrlKey && a?.matches('button, label')) return false;
  if (o.step === 1) {
    if (e.ctrlKey) return false;
    if (k === 'ArrowDown') return move('index', 1);
    if (k === 'ArrowUp') return move('index', -1);
    if (k === ' ' && (!a?.matches('.cmdinput') || !o.query)) return take(() => { bcToggle(o, bcRows(o)[o.index]); render(); });
    if (k === 'Enter' && !e.isComposing) return take(() => bcGo(o, 2));
    return false;
  }
  if (o.step === 2) return k === 'Enter' && e.ctrlKey ? take(() => bcGo(o, 3)) : false;
  if (o.step === 3) {
    if (k === 'Enter' && e.ctrlKey) return take(() => { if (a?.dataset.root === '__overlay-greet') a.dispatchEvent(new Event('change')); bcSend(o); });
    if (field) return k === 'Enter' && a!.dataset.root === '__overlay-greet' ? take(() => { a!.dispatchEvent(new Event('change')); toList(); }) : false;
    if (e.ctrlKey) return false;
    const t = o.to[o.psel];
    const p = t && bcReach(o).find((x) => x.key === t.key);
    if (k === 'ArrowDown') return move('psel', 1);
    if (k === 'ArrowUp') return move('psel', -1);
    if ((k === 'ArrowRight' || k === 'ArrowLeft') && p?.rooms.length! > 1) return take(() => {
      const i = p!.rooms.findIndex((r) => r.id === t!.room);
      const r = p!.rooms[(i + (k === 'ArrowRight' ? 1 : p!.rooms.length - 1)) % p!.rooms.length]!;
      Object.assign(t!, { room: r.id, net: r.app });
      render();
    });
    if (k === 'Delete' && t) return take(() => { o.picked.splice(o.picked.indexOf(t.key), 1); o.to.splice(o.psel, 1); o.psel = Math.max(0, Math.min(o.psel, o.to.length - 1)); render(); });
    if ((k === 'e' || k === 'E') && t) return take(() => { const g = document.querySelector<HTMLInputElement>('.cmd.broadcast [data-root="__overlay-greet"]'); g?.focus(); g?.select(); });
    return false;
  }
  if (field || e.ctrlKey) return false;
  const it = (bcData().items || []).find((x) => x.id === o.id);
  const t = it?.to[o.psel];
  if (k === 'ArrowDown') return move('psel', 1);
  if (k === 'ArrowUp') return move('psel', -1);
  if (k === 'Enter' && t) return take(() => bcOpenChat(t));
  const rsvp = ({ a: 'ano', n: 'nie', m: 'mozno' } as Record<string, BcRsvp>)[k.toLowerCase()];
  if (rsvp && t) return take(() => { bcSetRsvp(it!, t, rsvp); render(); });
  return false;
}
/** Settings → Správy: the beta's switch, and the saved lists (the way out of „Uložiť ako zoznam…“). */
export function bcSettings() {
  if (!offered.later()) return null;
  const lists = bcData().lists || [];
  return [
    h('h3', {}, T('Rozoslať')),
    h('label', { class: 'bcheck' },
      h('input', { type: 'checkbox', checked: bcBeta(), 'data-focus': 'bcbeta', onchange: (e: Event) => { const on = (e.currentTarget as HTMLInputElement).checked; saveBroadcast((d) => ({ ...d, beta: on || undefined })); } }),
      h('span', {}, T('Rozoslať viacerým (beta)'),
        h('small', {}, T('Jedna správa viacerým ľuďom, každému do jeho vlastného chatu s jeho oslovením, odoslaná jedným potvrdením a postupne. Ctrl+J → Rozoslať… alebo menu chatu. Platí na všetkých zariadeniach.')))),
    bcBeta() && lists.length ? h('div', { class: 'bclists' }, lists.map((l) => h('div', { class: 'bclist', 'data-key': l.id },
      h('span', {}, l.name, ' ', h('small', {}, T`${l.people.length} ľudí`)),
      h('button', { class: 'ghost danger', 'data-focus': `bclist:${l.id}`, onclick: () => bcDropList(l.id) }, T('Zmazať zoznam'))))) : null,
  ];
}
