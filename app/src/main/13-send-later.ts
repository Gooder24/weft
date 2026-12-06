import { T } from '../i18n.ts';
import { EDU_FILES, LATER, S, colorOf, initials, mix, textOn, eduReplyContent, eduUpload, bcDropPerson, bubbleBody, call, dayInput, dayLabel, deleteDraft, fileContent, h, hmDrafts, hmInput, hmStop, listScroll, offered, openOverlay, pad, q, remindChoices, render, replyNote, replyRel, resultRow, textMessage, timeLabel, txnId } from './all.ts';
import type { Content, Overlay, Room, RoomModel } from '../types.ts';
// ------------------------------------------------------------------ send later

/** A send-later item as `sk.karchi.sendlater` keeps it: a message that goes out at `at`, as part `seq` of its `batch`.
 *  The service writes `sent` or `failed` (its time, and `error` for a failure) once it has tried. */
export type LaterItem = {
  id: string; room: string; at: number; seq: number; content: Content;
  batch?: string; net?: string; gap?: number; replyTo?: string; sent?: number; failed?: number; error?: string; event_id?: string; stopped?: boolean;
};
/** saveLater's change: the list as the server has it now, changed (or returned as it is when nothing changes). */
export type LaterChange = (list: LaterItem[]) => LaterItem[] | Promise<LaterItem[]>;
/** The send-later overlay (openLater): its chat, the custom time the inputs show, and the actions of its choices. */
export type LaterOverlay = Overlay & { room: string; edu?: string; custom: string; index: number; flat: (() => void)[] };

export const laterItems = (): LaterItem[] => (S.account[LATER]?.items as LaterItem[] | undefined) || [];
export let laterChain = Promise.resolve();
// The service learns once per session that this account schedules messages: it then sends them as this account
// (every person of the server, not only the owner). A hello that did not get through is said again at most once a
// minute for that account (also across reloads of the tab: sessionStorage), by the next change or the next sync while
// something still waits.
export const laterHello = new Map<string, 'said' | 'asking'>(); // user id → 'said' | 'asking'
export const laterHelloKey = (user: string) => `ep_later_hello:${user}`;
// After each sync while something of this account still waits (a fresh device learns of it only there).
export const helloIfWaiting = () => {
  if (laterItems().some((it) => !it.sent && !it.failed)) sayLaterHello();
};
export function sayLaterHello() {
  const user = S.userId!;
  if (laterHello.has(user) || Date.now() - Number(sessionStorage.getItem(laterHelloKey(user)) || -Infinity) <= 60000) return;
  laterHello.set(user, 'asking');
  const failed = () => { laterHello.delete(user); sessionStorage.setItem(laterHelloKey(user), String(Date.now())); };
  fetch('/_sendlater/hello', { method: 'POST', headers: { Authorization: `Bearer ${S.token}` } })
    .then((res) => (res.ok ? laterHello.set(user, 'said') : failed()), failed);
}
/** Changes the list as it stands on the server now: the service marks what it sent in the same list. `change` may
 *  be async (it may read other account data just before the write). */
export function saveLater(change: LaterChange) {
  laterChain = laterChain.then(async () => {
    const seen = S.account[LATER];
    const now = (await call('GET', `/user/${q(S.userId!)}/account_data/${LATER}`).catch((err) => (err.status === 404 ? {} : Promise.reject(err)))) as { items?: LaterItem[] };
    const base = now.items || [];
    const next = { items: await change(base) };
    if (next.items === base) {
      // Nothing to change (another device wrote it already): a write would only put back what was read, maybe stale.
      // The window still takes what it read, so callers find their items.
      if (S.account[LATER] === seen) { S.account[LATER] = now; render(); }
      return;
    }
    await call('PUT', `/user/${q(S.userId!)}/account_data/${LATER}`, next);
    sayLaterHello();
    if (S.account[LATER] === seen) S.account[LATER] = next;
    else {
      // A sync brought another writer's list meanwhile (the service marking an item, another device): neither it nor
      // `next` is surely the newest, so the list is read again; callers look for their items in it.
      const was = S.account[LATER];
      const fresh = await call('GET', `/user/${q(S.userId!)}/account_data/${LATER}`).catch(() => next);
      if (S.account[LATER] === was) S.account[LATER] = fresh;
    }
    render();
  });
  return laterChain.catch(() => { laterChain = Promise.resolve(); alert(T('Zmena naplánovaných správ sa neuložila.')); });
}

