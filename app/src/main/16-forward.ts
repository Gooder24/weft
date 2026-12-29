import type { Content, Ev, Overlay, Room, RoomModel } from '../types.ts';
import { T } from '../i18n.ts';
import { icon } from '../icons.ts';
import { noteRead, S, TIMELINE_TYPES, appOf, call, callOf, chatPickRow, chatPicks, cmdInput, contentOf, fileGet, forwardMailRows, groupOf, h, inboxState, isHeld, isRedacted, mediaPath, norm, noteHeldReply, openForward, openOverlay, pickResults, plainBody, pollIn, preview, q, readUpTo, relayItems, render, roomCut, roomModel, roomTitle, saveRelay, select, sendAgain, setChatState, shareLink, shownPart, timelineOf, txnId, MAIL_APPS, mailOpened, type RelayItem, missedUnder, renderViewer, listWaits, workTimes } from './all.ts';
// ------------------------------------------------------------------ forward: a message again, in another chat
/** The content a forwarded copy carries: its text (msgtype m.text) or its file, as Matrix keeps it. */
type FwdContent = { msgtype: string; body: string; [k: string]: unknown };
type FwdState = 'sending' | 'sent' | 'waiting' | 'failed';
/** A forwarded copy's note over the message box (S.forwards): it follows the copy's bubble in the chat it went to. */
type FwdNote = { id: string; from: string; to: string; content: FwdContent; state: FwdState; txn?: string; gone?: ReturnType<typeof setTimeout> };
/** One page of a room's messages around an event (receiptSafe). */
type Page = { chunk?: Ev[]; end?: string };

/** What forwarding `ev` sends: its text (as it reads now, without the quote it answers or mentions of this chat's
 *  people) or its file (the same upload, no new one). null when it is nothing Weft can send again (a poll, a call).
 *  A shared post or reel is not this: its address goes into a message box instead (openForward). */
export function forwardContent(m: RoomModel, ev: Ev): FwdContent | null {
  // Archive rows are no Matrix events (their files live in the archive), so like the hover bar they are not offered.
  if (ev.archived || ev.type !== 'm.room.message' || isRedacted(m, ev) || pollIn(ev, ev.content) || callOf(ev)) return null;
  const c: Content = contentOf(m, ev);
  if (['m.text', 'm.notice', 'm.emote'].includes(c.msgtype as string)) {
    const body = plainBody(c).trim(); // an edit's new text has no quote to cut
    return body ? { msgtype: 'm.text', body } : null;
  }
  if (!['m.image', 'm.video', 'm.audio', 'm.file'].includes(c.msgtype as string) || !(c.url || c.file?.url)?.startsWith('mxc://')) return null;
  const { msgtype, body, filename, info, url, file, 'org.matrix.msc3245.voice': voice, 'org.matrix.msc1767.audio': audio } = c;
  return structuredClone(Object.fromEntries(Object.entries({ msgtype, body: body || filename || 'file', filename, info, url, file,
    'org.matrix.msc3245.voice': voice, 'org.matrix.msc1767.audio': audio }).filter(([, v]) => v !== undefined))) as FwdContent;
}
/** „Preposlať…“ on a message: a shared post's address into a message box, anything else as a copy to a picked chat. */
export function forwardMessage(r: Room, ev: Ev) {
  const m = roomModel(r);
  const link = isRedacted(m, ev) ? '' : shareLink(contentOf(m, ev));
  if (link) return openForward(link);
  openOverlay('forward', { room: r.id, event: ev.event_id }); // one Weft cannot send says so
}
/** Ctrl+J „Preposlať poslednú správu…“: the open chat's newest message, a merged chat's included. */
export function forwardLast(r: Room) {
  const t = timelineOf(r);
  const ev = t.msgs.findLast((x: Ev) => !x.pending && !isRedacted(roomModel(t.roomOf(x)), x));
  if (ev) forwardMessage(t.roomOf(ev), ev);
}
export function forwardCopyView(o: Overlay) {
  const from = S.rooms.get(o.room as string);
  const ev = from && roomModel(from).byId.get(o.event as string);
  const content = ev && forwardContent(roomModel(from as Room), ev);
  const words: string[] = norm(o.query).split(/\s+/).filter(Boolean);
  // The list is taken once: a message arriving or a chat leaving meanwhile must not move another chat under the highlight.
  o.pool ||= chatPicks('', [o.room as string]);
  const file = content?.msgtype !== 'm.text' && content?.url ? { url: String(content.url), name: String(content.filename || content.body), mimetype: String((content.info as { mimetype?: string } | undefined)?.mimetype || '') } : null;
  const mail = forwardMailRows(o, content && (file ? { file, text: content.filename && content.body !== content.filename ? content.body : '' } : content.msgtype === 'm.text' ? { text: content.body } : null));
  const list = shownPart(o, o.pool!.filter((x) => words.every((w) => norm(`${roomTitle(x)} ${appOf(x.app)?.name || ''}`).includes(w))), 40);
  // A chat that left while the picker was open stays in its place, but cannot be picked.
  o.flat = content ? list.map((x: Room) => () => { if (S.rooms.get(x.id) !== x) return; S.overlay = null; forwardCopy(from as Room, x, content); }) : [];
  if (mail) o.flat = mail.go;
  if ((o.index as number) >= o.flat!.length) o.index = 0;
  const what = !content ? '' : content.msgtype === 'm.text' ? content.body.replace(/\s+/g, ' ') : content.body;
  return [
    cmdInput(o, T('Preposlať do… (meno alebo e-mail)')),
    h('div', { class: 'rsec fwdwhat' }, content ? (what.length > 80 ? `${what.slice(0, 80)}…` : what) : T('Táto správa sa nedá preposlať.')),
    mail ? [mail.head, pickResults(o, mail.rows)] : pickResults(o, list.length && content
      ? list.map((x: Room, i: number) => chatPickRow(o, x, i, S.rooms.get(x.id) === x ? '' : ' dim'))
      : content ? h('div', { class: 'empty' }, T('Taký chat sa nenašiel.')) : null),
  ];
}
/** Sends the copy into `to` as Karchi's own message; the chat it came from says where it went, and a copy that did
 *  not go stays in `to` as „neodoslané“ with „Znova odoslať“. */
