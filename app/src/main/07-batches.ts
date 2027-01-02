import { isDrawing } from '../keep.ts';
import { T } from '../i18n.ts';
import { icon, typingDots } from '../icons.ts';
import type { Content, Ev, Member, Obj, Room, RoomModel, Entry } from '../types.ts';
import { noteReact, archivedVoice, isChatNote, mirrorMark, mirrorRoom, mirrorWords, codesInInbox, entryOf, openTemp, tempKeys, BATCHES, wantMailNew, DC_DM, META_GHOST, POLL_END, POLL_RESPONSE, POLL_START, RESEND_OF, S, WINDOW, bridgeFailure, calYmd, copyNote, dc, failReason, feed, h, inboxState, isBot, isConnector, isDirect, memberName, peopleOf, putAccount, render, renderSoon, setChatState, timeLabel, typingMine, avatar, appOf, renderEpoch } from './all.ts';
// ------------------------------------------------------------------ batches

/** Messages from others come when Karchi wants them: when he asks ('manual': the eye) or at the times he sets
 *  ('times'). "Hneď" ('live') is gone on purpose (Karchi, 16. 11.): a stored 'live', or none, shows everything
 *  until the first sync turns it into 'manual' (keepBatchesHeld), so nothing seen before is hidden. Either opens a reading window: for its few minutes messages come right away, also
 *  replies to what he wrote; outside one nothing comes by itself, not even an answer to him (isHeld). The eye opens one of the day's few reading windows Feed shares (count and length set
 *  in Settings, kept by the feed server); clicking during one adds nothing. Mode and times change from tomorrow
 *  (`pending: {mode, times, from}`), so a change never opens anything today.
 *  One that arrived after a window stays out of sight (no unread mark, preview, move to the top or read receipt);
 *  what came before its end stays seen. Writing is never held. EduPage stays live unless he holds it too, and live
 *  it adds nothing to the window title's count. `since` is when he last saw everything: nothing before it is held. */
/** A change of the batch settings waiting for its day (`from`, a YYYY-MM-DD). */
export type BatchChange = { mode: string; times: string[]; edupage?: boolean; from: string };
/** The batch settings as account data keeps them (sk.karchi.batches), with the defaults of BATCH_DEFAULT filled in. */
export type BatchPrefs = {
  mode: string; times: string[]; edupage: boolean; since?: number; eduSince?: number; timesFrom?: number; on?: boolean;
  pending?: BatchChange | null;
  /** false: Feed opens a window for itself only, the waiting messages stay for the eye (Karchi, 2026-12-07). */
  feedMessages?: boolean;
};
/** The reading window the feed server gave (sk.karchi.window). */
export type ReadingWindow = {
  day: string; start: number; end: number; used?: number; count?: number; minutes?: number;
  /** opened by Feed for itself: messages keep waiting; `msgEnd` is the end of the last window that showed them */
  feedOnly?: boolean; msgEnd?: number;
};
/** { cut: messages from others up to it show (Infinity while live), next: the coming batch time (0 when none),
 *  until: the end of the window that runs now (0 when none) }. */
export type BatchWindow = { cut: number; next: number; until: number };
/** `temp`: not work, only „Na chvíľu“, ending at `until`; `reply`: „Kým odpíšem“, it ends sooner with Karchi's first
 *  message in that chat after `since` (endTempOnReply). */
export type WorkEntry = { name?: string; since?: number; until?: number; temp?: boolean; reply?: boolean };

export const BATCH_DEFAULT = { mode: 'live', times: ['07:00', '14:00', '20:00'], edupage: false };
// Asked for by every chat on every render: kept until the stored settings object is replaced (never mutate it).
export let batchPrefsMemo: { src: Obj | undefined; day: string; b: BatchPrefs } | null = null;
export function batchPrefs(): BatchPrefs {
  const src = S.account[BATCHES] as Partial<BatchPrefs> | undefined;
  const day = src?.pending ? calYmd(Date.now()) : '';
  if (batchPrefsMemo && batchPrefsMemo.src === src && batchPrefsMemo.day === day) return batchPrefsMemo.b;
  let b: BatchPrefs = { ...BATCH_DEFAULT, ...(src || {}) };
  // The first version stored only `on` (times).
  if (!src?.mode && b.on) b.mode = 'times';
  if (b.pending && b.pending.from <= day) b = takePending(b);
  batchPrefsMemo = { src, day, b };
  return b;
}
/** A waiting change on its day: what the old way showed by that midnight stays seen, and the new times count only
 *  from that midnight on (yesterday's new times would show what waited, without any window). */
export function takePending(b: BatchPrefs): BatchPrefs {
  const { from, ...change } = b.pending!;
  const midnight = new Date(`${from}T00:00`).getTime();
  const { cut } = scheduledCut(b, midnight, windowMinutes() * 60000);
  return { ...b, ...change, pending: null, timesFrom: midnight, since: Math.max(b.since || 0, cut === Infinity ? midnight : cut) };
}
/** What Settings show and edit: the mode and times from tomorrow on when a change waits. */
export function batchTarget() {
  const { from, ...change } = (batchPrefs().pending || {}) as Partial<BatchChange>;
  return { ...batchPrefs(), ...change };
}
export const tomorrowYmd = () => { const d = new Date(); d.setDate(d.getDate() + 1); return calYmd(d); };
export const BATCH_MODES: [string, string][] = [['manual', T('Keď chcem')], ['times', T('V časoch')]];
/** No more "Hneď": an old setting, an older Weft window or a fresh account moves to "Keď chcem" from now on. */
export function keepBatchesHeld() {
  if (batchPrefs().mode === 'live') return saveBatches({ mode: 'manual', pending: null }, true);
  // A change whose day came: stored as the settings now, so other devices and older windows see it too.
  if (S.account[BATCHES]?.pending && !batchPrefs().pending) {
    S.account[BATCHES] = batchPrefs();
    putAccount(BATCHES, S.account[BATCHES]).catch(() => {});
  }
}

/** The newest reading window this device knows: from account data or the feed server's last answer. */
export const readingWindow = (): ReadingWindow | null => (S.account[WINDOW] as ReadingWindow | undefined) || null;
export const windowMinutes = () => readingWindow()?.minutes || 10;
export const windowOpen = () => { const w = readingWindow(), now = Date.now(); return !!w && now >= w.start && now < w.end; };
/** A window runs that shows the waiting messages too (not Feed's own). */
export const messagesOpen = () => windowOpen() && !readingWindow()!.feedOnly;
/** Whether opening Feed opens the waiting messages too (Settings → Správy). */
export const feedOpensMessages = () => batchPrefs().feedMessages !== false;
/** Today's windows not used yet (`count` and `used` come from the feed server; one from yesterday leaves all of today's). */
export function windowsLeft() {
  const w = readingWindow();
  const today = calYmd(Date.now());
  if (w?.day === today) return Math.max(0, (w.count || 1) - (w.used || 1));
  const p = feed.policy() as { count: number; minutes: number; next?: { from: string; count: number } } | undefined;
  return (p?.next?.from! <= today ? p!.next!.count : p?.count) || w?.count || 1;
}
/** "1 okno", "2 okná", "5 okien". */
export const windowsWord = (n: number) => `${n} ${n === 1 ? T('okno') : n >= 2 && n <= 4 ? T('okná') : T('okien')}`;
/** The eye can show the messages: Feed's own window runs (it joins it, no new one), or one of today's is left and
 *  none runs now. The feed server decides in the end. */
