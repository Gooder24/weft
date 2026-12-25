import { T, LANG } from '../i18n.ts';
import { BEACON, BEACON_INFO } from '../location.ts';
import type { Child, Content, Ev, Member, Obj, Room } from '../types.ts';
import type { RoomSync } from './05-sync.ts';
import type { Sent } from './03-offline.ts';
import { AGENTS, NETWORKS, POLL_TYPES, S, SEND_STATUS, call, h, isBot, isNetErr, isPriamo, leftOutbox, q, renderSoon, retryEchoed, typingSeen } from './all.ts';
// ------------------------------------------------------------------ bridged chats

/** A room nothing is known of yet. */
export const blankRoom = (id: string): Room => ({
  id,
  app: null, // messenger | instagram | discord; null for rooms that are not chats (bridge bots, spaces)
  space: false,
  created: 0, // m.room.create time
  state: new Map<string, Content>(), // `${type}|${state_key}` -> content
  members: new Map<string, Member>(), // mxid -> { name, avatar, membership }
  events: new Map<string, Ev>(), // event id -> timeline event (messages, reactions, redactions)
  pending: new Map<string, Ev>(), // txn id -> own message not yet echoed
  receipts: new Map<string, string>(), // mxid -> event id read up to
  receiptAt: new Map<string, number>(), // mxid -> when that receipt was sent (the homeserver's ts)
  sent: new Map() as Room['sent'], // own event id -> { ok, to: [mxid] }: what the bridge said of it (SEND_STATUS)
  bridgebot: '', // the m.bridge state's bot, the only one whose SEND_STATUS counts
  readAt: 0, // when Karchi last read the room (his receipt's ts)
  readTo: 0, // the newest message known read (its ts), here or by a receipt
  readId: '', // the message of his receipt whose ts is in readTo: it counts also when the message is not loaded
  typing: [], // mxids the bridge says are typing now (the homeserver ends it when they stop)
  unread: 0, // the server's notification count
  prevBatch: null,
  matrixDone: false, // paged back to the room's start on Matrix; older ones come from the archive
  historyDone: false, // and the archive has nothing older either
  archiveUntil: 0, // where the archive's exports end
  loading: false,
  version: 0,
  readSent: '',
  readCheck: '', // `${event} ${cut}` of the receipt being checked or refused: not asked again
});

export function roomOf(id: string): Room {
  let r = S.rooms.get(id);
  if (!r) S.rooms.set(id, r = blankRoom(id));
  return r;
}

/** Counts what changed in who is in the chats and what chats they are, on all of them together. */
export let peopleSeq = 0;
export const peopleChanged = () => { peopleSeq++; };
export function roomState(r: Room, ev: Ev) {
  r.state.set(`${ev.type}|${ev.state_key}`, ev.content || {});
  if (['m.room.member', 'm.bridge', 'm.room.create'].includes(ev.type)) peopleChanged();
  if (ev.type === 'm.room.member') {
    const c: Content = ev.content || {};
    r.members.set(ev.state_key!, { name: c.displayname, avatar: c.avatar_url, membership: c.membership });
    r.people = null;
    // A plain Matrix chat with one of Karchi's agents on this homeserver is that agent's own app.
    if (!r.app && AGENTS[ev.state_key!.split(':')[0]!]) r.app = AGENTS[ev.state_key!.split(':')[0]!]!;
  } else if (ev.type === 'm.bridge' && NETWORKS[ev.content?.protocol?.id as string]) {
    r.app = NETWORKS[ev.content.protocol!.id!]!;
    if (r.app === 'matrix' && isPriamo(ev.content.channel?.['fi.mau.receiver'] as string | undefined)) r.app = 'priamo';
    r.bridgeName = ev.content.channel?.displayname;
    r.bridgebot = ev.content.bridgebot || '';
    // A Discord server's channel: its server, so "#general" says whose (and a search for the server finds it).
    const net = ev.content.network;
    const guild = r.app === 'discord' && net?.id && net.id !== ev.content.channel?.id;
    r.server = guild ? net!.displayname || '' : '';
    r.serverId = guild ? net!.id : '';
    // Its server's logo stands for a channel, which has no picture of its own.
    r.serverAvatar = guild && typeof net!.avatar_url === 'string' ? net!.avatar_url : '';
    // WhatsApp's statuses come into one room; they show in each person's profile, never as a chat (profileView).
    // A team's channel in Teams: posts with replies, several people even when only one has written (68-microsoft-channels.ts).
    r.postRoom = r.app === 'teams' && String(ev.content.channel?.id || '').startsWith('channel:');
    r.statusRoom = r.app === 'whatsapp' && ev.content.channel?.id === 'status@broadcast';
  } else if (ev.type === 'm.room.create') {
    r.space = ev.content?.type === 'm.space';
    r.created = ev.origin_server_ts || 0;
  }
}

