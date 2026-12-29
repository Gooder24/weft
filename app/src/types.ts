// Types the client's modules share with app.ts's sections (main/): the view's h() and the offline store.

import type { CountedMap } from './keep.ts';
import type { StashItem } from './stash.ts';

/** What h() takes as children: nodes, text, and lists of them; null and false are left out. */
export type Child = Node | string | number | null | undefined | false | Child[];
/** main/22-view.ts h(): an element with properties, attributes, `on<event>` handlers and children. */
export type H = (tag: string, props?: Record<string, unknown>, ...children: Child[]) => HTMLElement;
/** offline-db.ts kvDo(): one request on the offline key-value store, its result once the transaction is done. */
export type Kv = <T>(mode: IDBTransactionMode, fn: (store: IDBObjectStore) => IDBRequest<T>) => Promise<T>;
/** An error of call(): the server's HTTP status and what it said. */
export type CallError = Error & { status?: number; errcode?: string; details?: Record<string, unknown> };

/** A JSON object whose fields are not known yet: each is checked where it is read. */
export type Obj = Record<string, unknown>;

/** A relation of a Matrix event (reply, edit, reaction, thread). */
export type Relation = {
  rel_type?: string; event_id?: string; key?: string;
  'm.in_reply_to'?: { event_id?: string };
};
/** A file's info in a Matrix message. */
export type MediaInfo = {
  [k: string]: unknown;
  mimetype?: string; size?: number; w?: number; h?: number; duration?: number; thumbnail_url?: string;
};
/** A Matrix event's content: the fields Weft reads by name; the bridges' own keys are unknown until checked. */
export interface Content {
  [k: string]: unknown;
  body?: string; msgtype?: string; format?: string; formatted_body?: string; url?: string; filename?: string;
  info?: MediaInfo; file?: { url?: string; [k: string]: unknown };
  'm.relates_to'?: Relation; 'm.new_content'?: Content; 'm.mentions'?: { user_ids?: string[]; room?: boolean };
  membership?: string; displayname?: string; avatar_url?: string; name?: string; topic?: string; creator?: string;
  redacts?: string; reason?: string; status?: string; network?: BridgeNet; message?: string; delivered_to_users?: string[];
  user_ids?: string[]; protocol?: { id?: string; displayname?: string }; channel?: BridgeNet;
  bridgebot?: string; type?: string;
}
/** A bridge's network or channel in its m.bridge state (main/06-bridged-chats.ts roomState): a channel carries more keys. */
export interface BridgeNet { id?: string; displayname?: string; avatar_url?: string; [k: string]: unknown }
/** A Matrix event as Weft keeps it: the homeserver's fields and Weft's own marks on its messages. */
export interface Ev {
  event_id: string; type: string; sender: string; origin_server_ts: number; content: Content;
  state_key?: string; room_id?: string; redacts?: string;
  unsigned?: { [k: string]: unknown; transaction_id?: string; redacted_because?: Ev; 'm.relations'?: Obj };
  /** Karchi's message not yet echoed by the server (its transaction id). */
  pending?: boolean | string;
  /** From the archive (old history), not the homeserver. */
  archived?: boolean;
  waiting?: boolean; failed?: string | boolean; error?: string;
  /** Set on a message settled here: the time it was sent from here, until sync brings the server's (main/03-offline.ts). */
  localTs?: boolean;
  archivePreview?: boolean; archiveFiles?: Obj[];
  /** An archived line the network itself wrote about the chat (main/73-chat-changes.ts). */
  note?: boolean;
  /** Sends a message that did not go again (main/09-ringing.ts failLocal); `ev.retry?.()` runs it. */
  retry?: () => void;
}
/** A member of a room, from its m.room.member state. */
export type Member = { name?: string; avatar?: string; membership?: string };
/** A bridged chat (roomOf in main/06-bridged-chats.ts). */
export interface Room {
  id: string;
  /** messenger | instagram | discord | …; null for rooms that are not chats (bridge bots, spaces) */
  app: string | null;
  space: boolean; created: number;
  state: Map<string, Content>; members: Map<string, Member>; events: Map<string, Ev>; pending: Map<string, Ev>;
  /** Who is in it, bots and Karchi aside (joinedPeople), until a member changes. */
  people?: { me: string | null; list: [string, Member][] } | null;
  receipts: Map<string, string>; receiptAt: Map<string, number>;
  sent: Map<string, { ok: boolean; to: string[]; fail?: { reason: string; sure: boolean } }>;
  bridgebot: string; readAt: number; readTo: number; readId: string; typing: string[]; unread: number; prevBatch: string | null;
  matrixDone: boolean; historyDone: boolean; archiveUntil: number; loading: boolean; version: number;
  readSent: string; readCheck: string;
  /** The newest event a receipt may stand on (readUpTo), for the state it was looked for in. */
  readLast?: { version: number; cut: number; work: Map<string, number>; ev: Ev | undefined };
  /** Set as its state comes in and as Weft learns more of it. */
  statusRoom?: boolean; postRoom?: boolean; bridgeName?: string; dcType?: number; server?: string; serverId?: string; serverAvatar?: string;
  mailKey?: string; mailAddress?: string; mailCode?: boolean; reaching?: string | null;
  /** An old chat written to directly (directCompose): why its chat did not open, the text Enter took while it opens, the name search asked for. */
  directError?: string | null; sending?: string | null; directSearch?: boolean;
  /** A mail thread's sender (its newest mail of someone else) and their name, for Maily (main/48-mail-senders.ts). */
  mailFrom?: string; mailName?: string;
  receiptStale?: boolean; receiptAsk?: boolean; receiptSince?: number; receiptRetry?: number; receiptLog?: Obj[];
  archiveOnly?: boolean; archiveTo?: ArchiveTo | null; archiveLast?: number; archiveLastMine?: boolean; archiveRetry?: number;
  historyPage?: unknown; exportGapFloor?: number; exportGapEpoch?: number; epoch?: number;
  talk?: { version: number; list: number[] }; talkKept?: number[];
  /** The offline copy's older messages (hist:<id>, main/03-offline.ts) were read into this room. */
  histRead?: boolean;
  /** offline, all of the kept copy was read (readKeptHistory): historyDone stands in until the network is back */
  keptDone?: boolean;
  /** The newest message sync brought into the room: the device's copy is whole up to it (main/03-offline.ts HIST_TIP). */
  tip?: string;
  /** The messages of each sync answer in order, with the homeserver's mark for what is older than it (snapEvents). */
  runs?: { prev: string | null; ids: string[] }[];
  /** Older messages were read into the room this session (main/09-ringing.ts historyPage, loadContext). */
  paged?: boolean;
  /** Messages around a found one were loaded apart from the timeline (loadContext): the copy is not read this session. */
  island?: boolean;
  /** online, all of the device's copy was read into the room (readKept): asus is asked only for what is older */
  keptAll?: boolean;
  orderOf?: { version: number; map: Map<string, number> };
  /** main/07-batches.ts roomModel(): what the inbox and the chat show of it, kept per version. */
  model?: RoomModel | null;
  /** What sync brought from the version `from` to `to`, when that was only other people's new messages (updateRoom). */
  added?: { from: number; to: number; evs: Ev[] };
  /** The redraw (renderEpoch) its model was last looked at in. */
  modelAt?: number;
}
/** main/07-batches.ts roomModel(): a room's messages as the chat shows them, rebuilt when the room changes. */
export interface RoomModel {
  version: number; pending: number; cut: number; work: Map<string, number>;
  /** Messages waiting for a reading window: all of them, and those the server counts as unread. */
  held: number; heldCounted: number;
  /** The time after which the server counts messages as unread: his newest message or receipt. */
  counted: number;
  /** Others' deleted messages since Karchi read the chat, which the server still counts as unread. */
  goneCounted: number;
  /** The newest reaction of anyone (not waiting for a reading window), for the inbox row. */
  lastReaction: Ev | undefined;
  /** Lines a network wrote about the chat itself: its info shows them, not its messages (main/73-chat-changes.ts). */
  infos: Ev[];
  messages: Ev[]; byId: Map<string, Ev>; redacted: ReadonlySet<string | undefined>;
  edits: ReadonlyMap<string, Ev>; editCount: ReadonlyMap<string, number>;
  /** The newest edit of each message that is not loaded (sync brought the edit alone): what Ctrl+K's old messages say now. */
  editsApart: ReadonlyMap<string, Ev>;
  /** When the newest edit or removal of something that is not loaded (or of a loaded edit, whose message may not be)
   *  was made (0: none): a copy older than it lacks it. */
  apartAt: number;
  /** event id -> reaction key -> who reacted; `${event id}|${key}` -> id of Karchi's own reaction */
  reactions: ReadonlyMap<string, Map<string, string[]>>; ownReacts: ReadonlyMap<string, string>;
  /** Others' reactions as reads: who reacted to which message (and its time), and when. */
  reactReads: { user: string; event: string; event_ts?: number; ts: number }[];
  /** The same by who reacted. */
  reactBy: ReadonlyMap<string, { user: string; event: string; event_ts?: number; ts: number }[]>;
  /** poll id -> sender -> answer ids of their last vote; when Karchi last voted; ended polls */
  votes: ReadonlyMap<string, Map<string, string[]>>; votedAt: ReadonlyMap<string, number>; ended: ReadonlySet<string>;
  /** Who came into or left a group (memberNotes), and the member events that say so. */
  memberEvents: Ev[];
  notes: { id: string; ts: number; text: string }[];
  /** Karchi's messages a network refused: own event id -> why, and whether the bridge is sure. */
  failed: ReadonlyMap<string, { reason: string; sure: boolean }>;
}