export const canOpenWindow = () => (windowOpen() ? !messagesOpen() : windowsLeft() > 0);
/** Takes a window the feed server gave. A late answer never brings back an older window or a later end; the same
 *  window may come again with a new day's count and length. */
export function takeWindow(w: Obj | null | undefined) {
  const old = S.account[WINDOW] as ReadingWindow | undefined;
  if (!w || typeof w.start !== 'number' || typeof w.end !== 'number' || typeof w.day !== 'string') return false;
  if (old && (old.start > w.start || (old.start === w.start && old.end < w.end))) return false;
  // Letting the messages into Feed's own window is one way: a late answer from before it never holds them again.
  if (old && old.start === w.start && !old.feedOnly && w.feedOnly) return false;
  if (old && old.start === w.start && old.end === w.end && old.used === w.used && old.count === w.count && old.minutes === w.minutes
    && !!old.feedOnly === !!w.feedOnly && old.msgEnd === w.msgEnd) return false;
  S.account[WINDOW] = w;
  return true;
}
/** Opens one of today's reading windows for waiting messages and Feed together (or lets the messages into Feed's
 *  own running window); Feed's server keeps the count. */
export function openWindow() {
  if (S.offline) return alert(T('Okno na čítanie sa otvorí, keď budeš online.'));
  feed.openWindow(false);
}

export const LIVE: BatchWindow = { cut: Infinity, next: 0, until: 0 };
export let batchMemo: { b: BatchPrefs; rw: ReadingWindow | null; w: BatchWindow; from: number; until: number } | null = null; // the same until the next batch time or the end of a window
export function batchWindow(now: number = Date.now()): BatchWindow {
  // No feed server for this account, so no window could ever open: nothing waits. Only the feed's own 404 in this
  // run says so (feedGone); a kept flag hides the eye at once but never releases what the owner's windows hold.
  if (S.feedGone) return LIVE;
  const b = batchPrefs();
  const rw = readingWindow();
  if (batchMemo && batchMemo.b === b && batchMemo.rw === rw && now >= batchMemo.from && now < batchMemo.until) return batchMemo.w;
  const w = batchWindowAt(b, now, rw);
  batchMemo = { b, rw, w, from: now, until: Math.min(w.next || Infinity, w.until || Infinity, rw && now < rw.start ? rw.start : Infinity) };
  return w;
}
export function batchWindowAt(b: BatchPrefs, now: number, rw: ReadingWindow | null): BatchWindow {
  if (b.mode === 'live') return { cut: Infinity, next: 0, until: 0 };
  const base = scheduledCut(b, now, (rw?.minutes || 10) * 60000);
  // The eye's window: live while it runs, and what came before its end stays seen afterwards. Feed's own window
  // shows no messages; what the last window before it showed stays seen.
  if (rw && !rw.feedOnly && now >= rw.start && now < rw.end) return { cut: Infinity, next: base.next, until: Math.max(rw.end, base.until) };
  if (base.until) return base;
  return { ...base, cut: Math.max(base.cut, rw?.feedOnly ? rw.msgEnd || 0 : rw && rw.end <= now ? rw.end : 0) };
}
/** The cut of the chosen mode alone; a batch time opens a window of the same few minutes as the eye's. */
export function scheduledCut(b: BatchPrefs, now: number, dur: number): BatchWindow {
  if (b.mode === 'manual') return { cut: b.since || 0, next: 0, until: 0 };
  const times = (b.times || []).filter((t) => /^\d\d:\d\d$/.test(t));
  if (!times.length) return { cut: b.since || 0, next: 0, until: 0 }; // no valid time: waits for the eye, never live
  // Turning batches on hides nothing that came before (he may have read it already): `since` is when he did.
  let cut = -Infinity;
  let next = Infinity;
  for (const days of [-1, 0, 1]) {
    for (const t of times) {
      const d = new Date(now);
      d.setDate(d.getDate() + days);
      d.setHours(Number(t.slice(0, 2)), Number(t.slice(3)), 0, 0);
      const at = d.getTime();
      if (at <= now) { if (at >= (b.timesFrom || 0)) cut = Math.max(cut, at); }
      else next = Math.min(next, at);
    }
  }
  if (cut + dur > now) return { cut: Infinity, next, until: cut + dur };
  return { cut: Math.max(cut + dur, b.since || 0), next, until: 0 };
}
// „Práca“ (chat menu, Settings → Správy and → Účty): { [key]: { name, until? } }. A key is a person's user id (what
// they write never waits, in their own chat and in groups alike), a group's room id (everything in it), `net:<app>`
// (a whole account: every chat of that network) or `mail:<address>` (a Gmail or Outlook address: every mail thread
// that gets a new mail after `since`, when it was marked, comes into the inbox unread). Unmarked, a key keeps `until`
// (when): what came before it stays seen. Weft on every device reads the same account data.
export const WORK = 'sk.karchi.work';
export let workMemo: { src: Obj | undefined; times: Map<string, number> } | null = null;
export let workVer = 0; // counts the lists seen, for the inbox rows' memo
/** User id -> the time up to which their messages come at once (Infinity while marked, a „Na chvíľu“ its end); kept
 *  until the stored object is replaced (never mutate it). */
export function workTimes(): Map<string, number> {
  const src = S.account[WORK];
  if (!workMemo || workMemo.src !== src) {
    workVer++;
    workMemo = { src, times: new Map(Object.entries((src || {}) as Record<string, WorkEntry | undefined>).map(([id, w]): [string, number] => [id, w?.until || Infinity])) };
  }
  return workMemo.times;
}
/** The temporary marks that still run („Na chvíľu“): [key, end], soonest end first. */
export const tempWork = (now = Date.now()) => (Object.entries(S.account[WORK] || {}) as [string, WorkEntry][])
  .filter(([, w]) => w?.temp && (w.until || 0) > now).map(([id, w]): [string, number] => [id, w.until!]).sort((a, b) => a[1] - b[1]);
/** Shows people or a group (`[[key, name]]`) at once until `until` (null ends it now), without making them work; with
 *  `reply` also only until Karchi writes there. A work mark is left alone: it shows at once anyway. */
