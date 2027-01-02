import { BEACON_INFO } from '../location.ts';
import { sameData } from '../keep.ts';
import type { CallError, Ev, Inbox, InboxEntry, Obj, Room } from '../types.ts';
import { nameOfSender, normAddr } from '../mail-senders.ts';
import { ADVICE, adviceSoon, resumeLate, BOT_LOCALPART, CALLS, CAL_PREFS, INBOX, MAIL_APPS, NICKS, ROOM_FEATURES, S, TIMELINE_TYPES, WINDOW, accountOut, accountPending, accountSending, addEvent, archivedEvent, autoMergeSoon, bootRun, endTempOnReply, cal, calDefault, calRemindCheck, call, checkStash, clearSession, feed, flushAll, goOffline, helloIfWaiting, inboxState, isNetErr, keepBatchesHeld, importsSeen, keepSoon, linksSoon, mailChanged, loadCalendar, loadDiscord, loadHistory, mailWorkKey, namesChanged, onIdle, outbox, patchInbox, prefetchSoon, putAccount, q, reconnected, resetRoom, ringCalls, ringRecheck, roomOf, show, takeWindow, updateRoom, workMails, type Archived, refreshNews, keepArchive, recheckCalendar, groupOf } from './all.ts';
// ------------------------------------------------------------------ sync

export const FILTER = JSON.stringify({
  presence: { not_types: ['*'] },
  room: {
    timeline: { limit: 40, types: TIMELINE_TYPES },
    // m.room.topic: the only mark of a bridge's management room (its topic „<Network> bridge management room“).
    state: { types: ['m.room.create', 'm.room.member', 'm.room.name', 'm.room.avatar', 'm.room.topic', 'm.bridge', ROOM_FEATURES, 'sk.karchi.connect.track', 'sk.karchi.connect.profile', 'sk.karchi.connect.reply', 'sk.karchi.connect.invite', ...BEACON_INFO] }, // a shipment's state (50-shipments.ts), a connector chat's person and whether it takes messages (55-connector-profile.ts)
    ephemeral: { types: ['m.receipt', 'm.typing'] },
    account_data: { not_types: ['*'] },
  },
});

/** A joined room's part of a sync answer: its state, its timeline, the server's unread count, typing and receipts. */
export interface RoomSync {
  state?: { events?: Ev[] };
  timeline?: { events?: Ev[]; prev_batch?: string | null; limited?: boolean };
  unread_notifications?: { notification_count?: number };
  ephemeral?: { events?: { type: string; content?: Obj }[] };
}
/** A sync answer (GET /sync) as Weft reads it. */
export interface SyncData {
  next_batch: string;
  account_data?: { events?: { type: string; content: Obj }[] };
  rooms?: { join?: Record<string, RoomSync>; leave?: Record<string, unknown> };
}
/** An old chat the archive has (GET /_archive/chats): its newest message and where its person can be written to. */
export interface ArchiveChat {
  id: string; network: string; title?: string; to?: { account?: string; mail?: string; [k: string]: unknown } | null;
  /** `code`: a one-time code in it: the archive's word on the whole mail (server/archive/core.ts), else the worker's on the preview (keep-worker.ts). */
  last?: { id: string; ts?: number | string; body?: string; me?: boolean; code?: boolean; files?: Obj[]; [k: string]: unknown } | null;
}

// How far sync is, for the kept copy (main/03-offline.ts): a start goes on from there, so asus sends what is new and not
// every chat again.
let syncAt: { since?: string; fullAt?: number } = {};
export const syncedTo = () => syncAt;
let resume: { since: string | null; fullAt: number } = { since: null, fullAt: 0 };
/** The kept copy Weft opened from holds everything up to `since` (null: it cannot be gone on from). */
export function resumeFrom(since: string | null, fullAt: number) { resume = { since, fullAt }; }

