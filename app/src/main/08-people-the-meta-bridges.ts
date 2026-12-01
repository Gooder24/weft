import { T } from '../i18n.ts';
import type { Content, Ev, Room } from '../types.ts';
import { NICKS, POLL_START, S, archiveGet, bareName, dmPartner, joinedPeople, networkName, nickOf, pad, q, renderSoon } from './all.ts';
// ------------------------------------------------------------------ people the Meta bridges know
/** Localpart of a Messenger or Instagram ghost (mautrix-meta). */
export const META_GHOST = /^(instagram|facebook)_\d+$/;
/** A person of a Messenger or Instagram room, as the bridge names them: { name, handle }. */
export type BridgePerson = { name?: string; handle?: string };
/** Room id → { [user id]: { name, handle } }: the bridge's name and username for each person of a Messenger or
 *  Instagram room (archive GET /_archive/rooms/{room}/people), asked once per room, again a minute after a failure. */
export const bridgePeople = new Map<string, Record<string, BridgePerson>>();
export function peopleOf(r: Room | null | undefined) {
  if (!r || (r.app !== 'instagram' && r.app !== 'messenger') || r.archiveOnly) return null;
  const hit = bridgePeople.get(r.id);
  if (hit) return hit;
  bridgePeople.set(r.id, {});
  archiveGet(`/_archive/rooms/${q(r.id)}/people`).then((body: { people?: Record<string, BridgePerson> }) => {
    bridgePeople.set(r.id, body.people || {});
    renderSoon();
  }).catch(() => setTimeout(() => bridgePeople.delete(r.id), 60e3));
  return bridgePeople.get(r.id);
}
/** Whether a Messenger or Instagram person's name is still only their ghost's localpart: Meta never told the
 *  bridge, nor the archive. */
export const unnamedGhost = (r: Room | null | undefined, id: string) => { const local = id.slice(1).split(':')[0]!; return META_GHOST.test(local) && networkName(r, id) === local; };
/** The @username the Meta bridge knows for a person, '' when none. */
export const handleOf = (r: Room | null | undefined, id: string) => peopleOf(r)?.[id]?.handle || '';
/** The name "@" puts into the message box: the network's, in plain letters (𝒶𝓃𝑒𝓉𝒶 → aneta, which the pixel font draws
 *  and Karchi can type); for a ghost nobody named its username or „Bez mena“, never its internal id. */
export const mentionName = (r: Room | null | undefined, id: string) => (unnamedGhost(r, id) ? handleOf(r, id) || T('Bez mena') : networkName(r, id).normalize('NFKC'));
/** A person's name as Weft shows it: Karchi's nickname, else the network's; an unnamed ghost as @username or „Bez mena“. */
export function memberName(r: Room | null | undefined, id: string) {
  if (id !== S.userId && nickOf(id)) return nickOf(id);
  if (unnamedGhost(r, id)) return handleOf(r, id) ? `@${handleOf(r, id)}` : T('Bez mena');
  return networkName(r, id);
}
/** The nickname of a chat: the group's, or its one person's. */
export function roomNick(r: Room) {
  if (!S.account[NICKS]) return '';
  const partner = dmPartner(r);
  return nickOf(r.id) || (partner ? nickOf(partner[0]) : '');
}
/** A chat's name: its nickname, else the network's (`nick` false: always the network's). */
export function roomTitle(r: Room, nick: boolean = true) {
  const mine = nick && roomNick(r);
  if (mine) return mine;
  const name = r.state.get('m.room.name|')?.name || r.bridgeName;
  if (name) return r.server ? `${bareName(name)} · ${r.server}` : bareName(name);
  const people = joinedPeople(r).map(([id]) => memberName(r, id));
  return people.length ? people.slice(0, 3).join(', ') + (people.length > 3 ? ` +${people.length - 3}` : '') : 'Chat';
}
export const roomAvatar = (r: Room) => r.state.get('m.room.avatar|')?.url || dmPartner(r)?.[1].avatar || r.serverAvatar || '';