export function setTemp(keys: [string, string][], until: number | null, reply = false) {
  const next: Obj = { ...(S.account[WORK] || {}) };
  const now = Date.now();
  for (const [id, name] of keys) {
    const w = next[id] as WorkEntry | undefined;
    if (w && !w.until) continue;
    if (until) next[id] = { name: w?.name || name, since: !reply && w?.temp && w.until! > now ? w.since : now, until, temp: true, ...(reply ? { reply } : {}) };
    else if (w?.temp && w.until! > now) next[id] = { ...w, until: now };
  }
  putAccount(WORK, next).catch(() => alert(T('Nastavenie sa neuložilo.')));
  render();
}
/** Marked as work: what menus and settings toggle. */
export const isMarked = (id: string) => { const w = (S.account[WORK] as Record<string, WorkEntry | undefined> | undefined)?.[id]; return !!w && !w.until; };
/** Marked as work: listed in Settings → Správy. */
const marked = (kind: (id: string) => boolean) => Object.entries(S.account[WORK] || {}).filter(([id, w]) => kind(id) && !(w as WorkEntry | undefined)?.until);
export const workPeople = () => marked((id) => id.startsWith('@'));
export const workRooms = () => marked((id) => id.startsWith('!'));
export const workNets = () => marked((id) => id.startsWith('net:'));
export const workMails = () => marked((id) => id.startsWith(mailWorkKey('')));
export const mailWorkKey = (address: string | null | undefined) => `mail:${String(address || '').toLowerCase()}`;
/** A mail thread of an account marked „Práca: do inboxu“ (Maily leaves its mail alone). */
export function workMailAccount(r: Room) {
  const w = r?.mailKey && (S.account[WORK] as Record<string, WorkEntry | undefined> | undefined)?.[r.mailKey];
  return w && !w.until ? w : null;
}
/** A mail thread of a work address with a mail since it was marked: in the inbox, unread until opened. */
export function workMailKeyed(r: Room) {
  const w = workMailAccount(r);
  return !!w && r.archiveLast! > (w.since || 0);
}
/** In the inbox like a chat: a work address's new mail, or new mail from a sender Karchi wants (Maily, Chcem), when
 *  mail shows now (only in a reading window, Karchi 2026-12-14); never a one-time code's mail unless Settings → Labs
 *  lets it in (the corner window shows the code). */
export const workMailNew = (r: Room) => (workMailKeyed(r) || wantMailNew(r)) && (!r.mailCode || codesInInbox()) && (r.archiveLast || 0) <= batchWindow().cut;
export const workMailUnread = (r: Room) => workMailNew(r) && !r.archiveLastMine && !mailOpened(r);
/** The mail thread's newest mail was opened in Weft, on any device (markRoomRead). */
export const mailOpened = (r: Room) => (r.archiveLast || 0) <= (inboxState()[r.id]?.seen || 0);
/** The whole-account key of a room's network (a Priamo chat is the Matrix account's). */
export const netKey = (app: string | null) => `net:${app === 'priamo' ? 'matrix' : app}`;
/** Up to when a room shows everything at once for work: its group's mark or its network's (Infinity while marked). */
export const roomWork = (r: Room) => Math.max(workTimes().get(r.id) || 0, r.app ? workTimes().get(netKey(r.app)) || 0 : 0,
  r.mailKey ? workTimes().get(r.mailKey) || 0 : 0);
/** The people a chat entry is with (a merged chat's on each network); none for a group. */
export const entryPeople = (e: Entry | null | undefined) => (e?.kind === 'room' ? (e.rooms || [e.room]).map((r) => dmPartner(r)).filter(Boolean) as [string, Member][] : []);
export const entryRooms = (e: Entry | null | undefined) => (e?.kind === 'room' ? (e.rooms || [e.room]).filter(Boolean) as Room[] : []);
/** A group on its network, also while only one other person of it has joined (WhatsApp, Messenger and Instagram
 *  name the receiver only of one-to-one portals; read from the kept room state, so an offline copy agrees), so
 *  „Práca“ marks the group itself, not that person. */
export const isNetGroup = (r: Room) => !dmPartner(r) || !isDirect(r)
  || (['whatsapp', 'messenger', 'instagram'].includes(r.app!) && ![...r.state].some(([key, c]) => key.startsWith('m.bridge|') && c.channel?.['fi.mau.receiver']));
/** The people „Práca“ marks for an entry: a one-to-one or merged chat's, none for a group. */
export const entryWorkPeople = (e: Entry) => { const rooms = entryRooms(e); return rooms.length === 1 && isNetGroup(rooms[0]!) ? [] : entryPeople(e); };
/** Shows „práca“: its person is marked, or every room of it shows at once (a merged chat whose one network is a
 *  whole-work account still waits on the others). */
export const entryWork = (e: Entry) => entryWorkPeople(e).some(([id]) => workTimes().get(id) === Infinity) || (entryRooms(e).length > 0 && entryRooms(e).every((r) => roomWork(r) === Infinity));
/** Marks or unmarks people (`[[user id, member?]]`), groups or accounts (`[[key, name]]`) as work; their waiting
 *  messages show at once. */
export function setWork(people: [string, (string | Member)?][], on: boolean) {
  const next: Obj = { ...(S.account[WORK] || {}) };
  for (const [id, m] of people) {
    if (!on && !isMarked(id)) continue; // a merged chat's other networks were never marked: they keep waiting
    const name = (next[id] as WorkEntry | undefined)?.name || (typeof m === 'string' ? m : bareName(m?.name || S.names.get(id) || id));
    next[id] = on ? { name, since: Date.now() } : { name, until: Date.now() };
  }
  putAccount(WORK, next).catch(() => alert(T('Nastavenie sa neuložilo.')));
  render();
}
/** Times Karchi wrote into a chat, oldest first: the server counts unread messages only after his newest one
 *  (roomModel's `counted`). Kept per room version. */
export function talkOf(r: Room | null | undefined): number[] | null {
  if (!r) return null;
  // What came since is only other people's messages: his own times are what they were.
  if (r.talk && r.added?.to === r.version && r.talk.version >= r.added.from) r.talk.version = r.version;
  if (r.talk?.version !== r.version) {
    // His messages of the last two days stay known when a limited sync empties the room or the kept copy has only
    // its newest events (`talkKept`, kept with the copy).
    const from = Date.now() - 2 * 864e5;
    const set = new Set((r.talkKept || []).filter((t) => t >= from));
    for (const ev of r.events.values()) {
      if (ev.sender !== S.userId || ev.localTs || !ev.event_id?.startsWith('$') || ev.content?.['m.relates_to']?.rel_type === 'm.replace') continue;
      if (ev.type === 'm.room.message' || ev.type === 'm.sticker' || POLL_START.includes(ev.type)) set.add(ev.origin_server_ts);
    }
    const list = [...set].sort((a, b) => a - b);
    r.talkKept = list.filter((t) => t >= from);
    r.talk = { version: r.version, list };
  }
  return r.talk.list;
}
// Outside a reading window nothing shows by itself (Karchi, 2026-12-13: „nemôže sa len tak žiadna konverzácia ukázať
// mimo okna“). Only what he chose: a person marked work or „Na chvíľu“ (their times in workTimes), a group or account
// (roomCut), „Ukázať teraz“ (roomCut). An answer in a chat he wrote into waits too; „Na chvíľu“ shows it. A bridge's
// „not bridged“ notice is about his own message and never waits. What a group's copy sends in his name (58-mirror.ts)
// are other people's words, so it waits like them.
export const isHeld = (ev: Ev, cut: number) => ev.origin_server_ts > cut && (ev.sender !== S.userId || mirrorWords(ev)) && !bridgeFailure(ev)
  && !(ev.origin_server_ts <= (workTimes().get(ev.sender) || 0));
