import type { Content, Ev, MediaInfo, Obj, Room, RoomModel } from '../types.ts';
import { T, LOCALE } from '../i18n.ts';
import { icon, typingDots } from '../icons.ts';
import { classify } from '../links.ts';
import { settleTies } from '../page-order.ts';
import { strangerYes, carryMore, sk, shipmentOf, shipmentsInFeed, ApiError, DISCORD_POLL, EDU_MAX_FILE, POLL_START, RESEND_OF, RETRY_MS, S, TIMELINE_TYPES, appOf, board, boxFrom, call, callButtonTarget, callLabel, callOf, contentOf, deleteDraft, doneBoxStash, eduChoice, eduNew, entryOf, findIn, goOffline, h, hiddenApps, isChat, isHeld, isNetErr, isRedacted, jumpTo, keyOfRoom, linkCards, linkified, mailLimit, measured, mediaCache, mmss, noteHeldReply, openCall, outbox, pollIn, putAccount, q, queueOut, refresh, render, renderSoon, roomCut, roomEvent, roomModel, roomTitle, saveOutbox, select, sendLocal, setDraft, settleChat, textMessage, threads, timeLabel, timelineOf, keptReaches, readKept, readKeptHistory, isEduNew, isMailKey, saveNew, refreshNews, renderChatSoon, renderOwn } from './all.ts';
// ------------------------------------------------------------------ ringing
// A call its bridge announces while it rings (today only mautrix-whatsapp's „Incoming call…“; Messenger and Instagram
// only after a bridge update, Discord's start carries no mark) rings in Weft: a window in the corner „Volá ti X“, a
// tone and, while Weft is not in front, a system notification. Weft does not pick up: the button opens the network,
// whose web or phone answers if it still rings. Only from a sync after the first one, once per event, while it is
// fresh: no bridge says when the ringing ends, so it stops after RING_FRESH, at the chat's next call event or by a click.
// Settings → Správy → Hovory (`sk.karchi.calls` { ring }) and Ctrl+J: 'always' rings also while messages wait for a
// reading window (the default, Karchi 19. 11.), 'held' lets a call wait with the messages (people marked „Práca“ and
// an open window still ring), 'never'. The call's line in the chat waits with the messages either way.
export const CALLS = 'sk.karchi.calls';
export const RING_MODES: [RingMode, string][] = [['always', T('Zvoniť vždy')], ['held', T('Len keď správy nečakajú')], ['never', T('Nezvoniť')]];
export const ringMode = (): RingMode => (RING_MODES.some(([id]) => id === S.account[CALLS]?.ring) ? S.account[CALLS]!.ring as RingMode : 'always');
export const RING_FRESH = 45e3;
/** A call that rings in the corner window now: the chat, its caller, when it rang, what the window and the notification say. */
export type RingItem = { id: string; room: string; sender: string; at: number; video: boolean; app: string | null; title: string };
export type RingMode = 'always' | 'held' | 'never';
/** The ringing state: the calls ringing, the ids already rung, their notifications, the tone's audio, the timer that ends it. */
export type RingState = { list: RingItem[]; seen: Set<string>; notes: Map<string, Notification>; audio: { ctx: AudioContext; until: number } | null; timer: ReturnType<typeof setTimeout> | 0 };
export const ringing: RingState = { list: [], seen: new Set(), notes: new Map(), audio: null, timer: 0 };
export const ringWhat = (it: RingItem) => `${appOf(it.app)?.name || ''}${it.video ? ` · ${T('videohovor')}` : ''}`;

/** Whether a call that rings now in chat r may ring here. */
export function mayRing(r: Room, ev: Ev) {
  const mode = ringMode();
  if (mode === 'never' || ev.sender === S.userId || hiddenApps().has(r.app!) || (shipmentsInFeed() && shipmentOf(r))) return false;
  return mode === 'always' || !isHeld(ev, roomCut(r));
}

/** The new events of one room in a sync after the first: an incoming call rings, a later call event ends it. */
export function ringCalls(r: Room | undefined, events: Ev[] | undefined) {
  if (!r || r.archiveOnly || !isChat(r) || !events?.length) return;
  for (const ev of events) {
    const call = callOf(ev);
    if (!call) continue;
    const older = (x: RingItem) => x.room === r.id && x.at < ev.origin_server_ts;
    if (ringing.list.some(older)) stopRing(older);
    const age = Date.now() - ev.origin_server_ts;
    if (call.state !== 'incoming' || ringing.seen.has(ev.event_id) || Math.abs(age) > RING_FRESH || !mayRing(r, ev)) continue;
    ringing.seen.add(ev.event_id);
    const it = { id: ev.event_id, room: r.id, sender: ev.sender, at: ev.origin_server_ts, video: call.video, app: r.app, title: entryOf(r.id)?.title || roomTitle(r) };
    ringing.list.push(it);
    ringNotify(it);
    ringSchedule();
  }
}

/** What rings now and would not ring under the current choice stops. */
export const ringRecheck = () => stopRing((x: RingItem) => !S.rooms.has(x.room) || !mayRing(S.rooms.get(x.room)!, { sender: x.sender, origin_server_ts: x.at } as Ev));

/** Ends the ringing of the calls `which` picks (all of them by default). */
export function stopRing(which: (x: RingItem) => boolean = () => true) {
  for (const x of ringing.list.filter(which)) { ringing.notes.get(x.id)?.close(); ringing.notes.delete(x.id); }
  ringing.list = ringing.list.filter((x) => !which(x));
  ringSchedule();
}

/** Drops what rang long enough and keeps the tone and the next expiry to what still rings. */
export function ringSchedule() {
  const now = Date.now();
  const old = (x: RingItem) => now - x.at >= RING_FRESH;
  if (ringing.list.some(old)) return stopRing(old);
  clearTimeout(ringing.timer);
  if (ringing.list.length) ringing.timer = setTimeout(() => { ringSchedule(); render(); }, Math.min(...ringing.list.map((x) => x.at + RING_FRESH)) - now + 200);
  ringTone(ringing.list.length ? Math.max(...ringing.list.map((x) => x.at + RING_FRESH)) : 0);
}

/** Two short tones every 3 s until `until`, scheduled on the audio clock at once (a hidden page's timers may wake
 *  late, the sound does not); 0 stops it. */
export function ringTone(until: number) {
  if ((ringing.audio?.until || 0) === until) return;
  ringing.audio?.ctx.close().catch(() => {});
  ringing.audio = null;
  if (!until) return;
  try {
    const ctx = new AudioContext();
    ctx.resume().catch(() => {});
    const out = ctx.createGain();
    out.gain.value = 0.12;
    out.connect(ctx.destination);
    const t0 = ctx.currentTime;
    for (let t = 0; t < Math.min(until - Date.now(), RING_FRESH) / 1000; t += 3) {
      for (const [d, f] of [[0, 660], [0.45, 880]] as [number, number][]) {
        const o = ctx.createOscillator();
        const g = ctx.createGain();
        const at = t0 + t + d;
        o.frequency.value = f;
        g.gain.setValueAtTime(0, at);
        g.gain.linearRampToValueAtTime(1, at + 0.02);
        g.gain.setValueAtTime(1, at + 0.3);
        g.gain.linearRampToValueAtTime(0, at + 0.35);
        o.connect(g).connect(out);
        o.start(at);
        o.stop(at + 0.36);
      }
    }
    ringing.audio = { ctx, until };
    // A browser tab nobody has clicked yet starts it muted: the next key or click lets it sound (the desktop app
    // and the system notification need none).
    // Kept until it sounds or stops: a key like Shift or a touch's pointerdown does not yet count as a gesture.
    if (ctx.state === 'suspended') {
      const kinds = ['pointerdown', 'pointerup', 'click', 'touchend', 'keydown', 'keyup'];
      const done = () => kinds.forEach((k) => removeEventListener(k, wake, true));
      const wake = () => { if (ctx.state !== 'suspended') return done(); ctx.resume().then(() => ctx.state !== 'suspended' && done(), () => {}); };
      kinds.forEach((k) => addEventListener(k, wake, true));
      ctx.addEventListener('statechange', () => ctx.state !== 'suspended' && done());
    }
  } catch { /* no sound here: the window and the notification still come */ }
}