/** A poll's text as the bridges send it: a plain string, or a message's parts (MSC1767). */
type PollPart = { 'org.matrix.msc1767.text'?: string; 'm.text'?: { body?: string }[]; 'org.matrix.msc1767.message'?: { body?: string }[]; body?: string };
type PollText = string | PollPart | undefined;
/** A poll start's content: its question, its answers and how many may be picked. */
type PollStart = PollPart & { question?: PollText; answers?: (PollPart & { id?: string; 'm.id'?: string })[]; max_selections?: number };
/** The question and answers of a poll start, or null when the content is not a poll. */
export function pollOf(c: Content) {
  const p = (c['org.matrix.msc3381.poll.start'] || c['m.poll']) as PollStart | undefined;
  if (!p) return null;
  const text = (x: PollText): string => (typeof x === 'string' ? x : x?.['org.matrix.msc1767.text'] ?? x?.['m.text']?.[0]?.body
    ?? x?.['org.matrix.msc1767.message']?.[0]?.body ?? x?.body ?? '');
  return {
    question: text(p.question),
    answers: (Array.isArray(p.answers) ? p.answers : []).filter(Boolean).map((a) => ({ id: a.id ?? a['m.id'], text: text(a) })),
    max: Math.max(1, p.max_selections || 1),
  };
}
/** The poll a message is, or null. mautrix-whatsapp (extev_polls off) sends a poll as a text message that carries the
 *  poll, marked fi.mau.whatsapp.poll; its votes are unstable poll responses like any other. Its own content counts, so
 *  an edit cannot turn a message into a poll. */
export function pollIn(ev: Ev, c: Content) {
  // A replacement without answers (Discord's counts alone) keeps the poll's own question and answers.
  if (POLL_START.includes(ev.type)) { const poll = pollOf(c); return poll?.answers.length || c === ev.content ? poll : pollOf(ev.content || {}) || poll; }
  if (ev.type !== 'm.room.message' || !ev.content?.['fi.mau.whatsapp.poll']) return null;
  // The bridge names each answer by the sha256 of its text and turns only such ids into a vote; anything else stays text.
  const answers = (ev.content['org.matrix.msc3381.poll.start'] as PollStart | undefined)?.answers;
  if (!Array.isArray(answers) || !answers.length || !answers.every((a) => typeof a?.id === 'string' && /^[0-9a-f]{64}$/.test(a.id))) return null;
  const poll = pollOf(ev.content);
  return poll!.question ? poll : null;
}

/** What a bridged event says about a call: how it went (`incoming` while it rings, `missed`, `ended`), whether it
 *  was video and its length in seconds when the bridge gave one. */
export type CallInfo = { state: 'incoming' | 'missed' | 'ended'; video: boolean; seconds: number | null };
/** What a bridged event says about a call, or null: { state: 'incoming' | 'missed' | 'ended', video, seconds }.
 *  Only an event its bridge marked as a call counts (com.beeper.action_message), never words alone: a hand-typed
 *  „Incoming call…“ or Discord's unmarked „started a call“ stays text. Its own content counts, as with polls. */
export function callOf(ev: Ev): CallInfo | null {
  const c: Content = ev.content || {};
  const act = c['com.beeper.action_message'] as { type?: string; call_type?: string } | undefined;
  if (ev.type !== 'm.room.message' || act?.type !== 'call') return null;
  const body = String(c.body || '');
  const video = act.call_type === 'video' || /video/i.test(body);
  if (/^Incoming\b/.test(body)) return { state: 'incoming', video, seconds: null }; // mautrix-whatsapp, while it rings
  if (/missed/i.test(body)) return { state: 'missed', video, seconds: null };
  const m = /\((?:(\d+):)?(\d+):(\d\d)\)\s*$/.exec(body); // mautrix-meta: „Audio call (3:12)“, „Video call (1:02:03)“
  return { state: 'ended', video, seconds: m ? (+(m[1] || 0)) * 3600 + +m[2]! * 60 + +m[3]! : null };
}
/** A call's line in the chat and the inbox (`mine`: Karchi called). Without its length (a record such as „X started a video chat“) it says
 *  only that there was a call: whether it still goes on, the bridge does not tell. */
export function callLabel(call: CallInfo, mine: boolean = false) {
  const s = call.seconds;
  const length = s == null ? '' : s >= 3600 ? `${Math.floor(s / 3600)}:${pad(Math.floor(s / 60) % 60)}:${pad(s % 60)}` : `${Math.floor(s / 60)}:${pad(s % 60)}`;
  if (call.state === 'incoming') return call.video ? T('Prichádzajúci videohovor') : T('Prichádzajúci hovor');
  if (call.state === 'missed' && mine) return call.video ? T('Nezdvihnutý videohovor') : T('Nezdvihnutý hovor');
  if (call.state === 'missed') return call.video ? T('Zmeškaný videohovor') : T('Zmeškaný hovor');
  if (length) return call.video ? T`Videohovor ${length}` : T`Hovor ${length}`;
  return call.video ? T('Videohovor') : T('Hovor');
}