/** The overlay over everything (Ctrl+K search, Ctrl+N, menus, the photo viewer, …): `kind` says which, the rest is
 *  that kind's own state. */
export interface Overlay {
  [k: string]: unknown;
  kind: string; query?: string; index?: number; flat?: (() => void)[] | null; room?: string; event?: string; key?: string;
  x?: number; y?: number; zoom?: number; gallery?: boolean; from?: unknown; back?: Overlay | null;
  was?: HTMLElement | null; wasRoot?: string; composer?: boolean; caret?: [number | null, number | null] | null;
  /** The forwarding and relay pickers (main/16-forward.ts): the chats to pick from, the rooms a relay watches, its options. */
  pool?: Room[]; rooms?: string[]; ts?: number; draft?: boolean; who?: boolean;
  /** The address a Preposlať picker sends (main/15-relay.ts); a room's id in the new-chat overlay (main/37). */
  link?: string;
  /** The GIF picker (main/10-gifs.ts): its results, why it has none, the key it lacks, the picked one's index. */
  gifs?: GifResult[] | null; error?: string; nokey?: boolean;
  /** The photo viewer (main/29-photo-viewer.ts): Space held fast, a drag that moved, the wheel's lock and running sum. */
  fast?: boolean; dragged?: boolean; wheelLock?: number; wheelSum?: number;
  /** Ctrl+N's network mode (main/36-people-outside-the-contacts.ts): the login asked and its answer; null or absent outside it. */
  remote?: RemoteState | null;
  /** The EduPage „Komu“ list (main/34-new-edupage-message.ts): the class Ctrl+N is inside, null for none; and whether a pick adds to a message. */
  eduClass?: string | null; eduAdd?: boolean;
  /** Ctrl+N's WhatsApp group form (main/37-new-whatsapp-group.ts): null or absent outside it. */
  group?: NewGroup | null;
  /** A group's copy for someone without an account there (main/58-mirror.ts): the form of a new one, or the id of one managed. */
  mirror?: MirrorForm; item?: string;
  /** Ctrl+N's bridge contacts and search results (main/35-search-new-chat-menus.ts contactList), and the network its list is narrowed to (main/37-new-whatsapp-group.ts ONLY_ASK). */
  contacts?: BridgeContact[]; found?: BridgeContact[]; only?: string | null;
  /** contactList()'s answer, kept while nothing it is made of changes. */
  known?: { sig: unknown[]; rows: import('./main/35-search-new-chat-menus.ts').ContactRow[] };
  /** Ctrl+K's search (main/35-search-new-chat-menus.ts): what it gathered, what a longer query reuses, the server's, the archive's and the device's messages, the rows still to draw. */
  base?: SearchBase | null; narrow?: SearchNarrow | null; scan?: SearchScan; sections?: [string, SearchRow[]][];
  /** Ctrl+K: what its rows show now (rowsSig), and whether they are all there is for `drawn`. */
  shows?: string; whole?: boolean;
  /** When its field was typed into last. */
  typed?: number; server?: Ev[]; archive?: Ev[]; device?: { ev: Ev; text: string; by?: string }[];
  /** results of `server` (by their id) whose message is not loaded -> that message as the device's copy holds it (main/52-search-in-the-device.ts DeviceSaid) */
  said?: Map<string, { sender: string; gone?: boolean; edits: { id: string; at: number; text: string }[] }>; grow?: (() => boolean) | null;
  redrawSoon?: boolean; drawn?: string; shown?: number;
  /** A finger on a list (main/35 growsAtEnd): whether it touches, and where it began. */
  touched?: boolean; touchY?: number;
  /** The keyboard or mouse moved the mark since the list last started over (Ctrl+N starts it on the newest person). */
  navigated?: boolean;
}
/** One format of a KLIPY GIF: its address and size. */
export type GifFormat = { url?: string; dims?: number[] };
/** A KLIPY search result (main/10-gifs.ts): its pictures by format, and the query that found it. */
export type GifResult = { id: string; title?: string; content_description?: string; query?: string; media_formats?: Record<string, GifFormat | undefined> };
/** Where Ctrl+N's network mode stands: idle until Enter, then its answer (main/36-people-outside-the-contacts.ts). */
export type RemoteStatus = 'idle' | 'loading' | 'done' | 'down' | 'unsupported' | 'timeout' | 'limit' | 'error';
/** A person a network found for Ctrl+N's search (main/36-people-outside-the-contacts.ts remoteSearch). */
export type RemoteResult = { id: string; name?: string; avatar_url?: string; dm_room_mxid?: string; identifiers?: string[] };
/** Someone Instagram's search box found whom nobody outside their circle may write to (the bridge's /weft/search/closed). */
export type RemoteClosed = { username: string; name?: string; verified?: boolean };
/** Ctrl+N's network mode (main/36-people-outside-the-contacts.ts): the login chosen (`target`), the question asked and its answer. */
export type RemoteState = {
  target: string; seq: number; state: RemoteStatus; results: RemoteResult[]; closed?: RemoteClosed[]; asked: string; query?: string; user?: string;
  error?: string; code?: number; abort?: AbortController | null;
  /** Why the network tells nothing more about the people found, once it refused ('' when it simply cannot). */
  infoDown?: string;
};
/** Ctrl+K's search over a chat's messages (main/35-search-new-chat-menus.ts searchRows): the message, its words in one
 *  text, a space before each (a list of them takes four times the memory), and its content. */