/** A system notification while Weft is not in front; a click brings Weft forward, where the window rings. */
export function ringNotify(it: RingItem) {
  if (!('Notification' in window) || Notification.permission !== 'granted' || (!document.hidden && document.hasFocus())) return;
  try {
    const n = new Notification(T`Volá ti ${it.title}`, { body: ringWhat(it), tag: `weft-call:${it.id}`, icon: '/icon.svg' });
    n.onclick = () => { window.desktop?.focus?.(); window.focus(); n.close(); };
    ringing.notes.set(it.id, n);
  } catch { /* a browser that notifies only from its service worker: the window still rings */ }
}

export function ringView() {
  const it = ringing.list.at(-1);
  if (!it) return null;
  const r = S.rooms.get(it.room);
  const t = r && callButtonTarget(r);
  const net = appOf(it.app)?.name || '';
  const close = () => { stopRing((x) => x.id === it.id); render(); };
  return h('div', { class: 'codepop callpop', role: 'alertdialog', 'aria-label': T`Volá ti ${it.title}`, 'data-key': `ring:${it.id}` },
    h('div', { class: 'codepop-head' },
      icon(it.video ? 'video' : 'phone'),
      h('span', {}, h('b', {}, T`Volá ti ${it.title}`), h('small', {}, ringWhat(it))),
      h('button', { class: 'ghost', title: T('Zavrieť (Esc)'), onclick: close }, icon('close'), T('Zavrieť'))),
    h('p', { class: 'hint' }, T('Weft hovor nezdvihne: zdvihni ho na telefóne alebo na webe siete, kým zvoní.')),
    t ? h('button', { class: 'primary', onclick: () => { openCall(r); close(); } }, T`Otvoriť ${net}`) : null);
}

/** Settings → Správy → Písanie a hovory. */
export function ringRow() {
  const mode = ringMode();
  return sk.choice({ label: T('Hovory'), value: mode, options: RING_MODES, change: (id) => saveRing(id), wide: true,
    note: `${{
      always: T('Zazvoní, aj keď správy čakajú na okno.'),
      held: T('Kým správy čakajú, počká s nimi; Práca zazvoní.'),
      never: T('Nezazvoní, v chate ostane riadok.'),
    }[mode]} ${T('Zvoní zatiaľ len WhatsApp.')}` });
}

export async function saveRing(ring: RingMode) {
  S.account[CALLS] = { ...(S.account[CALLS] || {}), ring };
  ringRecheck();
  // A browser asks once whether Weft may notify; the choice is a click, so it may ask now (the desktop app may always).
  if (ring !== 'never' && 'Notification' in window && Notification.permission === 'default') Notification.requestPermission().catch(() => {});
  render();
  await putAccount(CALLS, S.account[CALLS]).catch(() => alert(T('Nastavenie sa neuložilo.')));
}

/** One-line summary of a message for the inbox and the reply quote. */
/** What a shared post's caption says besides its address (the bridge puts the address into the body). */
export const sharedWords = (body: string | undefined) => String(body || '').replace(/\[[^\]]*\]\([^)]*\)/g, '').replace(/<?https?:\/\/\S+/g, '').replace(/^> ?/gm, '').trim();
/** The address of a post, reel or story shared from Instagram or Facebook, as one would send it on: Instagram's
 *  tracking parameters (?id=…&is_sponsored=…, ?igsh=…) dropped. '' for any other message. */
export function shareLink(c: Content) {
  if (typeof c?.external_url !== 'string') return '';
  try {
    const u = new URL(c.external_url);
    if (!/^https?:$/.test(u.protocol)) return '';
    return classify(u.href)[0] === 'instagram' ? `${u.origin}${u.pathname}` : u.href;
  } catch { return ''; }
}
/** A shared reel or story (also a Facebook video): the video says it all, so no card of its page goes under it.
 *  Besides what classify knows: /<user>/reel/…, /reels/…, /stories/… and Facebook's /share/r/ and /share/v/. */