/** The time a bridged chat shows messages up to: the last batch, or later where Karchi chose "Ukázať teraz". */
export function roomCut(r: Room) {
  const { cut } = batchWindow();
  if (cut === Infinity) return cut;
  const work = workTimes().size ? roomWork(r) : 0;
  return work === Infinity ? work : Math.max(cut, inboxState()[r.id]?.shown || 0, work);
}
export const eduCut = () => (batchPrefs().edupage ? Math.max(batchWindow().cut, batchPrefs().eduSince || 0) : Infinity);
/** A receipt never passes a held message, not even with Karchi's own later message: a bridge marks read by time,
 *  so a receipt on his reply would tell WhatsApp or Messenger he saw what still waits. */
export function readUpTo(events: Ev[], cut: number) {
  let firstHeld = Infinity, last: Ev | undefined;
  for (const ev of events) if (isHeld(ev, cut) && ev.origin_server_ts < firstHeld) firstHeld = ev.origin_server_ts;
  // Only what the server knows can be read up to; a reaction still on its way has a local id.
  for (const ev of events) if (ev.origin_server_ts < firstHeld && !(last && last.origin_server_ts >= ev.origin_server_ts) && ev.event_id.startsWith('$')) last = ev;
  return last;
}
/** The cut for any room id, for search results. */
export const cutOf = (roomId: string) => { if (roomId === S.roomId) return eduCut(); const r = S.rooms.get(roomId); return r ? roomCut(r) : Infinity; };

/** Karchi writes into a chat whose new messages wait: they would come in already read (his own message resets the
 *  server's count and stands after them), so the chat is marked to come back unread with their batch. */
export function noteHeldReply(r: Room) {
  const m = roomModel(r);
  if (m.held && !inboxState()[r.id]?.held) setChatState(r.id, { held: m.cut });
}
/** EduPage counts in the window title unless batches are on and it stays live, so it never draws the eye. */
export const eduQuiet = () => batchPrefs().mode !== 'live' && !batchPrefs().edupage;

export let batchTimer: ReturnType<typeof setTimeout> | number = 0;
export let batchFor = 0;
/** Wakes the page at the next batch time or the end of a window. Called on each render. */
export function scheduleBatch() {
  const { next: batch, until } = batchWindow();
  // „Na chvíľu“ ending hides that chat's new messages again and takes it out of its section.
  const next = Math.min(batch || Infinity, until || Infinity, windowOpen() ? readingWindow()!.end : Infinity, tempWork()[0]?.[1] || Infinity);
  if (next === batchFor) return;
  clearTimeout(batchTimer);
  batchFor = next;
  // Timers stall while the laptop sleeps; the focus event re-renders on waking anyway.
  if (next && next !== Infinity) batchTimer = setTimeout(() => { batchFor = 0; S.view === 'main' && render(); }, Math.min(next - Date.now() + 500, 2 ** 31 - 1));
}

/** Saves batch settings. Mode, times and letting EduPage through wait for tomorrow (`now` only for moving off the
 *  old "Hneď"), so a change never shows anything today; holding EduPage too starts at once. */
export async function saveBatches(patch: Partial<BatchPrefs>, now: boolean = false) {
  const before = batchPrefs();
  // What he can see now stays seen: a change never hides it again (a later time, another mode, EduPage joining).
  const { cut } = batchWindow();
  const seen: { since: number; eduSince?: number } = { since: cut === Infinity ? Date.now() : Math.max(before.since || 0, cut) };
  if (patch.edupage && !before.edupage) seen.eduSince = Date.now();
  if (!now && ('mode' in patch || 'times' in patch || 'edupage' in patch)) {
    const { mode, times, edupage, ...rest } = patch;
    const target = batchTarget();
    const to = { mode: mode ?? target.mode, times: times ?? target.times, edupage: !!(edupage ?? target.edupage) };
    const edu = to.edupage || !!before.edupage;
    const same = to.mode === before.mode && to.times.join() === before.times.join() && to.edupage === edu;
    patch = { ...rest, edupage: edu, pending: same ? null : { ...to, from: tomorrowYmd() } };
  }
  const next: BatchPrefs = { ...before, ...seen, ...patch };
  delete next.on;
  S.account[BATCHES] = next;
  render();
  await putAccount(BATCHES, next).catch(() => alert(T('Nastavenie sa neuložilo.')));
}

/** The bar in a chat with held messages: when they come, and the way to see them now (one of today's windows). */
export function heldBar(r: Room, m: RoomModel) {
  if (!m.held) return null;
  const { next } = batchWindow();
  const one = m.held === 1;
  const can = canOpenWindow();
  return h('div', { class: 'held' },
    h('span', {}, next ? `${one ? T('Nová správa sa ukáže') : T('Nové správy sa ukážu')} o ${timeLabel(next)}.`
      : can && windowOpen() ? (one ? T('Nová správa čaká.') : T('Nové správy čakajú.'))
      : can ? T`${one ? T('Nová správa čaká.') : T('Nové správy čakajú.')} Dnes ešte ${windowsWord(windowsLeft())} na čítanie.`
      : T`${one ? T('Nová správa počká') : T('Nové správy počkajú')} na zajtrajšie okno.`),
    can ? h('button', { class: 'ghost', onclick: openWindow }, windowOpen() ? T`Ukázať do ${timeLabel(readingWindow()!.end)}` : T`Ukázať na ${windowMinutes()} min`) : null,
    // Only this person or group, at once for a few hours („Na chvíľu“ in the side list), not a reading window.
    tempKeys(entryOf(r.id)).length ? h('button', { class: 'ghost', title: T('Jeho správy sa ukážu hneď, aj mimo okna, do času, ktorý vyberieš'), onclick: () => openTemp(entryOf(r.id)) }, T('Tento chat na chvíľu…')) : null);
}

// Who types: the network's stop is held 3 s (bridges stop and start again between words), so „píše…“ never flickers;
// their message ends it at once. `typingSince` keeps when each began, for the pendant's „píše 12 s“.
const TYPING_HOLD = 3000;
const typingSince = new Map<string, number>(); // room\nuser -> ms the typing began
const typingStopped = new Map<string, number>(); // room\nuser -> ms the network said it stopped
/** A sync's m.typing for `r`: who types now (Karchi left out). */
export function typingSeen(r: Room, ids: string[]) {
  const now = Date.now();
  for (const id of ids) {
    typingStopped.delete(`${r.id}\n${id}`);
    if (!typingSince.has(`${r.id}\n${id}`)) typingSince.set(`${r.id}\n${id}`, now);
  }
  for (const id of r.typing) if (!ids.includes(id)) typingStopped.set(`${r.id}\n${id}`, now);
  if (r.typing.some((id) => !ids.includes(id))) setTimeout(renderSoon, TYPING_HOLD + 50);
  r.typing = ids;
}
/** When `id` began typing in `r` (ms). */
export const typingStart = (r: Room, id: string) => typingSince.get(`${r.id}\n${id}`) ?? Date.now();
/** Who is typing in a chat now, as far as Karchi may see it: someone whose message would wait for a batch is
 *  not shown typing either, and offline nothing is current. */