// The next try comes at once when the computer says the network is back, or when it wakes: a request from before the
// sleep hangs on a dead connection for up to 45 s, so it is given up and asked anew.
let restOver: (() => void) | null = null;
const rest = (ms: number) => new Promise<void>((ok) => { const t = setTimeout(ok, ms); restOver = () => { clearTimeout(t); ok(); }; });
let asking: AbortController | null = null;
addEventListener('online', () => restOver?.());
const BEAT = 5000, ASLEEP = 90e3; // a hidden window's timers come once a minute: a longer gap is sleep
let beat = Date.now();
setInterval(() => { const gap = Date.now() - beat; beat += gap; if (gap > ASLEEP) { asking?.abort(); restOver?.(); } }, BEAT);
// A phone stops a hidden Weft within seconds and its connection is gone by the time he comes back.
let hiddenAt = 0;
document.addEventListener('visibilitychange', () => {
  if (document.hidden) hiddenAt = Date.now();
  else if (hiddenAt && Date.now() - hiddenAt > 10e3) { asking?.abort(); restOver?.(); }
});
export async function syncLoop() {
  let since: string | null = resume.since;
  let resumed = !!since, first = true;
  let fullAt = resume.fullAt, tries = 0;
  resume = { since: null, fullAt: 0 }; syncAt = {};
  const token = S.token; // signed out (or in again as someone) this loop ends; boot() starts the next one
  while (S.token === token) {
    try {
      // Offline a cheap question goes first: a sync to a sleeping asus would hang for minutes.
      if (S.offline) await call('GET', '/versions', undefined, '/_matrix/client', AbortSignal.timeout(4000));
      // set_presence=offline: reading here never shows Karchi as online anywhere.
      const params: string = `filter=${q(FILTER)}&set_presence=offline&timeout=${first ? 0 : 30000}${since ? `&since=${q(since)}` : ''}`;
      const data: SyncData = await call<SyncData>('GET', `/sync?${params}`, undefined, undefined, AbortSignal.any([AbortSignal.timeout(first ? 120000 : 45000), (asking = new AbortController()).signal]));
      tries = 0;
      if (S.token !== token) return;
      // A homeserver put back from a backup is behind the copy: everything comes afresh.
      if (resumed && first && Number(data.next_batch) < Number(since)) { since = null; resumed = false; S.eduKept = true; continue; }
      if (!since) fullAt = Date.now();
      since = data.next_batch;
      const back = S.offline;
      S.offline = false;
      const start = first;
      first = false;
      applySync(data, start, resumed);
      syncAt = { since, fullAt };
      // What waits from an earlier window goes out once the first sync is in, online start or not.
      if (back) reconnected(); else if (start) flushAll();
    } catch (err) {
      if (S.token !== token) return;
      if (asking?.signal.aborted) { asking = null; continue; } // it slept
      if ((err as CallError).status === 401) {
        clearSession();
        return show('login');
      }
      if (isNetErr(err)) goOffline();
      else if (resumed && first) { since = null; resumed = false; S.eduKept = true; continue; } // asus does not know the mark
      await rest(tries++ < 3 ? 1000 : 5000);
    }
  }
}

