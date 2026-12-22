import { T } from '../i18n.ts';
import { icon } from '../icons.ts';
import type { Ev, Overlay, Room } from '../types.ts';
import { EDU_NEW, S, UNDO_MS, appOf, autosize, connectorTakes, dayLabel, discardNew, dropStashed, entryAvatar, entryOf,
  entryRooms, h, hiddenHere, isConnector, isMailDraft, isNew, isRedacted, laterItems, liveChat, mailHolds, memberName, messageSummary, mirrorMark,
  offered, openOverlay, phoneChat, render, roomModel, roomTitle, saveStashEdit, select, sendStashed, stashNow, stashSends, stashedTitle, takeNew,
  takeStashed, timeLabel, undoStashDrop, unsendStashed, type NewStash } from './all.ts';
import { botElsewhere } from './63-discord-bot.ts';
// ------------------------------------------------------------------ „Na schválenie“: what agents drafted, one card at a time
// `weft draft` leaves a reply in its chat's stash; here all of them stand in one place, each with the last messages it
// answers, so Karchi sends, edits or throws them away without opening the chats. The drafts stay in „Odložené“ as
// before. A sent one waits UNDO_MS on asus first, so „Vrátiť“ still stops it. What waits for a reading window is never
// shown, only counted, and such a draft (or one older than the chat's newest message) goes on a second press.

type Draft = ReturnType<typeof stashNow>['items'][number];
type Press = KeyboardEvent & { target: HTMLElement; currentTarget: HTMLElement };
/** An edited draft is a new item (`from` its first one): the card goes on with it. */
const origin = (it: Draft) => String(it.from || it.id);
/** When its agent wrote it: an edit makes a new `at`, `pos` keeps the old one. */
const written = (it: Draft) => Math.min(it.at || 0, it.pos ?? Infinity);
/** Text typed into the cards and not saved yet, by `origin`: a list closed by another window loses nothing. */
const typed = new Map<string, string>();

/** When a draft handed over goes (0: it was not): by this window or another one. */
function going(it: Draft) {
  const mine = stashSends()[it.id];
  const x = laterItems().find((y) => y.id === `stash-${it.id}`);
  return mine ? mine.at : x && !x.sent && !x.failed ? x.at : 0;
}
const drafts = () => stashNow().items.filter((it) => it.by && !hiddenHere.has(it.id) && (isNew(it.room) ? !mailHolds(it.id) : S.rooms.has(it.room)))
  .sort((a, b) => written(a) - written(b));
const waiting = () => drafts().filter((it) => !going(it));

/** Whether it can go straight from the card. A mail, an EduPage message and one with files open where he sees whom
 *  and what they send. */
function sendable(it: Draft) {
  const r = S.rooms.get(it.room);
  return !!r && !isMailDraft(it) && liveChat(r) && r.app !== 'edupage' && (!isConnector(r) || phoneChat(r) || connectorTakes(r)) && !botElsewhere(r) && !it.files?.length && offered.later();
}
const isMail = (it: Draft) => isMailDraft(it) || (isNew(it.room) && it.room !== EDU_NEW);
const titleOf = (it: Draft) => (isNew(it.room) ? stashedTitle(it as unknown as NewStash) : entryOf(it.room)?.title || roomTitle(S.rooms.get(it.room)!));

const stamp = (ts: number) => (dayLabel(ts) === T('dnes') ? '' : `${dayLabel(ts)} `) + timeLabel(ts);

