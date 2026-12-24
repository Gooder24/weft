// Karchi's messages: EduPage and bridged chats (Messenger, Instagram, Discord) in one inbox,
// on his own homeserver. One page, no framework.
// Talks Matrix client-server API to the homeserver on this origin and the bridges' provisioning
// APIs under /_bridges/<app>. The EduPage bridge puts all of EduPage into one room, where replies
// in a thread are Matrix replies to its first message; every other chat is a bridge portal room.
import { CountedMap } from '../keep.ts';
import { LANG, T } from '../i18n.ts';
import { BEACON, BEACON_INFO } from '../location.ts';
import type { EduNew, Ev, MailDraft, StashFile, Pick, State } from '../types.ts';

document.documentElement.lang = LANG;

export const BRIDGE = '/_bridges/edupage/_matrix/provision/v3';
// A new server's first start: install.sh opens Weft at #weft-setup=<registration token>. The token stays on this
// device until an account exists, so a reload or a later visit can still create one; the address loses it at once.
export const SETUP_KEY = 'ep_setup_token';
{
  const m = location.hash.match(/^#weft-setup=([\w-]+)$/);
  if (m) { localStorage.setItem(SETUP_KEY, m[1]!); history.replaceState(null, '', location.pathname + location.search); }
}
export const BOT_LOCALPART = 'edupagebot';
export const MARK = 'sk.karchi.edupage';
export const TO_KEY = 'sk.karchi.edupage.to';
export const RECIPIENT_KEY = 'sk.karchi.edupage.recipient'; // a new EduPage message: the ghost of the person it goes to
// A new EduPage message from the „Komu“ list: EduPage's ids of everyone it goes to, and a teacher's choices.
export const RECIPIENTS_KEY = 'sk.karchi.edupage.recipients';
export const OPTIONS_KEY = 'sk.karchi.edupage.options';
export const REPLY_TO_KEY = 'sk.karchi.edupage.reply_to'; // a reply: 'all' goes to everyone the thread went to, else its author alone
// Written by the bridge: { [thread root event id]: 'all' | 'author' } for threads that did not go to Karchi alone.
export const EDU_REPLIES = 'sk.karchi.edupage.replies';
export const PREFS = 'sk.karchi.edupage.prefs';
export const GRADES = 'sk.karchi.edupage.grades';
export const PEOPLE = 'sk.karchi.edupage.people';
export const EDU_FILES = 'sk.karchi.edupage.files'; // [{ name, url: mxc, mimetype, size, w, h }] on a homework notice or Karchi's message
export const EDU_SIGNIN = 'sk.karchi.edupage.signin'; // { name, type, from, to, chosen?, confirmed? } on a sign-up notice
export const SEEN = 'sk.karchi.edupage.seen'; // { [thread root id]: ts seen up to, _all: baseline ts }
// Written by the bridge: { messages: [thread root id] }, the important messages he confirmed reading, on EduPage too.
export const EDU_READ = 'sk.karchi.edupage.read';
export const OPENED = 'sk.karchi.edupage.opened'; // { [thread root id]: ts first opened here }: the bridge confirms reading on EduPage from it
// Written by the bridge from EduPage's own data: { subjects: [{ id, name, short, mine, why: [...], grades }], groups,
// items: { [EduPage item id]: { subject?, others? } }, timetable }: which subject a notice is about and whether it is his.
export const FACTS = 'sk.karchi.edupage.facts';
// Karchi's say over them (Settings → EduPage): { kinds: { [kind]: { show: 'inbox' | 'quiet' | 'hidden', color:
// 'subject' | '#rrggbb' | '', icon } }, subjects: { [id]: bool }, others: bool }. The bridge reads `subjects` too.
export const RULES = 'sk.karchi.edupage.rules';
export const TIMETABLE_CAL = 'lifeos-edupage'; // the calendar with Karchi's EduPage timetable, whose lessons give subject colours
// Inbox state per chat (EduPage thread root id or room id), kept on the homeserver only so no
// bridge ever sends it to the network: { done: archived at ts, low: true, remind: ts, unread: true }.
export const INBOX = 'sk.karchi.inbox';
// Messages to send later: { items: [{ id, room, at, seq, batch, replyTo?, content, sent?, failed?, error? }] }. The service
// server/sendlater on asus sends them when due, so the computer with Weft may sleep.
export const LATER = 'sk.karchi.sendlater';
// { items: [{ id, room, body, files?, at, by }] }: drafts agents write with `weft draft`; each goes into the chat's stash once
export const AGENT_DRAFTS = 'sk.karchi.drafts';
// { items: [{ id, room, rooms?, from_event, from_ts, to_room, at, expires, status }] }: answers Karchi waits for; once one
// comes, the relay in weft-api (server/relay/) draws it and puts the picture into to_room as an agent draft.
export const RELAY = 'sk.karchi.relay';
// Messages from others (Settings → Nové správy): { mode: 'manual' | 'times' (old 'live' is migrated), times: ['07:00', ...], edupage: held too, since,
//   pending: { mode, times, from: 'YYYY-MM-DD' } (a change waiting for its day) }.
export const BATCHES = 'sk.karchi.batches';
// The latest reading window { day, start, end, used, count, minutes }: waiting messages and Feed open together for a
// few minutes, `count` times a day. Only the feed server writes it (server/feed/index.ts); Weft reads it here and from
// every feed answer.
export const WINDOW = 'sk.karchi.window';
/** m.bridge protocol id -> app. */
export const NETWORKS: Record<string, string> = { facebookgo: 'messenger', facebook: 'messenger', instagramgo: 'instagram', instagram: 'instagram', discordgo: 'discord', discord: 'discord', whatsapp: 'whatsapp', telegram: 'telegram', telegramgo: 'telegram', teams: 'teams', matrix: 'matrix', 'github.com/Gooder24/matrix-matrix': 'matrix', twitter: 'x', vinted: 'vinted', packeta: 'packeta', orders: 'orders', cofounder: 'cofounder', discordbot: 'discordbot', sms: 'sms', phone: 'phone', snapchat: 'snapchat', tiktok: 'tiktok', threads: 'threads', bump: 'bump', bereal: 'bereal', locket: 'locket' };
/** Matrix localpart of an agent bot -> app; its plain (unbridged) chat with Karchi shows in the inbox. */
export const AGENTS: Record<string, string> = { '@hermes': 'hermes' };
export const isBot = (id: string) => /^@(messenger|instagram|discord|edupage|whatsapp|telegram|teams|matrix|twitter|connect)(guest)?bot:/.test(id);
/** A message sent again after it did not go out names the one it replaces; that one leaves the chat. */
export const RESEND_OF = 'sk.karchi.resend_of';
/** A bridge's „⚠️ Your message was not bridged: …“ notice: what it is about and why, or null. The legacy Discord
 *  bridge names no message (`target` null: Karchi's last one before it) and in a DM sends it as the other person. */
export function bridgeFailure(ev: Ev) {
  if (ev.sender === S.userId || ev.content?.msgtype !== 'm.notice') return null;
  const hit = /\u26a0\ufe0f? ?Your ([\w ]+?) (was not|may not have been) bridged: ([\s\S]*)$/.exec(ev.content.body || '');
  const rel = ev.content['m.relates_to'];
  const target = rel?.['m.in_reply_to']?.event_id || (rel?.rel_type === 'm.reference' ? rel.event_id : null);
  return hit ? { target, kind: hit[1]!, sure: hit[2] === 'was not', reason: hit[3]!.trim() } : null;
}
export const failReason = (reason: string) => (/aren't on your friends list|not on your friends list/i.test(reason) ? T('Nie ste priatelia na Discorde, tak ju most bez tvojho súhlasu nepustil. Daj „Znova odoslať“ a Weft sa spýta, či ju poslať aj tak.')
  // Discord itself refused (50007): the person takes messages only from friends or people of a shared server.
  : /can't send messages to this user/i.test(reason) ? T('Discord ju tomuto človeku nedoručil: správy prijíma len od priateľov alebo ľudí zo spoločného servera. Napíš mu v appke Discord.')
  : /verify your account in the Discord app/i.test(reason) ? T('Discord chce overiť tvoj účet. Otvor appku Discord; dovtedy ľuďom mimo priateľov nič neodíde.')
  // The Discord bridge's reply guard (server/bridges/discord-weft.patch, weft_reply.go): the message went nowhere.
  : /replied to is not on Discord/i.test(reason) ? T('Správu, na ktorú odpovedáš, Discord nepozná, takže odpoveď neodišla.')
  : /replied to is in a Discord thread/i.test(reason) ? T('Správa, na ktorú odpovedáš, je vo vlákne na Discorde. Odpovedať na ňu sa dá len v appke Discord.')
  : /did not start the thread/i.test(reason) ? T('Discord nezaložil vlákno, takže správa neodišla.')
  // Cloudflare in front of Discord stopped it (40333; discord-weft-blocked.patch tried again by itself first).
  : /40333|internal network error/i.test(reason) ? T('Discord teraz odmieta správy z Weftu, preto neodišla. Skús ju o chvíľu poslať znova alebo ju napíš v appke Discord.')
  : /^HTTP 50[234]\b/.test(reason) ? T('Sieť má práve výpadok. Pozri v čete na tej sieti, či správa neodišla, až potom ju pošli znova.')
  : /^You don't have the permissions to do that/i.test(reason) ? T('Na toto tu nemáš na Discorde práva, preto neodišla.')
  : /^Attachment is too large/i.test(reason) ? T('Súbor je pre Discord priveľký, preto neodišla.')
  : /^Message is too long/i.test(reason) ? T('Správa je pre Discord pridlhá, preto neodišla. Rozdeľ ju na kratšie.')
  : /^Captcha error/i.test(reason) ? T('Discord chce overiť, že nie si robot. Otvor appku Discord a pošli ju odtiaľ.')
  : /logged out|relogin|not logged in/i.test(reason) ? T('účet je odhlásený, prihlás sa znova v Nastaveniach')
  : /timed? ?out|timeout/i.test(reason) ? T('sieť neodpovedala') : reason);
// Polls (MSC3381): bridges send the unstable types, the stable ones are here for the day they switch.
export const POLL_START = ['org.matrix.msc3381.poll.start', 'm.poll.start'];
export const POLL_RESPONSE = ['org.matrix.msc3381.poll.response', 'm.poll.response'];
export const POLL_END = ['org.matrix.msc3381.poll.end', 'm.poll.end'];
// Discord tells only how many voted for each answer, not who: { counts: { [answer id]: n }, mine: [ids], closed, expiry }
// on the poll start (Weft's patch of the Discord bridge, kept current by edits) and on archived Discord polls.
export const DISCORD_POLL = 'sk.karchi.discord.poll';
export const POLL_TYPES = [...POLL_START, ...POLL_RESPONSE, ...POLL_END];
// What a room's bridge says the network allows (edit, delete and their limits); read by msgRules.
export const ROOM_FEATURES = 'com.beeper.room_features';
// A bridge's word about Karchi's message (the mautrix bridges' MSS, also Teams, Matrix and EduPage): status SUCCESS once
// the network took it, `delivered_to_users` once it reached the person's phone (WhatsApp, and Messenger's encrypted
// chats, only one-to-one). Read by sendState.
export const SEND_STATUS = 'com.beeper.message_send_status';
// Since then every bridge says so; of Weft's own messages before it nobody knows more than that they reached Weft's server.
export const SEND_STATUS_SINCE = Date.UTC(2026, 10, 27, 5, 53);
// Networks whose bridge says when it took a message (cofounder, discordbot: the connector host, once Gmail sent the mail or Discord took the bot's message); on the others Weft's server is as far as Weft can see.
export const STATUS_APPS = new Set(['whatsapp', 'telegram', 'messenger', 'instagram', 'discord', 'teams', 'matrix', 'priamo', 'cofounder', 'discordbot', 'x']);
// Until then Weft dropped what the Discord bridge said in a DM (sendStatusIn), so the devices' copies lack it.
export const DISCORD_DM_SINCE = Date.UTC(2026, 11, 17, 21, 31);
// Networks that tell how far a message got once they took it: delivered, read or both. On any other Weft never learns more.
export const TELLS_MORE = new Set(['whatsapp', 'telegram', 'messenger', 'instagram', 'matrix', 'priamo']);
/** Weft Priamo (docs/navrhy/2026-11-priamo/): a homeserver named by its Yggdrasil address, [2xx:…] or [3xx:…] (200::/7).
 *  The Matrix bridge's login on it is the account there; its chats are the network „Priamo“, not Matrix. */
export const PRIAMO_SERVER = /^\[[23][0-9a-f]{2}:[0-9a-f:]*\](?::\d+)?$/i;
export const isPriamo = (id: string | null | undefined) => PRIAMO_SERVER.test(String(id || '').replace(/^@?[^:]*:/, ''));
// Marks of a message Karchi wrote in the network's own app: it came from the network, so the network has it.
// What came from the network itself (sk.karchi.connect: what the connector host posted, also his own line written on a platform's site).
export const FROM_NETWORK = ['fi.mau.double_puppet_source', 'sk.karchi.teams', 'sk.karchi.matrix.remote', 'sk.karchi.connect'];
export const TIMELINE_TYPES = ['m.room.message', 'm.sticker', 'm.reaction', 'm.room.redaction', 'm.room.create', 'm.room.member', 'm.room.name', 'm.room.avatar', 'm.bridge', ROOM_FEATURES, SEND_STATUS, 'sk.karchi.connect.track', 'sk.karchi.connect.profile', 'sk.karchi.connect.reply', 'sk.karchi.connect.invite', ...POLL_TYPES, ...BEACON_INFO, ...BEACON];
export const DEFAULT_PREFS = { polls: true, arrivals: false, meals: false };
export const DAYS = [T('Nedeľa'), T('Pondelok'), T('Utorok'), T('Streda'), T('Štvrtok'), T('Piatok'), T('Sobota')];
export const MONTHS = LANG === 'en' ? ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'] : ['jan', 'feb', 'mar', 'apr', 'máj', 'jún', 'júl', 'aug', 'sep', 'okt', 'nov', 'dec']; // i18n-ignore: each language's own names
export const ME_COLOR = '#ab9a3a';
export const DC_ANNOUNCEMENTS = 5; // a Discord announcement channel's type (the bridge's portal.type)
export const DC_DM = 1;
export const OTHER_COLOR = '#9e9e9e';

export const RETRY_MS = 15 * 60e3; // how long a message that came back into its box keeps its transaction ids (keepRetry)
export const S: State = {
  token: localStorage.getItem('ep_token'),
  userId: localStorage.getItem('ep_user'),
  view: 'loading', // loading | login | connect | main
  archiveGen: 0, // counts changes of the archive's chats that bump no room's version (search's signature)
  error: '',
  busy: false,
  connect: null, // EduPage login in progress: { id, step }
  logins: [],
  roomId: null,
  events: new CountedMap(), // event id -> event, the EduPage room's messages
  eduSent: new Set(), // Karchi's EduPage replies the bridge said EduPage took (SEND_STATUS)
  pending: new CountedMap(), // txn id -> local reply not yet echoed by the server
  names: new CountedMap(), // mxid -> display name
  account: {}, // account data type -> content
  selected: selectedFromHash(), // explicit chat links still work
  surface: feedFromLocation() ? 'feed' : 'calendar',
  drafts: storedDrafts(localStorage.getItem('ep_user')), // room or thread root id -> unsent text
  attach: new Map(), // room id -> [File] picked with "+", pasted or dropped; sent with the next message
  eduTo: storedEduTo(localStorage.getItem('ep_user'), storedDrafts(localStorage.getItem('ep_user'))), // thread root id -> 'all' when Karchi chose to answer everyone; its author alone otherwise
  eduNote: null, // EduPage thread or new message where a file could not be taken: it gets a short note
  eduPeople: new Map(), // teachers from the EduPage bridge, mxid -> name, for new messages
  eduSchool: { role: '', recipients: [] }, // whom a new EduPage message can go to (bridge GET /contacts)
  ...storedNew(localStorage.getItem('ep_user')), // eduNews, mails: the new messages being written, kept per device
  historyDone: false,
  showAll: localStorage.getItem('ep_show_all') === '1', // false: only unread threads, like Beeper's Unread inbox
  panel: null, // floating panel over the inbox: 'grades' | 'settings' | 'people'
  menu: false, // the app filter menu is open
  gradeMode: (['recent', 'try'] as const).find((m) => m === localStorage.getItem('ep_grade_mode')) || 'table',
  gradeOpen: null, // grade id whose details show in the table
  profileOf: null, // whose profile the panel shows: { key } a chat's person, { room, user } one member of a group
  links: {}, // chat app id -> its logins (null: the bridge does not answer)
  linksAbsent: new Set(), // chat app ids this server does not offer this account (notOffered)
  link: null, // account login in progress: { app, id, step, error, busy }
  acctOpen: null, // account row expanded in settings ('edupage' shows its options)
  eduKindOpen: null, // notice type whose colour and mark are being chosen in Settings → EduPage
  setTab: 'messages', // the section Settings shows
  rooms: new Map(), // room id -> bridged chat (see roomOf); the EduPage room is not in here
  box: 'inbox', // which chats the list shows, like Beeper's views: inbox | archive | reminders | low
  overlay: null, // { kind: 'search' | 'new' | 'remind' | 'menu' | 'help' | 'tools' | 'image', ... } over everything
  replyTo: null, // { room, event } the composer answers
  editing: null, // { room, event, draft } own message being edited in the composer; `draft` comes back after
  focusEvent: null, // event id to scroll to and highlight in the open chat
  pick: null, // { chat, event } the message the keyboard picked in the open chat (chatKey)
  pickScroll: null, // { how: 'top' | 'near', id }: render brings that message into sight
  focusComposer: false,
};

/** Unsent text belongs to this browser and this account; reopening never turns it into a send. */
export function storedDrafts(user: string | null) {
  try {
    const items = JSON.parse(localStorage.getItem(`ep_drafts:${user}`) || '[]');
    return new Map<string, string>(Array.isArray(items) ? items.filter((x) => Array.isArray(x) && x.length === 2 && typeof x[0] === 'string' && typeof x[1] === 'string' && x[1].trim()) as [string, string][] : []);
  } catch { return new Map(); }
}
/** When each draft was begun (kept beside them): an old chat with a draft stands in the inbox by that, not by its last
 *  message of years ago. */
export const storedDraftAt = (user: string | null) => {
  try { return new Map(Object.entries(JSON.parse(localStorage.getItem(`ep_draft_at:${user}`) || '{}') as Record<string, number>).filter(([, at]) => typeof at === 'number')); } catch { return new Map<string, number>(); }
};
/** An EduPage message's „Komu“ and options from what was stored (anything unreadable starts empty). */
export function eduOf(v: unknown): EduNew {
  const x = v as Partial<EduNew> | null | undefined;
  return {
    to: Array.isArray(x?.to) ? x.to.filter((c) => typeof c?.name === 'string' && (typeof c.id === 'string' || typeof c.ghost === 'string')) : [],
    important: x?.important === true,
    replies: ['all', 'author', 'none'].includes(x?.replies as string) ? x!.replies! : 'all',
    at: typeof x?.at === 'number' ? x.at : Date.now(),
  };
}
export function filesLost(names: string[]) { return T`Prílohy sa po zatvorení Weftu nezachovali, pridaj ich znova: ${names.join(', ')}`; }
/** The new messages being written (main/60-new-drafts.ts) as this browser kept them; an older window kept one EduPage
 *  message, and no mail. A mail that was going out when Weft closed may have gone: it says so. */
export function storedNew(user: string | null): { eduNews: Record<string, EduNew>; mails: Map<string, MailDraft> } {
  const read = (key: string) => { try { return JSON.parse(localStorage.getItem(`${key}:${user}`) || 'null') as unknown; } catch { return null; } };
  const old = read('ep_edu_new');
  const eduNews = Object.fromEntries(Object.entries((read('ep_edu_news') || (old ? { 'edu:new': old } : {})) as Record<string, unknown>).map(([key, v]) => [key, eduOf(v)]));
  const mails = read('ep_mails');
  return {
    eduNews,
    mails: new Map((Array.isArray(mails) ? mails : []).filter((x): x is [string, MailDraft] => Array.isArray(x) && typeof x[0] === 'string' && typeof x[1]?.from === 'string')
      .map(([key, { files, lost, ...m }]) => {
        const names = (v: unknown) => (Array.isArray(v) ? v.filter((f): f is string => typeof f === 'string') : []);
        // Files from a stashed draft (`lost`) are still on asus: bringFiles gets them again. Others went with the window.
        const there = (Array.isArray(lost) ? lost : []).filter((f) => typeof f?.url === 'string');
        const gone = names(files).length ? filesLost(names(files)) : '';
        const error = [m.sending ? T('Spojenie sa prerušilo, kým mail odchádzal, takže mohol odísť. Pozri Odoslanú poštu, než ho pošleš znova.') : m.error, gone].filter(Boolean).join(' ');
        return [key, { ...m, ...(m.sending ? { sending: false, failed: true } : {}), ...(error ? { error } : {}), ...(there.length ? { lost: there } : {}) }];
      })),
  };
}
/** The files that came from a stashed draft, with where each is on asus: by it, never by its name (every pasted
 *  picture is image.png). */
export const fromStash = new WeakMap<File, StashFile>();
/** A mail's stashed files, the ones this window holds and the ones it does not. */
export const mailStashFiles = (key: string, m: MailDraft) => [...(m.lost || []), ...(S.attach.get(key) || []).flatMap((f) => fromStash.get(f) || [])];
/** What of those is here needs no download. */
export function settleLost() {
  for (const [key, m] of S.mails) {
    const here = (S.attach.get(key) || []).map((f) => fromStash.get(f)?.url);
    m.lost = m.lost?.filter((f) => !here.includes(f.url));
  }
}
export function saveNew() {
  if (!S.userId) return;
  try {
    localStorage.setItem(`ep_edu_news:${S.userId}`, JSON.stringify(S.eduNews));
    localStorage.setItem(`ep_mails:${S.userId}`, JSON.stringify([...S.mails].filter(([, m]) => !m.sent).map(([key, m]) => [key, { ...m, lost: mailStashFiles(key, m), files: (S.attach.get(key) || []).filter((f) => !fromStash.has(f)).map((f) => f.name) }])));
    localStorage.removeItem(`ep_edu_new:${S.userId}`);
  } catch { /* Storage unavailable: they still stay usable in this window. */ }
}
export function persistDrafts() {
  if (!S.userId) return;
  const saved = new Map(S.drafts);
  // An edit temporarily borrows the composer; keep the unsent text that will come back after it.
  if (S.editing) saved.set(S.editing.room, S.editing.draft);
  const kept = [...saved].filter(([, text]) => text.trim());
  const picks = kept.map(([key]) => [key, key === S.editing?.room ? S.editing.picks : picked.get(key)] as const).filter(([, list]) => list?.length);
  try {
    localStorage.setItem(`ep_drafts:${S.userId}`, JSON.stringify(kept));
    localStorage.setItem(`ep_picks:${S.userId}`, JSON.stringify(picks));
    localStorage.setItem(`ep_draft_at:${S.userId}`, JSON.stringify(Object.fromEntries(kept.map(([key]) => [key, draftAt.get(key)]).filter(([, at]) => at))));
  } catch { /* Storage unavailable: the in-memory draft still stays usable in this window. */ }
}
/** The picked names of the drafts storedDrafts gives back (persistDrafts keeps them beside the text). */
export function storedPicks(user: string | null): Map<string, Pick[]> {
  try {
    const items = JSON.parse(localStorage.getItem(`ep_picks:${user}`) || "[]");
    return new Map((Array.isArray(items) ? items : []).filter((x): x is [string, Pick[]] => Array.isArray(x) && typeof x[0] === "string" && Array.isArray(x[1]))
      .map(([key, list]) => [key, list.filter((x) => Number.isInteger(x?.at) && typeof x.key === "string" && typeof x.id === "string")]));
  } catch { return new Map(); }
}
export function loadDrafts(user: string | null) {
  S.drafts = storedDrafts(user);
  Object.assign(S, storedNew(user));
  // The same person signed in again in this window: the files are still here.
  settleLost();
  for (const [key, m] of S.mails) if (S.attach.get(key)?.length && !m.failed) m.error = '';
  draftAt = storedDraftAt(user);
  picked.clear();
  for (const [key, list] of storedPicks(user)) if (list.length && S.drafts.has(key)) picked.set(key, list);
  S.eduTo = storedEduTo(user, S.drafts);
}
/** A reply that came back into its box after a failed send keeps its „Všetkým“ (kept with its retry, keepRetry). */
export function storedEduTo(user: string | null, drafts: Map<string, string>) {
  const to = new Map<string, string>();
  try {
    for (const [key, it] of Object.entries(JSON.parse(localStorage.getItem(`ep_retry:${user}`) || '{}') as Record<string, { all?: string; box?: string; at: number }>)) {
      const all = 'all' in it ? it.all : JSON.parse(it.box || '{}').all; // `all`: chosen again since (keepEduTo)
      if (Date.now() - it.at < RETRY_MS && all === 'all' && drafts.has(key)) to.set(key, 'all');
    }
  } catch {}
  return to;
}
export let draftAt = storedDraftAt(localStorage.getItem('ep_user'));
export function setDraft(key: string, text: string) { if (!S.drafts.get(key)?.trim()) draftAt.set(key, Date.now()); shiftPicks(key, S.drafts.get(key) || '', text); S.drafts.set(key, text); persistDrafts(); }
export function deleteDraft(key: string) { picked.delete(key); S.drafts.delete(key); persistDrafts(); }

/** Draft key → [{ at, key, id }]: an "@Name" picked from the list (or kept from an edited message) at `at` in the
 *  draft; there it is that person (mentionsIn), also beside a longer name or one two people share. Kept with the draft
 *  in this browser, so a reload keeps who they were. */
export const picked = new Map<string, Pick[]>();
for (const [key, list] of storedPicks(localStorage.getItem("ep_user"))) if (list.length && S.drafts.has(key)) picked.set(key, list);
/** The draft changed from `before` to `after`: picks after the change move with it, picks inside it are gone. */
export function shiftPicks(key: string, before: string, after: string) {
  const list = picked.get(key);
  if (!list?.length || before === after) return;
  let p = 0;
  while (p < before.length && p < after.length && before[p] === after[p]) p++;
  let q = 0;
  while (q < before.length - p && q < after.length - p && before[before.length - 1 - q] === after[after.length - 1 - q]) q++;
  // Typing "@" before "@Ana" could be either "@" (a run of equal characters): the change may stand anywhere it slides
  // to the left; take the place that cuts the fewest picks, the rightmost of those as before.
  const cut = before.length - p - q, put = after.length - p - q;
  const cuts = (at: number) => list.filter((x) => (x.at < at && x.at + x.key.length > at) || (at + cut > x.at && at < x.at + x.key.length && !(x.at >= at && x.at + x.key.length <= at + cut))).length;
  let best = p;
  for (let at = p; at > 0 && (cut ? before[at - 1] === before[at - 1 + cut] : put ? before[at - 1] === after[at - 1 + put] : false);) {
    at--;
    if (cuts(at) < cuts(best)) best = at;
  }
  p = best;
  const end = p + cut;
  const kept = list.filter((x) => x.at + x.key.length <= p || x.at >= end).map((x) => (x.at >= end ? { ...x, at: x.at + after.length - before.length } : x));
  if (kept.length) picked.set(key, kept); else picked.delete(key);
}
export const draftOf = (key: string) => (S.editing?.room === key ? S.editing.draft : S.drafts.get(key)) || '';
export const hasDraft = (key: string) => !!draftOf(key).trim();
/** Something waits in a chat's message box: text or files. */
export const unsentIn = (key: string) => hasDraft(key) || !!S.attach.get(key)?.length;

export function selectedFromHash() {
  return location.hash.length > 1 && !['#feed', '#messages'].includes(location.hash) ? decodeURIComponent(location.hash.slice(1)) : null;
}

// Keep a reading overlay and a selected conversation addressable together.
export function feedFromLocation() { return location.hash === '#feed' || new URLSearchParams(location.search).get('feed') === '1'; }
export function workspaceUrl(id = S.selected, reading = S.surface === 'feed') {
  const url = new URL(location.href);
  if (reading) url.searchParams.set('feed', '1'); else url.searchParams.delete('feed');
  url.hash = id ? encodeURIComponent(id) : '';
  return url.pathname + url.search + url.hash;
}