export function typingIn(r: Room) {
  if (S.offline) return [];
  const now = Date.now();
  const held = [...typingStopped.keys()].filter((k) => k.startsWith(`${r.id}\n`)).map((k) => k.slice(r.id.length + 1));
  if (!r.typing.length && !held.length) return [];
  const cut = roomCut(r);
  return [...new Set([...r.typing, ...held])].filter((id) => {
    const k = `${r.id}\n${id}`, stop = typingStopped.get(k);
    if (stop !== undefined && (now - stop >= TYPING_HOLD || (roomModel(r).messages.findLast((ev) => ev.sender === id)?.origin_server_ts ?? 0) >= typingStart(r, id))) {
      typingStopped.delete(k);
      typingSince.delete(k);
      return false;
    }
    return !isHeld({ origin_server_ts: now, sender: id } as Ev, cut);
  });
}
/** „píše 12 s“: how long someone has been typing. */
export function typingFor(since: number) {
  const s = Math.max(1, Math.round((Date.now() - since) / 1000));
  return s < 60 ? T`píše ${s} s` : T`píše ${Math.floor(s / 60)} min`;
}
// The pendant's „píše 12 s“ counts on while the mouse or the keys are on it, and only then.
let typingClock: ReturnType<typeof setInterval> | 0 = 0;
const typingCount = (open: Element) => { for (const el of open.querySelectorAll<HTMLElement>('[data-since]')) el.textContent = typingFor(Number(el.dataset.since)); };
function typingTick() {
  const open = document.querySelector('.tpend .theirs:hover, .tpend .theirs:focus-within');
  if (!open) { clearInterval(typingClock); typingClock = 0; return; }
  typingCount(open);
}
// The card opens with the time as it is now, not as the last render left it.
const typingWatch = (e: Event & { currentTarget: HTMLElement }) => { typingCount(e.currentTarget); if (!typingClock) typingClock = setInterval(typingTick, 1000); };
/** „píše…“ in the chat (Karchi, 2026-12-13: council's návrh 4, „oni píšu iba na jednej strane a ja budem v strede“):
 *  a mark of no height after the last message, so nothing it shows ever moves a message; its pendants hang in the
 *  list's bottom padding. Left whoever types: their faces and still dots, and the mouse on it names each in full with
 *  how long they type. Centred Karchi's own typing as the network shows it (typingMine), or „Skopírované“. The word for
 *  his newest message's state is gone with the old status line: the mark in the bubble says it, its title in words. */
export function typingPend(parts: Room[]) {
  const who = parts.flatMap((x) => typingIn(x).map((id) => ({ x, id, name: memberName(x, id), since: typingStart(x, id) })));
  const mine = copyNote ? h('span', { class: 'tword' }, copyNote) : typingMine(parts);
  const say = who.length === 1 ? T`${who[0]!.name} píše…` : who.length ? T`${who.slice(0, -1).map((w) => w.name).join(', ')} a ${who.at(-1)!.name} píšu…` : '';
  return h('div', { class: 'tpend', 'data-key': '__typing' },
    who.length ? h('div', { class: 'theirs', role: 'status', tabindex: 0, 'aria-label': say, onmouseenter: typingWatch, onfocus: typingWatch },
      h('span', { class: 'faces' }, who.slice(0, 3).map((w) => avatar(w.x.members.get(w.id)?.avatar, w.name, 16))),
      h('span', { class: 'tpill they', 'aria-hidden': 'true' }, typingDots(24)),
      h('div', { class: 'tpop' }, who.map((w) => h('div', { class: 'trow' },
        avatar(w.x.members.get(w.id)?.avatar, w.name, 20),
        h('b', {}, w.name),
        parts.length > 1 ? h('img', { src: appOf(w.x.app)?.icon, alt: appOf(w.x.app)?.name || '' }) : null,
        h('span', { 'data-since': String(w.since) }, typingFor(w.since)))))) : null,
    mine ? h('div', { class: 'mine', role: 'status' }, mine) : null);
}

/** The eye beside the search: opens one of today's windows, shows while it runs, rests once all were used. */
export function windowButton() {
  const open = messagesOpen();
  const can = canOpenWindow();
  const title = open ? T`Nové správy a feed sú otvorené do ${timeLabel(readingWindow()!.end)}`
    : can ? windowOpen() ? T`Ukázať nové správy aj vo feede otvorenom do ${timeLabel(readingWindow()!.end)}`
      : T`Ukázať nové správy a feed na ${windowMinutes()} min (dnes ešte ${windowsWord(windowsLeft())})`
    : T('Dnešné okná na čítanie sa minuli. Nové budú o polnoci.');
  // With its word (Karchi, 2026-12-07): the eye alone said nothing.
  return h('button', { class: `filter word reveal${open ? ' on' : ''}`, title, 'aria-label': title, 'aria-pressed': String(open), disabled: !can, onclick: openWindow },
    // Open, its word is the end alone („19:01“, the rest in its title), so „Nízka priorita“ fits beside it whole.
    icon('eye'), h('span', {}, open ? timeLabel(readingWindow()!.end) : T('Ukázať')));
}

/** Settings → Správy: the inbox shows reactions and deleted messages too (account data, off by default). Off, a row
 *  shows its newest message that is still there, and a deletion neither moves the chat up nor makes it unread. */
export const INBOX_EXTRAS = 'sk.karchi.inbox.extras';
export const inboxExtras = () => S.account[INBOX_EXTRAS]?.show === true;
/** The message an inbox row shows: the newest one, or with inboxExtras the newest reaction when it came later. */
export function inboxLast(m: RoomModel) {
  // What the group mirror copies here in Karchi's name is no news for him (58-mirror.ts); his friend's words in a group are.
  const quiet = (ev: Ev) => !!mirrorMark(ev) && mirrorMark(ev)!.kind !== 'out';
  if (!inboxExtras()) return m.messages.findLast((ev) => !isRedacted(m, ev) && !quiet(ev)) || m.messages.find((ev) => !isRedacted(m, ev));
  const last = m.messages.findLast((ev) => !quiet(ev)) || m.messages[0];
  return m.lastReaction && (!last || m.lastReaction.origin_server_ts > last.origin_server_ts) ? m.lastReaction : last;
}
/** Unread count of a room: the server's, or the messages from others after the one his receipt is on when there are
 *  more. Any receipt starts the server's count over (Tuwunel), also one a bridge sets because he read the chat on his
 *  phone up to a message before the newest: what came after it stays unread. */