export async function forwardCopy(from: Room, to: Room, content: FwdContent) {
  noteHeldReply(to);
  const note: FwdNote = { id: txnId(), from: from.id, to: to.id, content, state: 'sending' };
  S.forwards = [...(S.forwards || []), note];
  const sending = sendAgain(to, 'm.room.message', content, async () => content);
  note.txn = [...to.pending.values()].find((x) => x.content === content)?.event_id; // sendAgain's bubble, made at once
  await sending;
  render();
}
/** Follows the copy's own bubble in `to` by its transaction id (the outbox keeps it; „Znova odoslať“ makes a new
 *  bubble with the same content object). A bubble that leaves after it was on its way went out; one that leaves after
 *  it failed was dropped („Zahodiť“), so it did not go. */
export function forwardState(it: FwdNote): FwdState {
  const r = S.rooms.get(it.to);
  if (!r) return (it.state = it.state === 'sent' ? 'sent' : 'failed'); // the chat left before its copy was seen going
  const p = r.pending.get(it.txn as string) || [...r.pending.values()].find((x) => x.content === it.content);
  // Its content too: a retry that waits for the network is queued with a rebuilt copy, and the next one shows that.
  if (p) { it.txn = p.event_id; it.content = p.content as FwdContent; it.state = p.failed ? 'failed' : p.waiting ? 'waiting' : 'sending'; }
  else if (it.state !== 'failed') it.state = 'sent';
  return it.state;
}
export const forwardDrop = (it: FwdNote) => { clearTimeout(it.gone); S.forwards = (S.forwards || []).filter((x) => x !== it); };
/** Over the message box, in sight wherever the chat is scrolled: where a forwarded message went, or that it did not. */
export function forwardBar(rooms: Room[]) {
  const states = new Map(((S.forwards || []) as FwdNote[]).map((it) => [it, forwardState(it)] as const)); // every note follows its copy, also while its chat is not open
  const ids = new Set(rooms.map((x) => x.id));
  const notes = ((S.forwards || []) as FwdNote[]).filter((it) => ids.has(it.from)).map((it) => {
    const to = S.rooms.get(it.to);
    const name = to ? roomTitle(to) : 'chat';
    const state = states.get(it)!;
    // „Preposlané“ goes after a while, however late the copy went (the outbox sends it once the network is back).
    if (state === 'sent' && !it.gone) it.gone = setTimeout(() => { S.forwards = (S.forwards || []).filter((x) => x !== it); render(); }, 8000);
    const label = state === 'sending' ? T`Preposiela sa do chatu ${name}…` : state === 'sent' ? T`Preposlané do chatu ${name}`
      : state === 'waiting' ? T`Preposlanie do chatu ${name} odíde, keď bude sieť` : T`Preposlanie do chatu ${name} neodišlo`;
    return h('div', { class: `replybar fwdnote${state === 'failed' ? ' failed' : ''}`, 'data-key': `fwd:${it.id}` }, h('span', {}, label),
      to ? h('button', { class: 'ghost', onclick: () => { forwardDrop(it); select(to.id); } }, T('Otvoriť')) : null,
      h('button', { class: 'ghost', title: T('Zavrieť'), onclick: () => { forwardDrop(it); render(); } }, icon('close')));
  });
  return notes.length ? h('div', { class: 'fwdnotes', 'data-key': '__fwd' }, notes) : null;
}