export function openLater(r: Room) {
  if (r?.archiveOnly) return;
  if (!offered.later()) return alert(T('Odoslať neskôr na tomto serveri nie je.'));
  const text = (S.drafts.get(r.id) || '').trim();
  const files = S.attach.get(r.id) || [];
  if (!text && !files.length) return alert(T('Najprv napíš správu alebo pridaj prílohu, potom vyber, kedy odíde.'));
  hmDrafts.clear();
  openOverlay('later', { room: r.id });
}

/** „Odoslať neskôr“ in an EduPage thread (Ctrl+Shift+Enter, a right click on Odoslať, Ctrl+J): the reply goes from
 *  the service at its time, as Karchi's reply through the bridge, like a chat's message. */
export function openEduLater(rootId: string) {
  if (!offered.later()) return alert(T('Odoslať neskôr na tomto serveri nie je.'));
  if (!(S.drafts.get(rootId) || '').trim() && !(S.attach.get(rootId) || []).length) return alert(T('Najprv napíš správu alebo pridaj prílohu, potom vyber, kedy odíde.'));
  hmDrafts.clear();
  openOverlay('later', { room: S.roomId as string, edu: rootId });
}
/** The reply's files are uploaded now; the service sends the same content sendReply would, with the „Len autor /
 *  Všetkým“ choice as it stands. */
export async function scheduleEduReply(rootId: string, at: number) {
  if (!(at > Date.now() + 30e3)) return alert(T('Vyber čas aspoň o minútu.'));
  const text = (S.drafts.get(rootId) || '').trim();
  const files = S.attach.get(rootId) || [];
  S.overlay = null;
  S.scheduling = rootId;
  render();
  try {
    const content = eduReplyContent(rootId, text, files);
    if (files.length) content[EDU_FILES] = await eduUpload(files);
    const item: LaterItem = { id: txnId(), room: S.roomId as string, at, seq: 0, batch: txnId(), replyTo: rootId, content };
    await saveLater((list) => [...list, item]);
    if (laterItems().some((it) => it.id === item.id)) {
      deleteDraft(rootId);
      S.attach.delete(rootId);
      S.eduTo.delete(rootId);
    }
  } catch {
    alert(T('Prílohu sa nepodarilo nahrať, nič sa nenaplánovalo.'));
  }
  S.scheduling = null;
  render();
}
/** An EduPage thread's replies still waiting for their time, under its replies: each can go now or be dropped. */
export function eduLaterRows(rootId: string) {
  return laterItems().filter((it) => it.replyTo === rootId && it.room === S.roomId && !it.sent).sort((a, b) => a.at - b.at).map((it) => {
    const late = !it.failed && it.at < Date.now() - 90e3;
    const label = it.failed ? T`Neodoslalo sa: ${it.error || 'chyba'}` : late ? T('Čaká na server…') : T`Odíde ${dayLabel(it.at)} ${timeLabel(it.at)}`;
    const color = mix(colorOf(S.userId!), 0.5);
    return h('div', { class: `reply pending later${it.failed ? ' failed' : ''}`, 'data-key': it.id },
      h('div', { class: 'sq', style: { background: color, color: textOn(color) } }, initials(S.userId!)),
      h('div', { class: 'rt' }, h('b', {}, T('Ty')), ': ', String(it.content.body || '')),
      h('div', { class: 'rd' }, label, ' ',
        h('button', { class: 'ghost', onclick: () => saveLater((list) => list.map((x) => (x.id === it.id ? { ...x, at: Date.now(), failed: undefined, error: undefined } : x))) }, it.failed ? T('Skúsiť znova') : T('Poslať teraz')),
        h('button', { class: 'ghost', onclick: () => saveLater((list) => list.filter((x) => x.id !== it.id)) }, T('Zrušiť'))));
  });
}