/** `resumed`: the answer goes on from the kept copy (only what is new), so a room it does not name is still there. */
export function applySync(data: SyncData, first: boolean = false, resumed: boolean = false) {
  // A change made offline wins over the server's older copy until it is sent.
  let told = false; // the account's data says something this window did not know
  for (const ev of data.account_data?.events || []) {
    // What this window wrote itself comes back: nothing is worked out or drawn again for it.
    if (!first && ev.type !== WINDOW && ev.type in S.account && sameData(S.account[ev.type], ev.content)) continue;
    told = true;
    if (ev.type === WINDOW) takeWindow(ev.content);
    else if (!(ev.type in accountOut()) && !accountSending.has(ev.type) && !accountPending.has(ev.type)) S.account[ev.type] = ev.content;
    if (ev.type === ADVICE) void adviceSoon(); // his AI wrote under something he sent himself
    if (ev.type === NICKS) namesChanged();
    if (ev.type === CALLS) ringRecheck(); // chosen on another device: what rings now follows it
    if (ev.type === CAL_PREFS) calRemindCheck(); // reminders switched on here or elsewhere ring what is due now
  }
  for (const [roomId, room] of Object.entries(data.rooms?.join || {})) {
    const all = [...(room.state?.events || []), ...(room.timeline?.events || [])];
    const create = all.find((ev) => ev.type === 'm.room.create');
    const creator = create && (create.content?.creator || create.sender);
    // The bridge's management room (its state notices, „State update for …“) is the bot's too, and also named EduPage.
    const management = all.some((ev) => ev.type === 'm.room.topic' && / bridge management room$/.test(ev.content?.topic || ''));
    if (creator && creator.slice(1).split(':')[0] === BOT_LOCALPART && !management && (!S.roomId || S.eduKept)) {
      if (S.eduKept && S.roomId && S.roomId !== roomId) S.events.clear(); // the kept copy's were another room's
      S.eduKept = false;
      S.roomId = roomId;
      loadHistory(room.timeline?.prev_batch as string | null);
    }
    if (roomId === S.roomId) {
      all.forEach(addEvent);
      if (first && resumed && room.timeline?.limited) { S.historyDone = false; void loadHistory(room.timeline.prev_batch || null); } // more came than one answer holds
    }
    else updateRoom(roomOf(roomId), room);
    if (!first && roomId !== S.roomId) ringCalls(S.rooms.get(roomId), room.timeline?.events);
    // A bridge bot's state notice (logged out, connected again): the accounts' bar follows it.
    if (room.timeline?.events?.some((ev) => ev.content?.['fi.mau.bridge_state'])) linksSoon();
  }
  for (const roomId of Object.keys(data.rooms?.leave || {})) {
    if (roomId === S.roomId) resetRoom();
    S.rooms.delete(roomId);
  }
  // The first sync lists every joined room: one only the kept copy had was left meanwhile.
  if (first && S.fromSnapshot) {
    const joined = data.rooms?.join || {};
    const waiting = new Set(outbox().map((it) => it.room));
    for (const id of resumed ? [] : S.snapRooms || []) {
      if (id in joined || waiting.has(id) || S.rooms.get(id)?.archiveOnly) continue;
      S.rooms.delete(id);
      if (S.selected === id) S.selected = null;
    }
    S.fromSnapshot = false;
    S.snapRooms = null;
    // What Karchi changed meanwhile goes out now: the inbox state as his changes over the server's, the rest as he left it.
    const out = S.previewOut || new Map<string, unknown>();
    const patches = S.previewPatches || [];
    S.previewOut = S.previewPatches = null;
    if (out.has(INBOX)) {
      let inbox: Inbox = { ...inboxState() };
      for (const [key, patch] of patches) inbox = patchInbox(inbox, key, patch as Partial<InboxEntry>);
      out.set(INBOX, (S.account[INBOX] = inbox));
    }
    for (const [type, content] of out) putAccount(type, (type === INBOX ? content : (S.account[type] = content as Obj)) as Obj).catch(() => {});
  }
  if (first) resumeLate(); // before the list is drawn from this answer
  refreshArchiveChats();
  keepBatchesHeld();
  endTempOnReply();
  if (!S.homeSynced) {
    S.homeSynced = true;
    cal.view = calDefault();
    // the kept copy's window loaded it seconds ago: only what changed since is asked for
    if (cal.loaded && !S.offline) void recheckCalendar(); else loadCalendar();
    feed.load();
  }
  prefetchSoon();
  checkStash();
  helloIfWaiting();
  autoMergeSoon();
  keepSoon();
  // What came into other chats changes only the list; the open chat beside it stays as it is on the screen.
  const open = S.selected ? S.rooms.get(S.selected) : null, came = data.rooms?.join || {};
  const others = !first && !!open && !told && !Object.keys(data.rooms?.leave || {}).length
    && !(groupOf(open.id)?.rooms || [open.id]).some((id) => id in came);
  refreshNews(others ? 'list' : 'all');
}

/** Exports also contain old conversations without a current bridge room. Keep them searchable and read-only. */
export function refreshArchiveChats(force: boolean = false) {
  loadDiscord(force);
  if (S.archiveLoading) return S.archiveLoading;
  // Maily and a work address („Práca“) show new mail (asus takes Outlook's every 30 s; under the sync's 30 s so no sync is skipped); elsewhere the old chats change seldom. 304 when unchanged.
  if (!force && Date.now() - (S.archiveAt || 0) < (S.box === 'mail' || workMails().length ? 20e3 : 5 * 60e3)) return Promise.resolve();
  S.archiveLoading = readArchiveChats().finally(() => { S.archiveLoading = null; });
  return S.archiveLoading;
}