export type SearchHit = { ev: Ev; text: string; words: string; content?: Content };
/** One chat as Ctrl+K's search reads it (main/35 searchBase): its names, its members' names and its message rows. */
export type SearchItem = { e: Entry; partner: [string, Member] | false | null | undefined; name: string; partnerName: string; groupName: string | undefined; members: string[]; rows: () => Generator<void, SearchHit[], void> };
/** What search gathered of every chat while Weft's data stayed the same (main/35 searchBase). */
export type SearchBase = { sig: unknown[]; user: string | null | undefined; all: boolean; list: Entry[]; merged: Map<string, Entry>; items: SearchItem[] };
/** What a longer query reuses of the shorter one's results (main/35 searchResults). */
export type SearchNarrow = { base: SearchBase | null | undefined; tokens: string[]; pool: { it: SearchItem; rows?: SearchHit[] }[] };
/** A name read for search: without diacritics and case, and its words. */
export type NameParts = { name: string; plain: string; words: string[] };
/** The search of the messages for one query (main/35 searchMessages): what it found so far, and the rest of the work. */
export type SearchScan = { base: SearchBase; query: string; chats: SearchRow[]; groups: SearchRow[]; named: boolean; /** Its next step waits (searchOn). */ going?: boolean; found: (SearchRow & { ev: Ev; text: string })[]; ids: Set<string>; done: boolean; work: Generator<void, void, void> };
/** A row of Ctrl+K's results (main/35 searchResults): a chat (`e`, with the name a person matched as `person`), a group
 *  found by a member (`who`), or a message (`ev`, `text`, and its `sender`). */