/** Where the same chat is on its network's web, for a call Karchi starts or takes there himself: { network, id, url }
 *  or null. Only from the bridge's own room state (m.bridge), only ids of digits, only fixed address forms. Weft opens
 *  the chat and never calls: an address that rings someone by itself is not made here (only the desktop shell's
 *  Discord window, a beta Karchi switches on, presses the call button for him). WhatsApp names a chat by phone,
 *  which the room does not carry, so its web opens on the chat list. */
export function callTarget(r: Room | null | undefined) {
  if (!r || r.archiveOnly) return null;
  let b: Content | null = null;
  for (const [key, c] of r.state) if (key.startsWith('m.bridge|') && NETWORKS[c?.protocol?.id as string]) b = c;
  const network = b && NETWORKS[b.protocol!.id!];
  const id = String(b?.channel?.id ?? '');
  const digits = (x: string) => /^\d{1,64}$/.test(x);
  if (network === 'messenger' && digits(id)) return { network, id, url: `https://www.messenger.com/t/${id}` };
  if (network === 'instagram' && digits(id)) return { network, id, url: `https://www.instagram.com/direct/t/${id}/` };
  if (network === 'discord' && digits(id)) {
    // A server's channel names its server in network.id; a DM or group DM has none (or its own id there).
    const guild = String(b!.network?.id ?? '');
    if (guild && guild !== id) return digits(guild) ? { network, id, url: `https://discord.com/channels/${guild}/${id}` } : null;
    return { network, id, url: `https://discord.com/channels/@me/${id}` };
  }
  if (network === 'whatsapp') return { network, id: '', url: 'https://web.whatsapp.com/' };
  // Graph lets no app place a call for the user: the chat opens in Teams (app or web), whose call button calls.
  if (network === 'teams' && /^19:[^/?#\s]{1,200}$/.test(id)) return { network, id: '', url: `https://teams.microsoft.com/l/chat/${encodeURIComponent(id)}/0` };
  return null;
}
export const CALL_WHERE: Record<string, string> = { messenger: T('Hovor: otvoriť chat v Messengeri'), instagram: T('Hovor: otvoriť chat na Instagrame'),
  discord: T('Hovor: otvoriť chat na Discorde'), whatsapp: T('Hovor: otvoriť WhatsApp Web (zoznam chatov)'),
  teams: T('Hovor: otvoriť chat v Teams') };
/** The button's name: with the Discord beta on, the click calls. */
export const callWhere = (network: string) => (network === 'discord' && callWindow('discord') ? T('Hovor: zavolať na Discorde (beta)') : CALL_WHERE[network]);
// Discord in the shell's call window, where the window presses the call button itself (beta, this device only).
export const DISCORD_BETA = 'ep_call_discord_beta';
export const discordBeta = () => localStorage.getItem(DISCORD_BETA) === '1';
/** Networks whose chat opens in the desktop shell's own call window (desktop/main.js), not in the browser. */
export const callWindow = (network: string) => !!window.desktop?.call && (window.desktop.callNetworks || []).includes(network) && (network !== 'discord' || discordBeta());
/** The chat's call button, or null. In the desktop shell Messenger and Instagram wait for its call window: x270
 *  blocks facebook.com in its browser, so a plain link would lead nowhere there. */
export function callButtonTarget(r: Room) {
  const t = callTarget(r);
  if (!t) return null;
  // A server's text channel has no call: Discord calls only in DMs and group DMs (voice channels are not bridged).
  if (t.network === 'discord' && !t.url.includes('/@me/')) return null;
  if (window.desktop && ['messenger', 'instagram'].includes(t.network) && !callWindow(t.network)) return null;
  return t;
}
// Settings → Prístupnosť → Prehliadač → „Odkazy a profily“, per device: in the desktop app a person's profile on
// Instagram or Facebook opens in the follow window (only the follow / add-friend button) and a link this computer
// blocks in the link window (desktop/main.js, which reads the same key), unless „V prehliadači“ ('browser').
export const BROWSER_PREF = 'ep_browser';
export const weftBrowser = () => localStorage.getItem(BROWSER_PREF) !== 'browser';
export const canFollowWindow = () => !!window.desktop?.follow;
export const followWindow = (network: string) => canFollowWindow() && (window.desktop!.followNetworks || []).includes(network) && weftBrowser();
/** A link to a person's profile (`who`: an Instagram username, a Facebook profile id), named for where it goes. */
export function profileLink(network: string, who: string, href: string, attrs: Obj, external: Child, inWeft: Child) {
  // A middle click (auxclick) goes the same way as a click.
  const open = (e: MouseEvent) => {
    if (!followWindow(network) || (e.type === 'auxclick' && e.button !== 1)) return;
    e.preventDefault();
    window.desktop!.follow({ network, who }).catch((err) => alert((LANG === 'sk' && String(err?.message || '').replace(/^.*Error: /, '')) || T('Okno sa neotvorilo.')));
  };
  return h('a', { ...attrs, href, target: '_blank', rel: 'noopener noreferrer', onclick: open, onauxclick: open }, followWindow(network) ? inWeft : external);
}

/** Opens the chat on its network (Karchi's own step out of Weft, so it works outside reading windows too). */
export function openCall(r: Room) {
  const t = callButtonTarget(r);
  if (!t) return;
  if (callWindow(t.network) && t.id) { // the window needs the chat's id (WhatsApp rooms carry none)
    // Electron puts „Error invoking remote method …: Error: “ before the shell's own sentence.
    // The shell answers in Slovak; English Weft says it in its own words.
    // A beta network goes only with its switch on: the shell refuses Discord without it (an older Weft never calls).
    window.desktop!.call({ network: t.network, id: t.id, ...(t.network === 'discord' ? { beta: true } : {}) }).catch((err) => alert((LANG === 'sk' && String(err?.message || '').replace(/^.*Error: /, '')) || T('Okno hovoru sa neotvorilo.')));
    return;
  }
  window.open(t.url, '_blank', 'noopener');
}

/** `old`: from paging back, where state events are history and must not replace the current state. */
export function roomEvent(r: Room, ev: Ev, old: boolean = false) {
  if (ev.state_key !== undefined) {
    if (!old || !r.state.has(`${ev.type}|${ev.state_key}`)) roomState(r, ev);
    if (ev.type === 'm.room.member' && ev.event_id) { r.events.set(ev.event_id, ev); if (!old) r.tip = ev.event_id; } // for "X je teraz v skupine"
    else if (BEACON_INFO.includes(ev.type) && ev.event_id) r.events.set(ev.event_id, ev); // every live share, also stopped ones (56-location.ts)
    return;
  }
  if (ev.type === SEND_STATUS) return sendStatusIn(r, ev);
  if (!['m.room.message', 'm.sticker', 'm.reaction', 'm.room.redaction', ...POLL_TYPES, ...BEACON].includes(ev.type)) return;
  const txn = ev.unsigned?.transaction_id;
  if (txn) { r.pending.delete(txn); r.events.delete(txn); retryEchoed(txn); leftOutbox(txn); }
  r.events.set(ev.event_id, ev);
  if (!old) r.tip = ev.event_id; // sync brought it
}

/** While someone is being added to a group (71-add-to-group.ts): what the bridges answered meanwhile, by event, as an
 *  invitation gets its answer the way a message does, also before its own request came back. */
export const invited: { answers: Map<string, { ok: boolean; failed: boolean; reason: string }> | null } = { answers: null };
/** Keeps what the room's bridge said of one of Karchi's messages. Only the bridge is believed: its own bot, and in a
 *  Discord DM the other person's ghost, as whom the legacy Discord bridge speaks there (nobody but the bridge can write
 *  as a ghost). A later word never takes back an earlier one (a delivery after the network took it, receipts in any order). */
export function sendStatusIn(r: Room, ev: Ev) {
  const id = ev.content?.['m.relates_to']?.event_id;
  if (!id || ev.sender === S.userId || !((r.bridgebot ? ev.sender === r.bridgebot : isBot(ev.sender)) || (r.app === 'discord' && /^@discordg?_\d+:/.test(ev.sender)))) return;
  invited.answers?.set(id, { ok: ev.content.status === 'SUCCESS', failed: /^FAIL/.test(ev.content.status || ''), reason: String(ev.content.message || ev.content.reason || '') });
  const was: Sent = r.sent.get(id) || { ok: false, to: [] };
  const to = Array.isArray(ev.content.delivered_to_users) ? ev.content.delivered_to_users.filter((u) => typeof u === 'string' && u !== S.userId) : [];
  const ok = was.ok || ev.content.status === 'SUCCESS';
  // A refusal without the bridge's notice still says so under the message (roomModel's failed).
  const fail = !ok && /^FAIL/.test(ev.content.status || '') ? { reason: String(ev.content.message || ev.content.reason || ''), sure: ev.content.status === 'FAIL_PERMANENT' } : was.fail;
  r.sent.set(id, { ok, to: [...new Set([...was.to, ...to])], ...(fail && !ok ? { fail } : {}) });
}

/** A receipt's content: its kinds (`m.read`), by the reader; a thread's receipt says what it read in that thread. */
interface ReceiptKinds { 'm.read'?: Record<string, { thread_id?: string; ts?: number } | undefined> }
export function updateRoom(r: Room, data: RoomSync) {
  const tl: NonNullable<RoomSync['timeline']> = data.timeline || {};
  // Only other people's new messages, or who read and who types: roomModel adds them to what it has.
  const came = tl.events || [], from = r.added?.to === r.version ? r.added : { from: r.version, to: 0, evs: [] };
  r.added = !data.state?.events?.length && !(tl.limited && r.events.size) && came.every((ev) => ev.type === 'm.room.message' && ev.state_key === undefined && ev.sender !== S.userId && !r.events.has(ev.event_id))
    ? { from: from.from, to: r.version + 1, evs: [...from.evs, ...came] } : undefined;
  for (const ev of data.state?.events || []) roomState(r, ev);
  // A gap after a long time offline: drop what is held and page back from the new start.
  if (tl.limited && r.events.size) { r.events.clear(); r.historyDone = r.matrixDone = r.keptAll = r.island = false; r.prevBatch = null; r.epoch = (r.epoch || 0) + 1; r.archiveRetry = 0; r.runs = []; }
  if (!r.prevBatch && !r.matrixDone) r.prevBatch = tl.prev_batch || null;
  // A live share running since before this sync's timeline: its beacons reference it (56-location.ts).
  for (const ev of data.state?.events || []) if (BEACON_INFO.includes(ev.type) && ev.event_id) r.events.set(ev.event_id, ev);
  if (tl.events?.length) (r.runs ||= []).push({ prev: tl.prev_batch || null, ids: tl.events.flatMap((ev) => ev.event_id || []) });
  for (const ev of tl.events || []) roomEvent(r, ev);
  if (data.unread_notifications) r.unread = data.unread_notifications.notification_count || 0;
  for (const ev of data.ephemeral?.events || []) {
    if (ev.type === 'm.typing') typingSeen(r, ((ev.content?.user_ids as string[] | undefined) || []).filter((u) => u !== S.userId));
    if (ev.type !== 'm.receipt') continue;
    for (const [eventId, kinds] of Object.entries(ev.content || {}) as [string, ReceiptKinds][]) {
      for (const [user, receipt] of Object.entries(kinds['m.read'] || {})) {
        if (receipt?.thread_id && receipt.thread_id !== 'main') continue; // one thread's says nothing of the chat
        // An older message than the one before (a bridge's, history that came late) never takes back what was read.
        if (user === S.userId) readUpToEvent(r, eventId, r.events.get(eventId)?.origin_server_ts);
        r.receipts.set(user, eventId);
        if (receipt?.ts) r.receiptAt.set(user, receipt.ts); else r.receiptAt.delete(user);
        if (user !== S.userId) r.receiptStale = true; // the archive's log of this chat has a newer one
        if (user === S.userId) r.readAt = Math.max(r.readAt, receipt?.ts || 0);
      }
    }
  }
  r.version++;
}

/** His receipt is on message `id`, sent at `ts`. Without it the message came before what this sync brought (he read a
 *  part on his phone while Weft slept): the server says when it was sent, for its count starts over when a receipt is
 *  sent, not at the message it stands on. */
function readUpToEvent(r: Room, id: string, ts?: number) {
  if (ts) { r.readTo = Math.max(r.readTo, ts); r.readId = id; return; }
  // After his own last message nothing is unread.
  if (r.readId === id || [...r.events.values()].findLast((ev) => ev.type === 'm.room.message' && ev.content?.['m.relates_to']?.rel_type !== 'm.replace')?.sender === S.userId) return;
  const was = r.readId;
  call<Ev>('GET', `/rooms/${q(r.id)}/event/${q(id)}`).then((ev) => {
    // A later receipt came meanwhile. Without one he read on here (offline), and Weft counts from there.
    if (!ev.origin_server_ts || (ev.origin_server_ts < r.readTo && r.readId !== was)) return;
    readUpToEvent(r, id, ev.origin_server_ts);
    r.version++;
    renderSoon();
  }).catch((err) => { // no network: asked again; refused: it stays as the server counts it
    if (isNetErr(err) && S.rooms.get(r.id) === r) setTimeout(() => readUpToEvent(r, id), 15_000);
  });
}

export const isChat = (r: Room) => r.app && !r.space && !r.statusRoom;

/** A push rule as the server gives it (account data m.push_rules). */
interface PushRule { rule_id: string; enabled?: boolean; default?: boolean; actions?: string[]; conditions?: { key?: string; pattern?: string }[] }
/** Rooms muted on the network (the bridge sets a push rule without notify): the server counts none of their messages. */
export function mutedRooms() {
  const g = (S.account['m.push_rules']?.global || {}) as { room?: PushRule[]; override?: PushRule[] };
  const silent = (rule: PushRule) => rule.enabled !== false && !rule.actions?.includes('notify');
  const ids = (g.room || []).filter(silent).map((rule) => rule.rule_id);
  for (const rule of (g.override || []).filter((x) => !x.default && silent(x))) {
    for (const c of rule.conditions || []) if (c.key === 'room_id') ids.push(c.pattern!);
  }
  return new Set(ids);
}