/** Uploads the attachments now and leaves the messages with the service, to go out at `at`. */
export async function scheduleChat(r: Room, at: number) {
  if (!(at > Date.now() + 30e3)) return alert(T('Vyber čas aspoň o minútu.'));
  const reply = replyRel(r);
  if (reply === false) return alert(replyNote(r));
  const text = (S.drafts.get(r.id) || '').trim();
  const files = S.attach.get(r.id) || [];
  S.overlay = null;
  S.scheduling = r.id;
  render();
  try {
    const contents: Content[] = await Promise.all(files.map((f) => fileContent(f)));
    if (text) contents.push(textMessage(r, text, (S.drafts.get(r.id) || '').search(/\S|$/)));
    if (reply && contents.length) contents[0]!['m.relates_to'] = reply;
    const batch = txnId(); // sendlater holds the whole batch when its reply may not go
    // Every item names the reply: „Poslať teraz“ or cancelling one part never sends the rest unchecked.
    const replyTo = reply ? { replyTo: reply['m.in_reply_to'].event_id } : {};
    const items = contents.map((content, seq) => ({ id: txnId(), room: r.id, at, seq, batch, ...replyTo, content }));
    await saveLater((list) => [...list, ...items]);
    if ((S.account[LATER] as { items: LaterItem[] } | undefined)?.items.some((it) => it.id === items[0]?.id)) {
      deleteDraft(r.id);
      S.attach.delete(r.id);
      if (S.replyTo?.room === r.id) S.replyTo = null;
    }
  } catch {
    alert(T('Prílohu sa nepodarilo nahrať, nič sa nenaplánovalo.'));
  }
  S.scheduling = null;
  S.focusComposer = true;
  render();
}

/** „Vlastný čas“, the last row of each „when“ list (send later, Ctrl+L, Ctrl+S): a day and a 24-hour time typed
 *  apart (a day cleared for a moment keeps the time), the button `label`; `go` gets the chosen time. Its overlay keeps
 *  the typed value in `custom` and is patched, not replaced, so typing keeps the cursor. */
export function ownTime(o: Overlay & { custom?: string; index?: number }, n: number, go: (ts: number) => void, label: string, at = n - 1) {
  o.custom ??= localInput(Math.ceil((Date.now() + 3600e3) / 900e3) * 900e3); // in an hour, on a quarter
  const run = () => {
    if (hmStop('__overlay-laterday')) return alert(T('Deň napíš ako 25.11.2026 alebo 25.11.'));
    if (hmStop('__overlay-latertime')) return alert(T('Čas napíš ako 7:30 alebo 1930.'));
    const ts = new Date(o.custom || '').getTime();
    if (ts) go(ts); else document.querySelector<HTMLElement>('.laterat')?.focus();
  };
  const row = h('div', { class: `res${o.index === at ? ' on' : ''}` },
    h('kbd', { class: 'num' }, String(n)),
    h('div', { class: 'rmeta' }, h('b', {}, T('Vlastný čas'))),
    dayInput({ class: 'laterat', root: '__overlay-laterday', get: () => o.custom!.split('T')[0]!, put: (d: string) => { o.custom = `${d}T${o.custom!.split('T')[1]}`; }, 'aria-label': T('Deň') }),
    hmInput({ class: 'laterat', root: '__overlay-latertime', get: () => o.custom!.split('T')[1]!, put: (t: string) => { o.custom = `${o.custom!.split('T')[0]}T${t}`; }, 'aria-label': T('Čas') }),
    h('button', { class: 'primary', 'data-root': '__overlay-laterplan', onclick: run }, label));
  return { run, row };
}
/** Keys of a „when“ list with ownTime: in its fields Enter runs it and nothing else is taken; on its button Enter is
 *  the button's; else a digit n picks `flat[n - first]`, ↑ ↓ move, Enter runs the marked row. */