export function sharedVideo(c: Content) {
  const link = shareLink(c);
  if (!link) return false;
  const [platform, kind] = classify(link);
  return ['reel', 'video', 'story'].includes(kind)
    || (['instagram', 'facebook'].includes(platform) && /\/(reels?|stories)\/|^\/share\/(r|v|reel)\//.test(new URL(link).pathname));
}

/** A message the Discord bridge forwarded: its text, the chat it came from (and the message there), and when it was sent. */
export type Forwarded = { text: string; name: string; ts: number; room: string; event: string };
export const fwdMemo = new Map<string, Forwarded | null>();
/** A message the Discord bridge forwarded (mautrix-discord writes it as a quote: "↷ Forwarded", the text, then
 *  "#channel • time" linked to the original when the bridge has it): { text, name, ts, room, event }, else null. */
export function forwardOf(c: Content): Forwarded | null {
  const body = typeof c.body === 'string' ? c.body : '';
  if (!body.startsWith('> ↷ Forwarded\n')) return null;
  const html = c.format === 'org.matrix.custom.html' && typeof c.formatted_body === 'string' ? c.formatted_body : '';
  const key = `${body}\0${html}`;
  if (fwdMemo.has(key)) return fwdMemo.get(key)!;
  if (fwdMemo.size > 500) fwdMemo.clear();
  const lines = body.split('\n').map((l) => l.replace(/^> ?/, ''));
  let origin = lines.pop()!.trim();
  const text = lines.slice(1).join('\n').trim();
  let href = /^https:\/\/matrix\.to\//.test(origin) ? origin : '';
  if (href) origin = '';
  const ps = html ? new DOMParser().parseFromString(html, 'text/html').querySelectorAll('blockquote > p') : [];
  if (ps.length >= 2) {
    origin = ps[ps.length - 1]!.textContent!.trim();
    href = ps[ps.length - 1]!.querySelector('a')?.getAttribute('href') || href;
  }
  let room = '';
  let event = '';
  const uri = /^matrix:roomid\/([^/?#]+)(?:\/e\/([^/?#]+))?/.exec(href);
  const to = /^https:\/\/matrix\.to\/#\/(![^/?#]+)(?:\/(\$[^/?#]+))?/.exec(href);
  try {
    if (uri) { room = `!${decodeURIComponent(uri[1]!)}`; event = uri[2] ? `$${decodeURIComponent(uri[2])}` : ''; }
    else if (to) { room = decodeURIComponent(to[1]!); event = to[2] ? decodeURIComponent(to[2]) : ''; }
  } catch { room = ''; event = ''; }
  // "#math • 2026-11-22 06:45 +0000", "unknown channel • …", or "Server name • …" (the bridge's Go time format).
  const at = /^(.*?)\s*•\s*(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2}) (?:([+-])(\d{2})(\d{2})|UTC)$/.exec(origin);
  const ts = at ? Date.parse(`${at[2]}T${at[3]}:00${at[4] ? `${at[4]}${at[5]}:${at[6]}` : 'Z'}`) || 0 : 0;
  const name = (at ? at[1]! : origin).replace(/^unknown channel$/, '').trim();
  const fwd = { text, name, ts, room, event };
  fwdMemo.set(key, fwd);
  return fwd;
}

/** A forwarded message's bubble: where it came from (a click opens the original when Weft has its chat), then its text. */
export function forwardView(r: Room, ev: Ev, c: Content, fwd: Forwarded) {
  const target = fwd.room ? S.rooms.get(fwd.room) : null;
  const when = fwd.ts ? `${new Date(fwd.ts).toLocaleDateString(LOCALE, { day: 'numeric', month: 'numeric' })} ${timeLabel(fwd.ts)}` : '';
  const head = [icon('forward'), h('span', {}, [fwd.name ? T`Preposlané z ${fwd.name}` : T('Preposlané'), when].filter(Boolean).join(' · '))];
  return [h('div', { class: 'mfwd' },
    target ? h('button', { class: 'mfwdfrom', title: T('Ukázať pôvodnú správu'), onclick: () => { select(keyOfRoom(target.id)); if (fwd.event) jumpTo(target, fwd.event); } }, head)
      : h('div', { class: 'mfwdfrom' }, head),
    fwd.text ? h('div', { class: 'mtext' }, linkified(fwd.text, findIn(ev))) : null),
  linkCards(r, ev, c, fwd.text)];
}

export function messageSummary(m: RoomModel, ev: Ev): string {
  if (isRedacted(m, ev)) return T('Správa bola odstránená');
  const c = contentOf(m, ev);
  if (ev.type === 'm.sticker') return T('Nálepka');
  const poll = pollIn(ev, c);
  if (poll) return T`Anketa: ${poll.question}`;
  const call = callOf(ev);
  if (call) return callLabel(call, ev.sender === S.userId);
  const kinds: Record<string, string> = { 'm.image': T('Obrázok'), 'm.video': 'Video', 'm.audio': T('Zvuková správa'), 'm.file': T('Súbor') };
  if (kinds[c.msgtype!]) {
    const shared = typeof c.external_url === 'string';
    let caption = c.filename && c.body && c.body !== c.filename ? c.body : '';
    if (shared) caption = sharedWords(caption) || (/\/reels?\//.test(c.external_url as string) ? 'Reel' : /\/stories\//.test(c.external_url as string) ? T('Príbeh') : '');
    // A voice message says how long it is: from the message, or once the player has measured it (no download here).
    const length = c.msgtype === 'm.audio' ? (c.info?.duration || (c['org.matrix.msc1767.audio'] as { duration?: number } | undefined)?.duration || 0) / 1000 || measured.get(c.url!)?.duration : 0;
    if (!caption && length) return `${kinds[c.msgtype!]} · ${mmss(length)}`;
    return caption || (c.msgtype === 'm.file' ? `${kinds[c.msgtype!]}: ${c.filename || c.body || ''}` : kinds[c.msgtype!]!);
  }
  const fwd = forwardOf(c);
  if (fwd) return T`Preposlané: ${fwd.text.replace(/\s+/g, ' ')}`;
  // a channel the Discord bridge names as „#name (https://matrix.to/#/!room)“ is only „#name“ (roomLink)
  return String(c.body || '').replace(/^(> .*\n)+\n/, '').replace(/(#[^\s()]+) \(https:\/\/matrix\.to\/#\/(?:!|%21)[^\s)]+\)/g, '$1').replace(/\s+/g, ' ').trim();
}

/** Pages back through the room on Matrix, then through the archive on asus once the room's start is reached. While a
 *  page is coming, a second call waits for that one. */
export function loadRoomHistory(r: Room) {
  if (!r.loading) {
    r.historyPage = historyPage(r);
    const open = r.loading && S.rooms.get(S.selected!);
    if (open && timelineOf(open).parts.includes(r)) setTimeout(() => { if (r.loading) refreshNews('chat'); }, 150); // the rail's arrow shows it is loading
  }
  return r.historyPage;
}
/** One page further back: from the device's copy while it reaches the chat's loaded messages (keptReaches), else from
 *  asus. `stored` (the copy's own paging, keepAllHistory): always asus, bigger pages, only what it has (no bridge is
 *  asked), nothing is drawn, and a failure is only returned, never tried again by itself. */
export const pause = () => new Promise<void>((ok) => { setTimeout(ok); });
/** Whether a page of older messages changes the open chat alone: the chat's newest message, which the list shows, stays. */
export const olderOnly = (r: Room) => { const tip = roomModel(r).messages.at(-1); return () => !!tip && !r.unread && roomModel(r).messages.at(-1) === tip; };
/** Whether older messages of `r` show anywhere: in the open chat, or in what stands over it (a gallery, a profile's
 *  statuses). „Moje veci“ draws itself once it has all its pages. */
const historySeen = (r: Room) => {
  const open = S.rooms.get(S.selected!);
  return !!S.panel || (!!S.overlay && S.overlay.kind !== 'labs') || (!!open && timelineOf(open).parts.includes(r));
};
/** Draws a page of older messages that came; `older`: they change nothing in the list (olderOnly). */
export const historyCame = (r: Room, older: boolean) => { if (!older) refreshNews(); else if (historySeen(r)) refreshNews('chat'); };
export async function historyPage(r: Room, stored = false): Promise<boolean | void> {
  if (r.loading || r.historyDone) return;
  r.paged = true;
  // Offline the older messages come from the kept copy, as far as Weft ever loaded them; read once, nothing more comes
  // (the old chats' list may have marked the chat unfinished again since).
  if (S.offline) {
    if (stored) return false; // what the device has is no answer of asus
    if (!r.histRead) return readKeptHistory(r);
    r.historyDone = r.keptDone = true;
    r.version++;
    return void refreshNews();
  }
  // the copy's next messages; when it had none left that the room lacks, asus is asked at once for what is older
  if (!stored && keptReaches(r) && await readKept(r)) return true;
  if (r.loading || r.historyDone) return;
  if (Date.now() < (r.archiveRetry || 0)) return;
  r.loading = true;
  const alone = stored ? null : olderOnly(r);
  const epoch = r.epoch; // a limited sync empties the room meanwhile: an answer from before it is dropped
  let ok = true;
  try {
    if (r.prevBatch && !r.matrixDone) {
      const filter = q(JSON.stringify({ types: TIMELINE_TYPES }));
      const data = await call<{ chunk?: Ev[]; end?: string }>('GET', `/rooms/${q(r.id)}/messages?dir=b&limit=${stored ? 500 : 50}&from=${q(r.prevBatch)}&filter=${filter}`);
      if (epoch === r.epoch) {
        for (const ev of data.chunk || []) roomEvent(r, ev, true);
        settleTies(r.events, (data.chunk || []).map((ev) => ev.event_id));
        r.prevBatch = data.end && data.chunk?.length ? data.end : null;
        if (!r.prevBatch) r.matrixDone = true;
        if (!stored) await pause();
        await loadExportGaps(r, epoch);
      }
    } else {
      r.matrixDone = true;
      await loadExportGaps(r, epoch);
      const more = await loadArchive(r, epoch, stored);
      if (more === null) ok = false;
      else if (!more && epoch === r.epoch) r.historyDone = true;
    }
    r.version++;
  } catch {
    ok = false;
  }
  if (!ok && !stored) retryHistory(r);
  // What the chat now holds is worked out apart from drawing it, so neither holds up a key or the wheel for long.
  if (!stored) { await pause(); roomModel(r); await pause(); }
  r.loading = false;
  if (!stored) historyCame(r, alone!());
  return ok;
}

/** Fill holes inside the loaded native timeline; older exports still page through loadArchive. */
export async function loadExportGaps(r: Room, epoch: number | undefined) {
  if (!['messenger', 'discord', 'whatsapp'].includes(r.app!) || r.archiveOnly || epoch !== r.epoch) return;
  let after = Infinity;
  for (const ev of r.events.values()) if (ev.state_key === undefined && !ev.archived && Number.isFinite(ev.origin_server_ts)) after = Math.min(after, ev.origin_server_ts);
  const upper = r.exportGapEpoch === epoch && r.exportGapFloor != null ? r.exportGapFloor : Date.now() + 1;
  if (!Number.isFinite(after) || after >= upper) return;
  let before = upper, id = '';
  const came: string[] = [];
  for (;;) {
    const params = new URLSearchParams({ local: '1', after: String(after), before: String(before), id, limit: '500' });
    const res = await fetch(`/_archive/rooms/${q(r.id)}/messages?${params}`, { headers: { Authorization: `Bearer ${S.token}` } });
    if (!res.ok) throw new Error('Archived history unavailable');
    const { messages = [] } = await res.json() as { messages?: Archived[] };
    if (epoch !== r.epoch) return;
    for (const a of messages) { r.events.set(a.id, archivedEvent(r, a)); came.push(a.id); }
    if (messages.length < 500) break;
    const last = messages[messages.length - 1]!;
    if (last.ts === before && last.id === id) throw new Error('Archived history cursor did not advance');
    before = last.ts; id = last.id;
  }
  if (came.length) settleTies(r.events, came);
  r.exportGapEpoch = epoch;
  r.exportGapFloor = after;
}

/** The homeserver or the archive did not answer (restart, network): try again by itself, never claim the chat's start. */
export function retryHistory(r: Room) {
  r.archiveRetry = Date.now() + 15e3;
  setTimeout(() => loadRoomHistory(r), 15e3 + 50);
}

/** Older messages than a bridge brought over, from the networks' own exports. Text only, read-only. true: more came;
 *  false: nothing older; null: the archive did not answer. */
export async function loadArchive(r: Room, epoch: number | undefined, stored = false) {
  if (!isChat(r)) return false;
  let oldest: Ev | null = null;
  for (const ev of r.events.values()) {
    if (ev.state_key !== undefined) continue;
    if (!oldest || ev.origin_server_ts < oldest.origin_server_ts || (ev.origin_server_ts === oldest.origin_server_ts && ev.archived && ev.event_id < oldest.event_id)) oldest = ev;
  }
  // Newly arrived previews can be newer than an already loaded full timeline.
  const previews = [...r.events.values()].filter((ev) => ev.archivePreview);
  if (previews.length) oldest = previews.reduce((a, b) => a.origin_server_ts > b.origin_server_ts ? a : b);
  // Within the archive, page by (time, id): several messages can share a millisecond.
  const from = oldest?.archivePreview ? `before=${oldest.origin_server_ts + 1}` : oldest ? `before=${oldest.origin_server_ts}${oldest.archived ? `&id=${q(oldest.event_id)}` : ''}` : `before=${Date.now()}`;
  const res = await fetch(`/_archive/rooms/${q(r.id)}/messages?${from}&limit=${stored ? '500&stored=1' : 200}`, { headers: { Authorization: `Bearer ${S.token}` } }).catch(() => null);
  if (!res?.ok) return null;
  const { messages = [], until = 0, end = false } = await res.json() as { messages?: Archived[]; until?: number; end?: boolean };
  if (epoch !== r.epoch) return true; // emptied meanwhile: page again from the new start
  r.archiveUntil = until || 0;
  for (const a of messages) r.events.set(a.id, archivedEvent(r, a));
  settleTies(r.events, messages.map((a) => a.id));
  return messages.length > 0 && !end; // `end`: the archive says nothing is older (a chat no bridge serves)
}

/** An archive row as the archive gives it: a message of a chat, its sender by name, and its poll and files if any. */
export type Archived = { id: string; ts: number; sender: string; body: string; me?: boolean; preview?: boolean; poll?: ArchivedPoll | null; files?: Obj[] };
/** An archived poll: its question and answers, and Discord's counts as they were collected. */
export type ArchivedPoll = { question?: unknown; answers?: { id?: unknown; text?: unknown }[]; multi?: boolean; counts?: Obj; mine?: unknown[]; closed?: boolean; expiry?: number };
/** An archive row as a read-only message of its chat: its sender a member found by name, else a name only. */
export function archivedEvent(r: Room, a: Archived): Ev {
  let sender = a.me ? S.userId : [...r.members].find(([, mem]) => mem.name === a.sender)?.[0];
  if (!sender) { sender = `@archive/${a.sender}`; S.names.set(sender, a.sender); }
  return { event_id: a.id, room_id: r.id, type: a.poll ? POLL_START[0]! : 'm.room.message', sender, origin_server_ts: a.ts,
    content: { msgtype: 'm.text', body: a.body, ...(a.poll ? archivedPoll(a.poll) : {}) }, archived: true, archivePreview: !!a.preview,
    ...(a.files?.length ? { archiveFiles: a.files } : {}) };
}
/** An archived Discord poll as the bridge sends a live one, with Discord's counts as they stood when collected. */
export function archivedPoll(p: ArchivedPoll) {
  const answers = (Array.isArray(p.answers) ? p.answers : []).map((a) => ({ id: String(a.id), 'org.matrix.msc1767.text': String(a.text ?? '') }));
  return {
    [POLL_START[0]!]: { question: { 'org.matrix.msc1767.text': String(p.question ?? '') }, answers, max_selections: p.multi ? answers.length : 1 },
    [DISCORD_POLL]: { counts: p.counts || {}, mine: p.mine || [], closed: !!p.closed, expiry: p.expiry || 0 },
  };
}

/** A message search found in the archive or in the device's copy: the chat pages back (the copy, else Matrix, then
 * the archive) until it is there. It may
 * come in under another id (an exported message the bridge or the homeserver also has): then the one with the same
 * time and text. Paging stops once the chat is older than the message. */
export async function jumpToArchived(r: Room, found: Pick<Ev, 'event_id' | 'origin_server_ts' | 'content'>) {
  const ts = found.origin_server_ts;
  const match = () => r.events.get(found.event_id) || [...r.events.values()].find((ev) => ev.state_key === undefined
    && (ev.origin_server_ts === ts || (Math.abs(ev.origin_server_ts - ts) < 1000 && ev.content?.body === found.content.body)));
  const passed = () => [...r.events.values()].some((ev) => ev.state_key === undefined && ev.origin_server_ts < ts - 1000);
  S.focusEvent = found.event_id;
  S.focusScrolled = null;
  render();
  // A chat the device holds whole has the message in its copy: everything down to it is read in one step.
  if (!match() && !S.offline && !r.loading && keptReaches(r)) await readKept(r, found.event_id);
  const until = Date.now() + 120e3;
  let hit = match();
  while (!hit && !passed() && !r.historyDone && S.focusEvent === found.event_id && Date.now() < until) {
    if (r.loading || Date.now() < (r.archiveRetry || 0)) await new Promise((ok) => setTimeout(ok, 250));
    else await loadRoomHistory(r);
    hit = match();
  }
  if (hit && S.focusEvent === found.event_id) { S.focusEvent = hit.event_id; S.focusScrolled = null; }
  render();
}

/** Puts an event found by search, with a few around it, into its room so the chat can show it. */
export async function loadContext(r: Room, eventId: string) {
  if (r.events.has(eventId)) return;
  r.paged = true;
  // A chat the device holds whole has the message in its copy, joined to what is loaded.
  if (!S.offline && !r.loading && keptReaches(r)) await readKept(r, eventId);
  if (r.events.has(eventId)) return;
  r.island = true; // what comes now stands apart from the loaded timeline: the copy cannot tell where it joins
  try {
    const data = await call<{ events_before?: Ev[]; event?: Ev | null; events_after?: Ev[] }>('GET', `/rooms/${q(r.id)}/context/${q(eventId)}?limit=20&filter=${q(JSON.stringify({ types: TIMELINE_TYPES }))}`);
    const { events_before: before = [], event, events_after: after = [] } = data;
    for (const ev of [...before, event, ...after]) if (ev) roomEvent(r, ev, true);
    settleTies(r.events, [...[...after].reverse(), event, ...before].flatMap((ev) => ev?.event_id ?? []));
    r.version++;
    refresh();
  } catch {
    // the chat opens at its end instead
  }
}

/** What a file upload gives back: the message's content, with its info always there. */
export type Uploaded = Content & { msgtype: string; body: string; url: string; info: MediaInfo };
/** Uploads a file to the homeserver and describes it as a Matrix message. */
export async function fileContent(file: File): Promise<Uploaded> {
  const res = await fetch(`/_matrix/media/v3/upload?filename=${q(file.name)}`, {
    method: 'POST', headers: { Authorization: `Bearer ${S.token}`, 'Content-Type': file.type || 'application/octet-stream' }, body: file,
  });
  const data = await res.json().catch(() => ({})) as { content_uri?: string };
  if (!res.ok || !data.content_uri) throw new ApiError(res.status, data);
  const kind = file.type.split('/')[0]!;
  const msgtype = ({ image: 'm.image', video: 'm.video', audio: 'm.audio' } as Record<string, string>)[kind] || 'm.file';
  const info = { mimetype: file.type || 'application/octet-stream', size: file.size, ...(await imageSize(file)) };
  // The picture is already here: the echoed message shows it at once instead of downloading it again.
  if (kind === 'image' || kind === 'video') for (const size of [0, 480]) mediaCache.set(`${data.content_uri}|${size}`, localUrl(file));
  return { msgtype, body: file.name, url: data.content_uri, info };
}

export const localUrls = new WeakMap<File, string>(); // File -> blob url of its preview
export const localUrl = (file: File): string => localUrls.get(file) || (localUrls.set(file, URL.createObjectURL(file)), localUrls.get(file)!);
export type Size = { w?: number; h?: number };
export const imageSizes = new WeakMap<File, Promise<Size>>(); // File -> Promise of { w, h } ({} for anything that is not a picture)
export function imageSize(file: File): Promise<Size> {
  if (!imageSizes.has(file)) {
    imageSizes.set(file, !file.type.startsWith('image/') ? Promise.resolve({})
      : createImageBitmap(file).then((b) => { const wh = { w: b.width, h: b.height }; b.close(); return wh; }, () => ({})));
  }
  return imageSizes.get(file)!;
}

/** Files pasted, dropped or picked go to the open chat or EduPage message; a school notice takes no answer. */
export function takeFiles(files: File[]) {
  if (!files.length || S.view !== 'main') return;
  if (carryMore) queueMicrotask(carryMore); // an update is loading: these go along too
  const r = S.rooms.get(S.selected!);
  const mail = isMailKey(S.selected) ? S.mails.get(S.selected) : null;
  if (mail && !mail.sent) {
    const key = S.selected!;
    const all = [...(S.attach.get(key) || []), ...files];
    if (all.reduce((n, f) => n + f.size, 0) > mailLimit(mail).bytes) { S.eduNote = `big:${key}`; return render(); }
    S.eduNote = null;
    S.attach.set(key, all);
    mail.changed = true;
    mail.error = '';
    saveNew();
    return render();
  }
  if (!r || !isChat(r)) {
    const t = S.selected && !S.selected.startsWith('edu:') ? threads().find((x) => x.id === S.selected) : null;
    const key = S.selected?.startsWith('edu:') || (t && t.root.content.msgtype !== 'm.notice') ? S.selected : null;
    const big = files.filter((f) => f.size > EDU_MAX_FILE);
    if (key && big.length) { S.eduNote = `big:${key}`; render(); }
    const ok = files.filter((f) => f.size <= EDU_MAX_FILE);
    if (key && ok.length) {
      S.attach.set(key, [...(S.attach.get(key) || []), ...ok]);
      S.focusComposer = true;
      render();
    }
    return;
  }
  S.attach.set(r.id, [...(S.attach.get(r.id) || []), ...files]);
  for (const f of files) imageSize(f);
  S.focusComposer = true;
  render();
}
export function dropAttachment(r: { id: string }, file: File) {
  const left = (S.attach.get(r.id) || []).filter((f) => f !== file);
  if (left.length) S.attach.set(r.id, left);
  else S.attach.delete(r.id);
  if (!left.length) boxFrom.delete(r.id);
  if (!left.length && !(S.drafts.get(r.id) || '').trim()) doneBoxStash(r.id); // emptied: the taken item is done
  const mail = isMailKey(r.id) ? S.mails.get(r.id) : null;
  if (mail) { // a change like any other: the removed file does not come back from the stash
    mail.changed = true;
    saveNew();
  }
  S.focusComposer = true;
  render();
}

// Ctrl+V of a picture (a screenshot, "Copy image", a file from the file manager) attaches it.
// Copied text that also carries a picture of itself (a spreadsheet, a document) pastes as text.
document.addEventListener('paste', (e: ClipboardEvent) => {
  const data = e.clipboardData;
  if (S.view === 'main' && S.panel === 'board' && !S.overlay) return board.paste(e);
  if (S.view !== 'main' || S.overlay || S.panel || !data?.files.length || data.types.includes('text/plain')) return;
  e.preventDefault();
  takeFiles([...data.files]);
});
// Files dragged over the window: the open chat says it takes them; dropped on the chat they attach.
export let dropTimer: ReturnType<typeof setTimeout> | 0 = 0;
document.addEventListener('dragover', (e: DragEvent) => {
  if (!e.dataTransfer?.types.includes('Files')) return;
  e.preventDefault(); // otherwise the browser opens the file in place of the app
  const over = !!(e.target as Element).closest?.('.detail, .board');
  e.dataTransfer.dropEffect = over ? 'copy' : 'none';
  document.getElementById('app')!.classList.toggle('dropping', over);
  clearTimeout(dropTimer); // dragover repeats while the file is held over the window, even without moving
  dropTimer = setTimeout(() => document.getElementById('app')!.classList.remove('dropping'), 200);
});
document.addEventListener('drop', (e: DragEvent) => {
  if (!e.dataTransfer?.types.includes('Files')) return;
  e.preventDefault();
  document.getElementById('app')!.classList.remove('dropping');
  if ((e.target as Element).closest?.('.detail')) takeFiles([...e.dataTransfer.files]);
});

/** Discord threads are not Weft's (the bridge has none): a reply to a message from one would go to the whole channel,
 *  without its quote. Such a reply never goes out, on any path (write, GIF, voice, later, again, the outbox). */
export const inDiscordThread = (r: Room | undefined, id: string | null | undefined) => r?.app === 'discord' && !!id
  && (r.events.get(id) || r.pending.get(id))?.content?.['m.relates_to']?.rel_type === 'm.thread';
export const threadNote = () => T('Na správu z vlákna na Discorde sa z Weftu odpovedať nedá: odišla by do celého kanála. Odpovedz v appke Discord.');
export const unreadNote = () => T('Správa, na ktorú odpovedá, sa nedá prečítať, tak neodišla: mohla by ísť do celého kanála.');
/** A message the reply's rules can be read from: Weft has it and it is not deleted (a deleted one has no content,
 *  or its deletion came after it while its content stays in this window). */
export const readable = (r: Room | undefined, ev: Ev | undefined) => Object.keys(ev?.content || {}).length > 0 && !ev!.unsigned?.redacted_because
  && !(r?.events && roomModel(r).redacted.has(ev!.event_id));
export const discordTargetSeen = (r: Room, id: string) => readable(r, r.events.get(id) || r.pending.get(id));
/** The reply part of a message to `r` going out now: null without one, false when it may not go (see above). */
export function replyRel(r: Room) {
  if (r?.app === 'phone' && S.replyTo?.room !== r.id) return false; // typing picks the answer's person (phoneNote)
  if (S.replyTo?.room !== r.id) return null;
  if (inDiscordThread(r, S.replyTo.event) || (r.app === 'discord' && !discordTargetSeen(r, S.replyTo.event))) return false;
  return { 'm.in_reply_to': { event_id: S.replyTo.event } };
}
/** Why the reply being written in `r` may not go (replyRel gave false). */
export const replyNote = (r: Room) => (r?.app === 'phone' && S.replyTo?.room !== r.id ? T('Vyber správu, na ktorú odpovedáš (Odpovedať pri nej).')
  : inDiscordThread(r, S.replyTo?.event) ? threadNote() : unreadNote());
/** A reply to `id` in room `room` (model `r`) that goes out later: '' when it may go, else why not. The target is
 *  read from the homeserver when this window does not have it; a network error is thrown (try again later). */
export async function heldReply(r: Room, room: string, id: string | null | undefined) {
  if (!id || (r.app && r.app !== 'discord')) return '';
  const inThread = (ev: Ev | undefined) => ev?.content?.['m.relates_to']?.rel_type === 'm.thread';
  const here = r.events.get(id) || r.pending.get(id);
  if (inThread(here)) return threadNote();
  if (here && !readable(r, here)) return unreadNote();
  // The homeserver has the last word: a deletion this window has not synced yet. A room not synced yet (no app)
  // may be Discord's too.
  let ev: Ev;
  try { ev = await call<Ev>('GET', `/rooms/${q(room)}/event/${q(id)}`, undefined, undefined, AbortSignal.timeout(30000)); } catch (err) {
    if (isNetErr(err)) throw err;
    return unreadNote();
  }
  if (inThread(ev)) return threadNote();
  return !readable(r, ev) ? unreadNote() : '';
}

// Karchi's typing goes out like Beeper's: the bridges show „píše…“ on Messenger, Instagram, WhatsApp and Discord
// (Teams' API and EduPage have none). It starts with the first letter, is repeated while he keeps typing and stops
// after 15 s without a key, when the box empties, the message goes, or the box loses the keys (another chat, another window). Settings →
// Správy turns it off: account data sk.karchi.typing { send: false }.
export const TYPING = 'sk.karchi.typing';
export const TYPING_APPS = new Set(['messenger', 'instagram', 'whatsapp', 'discord']);
export const typingOn = () => S.account[TYPING]?.send !== false;
/** The chat the homeserver last heard Karchi typing in, when, and whether the network showed it (`shown`). */
export type TypingOut = { room: string; app: string | null; at: number; shown: 'shown' | 'failed' | null; error?: string };
export let typingOut: TypingOut | null = null; // { room, app, at, shown }: the chat the homeserver last heard Karchi typing in, and when
export let typingIdle: ReturnType<typeof setTimeout> | 0 = 0; // a pause ends „píše…“ as Messenger's own app does
export function typingSay(room: string, typing: boolean) {
  // keepalive: a stop sent as the window closes still arrives.
  fetch(`/_matrix/client/v3/rooms/${q(room)}/typing/${q(S.userId!)}`, {
    method: 'PUT', keepalive: true, headers: { Authorization: `Bearer ${S.token}`, 'Content-Type': 'application/json' },
    // 30 s outlast the 10 s between repeats plus the 15 s pause that ends it, so it never lapses while Weft shows it.
    body: JSON.stringify(typing ? { typing: true, timeout: 30000 } : { typing: false }),
  }).catch(() => {});
}
/** The message box of `r` now holds `text`. A command (/gif…) or an edit of an old message is no typing. */
export function typingNote(r: Room, text: string) {
  const say = typingOn() && !S.offline && !document.hidden && !S.panel && !S.overlay && TYPING_APPS.has(r.app!) && !r.archiveOnly
    && !!text.trim() && !text.trimStart().startsWith('/') && S.editing?.room !== r.id;
  if (!say || typingOut?.room !== r.id) typingStop();
  if (!say) return;
  clearTimeout(typingIdle);
  typingIdle = setTimeout(typingStop, 15000);
  if (typingOut && Date.now() - typingOut.at < 10000) return;
  if (typingOut) typingOut.at = Date.now();
  else typingAsk(typingOut = { room: r.id, app: r.app, at: Date.now(), shown: null });
  typingSay(r.id, true);
}
// Whether the network took it: the bridge logs it and asus's /_typing/ reads that log (server/typing/index.ts).
// Messenger, Instagram and WhatsApp answer; legacy Discord logs no success, so its chats show nothing.
export async function typingAsk(out: TypingOut) {
  if (out.app === 'discord') return;
  try {
    const res = await fetch(`/_typing/wait?room=${q(out.room)}`, { headers: { Authorization: `Bearer ${S.token}` } });
    const got = res.ok ? await res.json() : null;
    if (typingOut !== out || !['shown', 'failed'].includes(got?.state)) return;
    out.shown = got.state;
    out.error = got.error || '';
    if (got.state === 'shown') dotsRun(true);
    refreshNews('chat');
  } catch { /* no answer: the line stays away */ }
}
// The one thing in Weft that moves on its own (Karchi, 2026-11-25: „musí vidno že sa hýbu“): the dots of his own
// typing pill in the chat, one lifted at a time in steps, set on the element about 3× a second only while the network shows it.
export let dotsStep = 0, dotsTimer: ReturnType<typeof setInterval> | 0 = 0;
export function dotsRun(on: boolean) {
  if (!on || dotsTimer) { if (!on) { clearInterval(dotsTimer); dotsTimer = 0; } return; }
  dotsTimer = setInterval(() => {
    dotsStep = (dotsStep + 1) % 3;
    for (const el of document.querySelectorAll<HTMLElement>('.tme .tpill')) el.dataset.step = String(dotsStep); // theirs stay still
  }, 350);
}
/** Karchi's typing as the network shows it, centred under the chat (typingPend): his own bubble shrunk to a pill with
 *  the desktop's three pixel dots hopping; the mouse on it says where it shows. A refusal is said in words only. */
export function typingMine(parts: Room[]) {
  const out = typingOut;
  if (!out?.shown || S.offline || !parts.some((x) => x.id === out.room)) return null;
  if (out.shown === 'failed') return h('span', { class: 'tword', title: out.error || null }, T`${appOf(out.app)?.name || out.app} „píše…“ neprijal`);
  const where = ({ messenger: T('Na Messengeri vidno, že píšeš'), instagram: T('Na Instagrame vidno, že píšeš'), whatsapp: T('Na WhatsAppe vidno, že píšeš') } as Record<string, string>)[out.app!] || T('Vidno, že píšeš');
  return h('span', { class: 'tme', 'aria-label': where },
    h('span', { class: 'tpill', 'data-step': String(dotsStep), 'aria-hidden': 'true' }, typingDots(24)),
    h('span', { class: 'tpop' }, where));
}
export function typingStop() {
  clearTimeout(typingIdle);
  dotsRun(false);
  if (!typingOut) return;
  const { room } = typingOut;
  const shown = typingOut.shown;
  typingOut = null;
  typingSay(room, false);
  if (shown) renderChatSoon();
}
document.addEventListener('visibilitychange', () => { if (document.hidden) typingStop(); });
addEventListener('pagehide', typingStop);
addEventListener('blur', (e) => { if (e.target === window) typingStop(); }); // another window took the keys, Weft may stay in sight

/** What a stashed text goes out as: its text, and the stash item's key (its message's room key). */
export type Given = { text: string; key?: string | null };
/** One message of a send: a file to upload or a text, its transaction id, and the upload in progress. */
export type Part = { file?: File; text?: string; txn?: string; content?: Promise<Uploaded> };
/** Sends the attachments, each as its own message as Messenger does, then the text. `given`: a stashed text sent
 *  as it is („Poslať“ in the stash); the message box, its files and its reply stay. True once Weft's server took every part. */
export async function sendChat(r: Room, given: Given | null = null): Promise<boolean> {
  if (r?.archiveOnly) return false;
  if (!given) typingStop();
  // A Discord DM with someone who is not a friend asks once (strangerYes); a no keeps the box as it is. Asked before
  // the box is read, so what was typed meanwhile goes too.
  const some = given ? !!given.text.trim() : !!(S.drafts.get(r.id) || '').trim() || !!S.attach.get(r.id)?.length;
  if (r.app === 'discord' && some && !await strangerYes(r)) return false;
  const draft = given ? given.text : S.drafts.get(r.id) || '';
  const text = draft.trim();
  const files = given ? [] : S.attach.get(r.id) || [];
  if (!text && !files.length) return false;
  const reply = given ? null : replyRel(r);
  if (reply === false) { alert(replyNote(r)); return false; }
  const replyWas = reply ? S.replyTo : null;
  noteHeldReply(r);
  // Read now: the people the names stand for are this chat's, whatever comes later.
  const said = textMessage(r, text, draft.search(/\S|$/), given ? given.key ?? null : r.id);
  const parts: Part[] = [...files.map((file) => ({ file })), ...(text ? [{ text }] : [])];
  const sig = JSON.stringify({ text, reply: reply?.['m.in_reply_to']?.event_id || null });
  const box = boxNow(r.id); // the box as this message left it: only that is emptied by its copy
  const again = given ? null : retryOf(r.id, sig, files);
  for (const [i, part] of parts.entries()) {
    part.txn = again?.txns[i] || txnId();
    const image = part.file?.type.startsWith('image/');
    const shown = !part.file ? said
      : image ? { msgtype: 'm.image', body: part.file.name, info: await imageSize(part.file), local: localUrl(part.file) }
        : { msgtype: 'm.file', body: part.file.name, info: { size: part.file.size } };
    r.pending.set(part.txn, { event_id: part.txn, type: 'm.room.message', pending: true, sender: S.userId!, origin_server_ts: Date.now(), content: shown });
    // Uploads run side by side; the messages still go out in order.
    if (part.file) part.content = fileContent(part.file);
    part.content?.catch(() => {});
  }
  if (!given) {
    deleteDraft(r.id);
    doneBoxStash(r.id);
    boxFrom.delete(r.id);
    S.attach.delete(r.id);
    S.replyTo = null;
    S.mention = null;
  }
  renderOwn();
  // The first part carries the reply. On Discord every part does: the bridge refuses a reply it cannot place only
  // after the server took it, and the text under a refused file must not go out on its own.
  const carries = (p: Part) => !!reply && (p === parts[0] || r.app === 'discord');
  for (const [i, part] of parts.entries()) {
    try {
      const content = part.file ? await part.content! : { ...said };
      if (reply && i === 0) {
        // Checked again after the uploads: the message may have been deleted (or found in a thread) meanwhile.
        content['m.relates_to'] = reply;
        await checkReply(r, content);
      } else if (carries(part)) content['m.relates_to'] = reply!;
      // The text is written down before it goes: a window closed while asus does not answer still sends it later.
      if (!part.file) saveOutbox([...outbox(), { txn: part.txn!, room: r.id, at: Date.now(), content }]);
      const res = await call<{ event_id?: string }>('PUT', `/rooms/${q(r.id)}/send/m.room.message/${part.txn}`, content, undefined, part.file ? undefined : AbortSignal.timeout(30000));
      settleChat(r, part.txn!, res, content);
      if (!part.file) saveOutbox(outbox().filter((x) => x.txn !== part.txn));
    } catch (err) {
      if (!r.pending.has(part.txn!)) { // its copy came first: it went, only its answer was lost
        if (!part.file) saveOutbox(outbox().filter((x) => x.txn !== part.txn));
        continue;
      }
      // A reply whose first part (the one that carries it) did not go, because it may not, the network is down or
      // the server refused it, goes back whole: text, files and the reply itself. Nothing of it waits or can be sent
      // again without the reply, and Enter again asks again (Esc on the reply sends it as a plain message).
      const down = reply && i === 0 && parts.length > 1;
      if ((err as Failure)?.held || down) {
        for (const p of parts) r.pending.delete(p.txn!);
        saveOutbox(outbox().filter((x) => !parts.some((p) => p.txn === x.txn)));
        r.version++;
        if (!given) {
          const now = S.drafts.get(r.id) || '';
          if (text) setDraft(r.id, now.trim() ? `${draft.trimEnd()}\n${now}` : draft);
          if (files.length) S.attach.set(r.id, [...files, ...(S.attach.get(r.id) || [])]);
          if (replyWas && !S.replyTo) S.replyTo = replyWas;
          if (!now.trim()) keepRetry(r.id, { sig, box, files, txns: parts.map((p) => p.txn!) });
        }
        if (!(err as Failure)?.held && isNetErr(err)) { goOffline(); alert(T('Teraz to nejde, skús to znova, keď bude sieť.')); }
        else if (!(err as Failure)?.held) alert(T`Odpoveď neodišla (${(err as Failure)?.data?.error || (err as Failure)?.message || T('server ju odmietol')}). Ostala v poli aj so súbormi.`);
        render();
        return false;
      }
      // Offline the text waits and goes out by itself; files and anything refused stay in the chat as
      // „neodoslané“ with „Znova odoslať“.
      const rest = parts.slice(i);
      const wait = isNetErr(err) ? rest.find((p) => p.text) : null;
      for (const p of rest) {
        if (p === wait) continue;
        if (p.text) saveOutbox(outbox().filter((x) => x.txn !== p.txn));
        const shown = r.pending.get(p.txn!)?.content;
        const rel = carries(p) ? { 'm.relates_to': reply! } : {};
        failLocal(r, p.txn!, err, () => sendAgain(r, 'm.room.message', shown!,
          async () => ({ ...(p.file ? await fileContent(p.file) : said), ...rel }), p.txn!));
      }
      const shown = wait && r.pending.get(wait.txn!);
      if (wait && outbox().some((x) => x.txn === wait.txn) && shown) { shown.waiting = true; r.version++; }
      else if (wait) queueOut(r, wait.txn!, { ...said, ...(carries(wait) ? { 'm.relates_to': reply! } : {}) });
      if (wait) goOffline();
      render();
      return false;
    }
  }
  return true;
}

export const txnId = () => `ep${Date.now()}${Math.random().toString(36).slice(2, 8)}`;

// A message that did not go comes back into its box (a chat's text with its files and reply, an EduPage reply or
// message). Sent again unchanged within RETRY_MS its parts keep their transaction ids, so one the server took after
// all, with only its answer lost, is given back by the homeserver instead of going out (and to the network) twice.
// Kept with the drafts (localStorage `ep_retry:<user>`), so a reload before the server's copy shows keeps the ids too;
// files cannot outlive a reload, so only a message without files is kept there. The server's copy of any of its
// last part ends it: that message went, so a box still holding it unchanged (`boxNow`) is emptied, and the same text
// typed later is a new one. An earlier part's copy only says that part went: sent again, it is given back too.
/** A message kept to send again: its signature and box, its files, its transaction ids, and its time. */
export type Retry = { sig: string; box: string; all?: string | null; txns: string[]; at: number; files: File[]; uploaded?: unknown };
export let boxRetry: Map<string, Retry> | null = null; // box key -> { sig, files, txns, uploaded?, at }
export let boxRetryUser: string | null = null;
export function retries(): Map<string, Retry> {
  if (!S.userId) return new Map(); // before sign-in: nothing kept is read yet
  if (boxRetry && boxRetryUser === S.userId) return boxRetry;
  boxRetry = new Map();
  boxRetryUser = S.userId;
  try {
    for (const [key, it] of Object.entries(JSON.parse(localStorage.getItem(`ep_retry:${S.userId}`) || '{}') as Record<string, Retry>)) {
      if (Date.now() - it.at < RETRY_MS) boxRetry.set(key, { ...it, files: [] });
    }
  } catch {}
  return boxRetry;
}
export function saveRetries() {
  const kept = Object.fromEntries([...retries()].filter(([, it]) => !it.files.length && Date.now() - it.at < RETRY_MS)
    .map(([key, { sig, box, all, txns, at }]) => [key, { sig, box, all, txns, at }]));
  try { localStorage.setItem(`ep_retry:${S.userId}`, JSON.stringify(kept)); } catch {}
}
/** What a box holds besides its files, all that makes it this very message: text, reply, Všetkým, recipients. */
export const boxNow = (key: string) => JSON.stringify({ text: (S.drafts.get(key) || '').trim(), reply: S.replyTo?.room === key ? S.replyTo.event : null,
  all: S.eduTo.get(key) || null, to: isEduNew(key) ? eduChoice(eduNew(key)) : null });
/** Karchi chose again whom a restored EduPage reply goes to: a reload brings that choice back (storedEduTo). */
export function keepEduTo(rootId: string) {
  const it = retries().get(rootId);
  if (!it) return;
  it.all = S.eduTo.get(rootId) || null;
  saveRetries();
}
export function keepRetry(key: string, it: Omit<Retry, 'at'>) {
  retries().set(key, { ...it, at: Date.now() });
  saveRetries();
}
export function retryOf(key: string, sig: string, files: File[]): Retry | null {
  const was = retries().get(key);
  if (!was) return null;
  retries().delete(key);
  saveRetries();
  return was.sig === sig && Date.now() - was.at < RETRY_MS
    && was.files.length === files.length && was.files.every((f, i) => f === files[i]) ? was : null;
}
export function retryEchoed(txn: string) {
  const kept = retries();
  if (!kept.size) return;
  let gone = false;
  for (const [key, it] of kept) {
    if (it.txns.at(-1) !== txn) continue;
    gone = kept.delete(key);
    const files = S.attach.get(key) || [];
    if (boxNow(key) !== it.box || files.length !== it.files.length || files.some((f, i) => f !== it.files[i])) continue;
    deleteDraft(key);
    S.attach.delete(key);
    S.eduTo.delete(key);
    if (S.replyTo?.room === key) S.replyTo = null;
    if (isEduNew(key)) { delete S.eduNews[key]; saveNew(); }
  }
  if (gone) saveRetries();
}

/** Right before a message with a reply goes: throws (`held`, not a network error) and says why when the reply may
 *  not go any more (heldReply asks the homeserver). */
export async function checkReply(r: Room, content: Content) {
  const why = await heldReply(r, r.id, content?.['m.relates_to']?.['m.in_reply_to']?.event_id);
  if (!why) return;
  alert(why);
  throw Object.assign(new Error(why), { status: 400, held: true });
}

/** What a failed request throws: `held` when the reply may not go, the server's answer when there was one. */
export type Failure = { held?: boolean; data?: { error?: string }; message?: string } | undefined;
/** A message that did not leave this window stays in the chat as „neodoslané“; `retry` sends it again. */
export function failLocal(r: Room, txn: string, err: unknown, retry: () => void) {
  const p = r.pending.get(txn);
  if (!p) return;
  const reason = isNetErr(err) ? T('nie je spojenie so serverom') : (err as Failure)?.data?.error || (err as Failure)?.message || T('server ju odmietol');
  Object.assign(p, { failed: reason, waiting: false, retry });
  r.version++;
  render();
}

/** Sends a message again; `build` gives its content (an upload for a file, so a failed upload can be tried again
 *  too). „Znova odoslať“ of a bubble from this window passes its own `txn`: if the first try reached the server and
 *  only its answer was lost, the homeserver gives back that event instead of a second message. A new copy (a
 *  forward, a message the bridge refused) gets a new one. A failure leaves it in the chat to try once more. */
export async function sendAgain(r: Room, type: string, shown: Content, build: () => Promise<Content>, txn: string = txnId()) {
  r.pending.set(txn, { event_id: txn, type, pending: true, sender: S.userId!, origin_server_ts: Date.now(), content: shown });
  r.version++;
  render();
  let content: Content | undefined;
  try {
    content = await build();
    await checkReply(r, content); // every way of sending again ends here
    const res = await call<{ event_id?: string }>('PUT', `/rooms/${q(r.id)}/send/${type}/${txn}`, content);
    settleChat(r, txn, res, content);
  } catch (err) {
    if (!r.pending.has(txn)) return render(); // its copy came first: it went, only its answer was lost
    if (isNetErr(err)) goOffline();
    // Built but no network: it waits and goes out by itself, as a typed text does.
    if (isNetErr(err) && content && type === 'm.room.message') {
      r.pending.delete(txn);
      queueOut(r, txn, content);
      return render();
    }
    failLocal(r, txn, err, () => sendAgain(r, type, shown, build, txn));
  }
}

/** „Znova odoslať“: a bubble from this window runs its send again; a message the bridge did not take goes as a
 *  new one that names it, so it leaves the chat on every device. */
export async function resendFailed(r: Room, ev: Ev) {
  const rel = ev.content?.['m.relates_to'];
  let why: string;
  try { why = await heldReply(r, r.id, rel?.['m.in_reply_to']?.event_id); } catch { return alert(T('Teraz to nejde, skús to znova, keď bude sieť.')); }
  if (why) return alert(why);
  if (!await strangerYes(r)) return;
  if (ev.pending) {
    r.pending.delete(ev.event_id);
    r.version++;
    return ev.retry?.();
  }
  const { [RESEND_OF]: _, 'm.relates_to': __, 'm.new_content': ___, ...content } = contentOf(roomModel(r), ev);
  if (rel?.['m.in_reply_to']) content['m.relates_to'] = { 'm.in_reply_to': rel['m.in_reply_to']! };
  return sendAgain(r, ev.type, content, async () => ({ ...content, [RESEND_OF]: ev.event_id }));
}

/** „Zahodiť“: a bubble from this window just goes; a message on the server is deleted (it never reached anyone). */
export function dropFailed(r: Room, ev: Ev) {
  if (ev.pending) {
    r.pending.delete(ev.event_id);
    saveOutbox(outbox().filter((x) => x.txn !== ev.event_id)); // a held reply the stash could not take
    r.version++;
    return render();
  }
  sendLocal(r, 'm.room.redaction', { redacts: ev.event_id }, T('Správu sa nepodarilo zahodiť.'));
}