export function roomUnread(r: Room, m: RoomModel, muted: Set<string>) {
  // The server counts held messages too; they are not unread until their batch comes.
  // A deleted message counts only when Karchi wants deleted messages in the inbox (Settings → Správy).
  const extras = inboxExtras();
  const mirrored = mirrorRoom(r.id); // each copy sent in his name starts the server's count over, so Weft counts itself
  const served = Math.max(0, r.unread - m.heldCounted - (extras ? 0 : m.goneCounted));
  const quiet = muted.has(r.id);
  // How far he read is the receipt's own message, not when it was sent (readAt): one sent at 16:00 may stop at 14:00.
  // A connector's chat has no other place to be read in, and its mails may come out of order.
  const on = r.receipts.get(S.userId!);
  const at = isConnector(r) || !on ? 0 : r.events.get(on)?.origin_server_ts || (r.readId === on ? r.readTo : 0);
  if (!mirrored && !at && (r.unread || !quiet)) return served;
  const read = Math.max(at || (m.cut === Infinity ? r.readAt : 0), r.readTo);
  let here = 0;
  for (let i = m.messages.length - 1; i >= 0; i--) {
    const ev = m.messages[i]!;
    if (ev.origin_server_ts <= read) break;
    // Writing into the chat reads it, as on the server; a copy sent in his name does not (58-mirror.ts).
    if (ev.sender === S.userId) { if (mirrorMark(ev) || (quiet && !mirrored)) continue; break; }
    // The server never counts a notice; a muted or mirrored chat it does not count at all.
    if (!quiet && !mirrored && (ev.type !== 'm.room.message' || ev.content?.msgtype === 'm.notice')) continue;
    if (extras || !isRedacted(m, ev)) here++;
  }
  return Math.max(here, served);
}

/** Where a chat's unread messages start: others' first message after Karchi's read receipt and his own last one.
 *  `receipt` is his receipt as it was when the chat opened, `to` how far it reads when its message is not loaded
 *  (reading the chat moves the live ones to the end). Without either the badge's `count` stands in; `short` means more
 *  are unread than loaded. */
export function firstNew(r: Room, count: number, receipt: string | undefined, to = r.readId === receipt ? r.readTo : 0) {
  const list = roomModel(r).messages;
  const mine = list.findLastIndex((ev) => ev.sender === S.userId && !mirrorMark(ev));
  const read = r.events.get(receipt!)?.origin_server_ts || to;
  // By position, not time: an album's photos share one timestamp. A receipt on a reaction falls back to its time.
  // Looked for from the newest one: that is where a receipt nearly always is.
  const at = receipt ? list.findLastIndex((ev) => ev.event_id === receipt) : -1;
  const after = read ? Math.max(mine, at >= 0 ? at : list.findLastIndex((ev) => ev.origin_server_ts <= read)) : mine;
  const others = list.slice(after + 1).filter((ev) => ev.sender !== S.userId);
  const ev = read ? others[0] : others.at(-Math.min(count, others.length));
  return { room: r.id, event: ev?.event_id, receipt, to, count, short: after < 0 && !r.events.has(receipt!) && (!!read || count > others.length) && !r.matrixDone };
}

/** The bridge filling in media Weft asked for (a reel's video, a shared post's photos): the same sender replaces
 *  a picture that waited for it with a picture or video. No news, so it never waits for a reading window. */
export function mediaFillIn(r: Room, ev: Ev) {
  const orig = r.events.get(ev.content['m.relates_to']!.event_id!);
  const next = ev.content['m.new_content'];
  return !!(orig?.content?.['com.beeper.unresolved_media'] && orig.sender === ev.sender && ev.content['com.beeper.dont_render_edited']
    && ['m.image', 'm.video'].includes(next?.msgtype as string) && next!.body === orig.content.body);
}

/** The model a room has with the messages sync added since (Room.added), or null when it has to be built anew. A group
 *  with thousands of messages loaded is not gone through again for each one that comes: only a plain new message of
 *  somebody else, after all there are, is added here, and the result is what building it anew gives. */
function modelWithAdded(r: Room, m: RoomModel, cut: number, counted: number): RoomModel | null {
  const a = r.added;
  if (!a || a.to !== r.version || a.from !== m.version) return null;
  // A reading only takes messages off what waits: nothing to take off when nothing was counted.
  if (counted !== m.counted && (counted < m.counted || m.heldCounted || m.goneCounted)) return null;
  let { held, heldCounted } = m, last = m.messages.at(-1)?.origin_server_ts ?? 0;
  const shown: Ev[] = [];
  for (const ev of a.evs) {
    const id = ev.event_id, c = ev.content;
    if (!c || !Object.keys(c).length || c['m.relates_to']?.rel_type || c[RESEND_OF] || ev.unsigned?.redacted_because || r.events.get(id) !== ev
      || m.redacted.has(id) || m.reactions.has(id) || m.editsApart.has(id) || bridgeFailure(ev) || isChatNote(ev) || isSetupChatter(r, ev)) return null;
    if (isHeld(ev, cut)) { held++; if (ev.origin_server_ts > counted) heldCounted++; continue; }
    if (ev.origin_server_ts < last) return null;
    last = ev.origin_server_ts;
    shown.push(ev);
  }
  for (const ev of shown) m.byId.set(ev.event_id, ev);
  return { ...m, version: r.version, held, heldCounted, counted, messages: [...m.messages, ...shown], notes: memberNotes(r, m.memberEvents) };
}