export async function copyLink(link: string) {
  try { await navigator.clipboard.writeText(link); } catch { prompt(T('Odkaz:'), link); }
}

/** What „Kopírovať“ takes from a message: a photo as a picture, another file as the file itself (the desktop app
 *  only: a page cannot put a file on the clipboard), anything else as its text as it reads now. */
export function copyKind(m: RoomModel, ev: Ev): 'image' | 'file' | 'text' | null {
  if (isRedacted(m, ev) || callOf(ev)) return null;
  const c = contentOf(m, ev);
  const url = c.url || '';
  if ((c.msgtype === 'm.image' || ev.type === 'm.sticker') && url) return 'image';
  if (['m.video', 'm.audio', 'm.file'].includes(c.msgtype as string) && url) return window.desktop?.copyFile ? 'file' : null;
  return copyText(m, ev) ? 'text' : null;
}
function copyText(m: RoomModel, ev: Ev) {
  const c = contentOf(m, ev);
  const poll = pollIn(ev, c);
  if (poll) return [poll.question, ...poll.answers.map((a) => `- ${a.text}`)].join('\n');
  return plainBody(c).trim();
}
/** The note „Skopírované“ (or why not) under the open chat's last message, in the viewer or an EduPage thread's head, for a moment. */
export let copyNote: string | null = null;
let copyNoteGone: ReturnType<typeof setTimeout> | undefined;
// Over an open photo only the viewer is drawn; the chat under it is drawn when it closes.
const noteDraw = () => {
  if (S.overlay?.kind !== 'image') return render();
  missedUnder();
  renderViewer();
};
function noteCopy(text: string) {
  copyNote = text;
  clearTimeout(copyNoteGone);
  copyNoteGone = setTimeout(() => { copyNote = null; noteDraw(); }, 2500);
  noteDraw();
}
/** A picture as PNG, the one picture type every clipboard takes. */
async function asPng(blob: Blob) {
  if (blob.type === 'image/png') return blob;
  const bmp = await createImageBitmap(blob);
  const canvas = h('canvas', { width: bmp.width, height: bmp.height }) as HTMLCanvasElement;
  canvas.getContext('2d')!.drawImage(bmp, 0, 0);
  bmp.close();
  return new Promise<Blob>((ok, no) => canvas.toBlob((b) => (b ? ok(b) : no(new Error('png'))), 'image/png'));
}
export async function fileOf(url: string) {
  const res = await fileGet(mediaPath(url));
  if (!res.ok) throw new Error(String(res.status));
  return res.blob();
}
/** „Kopírovať“ on a message (its ⋯ menu, a right click, Ctrl+C on a picked one). */
export async function copyMessage(r: Room, ev: Ev) {
  const m = roomModel(r);
  const kind = copyKind(m, ev);
  if (!kind) return;
  const c = contentOf(m, ev);
  if (kind !== 'text') return copyFile(kind, () => fileOf(c.url!), String(c.filename || c.body || 'subor'));
  await copyPlain(copyText(m, ev));
}
/** Text onto the clipboard, with the note (marked text, an EduPage message). */
export async function copyPlain(text: string) {
  try {
    await navigator.clipboard.writeText(text);
    noteCopy(T('Skopírované'));
  } catch {
    noteCopy(T('Nepodarilo sa skopírovať'));
  }
}
/** A photo onto the clipboard as a picture, another file (the desktop app only) as the file; also the viewer's Ctrl+C. */
export async function copyFile(kind: 'image' | 'file', blob: () => Promise<Blob>, name: string) {
  try {
    if (kind === 'image') {
      // The item is handed over at once, its picture as a promise: the click's permission does not wait for the download.
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob().then(asPng) })]);
      noteCopy(T('Fotka je skopírovaná'));
    } else {
      if (!window.desktop?.copyFile) throw new Error('no shell');
      await window.desktop.copyFile({ name, bytes: new Uint8Array(await (await blob()).arrayBuffer()) });
      noteCopy(T('Súbor je skopírovaný'));
    }
  } catch {
    noteCopy(T('Nepodarilo sa skopírovať'));
  }
}