export type SearchRow = { e: Entry; ev?: Ev; text?: string; sender?: string; who?: string; person?: string; rank?: number };
/** A bridge's contact or search result as Ctrl+N keeps it (the overlay's `contacts` and `found`; main/35 contactList, main/33 writeOther). */
export type BridgeContact = { id?: string; name?: string; app?: string; avatar_url?: string; dm_room_mxid?: string; note?: string; login?: string; discord?: unknown; discordProfile?: string; [k: string]: unknown };
/** A person of Ctrl+N's WhatsApp group form (main/37-new-whatsapp-group.ts): the id the bridge takes, the person as ghostKey names them. */
export type GroupPerson = { id: string; key: string; name: string; /** their Matrix user, when `id` is the bridge's own */ mxid?: string; avatar?: string; sortTs?: number; /** main/58-mirror.ts: their network and the chat with them */ app?: string; room?: string };
/** Ctrl+N's WhatsApp group form (main/37-new-whatsapp-group.ts): the people picked, the name, and where creating stands. */
export type NewGroup = { name: string; picked: GroupPerson[]; state: 'idle' | 'creating'; error: string; checking: string };
/** The form (main/58-mirror.ts) of a new copy: who reads it, then how. `made` is the chat already made, so a retry never makes a second. */
export type MirrorForm = { room: string; step: 'who' | 'how'; write: boolean; announce: boolean | null; history?: boolean; files?: boolean; seen?: boolean; readers?: boolean; made?: string };
/** One login of a bridge (its provisioning API's whoami). */
export type Login = { id: string; name?: string; state?: Obj; /** Gmail's code mode (main/47-one-time-codes.ts). */ 'sk.karchi.codes'?: string; [k: string]: unknown };
/** A chat app's logins: null while its bridge does not answer, undefined before the first answer. */
export type Logins = Login[] | null | undefined;
/** A chat app's account link (main/45-chat-accounts.ts LINKS): its bridge's provisioning API at `base`, or the legacy one at `legacy`. */
export type LinkApp = {
  id: string; name: string; icon: string; base?: string; legacy?: string; flow?: string;
  anywhere?: boolean; beta?: boolean; multi?: boolean; noContactList?: boolean; guardsRelogin?: boolean;
  otherFlow?: Record<string, [string, string]>; hints?: Record<string, string>; instructions?: string;
  fields?: Record<string, { name: string; description?: string }>; defaults?: Record<string, Record<string, string>>;
  login?: { url: string; wait_for_url_pattern: string; fields: { id: string; required: boolean; sources: { type: string; name: string; request_url_regex: string }[] }[] };
};
/** One field of a bridge's login form (a user_input's, or a cookie's). */
export type LinkField = { id: string; type?: string; name?: string; description?: string; optional?: boolean; required?: boolean; default_value?: string; options?: string[] };
/** One step of a bridge's login: a form, cookies to collect, or a thing to show and wait on (`complete` once signed in). */
export type LinkStep = {
  type: string; login_id: string; step_id: string; instructions?: string;
  user_input?: { fields?: LinkField[] };
  cookies?: { url?: string; fields?: { id: string; required?: boolean }[] };
  display_and_wait?: { type?: string; data?: string };
  complete?: { user_login_id?: string | number };
  'sk.karchi.open_url'?: string; 'sk.karchi.open_label'?: string;
};
/** The login a new sign-in replaces (its id, name and `full` for Outlook and Teams). */
export type LinkAgain = Partial<Login> & { full?: boolean };
/** An account login in progress (Settings → Účty, main/45-chat-accounts.ts). */
export type LinkFlow = {
  app: LinkApp; flow: string; relogin: Login | null; again: LinkAgain | null; id: string | null; step: LinkStep | null; error: string;
  busy: boolean; draft?: Obj | null; values?: Record<string, string>;
};
/** A recipient of a new EduPage message: an entry of the school's list, or a ghost who wrote. */
export type EduChip = { id?: string; ghost?: string; name: string; kind?: string; parents?: unknown; withParents?: boolean };
export type EduRecipient = { id: string; name: string; kind?: string; ghost?: string; parents?: unknown; [k: string]: unknown };
/** A new mail being written (main/38-new-mail.ts). */
export type MailDraft = {
  from: string; to?: string; cc?: string; subject?: string; text?: string; sent?: string; stash?: string; reply?: string;
  replyFrom?: string; sending?: boolean; error?: string;
  /** He picked the account himself: whom the mail is for no longer changes it. */
  picked?: boolean;
  /** When it was begun; `changed`: Karchi wrote into it, so it is a draft; `failed`: its sending did not work out. */
  at?: number; changed?: boolean; failed?: boolean;
  /** Its stashed files that this window does not hold yet: they are on asus (bringFiles downloads them). */
  lost?: StashFile[]; [k: string]: unknown;
};
/** A new EduPage message (main/34-new-edupage-message.ts): its „Komu“ list, a teacher's options, when it was begun. */
export type EduNew = { to: EduChip[]; important: boolean; replies: string; at: number };
/** A file of a stashed draft, uploaded to asus. */
export type StashFile = { url: string; name?: string; mimetype?: string; size?: number };