// Thousands of old chats have a model each and nearly all of its tables are empty: those share one.
const NONE: ReadonlySet<never> = new Set(), EMPTY = new Map<never, never>();
const some = <K, V>(m: ReadonlyMap<K, V>): ReadonlyMap<K, V> => (m.size ? m : EMPTY as unknown as ReadonlyMap<K, V>);
/** Messages of a room with edits, reactions and deletions applied; cached per room version. */
export function roomModel(r: Room): RoomModel {
  // One redraw asks for every chat's model many times: what reading windows and work let in is looked at once in it.
  if (r.model && r.modelAt === renderEpoch && isDrawing() && r.model.version === r.version) return r.model;
  r.modelAt = renderEpoch;
  const cut = roomCut(r);
  const work = workTimes();
  const talk = talkOf(r);
  const sending = r.pending.size;
  // The model it has, when nothing but the messages may have changed since.
  const was = r.model?.pending === sending && r.model.cut === cut && r.model.work === work ? r.model : null;
  if (was?.version === r.version) return was;
  // The server counts only what came after Karchi's own last message and his receipt (also one from another device):
  // held ones before them are not in its count.
  const counted = Math.max(talk!.at(-1) || 0, r.events.get(r.receipts.get(S.userId!)!)?.origin_server_ts || 0);
  const added = was && !sending && modelWithAdded(r, was, cut, counted);
  r.added = undefined;
  if (added) return (r.model = added);
  const all = [...r.events.values()].sort((a, b) => a.origin_server_ts - b.origin_server_ts);
  const redacted = new Set<string | undefined>();
  for (const ev of all) if (ev.type === 'm.room.redaction') redacted.add(ev.redacts || ev.content?.redacts);
  const edits = new Map<string, Ev>();
  const editCount = new Map<string, number>(); // event id -> how many times it was edited
  const reactions = new Map<string, Map<string, string[]>>(); // event id -> Map(key -> [sender])
  const ownReacts = new Map<string, string>(); // `${event id}|${key}` -> id of Karchi's own reaction
  const reactReads: RoomModel['reactReads'] = [];
  const votes = new Map<string, Map<string, string[]>>(); // poll id -> Map(sender -> answer ids of their last vote)
  const votedAt = new Map<string, number>(); // poll id -> when Karchi last voted
  const ended = new Set<string>(); // poll ids
  const memberEvents: Ev[] = [];
  let lastReaction: Ev | undefined; // the newest reaction anyone gave, for the inbox row when Karchi wants reactions there
  let messages: Ev[] = [];
  const infos: Ev[] = []; // lines about the chat itself (73-chat-changes.ts)
  for (const ev of all) {
    const isMessage = ev.type === 'm.room.message' || POLL_START.includes(ev.type);
    // Others' reactions, votes and edits wait for the batch too; their messages are counted and left out below.
    if (!isMessage && ev.type !== 'm.sticker' && ev.type !== 'm.room.member' && ev.type !== 'm.room.redaction' && isHeld(ev, cut)) continue;
    if (isMessage && ev.content?.['m.relates_to']?.rel_type === 'm.replace' && !mediaFillIn(r, ev) && isHeld(ev, cut)) continue;
    if (redacted.has(ev.event_id) && !isMessage) continue;
    const rel = ev.content?.['m.relates_to'];
    if (ev.type === 'm.reaction') {
      if (rel?.rel_type !== 'm.annotation' || !rel.key) continue;
      noteReact(ev);
      // A reaction says its sender saw that message, also when their network sends no read receipts.
      // A reaction dated before its message (a clock off) says only that they saw it by the message's own time.
      const target = r.events.get(rel.event_id!)?.origin_server_ts;
      if (ev.sender !== S.userId) reactReads.push({ user: ev.sender, event: rel.event_id!, ts: Math.max(ev.origin_server_ts, target ?? 0), event_ts: target });
      const byKey = reactions.get(rel.event_id!) || new Map<string, string[]>();
      if ((byKey.get(rel.key) || []).includes(ev.sender)) continue;
      byKey.set(rel.key, [...(byKey.get(rel.key) || []), ev.sender]);
      reactions.set(rel.event_id!, byKey);
      if (mirrorMark(ev)?.kind !== 'eye') lastReaction = ev; // how far somebody read through a copy is no news
      if (ev.sender === S.userId) ownReacts.set(`${rel.event_id}|${rel.key}`, ev.event_id);
    } else if (POLL_RESPONSE.includes(ev.type)) {
      // A vote replaces the sender's earlier one; votes after the end do not count.
      const answers = (ev.content?.['org.matrix.msc3381.poll.response'] as { answers?: string[] } | undefined)?.answers ?? ev.content?.['m.selections'];
      if (rel?.rel_type !== 'm.reference' || !Array.isArray(answers) || ended.has(rel.event_id!)) continue;
      if (!votes.has(rel.event_id!)) votes.set(rel.event_id!, new Map());
      votes.get(rel.event_id!)!.set(ev.sender, answers as string[]);
      if (ev.sender === S.userId) votedAt.set(rel.event_id!, ev.origin_server_ts);
    } else if (ev.type === 'm.room.member') {
      memberEvents.push(ev);
    } else if (POLL_END.includes(ev.type)) {
      if (rel?.rel_type === 'm.reference') ended.add(rel.event_id!);
    } else if (isMessage && rel?.rel_type === 'm.replace') {
      if (!redacted.has(ev.event_id)) { edits.set(rel.event_id!, ev); editCount.set(rel.event_id!, (editCount.get(rel.event_id!) || 0) + 1); }
    } else if (isMessage || ev.type === 'm.sticker') {
      if (isChatNote(ev)) { if (!redacted.has(ev.event_id) && !isHeld(ev, cut)) infos.push(ev); } else if (!isSetupChatter(r, ev)) messages.push(ev);
    }
  }
  // A bridge's notice that Karchi's message did not go out is no message (and never waits for a batch): his own
  // bubble says it, with „Znova odoslať“. One sent again or deleted leaves the chat, and so does the notice about
  // that deletion.
  const failed = new Map<string, { reason: string; sure: boolean }>(); // own event id -> { reason, sure }
  const own = new Map(messages.filter((ev) => ev.sender === S.userId).map((ev): [string, Ev] => [ev.event_id, ev]));
  // A message being sent again (still on its way or waiting for the network) already stands in for the old one.
  const resent = new Set([...messages, ...r.pending.values()].map((ev) => ev.content?.[RESEND_OF]).filter(Boolean));
  // Notices that name no message (legacy Discord) come in order: a run of N of them belongs to the last N of
  // Karchi's messages before it (two quick messages, or a bridge catching up after it was disconnected); only his
  // next message ends a run.
  const paired = new Map<string, string>(); // notice id -> own event id
  let ownRun: string[] = [];
  let noteRun: string[] = [];
  const pair = () => {
    noteRun.forEach((id, i) => { const to = ownRun[ownRun.length - noteRun.length + i]; if (to) paired.set(id, to); });
    ownRun = [];
    noteRun = [];
  };
  for (const ev of messages) {
    const f = bridgeFailure(ev);
    if (f && !f.target && f.kind === 'message') { noteRun.push(ev.event_id); continue; }
    if (ev.sender !== S.userId) continue; // a person's message between them ends no run
    if (noteRun.length) pair();
    ownRun.push(ev.event_id);
  }
  pair();
  messages = messages.filter((ev) => {
    const f = bridgeFailure(ev);
    if (!f) return true;
    const id = f.target || paired.get(ev.event_id);
    const target = own.get(id!) || r.events.get(id!);
    const about = target?.type === 'm.room.redaction' ? (target.redacts || target.content?.redacts) : null;
    if (about ? !failed.has(about) : !own.has(id!)) return true;
    // „may not have been bridged“ and then the bridge's SUCCESS (a retry that went through): it went.
    if (!about && (f.sure || !r.sent?.get(id!)?.ok)) failed.set(id!, { reason: failReason(f.reason), sure: f.sure });
    return false;
  });
  for (const [id, said] of r.sent || []) {
    if (said.fail && !said.ok && own.has(id) && !failed.has(id)) failed.set(id, { reason: failReason(said.fail.reason) || T('sieť ju neprijala'), sure: said.fail.sure });
  }
  if (failed.size || resent.size) messages = messages.filter((ev) => !resent.has(ev.event_id) && !(failed.has(ev.event_id) && redacted.has(ev.event_id)));
  // Messages waiting for their batch are left out here, so the list, previews and the chat agree. A deleted one waits
  // too (its deletion is news of its own), but is no message to count as waiting.
  const gone = (ev: Ev) => redacted.has(ev.event_id) || !!ev.unsigned?.redacted_because || !Object.keys(ev.content || {}).length;
  const heldAll = messages.filter((ev) => isHeld(ev, cut));
  const held = heldAll.filter((ev) => !gone(ev)).length;
  // A message deleted later stays in the server's count (Tuwunel counted it when it came), so a deleted one that
  // waits is taken off too: else the chat stayed unread for good, as no receipt passes a held message.
  const heldCounted = heldAll.filter((ev) => ev.sender !== S.userId && ev.origin_server_ts > counted).length;
  if (heldAll.length) messages = messages.filter((ev) => !isHeld(ev, cut));
  // Others' deleted messages the server still counts, taken off the count unless Karchi wants them in the inbox.
  const goneCounted = messages.filter((ev) => ev.sender !== S.userId && ev.origin_server_ts > counted && gone(ev)).length;
  for (const p of r.pending.values()) messages.push(p);
  const byId = new Map(messages.map((m): [string, Ev] => [m.event_id, m]));
  const editsApart = new Map<string, Ev>();
  let apartAt = 0;
  for (const [id, edit] of edits) if (!r.events.has(id)) { editsApart.set(id, edit); apartAt = Math.max(apartAt, edit.origin_server_ts); }
  for (const ev of all) {
    if (ev.type !== 'm.room.redaction') continue;
    // A removal counts unless what it removed is loaded and reads as a message: an edit, or an event that came
    // already empty, may have been the edit of a message that is not loaded.
    const gone = r.events.get((ev.redacts || ev.content?.redacts) as string);
    if (!gone || !Object.keys(gone.content || {}).length || gone.content?.['m.relates_to']?.rel_type === 'm.replace') apartAt = Math.max(apartAt, ev.origin_server_ts);
  }
  // Only the sender may edit a message.
  for (const [id, edit] of edits) if (byId.get(id)?.sender !== edit.sender) edits.delete(id);
  const notes = memberNotes(r, memberEvents);
  const reactBy = new Map<string, RoomModel['reactReads']>();
  for (const x of reactReads) (reactBy.get(x.user) || reactBy.set(x.user, []).get(x.user)!).push(x);
  r.model = { version: r.version, pending: sending, cut, work, held, heldCounted, counted, goneCounted, lastReaction, infos, messages, byId, redacted: redacted.size ? redacted : NONE, edits: some(edits), editsApart: some(editsApart), apartAt,
    editCount: some(editCount), reactions: some(reactions), ownReacts: some(ownReacts), reactReads, reactBy: some(reactBy), votes: some(votes), votedAt: some(votedAt), ended: ended.size ? ended : NONE, memberEvents, notes, failed: some(failed) };
  return r.model;
}