/** "Keď odpíše, ukázať…": waits from Karchi's message `ev` (or his last one in the chat) and asks which chat gets it. */
export function openRelay(r: Room, ev: Ev | null = null) {
  if (!r || r.archiveOnly) return;
  const g = groupOf(r.id);
  const rooms = g ? g.rooms : [r.id];
  const anchor = ev || rooms.map((id: string) => S.rooms.get(id)).filter(Boolean)
    .flatMap((x: Room | undefined) => roomModel(x!).messages.filter((m: Ev) => m.sender === S.userId && m.event_id.startsWith('$')))
    .sort((a: Ev, b: Ev) => a.origin_server_ts - b.origin_server_ts).at(-1);
  openOverlay('relay', { room: r.id, rooms, event: anchor?.event_id || null, ts: anchor?.origin_server_ts || Date.now() });
}
export function relayPickView(o: Overlay) {
  const from = S.rooms.get(o.room as string);
  const list = shownPart(o, chatPicks(o.query as string, o.rooms as string[]), 40);
  o.flat = list.map((x: Room) => () => { S.overlay = null; startRelay(o, x.id); });
  if ((o.index as number) >= o.flat!.length) o.index = 0;
  const name = from ? roomTitle(from) : 'chat';
  return [
    cmdInput(o, o.draft ? T`Keď ${name} odpíše, obrázok odpovede ako koncept do… (meno)` : T`Keď ${name} odpíše, obrázok odpovede pôjde do… (meno)`),
    h('div', { class: 'chips relayopts' }, relayOpts.map(([key, keys]) => h('button', {
      type: 'button', class: `chip${o[key] ? ' on' : ''}`, 'aria-pressed': String(!!o[key]), title: keys,
      onclick: () => { relayToggle(o, key); document.querySelector<HTMLElement>('.cmd .cmdinput')?.focus(); },
    }, key === 'draft' ? T('Len koncept') : T('Ukázať meno a fotku')))),
    pickResults(o, list.length ? list.map((x: Room, i: number) => chatPickRow(o, x, i)) : h('div', { class: 'empty' }, T('Taký chat sa nenašiel.'))),
  ];
}
/** The picker's two choices: by default the picture is sent at once and hides the other side's name and photo. */
export const relayOpts: [string, string][] = [['draft', 'Alt+K'], ['who', 'Alt+M']];
export function relayToggle(o: Overlay, key: string) { o[key] = !o[key]; render(); }
export function startRelay(o: Overlay, to: string) {
  const now = Date.now();
  const item = { id: crypto.randomUUID(), room: o.room, ...(o.rooms!.length > 1 ? { rooms: o.rooms } : {}), from_event: o.event, from_ts: o.ts,
    to_room: to, note: '', send: !o.draft, who: !!o.who, at: now, expires: now + 7 * 864e5, status: 'waiting', by: 'weft' };
  saveRelay((list: RelayItem[]) => [...list, item as RelayItem]).catch(() => alert(T('Sledovanie sa nepodarilo uložiť. Skús to znova.')));
}
/** Under a chat's last message: what waits for an answer here, and what did not work out, each with a way out. */
export function relayBar(rooms: Room[]) {
  const ids = new Set(rooms.map((x) => x.id));
  const mine = (relayItems() as RelayItem[]).filter((it: RelayItem) => (it.rooms || [it.room]).some((id) => ids.has(id))
    && (it.status === 'waiting' || (it.status === 'failed' && !it.seen)));
  return mine.map((it: RelayItem) => {
    const to = S.rooms.get(it.to_room);
    const name = to ? roomTitle(to) : 'chat';
    return h('div', { class: `cnote relay${it.status === 'failed' ? ' failed' : ''}`, 'data-key': `relay:${it.id}` },
      it.status === 'failed' ? T`Obrázok odpovede pre ${name} sa nepodaril: ${it.error || 'chyba'}`
        : it.send ? T`Čaká na odpoveď → obrázok pôjde do chatu ${name}` : T`Čaká na odpoveď → koncept do chatu ${name}`,
      h('button', { class: 'ghost', onclick: () => saveRelay((list: RelayItem[]) => list.map((x: RelayItem) => (x.id !== it.id ? x
        : it.status === 'failed' ? { ...x, seen: true } : { ...x, status: 'cancelled', done_at: Date.now() }))) }, it.status === 'failed' ? 'OK' : T('Zrušiť')));
  });
}