/** Weft's whole state in this window (main/00-head.ts S). */
export interface State {
  token: string | null; userId: string | null;
  view: 'loading' | 'welcome' | 'register' | 'login' | 'connect' | 'main';
  archiveGen: number; error: string; busy: boolean;
  /** EduPage login in progress. */
  connect: { id: string; step: Obj } | null;
  logins: Login[]; roomId: string | null;
  events: CountedMap<string, Ev>; eduSent: Set<string>; pending: CountedMap<string, Ev>; names: CountedMap<string, string>;
  /** Account data by type, as the homeserver keeps it; each type's helper (inboxState, prefs, …) gives its shape. */
  account: Record<string, Obj | undefined>;
  selected: string | null; surface: 'feed' | 'calendar';
  drafts: Map<string, string>; attach: Map<string, File[]>; eduTo: Map<string, string>; eduNote: string | null;
  eduPeople: Map<string, string>; eduSchool: { role: string; recipients: EduRecipient[] };
  /** The new messages being written, by their keys (main/60-new-drafts.ts); an EduPage one's text is in `drafts`. */
  eduNews: Record<string, EduNew>; mails: Map<string, MailDraft>;
  historyDone: boolean; showAll: boolean;
  panel: string | null; menu: boolean | string; gradeMode: 'recent' | 'table' | 'try'; gradeOpen: string | null;
  profileOf: { key?: string; room?: string; user?: string } | null;
  links: Record<string, Logins>; linksAbsent: Set<string>; link: LinkFlow | null;
  acctOpen: string | null; eduKindOpen: string | null; setTab: string;
  rooms: Map<string, Room>; box: string; overlay: Overlay | null;
  replyTo: { room: string; event: string } | null;
  editing: { room: string; event: string; draft: string; picks?: Pick[] } | null;
  focusEvent: string | null; pick: { chat: string; event: string } | null;
  pickScroll: { how: 'top' | 'near'; id: string } | null; focusComposer: boolean;
  // Set later, by the sections that use them.
  offline?: boolean; onLine?: boolean; offlineSince?: number | null; bootedOffline?: boolean;
  /** Maily (main/48-mail-senders.ts): the open sender, the one kept in the list while open, the one in sight, a note,
   *  whose whole list of mail shows, and Settings → Maily's filter and open row. */
  mailSel?: string | null; mailKeep?: string | null; mailShown?: string | null; mailFlash?: string; mailMore?: string | null;
  mailSet?: { filter: string; addr: string | null; all: boolean; count: number };
  /** Odísť zo skupiny's window (Settings → Maily, a Nechcem sender who writes through a discussion list): how the
   *  list offers leaving, then the request going out. `from: 'maily'` is left from when Maily had it too. */
  mailUnsub?: { addr: string; from: 'maily' | 'set'; phase: 'load' | 'ask' | 'going'; how?: 'click' | 'mail' | 'web' | 'none'; site?: string; url?: string; net?: string; error?: string; group?: string;
    /** why the host could not tell how they offer it (how 'none'): said instead of „they offer none“ */
    unknown?: string } | null;
  mailTrashed?: Record<string, number>;
  /** Mails with a sign-in code that went to Trash, what each forwarding rule did, and the rule being written. */
  mailCodes?: number; mailForwarded?: Record<string, { sent: number; last: number; error: string } | undefined>;
  mailFw?: { from: string; words: string; to: string; error: string };
  /** What became of unsubscribing from each Nechcem sender (the connector host's GET /_connect/unsubscribe `optout`). */
  mailOptout?: Record<string, { state: 'sent' | 'group' | 'web' | 'none' | 'failed' | 'going'; how: string; site: string; url: string; group: string; error: string; at: number; tries: number }>;
  mention?: { room: string; word: string; at: number; index: number; off?: boolean } | null;
  colon?: { room: string; word: string; at: number; index: number; off?: boolean } | null;
  caret?: number | null;
  feedAbsent?: boolean; feedGone?: boolean; automationsAbsent?: boolean;
  /** EduPage: undefined unknown yet, false not offered to this account. */
  edupage?: boolean;
  stashSel?: string | null; stashUndo?: { room: string; item: StashItem; until: number } | null;
  stashNote?: { room: string; text: string } | null; stashEdit?: { id: string; text?: string; item: StashItem } | null;
  stashing?: string | null; stashError?: { at: number; text: string } | null;
  phoneCode?: Obj | null; phones?: Obj[] | null | false; connectors?: Obj[] | null | false; discordBot?: Obj | null | false;
  /** Where the open chat's unread messages start (findNewStart). */
  newFrom?: NewFrom | null; newFor?: string | null; scrollNew?: boolean;
  homeSynced?: boolean; homeReady?: boolean; fromSnapshot?: boolean; snapRooms?: Set<string> | null;
  forwards?: Obj[]; focusScrolled?: string | null; shownKey?: string; shownThread?: string | null;
  discordServers?: Obj[] | null | 'loading'; serverBusy?: string | null;
  archiveAt?: number; archiveLoading?: Promise<unknown> | null;
  actsFor?: string | null; waiting?: string | null; findQuery?: string; eduKept?: boolean; eduPartial?: boolean;
  dismissed?: Set<string>; chatAway?: unknown; updateAvailable?: boolean; scheduling?: string | null;
  readLater?: Map<string, string> | null; previewPatches?: [string, Obj][] | null; previewOut?: Map<string, unknown> | null;
  msConsent?: Record<string, unknown>; mediaMissed?: string[] | null; linksAt?: number;
  rootOf?: Map<string, string>; justSent?: string; timeDrafts?: unknown[];
}
/** An "@Name" picked into a draft at `at` (main/00-head.ts picked). */
export type Pick = { at: number; key: string; id: string };
/** main/07-batches.ts firstNew() and the pages findNewStart() took to reach it. */
export type NewFrom = { room: string; event: string | undefined; receipt: string | undefined; to: number; count: number; short: boolean; pages: number; version: number };
/** main/18-model.ts threads(): an EduPage thread, its first message, its replies and the newest of them (or the root). */
export interface Thread { id: string; root: Ev; replies: Ev[]; last: number; newest: Ev }
/** A merged chat's group as account data keeps it (main/20-merged-chats.ts). */
export interface MergeGroup { id: string; name?: string; rooms: string[]; via?: string | null; viaAt?: number; [k: string]: unknown }
/** One row of the inbox (main/20-merged-chats.ts chatEntrySteps, mergedEntry, withState): a chat (kind 'room'; `merged` when
 *  it joins several), or an EduPage thread (kind 'thread'). Fields are set as the entry is built; the rest stay unset. */