/** Who came into or left a group, from the bridge's member events. Bridges also add, drop and re-add people
 *  while they sync a chat; that is hidden: a room's first minutes, bots and what they send, changes the bridge
 *  marks as sync, and a change undone within ten minutes. Discord servers come and go too much to show. */
export function memberNotes(r: Room, evs: Ev[]) {
  if (r.app === 'discord' || r.app === 'edupage') return [];
  // A one-to-one chat never had a third person; a group that shrank to two still had.
  if ([...r.members.keys()].filter((id) => id !== S.userId && !isBot(id)).length < 2) return [];
  const inside = (ev: Ev) => ev.content?.membership === 'join';
  const wasInside = (ev: Ev) => (ev.unsigned?.prev_content as Content | undefined)?.membership === 'join';
  const notes: { id: string; ts: number; text: string }[] = [];
  const runs = new Map<string, { from: boolean; last: Ev }>(); // user -> { from, last }: their changes less than ten minutes apart
  const close = (user: string, run: { from: boolean; last: Ev }) => {
    const c: Content = run.last.content || {};
    if (inside(run.last) === run.from || c['com.beeper.exclude_from_timeline']) return;
    const name = nickOf(user) || bareName(c.displayname || (run.last.unsigned?.prev_content as Content | undefined)?.displayname || memberName(r, user));
    notes.push({ id: run.last.event_id, ts: run.last.origin_server_ts, text: `${name} ${inside(run.last) ? T('je teraz v skupine') : T('už nie je v skupine')}` });
  };
  for (const ev of evs) {
    const user = ev.state_key!;
    if (isBot(user) || isBot(ev.sender) || ev.origin_server_ts - r.created < 5 * 60e3 || inside(ev) === wasInside(ev)) continue;
    const run = runs.get(user);
    if (run && ev.origin_server_ts - run.last.origin_server_ts < 10 * 60e3) { run.last = ev; continue; }
    if (run) close(user, run);
    runs.set(user, { from: wasInside(ev), last: ev });
  }
  for (const [user, run] of runs) close(user, run);
  return notes.sort((a, b) => a.ts - b.ts).slice(-200);
}

/** Setting a room up (the bot's greeting, `!discord bridge …` and its answer) is not part of the chat. */
export const isSetupChatter = (r: Room, ev: Ev) => r.created > 0 && ev.origin_server_ts - r.created < 120000
  && (isBot(ev.sender) || (ev.sender === S.userId && /^!discord\s/.test(ev.content?.body || '')));

export const isRedacted = (m: RoomModel, ev: Ev) => m.redacted.has(ev.event_id) || !!ev.unsigned?.redacted_because || (!ev.pending && !Object.keys(ev.content || {}).length);
/** What a message says now: its last edit, if any; an old voice message of the archive as the bridges send one. */
export const contentOf = (m: RoomModel, ev: Ev): Content => m.edits.get(ev.event_id)?.content?.['m.new_content'] || (ev.archived && archivedVoice(ev)) || ev.content || {};

/** Everyone in the chat but Karchi and bots. Every redraw asks it of every chat: kept until a member changes. */
export function joinedPeople(r: Room): readonly [string, Member][] {
  if (r.people?.me !== S.userId) r.people = { me: S.userId, list: [...r.members].filter(([id, mem]) => mem.membership === 'join' && id !== S.userId && !isBot(id)) };
  return r.people!.list;
}
/** The other person of a one-to-one chat, or null for a group. */
export function dmPartner(r: Room | null | undefined): [string, Member] | null {
  // A Discord server's channel is never someone's DM, however few of its people the bridge has in it.
  if (r?.serverId || r?.postRoom || (r?.app === 'discord' && (dc.channels as Record<string, { type?: number } | undefined> | null)?.[r.id] && (dc.channels as Record<string, { type?: number } | undefined> | null)![r.id]!.type !== DC_DM)) return null;
  const people = joinedPeople(r!);
  return people.length === 1 ? people[0]! : null;
}
// Names Karchi gives (Prezývka…): { [user id]: name } for a person, { [room id]: name } for a group chat. Only Weft
// shows them; the networks and the people in the chats keep their own names.
export const NICKS = 'sk.karchi.nicknames';
export const nickOf = (id: string): string => (S.account[NICKS] as Record<string, string | undefined> | undefined)?.[id] || '';
/** A name as its network gives it, without the WhatsApp bridge's „(WA)“ tag. */
export const bareName = (s: string) => String(s).replace(/\s+\(WA\)$/, '');
/** A person's name as the network gives it, never a nickname. A Messenger or Instagram ghost the bridge never
 *  named (its localpart as the name) gets the name the archive knows for it (peopleOf), else its localpart; with
 *  `guess` false never the archive's, which comes from an export and does not prove who it is (merging), nor one
 *  found while typing "@". */
export function networkName(r: Room | null | undefined, id: string, guess: boolean = true) {
  if (id === S.userId) return T('Ty');
  const local = id.slice(1).split(':')[0]!;
  const name = r?.members.get(id)?.name || S.names.get(id) || (guess && dc.names.get(id)) || '';
  if ((name && name !== local) || !guess) return bareName(name || local);
  return bareName((META_GHOST.test(local) && peopleOf(r)?.[id]?.name) || name || local);
}