/** The last messages of its chat over all its networks, without those that wait for a window (`held` counts them). */
function talk(it: Draft) {
  const e = entryOf(it.room);
  const parts = entryRooms(e).length ? entryRooms(e) : ([S.rooms.get(it.room)].filter(Boolean) as Room[]);
  const lines: { r: Room; ev: Ev; text: string }[] = [];
  let held = 0;
  if (sendable(it) || it.files?.length || S.rooms.get(it.room)?.app === 'discordbot') for (const r of parts) {
    const m = roomModel(r);
    held += m.held;
    for (const ev of m.messages.filter((x) => !isRedacted(m, x)).slice(-4)) lines.push({ r, ev, text: messageSummary(m, ev) });
  }
  return { held, lines: lines.sort((a, b) => a.ev.origin_server_ts - b.ev.origin_server_ts).slice(-4) };
}
/** Why he should look again before it goes, and a key of what he was told (new news asks again). */
function doubt(it: Draft, { held, lines }: ReturnType<typeof talk>) {
  const last = lines.filter((x) => !mirrorMark(x.ev)).at(-1)?.ev;
  const late = last && last.origin_server_ts > written(it) ? last : null;
  const why = [late ? (late.sender === S.userId ? T('Medzitým si sem už písal.') : T('Od napísania konceptu tu pribudla správa.')) : '',
    held ? T`Na okno na čítanie tu čaká správ: ${held}.` : ''].filter(Boolean).join(' ');
  return why && { why, key: `${origin(it)}|${late?.event_id || ''}|${held}` };
}

export const openApprove = () => openOverlay('approve');
export const approveTools = () => (waiting().length ? [[T('Na schválenie'), 'koncepty od agentov schvalit poslat approve drafts', '', openApprove]] : []);
/** Its row at the bottom of the side list, only while something waits. */
export function approveLink() {
  const n = waiting().length;
  return n ? h('button', { class: 'sidesec', 'data-key': 'approve', title: T('Čo pripravili agenti a čaká na teba'), onclick: openApprove },
    h('b', {}, T('Na schválenie')), h('span', { class: 'n' }, String(n)), h('span', { class: 'chev' }, icon('chevron-right'))) : null;
}

const cardEl = () => document.querySelector<HTMLElement>('.apmain');
/** Saves what he typed into the card; the draft as it is now. */
function keep(it: Draft) {
  const text = typed.get(origin(it))?.trim();
  typed.delete(origin(it));
  return (text && text !== it.body.trim() && saveStashEdit(it, text)) || it;
}
function move(o: Overlay, by: number) {
  const list = waiting();
  if (list[o.index!]) keep(list[o.index!]!);
  cardEl()?.focus();
  o.index = (o.index! + by + list.length) % (list.length || 1);
  o.sel = null;
  render();
}
/** Into the chat's box, or the mail or EduPage form, where he goes on with it. */
function take(draft: Draft) {
  const it = keep(draft);
  const r = S.rooms.get(it.room);
  S.overlay = null;
  if (isNew(it.room) || r?.app === 'edupage') return void takeNew({ ...it, room: isNew(it.room) ? it.room : EDU_NEW } as unknown as NewStash);
  select(it.room);
  if (r && (isMailDraft(it) || sendable(it) || it.files?.length)) void takeStashed(r, it);
}
function send(o: Overlay, draft: Draft) {
  if (!sendable(draft)) return take(draft);
  const ask = doubt(draft, talk(draft));
  if (ask && o.sure !== ask.key) { o.sure = ask.key; return render(); }
  if (!(typed.get(origin(draft)) ?? draft.body).trim()) return;
  cardEl()?.focus();
  const it = keep(draft);
  o.sel = null; // the next one takes its place
  sendStashed(S.rooms.get(it.room)!, it, UNDO_MS);
  setTimeout(() => { if (S.overlay?.kind === 'approve') render(); }, UNDO_MS + 50); // „Vrátiť“ goes
}
function discard(o: Overlay, it: Draft) {
  if (isNew(it.room)) return discardNew(`stash:${it.id}`);
  typed.delete(origin(it));
  cardEl()?.focus();
  o.sel = null;
  dropStashed(S.rooms.get(it.room)!, it);
}
/** The newest of what he sent (while it waits) or threw away comes back. */
function undo(o: Overlay) {
  const now = Date.now();
  const sent = drafts().filter((it) => (stashSends()[it.id]?.at || 0) > now).sort((a, b) => going(b) - going(a))[0];
  const gone = S.stashUndo && S.stashUndo.until > now ? S.stashUndo : null;
  if (gone && (!sent || gone.until - 15000 > going(sent) - UNDO_MS)) { undoStashDrop(); o.sel = S.stashSel; return render(); }
  if (sent) back(o, sent);
}
/** A sent one back into the list, and its card in sight once asus has let it go. */
const back = (o: Overlay, it: Draft) => void unsendStashed(it.id).then(() => { o.sel = origin(it); render(); });
function edit() {
  const box = document.querySelector<HTMLTextAreaElement>('.approve textarea');
  if (box) { box.focus(); box.setSelectionRange(box.value.length, box.value.length); }
}
function keys(e: Press, o: Overlay, it: Draft | undefined) {
  if (e.isComposing) return;
  const mod = e.ctrlKey || e.metaKey;
  const key = e.key.toLowerCase();
  const run = (fn: () => unknown) => { e.preventDefault(); e.stopPropagation(); fn(); };
  if (mod && key === 'enter') return run(() => it && send(o, it));
  if (e.target.tagName === 'TEXTAREA') {
    if (key === 'escape') run(() => { if (it) keep(it); cardEl()?.focus(); render(); });
    return;
  }
  if (mod && key === 'z') return run(() => undo(o));
  if (mod || e.altKey) return;
  if (key === 'arrowdown' || key === 'arrowright') return run(() => move(o, 1));
  if (key === 'arrowup' || key === 'arrowleft') return run(() => move(o, -1));
  if (!it || (key === 'enter' && e.target.closest('button'))) return; // a focused button keeps its Enter
  if (key === 'enter') return run(() => take(it));
  if (key === 'e' || key === 'f2') return run(edit);
  if (key === 'delete' || key === 'backspace') return run(() => discard(o, it));
}