export async function readArchiveChats() {
  const token = S.token!, user = S.userId!;
  // The worker asks (keep-worker.ts): it has the list as it was kept and hands over only the chats that changed.
  const { ok, imports } = await keepArchive(user, token);
  if (!ok || S.token !== token) return; // existing history remains usable; the next sync retries
  importsSeen(imports || ''); // how much the archive holds from imports: the device's copies of whole chats were taken at one such count
  S.archiveAt = Date.now();
}
/** The archive's chats as the last start had them, taken once the inbox is drawn, until the first sync's asks asus
 *  for the current ones. Without a copy (the first start) asus is asked at once, beside the first sync. */
export function keptArchive(run: number) {
  const token = S.token;
  onIdle(async () => {
    if (run !== bootRun || S.token !== token || !S.userId) return;
    const { ok, count } = await keepArchive(S.userId);
    if (ok && !count && run === bootRun && S.token === token) void refreshArchiveChats(true);
  }, 1000);
}
/** Makes a room of each old chat only the archive has. A preview already here stays (the kept copy's is cut short:
 *  its chat loads the whole message when opened), so asus's answer changes only what is new. `more`: the next lot of
 *  the same list is on its way, the last one draws. */
export function takeArchiveChats(chats: ArchiveChat[], gone: string[] = [], more = false) {
  for (const chat of chats) {
    if (!chat.id?.startsWith('archive:')) continue;
    const fresh = !S.rooms.has(chat.id);
    const r = roomOf(chat.id);
    if (fresh || r.app !== chat.network || r.bridgeName !== chat.title || JSON.stringify(r.archiveTo) !== JSON.stringify(chat.to || null)) S.archiveGen++;
    r.archiveOnly = true;
    r.app = chat.network;
    r.bridgeName = chat.title;
    r.archiveTo = chat.to || null; // how its person can be written to again (writeArchived)
    // A mail thread's address (its `to.account`, else the title's „address · subject“) and newest mail, for „Práca“.
    const address = MAIL_APPS.includes(chat.network) ? chat.to?.account || (chat.title?.includes(' · ') ? chat.title.slice(0, chat.title.indexOf(' · ')) : '') : '';
    r.mailKey = address ? mailWorkKey(address) : '';
    r.mailAddress = address;
    r.archiveLast = Number(chat.last?.ts) || 0;
    r.archiveLastMine = !!chat.last?.me;
    // A one-time code (the corner window's): out of the inbox unless Settings → Labs lets it in.
    r.mailCode = MAIL_APPS.includes(chat.network) && !!chat.last && !chat.last.me && !!chat.last.code;
    // Maily groups mail by the address it came from: the archive's newest other sender (`to.mail`).
    if (MAIL_APPS.includes(chat.network)) {
      r.mailFrom = normAddr(chat.to?.mail);
      if (chat.last && !chat.last.me) r.mailName = nameOfSender(String(chat.last.sender || ''));
    }
    r.matrixDone = true;
    r.readAt = Infinity;
    if (chat.last && !r.events.has(chat.last.id)) {
      r.events.set(chat.last.id, archivedEvent(r, chat.last as Archived));
      r.historyDone = false;
      r.version++;
    } else if (chat.last?.files?.length) {
      // The files of a message already here: a mail's come with the list since 2026-12-25, an Outlook one's even later.
      const ev = r.events.get(chat.last.id)!;
      if (ev.archived && JSON.stringify(ev.archiveFiles) !== JSON.stringify(chat.last.files)) { ev.archiveFiles = chat.last.files; r.version++; }
    }
  }
  for (const id of gone) if (S.rooms.get(id)?.archiveOnly) { S.rooms.delete(id); S.archiveGen++; }
  mailChanged();
  if (!more) refreshNews();
}

/** The networks whose mail threads among `rooms` came to more than one account: only there a row names its account
 *  (Ctrl+K's rows); when they all came to the same one, the network's name says it all. */
export function mixedMail(rooms: Iterable<Room | null | undefined>) {
  const of = new Map<string | null, Set<string>>();
  for (const r of rooms) if (r?.mailAddress) of.set(r.app, (of.get(r.app) || new Set<string>()).add(r.mailAddress.toLowerCase()));
  return new Set([...of].filter(([, set]) => set.size > 1).map(([app]) => app));
}