export interface Entry {
  key: string; kind: 'room' | 'thread' | 'new'; app: string | null; title: string; count: number; last: number;
  room?: Room; rooms?: Room[]; lastRoom?: Room; lastMsg?: Ev; thread?: Thread; merged?: MergeGroup;
  counts?: [Room, number][]; apps?: (string | null)[];
  low?: boolean; work?: boolean; remind?: number; flag?: boolean; sortTs?: number; unread?: boolean;
  done?: boolean; snoozed?: boolean; archived?: boolean; begun?: boolean;
}
/** One chat's inbox state (account data sk.karchi.inbox, main/19-inbox.ts); a field is there only while it holds. */
export interface InboxEntry { done?: number; low?: boolean; remind?: number; unread?: boolean; held?: number; seen?: number; shown?: number }
export type Inbox = Record<string, InboxEntry>;
/** The marks main/22-view.ts keeps on the nodes it builds (h(), ref(), opaque(), the inbox rows); each is set only where used. */
export interface ViewNode {
  _h?: boolean; _on?: Record<string, (this: Node, e: Event) => unknown>; _props?: Record<string, unknown>;
  _id?: string; _opaque?: boolean; _ref?: Node; _live?: (live: HTMLElement) => void; _sized?: string; _e?: Entry;
  /** The card beside a picture or the overlay veil: the overlay it drew and the signature it drew it with (main/40-the-card-beside-a.ts). */
  _o?: Overlay; _sig?: string;
}
/** Where an old chat (the archive's) writes to again: its network's address of the person, as the archive gives it (main/05-sync.ts). */
export interface ArchiveTo { app?: string; query?: string; account?: string; mail?: string; subject?: string; [k: string]: unknown }
/** A chat as it is drawn: a room, or a merged chat's view (the fields that drawing keeps on it). */
export type Holder = { id: string; rooms?: string[]; models?: RoomModel[]; msgs?: Ev[]; roomOf?: Map<string, Room>; drawFrom?: string | null; drawTo?: string | null; revealOlder?: boolean };
/** Where Karchi was in a chat: the message at its top (`id`), how far below the top it was, where its drawing began. */
export type ChatSpot = { id: string; offset: number; drawFrom?: string | null };
/** A merged chat's view: its chats' models and messages in time order, with where it is drawn from. */
export type MergeView = { id: string; rooms: string[]; models: RoomModel[]; msgs?: Ev[]; roomOf?: Map<string, Room>; drawFrom?: string | null; drawTo?: string | null; revealOlder?: boolean };
/** What a chat shows (timelineOf): its messages, where a message's chat is, and the holder that keeps where drawing starts. */
export type ChatTimeline = { holder: Holder; msgs: Ev[]; roomOf: (ev: Ev) => Room; parts: Room[]; g: MergeGroup | null };
/** A merged chat's timeline: its rooms and its group. */
export type MergedTimeline = { parts: Room[]; g: MergeGroup };
/** What Karchi may do with a sent message: the time and count limits where the network sets them. */
export type MsgRules = { editOk: boolean; deleteOk: boolean; edit?: number; edits?: number; delete?: number };