function card(o: Overlay, it: Draft, said: ReturnType<typeof talk>, ask: ReturnType<typeof doubt>) {
  const e = entryOf(it.room);
  const mail = it.mail as { subject?: string } | undefined;
  const net = isNew(it.room) ? '' : appOf(S.rooms.get(it.room)!.app)?.name;
  const at = written(it);
  const failed = S.stashNote?.room === it.room ? S.stashNote.text : '';
  return h('div', { class: 'apcard', 'data-key': `ap:${origin(it)}` },
    h('div', { class: 'apwho' }, e && !isNew(it.room) ? entryAvatar(e) : h('span', { class: 'sidedraft' }, icon(isMail(it) ? 'mail' : 'users')),
      h('div', { class: 'rmeta' }, h('b', {}, titleOf(it)), h('small', {}, [net, T`od ${it.by === 'agent' ? T('agenta') : it.by!}`, stamp(at), it.from ? T('upravené') : ''].filter(Boolean).join(' · ')))),
    said.lines.length ? h('div', { class: 'aptalk' }, said.lines.map(({ r, ev, text }) => h('p', { 'data-key': ev.event_id },
      h('small', {}, `${ev.sender === S.userId ? T('Ty') : memberName(r, ev.sender)} · ${stamp(ev.origin_server_ts)}`), h('span', {}, text)))) : null,
    mail?.subject ? h('p', { class: 'apwhy' }, T`Predmet: ${mail.subject}`) : null,
    it.why ? h('p', { class: 'apwhy' }, T`Prečo: ${String(it.why).slice(0, 300)}`) : null,
    // A mail and an EduPage message are edited in their form.
    sendable(it) ? h('textarea', { class: 'stashedit', rows: 2, value: typed.get(origin(it)) ?? it.body, 'data-root': '__overlay-approve', 'aria-label': T('Text konceptu'),
      oninput: (ev: Event) => { const box = ev.target as HTMLTextAreaElement; typed.set(origin(it), box.value); autosize(box); },
      onblur: () => queueMicrotask(() => { const now = waiting().find((x) => origin(x) === origin(it)); if (now) keep(now); }) })
      : h('div', { class: 'aptext' }, it.body, (it.files || []).map((f) => h('small', {}, f.name))),
    ask || failed ? h('p', { class: 'apwarn' }, [failed, ask && ask.why, ask && o.sure === ask.key ? T('Ctrl+Enter ešte raz a pošle sa.') : ''].filter(Boolean).join(' ')) : null);
}
/** A sent one until it is out: it can still come back for UNDO_MS. */
function sentRow(o: Overlay, it: Draft) {
  const stays = (stashSends()[it.id]?.at || 0) > Date.now();
  return h('div', { class: 'stashinfo', 'data-key': `out:${it.id}` }, h('span', {}, `${titleOf(it)} · ${stays ? T('odíde o pár sekúnd') : T('odosiela sa…')}`),
    stays ? h('button', { class: 'ghost', title: 'Ctrl+Z', onclick: () => back(o, it) }, icon('undo'), h('span', {}, T('Vrátiť'))) : null);
}
export function approveView(o: Overlay) {
  const list = waiting();
  const at = list.findIndex((x) => origin(x) === o.sel || x.id === o.sel);
  o.index = at >= 0 ? at : Math.max(0, Math.min(o.index || 0, list.length - 1));
  const it = list[o.index];
  o.sel = it ? origin(it) : null;
  const direct = it && sendable(it);
  const said = it && talk(it);
  const ask = it && direct ? doubt(it, said!) : '';
  const dropped = S.stashUndo && S.stashUndo.until > Date.now() ? S.stashUndo : null;
  return [
    h('div', { class: 'rsec' }, T('Na schválenie'), list.length > 1 ? ` · ${o.index + 1} / ${list.length}` : ''),
    h('div', { class: 'apmain', tabindex: -1, 'data-root': '__overlay', onkeydown: (e: Press) => keys(e, o, it) },
      h('div', { class: 'apbody', 'data-scroll': `approve:${o.sel}` }, it ? card(o, it, said!, ask) : h('div', { class: 'empty' }, T('Nič nečaká na schválenie.'))),
      drafts().filter(going).map((x) => sentRow(o, x)),
      dropped ? h('div', { class: 'stashinfo', 'data-key': 'dropped' }, h('span', {}, T('Odložený koncept je zmazaný.')),
        h('button', { class: 'ghost', title: 'Ctrl+Z', onclick: () => undo(o) }, icon('undo'), h('span', {}, T('Vrátiť')))) : null,
      it ? h('div', { class: 'apacts', 'data-key': 'acts' },
        h('button', { class: 'primary', title: 'Ctrl+Enter', onclick: () => send(o, it) }, !direct ? (isMail(it) ? T('Otvoriť mail') : T('Otvoriť')) : ask && o.sure === ask.key ? T('Naozaj poslať') : T('Poslať')),
        direct ? h('button', { class: 'ghost', title: 'Enter', onclick: () => take(it) }, T('Do chatu')) : null,
        h('button', { class: 'ghost', title: 'Delete', onclick: () => discard(o, it) }, T('Zahodiť')),
        list.length > 1 ? h('span', { class: 'apnav' }, h('button', { class: 'filter', title: T('Predošlý (↑)'), 'aria-label': T('Predošlý'), onclick: () => move(o, -1) }, icon('chevron-left')),
          h('button', { class: 'filter', title: T('Ďalší (↓)'), 'aria-label': T('Ďalší'), onclick: () => move(o, 1) }, icon('chevron-right'))) : null) : null,
      it ? h('div', { class: 'rnote dim aphint' }, direct ? T('Ctrl+Enter poslať · E upraviť · Enter do chatu · Del zahodiť · ↑↓ ďalší') : T('Enter otvoriť · Del zahodiť · ↑↓ ďalší')) : null),
  ];
}