/** Tells the network Karchi read the chat, as Beeper does when a chat is open. */
export function markRoomRead(r: Room, force = false) {
  // Mail is read in Weft only (the archive is read-only): the newest mail of the thread is kept as seen, wherever it was
  // opened (Ctrl+é, Ctrl+K, Maily, outside a reading window), so it never comes into the inbox as new later (Karchi,
  // 2026-12-22: „keď dám seen tak som si logicky ten mail pozrel“).
  if (r?.archiveOnly && MAIL_APPS.includes(r.app as string) && !r.archiveLastMine && !mailOpened(r) && (force || !preview())) { const seen = r.archiveLast || 0; setTimeout(() => { if ((inboxState()[r.id]?.seen || 0) < seen) setChatState(r.id, { seen }, !listWaits); }); }
  if (r?.archiveOnly || (preview() && !force)) return; // Karchi's own „Prečítané“ goes out at once
  // A receipt there tells WhatsApp Karchi saw the person's status: they would find him among its viewers.
  if (r?.statusRoom) return;
  // Member events are kept for the chat's history lines; a bridge may not map a receipt on one to a message.
  // A message waiting for its batch is not read: the receipt stops before it (an archived one too), so its sender
  // sees no "seen".
  const cut = roomCut(r);
  // Every redraw of the open chat comes here: what it holds is gone through once.
  const work = workTimes();
  if (r.readLast?.version !== r.version || r.readLast.cut !== cut || r.readLast.work !== work)
    r.readLast = { version: r.version, cut, work, ev: readUpTo([...r.events.values()].filter((ev) => ev.type !== 'm.room.redaction' && ev.type !== 'm.room.member'), cut) };
  const last = r.readLast.ev;
  if (!last || last.event_id === r.readSent) return;
  if (!force && (document.visibilityState !== 'visible' || !document.hasFocus())) return;
  if (!r.unread && r.receipts.get(S.userId as string) === last.event_id) return;
  r.unread = 0;
  r.readAt = Math.max(r.readAt, cut === Infinity ? Date.now() : 0, last.origin_server_ts);
  r.readTo = Math.max(r.readTo, last.origin_server_ts);
  noteRead(r.id, last.event_id);
  // Offline only this window knows; the receipt goes out after reconnecting, checked again then.
  if (S.offline) return (S.readLater ||= new Map<string, string>()).set(r.id, last.event_id);
  if (r.readCheck !== `${last.event_id} ${cut}`) return sendReceipt(r, last.event_id);
}

/** Sends his receipt on an event. While messages wait, memory may lack one before it (a limited sync emptied the
 *  room, the kept copy has only its newest events, a jump loaded older ones apart), so the server's own timeline from
 *  the event back to his last receipt, or to the cut, is read first: a waiting message there stops it. */
export async function sendReceipt(r: Room, eventId: string) {
  const cut = roomCut(r);
  const check = r.readCheck = `${eventId} ${cut}`;
  try {
    if (cut !== Infinity && !(await receiptSafe(r, eventId, cut))) return;
    if (r.readCheck !== check) return;
    r.readSent = eventId;
    await call('POST', `/rooms/${q(r.id)}/receipt/m.read/${q(eventId)}`, {});
    noteRead(r.id, eventId, true);
  } catch {
    if (r.readSent === eventId) r.readSent = '';
    // The server did not answer: asked again in half a minute, not on every render.
    setTimeout(() => { if (r.readCheck === check) r.readCheck = ''; }, 30000);
  }
}

export async function receiptSafe(r: Room, eventId: string, cut: number) {
  const mine = r.receipts.get(S.userId as string);
  const filter = q(JSON.stringify({ types: TIMELINE_TYPES }));
  const ctx = await call<{ start?: string }>('GET', `/rooms/${q(r.id)}/context/${q(eventId)}?limit=0&filter=${filter}`);
  const seen: Ev[] = [];
  let from: string | null | undefined = ctx.start;
  let reached = false;
  for (let page = 0; page < 10 && from && !reached; page++) {
    const data: Page = await call<Page>('GET', `/rooms/${q(r.id)}/messages?dir=b&limit=100&from=${q(from)}&filter=${filter}`);
    if (!Array.isArray(data.chunk)) return false; // a broken answer proves nothing
    for (const ev of data.chunk) {
      if (ev.event_id === mine || ev.origin_server_ts <= cut) { reached = true; break; }
      seen.push(ev);
    }
    // No `end` is the room's beginning; an empty page may still go on, a token that does not move proves nothing.
    if (!data.end) reached = true;
    from = data.end && data.end !== from ? data.end : null;
  }
  if (!reached) return false;
  return !seen.some((ev) => ev.type !== 'm.room.redaction' && ev.type !== 'm.room.member' && isHeld(ev, cut));
}
window.addEventListener('focus', () => S.view === 'main' && render());