export function whenKeys(o: Overlay, run: () => void, first = 1) {
  return (ev: KeyboardEvent) => {
    const flat = o.flat!;
    if ((ev.target as HTMLElement).tagName === 'INPUT') { if (ev.key === 'Enter') { ev.preventDefault(); run(); } return; }
    if ((ev.target as HTMLElement).tagName === 'BUTTON') return;
    const n = Number(ev.key);
    const pick = n >= 1 ? flat[n - first] : undefined;
    if (pick) { ev.preventDefault(); pick(); }
    else if (ev.key === 'ArrowDown' || ev.key === 'ArrowUp') { ev.preventDefault(); o.index = ((o.index as number) + (ev.key === 'ArrowDown' ? 1 : -1) + flat.length) % flat.length; render(); }
    else if (ev.key === 'Enter') { ev.preventDefault(); flat[o.index as number]!(); }
  };
}

export const localInput = (ts: number) => { const d = new Date(ts); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`; };
export function laterView(o: LaterOverlay) {
  const r = S.rooms.get(o.room)!;
  const key = o.edu || r.id;
  const text = (S.drafts.get(key) || '').trim();
  const files = (S.attach.get(key) || []).length;
  const choices = remindChoices();
  const go = (ts: number) => (o.edu ? scheduleEduReply(o.edu, ts) : scheduleChat(r, ts));
  const own = ownTime(o, choices.length + 1, go, T('Naplánovať'));
  o.flat = [...choices.map(([, ts]) => () => go(ts)), own.run];
  const what = [files ? `${files} ${files === 1 ? T('príloha') : files < 5 ? T('prílohy') : T('príloh')}` : '', text].filter(Boolean).join(', ');
  return [
    h('div', { class: 'rsec' }, T`Odoslať neskôr: ${what.length > 70 ? `${what.slice(0, 70)}…` : what}`),
    h('div', { class: 'results', ...listScroll(o), tabindex: -1, 'data-root': '__overlay', onkeydown: whenKeys(o, own.run) },
      choices.map(([label, ts], i) => resultRow(o, null, i, [h('kbd', { class: 'num' }, String(i + 1)), h('div', { class: 'rmeta' }, h('b', {}, label)), h('time', {}, `${dayLabel(ts)} ${timeLabel(ts)}`)])),
      own.row),
  ];
}

/** The chat's messages still waiting for their time, under its last message, each can go now or be dropped. */
export function laterBubbles(r: Room, m: RoomModel) {
  const mine = laterItems().filter((it) => it.room === r.id && !it.sent).sort((a, b) => a.at - b.at || a.seq - b.seq);
  return mine.map((it) => {
    const late = !it.failed && it.at < Date.now() - 90e3;
    const label = it.failed ? T`Neodoslalo sa: ${it.error || 'chyba'}` : late ? T('Čaká na server…') : T`Odíde ${dayLabel(it.at)} ${timeLabel(it.at)}`;
    const ev = { event_id: it.id, type: 'm.room.message', pending: true, sender: S.userId!, origin_server_ts: it.at, content: it.content };
    return h('div', { class: `msg mine later${it.failed ? ' failed' : ''}`, 'data-event': it.id },
      h('div', { class: 'mrow' }, h('div', { class: 'bubble' }, bubbleBody(r, m, ev), h('span', { class: 'mtime' }, label))),
      h('div', { class: 'lateracts' },
        h('button', { onclick: () => saveLater((list) => list.map((x) => (x.id === it.id ? { ...x, at: Date.now(), failed: undefined, error: undefined } : x))) }, it.failed ? T('Skúsiť znova') : T('Poslať teraz')),
        h('button', { onclick: () => (it.batch?.startsWith('bc-') ? bcDropPerson(it.batch) : saveLater((list) => list.filter((x) => x.id !== it.id))) }, T('Zrušiť'))));
  });
}
