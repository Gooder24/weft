// weft: Karchi's Weft inbox for agents. Runs on asus; other machines reach it as `ssh asus weft ...` (karchi-skills
// `weft/weft` does that by itself). The commands began as weft.py's (server/cli before 2026-12), so agents and their
// notes keep working; EPILOG below is the whole list. `weft waiting` is waiting.ts, `weft mcp` is mcp.ts.
//
//   TZ=Europe/Bratislava bun server/cli/weft.ts chats --unread
//   bun server/cli/weft.ts --json read Mamka -n 10
import { Database } from 'bun:sqlite';
import { existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { domainToASCII } from 'node:url';
import { arr as list, isoMs, isRecord, obj, parseQs, PY_SPACE, pyDumps, pyInt, pyRepr, pySlice, pyStr, pyStrip, truthy, unquote, urlsplit, urlunsplit } from '../lib/py.ts';
import { decodeHTML } from 'entities';
import { DISCORD_CDN, HISTORY_VISIBLE, NATIVE_DUPLICATE, mediaName } from '../archive/core.ts';
import { guessType } from '../lib/mimetypes.ts';
import { ArgExit, Parser, type Parsed } from '../lib/args.ts';
import { MINT, mintCommand, q } from '../lib/hs.ts';
import * as z from './zoned.ts';
import { asks, closest, isBot, waiting, type Said, type Wait } from './waiting.ts';
import { serve } from './mcp.ts';
import { collect, due, keyOf, Listeners, realIo, report, Store, type Gate, type Said as Sent } from './selfinbox.ts';
import { addThing, advise, Answers, askClaude, fromList, judgeHere, knownOf, newDay } from './advice.ts';
import * as ms from './ms-calendar.ts';
import { accountFor, MAIL_FROM } from '../../app/src/mail-account.ts';

type Json = Record<string, unknown>;
type Zoned = z.Zoned;

const DOC = `weft: Karchi's Weft inbox for agents. Runs on asus; other machines reach it as \`ssh asus weft ...\`
(karchi-skills \`weft/weft\` does that by itself).`;
const EPILOG = `    weft waiting [--net NETWORK] [--days 14] [-n 20] [--all]
                                                            who waits for Karchi's answer: people whose last word it is,
                                                            and mentions of him in groups he has not answered
    weft chats [TEXT] [--unread] [--net NETWORK] [-n 30]   chats, newest first (TEXT filters by name)
    weft read CHAT [-n 30] [--before TS]                    the chat's messages, oldest first
    weft search TEXT [--chat CHAT] [--net NETWORK] [-n 30]  messages, homeserver and archive, newest first
    weft people [WORDS] [-n 30]                             who he knows (the people map): where they live, from where he
                                                            knows them, when they last wrote; WORDS are starts of a name,
                                                            a group or a town ("Bratislava skauti"), ? = not sure
    weft file ID > PATH                                     a message's attachment (the id \`read\` prints with it)
    weft selfinbox [--days N] [--retry]                     what he sent to his own chat since the last run, ready to read:
                                                            the posts' words, speech and text in pictures, a JSON line an
                                                            item in one file; says what failed (a later run tries again).
                                                            Minutes to an hour: run it in the background. --days N looks
                                                            further back (7 the first time), --retry does not wait
    weft selfinbox --show [--days N]                        prints those lines (of the last run, or of the last N days)
    weft selfinbox --watch                                  goes on by itself: makes each new thing ready and has the AI answer
                                                            under it in Weft (the unit matrix-spike-selfinbox runs this)
    weft selfinbox --kinds                                  gives the older answers a kind (Nauč sa, Pozri, Kúp, Myšlienka)
    weft pick [--show [--day 2026-12-30] [--all]]           the daily choice of his feed (Labs, off until he switches it on):
                                                            goes through it now, once a day; --show says what it chose, with
                                                            --all also what it dropped and why
    weft send CHAT [TEXT] [--file PATH]... [--reply ID] [--yes]
                                                            sends as Karchi; without --yes only says where it would go
    weft send EduPage TEXT --to TEACHER|--reply ID [--file PATH]... [--yes]
                                                            EduPage: a new message to one teacher, or an answer
    weft send wa:+420608123456 TEXT [--yes]                 WhatsApp to a number that is not in Weft yet; --yes opens the chat
                                                            and sends, without it only says whether the number is there
    weft mail TO [TEXT] [--subject S] [--cc CC] [--from ACCOUNT] [--file PATH]... [--yes]
                                                            a new mail from Gmail or Outlook (kept in its Sent)
    weft draft CHAT [TEXT] [--file PATH]...                 a draft (text, files) that Weft puts on top of that chat's stash;
                                                            in a mail thread (archive:gmail:..., archive:outlook:...) it is
                                                            an answer by mail, in that thread, from the account it came to
    weft draft --mail TO [TEXT] [--subject S] [--cc CC] [--from ACCOUNT] [--file PATH]...
                                                            a new mail's draft: Weft shows it over the inbox, Karchi sends it
    weft drafts [--clear CHAT]                              the stash (Karchi's and agents' drafts not sent yet);
                                                            --clear takes the agents' ones in CHAT away (mail:new: new mails)
    weft relay CHAT --to FRIEND [--note TEXT] [--from ID] [--days 7] [--draft] [--show-name]
                                                            when CHAT answers Karchi, a picture of the answer is sent
                                                            to FRIEND's chat (--draft: only a draft there), without
                                                            CHAT's name and photo unless --show-name (server/relay/)
    weft relays [--cancel ID]                               what waits for an answer, and what came of it
    weft meet TITLE --start "YYYY-MM-DD HH:MM" [--end ...|--minutes 30] --with WHO... [--no-link] [--yes]
                                                            a meeting in the Teams calendar, with a Teams link unless
                                                            --no-link; WHO is an address or a name from the Teams
                                                            directory; Exchange sends the invitations (--yes to make it)
    weft ms-consent                                         what Outlook and Teams may do in Weft, what still waits
                                                            for consent, what is turned off, and the admin's link
    weft mcp                                                the same as an MCP server on standard input and output, for
                                                            clients without a shell; it reads and drafts, it cannot send
    weft cals                                               calendars, Weft's own and those of Outlook and Teams
    weft cal [--from YYYY-MM-DD] [--days 7] [--cal NAME]    events, repeating ones expanded as Weft draws them
    weft cal-add TITLE --start "YYYY-MM-DD[ HH:MM]" [--end ...|--minutes 60] [--cal NAME] [--location] [--notes]
                 [REPEAT] [--alarm MINUTES]
    weft cal-edit UID [--title] [--start] [--end] [--location] [--notes] [--cal NAME] [REPEAT] [--alarm MINUTES|nie]
                                                            a repeating event changes as a whole series
    weft cal-del UID [--on YYYY-MM-DD]                      --on: only that day's occurrence of a series
        REPEAT: --repeat nie|denne|pracovne|tyzdenne|mesacne|rocne [--every N] [--days po,st | 2ut | -1pi]
                [--count N | --until YYYY-MM-DD]
        Outlook and Teams (uid ms-..., --cal Teams): add, edit and delete too, one day of a series at a time; an event
        with invited people is refused, as Microsoft would write to them (a meeting with people: weft meet)

ID is a message id from \`weft --json read\`. Files go up to 25 MB each (a mail's files together 18 MB on Gmail, 20 MB on Outlook); on
another machine the \`weft\` wrapper copies them to asus first. CHAT is a room id as printed (!... or its first letters, or archive:... for an old
exported chat or a mail thread) or part of its name; a name that fits more than one chat is refused with the list. TEXT \`-\` reads standard input. Every command takes --json, anywhere.
Times are Europe/Bratislava. The tool logs in once as its own device ("Weft: agenti"); the token stays in
./token (0600) next to this file.`;

const SPIKE = join(homedir(), 'matrix-spike');
const env = (name: string, fallback: string) => process.env[name] ?? fallback;
const HS = env('HS', 'http://127.0.0.1:8008');
const ARCHIVE = env('ARCHIVE', 'http://127.0.0.1:29324');
const CALENDAR = env('CALENDAR', 'http://127.0.0.1:29327');
const LINKS = env('LINKS', 'http://127.0.0.1:29329'); // server/links/index.ts (weft-api): what a shared link points to
const BRIDGES = env('BRIDGES', 'http://127.0.0.1:8080/_bridges'); // Caddy: /_bridges/<net>/_matrix/provision/...
const TOKEN_FILE = env('TOKEN_FILE', join(SPIKE, 'cli', 'token'));
const NAMES_FILE = env('NAMES_FILE', join(dirname(TOKEN_FILE), 'names.json')); // chats' names from the last full list (nameSeen)
const ARCHIVE_DB = env('ARCHIVE_DB', join(SPIKE, 'archive', 'archive.db'));
const SELFINBOX = env('SELFINBOX', join(SPIKE, 'selfinbox')); // what `weft selfinbox` prepared (selfinbox.ts)
const ADVICE = 'sk.karchi.advice'; // {at}: when the AI last answered something of his own chat; Weft then asks /_things/advice
const ADVICE_FROM = Date.parse(env('ADVICE_FROM', '2026-12-30T00:00:00+01:00')); // older things have the answers of `--list`
const ADVICE_A_DAY = Number(env('ADVICE_A_DAY', '40'));
const ADVICE_LLM = env('WHEN_LLM', 'http://127.0.0.1:29332'); // the small model here says what is private
const SHOPPING = env('SHOPPING', join(homedir(), '.t3', 'projects', 'nakupy', 'zoznam.md')); // things to buy, project Nákupy
const FEED = env('FEED', 'http://127.0.0.1:29328'); // server/feed (weft-api)
const FEED_DATA = env('FEED_DATA', join(SPIKE, 'feed', 'data')); // the owner's feed; the daily choice keeps itself in pick/ there
const TASTE_LIST = env('TASTE_LIST', join(homedir(), 'projects', 'inbox-weft', 'spracovane', '2026-12-30-rada-vsetky-polozky.md')); // the year's things he sent himself
const SPEECH_HOSTS = env('WEFT_SPEECH_HOSTS', 'dell e540').split(' ').filter(Boolean); // ssh names of the computers that write speech down
const INBOX = 'sk.karchi.inbox'; // Weft's per-chat state (low, archived, ...)
const MERGES = 'sk.karchi.merges'; // {"groups": [{id, rooms}]}: one person's chats Weft shows as one (app/src/main/20-merged-chats.ts mergeData)
export const DISCORD_SERVERS = 'sk.karchi.discord.servers'; // {"off": {guild id: name}}: servers switched off in Weft
const NICKS = 'sk.karchi.nicknames'; // names Karchi gave: {user id: name} for a person, {room id: name} for a group
const DRAFTS = 'sk.karchi.drafts'; // {"items": [{id, room, body, files?, at, by}]}; Weft moves each into the stash as agent:<id>
const STASH = 'sk.karchi.stash'; // {"items": [{id, room, body, files?, at, pos, by?}], "gone": {id: ms}} (app/src/stash.ts)
const STASH_GONE_MS = 30 * 864e5; // tombstones kept this long, as in app/src/stash.ts
const RELAY = 'sk.karchi.relay'; // {"items": [{id, room, from_ts, to_room, note, expires, status}]}; server/relay/index.ts
const RELAY_STATUS: Record<string, string> = {
  waiting: 'čaká na odpoveď', captured: 'odpoveď je v koncepte', sent: 'obrázok odpovede ide kamošovi', cancelled: 'zrušené', expired: 'vypršalo',
  failed: 'nepodarilo sa',
};
const NETWORKS: Record<string, string> = {
  facebookgo: 'messenger', facebook: 'messenger', instagramgo: 'instagram', instagram: 'instagram',
  discordgo: 'discord', discord: 'discord', whatsapp: 'whatsapp', telegram: 'telegram', telegramgo: 'telegram',
  teams: 'teams', matrix: 'matrix', 'github.com/Gooder24/matrix-matrix': 'matrix', twitter: 'x',
  vinted: 'vinted', packeta: 'packeta', orders: 'orders', cofounder: 'cofounder', sms: 'sms', phone: 'phone',
  discordbot: 'discordbot', // Karchi's own bot on Discord (server/connect/discord.ts)
  // networks Karchi's phone brings from their app's notifications, a chat per person (server/connect/connectors/phone.ts)
  snapchat: 'snapchat', tiktok: 'tiktok', threads: 'threads', bump: 'bump', bereal: 'bereal', locket: 'locket',
};
const NET_NAMES = new Set([...Object.values(NETWORKS), 'edupage', 'gmail', 'outlook']);
const REPLY_SKIP = 'sk.karchi.reply.dismissed'; // {room id: event id}: suggestions he hid under Labs „Bez odpovede“
const READ_ONLY = new Set(['vinted', 'packeta', 'orders', 'cofounder']); // connectors (server/connect) made from mail: nothing goes back,
// except into a chat whose mails take replies (its room state sk.karchi.connect.reply)
const PHONE = new Set(['sms', 'phone', 'snapchat', 'tiktok', 'threads', 'bump', 'bereal', 'locket']); // beta: Karchi's phone sends it
// (server/connect/outbox.ts): an app's chat only as an answer, a person's chat on a social network to their newest notification
const BOT = /^@(messenger|instagram|discord|edupage|whatsapp|gmail|telegram|teams|twitter|matrix|connect)bot:/;
const EDU_FILES = 'sk.karchi.edupage.files'; // files of an EduPage message, as Weft sends them
const EDU_TO = 'sk.karchi.edupage.to'; // the teacher's name a new EduPage message shows
const EDU_RECIPIENT = 'sk.karchi.edupage.recipient'; // the teacher's ghost a new EduPage message goes to
const EDU_FACTS = 'sk.karchi.edupage.facts'; // the bridge's facts: each notice's subject, whether it is for others
const EDU_RULES = 'sk.karchi.edupage.rules'; // Weft's Settings → EduPage: which types and subjects show
const MAX_FILE = 25 * 1024 * 1024; // EduPage's own limit for one file
const MAX_MAIL = Math.floor((25 * 1024 * 1024 * 3) / 4); // a mail's files together, so Gmail still takes them after base64
const MAIL_APPS: Record<string, [string, number, number]> = { gmail: ['Gmail', MAX_MAIL, 18], outlook: ['Outlook', 20 * 1024 * 1024, 20] };
const MESSAGE_TYPES = ['m.room.message', 'm.sticker', 'org.matrix.msc3381.poll.start', 'm.poll.start'];

// ------------------------------------------------------------------ Python's meaning of dict access on JSON

/** d.get(k) on a dict read from JSON: only a string key can be there. */
const get = (d: unknown, k: unknown): unknown => (isRecord(d) && typeof k === 'string' && Object.hasOwn(d, k) ? d[k] : undefined);
/** `a or b`. */
const or = <T>(a: unknown, b: T): unknown => (truthy(a) ? a : b);
/** d.get(k, fallback): a key that is there with null keeps its null. */
const dget = (d: unknown, k: string, fallback: unknown) => (isRecord(d) && Object.hasOwn(d, k) ? d[k] : fallback);
/** TABLE.get(k) of a constant table. */
const lookup = <T>(table: Record<string, T>, k: unknown): T | undefined => (typeof k === 'string' && Object.hasOwn(table, k) ? table[k] : undefined);
const str = (v: unknown) => (v === undefined ? 'None' : pyStr(v));
/** f"{width}" alignment of Python's format: code points. */
const ljust = (s: string, n: number) => s + ' '.repeat(Math.max(0, n - [...s].length));
const rjust = (s: string, n: number) => ' '.repeat(Math.max(0, n - [...s].length)) + s;
/** A key for a set or dict of JSON scalars, as Python tells them apart (1 and "1" differ, True == 1). */
const key = (v: unknown) => (typeof v === 'string' ? `s${v}` : typeof v === 'boolean' ? `n${Number(v)}` : `n${String(v)}`);

export class Fail extends Error {}

export class HttpError extends Error {
  constructor(readonly status: number, readonly body: Json) {
    super(pyStrip(`${status} ${str(dget(body, 'errcode', ''))} ${str(dget(body, 'error', ''))}`));
  }
}

/** urllib's URLError (an OSError): the server cannot be reached. */
export class NetError extends Error {}

function netError(e: unknown): NetError {
  const err = e as { name?: string; code?: string; message?: string };
  if (err.name === 'TimeoutError' || err.name === 'AbortError') return new NetError('timed out');
  if (err.code === 'ConnectionRefused' || err.code === 'ECONNREFUSED') return new NetError('<urlopen error [Errno 111] Connection refused>');
  return new NetError(`<urlopen error ${err.message ?? String(e)}>`);
}

async function request(url: string, init: RequestInit, timeoutS: number) {
  try {
    return await fetch(url, { ...init, signal: AbortSignal.timeout(timeoutS * 1000) });
  } catch (e) {
    throw netError(e);
  }
}

async function answer(res: Response): Promise<unknown> {
  const text = await res.text();
  if (!res.ok) {
    let body: unknown = {};
    try {
      body = JSON.parse(text);
    } catch (e) {
      if (!(e instanceof SyntaxError)) throw e;
    }
    throw new HttpError(res.status, obj(body));
  }
  return JSON.parse(text);
}

async function http(base: string, method: string, path: string, body?: unknown, token?: string, timeout = 60): Promise<unknown> {
  const res = await request(base + path, {
    method, body: body === undefined ? undefined : JSON.stringify(body),
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
  }, timeout);
  return answer(res);
}

type Upload = { name: string; mimetype: string; size: number; data: Uint8Array<ArrayBuffer> };

export class Matrix {
  /** Said beside the answer: on standard error, for an MCP client in the answer itself. */
  note: (text: string) => void = (text) => process.stderr.write(text);
  links = true; // read and search also say what shared links point to (server/links/index.ts)
  private constructor(readonly token: string, readonly user: string) {}

  static async login() {
    if (existsSync(TOKEN_FILE)) {
      const token = pyStrip(readFileSync(TOKEN_FILE, 'utf8'));
      try {
        return new Matrix(token, str(get(await http(HS, 'GET', '/_matrix/client/v3/account/whoami', undefined, token), 'user_id')));
      } catch (e) {
        if (!(e instanceof HttpError) || e.status !== 401) throw e;
      }
    }
    const mint = Bun.spawnSync(mintCommand(MINT), { stderr: 'pipe' });
    if (mint.exitCode !== 0) throw new Error(`Command '${mintCommand(MINT).join(' ')}' returned non-zero exit status ${mint.exitCode}.`);
    const r = obj(await http(HS, 'POST', '/_matrix/client/v3/login', { type: 'm.login.token', token: pyStrip(mint.stdout.toString()), initial_device_display_name: 'Weft: agenti' }));
    writeFileSync(TOKEN_FILE, str(r.access_token), { mode: 0o600 });
    return new Matrix(str(r.access_token), str(r.user_id));
  }

  call(method: string, path: string, body?: unknown, timeout = 60) {
    return http(HS, method, `/_matrix/client/v3${path}`, body, this.token, timeout);
  }

  bridge(net: string, method: string, path: string, body?: unknown) {
    const sep = path.includes('?') ? '&' : '?';
    return http(BRIDGES, method, `/${net}/_matrix/provision/v3${path}${sep}user_id=${q(this.user)}`, body !== undefined || method === 'GET' ? body : {}, this.token, 300);
  }

  async upload(f: Upload) {
    const res = await request(`${HS}/_matrix/media/v3/upload?filename=${q(f.name)}`, {
      method: 'POST', body: f.data, headers: { 'Content-Type': f.mimetype, Authorization: `Bearer ${this.token}` },
    }, 300);
    return str(get(await answer(res), 'content_uri'));
  }

  async account(key: string): Promise<Json> {
    try {
      return obj(await this.call('GET', `/user/${q(this.user)}/account_data/${key}`));
    } catch (e) {
      if (e instanceof HttpError && e.status === 404) return {};
      throw e;
    }
  }

  async putAccount(key: string, content: unknown) {
    await this.call('PUT', `/user/${q(this.user)}/account_data/${key}`, content);
  }
}

/** Weft has the agent draft in the stash, or had it and it was taken, sent or deleted. */
function adopted(stash: Json, draft: Json) {
  const sid = `agent:${str(draft.id)}`;
  return Object.hasOwn(obj(or(stash.gone, {})), sid) || list(or(stash.items, [])).some((it) => get(it, 'id') === sid);
}

/** sk.karchi.drafts without what Weft took into the stash. Only weft writes that list (a window writing it could lose a
 *  draft an agent wrote meanwhile), so it is pruned here, when an agent writes anyway. */
async function draftsLeft(mx: Matrix) {
  const stash = await mx.account(STASH);
  return list((await mx.account(DRAFTS)).items ?? []).filter((x) => !adopted(stash, obj(x))) as Json[];
}

// ------------------------------------------------------------------ rooms

/** Lower case without accents: how weft compares names. */
export const fold = (s: unknown) => str(or(s, '')).normalize('NFD').replace(/\p{M}/gu, '').toUpperCase().toLowerCase();

const SPACES = new RegExp(`[${PY_SPACE}]+`, 'g');
const oneline = (s: unknown) => pyStrip(str(or(s, '')).replace(SPACES, ' '));
const QUOTE = /^(> [^\n]*\n)+\n/;

const FORWARD_LABEL = new RegExp(`<p>(?:<a [^>]*>)?([^<]*)(?:</a>)?</p>[${PY_SPACE}]*</blockquote>[${PY_SPACE}]*$`);
const FORWARD_TIME = new RegExp(`[${PY_SPACE}]*•[${PY_SPACE}]*\\p{Nd}{4}-\\p{Nd}{2}-\\p{Nd}{2} \\p{Nd}{2}:\\p{Nd}{2} [^${PY_SPACE}]+$`, 'u');

/** A message the Discord bridge forwarded ("> ↷ Forwarded", the text, "#channel • time" or its matrix.to link): [the
 *  channel it came from or "", its text], else null. */
export function forwardOf(c: unknown): [string, string] | null {
  const body = str(dget(or(c, {}), 'body', ''));
  if (!body.startsWith('> ↷ Forwarded\n')) return null;
  const lines = body.split('\n').map((line) => line.replace(/^> ?/, ''));
  let origin = pyStrip(lines.pop()!);
  const text = pyStrip(lines.slice(1).join('\n'));
  const html = get(c, 'format') === 'org.matrix.custom.html' ? get(c, 'formatted_body') : null;
  const label = FORWARD_LABEL.exec(str(or(html, '')));
  if (label) origin = label[1]!;
  origin = pyStrip(decodeHTML(origin));
  const name = origin.startsWith('https://') ? '' : origin.replace(FORWARD_TIME, '');
  return [name === 'unknown channel' ? '' : name, text];
}

/** One line for a message, as Weft's list shows it. */
export function summary(c: unknown): string {
  if (!truthy(c)) return '(odstránená)';
  const content = obj(c);
  const fwd = forwardOf(content);
  if (fwd) return `Preposlané${fwd[0] ? ` z ${fwd[0]}` : ''}: ${fwd[1]}`;
  const poll = or(content['org.matrix.msc3381.poll.start'], content['m.poll']);
  if (truthy(poll)) {
    const question = get(poll, 'question') ?? {};
    return `Anketa: ${isRecord(question) ? str(or(or(question.body, question['org.matrix.msc1767.text']), '')) : str(question)}`;
  }
  const kinds: Record<string, string> = { 'm.image': 'Obrázok', 'm.video': 'Video', 'm.audio': 'Zvuková správa', 'm.file': 'Súbor' };
  const body = pyStrip(str(dget(content, 'body', '')).replace(QUOTE, ''));
  const msgtype = content.msgtype;
  if (typeof msgtype === 'string' && Object.hasOwn(kinds, msgtype)) {
    const caption = truthy(content.filename) && body !== content.filename ? body : '';
    return `[${kinds[msgtype]}${msgtype === 'm.file' ? `: ${str(or(content.filename, body))}` : ''}]${caption ? ` ${caption}` : ''}`;
  }
  return body;
}

/** A name as its network gives it, without the WhatsApp bridge's "(WA)" tag. */
const bare = (name: unknown) => str(or(name, '')).replace(new RegExp(`[${PY_SPACE}]+\\(WA\\)$`), '');
const localOf = (u: string) => u.slice(1).split(':')[0]!;

type Last = { ts: number; sender: string; text: string; edit?: true };
type Room = { own?: true; id: string; name: unknown; net: string; bridge: string; members: Map<string, string>; last: Last | null; count?: number;
  counted?: number; timeline?: Map<string, unknown>; receipt?: string; receipt_ts?: number; server?: string; server_id?: unknown; dm?: boolean };
type Row = Json & { room: string; title: string; network: string; ts: number };

const FILTER = pyDumps({
  presence: { not_types: ['*'] }, account_data: { not_types: ['*'] },
  room: {
    timeline: { limit: 5, types: [...MESSAGE_TYPES, 'm.room.member', 'm.room.name', 'm.bridge'] },
    state: { types: ['m.room.name', 'm.room.member', 'm.bridge'] },
    ephemeral: { types: ['m.receipt'] }, account_data: { not_types: ['*'] },
  },
}, null);

/** Every joined room with its name, network and last message, from one short /sync (about a second). A since-token
 *  would not help: Tuwunel holds every incremental /sync for at least five seconds. */
export class Rooms {
  rooms = new Map<string, Room>();
  nicks: Json = {};
  serversOff: Json = {};
  private mutedIds: Set<unknown> | null = null;
  private oldChats: Map<string, Row> | null = null;
  private failed = new Set<string>();

  private whole: Promise<this> | null = null;
  private namesDone: Promise<void> | null = null;

  constructor(readonly mx: Matrix) {}

  /** Nicknames and switched-off Discord servers, loaded once per run. */
  loadNames() {
    return (this.namesDone ??= (async () => {
      const [nicks, servers] = await Promise.all([this.mx.account(NICKS), this.mx.account(DISCORD_SERVERS)]);
      this.nicks = nicks;
      this.serversOff = obj(or(servers.off, {}));
    })());
  }

  private room(rid: string) {
    if (!this.rooms.has(rid)) this.rooms.set(rid, { id: rid, name: '', net: '', bridge: '', members: new Map(), last: null });
    return this.rooms.get(rid)!;
  }

  /** One room alone, from its state: a few milliseconds against the two seconds of the whole /sync. */
  async one(rid: string) {
    let state: unknown;
    try {
      [state] = await Promise.all([this.mx.call('GET', `/rooms/${q(rid)}/state`), this.loadNames()]);
    } catch (e) {
      if (e instanceof HttpError && [400, 403, 404].includes(e.status)) throw new Fail(`chat ${rid} vo Wefte nie je (id vypíše weft chats MENO)`);
      throw e;
    }
    const it = this.room(rid);
    for (const ev of list(state)) this.apply(it, obj(ev));
    return this;
  }

  /** Several known rooms by their state, without the whole /sync; missing or unreadable rooms are skipped. */
  async loadSome(rids: Iterable<string>) {
    const want = [...new Set(rids)].filter((rid) => rid.startsWith('!') && !this.rooms.has(rid));
    if (!want.length) return this;
    await this.loadNames();
    await mapLimit(want, 6, async (rid) => {
      try {
        const state = await this.mx.call('GET', `/rooms/${q(rid)}/state`);
        const it = this.room(rid);
        for (const ev of list(state)) this.apply(it, obj(ev));
      } catch (e) {
        if (!(e instanceof HttpError || e instanceof NetError)) throw e;
        this.failed.add(rid);
      }
    });
    return this;
  }

  /** Every room, once per run however many ask. */
  load() {
    return (this.whole ??= this.sync());
  }

  private async sync() {
    const [res] = await Promise.all([this.mx.call('GET', `/sync?timeout=0&filter=${q(FILTER)}`, undefined, 300), this.loadNames(), this.muted()]);
    const r = obj(res);
    for (const [rid, room] of Object.entries(obj(get(get(r, 'rooms') ?? {}, 'join') ?? {}))) {
      const it = this.room(rid);
      const timeline = list(get(get(room, 'timeline') ?? {}, 'events') ?? []);
      for (const ev of [...list(get(get(room, 'state') ?? {}, 'events') ?? []), ...timeline]) this.apply(it, obj(ev));
      // As in Weft: the server's count, and Karchi's own receipt for rooms the server does not count.
      it.count = Number(or(get(or(get(room, 'unread_notifications'), {}), 'notification_count'), 0));
      it.timeline = new Map(timeline.map((ev) => [str(get(ev, 'event_id')), get(ev, 'origin_server_ts')]));
      for (const ev of list(get(get(room, 'ephemeral') ?? {}, 'events') ?? [])) {
        if (get(ev, 'type') !== 'm.receipt') continue; // the server sends typing too
        for (const [eid, kinds] of Object.entries(obj(or(get(ev, 'content'), {})))) {
          // Weft reads only public receipts (it sends no private ones); the latest sent one wins.
          const reads = obj(or(get(kinds, 'm.read'), {}));
          if (!Object.hasOwn(reads, this.mx.user) || ![undefined, 'main'].includes(get(reads[this.mx.user], 'thread_id') as string | undefined)) continue; // one thread's says nothing of the chat
          const sent = Number(or(get(or(reads[this.mx.user], {}), 'ts'), 0));
          if (sent >= (it.receipt_ts ?? 0)) (it.receipt = eid), (it.receipt_ts = sent);
        }
      }
    }
    // Tuwunel cuts a limited timeline at the room's latest state event (a Discord member's new profile), so a busy
    // channel can come with no message at all: read its last ones apart (about 20 ms for a hundred rooms).
    const short = Object.entries(obj(get(get(r, 'rooms') ?? {}, 'join') ?? {}))
      .filter(([rid, room]) => !this.rooms.get(rid)!.last && !this.isServerOff(rid) && get(get(room, 'timeline') ?? {}, 'limited') === true);
    await Promise.all(short.map(async ([rid]) => {
      let msgs: Json;
      try {
        msgs = obj(await this.mx.call('GET', `/rooms/${q(rid)}/messages?dir=b&limit=5&filter=${q(pyDumps({ types: MESSAGE_TYPES }, null))}`));
      } catch (e) {
        if (!(e instanceof HttpError || e instanceof NetError)) throw e;
        return; // a room left since the /sync: it lists as before, without its message
      }
      for (const ev of list(or(msgs.chunk, [])).reverse()) this.apply(this.rooms.get(rid)!, obj(ev));
    }));
    return this;
  }

  /** Rooms muted on the network (a push rule without notify): the server counts none of their messages. */
  async muted() {
    if (!this.mutedIds) {
      let g: Json = {};
      try {
        g = obj(or(get(await this.mx.call('GET', '/pushrules/'), 'global'), {}));
      } catch (e) {
        if (!(e instanceof HttpError || e instanceof NetError)) throw e; // without them every chat counts as the server counts it
      }
      const silent = (rule: unknown) => get(rule, 'enabled') !== false && !list(or(get(rule, 'actions'), [])).includes('notify');
      const ids = new Set<unknown>(list(or(g.room, [])).filter(silent).map((rule) => get(rule, 'rule_id')));
      for (const rule of list(or(g.override, []))) {
        if (truthy(get(rule, 'default')) || !silent(rule)) continue;
        for (const c of list(or(get(rule, 'conditions'), []))) if (get(c, 'key') === 'room_id') ids.add(get(c, 'pattern'));
      }
      this.mutedIds = ids;
    }
    return this.mutedIds;
  }

  /** Someone else wrote after Karchi read the chat, as Weft's inbox judges it (wherever he read it). */
  async isNew(rid: string, it: Room) {
    const last = it.last!;
    if (last.sender === this.mx.user) return false;
    if (it.count) return true;
    // The server counts nothing in a muted chat, and any receipt starts its count over, also one on an older message.
    const receipt = it.receipt;
    const muted = (await this.muted()).has(rid);
    const connector = READ_ONLY.has(it.net) || PHONE.has(it.net) || it.net === 'discordbot'; // read in Weft alone, its mails out of order
    if (!muted && (connector || !receipt || !it.counted)) return false;
    if (!receipt) return true;
    // Read up to the receipt's message; when it is gone, up to when the receipt was sent. Messages Weft still holds
    // for a reading window count here as unread.
    let at = connector ? 0 : it.timeline!.get(receipt);
    if (at === undefined || at === null) {
      try {
        at = or(get(await this.mx.call('GET', `/rooms/${q(rid)}/event/${q(receipt)}`), 'origin_server_ts'), 0);
      } catch (e) {
        if (!(e instanceof HttpError || e instanceof NetError)) throw e;
        at = 0;
      }
    }
    return (muted ? last.ts : it.counted!) > (Number(at) || (it.receipt_ts ?? 0));
  }

  apply(it: Room, ev: Json) {
    const t = ev.type;
    const c = obj(or(ev.content, {}));
    if (t === 'm.room.name' && ev.state_key === '') it.name = dget(c, 'name', '');
    else if (t === 'm.bridge' && truthy(get(NETWORKS, get(or(c.protocol, {}), 'id')))) {
      it.net = NETWORKS[get(c.protocol, 'id') as string]!;
      it.bridge = str(or(get(or(c.channel, {}), 'displayname'), ''));
      if (c['com.beeper.room_type'] === 'dm') it.dm = true;
      const channel = obj(or(c.channel, {}));
      if (truthy(channel.id) && channel.id === channel['fi.mau.receiver']) it.own = true; // the chat with himself (isOwnChat in the app)
      const net = obj(or(c.network, {})); // a Discord server's channel: its server, as in Weft
      if (it.net === 'discord' && truthy(net.id) && net.id !== get(or(c.channel, {}), 'id')) {
        it.server = str(or(net.displayname, ''));
        it.server_id = net.id;
      }
    } else if (t === 'm.room.member') {
      const who = str(ev.state_key ?? '');
      const m = BOT.exec(who);
      if (m && !it.net && m[1] !== 'connect') it.net = m[1]!; // the connector host's bot is in every connector's chat; m.bridge says which
      if (who === `@hermes:${this.mx.user.split(':').slice(1).join(':')}` && !it.net) it.net = 'hermes';
      if (c.membership === 'join') it.members.set(who, str(or(or(c.displayname, it.members.get(who)), '')));
      else it.members.delete(who);
    } else if (typeof t === 'string' && MESSAGE_TYPES.includes(t) && !Object.hasOwn(ev, 'state_key')) {
      const rel = obj(or(c['m.relates_to'], {}));
      // A bridge's state notice („State update for …“, its management room) is no message, as in Weft.
      if (!truthy(c) || truthy(c['fi.mau.bridge_state'])) return;
      const ts = ev.origin_server_ts as number;
      // An edit is no new message: it stands for the one it changes only when the short /sync brought no message
      // itself (a Discord channel whose last post was edited, as #announcements often is), so the chat still lists.
      if (rel.rel_type === 'm.replace') {
        if (!it.last) it.last = { ts, sender: str(ev.sender), text: pySlice(summary(or(c['m.new_content'], c)), 300), edit: true };
        return;
      }
      if (!it.last || it.last.edit || ts >= it.last.ts) it.last = { ts, sender: str(ev.sender), text: pySlice(summary(c), 300) };
      // What the server counts: no notice, sticker or poll, and nothing before his own answer.
      if (t === 'm.room.message' && c.msgtype !== 'm.notice') it.counted = ev.sender === this.mx.user ? 0 : Math.max(it.counted ?? 0, ts);
    }
  }

  people(it: Room, nick = true) {
    return [...it.members].filter(([u]) => u !== this.mx.user && !BOT.test(u))
      .map(([u, n]) => str(or(or(nick && get(this.nicks, u), bare(n)), localOf(u))));
  }

  /** As in Weft: Karchi's nickname for the chat or its one person, else the network's name (`nick` false: always). */
  title(it: Room, nick = true): string {
    const others = [...it.members.keys()].filter((u) => u !== this.mx.user && !BOT.test(u));
    const mine = nick && or(get(this.nicks, it.id), others.length === 1 && get(this.nicks, others[0]));
    if (truthy(mine)) return str(mine);
    const name = or(it.name, it.bridge);
    if (truthy(name)) return it.server ? `${bare(name)} · ${it.server}` : bare(name);
    const p = this.people(it, nick);
    return p.length ? p.slice(0, 3).join(', ') + (p.length > 3 ? ` +${p.length - 3}` : '') : 'Chat';
  }

  sender(rid: string, user: string) {
    if (user === this.mx.user) return 'Ja';
    const it = this.rooms.get(rid);
    return str(or(or(get(this.nicks, user), bare(it?.members.get(user))), localOf(user)));
  }

  /** A chat's title, also for one only the archive has. */
  async name(rid: string) {
    const it = this.rooms.get(rid);
    if (it) return this.title(it);
    const old = await this.old(rid);
    return old ? str(old.title ?? rid) : rid;
  }

  /** A chat only the archive has (archive_chats), or null. */
  async old(rid: string) {
    if (!this.oldChats) this.oldChats = new Map((await archiveChats(this.mx)).map((c) => [c.room, c]));
    return this.oldChats.get(rid) ?? null;
  }

  /** Fail for a chat only the archive has, saying what to do instead (`what`: koncept, správa, odpoveď). Weft never
   *  guesses who an old export's person is (three accounts may share the name), so nothing goes into one until Karchi
   *  has picked the person under it in Weft; a mail thread takes only a draft (weft draft). */
  async written(rid: string, what: string) {
    if (!rid.startsWith('archive:')) return;
    const c = obj(await this.old(rid));
    const net = str(or(c.network, rid.split(':')[1])), title = str(or(c.title, rid));
    if (Object.hasOwn(MAIL_APPS, net)) {
      throw new Fail(`„${title}“ je mailové vlákno: odpoveď do neho daj ako koncept, weft draft ${rid} TEXT (Karchi ho vo Wefte upraví a odošle)`);
    }
    const same = (await (await this.load()).listing(false, true, false)).filter((r) => r.room.startsWith('!') && r.network === net && fold(r.title) === fold(title));
    const live = same.slice(0, 5).map((r) => `\n  ${r.room}  ${ljust(r.network, 9)} ${r.title}`).join('');
    throw new Fail(`„${title}“ je starý chat z exportu (${net}): kým ho Karchi vo Wefte nespojí so živým chatom, Weft nevie, komu presne patrí, `
      + `tak doňho ${what} nedá. ` + (same.length ? `Živý chat s tým menom (over, že je to ten človek):${live}\nPotom: weft draft ROOM TEXT`
        : 'Živý chat s tým menom nie je. Karchi otvorí starý chat vo Wefte a pod ním vyberie človeka (Napísať / Otvoriť chat); '
        + 'potom weft chats MENO ukáže živý chat a weft draft ROOM TEXT dá koncept tam.'));
  }

  /** Whether loadSome failed to fetch this room's state. */
  loadFailed(rid: string) {
    return this.failed.has(rid);
  }

  /** Synchronous check for a live room belonging to a switched-off Discord server. */
  private isServerOff(rid: string) {
    const it = this.rooms.get(rid);
    return !!it && it.server_id !== undefined && typeof it.server_id === 'string' && Object.hasOwn(this.serversOff, it.server_id);
  }

  /** A channel of a Discord server switched off in Weft; an old one only the archive has is "Server / channel". */
  async off(rid: string, title?: string) {
    if (this.rooms.has(rid)) return this.isServerOff(rid);
    if (this.failed.has(rid)) return truthy(this.serversOff);
    if (!truthy(this.serversOff) || !rid.startsWith('archive:')) return false;
    const t = title !== undefined ? title : await this.name(rid);
    return Object.values(this.serversOff).some((name) => t.startsWith(`${str(name)} / `));
  }

  /** The chats as Weft's inbox has them; `old` false leaves out those only the archive has. */
  async listing(merge = true, old = true, needUnread = true): Promise<Row[]> {
    const [state, merges, archived] = await Promise.all([this.mx.account(INBOX), merge ? this.mx.account(MERGES) : {}, old ? archiveChats(this.mx) : []]);
    if (old) this.oldChats = new Map(archived.map((c) => [c.room, c]));
    const visible = [...this.rooms].filter(([rid, it]) =>
      it.last && !(it.net === '' && !truthy(it.name) && !this.people(it).length) && !this.isServerOff(rid));
    const fresh = needUnread
      ? new Map(await Promise.all(visible.map(async ([rid, it]) => [rid, await this.isNew(rid, it)] as const)))
      : new Map<string, boolean>();
    const out: Row[] = [];
    for (const [rid, it] of visible) {
      const last = it.last!;
      const st = obj(or(state[rid], {}));
      // As in Weft: someone else wrote after Karchi read it, or he marked it unread himself.
      const isNew = fresh.get(rid) ?? false;
      const unread = truthy(st.unread) || isNew;
      const title = this.title(it), own = this.title(it, false);
      out.push({
        room: rid, title, ...(own !== title ? { name: own } : {}), network: it.net || 'matrix', ts: last.ts,
        unread, new: isNew, low: truthy(st.low), archived: Number(or(st.done, 0)) >= last.ts,
        last: `${this.sender(rid, last.sender)}: ${last.text}`,
      });
    }
    let rows = out;
    if (merge) rows = merged(out, merges, state); // findChat keeps one row per network to write to
    const past: Row[] = [];
    for (const c of archived) if (!(c.network === 'discord' && (await this.off(c.room, c.title)))) past.push(c);
    const all = [...rows, ...past].sort((a, b) => b.ts - a.ts);
    if (old) keepNames(merge ? [...out, ...past].sort((a, b) => b.ts - a.ts) : all);
    return all;
  }
}

/** The chats' names as the last whole list had them, so `read NAME` right after it need not ask for every room again. */
function keepNames(rows: Row[]) {
  try {
    writeFileSync(`${NAMES_FILE}.${process.pid}`, JSON.stringify(rows.map((r) => ({ room: r.room, title: r.title, name: r.name, network: r.network, ts: r.ts }))), { mode: 0o600 });
    renameSync(`${NAMES_FILE}.${process.pid}`, NAMES_FILE);
  } catch {
    // only a copy: without it a name is looked up in the whole list
  }
}

const NAMES_MS = 10 * 60_000;
/** The one chat of exactly this name in that copy, while it is fresh. Only for reading: what is written goes by the live list. */
function nameSeen(text: string) {
  try {
    if (Date.now() - statSync(NAMES_FILE).mtimeMs > NAMES_MS) return null;
    const hits = (JSON.parse(readFileSync(NAMES_FILE, 'utf8')) as Row[]).filter((c) => fits(c, fold(text)));
    return hits.length === 1 ? hits[0]!.room : null;
  } catch {
    return null;
  }
}

/** Chats only the archive has (old exports, Gmail): read-only, as in Weft's inbox. */
async function archiveChats(mx: Matrix): Promise<Row[]> {
  let chats: unknown[];
  try {
    chats = list(get(await http(ARCHIVE, 'GET', '/_archive/chats', undefined, mx.token, 30), 'chats') ?? []);
  } catch (e) {
    if (!(e instanceof HttpError || e instanceof NetError)) throw e;
    mx.note(`weft: archive: ${e.message}\n`);
    return [];
  }
  return chats.map((x) => {
    const c = obj(x);
    const last = obj(c.last);
    return {
      room: str(c.id), title: oneline(c.title) || 'Chat', network: str(or(c.network, 'archive')), ts: last.ts as number,
      unread: false, low: false, archived: false, readonly: true, ...(isRecord(c.to) ? { to: c.to } : {}),
      last: `${truthy(last.me) ? 'Ja' : str(last.sender ?? '')}: ${pySlice(oneline(last.body), 300)}`,
    };
  });
}

/** Chats Weft merged into one (sk.karchi.merges) as one row, as in its inbox: the newest member's room and message,
 *  networks joined with "+", `rooms` every member. Low, archived and marked unread come from the merged chat's own
 *  state (sk.karchi.inbox["merge:<id>"]); unread also when any member has a new message. */
function merged(rows: Row[], merges: Json, state: Json): Row[] {
  const group = new Map<string, unknown>();
  for (const g of list(merges.groups ?? [])) for (const rid of list(get(g, 'rooms') ?? [])) group.set(str(rid), get(g, 'id') ?? null);
  const members = new Map<string, Row[]>();
  for (const r of [...rows].sort((a, b) => b.ts - a.ts)) {
    const gid = group.get(r.room);
    if (gid !== undefined && gid !== null) {
      const k = key(gid);
      if (!members.has(k)) members.set(k, []);
      members.get(k)!.push(r);
    }
  }
  const out: Row[] = [];
  for (const r of rows) {
    const gid = group.get(r.room);
    const parts = gid === undefined || gid === null ? [] : (members.get(key(gid)) ?? []);
    if (gid === undefined || gid === null || parts.length < 2) {
      out.push(r);
      continue;
    }
    if (r !== parts[0]) continue;
    const st = obj(or(state[`merge:${str(gid)}`], {}));
    const nets = [...new Set(parts.map((p) => p.network))];
    out.push({ ...r, network: nets.join('+'), rooms: parts.map((p) => p.room), low: truthy(st.low),
      unread: truthy(st.unread) || parts.some((p) => truthy(p.new)), archived: Number(or(st.done, 0)) >= r.ts });
  }
  return out;
}

/** A room id as the lines print it: its first letters are enough, no two of Karchi's rooms share eight. */
const short = (rid: string) => (rid.startsWith('!') && rid.length > 20 ? rid.slice(0, 9) : rid);

/** The whole id of a room written short. */
async function longId(mx: Matrix, rid: string) {
  if (!rid.startsWith('!') || rid.length > 20) return rid;
  const all = list(get(await mx.call('GET', '/joined_rooms'), 'joined_rooms')).map(str);
  if (all.includes(rid)) return rid;
  const hits = rid.length < 5 ? [] : all.filter((r) => r.startsWith(rid));
  if (hits.length !== 1) throw new Fail(`id chatu ${rid} ${hits.length ? 'sedí na viac chatov' : 'nesedí na žiadny chat'} (id vypíše weft chats MENO)`);
  return hits[0]!;
}

const namesOf = (c: Row) => [fold(c.title), fold(c.name ?? '')]; // a nicknamed chat by its own name too
const fits = (c: Row, want: string) => namesOf(c).includes(want);

/** The rooms a command about one chat needs, and that chat: a room id is read alone, a name needs the whole list. */
async function openChat(mx: Matrix, text: string, reading = false): Promise<[Rooms, string]> {
  const rooms = new Rooms(mx);
  const known = /^(!|archive:)/.test(text) ? await longId(mx, text) : reading ? nameSeen(text) : null;
  if (known) return [known.startsWith('!') ? await rooms.one(known) : rooms, known];
  await rooms.load();
  return [rooms, await findChat(rooms, text, reading)];
}

/** The number of `wa:+420 608 123 456` in digits, null for any other chat. As in the app (remoteAsk), 0905… is Slovak. */
export function waNumber(chat: string) {
  if (!/^wa:/i.test(chat)) return null;
  const n = chat.slice(3).replace(/[\s\-().\/]/g, '');
  const m = /^(?:\+|00)([1-9]\d{7,14})$/.exec(n) ?? /^0([1-9]\d{8})$/.exec(n);
  if (!m) throw new Fail(`„${chat}“ nie je celé číslo: wa:+421905123456 alebo wa:0905123456 (české vždy s +420)`);
  return n.startsWith('0') && !n.startsWith('00') ? `421${m[1]!}` : m[1]!;
}

/** Who has that number on WhatsApp, and the chat with them if there is one. Writes nothing and opens no chat. */
async function waPerson(mx: Matrix, number: string) {
  try {
    const p = obj(await mx.bridge('whatsapp', 'GET', `/resolve_identifier/${q(number)}`));
    return { id: str(p.id), name: str(or(p.name, '')), room: str(or(p.dm_room_mxid, '')) };
  } catch (e) {
    if (e instanceof HttpError && e.status === 404) throw new Fail(`+${number} nie je na WhatsAppe`);
    throw e;
  }
}

/** A room id, or the one chat whose name contains `text` (an exact name wins over a partial one). Only for `reading`
 *  one of several chats of exactly that name is taken, the live and newest one, and the others are said. */
export async function findChat(rooms: Rooms, text: string, reading = false) {
  if (text.startsWith('!') || text.startsWith('archive:')) return longId(rooms.mx, text);
  const want = fold(text);
  if (!want.trim()) throw new Fail('prázdne meno chatu (napíš meno alebo id, vypíše ich weft chats)');
  const listing = await rooms.listing(false, true, false);
  const exact = listing.filter((c) => fits(c, want));
  const live = (c: Row) => Number(c.room.startsWith('!'));
  const hits = (exact.length ? exact : listing.filter((c) => namesOf(c).some((n) => n && n.includes(want)))).sort((a, b) => live(b) - live(a) || b.ts - a.ts);
  if (hits.length === 1) return hits[0]!.room;
  if (!hits.length) {
    const near = closest(want, listing.map((c) => [fold(c.title), c.title]));
    throw new Fail(`žiadny chat sa nevolá „${text}“${near.length ? `; podobné: ${near.join(' · ')}` : ` (weft search ${pyRepr(text)} hľadá v správach)`}`);
  }
  const line = (c: Row) => `  ${short(c.room)}  ${ljust(c.network, 9)} ${when(c.ts)}  ${c.title}`;
  if (reading && exact.length) {
    rooms.mx.note(`weft: chatov „${text}“ je ${hits.length}, toto je ten živý a najnovší; ďalšie:\n${hits.slice(1, 6).map(line).join('\n')}\n`);
    return hits[0]!.room;
  }
  throw new Fail(`„${text}“ sedí na ${hits.length} chatov, namiesto mena daj id:\n${hits.slice(0, 8).map(line).join('\n')}${hits.length > 8 ? '\n  … spresni meno' : ''}`);
}

// ------------------------------------------------------------------ shared links (the same cards as app/src/links.ts)

const LINK_NAMES: Record<string, string> = { instagram: 'Instagram', youtube: 'YouTube', tiktok: 'TikTok', facebook: 'Facebook', x: 'X' };
const LINK_KINDS: Record<string, string> = {
  profile: 'profil', post: 'príspevok', reel: 'reel', video: 'video', short: 'Shorts', story: 'príbeh', page: 'stránka', short_link: 'krátky odkaz',
};
const LINK_SOURCES: Record<string, string> = {
  oembed: 'oEmbed', 'oembed+watch-page': 'oEmbed + stránka videa', opengraph: 'metadáta stránky', 'video-page': 'stránka videa',
  'video-page+subtitles': 'stránka videa + titulky',
};
const LINK_RE = new RegExp(`https?://(?:(?!https?://)[^${PY_SPACE}<>"\\[\\]])+`, 'giu');
// A mail's links are often its sender's click tracking: in mail only a known platform's link is read by itself.
const LINK_HELD: Json = { status: 'held', reason: 'Odkaz z mailu sa nečíta sám — môže byť sledovací. Prečítaj ho: weft link <odkaz>' };
const TRAIL = /^[.,;:!?'"»“”’…️]$|^[\p{So}\p{Sk}\p{Cf}]$/u;

/** The links in a text worth a card, each page once, at most three, without the sentence's closing punctuation; not one
 *  inside an HTML attribute and not a picture (a mail's pictures are often tracking pixels). */
export function linksIn(text: unknown): string[] {
  const out: string[] = [];
  const s = str(or(text, ''));
  for (const m of s.matchAll(LINK_RE)) {
    const before = [...s.slice(0, m.index)].slice(-2).join('');
    if (/=["']?$/.test(before)) continue;
    let chars = [...m[0]];
    for (;;) {
      const last = chars.at(-1);
      if (last === undefined) break;
      const url = chars.join('');
      if (TRAIL.test(last)) chars = chars.slice(0, -1); // also an emoji
      else if (last === ')' && url.split('(').length < url.split(')').length) chars = chars.slice(0, -1);
      else if (last === ']' && !url.includes('[')) chars = chars.slice(0, -1);
      else break;
    }
    let url = chars.join('');
    let parts;
    try {
      parts = urlsplit(url);
    } catch {
      continue;
    }
    if (!parts.hostname || /\.(gif|png|jpe?g|webp|svg|ico|bmp)$/i.test(parts.path)) continue;
    try {
      url = linkHref(url);
    } catch {
      continue;
    }
    if (!out.some((u) => same(u, url))) out.push(url);
    if (out.length === 3) break;
  }
  return out;
}

/** quote(c, safe="") of one character. */
const quoteChar = (c: string) => [...Buffer.from(c, 'utf8')].map((b) => `%${b.toString(16).toUpperCase().padStart(2, '0')}`).join('');

/** The address as a browser writes it (WHATWG URL.href, as Weft's app sends it): the host lowercased and an IDN one in
 *  punycode, the default port dropped, non-ASCII and unsafe characters percent-encoded. Throws if bad. */
export function linkHref(url: string) {
  const p = urlsplit(url);
  const scheme = p.scheme.toLowerCase();
  let host = p.hostname ?? '';
  if (/^[\x00-\x7f]*$/.test(host)) host = host.toLowerCase();
  else {
    const ascii = domainToASCII(host);
    if (!ascii) throw new Error('bad host');
    host = ascii;
  }
  if (host.includes(':')) host = `[${host}]`;
  const port = p.port(); // throws for a port that is not a number
  let netloc = host + (port !== null && port !== ({ http: 80, https: 443 } as Record<string, number>)[scheme] ? `:${port}` : '');
  if (p.netloc.includes('@')) netloc = `${p.netloc.slice(0, p.netloc.lastIndexOf('@'))}@${netloc}`;
  const enc = (s: string, unsafe: string) => [...s].map((c) => (/^[\x21-\x7f]$/.test(c) && !unsafe.includes(c) ? c : quoteChar(c))).join('');
  return urlunsplit(scheme, netloc, enc(p.path || '/', '"<>`{}'), enc(p.query, '"<>\''), enc(p.fragment, '"<>`'));
}

/** One page under two spellings, as app/src/links.ts same(): ?v= and ?id= name the page. */
function same(a: string, b: string) {
  const k = (url: string) => {
    const u = urlsplit(url);
    if ((u.hostname ?? '') === 'youtu.be') return JSON.stringify(['youtube.com', '/watch', [...u.path.split('/'), ''][1], '']);
    const qs = parseQs(u.query);
    return JSON.stringify([u.netloc.toLowerCase().replace(/^(www|m)\./, ''), u.path.replace(/\/+$/, ''), qs.get('v')?.[0] ?? '', qs.get('id')?.[0] ?? '']);
  };
  return k(a) === k(b);
}

/** [platform, kind] from the address alone, as app/src/links.ts classify(). */
export function linkClassify(url: string): [string, string] {
  let u;
  try {
    u = urlsplit(url);
  } catch {
    return ['web', 'page'];
  }
  const host = (u.hostname ?? '').toLowerCase().replace(/^(www|m)\./, '');
  const parts = u.path.split('/').filter(Boolean);
  const p0 = parts[0] ?? '';
  if (host === 'instagram.com' || host === 'instagr.am') {
    if (p0 === 'p') return ['instagram', 'post'];
    if (['reel', 'reels', 'tv'].includes(p0)) return ['instagram', 'reel'];
    if (p0 === 'stories') return ['instagram', 'story'];
    return ['instagram', parts.length ? 'profile' : 'page'];
  }
  if (['youtube.com', 'music.youtube.com', 'youtu.be', 'youtube-nocookie.com'].includes(host)) {
    if (host === 'youtu.be' || ['watch', 'live', 'embed'].includes(p0)) return ['youtube', 'video'];
    if (p0 === 'shorts') return ['youtube', 'short'];
    return ['youtube', p0.startsWith('@') || ['channel', 'c', 'user'].includes(p0) ? 'profile' : 'page'];
  }
  if (host === 'vm.tiktok.com' || host === 'vt.tiktok.com' || (host === 'tiktok.com' && p0 === 't')) return ['tiktok', 'short_link'];
  if (host === 'tiktok.com') {
    if (parts.length >= 3 && (parts[1] === 'video' || parts[1] === 'photo')) return ['tiktok', parts[1] === 'video' ? 'video' : 'post'];
    return ['tiktok', p0.startsWith('@') ? 'profile' : 'page'];
  }
  if (['facebook.com', 'fb.com', 'fb.watch', 'web.facebook.com'].includes(host)) {
    if (host === 'fb.watch' || parts.includes('videos') || p0 === 'watch' || p0 === 'reel') return ['facebook', 'video'];
    if (p0 === 'share' || parts.includes('posts') || p0 === 'permalink.php') return ['facebook', 'post'];
    return ['facebook', parts.length ? 'profile' : 'page'];
  }
  if (['x.com', 'twitter.com', 'mobile.twitter.com'].includes(host)) return ['x', parts.includes('status') ? 'post' : parts.length ? 'profile' : 'page'];
  return ['web', 'page'];
}

type Card = Json & { url: string; name: string; kindName: string; title: unknown; description: unknown; author: unknown; status: unknown; reason: unknown; source: string; transcript: string };

function fromBridge(c: Json, links: string[]) {
  const out = new Map<string, Json>();
  const previews = Array.isArray(c['com.beeper.linkpreviews']) ? c['com.beeper.linkpreviews'] : [];
  for (const url of links) {
    const p = previews.find((x) => isRecord(x) && [x.matched_url, x['og:url']].some((u) => typeof u === 'string' && (u === url || same(u, url))));
    if (p) out.set(url, { title: str(or(get(p, 'og:title'), '')), description: str(or(get(p, 'og:description'), '')), source: 'bridge' });
  }
  const shared = typeof c.external_url === 'string' ? c.external_url : '';
  const caption = str(or(c['com.beeper.meta.caption_body_text'], '')), title = str(or(c['com.beeper.meta.full_post_title'], ''));
  if (shared && (caption || title)) {
    const k = links.find((u) => same(u, shared)) ?? shared;
    const was = out.get(k) ?? {};
    out.set(k, { ...was, title: title || str(was.title ?? ''), description: caption, source: 'bridge-post' });
  }
  return out;
}

function linkCard(url: string, bridge: Json | null, read: Json | null): Card {
  const r = read ?? {};
  const hasRead = truthy(read);
  const ok = !hasRead || r.status === 'ok' || r.status === 'partial';
  const [platform, kind] = truthy(r.platform) ? [str(r.platform), str(or(r.kind, 'page'))] : linkClassify(url);
  const name = lookup(LINK_NAMES, platform) ?? (urlsplit(str(or(r.final_url, url))).hostname ?? '').replace(/^www\./, '');
  const b = bridge ?? {};
  const fromB = !hasRead || !ok || b.source === 'bridge-post';
  const c: Card = {
    url, platform, kind, name, kindName: lookup(LINK_KINDS, kind) ?? kind,
    title: or(or(hasRead && ok && r.title, fromB && b.title), ''),
    description: or(or(hasRead && ok && r.description, fromB && b.description), ''),
    author: or(ok && get(or(r.author, {}), 'name'), ''),
    status: hasRead ? r.status : truthy(bridge) ? 'bridge' : 'error', reason: dget(r, 'reason', ''), source: '', transcript: '',
  };
  const src = [truthy(bridge) && (b.source === 'bridge-post' ? 'príspevok z mosta' : 'náhľad z mosta'),
    hasRead && ok && (lookup(LINK_SOURCES, r.source) ?? r.source)].filter(truthy);
  c.source = src.map(str).join(' + ');
  const cap = obj(or(r.captions, {}));
  c.transcript = !['video', 'short', 'reel'].includes(kind) ? ''
    : cap.state === 'listed' ? `Prepis: nečítaný — ${name} má titulky (${list(or(cap.languages, [])).map(str).join(', ')}), ale bez prehliadača ich nevydá.`
      : cap.state === 'read' ? `Prepis z titulkov${truthy(cap.language) ? ` (${str(cap.language)})` : ''}: ${str(dget(cap, 'text', ''))}`
        : 'Prepis: nie je k dispozícii — video samo nikto neprečítal, toto je iba jeho popis.';
  return c;
}

function cardText(c: Card) {
  const head = `[${c.name} · ${c.kindName}${truthy(c.author) ? ` · ${str(c.author)}` : ''}]`;
  if (!['ok', 'partial', 'bridge'].includes(str(c.status)) && !truthy(c.title)) return [`${head} ${str(or(c.reason, 'nedostupné'))}`];
  return [pyStrip(`${head} ${str(c.title)}`), str(c.description), c.transcript, truthy(c.reason) && c.status !== 'ok' ? str(c.reason) : '',
    c.source ? `zdroj: ${c.source}` : ''].filter(Boolean);
}

/** A chat's network; mail lives only in the archive, under ids its importer gives (archive:gmail:..., archive:outlook:...). */
function roomNet(rooms: Rooms, rid: string) {
  const old = /^archive:([a-z]+):/.exec(rid)?.[1]; // archive:gmail:…, archive:messenger:…
  if (old) return old;
  return rooms.rooms.get(rid)?.net ?? '';
}

async function linkRead(mx: Matrix, url: string): Promise<Json> {
  try {
    return obj(await http(LINKS, 'GET', `/_links/resolve?url=${q(url)}`, undefined, mx.token, 30));
  } catch (e) {
    if (!(e instanceof HttpError || e instanceof NetError)) throw e;
    return { status: 'error', reason: `čítačka odkazov neodpovedala (${e.message})`, platform: '', kind: '' };
  }
}

async function mapLimit<T, R>(items: readonly T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    for (let i = next++; i < items.length; i = next++) out[i] = await fn(items[i]!);
  }));
  return out;
}

/** Cards for the links of one message content; the original text and links stay as they are. In mail (gmail, outlook)
 *  only links to a known platform are read; others say how to read them on purpose. */
async function linkCards(mx: Matrix, c: Json, net = '') {
  const fwd = forwardOf(c);
  let links = linksIn(fwd ? fwd[1] : str(dget(c, 'body', '')).replace(QUOTE, ''));
  if (typeof c.external_url === 'string' && !links.some((u) => same(u, c.external_url as string))) links = [...links, c.external_url].slice(0, 3);
  if (!links.length) return [];
  const bridge = fromBridge(c, links);
  const cards: Card[] = [];
  for (const url of links) {
    const read = Object.hasOwn(MAIL_APPS, net) && linkClassify(url)[0] === 'web' ? LINK_HELD : await linkRead(mx, url);
    const card = linkCard(url, bridge.get(url) ?? null, read);
    card.lines = cardText(card);
    cards.push(card);
  }
  return cards;
}

// ------------------------------------------------------------------ messages

/** Whether Weft hides a school notice by Karchi's Settings → EduPage over the bridge's facts (app/src/main/22-view.ts noticeShow), so
 *  agents read EduPage as he sees it and never have to guess what is his. */
async function eduHidden(mx: Matrix) {
  const facts = await mx.account(EDU_FACTS), rules = await mx.account(EDU_RULES);
  const prefs: Json = { arrivals: false, meals: false, ...(await mx.account('sk.karchi.edupage.prefs')) };
  const byPref: Json = { pipnutie: 'arrivals', strava_vydaj: 'meals' };
  const auto = new Map(list(or(facts.subjects, [])).map((s) => [key(get(s, 'id')), get(s, 'mine') !== false]));
  const said = isRecord(rules.subjects) ? rules.subjects : {};
  return (c: Json) => {
    if (c.msgtype !== 'm.notice' || !truthy(c['sk.karchi.edupage'])) return false;
    const kind = or(c['sk.karchi.edupage.kind'], '');
    const rule = or(get(or(get(or(rules.kinds, {}), kind), {}), 'show'), kind === 'substitution' ? 'hidden' : 'inbox');
    if (rule === 'hidden' || (get(byPref, kind) !== undefined && !truthy(get(prefs, get(byPref, kind))))) return true;
    const fact = obj(or(get(or(facts.items, {}), str(c['sk.karchi.edupage'])), {}));
    if (truthy(fact.others) && !truthy(rules.others)) return true;
    const subject = fact.subject;
    if (!truthy(subject)) return false;
    const mine = typeof subject === 'string' && Object.hasOwn(said, subject) ? said[subject] : auto.has(key(subject)) ? auto.get(key(subject)) : true;
    return mine === false;
  };
}

type Msg = Json & { ts: number; text: string };

async function matrixMessages(mx: Matrix, rooms: Rooms, rid: string, limit: number, before: number | null) {
  const flt = pyDumps({ types: MESSAGE_TYPES, lazy_load_members: true }, null);
  const out: Json[] = [];
  const edits = new Map<string, Json>();
  let frm: unknown = null;
  while (out.length < limit) {
    const path = `/rooms/${q(rid)}/messages?dir=b&limit=${Math.min(100, limit * 2)}&filter=${q(flt)}${truthy(frm) ? `&from=${q(str(frm))}` : ''}`;
    const r = obj(await mx.call('GET', path));
    for (const ev of list(r.state ?? [])) {
      const dn = get(or(get(ev, 'content'), {}), 'displayname');
      if (get(ev, 'type') === 'm.room.member' && truthy(dn)) {
        if (!rooms.rooms.has(rid)) rooms.rooms.set(rid, { id: rid, name: '', net: '', bridge: '', members: new Map(), last: null });
        const members = rooms.rooms.get(rid)!.members;
        const who = str(get(ev, 'state_key'));
        if (!members.has(who)) members.set(who, str(dn));
      }
    }
    for (const ev of list(r.chunk ?? []).map(obj)) {
      const c = obj(or(ev.content, {}));
      const rel = obj(or(c['m.relates_to'], {}));
      if (rel.rel_type === 'm.replace') {
        const id = str(rel.event_id);
        if (!edits.has(id)) edits.set(id, obj(or(c['m.new_content'], c)));
        continue;
      }
      if (before && (ev.origin_server_ts as number) >= before) continue;
      out.push(ev);
    }
    frm = r.end;
    if (!truthy(frm) || !truthy(r.chunk)) break;
  }
  const pending: { ev: Json; c: Json; files: LiveFile[] }[] = [];
  const net = roomNet(rooms, rid);
  const hidden = net === 'edupage' ? await eduHidden(mx) : () => false;
  for (const ev of out.slice(0, limit)) {
    const c = obj(or(edits.get(str(ev.event_id)), or(ev.content, {})));
    if (hidden(c) || truthy(c['fi.mau.bridge_state'])) continue;
    pending.push({ ev, c, files: filesOf(c, str(ev.event_id)) });
  }
  const allLinks = mx.links ? await mapLimit(pending, 6, ({ c }) => (truthy(c) ? linkCards(mx, c, net) : Promise.resolve([]))) : pending.map(() => []);
  return pending.map(({ ev, files }, i): Msg => ({
    id: ev.event_id, ts: ev.origin_server_ts as number, sender: rooms.sender(rid, str(ev.sender)), me: ev.sender === mx.user,
    text: [summary(pending[i]!.c), ...files.map((f) => `(weft file ${quoted(f.id)}${files.length > 1 ? `, ${f.name}` : ''}${f.size ? `, ${sizeOf(f.size)}` : ''})`)].filter(Boolean).join('  '),
    ...(files.length ? { files: files.map(({ url: _, ...f }) => f) } : {}), edited: edits.has(str(ev.event_id)), links: allLinks[i]!,
  }));
}

const quoted = (id: string) => (/^[\w-]+$/.test(id) ? id : `'${id}'`);

type LiveFile = { id: string; name: string; mime: string; size: number; url: string };
/** The files a message carries; its id names the first one, id#2 the next (a homework's or an EduPage message's). */
function filesOf(c: Json, id: string): LiveFile[] {
  const one = (x: Json, name: unknown): [unknown, Json, unknown] => [x.url, obj(or(x.info, x)), name];
  const all = [...(truthy(c.url) ? [one(c, or(c.filename, c.body))] : []), ...list(c[EDU_FILES]).map((f) => one(obj(f), get(f, 'name')))];
  return all.filter(([url]) => typeof url === 'string' && url.startsWith('mxc://')).map(([url, info, name], i) => ({
    id: i ? `${id}#${i + 1}` : id, name: str(or(name, 'subor')), mime: str(or(info.mimetype, '')), size: Number(or(info.size, 0)), url: url as string,
  }));
}

/** A file of a live message, by the message's id: looked for in every room when nobody says which (about a second). */
async function liveFile(mx: Matrix, id: string, chat: string | null): Promise<{ name: string; res: Response }> {
  const [eid = '', nth] = id.split('#');
  const all = chat ? [(await openChat(mx, chat, true))[1]] : list(get(await mx.call('GET', '/joined_rooms'), 'joined_rooms')).map(str);
  let ev: Json | null = null;
  for (let i = 0; i < all.length && !ev; i += 50) {
    const found = await Promise.all(all.slice(i, i + 50).map((r) => mx.call('GET', `/rooms/${q(r)}/event/${q(eid)}`).catch((e) => {
      if (e instanceof HttpError) return null;
      throw e;
    })));
    ev = (found.find(Boolean) as Json | undefined) ?? null;
  }
  if (!ev) throw new Fail(`správa ${eid} v živých chatoch nie je (id vypíše weft read CHAT)`);
  const files = filesOf(obj(ev.content), eid);
  const f = files[nth ? Number(nth) - 1 : 0];
  if (!f) throw new Fail(files.length ? `správa má ${files.length} súbory: ${files.map((x) => quoted(x.id)).join(' ')}` : 'správa nemá súbor');
  const [server, media] = f.url.slice(6).split('/');
  const res = await request(`${HS}/_matrix/client/v1/media/download/${q(server ?? '')}/${q(media ?? '')}`, { headers: { Authorization: `Bearer ${mx.token}` } }, 180);
  if (!res.ok) throw new Fail(`súbor ${f.name} sa teraz nedá stiahnuť (homeserver: ${res.status})`);
  return { name: f.name, res };
}

/** A file only the archive has: by its number, or by its message's id when that has one file. */
async function oldFile(mx: Matrix, id: string): Promise<{ name: string; res: Response }> {
  let n = id;
  if (!/^\d+$/.test(id)) {
    const db = new Database(ARCHIVE_DB, { readonly: true });
    const files = (() => {
      try {
        db.run('PRAGMA busy_timeout = 30000');
        return messageFiles(db, [id]).get(id) ?? [];
      } finally {
        db.close();
      }
    })();
    if (files.length !== 1) throw new Fail(files.length ? `správa má ${files.length} súbory: ${files.map((f) => `${f.id} (${f.name})`).join(', ')}` : `súbor „${id}“ nie je (id vypíše weft read CHAT)`);
    n = String(files[0]!.id);
  }
  const res = await request(`${ARCHIVE}/_archive/media/${n}`, { headers: { Authorization: `Bearer ${mx.token}` } }, 180);
  if (!res.ok) {
    const said: Record<number, string> = { 404: `súbor ${n} archív nemá`, 502: `súbor ${n} sa teraz nedá stiahnuť (Discord alebo homeserver neodpovedá)` };
    throw new Fail(said[res.status] ?? `súbor ${n}: ${res.status}`);
  }
  return { name: unquote(/filename\*=UTF-8''([^;]+)/.exec(res.headers.get('Content-Disposition') ?? '')?.[1] ?? ''), res };
}

type Waiting = Wait & { who: string; network: string; rooms: string[]; group?: string };
const cut = (s: string, n: number) => ([...s].length > n ? `${pySlice(s, n - 1)}…` : s);
/** How long ago: 5m, 3h, 2d. */
const ago = (ts: number) => {
  const min = Math.max(0, Math.round((Date.now() - ts) / 60_000));
  return min < 60 ? `${min}m` : min < 48 * 60 ? `${Math.round(min / 60)}h` : `${Math.round(min / 1440)}d`;
};

/** Everyone waiting for Karchi's answer (waiting.ts), those who asked something first, then the newest; and how many more
 *  only thanked, greeted or sent a photo. Live chats only: no mail, school or connectors, none he archived, made low
 *  priority or hid under „Bez odpovede“. */
async function whoWaits(mx: Matrix, rooms: Rooms, days: number, net: string | null, everything: boolean): Promise<[Waiting[], number]> {
  const since = Date.now() - days * 864e5;
  const [rows, hid] = await Promise.all([rooms.listing(true, false, false), mx.account(REPLY_SKIP)]);
  const others = (it: Room) => [...it.members.keys()].filter((u) => u !== mx.user && !BOT.test(u));
  // A bridge says a chat is one-to-one; Teams and Matrix do not, there one other person makes it so.
  const direct = (it: Room) => !it.server_id && others(it).length === 1 && (it.dm === true || it.net === 'teams' || it.net === 'matrix');
  const flt = q(pyDumps({ types: [...MESSAGE_TYPES, 'm.reaction'], lazy_load_members: true }, null));
  const live = rows.filter((r) => !r.readonly && !r.low && !r.archived && r.ts >= since && (!net || r.network.split('+').includes(net))
    && !r.network.split('+').some((x) => READ_ONLY.has(x) || x === 'edupage' || x === 'hermes'));
  const found = await Promise.all(live.map(async (r): Promise<Waiting | null> => {
    const ids = (Array.isArray(r.rooms) ? r.rooms.map(str) : [r.room]).filter((id) => rooms.rooms.has(id));
    const dm = ids.every((id) => direct(rooms.rooms.get(id)!));
    if (dm && ids.every((id) => rooms.rooms.get(id)!.last?.sender === mx.user)) return null;
    const said = (await Promise.all(ids.map((id) => saidIn(mx, rooms, id, dm ? 40 : 100, flt)))).flat().filter((m) => m.me || m.ts >= since);
    const w = waiting(said, dm);
    if (!w || hid[w.room] === w.id) return null;
    return { ...w, who: dm ? r.title : w.sender, network: rooms.rooms.get(w.room)!.net || 'matrix', rooms: ids, ...(dm ? {} : { group: r.title }) };
  }));
  const all = found.filter((w) => w !== null).sort((a, b) => Number(asks(b.kind)) - Number(asks(a.kind)) || b.ts - a.ts);
  const loud = all.filter((w) => !['ack', 'hello', 'file'].includes(w.kind));
  return everything ? [all, 0] : [loud, all.length - loud.length];
}

/** A room's newest messages as the waiting rule takes them. */
async function saidIn(mx: Matrix, rooms: Rooms, rid: string, limit: number, flt: string): Promise<Said[]> {
  const chunk = list(obj(await mx.call('GET', `/rooms/${q(rid)}/messages?dir=b&limit=${limit}&filter=${flt}`)).chunk).map(obj);
  const edits = new Map<string, Json>();
  const liked = new Set<string>();
  const out: Said[] = [], answers = new Map<string, string>();
  for (const ev of chunk) {
    const c = obj(or(ev.content, {})), rel = obj(or(c['m.relates_to'], {}));
    const about = str(rel.event_id);
    if (ev.type === 'm.reaction') {
      if (ev.sender === mx.user) liked.add(about);
    } else if (rel.rel_type === 'm.replace') {
      if (!edits.has(about)) edits.set(about, obj(or(c['m.new_content'], c)));
    } else if (truthy(c) && !truthy(c['fi.mau.bridge_state']) && !BOT.test(str(ev.sender))) {
      const names = list(get(c['m.mentions'], 'user_ids')).includes(mx.user) || str(or(c.formatted_body, '')).includes(`matrix.to/#/${mx.user}`);
      const sender = rooms.sender(rid, str(ev.sender)), me = ev.sender === mx.user;
      if (!me && isBot(sender)) continue;
      out.push({ id: str(ev.event_id), ts: ev.origin_server_ts as number, room: rid, me, sender, text: summary(c), names });
      answers.set(str(ev.event_id), str(get(rel['m.in_reply_to'], 'event_id')));
    }
  }
  const mine = new Set(out.filter((m) => m.me).map((m) => m.id));
  return out.map((m) => ({ ...m, names: m.names || mine.has(answers.get(m.id)!), reacted: liked.has(m.id), ...(edits.has(m.id) ? { text: summary(edits.get(m.id)) } : {}) }));
}

/** The room's last messages as events, oldest first, without edits. */
async function matrixRaw(mx: Matrix, rid: string, limit: number) {
  const flt = pyDumps({ types: MESSAGE_TYPES, lazy_load_members: true }, null);
  const r = obj(await mx.call('GET', `/rooms/${q(rid)}/messages?dir=b&limit=${limit}&filter=${q(flt)}`));
  return list(r.chunk ?? []).map(obj).reverse().filter((ev) => get(or(get(or(ev.content, {}), 'm.relates_to'), {}), 'rel_type') !== 'm.replace');
}

type FileRow = { id: number; name: string; kind: string; mime: string; size: number; here: boolean; w?: number; h?: number; dur?: number };

/** {message id: [{id, name, kind, mime, size}]} of the attachments Weft can download (/_archive/media/{id}). */
function messageFiles(db: Database, ids: unknown[]) {
  const out = new Map<string, FileRow[]>();
  for (let i = 0; i < ids.length; i += 500) {
    const chunk = ids.slice(i, i + 500) as (string | number)[];
    const rows = db.query(`SELECT rowid, message, kind, mime, bytes, original_uri, path, w, h, duration FROM message_media
      WHERE message IN (${chunk.map(() => '?').join(',')}) ORDER BY message, position`).values(...chunk);
    for (const [rowid, msg, kind, mime, size, uri, path, w, h, dur] of rows) {
      const u = String(uri);
      if (truthy(path) || u.startsWith('mxc://') || DISCORD_CDN.test(u)) {
        // here: the file is on asus or the homeserver, so Weft may show it in place (a Discord one waits for a click)
        const k = String(msg);
        if (!out.has(k)) out.set(k, []);
        out.get(k)!.push({
          id: rowid as number, name: mediaName(u, path as string | null), kind: kind as string, mime: mime as string, size: size as number,
          here: truthy(path) || u.startsWith('mxc://'), ...(truthy(w) && truthy(h) ? { w: w as number, h: h as number } : {}), ...(truthy(dur) ? { dur: dur as number } : {}),
        });
      }
    }
  }
  return out;
}

/** Older messages from the archive's SQLite on asus, read-only: never asks a bridge for more history. */
async function archiveMessages(mx: Matrix, rid: string, limit: number, before: number | null, net = ''): Promise<Msg[]> {
  const db = new Database(ARCHIVE_DB, { readonly: true });
  let rows: unknown[][], files: Map<string, FileRow[]>;
  try {
    db.run('PRAGMA busy_timeout = 30000');
    rows = db.query(`SELECT m.id, m.ts, m.sender, m.me, m.body FROM messages m JOIN chats c ON c.id = m.chat
            WHERE COALESCE(c.room,'archive:'||c.id) = ? AND m.ts < ? AND ${HISTORY_VISIBLE}
              AND c.source != 'matrix' AND (c.source != 'messenger-export' OR NOT ${NATIVE_DUPLICATE})
            ORDER BY m.ts DESC, m.id DESC LIMIT ?`).values(rid, before || 2n ** 62n, limit);
    files = messageFiles(db, rows.map((r) => r[0]));
  } finally {
    db.close();
  }
  const allLinks = mx.links ? await mapLimit(rows, 6, ([, , , , b]) => linkCards(mx, { body: b }, net)) : rows.map(() => []);
  return rows.map(([i, ts, s, me, b], idx): Msg => {
    const f = files.get(String(i));
    return {
      id: i, ts: ts as number, sender: truthy(me) ? 'Ja' : (s as string), me: truthy(me), text: withFiles(b as string | null, f ?? []), archive: true,
      ...(f ? { files: f } : {}), links: allLinks[idx]!,
    };
  });
}

/** The rooms of his chat with himself: those a bridge says are his own, and what he merged with them (WhatsApp's does not
 *  say it). A merged one where somebody else wrote is not it: a namesake merged by name. */
async function ownRooms(mx: Matrix, rooms: Rooms) {
  await rooms.load();
  const own = new Set([...rooms.rooms].filter(([, it]) => it.own).map(([rid]) => rid));
  const groups = list((await mx.account(MERGES)).groups ?? []).map((g) => list(get(g, 'rooms')).map(str));
  const joined = groups.filter((g) => g.some((rid) => own.has(rid))).flat().filter((rid) => rooms.rooms.has(rid));
  return { own, all: [...new Set([...own, ...joined])] };
}

/** What he sent himself since `since`, from every conversation of that chat. */
async function sentToSelf(mx: Matrix, since: number): Promise<Sent[]> {
  const rooms = new Rooms(mx);
  const { own, all } = await ownRooms(mx, rooms);
  if (!all.length) throw new Fail('Weft nemá chat, v ktorom si Karchi píše sám so sebou');
  const out: Sent[] = [];
  for (const rid of all) {
    const got = new Map<string, Msg>();
    for (let before: number | null = null; ;) {
      const page: Msg[] = await read(mx, rooms, rid, 200, before);
      const fresh = page.filter((m) => !got.has(str(m.id)));
      for (const m of fresh) got.set(str(m.id), m);
      const oldest = Math.min(...page.map((m) => m.ts));
      if (!fresh.length || oldest < since) break;
      before = oldest + 1; // the photos of an album share one time: that millisecond is read again
    }
    const said = [...got.values()].filter((m) => m.ts >= since);
    if (!own.has(rid) && said.some((m) => !m.me)) {
      mx.note(`weft: ${await rooms.name(rid)} (${short(rid)}) je so sebou spojený, ale píše v ňom aj niekto iný: nečíta sa\n`);
      continue;
    }
    for (const m of said) {
      const files = list(m.files ?? []).map(obj).map((f) => ({ id: str(f.id), name: str(f.name), mime: str(or(f.mime, '')), size: Number(or(f.size, 0)) }));
      out.push({ id: str(m.id), ts: m.ts, me: truthy(m.me), text: m.text, net: roomNet(rooms, rid), files });
    }
  }
  return out;
}

/** The tests in his calendar, for what the AI is told about him. */
async function examsAhead() {
  const p = Bun.spawn([process.execPath, import.meta.path, 'cal', '--days', '45'], { stdin: 'ignore', stdout: 'pipe', stderr: 'ignore', timeout: 60_000 });
  return (await new Response(p.stdout).text()).split('\n').filter((l) => l.includes('[Testy]')).map((l) => l.replace(/\s+uid=.*/, '').trim()).join('\n');
}
const proxy = () => ({ baseURL: env('ANTHROPIC_BASE_URL', process.env.CLIPROXY_URL ?? ''), authToken: env('ANTHROPIC_AUTH_TOKEN', process.env.CLIPROXY_API_KEY ?? '') });
const knownNow = (answers: Answers) => knownOf(join(SELFINBOX, 'kontext'), env('ADVICE_HOSTS', 'asus x270 dell e540 hp').split(' '), env('ADVICE_SELF', 'asus'), examsAhead, answers);

/** Goes on until stopped: once something new is in his own chat (or a failed one is due), it is made ready and answered. */
async function watchSelf(mx: Matrix, store: Store, run: (each: () => Promise<void>) => Promise<unknown>) {
  const answers = new Answers(SELFINBOX), dir = join(SELFINBOX, 'kontext');
  const claude = env('CLAUDE_BIN', join(homedir(), '.local', 'bin', 'claude'));
  const { baseURL, authToken } = proxy();
  const { asker, Cost, truthOf } = await import('./truth.ts'); // only here: every other command starts without the SDK
  const ask = asker(new Cost(), { baseURL, authToken });
  const each = () => advise({
    items: () => store.items, answers, from: ADVICE_FROM, perDay: ADVICE_A_DAY, note: mx.note,
    known: () => knownNow(answers),
    check: (x) => truthOf(ask, { url: x.link, author: x.author, date: x.date.slice(0, 10), text: [x.text, x.speech, x.images].filter(Boolean).join('\n') }, null),
    mayGo: (words) => judgeHere(ADVICE_LLM, words),
    ask: (prompt) => askClaude(prompt, { cwd: dir, claude, env: { HOME: homedir(), PATH: str(process.env.PATH), ANTHROPIC_BASE_URL: baseURL, ANTHROPIC_AUTH_TOKEN: authToken } }),
    buy: (b, x, verdict) => void addThing(SHOPPING, b, x, verdict),
    tell: () => mx.putAccount(ADVICE, { at: Date.now() }),
  });
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  let rooms: string[] = [], asked = 0, seen = '', pending = true;
  for (;;) {
    try {
      const now = Date.now();
      if (now - asked > 3600_000) { // a chat merged with it meanwhile
        rooms = (await ownRooms(mx, new Rooms(mx))).all;
        asked = now;
      }
      const newest = await Promise.all(rooms.map(async (rid) => obj(list(obj(await mx.call('GET', `/rooms/${q(rid)}/messages?dir=b&limit=1`)).chunk)[0])));
      const mark = newest.map((ev) => str(ev.event_id)).join();
      if (mark !== seen) pending = true;
      seen = mark;
      // His last words may belong to the post before them: they are let settle for a minute, as collect does.
      const settled = newest.every((ev) => now - Number(ev.origin_server_ts ?? 0) > 65_000);
      newDay(answers, now);
      if ((pending && settled) || store.items.some((x) => due(x, now))) {
        await run(each);
        pending = false;
      }
      await each();
    } catch (e) {
      mx.note(`weft: ${e instanceof Error ? e.message : String(e)}\n`);
      await Bun.sleep(60_000);
    }
    await Bun.sleep(15_000);
  }
}

const FILE_LABELS: Record<string, string> = { image: 'Fotka', video: 'Video', audio: 'Zvuková správa', file: 'Súbor' };

/** An old message's text with each attachment line naming the id `weft file` downloads it by. */
function withFiles(text: string | null, files: FileRow[]) {
  const lines = text ? text.split('\n') : [];
  for (const f of files) {
    const tag = `  (weft file ${f.id}${truthy(f.size) ? `, ${sizeOf(f.size)}` : ''})`;
    const label = `[${lookup(FILE_LABELS, f.kind) ?? 'Súbor'}]`;
    // "[Súbor] name" from Discord, a bare "[Fotka]" from an export: either line becomes the file's.
    let at = lines.findIndex((line) => line.startsWith('[') && line.endsWith(`] ${f.name}`));
    if (at < 0) at = lines.findIndex((line) => pyStrip(line) === label);
    if (at < 0) lines.push(`${label} ${f.name}${tag}`);
    else lines[at] = `${label} ${f.name}${tag}`;
  }
  return lines.join('\n');
}

async function read(mx: Matrix, rooms: Rooms, rid: string, limit: number, before: number | null) {
  let msgs: Msg[] = rid.startsWith('archive:') ? [] : await matrixMessages(mx, rooms, rid, limit, before);
  if (msgs.length < limit) {
    const oldest = msgs.length ? Math.min(...msgs.map((m) => m.ts)) : before;
    const seen = new Set(msgs.map((m) => `${Math.floor(m.ts / 1000)}\u0000${m.text}`));
    const older = await archiveMessages(mx, rid, limit - msgs.length, oldest, roomNet(rooms, rid));
    msgs = [...msgs, ...older.filter((m) => !seen.has(`${Math.floor(m.ts / 1000)}\u0000${m.text}`))];
  }
  return msgs.sort((a, b) => a.ts - b.ts);
}

export async function search(mx: Matrix, rooms: Rooms, text: string, limit: number, room: string | null, net: string | null = null) {
  const only = room ? [room] : net ? [...rooms.rooms.values()].filter((it) => it.net === net).map((it) => it.id) : null;
  type Hit = Json & { room: string; ts: number; text: string; content?: Json };
  const body = { search_categories: { room_events: { search_term: text, order_by: 'recent', filter: { types: MESSAGE_TYPES, ...(only ? { rooms: only } : {}), limit } } } };
  let hsFatal: unknown = null, hsNote = '', archFatal: unknown = null, archNote = '';
  const [hsRes, archRes] = await Promise.all([
    // A chat only the archive has is no room of the homeserver, which refuses the whole search for it.
    room?.startsWith('archive:') ? [] as unknown[] : mx.call('POST', '/search', body, 60)
      .then((res) => list(get(obj(get(obj(res).search_categories, 'room_events')), 'results') ?? []))
      .catch((e) => {
        if (e instanceof HttpError) { hsNote = `weft: homeserver search: ${e.message}\n`; return [] as unknown[]; }
        hsFatal = e; return [] as unknown[];
      }),
    http(ARCHIVE, 'GET', `/_archive/search?q=${q(text)}&limit=${net ? 500 : limit}${room ? `&room=${q(room)}` : ''}`, undefined, mx.token, 60)
      .then((r) => list(get(r, 'results') ?? []).map(obj))
      .catch((e) => {
        if (e instanceof HttpError || e instanceof NetError) { archNote = `weft: archive search: ${e.message}\n`; return [] as Json[]; }
        archFatal = e; return [] as Json[];
      }),
    rooms.loadNames(),
  ]);
  if (hsFatal) throw hsFatal;
  if (hsNote) mx.note(hsNote);
  if (archFatal) throw archFatal;
  if (archNote) mx.note(archNote);
  if (!room && !net) {
    const rids = [...hsRes.map((hit) => str(obj(get(hit, 'result')).room_id)), ...archRes.map((m) => str(m.room))];
    await rooms.loadSome(rids);
  }
  const out: Hit[] = [];
  let hidden: ((c: Json) => boolean) | null = null;
  for (const hit of hsRes) {
    const ev = obj(get(hit, 'result'));
    const rid = str(ev.room_id);
    const content = obj(or(ev.content, {}));
    if (roomNet(rooms, rid) === 'edupage' || (rooms.loadFailed(rid) && truthy(content['sk.karchi.edupage']))) {
      hidden ??= await eduHidden(mx);
      if (hidden(content)) continue;
    }
    out.push({ room: rid, ts: ev.origin_server_ts as number, sender: rooms.sender(rid, str(ev.sender)), text: summary(ev.content), content });
  }
  for (const m of archRes) {
    if (room ? m.room !== room : net && roomNet(rooms, str(m.room)) !== net) continue;
    out.push({ room: str(m.room), ts: m.ts as number, sender: truthy(m.me) ? 'Ja' : str(m.sender), text: m.body as string, archive: true, content: { body: m.body } });
  }
  const seen = new Set<string>();
  const uniq: Hit[] = [];
  for (const m of [...out].sort((a, b) => b.ts - a.ts)) {
    const k = JSON.stringify([m.room, Math.floor(m.ts / 1000), m.text]);
    if (seen.has(k) || (await rooms.off(m.room))) continue;
    seen.add(k);
    m.chat = await rooms.name(m.room);
    uniq.push(m);
  }
  const shown = uniq.slice(0, limit);
  const allLinks = mx.links ? await mapLimit(shown, 6, (m) => linkCards(mx, m.content ?? {}, roomNet(rooms, m.room))) : shown.map(() => []);
  for (let i = 0; i < shown.length; i++) {
    delete shown[i]!.content;
    shown[i]!.links = allLinks[i]!;
  }
  return shown;
}

// ------------------------------------------------------------------ people

/** People of the map Weft shows on Ctrl+M (server/people) with Karchi's corrections, whose name, group, town or note has
 *  a word starting with each word of `text`; those he wrote with last come first. */
export function whom(map: Json, edits: Json, text: string) {
  const names = new Map<string, string>();
  for (const b of list(map.branches ?? []).map(obj)) {
    names.set(str(b.id), str(b.name));
    for (const s of list(b.subs ?? []).map(obj)) names.set(`${str(b.id)}/${str(s.id)}`, str(s.name));
  }
  const parts = (s: string) => fold(s).match(/[\p{L}\p{N}]+/gu) ?? [];
  const asked = parts(text);
  return list(map.people ?? []).map(obj).flatMap((p0) => {
    const fix = obj(edits[str(p0.id)] ?? {});
    const p: Json = { ...p0, ...fix };
    if (p.hide) return [];
    const strings = (v: unknown) => list(v ?? []).map(str);
    const name = str(p.name), was = new Set(strings(p.was)), rooms = strings(p.rooms);
    const alias = [...new Set([str(p0.name), ...strings(p.alias)])].filter((x) => x !== name);
    const groups = strings(p.b).map((ref) => `${names.get(ref) ?? ref}${was.has(ref) ? ' (predtým)' : ''}`);
    const place = str(p.place ?? ''), note = str(p.note ?? '');
    const words = parts([name, ...alias, ...groups, ...strings(p.b).map((ref) => names.get(ref.split('/')[0]!) ?? ''), place, str(p.rel ?? ''), note].join(' '));
    if (!asked.every((w) => words.some((x) => x.startsWith(w)))) return [];
    return [{ name, alias, place, groups, note, last: p.last === undefined ? null : str(p.last), messages: Number(p.n ?? 0), room: rooms[0] ?? null }];
  }).sort((a, b) => (b.last ?? '').localeCompare(a.last ?? '') || b.messages - a.messages);
}

// ------------------------------------------------------------------ calendar

async function calDoc(mx: Matrix) {
  const r = obj(await http(CALENDAR, 'GET', '/_calendar/doc', undefined, mx.token));
  if (!truthy(r.doc)) throw new Fail('kalendár je zatiaľ prázdny (kalendár sa pridá vo Wefte: Nastavenia → Kalendár)');
  return obj(r.doc);
}

async function calOps(mx: Matrix, ops: unknown[]) {
  try {
    return await http(CALENDAR, 'POST', '/_calendar/ops', { ops }, mx.token);
  } catch (e) {
    if (e instanceof HttpError) throw new Fail(`kalendár odmietol zmenu: ${str(or(e.body.error, e.message))}`);
    throw e;
  }
}

/** '2026-11-12' (a whole day) or '2026-11-12 14:00' / 'T14:00', local time -> [time, allDay]. */
export function parseWhen(s: string): [Zoned, boolean] {
  const t = pyStrip(s).replaceAll('T', ' ');
  const m = /^(\d{4})-(\d\d)-(\d\d)(?: (\d\d):(\d\d)(?::(\d\d))?)?$/.exec(t);
  try {
    if (!m) throw new Error('not a time');
    isoMs(t); // a day or an hour that does not exist
  } catch {
    throw new Fail(`nerozumiem času „${t}“: píš 2026-11-12 alebo 2026-11-12 14:00`);
  }
  const [year = 0, month = 0, day = 0, hour = 0, minute = 0, second = 0] = m.slice(1).map((x) => Number(x ?? 0));
  return [z.local(year, month, day, hour, minute, second), t.length === 10];
}

export const iso = (d: Zoned) => z.strftime(z.toUtc(d), '%Y-%m-%dT%H:%M:%S.000Z');

/** An event's time; one without an offset is Karchi's local time. */
function fromIso(s: unknown): Zoned {
  const at = str(s).length === 10 ? `${str(s)}T00:00` : str(s);
  return z.fromUtc(/(Z|[+-]\d\d:?\d\d)$/.test(at) ? isoMs(at) : z.utcOf({ wall: isoMs(`${at}Z`), fold: 0, utc: false }));
}

function findCal(doc: Json, name: string | null) {
  const cals = list(doc.calendars).map(obj);
  if (!name) return cals.find((c) => !str(c.id).startsWith('lifeos-')) ?? cals[0]!;
  let hits = cals.filter((c) => c.id === name);
  if (!hits.length) hits = cals.filter((c) => fold(c.name ?? '').includes(fold(name)));
  if (hits.length !== 1) throw new Fail(`kalendár „${name}“: ${hits.length ? 'viac' : 'žiadny'}. Sú: ${cals.map((c) => str(c.name ?? c.id)).join(', ')}`);
  return hits[0]!;
}

const WD = ['MO', 'TU', 'WE', 'TH', 'FR', 'SA', 'SU'];
const DAY = z.DAY;
/** Monday 0 … Sunday 6 of a day number (days since 1970-01-01, a Thursday). */
const weekday = (day: number) => (((day + 3) % 7) + 7) % 7;
const dayNumber = (y: number, m: number, d: number) => Math.floor(z.wallMs(y, m, d) / DAY);

const asList = (v: unknown): unknown[] => (Array.isArray(v) ? v : v === null || v === undefined || v === '' ? [] : str(v).split(','));
const ints = (v: unknown) => asList(v).map((x) => pyStrip(str(x))).filter((x) => /^-?\p{Nd}+$/u.test(x)).map(pyInt);
const weekdays = (v: unknown) => asList(v).map((x) => pyStrip(str(x)).toUpperCase()).filter(Boolean);
/** int() of a JSON value. */
const intOf = (v: unknown) => (typeof v === 'number' ? Math.trunc(v) : typeof v === 'boolean' ? Number(v) : pyInt(str(v)));

/** UNTIL as iCalendar writes it; a bare date means the whole of that local day. */
function parseUntil(v: unknown): Zoned | null {
  const m = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})(Z)?)?$/.exec(str(or(v, '')));
  if (!m) return null;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  if (mo < 1 || mo > 12 || d < 1 || d > new Date(Date.UTC(y, mo, 0)).getUTCDate()) throw new Error('day is out of range for month');
  if (m[4] === undefined) return z.local(y, mo, d, 23, 59, 59, 999);
  const [h, mi, s] = [Number(m[4]), Number(m[5]), Number(m[6])];
  if (h > 23 || mi > 59 || s > 59) throw new Error('hour must be in 0..23');
  return m[7] ? z.inUtc(z.wallMs(y, mo, d, h, mi, s)) : z.local(y, mo, d, h, mi, s);
}

function monthDays(y: number, m: number, first: Zoned, byday: string[], bymd: number[]) {
  const size = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const md = bymd.map((n) => (n < 0 ? size + 1 + n : n));
  let dates: number[];
  if (byday.length) {
    dates = [];
    for (const t of byday) {
      const mt = /^(-?\d+)?(MO|TU|WE|TH|FR|SA|SU)$/.exec(t);
      if (!mt) continue;
      const days: number[] = [];
      for (let d = 1; d <= size; d++) if (weekday(dayNumber(y, m, d)) === WD.indexOf(mt[2]!)) days.push(d);
      if (!mt[1]) dates.push(...days);
      else {
        const k = Number(mt[1]);
        const i = k > 0 ? k - 1 : days.length + k;
        if (i >= 0 && i < days.length) dates.push(days[i]!);
      }
    }
    if (md.length) dates = dates.filter((d) => md.includes(d));
  } else dates = md.length ? md : [z.fields(first).day];
  return [...new Set(dates.filter((d) => d >= 1 && d <= size))].sort((a, b) => a - b);
}

function setpos(rule: Json, dates: number[]) {
  const pos = ints(rule.BYSETPOS);
  if (!pos.length) return dates;
  return [...new Set(pos.filter((p) => p && Math.abs(p) <= dates.length).map((p) => (p > 0 ? dates[p - 1]! : dates[dates.length + p]!)))].sort((a, b) => a - b);
}

/** The event's [start, end] overlapping [lo, hi): the same reading of the rule as Weft (app/src/calendar.ts) and Kalendarix
 *  2: FREQ, INTERVAL, COUNT, UNTIL, BYDAY (2TU, -1FR), BYMONTHDAY, BYMONTH, BYSETPOS, EXDATE days. */
export function occurrences(ev: Json, lo: Zoned, hi: Zoned): [Zoned, Zoned][] {
  const start = fromIso(ev.start);
  const end = truthy(ev.end) ? fromIso(ev.end) : start;
  const length = Math.max(z.diffMs(end, start), 0);
  const allDay = truthy(ev.allDay);
  const last = length ? z.fromUtc(z.utcOf(start) + length - 1) : start;
  const span = Math.max(1, z.dayOf(last) - z.dayOf(start) + 1);
  const endOf = (s: Zoned): Zoned => (allDay ? { wall: (z.dayOf(s) + span) * DAY, fold: 0, utc: false } : z.fromUtc(z.utcOf(s) + length));
  const overlaps = (s: Zoned, e: Zoned) => (z.cmp(e, s) > 0 ? z.cmp(s, hi) < 0 && z.cmp(e, lo) > 0 : z.cmp(lo, s) <= 0 && z.cmp(s, hi) < 0);
  const rule = truthy(ev.rrule) ? obj(ev.rrule) : null;
  if (!rule || !truthy(rule.FREQ)) {
    const e = endOf(start);
    return overlaps(start, e) ? [[start, e]] : [];
  }
  const freq = rule.FREQ;
  const interval = Math.max(1, intOf(or(rule.INTERVAL, 1)));
  const until = truthy(rule.UNTIL) ? parseUntil(rule.UNTIL) : null;
  const count = truthy(rule.COUNT) ? intOf(rule.COUNT) : null;
  const skip = new Set(list(or(ev.exdates, [])).filter((x) => typeof x === 'string' && x).map((x) => z.dayOf(fromIso(x))));
  const byday = weekdays(rule.BYDAY), bymd = ints(rule.BYMONTHDAY);
  const bymonth = [...new Set(ints(rule.BYMONTH).filter((m) => m >= 1 && m <= 12))].sort((a, b) => a - b);
  const allowed = [...new Set(byday.map((t) => [...t].slice(-2).join('')).filter((t) => WD.includes(t)).map((t) => WD.indexOf(t)))].sort((a, b) => a - b);
  const sf = z.fields(start);
  const wallOfDay = start.wall - z.dayOf(start) * DAY;
  const startDay = z.dayOf(start);

  const dates = (n: number): number[] | null => {
    if (freq === 'DAILY') {
      const d = startDay + n * interval;
      return !allowed.length || allowed.includes(weekday(d)) ? [d] : [];
    }
    if (freq === 'WEEKLY') {
      const d = startDay + n * interval * 7;
      const monday = d - weekday(d);
      return allowed.length ? allowed.map((i) => monday + i) : [d];
    }
    if (freq === 'MONTHLY') {
      const m0 = sf.month - 1 + n * interval;
      const y = sf.year + Math.floor(m0 / 12), m = (((m0 % 12) + 12) % 12) + 1;
      return setpos(rule, monthDays(y, m, start, byday, bymd)).map((d) => dayNumber(y, m, d));
    }
    if (freq === 'YEARLY') {
      const y = sf.year + n * interval;
      const out: number[] = [];
      for (const m of bymonth.length ? bymonth : [sf.month]) for (const d of monthDays(y, m, start, byday, bymd)) out.push(dayNumber(y, m, d));
      return setpos(rule, out);
    }
    return null;
  };

  // A long series without COUNT starts a little before the window instead of at its first day.
  const longest = lookup({ DAILY: 1, WEEKLY: 7, MONTHLY: 31, YEARLY: 366 }, freq) ?? 1;
  const gap = Math.floor(z.diffMs(z.addMs(lo, -length), start) / DAY);
  const n0 = truthy(count) || gap <= 0 ? 0 : Math.max(0, Math.floor(gap / (longest * interval)) - 2);
  const out: [Zoned, Zoned][] = [];
  let produced = 0;
  for (let n = n0; n < n0 + 20000; n++) {
    const ds = dates(n);
    if (ds === null) break;
    for (const d of ds) {
      const s: Zoned = { wall: d * DAY + wallOfDay, fold: start.fold, utc: false };
      if (z.cmp(s, start) < 0) continue;
      if ((count !== null && produced >= count) || (until !== null && z.cmp(s, until) > 0) || z.cmp(s, hi) >= 0) return out;
      produced++;
      if (!skip.has(d)) {
        const e = endOf(s);
        if (overlaps(s, e)) out.push([s, e]);
      }
    }
  }
  return out;
}

const REPEATS: Record<string, string | null> = {
  nie: null, none: null, denne: 'DAILY', daily: 'DAILY', pracovne: 'WORKDAYS', workdays: 'WORKDAYS',
  tyzdenne: 'WEEKLY', weekly: 'WEEKLY', mesacne: 'MONTHLY', monthly: 'MONTHLY', rocne: 'YEARLY', yearly: 'YEARLY',
};
const DAY_NAMES: Record<string, string> = { po: 'MO', ut: 'TU', st: 'WE', št: 'TH', stv: 'TH', pi: 'FR', so: 'SA', ne: 'SU', ...Object.fromEntries(WD.map((d) => [d.toLowerCase(), d])) };

/** The rrule asked for by --repeat/--every/--days/--count/--until (Weft's editor writes the same). */
export function ruleFrom(a: Parsed, old: unknown = null): unknown {
  const every = a.every as number | null, days = a.days as string | null, count = a.count as number | null, until = a.until as string | null;
  const repeat = a.repeat as string | null;
  if (repeat === null && [every, days, count, until].every((x) => x === null)) return old;
  let rule: Json;
  if (repeat !== null) {
    if (!Object.hasOwn(REPEATS, fold(repeat))) throw new Fail(`--repeat: ${repeat}? Píš nie, denne, pracovne, tyzdenne, mesacne alebo rocne`);
    const kind = REPEATS[fold(repeat)];
    if (kind === null) return null;
    rule = kind === 'WORKDAYS' ? { FREQ: 'DAILY', INTERVAL: 1, BYDAY: WD.slice(0, 5) } : { FREQ: kind, INTERVAL: 1 };
  } else if (truthy(old)) rule = { ...obj(old) };
  else throw new Fail('--every/--days/--count/--until patria k --repeat');
  if (every !== null) rule.INTERVAL = Math.max(1, every);
  if (days !== null) {
    const out: string[] = [];
    for (const t of days.split(',')) {
      const m = new RegExp(`^(-?\\p{Nd})?[${PY_SPACE}]*([^${PY_SPACE}]+)$`, 'u').exec(pyStrip(t).toLowerCase());
      const code = m && (lookup(DAY_NAMES, m[2]) ?? lookup(DAY_NAMES, fold(m[2]!)));
      if (!code) throw new Fail(`--days: deň „${pyStrip(t)}“? Píš po,ut,st,št,pi,so,ne (mesačne aj 2ut, -1pi)`);
      out.push((m![1] ?? '') + code);
    }
    rule.BYDAY = out;
  }
  if (count !== null || until !== null) delete rule.COUNT, delete rule.UNTIL;
  if (count !== null) rule.COUNT = Math.max(1, count);
  if (until !== null) {
    const day = parseWhen(until)[0];
    const f = z.fields(day);
    rule.UNTIL = z.strftime(z.toUtc(z.local(f.year, f.month, f.day, 23, 59, 59, f.ms, day.fold)), '%Y%m%dT%H%M%SZ');
  }
  return rule;
}

export function alarmFrom(v: string | null): number | string | null {
  if (v === null) return null;
  if (['nie', 'none', ''].includes(fold(v))) return '';
  if (!/^[\p{Nd}²³¹⁰⁴-⁹₀-₉]+$/u.test(v)) throw new Fail('--alarm: minúty pred začiatkom (15, 60, 1440) alebo nie');
  return pyInt(v);
}

// ------------------------------------------------------------------ output

function when(ts: number) {
  const d = z.fromUtc(ts);
  return z.strftime(d, z.dayOf(d) === z.dayOf(z.now()) ? '%H:%M' : '%d.%m.%Y %H:%M');
}

async function textArg(words: string[]) {
  const text = words.length === 1 && words[0] === '-' ? await Bun.stdin.text() : words.join(' ');
  if (!pyStrip(text)) throw new Fail('prázdny text');
  return pyStrip(text);
}

/** f"{n / 2**20:.1f} MB" or f"{max(1, round(n / 1024))} kB", rounding half to even as Python does. */
export function sizeOf(n: number) {
  if (n >= 2 ** 20) {
    const t = BigInt(n) * 10n, d = 2n ** 20n;
    let qn = t / d;
    const r = t % d;
    if (r * 2n > d || (r * 2n === d && qn % 2n === 1n)) qn++;
    return `${qn / 10n}.${qn % 10n} MB`;
  }
  let k = Math.floor(n / 1024);
  const r = n % 1024;
  if (r > 512 || (r === 512 && k % 2 === 1)) k++;
  return `${Math.max(1, k)} kB`;
}

/** The files to send, read before anything goes out, so a missing or too big one stops the whole message. */
function filesArg(paths: string[] | null, limit = MAX_FILE): Upload[] {
  const out: Upload[] = [];
  for (const path of paths ?? []) {
    let isFile = false;
    try {
      isFile = statSync(path).isFile();
    } catch {
      isFile = false;
    }
    if (!isFile) throw new Fail(`súbor ${path} neexistuje`);
    const size = statSync(path).size;
    const name = basename(path);
    if (size > limit) throw new Fail(`${name} má ${sizeOf(size)}, viac ako ${Math.floor(limit / 2 ** 20)} MB`);
    out.push({ name, mimetype: guessType(name) ?? 'application/octet-stream', size, data: new Uint8Array(readFileSync(path)) });
  }
  return out;
}

type Login = Json & { id: string; app: string };

/** Mail logins that can send, each with its app (gmail, outlook); Fail when there is none. */
async function mailAccounts(mx: Matrix): Promise<Login[]> {
  const accounts: Login[] = [], down: string[] = [];
  for (const app of Object.keys(MAIL_APPS)) { // one mail bridge down must not stop mail from the other
    try {
      const logins = list(or(obj(await mx.bridge(app, 'GET', '/whoami')).logins, []));
      for (const l of logins) {
        if (!isRecord(l) || typeof l.id !== 'string' || !l.id || !(l.name === null || l.name === undefined || typeof l.name === 'string')) continue;
        if (isRecord(l.state) && l.state.state_event === 'BAD_CREDENTIALS') continue;
        accounts.push({ ...l, app } as Login);
      }
    } catch {
      down.push(MAIL_APPS[app]![0]); // down, or an answer that is not a bridge's
    }
  }
  if (!accounts.length) throw new Fail(down.length ? `${down.join(' ani ')} teraz neodpovedá` : 'vo Wefte nie je pripojený žiadny Gmail ani Outlook');
  return accounts;
}

/** One line of at most `n` characters. */
const line = (s: string, n: number) => cut(s.replace(/\s+/g, ' ').trim(), n);
/** An agent's draft in sk.karchi.drafts; Weft puts it on top of the chat's stash (room "mail:new": a new
 *  mail in „Odložené“) with `by`, who wrote it. `mail`: {to, subject, from: "<app>:<login>", cc?}, what the mail form opens with. */
async function putDraft(mx: Matrix, room: string, text: string, files: Upload[], by: string | null | undefined, mail: Json | null = null) {
  const item: Json = { id: crypto.randomUUID(), room, body: text, at: Date.now(), by: line(by ?? '', 40) || process.env.WEFT_BY || 'agent' };
  if (mail) item.mail = mail;
  if (files.length) {
    const up: Json[] = [];
    for (const f of files) up.push({ url: await mx.upload(f), name: f.name, mimetype: f.mimetype, size: f.size });
    item.files = up;
  }
  await mx.putAccount(DRAFTS, { items: [...(await draftsLeft(mx)), item] });
  return item;
}

/** Whom a new EduPage message can go to: /weft/contacts on the Go bridge (Weft's mode), /contacts on the Python one. */
async function eduContacts(mx: Matrix) {
  try {
    return obj(await mx.bridge('edupage', 'GET', '/weft/contacts'));
  } catch (e) {
    if (!(e instanceof HttpError) || e.status !== 404 || obj(e.body).errcode === 'M_NOT_FOUND') throw e;
    return obj(await mx.bridge('edupage', 'GET', '/contacts'));
  }
}

/** The one item whose label is `text` or contains it; otherwise the candidates. */
function pick<T>(items: T[], text: string, what: string, label: (x: T) => string): T {
  const want = fold(text);
  const exact = items.filter((i) => fold(label(i)) === want);
  const hits = exact.length ? exact : items.filter((i) => fold(label(i)).includes(want));
  if (hits.length === 1) return hits[0]!;
  if (!hits.length) throw new Fail(`žiadny ${what} sa nevolá „${text}“`);
  throw new Fail(`„${text}“ sedí na viac (${hits.length}), spresni:\n${hits.slice(0, 20).map((i) => `  ${label(i)}`).join('\n')}`);
}

/** The Discord bridge has no threads: a reply to a message from one would go to the whole channel, and so may a reply
 *  to a deleted one (no content left to tell). */
function discordReplyOk(ev: Json) {
  const content = obj(or(ev.content, {}));
  if (get(content['m.relates_to'] ?? {}, 'rel_type') === 'm.thread') {
    throw new Fail('správa je z vlákna na Discorde: odpoveď by odišla do celého kanála, odpovedz v appke Discord');
  }
  if (!truthy(content) || Object.hasOwn(obj(or(ev.unsigned, {})), 'redacted_because')) {
    throw new Fail('správa je zmazaná: odpoveď na ňu by mohla odísť do celého kanála, napíš bez --reply');
  }
}

async function messageOf(mx: Matrix, rid: string, eid: string) {
  try {
    return obj(await mx.call('GET', `/rooms/${q(rid)}/event/${q(eid)}`));
  } catch (e) {
    if (e instanceof HttpError && (e.status === 400 || e.status === 404)) throw new Fail(`správa ${eid} v tomto chate nie je (id daj z weft --json read)`);
    throw e;
  }
}

function parser() {
  const p = new Parser('weft', { description: DOC, epilog: EPILOG });
  p.flag('--json', { help: 'JSON instead of lines' });
  let s = p.command('waiting');
  s.option('--net').option('--days', { type: 'int', default: 14 }).option('-n', { type: 'int', default: 20 });
  s.flag('--all', { help: 'also those whose last word was only thanks, a greeting or a photo' });
  s = p.command('chats');
  s.positional('text', { nargs: '?' }).flag('--unread').option('--net').option('-n', { type: 'int', default: 30 }).flag('--all', { help: 'also low and archived' });
  s = p.command('read');
  s.positional('chat').option('-n', { type: 'int', default: 30 }).option('--before', { type: 'int', help: 'ms timestamp' });
  s.flag('--no-links', { help: 'skip what shared links point to' });
  s = p.command('search');
  s.positional('text', { nargs: '+' }).option('--chat').option('--net').option('-n', { type: 'int', default: 30 });
  s.flag('--no-links', { help: 'skip what shared links point to' });
  s = p.command('people');
  s.positional('text', { nargs: '*' }).option('-n', { type: 'int', default: 30 });
  p.command('file', "a message's attachment, to standard output").positional('id').option('--chat', { help: 'where the message is, when known' });
  p.command('link', "what one link points to (also a mail's link that is not read by itself)").positional('url');
  s = p.command('selfinbox', 'what he sent to his own chat since the last run, made ready to read');
  s.option('--days', { type: 'int' }).flag('--retry', { help: 'what failed is tried again at once' }).flag('--show', { help: 'print the prepared lines, prepare nothing' });
  s.flag('--watch', { help: 'goes on by itself, with an answer of the AI under each new thing' }).option('--list', { metavar: 'FILE', help: "answers of a finished list (its numbers' sources in --sources) under his older messages" }).option('--sources', { metavar: 'JSON' });
  s.flag('--kinds', { help: 'gives answers without a kind one' });
  s = p.command('pick', 'the daily choice of his feed');
  s.flag('--due', { help: "the timer's: only when it is on and today has none" }).flag('--again', { help: "makes today's once more from what was collected" });
  s.flag('--show', { help: 'prints a day, makes none' }).flag('--all', { help: 'with what was dropped' }).option('--day', { metavar: 'YYYY-MM-DD' });
  s = p.command('send');
  s.positional('chat').positional('text', { nargs: '*' }).flag('--yes');
  s.option('--file', { action: 'append', metavar: 'PATH' }).option('--reply', { metavar: 'ID' }).option('--to', { metavar: 'TEACHER' });
  s = p.command('mail');
  s.positional('to').positional('text', { nargs: '*' }).flag('--yes');
  s.option('--subject', { default: '' }).option('--cc', { default: '' }).option('--from', { dest: 'frm', metavar: 'ACCOUNT' });
  s.option('--file', { action: 'append', metavar: 'PATH' });
  s = p.command('meet');
  s.positional('title', { nargs: '+' }).option('--start', { required: true }).option('--end');
  s.option('--minutes', { type: 'int', default: 30 }).option('--with', { dest: 'who', action: 'append', default: [], metavar: 'WHO' });
  s.flag('--no-link').flag('--yes');
  p.command('ms-consent');
  p.command('mcp', 'an MCP server on standard input and output: reads and drafts, never sends');
  s = p.command('draft');
  s.positional('chat', { nargs: '?' }).positional('text', { nargs: '*' }).option('--file', { action: 'append', metavar: 'PATH' });
  s.option('--mail', { metavar: 'TO' }).option('--subject', { default: '' }).option('--cc', { default: '' }).option('--from', { dest: 'frm', metavar: 'ACCOUNT' });
  s.option('--by', { metavar: 'NAME' });
  s = p.command('relay');
  s.positional('chat').option('--to', { required: true, metavar: 'FRIEND' });
  s.option('--note', { default: '' }).option('--from', { dest: 'frm', metavar: 'ID' }).option('--days', { type: 'float', default: 7 });
  s.flag('--draft').flag('--show-name');
  p.command('relays').option('--cancel', { metavar: 'ID' });
  p.command('drafts').option('--clear', { metavar: 'CHAT' });
  p.command('cals');
  p.command('cal').option('--from', { dest: 'frm' }).option('--days', { type: 'int', default: 7 }).option('--cal');
  const repeatArgs = (x: Parser) => x.option('--repeat').option('--every', { type: 'int' }).option('--days').option('--count', { type: 'int' }).option('--until').option('--alarm');
  s = p.command('cal-add');
  s.positional('title', { nargs: '+' }).option('--start', { required: true }).option('--end');
  s.option('--minutes', { type: 'int' }).option('--cal').option('--location', { default: '' }).option('--notes', { default: '' });
  repeatArgs(s);
  s = p.command('cal-edit');
  s.positional('uid').option('--title').option('--start').option('--end').option('--location').option('--notes').option('--cal');
  repeatArgs(s);
  p.command('cal-del').positional('uid').option('--on');
  return p;
}

/** JSON for a script: a list one item a line, everything else on one, so an agent that prints it reads no indentation. */
const dumps = (o: unknown) => (Array.isArray(o) && o.length ? `[\n${o.map((x) => pyDumps(x, null)).join(',\n')}\n]` : pyDumps(o, null));

/** --json is taken wherever it stands (agents put it last), up to a `--`. */
export function command(argv: string[]): Parsed {
  const end = argv.includes('--') ? argv.indexOf('--') : argv.length;
  const json = argv.slice(0, end).includes('--json');
  const a = parser().parse([...argv.slice(0, end).filter((x) => x !== '--json'), ...argv.slice(end)]);
  return { ...a, json };
}

export async function main(argv: string[], print: (text: string) => void = (text) => process.stdout.write(text), note?: (text: string) => void) {
  const a = command(argv);
  if (a.cmd === 'mcp') {
    return serve(async (args) => {
      let text = '';
      const add = (t: string) => void (text += t);
      await main(args, add, add);
      return text;
    });
  }
  const mx = await Matrix.login();
  mx.links = !a.no_links;
  if (note) mx.note = note;
  const out = (o: unknown, lines: string[]) => print(`${a.json ? dumps(o) : lines.join('\n')}\n`);
  const cmd = a.cmd as string;
  const s = (k: string) => a[k] as string | null;
  const n = (k: string) => a[k] as number;

  if (cmd.startsWith('cal')) {
    // The Outlook and Teams calendars lie beside Weft's own (ms-calendar.ts); one that cannot be read is said, never fatal.
    const microsoft: ms.Bridge = async (method, path, body) => {
      try {
        return await mx.bridge('teams', method, path, body);
      } catch (e) {
        if (e instanceof HttpError && method === 'POST') throw new Fail(str(or(e.body.error, e.message)));
        throw e;
      }
    };
    const msRead = async (lo: Zoned, hi: Zoned) => {
      const got = await ms.msCalendars(microsoft, lo, hi);
      for (const m of got.missing) mx.note(`weft: ${m}\n`);
      return got.calendars;
    };
    const doc = await calDoc(mx);
    const cals = list(doc.calendars).map(obj);
    /** The Outlook or Teams calendar `--cal` names, when it is none of Weft's own. */
    const msNamed = (calendars: ms.MsCalendar[], name: string | null) => {
      if (!name || cals.some((c) => c.id === name || fold(c.name ?? '').includes(fold(name)))) return null;
      const exact = calendars.filter((c) => c.id === name || fold(c.name) === fold(name));
      const hits = exact.length ? exact : calendars.filter((c) => fold(c.name).includes(fold(name)));
      if (hits.length > 1) throw new Fail(`kalendár „${name}“: viac. Sú: ${hits.map((c) => c.name).join(', ')}`);
      return hits[0] ?? null;
    };
    if (cmd === 'cals') {
      const others = (await msRead(z.midnight(z.now()), z.addMs(z.midnight(z.now()), 31 * DAY)));
      return out([...cals.map((c) => ({ id: c.id, name: c.name ?? null, events: list(c.events ?? []).length })),
        ...others.map((c) => ({ id: c.id, name: c.name, events: c.events.length, live: 'microsoft', writable: c.mine && c.canEdit }))],
      [...cals.map((c) => `${str(c.id)}  ${str(c.name ?? null)}  (${list(c.events ?? []).length})`),
        ...others.map((c) => `Outlook/Teams  ${c.name}  (${c.events.length} za mesiac)${c.mine && c.canEdit ? '' : '  len na čítanie'}`)]);
    }
    if (cmd === 'cal') {
      const lo = s('frm') ? parseWhen(s('frm')!)[0] : z.midnight(z.now());
      const hi = z.addMs(lo, n('days') * DAY);
      const others = await msRead(lo, hi);
      const only = msNamed(others, s('cal'));
      type CalRow = { start: string; end: string; allDay: boolean; title: unknown; calendar: unknown; uid: unknown; location: unknown; repeats: boolean; rrule: unknown;
        organizer?: string; people?: string[]; joinUrl?: string; waits?: boolean };
      const rows: CalRow[] = [];
      // A Teams meeting Weft made for an event of its own calendar is one event, as Weft draws it.
      const joined = new Set(cals.flatMap((c) => list(c.events ?? []).map(obj).flatMap((e) => [e.joinUrl, e.location])).filter(truthy));
      for (const c of only ? [only] : s('cal') ? [] : others) {
        for (const e of c.events) {
          if (e.cancelled || (e.joinUrl && joined.has(e.joinUrl)) || z.cmp(e.end, lo) <= 0 || z.cmp(e.start, hi) >= 0) continue;
          rows.push({ start: z.isoformat(e.start), end: z.isoformat(e.end), allDay: e.allDay, title: e.title, calendar: c.name, uid: e.uid, location: e.location, repeats: e.series, rrule: null,
            ...(e.organizer ? { organizer: e.organizer } : {}), ...(e.people.length ? { people: e.people } : {}), ...(e.joinUrl ? { joinUrl: e.joinUrl } : {}), ...(e.waits && c.mine ? { waits: true } : {}) });
        }
      }
      for (const c of only ? [] : s('cal') ? [findCal(doc, s('cal'))] : cals) {
        for (const ev of list(c.events ?? []).map(obj)) {
          for (const [s0, e0] of occurrences(ev, lo, hi)) {
            rows.push({ start: z.isoformat(s0), end: z.isoformat(e0), allDay: truthy(ev.allDay), title: ev.title ?? null, calendar: c.name ?? null,
              uid: ev.uid ?? null, location: or(ev.location, ''), repeats: truthy(ev.rrule), rrule: or(ev.rrule, null) });
          }
        }
      }
      rows.sort((x, y) => (x.start < y.start ? -1 : x.start > y.start ? 1 : 0));
      const fmt = (r: CalRow) => (r.allDay ? `${r.start.slice(0, 10)} celý deň` : `${r.start.slice(0, 10)} ${r.start.slice(11, 16)}–${r.end.slice(11, 16)}`)
        + `  ${str(r.title)}  [${str(r.calendar)}]` + (truthy(r.location) ? ` @ ${str(r.location)}` : '') + (r.organizer ? `  zvolal/a: ${r.organizer}` : '')
        + (r.people ? `  s: ${r.people.slice(0, 5).join(', ')}${r.people.length > 5 ? ` +${r.people.length - 5}` : ''}` : '') + (r.waits ? '  (na pozvánku neodpovedal)' : '') + (r.repeats ? '  ↻' : '') + `  uid=${str(r.uid)}`;
      return out(rows, rows.length ? rows.map(fmt) : ['(nič)']);
    }
    if (cmd === 'cal-add') {
      const [start, allDay] = parseWhen(s('start')!);
      const end = s('end') ? z.addMs(parseWhen(s('end')!)[0], allDay ? DAY : 0) : z.addMs(start, allDay ? DAY : (truthy(a.minutes) ? n('minutes') : 60) * 60_000);
      if (z.cmp(end, start) <= 0) throw new Fail('koniec je pred začiatkom');
      if (s('cal') && !cals.some((c) => c.id === s('cal') || fold(c.name ?? '').includes(fold(s('cal')!)))) {
        const to = msNamed(await msRead(start, end), s('cal'));
        if (to && !(to.mine && to.canEdit)) throw new Fail(`kalendár ${to.name} patrí niekomu inému`);
        if (to) {
          const title = (a.title as string[]).join(' '), alarm = alarmFrom(s('alarm'));
          const made = obj(obj(await ms.msOp(microsoft, to, 'create', { event: { uid: `weft-${crypto.randomUUID()}`, title, ...ms.msTimes(start, end, allDay), location: a.location, notes: a.notes,
            reminder: alarm === '' ? null : alarm, ...ms.msRepeat(ruleFrom(a), start) } })).event);
          return out({ calendar: to.name, title, start: iso(start), end: iso(end) }, [`pridané do ${to.name}: ${str(or(made.title, title))}  ${z.strftime(start, allDay ? '%Y-%m-%d' : '%Y-%m-%d %H:%M')}`]);
        }
      }
      const c = findCal(doc, s('cal'));
      const ev: Json = {
        uid: `weft-${crypto.randomUUID()}`, title: (a.title as string[]).join(' '), start: iso(start), end: iso(end), allDay,
        location: a.location, notes: a.notes, description: a.notes, rrule: ruleFrom(a), exdates: [],
        alarmMinutes: s('alarm') !== null ? alarmFrom(s('alarm')) : '',
      };
      await calOps(mx, [{ op: 'put', cal: c.id, event: ev }]);
      return out({ calendar: c.name ?? null, ...ev }, [`pridané do ${str(c.name ?? null)}: ${str(ev.title)}  uid=${str(ev.uid)}${truthy(ev.rrule) ? '  ↻' : ''}`]);
    }
    if (s('uid')!.startsWith('ms-')) {
      const { c, e, missing } = await ms.msFind(microsoft, s('uid')!);
      if (!c || !e) throw new Fail(`žiadna udalosť s uid ${s('uid')} v Outlooku a Teams${missing.length ? ` (${missing.join('; ')})` : ''}`);
      const no = ms.msRefuses(c, e);
      if (no) throw new Fail(no);
      const day = z.strftime(e.start, '%Y-%m-%d');
      if (cmd === 'cal-del') {
        if (s('on') && s('on') !== day) throw new Fail(`táto udalosť je ${day}; každý deň série má v weft cal svoje uid`);
        await ms.msOp(microsoft, c, 'delete', { id: e.id });
        return out({ deleted: a.uid }, [`zmazané: ${e.title}${e.series ? ` (len ${day})` : ''}`]);
      }
      if (['repeat', 'every', 'days', 'count', 'until', 'cal'].some((k) => a[k] !== null)) throw new Fail('opakovanie a kalendár udalosti z Teams sa menia vo Wefte');
      if (s('notes') !== null && e.online) throw new Fail('poznámky stretnutia s Teams odkazom sa nemenia: je v nich pripojenie');
      const more: Json = {};
      for (const k of ['title', 'location', 'notes']) if (s(k) !== null) more[k] = s(k);
      if (s('alarm') !== null) more.reminder = alarmFrom(s('alarm')) === '' ? null : alarmFrom(s('alarm'));
      if (s('start') || s('end')) {
        const [start, allDay] = s('start') ? parseWhen(s('start')!) : [e.start, e.allDay];
        const length = allDay === e.allDay ? z.diffMs(e.end, e.start) : allDay ? DAY : 3_600_000;
        const last = s('end') ? parseWhen(s('end')!) : null;
        const end = last ? z.addMs(last[0], last[1] ? DAY : 0) : z.addMs(start, length);
        if (z.cmp(end, start) <= 0) throw new Fail('koniec je pred začiatkom');
        Object.assign(more, ms.msTimes(start, end, allDay));
      }
      if (!Object.keys(more).length) throw new Fail('čo zmeniť? --title, --start, --end, --location, --notes, --alarm');
      await ms.msOp(microsoft, c, 'update', { id: e.id, event: more });
      return out({ uid: a.uid, ...more }, [`zmenené: ${str(or(more.title, e.title))} (${c.name})${e.series ? `, len ${day}` : ''}`]);
    }
    const found = cals.flatMap((c) => list(c.events ?? []).map(obj).filter((e) => e.uid === a.uid).map((e) => [c, e] as const));
    if (!found.length) throw new Fail(`žiadna udalosť s uid ${s('uid')}`);
    const [c, old] = found[0]!;
    if (cmd === 'cal-del' && s('on')) {
      if (!truthy(old.rrule)) throw new Fail('--on patrí k opakovanej udalosti; táto sa neopakuje');
      const at = parseWhen(s('on')!)[0];
      const f = z.fields(at);
      const day = z.local(f.year, f.month, f.day, 0, 0, f.second, f.ms, at.fold);
      const hit = occurrences(old, day, z.addMs(day, DAY)).filter((x) => z.dayOf(x[0]) === z.dayOf(day));
      if (!hit.length) throw new Fail(`${s('on')} sa „${str(old.title ?? null)}“ nekoná`);
      await calOps(mx, [{ op: 'put', cal: c.id, event: { ...old, exdates: [...list(or(old.exdates, [])), iso(hit[0]![0])] } }]);
      return out({ deleted: a.uid, on: a.on }, [`zmazané len ${s('on')}: ${str(old.title ?? null)}`]);
    }
    if (cmd === 'cal-del') {
      await calOps(mx, [{ op: 'del', cal: c.id, uid: a.uid }]);
      return out({ deleted: a.uid }, [`zmazané: ${str(old.title ?? null)}${truthy(old.rrule) ? ' (celá séria)' : ''}`]);
    }
    const ev: Json = { ...old };
    if (s('title') !== null) ev.title = s('title');
    if (s('location') !== null) ev.location = s('location');
    if (s('notes') !== null) (ev.notes = s('notes')), (ev.description = s('notes'));
    if (s('start')) {
      const [start, allDay] = parseWhen(s('start')!);
      // The length stays, unless the event turns all-day (one day) or timed (an hour).
      const length = allDay === truthy(old.allDay) ? z.diffMs(fromIso(old.end), fromIso(old.start)) : allDay ? DAY : 3_600_000;
      Object.assign(ev, { start: iso(start), allDay, end: iso(z.addMs(start, !s('end') ? length : 0)) });
    }
    if (s('end')) {
      const [end, day] = parseWhen(s('end')!);
      ev.end = iso(z.addMs(end, day ? DAY : 0));
    }
    if (z.cmp(fromIso(ev.end), fromIso(ev.start)) <= 0) throw new Fail('koniec je pred začiatkom');
    ev.rrule = ruleFrom(a, old.rrule ?? null);
    if (s('alarm') !== null) ev.alarmMinutes = alarmFrom(s('alarm'));
    const to = s('cal') ? findCal(doc, s('cal')) : c;
    const ops = [...(to.id !== c.id ? [{ op: 'del', cal: c.id, uid: a.uid }] : []), { op: 'put', cal: to.id, event: ev }];
    await calOps(mx, ops);
    return out(ev, [`zmenené: ${str(ev.title)} (${str(to.name ?? null)})`]);
  }

  if (cmd === 'meet') {
    const [start, allDay] = parseWhen(s('start')!);
    if (allDay) throw new Fail('stretnutie potrebuje čas: --start "2026-11-12 14:00"');
    const end = s('end') ? parseWhen(s('end')!)[0] : z.addMs(start, n('minutes') * 60_000);
    if (z.cmp(end, start) <= 0) throw new Fail('koniec je pred začiatkom');
    const who = a.who as string[];
    if (!who.length) throw new Fail('s kým? --with adresa alebo meno');
    const logins = list(or(obj(await mx.bridge('teams', 'GET', '/whoami')).logins, []))
      .filter((l) => isRecord(l) && truthy(l.id) && !(isRecord(l.state) && l.state.state_event === 'BAD_CREDENTIALS')).map(obj);
    if (!logins.length) throw new Fail('vo Wefte nie je pripojený Teams');
    const people: [string, string][] = [];
    const teamsMail = (i: unknown) => str(i).startsWith('teams:') && str(i).includes('@');
    for (const w of who) {
      if (w.includes('@')) {
        people.push([w, w]);
        continue;
      }
      const found = list(or(obj(await mx.bridge('teams', 'POST', '/search_users', { query: w })).results, []))
        .filter((r) => list(or(get(r, 'identifiers'), [])).some(teamsMail)).map(obj);
      const person = pick(found, w, 'človek v Teams', (r) => str(or(r.name, '')));
      people.push([str(person.name), str(list(person.identifiers).find(teamsMail)).slice(6)]);
    }
    const utc = (d: Zoned) => z.strftime(z.toUtc(d), '%Y-%m-%dT%H:%M:%SZ');
    const title = (a.title as string[]).join(' ');
    const lines = [`Stretnutie: ${title}`,
      `Kedy: ${z.strftime(start, '%Y-%m-%d %H:%M')}–${z.strftime(end, '%H:%M')}${z.dayOf(end) === z.dayOf(start) ? '' : ` (${z.strftime(end, '%Y-%m-%d')})`}`,
      `S: ${people.map(([nm, m]) => (nm !== m ? `${nm} <${m}>` : m)).join(', ')}`, `Teams link: ${a.no_link ? 'nie' : 'áno'}`];
    if (!a.yes) return out({ sent: false, attendees: people.map(([, m]) => m) }, ['NEVYTVORENÉ (pozvánky by odišli hneď).', ...lines, 'Pridaj --yes, ak to Karchi chce.']);
    const body = { subject: title, start: utc(start), end: utc(end), online: !a.no_link,
      attendees: people.map(([nm, m]) => (nm !== m ? `${nm.replaceAll(',', ' ')} <${m}>` : m)).join(', ') };
    let made: Json;
    try {
      made = obj(await mx.bridge('teams', 'POST', `/meeting/${q(str(logins[0]!.id))}`, body));
    } catch (e) {
      if (e instanceof HttpError) throw new Fail(str(or(e.body.error, e.message)));
      throw e;
    }
    return out({ sent: true, ...made }, [...lines, `vytvorené v Teams kalendári; pozvánky poslal Microsoft${truthy(made.joinUrl) ? '; Teams link je v pozvánke' : ''}`]);
  }

  if (cmd === 'ms-consent') {
    const reports: Record<string, Json> = {};
    const lines: string[] = [];
    let link: unknown = '';
    for (const app of ['outlook', 'teams']) {
      try {
        reports[app] = obj(await mx.bridge(app, 'GET', '/consent'));
      } catch (e) {
        if (!(e instanceof HttpError || e instanceof NetError || e instanceof SyntaxError)) throw e;
        lines.push(`${app}: neodpovedá (${e.message})`);
        continue;
      }
      link = or(link, reports[app]!.admin_url ?? '');
      for (const l of list(or(reports[app]!.logins, [])).map(obj)) {
        const missing = list(or(l.missing, []));
        const head = `${app[0]!.toUpperCase()}${app.slice(1)} ${str(l.name ?? null)}: `;
        if (truthy(l.error)) {
          lines.push(head + str(l.error));
          continue;
        }
        lines.push(head + (!missing.length ? 'smie všetko' : `čaká: ${missing.map((m) => str(get(m, 'what')) + (truthy(get(m, 'admin')) ? ' (len správca)' : '')).join(', ')}`));
      }
    }
    if (!Object.values(reports).some((r) => truthy(r.logins))) lines.push('vo Wefte nie je pripojený Outlook ani Teams');
    const offNames = Object.values(reports).slice(0, 1).flatMap((r) => list(or(r.choices, [])).filter((c) => !truthy(get(c, 'on'))).map((c) => str(get(c, 'name'))));
    if (offNames.length) lines.push(`vypnuté vo Wefte (Nastavenia → Účty → Outlook/Teams): ${offNames.join(', ')}`);
    return out(reports, [...lines, ...(truthy(link) ? [`Správca schváli všetko vybrané pre celú firmu týmto odkazom: ${str(link)}`] : [])]);
  }

  if (cmd === 'mail' || (cmd === 'draft' && s('mail'))) {
    let to = s('to')!, words = a.text as string[], yes = a.yes as boolean;
    if (cmd === 'draft') {
      to = s('mail')!;
      words = [...(s('chat') ? [s('chat')!] : []), ...words];
      yes = false;
      if (!/[^@\s<>,;]+@[^@\s<>,;]+\.[^@\s<>,;]+/u.test(to)) throw new Fail(`„${to}“ nie je e-mailová adresa`);
    }
    const text = words.length ? await textArg(words) : '';
    const fileArgs = a.file as string[] | null;
    if (!text && !fileArgs?.length) throw new Fail('mail je prázdny');
    const accounts = await mailAccounts(mx);
    const label = (l: Login) => str(or(l.name, l.id));
    const acc = s('frm') ? pick(accounts, s('frm')!, 'účet', label) :
      // As Weft's own form picks it, so a company's address is not written to from the private account.
      accountFor(accounts.map((l) => ({ key: `${l.app}:${l.id}`, name: label(l), l })), to, await mx.account(MAIL_FROM))!.l;
    const [appName, limit, mb] = MAIL_APPS[acc.app]!;
    const files = filesArg(fileArgs, limit);
    if (files.reduce((t, f) => t + f.size, 0) > limit) throw new Fail(`prílohy sú spolu väčšie ako ${mb} MB, ${appName} ich neprijme`);
    const sender = label(acc);
    const subject = s('subject')!, cc = s('cc')!;
    const lines = [`Z: ${sender}`, `Komu: ${to}`, ...(cc ? [`Kópia: ${cc}`] : []), `Predmet: ${subject}`, `Text: ${text}`,
      ...files.map((f) => `Príloha: ${f.name} (${sizeOf(f.size)})`)];
    if (cmd === 'draft') {
      const mail = { to, subject, from: `${acc.app}:${acc.id}`, ...(cc ? { cc } : {}) };
      const item = await putDraft(mx, 'mail:new', text, files, s('by'), mail);
      return out(item, ['koncept mailu čaká vo Wefte v Odložených; odošle ho Karchi', ...lines]);
    }
    if (!yes) {
      return out({ from: sender, to, sent: false }, ['NEODOSLANÉ.', ...lines,
        'Pridaj --yes, ak to Karchi chce poslať, alebo ho daj Karchimu do Weftu: weft draft --mail ADRESA TEXT --subject ...']);
    }
    const uploaded: Json[] = [];
    for (const f of files) uploaded.push({ url: await mx.upload(f), name: f.name, mimetype: f.mimetype });
    await mx.bridge(acc.app, 'POST', `/send/${q(acc.id)}`, { to, cc, subject, text, files: uploaded });
    return out({ from: sender, to, sent: true }, [`mail odišiel z ${sender} na ${to}; ${appName} ho má v Odoslanej pošte`]);
  }

  if (cmd === 'file') {
    const id = pyStrip(s('id')!);
    if (!id) throw new Fail("prázdne id súboru: weft read CHAT ho vypíše pri správe, v JSON je to files[].id");
    if (process.stdout.isTTY) throw new Fail(`súbor ide na štandardný výstup: weft file ${quoted(id)} > NÁZOV`);
    const { name, res } = id.startsWith('$') ? await liveFile(mx, id, s('chat')) : await oldFile(mx, id);
    let size = 0;
    const writer = Bun.stdout.writer();
    for await (const chunk of res.body ?? []) {
      writer.write(chunk);
      size += chunk.length;
    }
    await writer.flush();
    process.stderr.write(`${name || id} (${sizeOf(size)})\n`);
    return;
  }
  if (cmd === 'selfinbox') {
    const store = new Store(SELFINBOX);
    if (a.show) {
      const newest = store.items.reduce((run, x) => (x.run > run ? x.run : run), '');
      const rows = store.items.filter((x) => (a.days === null ? x.run === newest : x.ts >= Date.now() - n('days') * DAY));
      return print(rows.map((x) => `${JSON.stringify(x)}\n`).join(''));
    }
    if (a.list) {
      const answers = new Answers(SELFINBOX), sources = JSON.parse(readFileSync(s('sources')!, 'utf8')) as Parameters<typeof fromList>[1];
      const oldest = Math.min(...sources.map((x) => Date.parse(x.d))) - 2 * DAY;
      const got = fromList(readFileSync(s('list')!, 'utf8'), sources, await sentToSelf(mx, oldest), Date.now());
      answers.put(...got.answers);
      await mx.putAccount(ADVICE, { at: Date.now() });
      return out({ answers: got.answers.length, lost: got.lost }, [`odpovede: ${got.answers.length}`, `bez správy vo Wefte: ${got.lost.join(', ') || 'žiadna'}`]);
    }
    if (a.kinds) {
      const answers = new Answers(SELFINBOX), { kindsFor } = await import('./pick.ts'), { asker, Cost } = await import('./truth.ts'), cost = new Cost();
      const without = [...answers.all.values()].filter((x) => !x.kind && x.text && !['none', 'failed'].includes(x.verdict));
      const got = await kindsFor(without, asker(cost, proxy()));
      answers.put(...got);
      await mx.putAccount(ADVICE, { at: Date.now() });
      return out({ kinds: got.length, of: without.length, usd: cost.usd }, [`druh dostalo ${got.length} z ${without.length} odpovedí, podľa cenníka ${cost.usd.toFixed(3)} $`]);
    }
    mx.links = false;
    const run = async (each?: () => Promise<void>) => {
      const unlock = store.lock();
      if (!unlock) throw new Fail('weft selfinbox už beží');
      try {
        const listeners = new Listeners(SPEECH_HOSTS), gate: Gate = { refused: 0, next: 0 };
        const file = async (id: string) => {
          const { res } = id.startsWith('$') ? await liveFile(mx, id, null) : await oldFile(mx, id);
          return Buffer.from(await res.arrayBuffer());
        };
        const card = async (url: string) => {
          const read = await linkRead(mx, url);
          return read.status === 'ok' ? [read.title, read.description].map((x) => str(or(x, ''))).filter(Boolean).join('\n') : '';
        };
        return await collect({
          store, days: a.days === null ? null : n('days'), retry: truthy(a.retry), note: mx.note, messages: (since) => sentToSelf(mx, since),
          temp: join(homedir(), '.cache', 'weft-selfinbox'), io: (dir) => realIo({ dir, gate, listeners, file, card }), ready: () => listeners.start(), ...(each ? { each } : {}),
        });
      } finally {
        unlock();
      }
    };
    if (a.watch) return watchSelf(mx, store, run);
    const got = await run();
    return out({ file: got.file, run: got.run, prepared: got.prepared.map((x) => x.id), failed: got.failed.map(({ id, date, link, reason, tries }) => ({ id, date, link, reason, tries })) }, report(got));
  }

  if (cmd === 'pick') {
    const pick = await import('./pick.ts');
    if (a.show) {
      const d = pick.dayFile(FEED_DATA, s('day'));
      if (!d) throw new Fail(`výber z ${s('day') ?? 'dneška'} nie je`);
      return out(d as unknown as Json, pick.dayLines(d, truthy(a.all)));
    }
    if (a.due && !pick.pickDue(FEED_DATA, Date.now())) return;
    const { asker, Cost } = await import('./truth.ts'), cost = new Cost();
    const inbox = new Store(SELFINBOX), answers = new Answers(SELFINBOX), listeners = new Listeners(SPEECH_HOSTS);
    const day = await pick.pickRun({
      feed: FEED_DATA, ask: asker(cost, proxy()), cost, note: mx.note, force: truthy(a.again), temp: join(homedir(), '.cache', 'weft-pick'),
      async collect() {
        while (truthy(obj(await http(FEED, 'POST', '/_feed/pick/collect', {}, mx.token, 60)).busy)) mx.note('weft: výber: ešte sa zbiera\n');
      },
      io: (dir) => realIo({ dir, gate: { refused: 3, next: 0 }, listeners, file: () => Promise.reject(new Error('nie je správa')), card: async () => '' }),
      listeners: () => listeners.start(),
      known: () => knownNow(answers),
      tasteLines: () => [...(existsSync(TASTE_LIST) ? pick.listedLinks(readFileSync(TASTE_LIST, 'utf8')) : []), ...pick.sentLinks(inbox.items, answers.all)],
      own: () => new Set(inbox.items.filter((x) => x.link).map((x) => keyOf(x.link))),
    });
    return out(day as unknown as Json, pick.dayLines(day, false));
  }

  if (cmd === 'link') {
    const url = linksIn(s('url'))[0] ?? '';
    if (!url) throw new Fail('to nie je http(s) odkaz');
    const card = linkCard(url, null, await linkRead(mx, url));
    card.lines = cardText(card);
    return out(card, card.lines as string[]);
  }

  const net = s('net') ?? null;
  if (net && !NET_NAMES.has(net)) throw new Fail(`sieť „${net}“ nepoznám; sú: ${[...NET_NAMES].join(', ')}`);
  if (cmd === 'waiting') {
    const rooms = await new Rooms(mx).load();
    const [rows, quiet] = await whoWaits(mx, rooms, n('days'), net, a.all as boolean);
    const shown = rows.slice(0, n('n'));
    const lines = shown.map((w) => `${rjust(ago(w.since), 5)}  ${ljust(w.kind, 8)} ${ljust(w.network, 9)} ${w.who}${w.group ? ` · ${w.group}` : ''}${w.count > 1 ? ` (${w.count} ${w.count < 5 ? 'správy' : 'správ'})` : ''}  —  ${cut(w.text, 220)}  (${short(w.room)})`);
    if (rows.length > shown.length) lines.push(`… a ďalších ${rows.length - shown.length}: -n ${rows.length}`);
    if (quiet) lines.push(`+ ${quiet} s poďakovaním, pozdravom alebo len fotkou: --all`);
    return out(shown, lines.length ? lines : ['(nikto nečaká)']);
  }
  if (cmd === 'chats') {
    const rooms = await new Rooms(mx).load();
    let rows = await rooms.listing();
    if (!a.all) rows = rows.filter((r) => !r.archived);
    if (a.unread) rows = rows.filter((r) => r.unread && !r.low);
    if (net) rows = rows.filter((r) => r.network.split('+').includes(net));
    if (s('text')) rows = rows.filter((r) => fold(r.title).includes(fold(s('text'))) || fold(r.name ?? '').includes(fold(s('text'))));
    rows = rows.slice(0, n('n'));
    // A Discord announcement channel says so, as in Weft (the archive reads its type from the bridge).
    if (rows.some((r) => r.network.split('+').includes('discord'))) {
      let kinds: Json = {};
      try {
        kinds = obj(get(await http(ARCHIVE, 'GET', '/_archive/discord/channels', undefined, mx.token, 30), 'channels') ?? {});
      } catch {
        kinds = {};
      }
      for (const r of rows) if (get(or(kinds[r.room], {}), 'type') === 5) r.kind = 'oznamy';
    }
    return out(rows, rows.length ? rows.map((r) => `${r.unread ? '●' : ' '} ${rjust(when(r.ts), 16)}  ${ljust(r.network, 9)} ${r.title}${r.kind ? ' [oznamy]' : ''}  —  ${pySlice(oneline(r.last), 120)}  (${short(r.room)})`) : ['(nič)']);
  }
  if (cmd === 'read') {
    const [rooms, rid] = await openChat(mx, s('chat')!, true);
    const msgs = await read(mx, rooms, rid, n('n'), a.before as number | null);
    const head = `# ${await rooms.name(rid)} (${short(rid)})`;
    return out({ room: rid, messages: msgs }, [head, ...msgs.flatMap((m) => [`${rjust(when(m.ts), 16)}  ${str(m.sender)}: ${m.text}`,
      ...list(m.links).flatMap((card) => list(get(card, 'lines')).map((x) => `${' '.repeat(18)}↳ ${str(x)}`))])]);
  }
  if (cmd === 'search') {
    const [rooms, rid] = s('chat') ? await openChat(mx, s('chat')!, true) : [net ? await new Rooms(mx).load() : new Rooms(mx), null];
    const hits = await search(mx, rooms, (a.text as string[]).join(' '), n('n'), rid, net);
    const lines = hits.flatMap((m) => [`${rjust(when(m.ts), 16)}  ${str(m.chat)}  ${str(m.sender)}: ${pySlice(oneline(m.text), 200)}  (${short(m.room)})`,
      ...list(m.links).flatMap((card) => list(get(card, 'lines')).slice(0, 1).map((x) => `${' '.repeat(18)}↳ ${pySlice(oneline(x), 200)}`))]);
    return out(hits, lines.length ? lines : ['(nič)']);
  }
  if (cmd === 'people') {
    const [map, edits] = await Promise.all([mx.account('sk.karchi.friends'), mx.account('sk.karchi.friends.edits')]);
    const hits = whom(map, edits, (a.text as string[]).join(' '));
    const lines = hits.slice(0, n('n')).map((p) => [p.name + (p.alias.length ? ` (${p.alias.join(', ')})` : ''), p.place, p.groups.join(', '), p.note, p.last ?? '', p.room ? `(${short(p.room)})` : ''].filter(Boolean).join('  —  '));
    if (hits.length > lines.length) lines.push(`… a ďalší ${hits.length - lines.length} (-n ${hits.length})`);
    return out(hits.slice(0, n('n')), lines.length ? lines : ['(nikto taký na mape ľudí nie je)']);
  }
  if (cmd === 'send') {
    let chat = s('chat')!;
    const number = waNumber(chat);
    if (number) {
      const p = await waPerson(mx, number);
      if (!p.room) {
        const text = (a.text as string[]).length ? await textArg(a.text as string[]) : '';
        const files = filesArg(a.file as string[] | null);
        if (!text && !files.length) throw new Fail('prázdny text');
        if (s('reply') || s('to')) throw new Fail('v novom chate niet na čo odpovedať: bez --reply a --to');
        if (!a.yes) {
          return out({ room: null, sent: false }, [`NEODOSLANÉ. Odišlo by do nového chatu: ${p.name || 'bez mena'} (whatsapp, +${number})`, `Text: ${text}`,
            ...files.map((f) => `Súbor: ${f.name} (${sizeOf(f.size)})`), 'Pridaj --yes, ak to Karchi chce poslať.']);
        }
        p.room = str(or(get(await mx.bridge('whatsapp', 'POST', `/create_dm/${q(p.id)}`), 'dm_room_mxid'), ''));
        if (!p.room) throw new Fail(`chat s +${number} sa nepodarilo otvoriť, nič neodišlo`);
        await mx.call('POST', `/rooms/${q(p.room)}/join`, {});
        a.text = [text]; // stdin („-“) is read only once
      }
      chat = p.room;
    }
    const [rooms, rid] = await openChat(mx, chat);
    await rooms.written(rid, 'správu');
    const text = (a.text as string[]).length ? await textArg(a.text as string[]) : '';
    const files = filesArg(a.file as string[] | null);
    if (!text && !files.length) throw new Fail('prázdny text');
    const net = rooms.rooms.get(rid)?.net || 'matrix';
    // A connector's chat whose mails take replies (Co-Founder Matching) takes text: the host mails it (server/connect/answer.ts).
    if (READ_ONLY.has(net)) {
      const answers = await mx.call('GET', `/rooms/${q(rid)}/state/sk.karchi.connect.reply/`).then(() => true, () => false);
      if (!answers) throw new Fail(`${net} je len na čítanie (z mailov): odpíš priamo v ňom`);
      if (files.length) throw new Fail(`do ${net} ide mailom len text, bez súborov`);
    }
    if (net === 'discordbot' && files.length) throw new Fail('cez bota ide zatiaľ len text');
    if (PHONE.has(net) && files.length) throw new Fail('cez telefón ide zatiaľ len text');
    if (net === 'phone' && !s('reply')) throw new Fail('chat appky z telefónu má veľa ľudí: odpovedz na konkrétnu správu, --reply ID');
    const where = `${await rooms.name(rid)} (${net}, ${rid})`;
    const edu = net === 'edupage';
    const lines: string[] = [];
    const reply = s('reply');
    if (reply) {
      const ev = await messageOf(mx, rid, reply);
      if (net === 'discord') discordReplyOk(ev);
      lines.push(`Odpoveď na: ${rooms.sender(rid, str(ev.sender))}: ${pySlice(oneline(summary(ev.content)), 120)}`);
    }
    let teacher: Json | null = null;
    if (s('to')) {
      if (!edu) throw new Fail('--to je len pre EduPage; inde napíš do chatu toho človeka');
      if (reply) throw new Fail('buď --to (nová správa), alebo --reply (odpoveď), nie oboje');
      teacher = pick(list((await eduContacts(mx)).contacts ?? []).map(obj), s('to')!, 'učiteľ', (t) => str(t.name));
      lines.push(`Nová správa pre: ${str(teacher.name)}`);
    } else if (edu && !reply) throw new Fail('EduPage potrebuje adresáta: --to UČITEĽ (nová správa) alebo --reply ID (odpoveď na správu)');
    lines.push(`Text: ${text}`, ...files.map((f) => `Súbor: ${f.name} (${sizeOf(f.size)})`));
    if (!a.yes) return out({ room: rid, sent: false }, [`NEODOSLANÉ. Odišlo by do: ${where}`, ...lines, 'Pridaj --yes, ak to Karchi chce poslať.']);
    const send = async (content: Json) => get(await mx.call('PUT', `/rooms/${q(rid)}/send/m.room.message/weft-cli-${crypto.randomUUID()}`, content), 'event_id') ?? null;
    const rel = reply ? { 'm.relates_to': { 'm.in_reply_to': { event_id: reply } } } : {};
    let ids: unknown[];
    let note: string;
    if (edu) {
      // One message, as Weft sends it: the bridge uploads the files to EduPage and says in the chat if it refuses.
      const content: Json = { msgtype: 'm.text', body: text || files.map((f) => f.name).join(', '), ...rel };
      if (teacher) Object.assign(content, { [EDU_TO]: teacher.name, [EDU_RECIPIENT]: teacher.id });
      if (files.length) {
        const up: Json[] = [];
        for (const f of files) up.push({ name: f.name, url: await mx.upload(f), mimetype: f.mimetype, size: f.size });
        content[EDU_FILES] = up;
      }
      ids = [await send(content)];
      note = '; EduPage ju dostane do pár sekúnd (ak ju odmietne, most to napíše do chatu: weft read EduPage)';
    } else {
      ids = [];
      const urls: string[] = [];
      for (const f of files) urls.push(await mx.upload(f));
      // Read again after the uploads: the message may have been deleted meanwhile.
      if (net === 'discord' && reply) discordReplyOk(await messageOf(mx, rid, reply));
      for (const [i, f] of files.entries()) {
        const kind = ({ image: 'm.image', video: 'm.video', audio: 'm.audio' } as Record<string, string>)[f.mimetype.split('/')[0]!] ?? 'm.file';
        ids.push(await send({ msgtype: kind, body: f.name, filename: f.name, url: urls[i], info: { mimetype: f.mimetype, size: f.size }, ...(!ids.length ? rel : {}) }));
      }
      if (text) ids.push(await send({ msgtype: 'm.text', body: text, ...(!ids.length ? rel : {}) }));
      note = '';
    }
    if (net === 'discordbot') note = `; píše to bot, nie jeho účet, a ak neodíde, prečo uvidíš v chate: weft read ${rid}`;
    if (PHONE.has(net)) note = `; odíde z telefónu (beta), a ak neodíde, prečo uvidíš v chate: weft read ${rid}`;
    return out({ room: rid, sent: true, event_ids: ids }, [`odoslané do ${where}${note}`]);
  }
  if (cmd === 'draft') {
    if (!s('chat')) throw new Fail('komu: weft draft CHAT TEXT, alebo weft draft --mail ADRESA TEXT');
    const [rooms, rid] = await openChat(mx, s('chat')!);
    const net = roomNet(rooms, rid);
    if (READ_ONLY.has(net) && net !== 'cofounder') throw new Fail(`do chatu „${await rooms.name(rid)}“ sa písať nedá, robí ho Weft z mailov`);
    let mail: Json | null = null;
    if (rid.startsWith('archive:')) {
      if (!Object.hasOwn(MAIL_APPS, net)) await rooms.written(rid, 'koncept');
      // An answer by mail, as Weft's „Odpovedať mailom“: to the newest sender, from the account it came to.
      const to = obj(or(get(await rooms.old(rid), 'to'), {}));
      if (!truthy(to.mail)) {
        throw new Fail(`vo vlákne „${await rooms.name(rid)}“ písal len Karchi, Weft nevie, komu odpovedať: weft draft --mail ADRESA TEXT --subject 'Re: …'`);
      }
      const acc = (await mailAccounts(mx)).find((l) => l.app === net && str(or(l.name, l.id)).toLowerCase() === str(or(to.account, '')).toLowerCase());
      if (!acc) throw new Fail(`účet ${str(to.account ?? null)}, na ktorý vlákno prišlo, nie je vo Wefte pripojený; odpovedať sa dá až po jeho pripojení`);
      mail = { to: to.mail, subject: or(to.subject, ''), from: `${net}:${acc.id}` };
    }
    const text = (a.text as string[]).length ? await textArg(a.text as string[]) : '';
    const files = mail ? filesArg(a.file as string[] | null, MAIL_APPS[net]![1]) : filesArg(a.file as string[] | null);
    if (!text && !files.length) throw new Fail('koncept je prázdny');
    if (mail && files.reduce((t, f) => t + f.size, 0) > MAIL_APPS[net]![1]) throw new Fail(`prílohy sú spolu väčšie ako ${MAIL_APPS[net]![2]} MB, ${MAIL_APPS[net]![0]} ich neprijme`);
    const item = await putDraft(mx, rid, text, files, s('by'), mail);
    const where = mail ? `v mailovom vlákne ${await rooms.name(rid)} (otvorí sa ako odpoveď: Komu ${str(mail.to)}, ${str(mail.subject)})`
      : `v chate ${await rooms.name(rid)}`;
    return out(item, [`koncept čaká vo Wefte v Odložených, ${where}${files.length ? ` (${files.length} súbor/y)` : ''}; odošle ho Karchi`]);
  }
  if (cmd === 'relay') {
    const rooms = new Rooms(mx);
    const resolve = async (arg: string) => (/^(!|archive:)/.test(arg) ? longId(mx, arg) : (await rooms.load(), findChat(rooms, arg)));
    const rid = await resolve(s('chat')!), to = await resolve(s('to')!);
    await rooms.loadSome([rid, to]);
    if (rid.startsWith('archive:') && !Object.hasOwn(MAIL_APPS, roomNet(rooms, rid))) await rooms.written(rid, 'sledovanie');
    if (rid.startsWith('archive:')) throw new Fail('mailové vlákno: na odpoveď v ňom Weft nečaká (len chaty)');
    await rooms.written(to, 'obrázok');
    if (rid === to) throw new Fail('odpoveď a kamoš sú ten istý chat');
    const at = Date.now();
    const anchor = s('frm') ? await messageOf(mx, rid, s('frm')!) : ((await matrixRaw(mx, rid, 30)).reverse().find((ev) => ev.sender === mx.user) ?? null);
    const days = n('days');
    if (!Number.isFinite(days * 864e5)) throw new Error(Number.isNaN(days) ? 'cannot convert float NaN to integer' : 'cannot convert float infinity to integer');
    const item = {
      id: crypto.randomUUID(), room: rid, from_event: anchor ? anchor.event_id : null, from_ts: anchor ? anchor.origin_server_ts : at,
      to_room: to, note: a.note, send: !a.draft, who: a.show_name, at, expires: at + Math.trunc(days * 864e5), status: 'waiting', by: process.env.WEFT_BY || 'agent',
    };
    await mx.putAccount(RELAY, { items: [...list((await mx.account(RELAY)).items ?? []), item] });
    const how = a.draft ? 'ako koncept do' : 'rovno do';
    return out(item, [`čakám na odpoveď v ${await rooms.name(rid)}; obrázok pôjde ${how} ${await rooms.name(to)}`
      + (a.show_name ? '' : ` (bez mena a fotky z ${await rooms.name(rid)})`)]);
  }
  if (cmd === 'relays') {
    const items = list((await mx.account(RELAY)).items ?? []).map(obj);
    const rooms = new Rooms(mx);
    const cancel = s('cancel');
    if (cancel) {
      const hit = items.filter((x) => x.id === cancel || str(x.id).startsWith(cancel));
      if (hit.length !== 1) throw new Fail(`„${cancel}“ nesedí na jedno sledovanie (weft relays ukáže id)`);
      const st = dget(hit[0], 'status', 'waiting');
      if (st !== 'waiting') throw new Fail(`už ${str(lookup(RELAY_STATUS, st) ?? st)}`);
      Object.assign(hit[0]!, { status: 'cancelled', done_at: Date.now() });
      await mx.putAccount(RELAY, { items });
      const label = async (rid: string) => {
        try { return await rooms.name(rid); } catch { return rid; }
      };
      try { await rooms.loadSome([str(hit[0]!.room), str(hit[0]!.to_room)]); } catch {}
      return out(hit[0], [`zrušené: ${await label(str(hit[0]!.room))} → ${await label(str(hit[0]!.to_room))}`]);
    }
    await rooms.loadSome(items.flatMap((x) => [str(x.room), str(x.to_room)]));
    const lines: string[] = [];
    for (const x of items) {
      const st = truthy(x.later) ? 'sent' : dget(x, 'status', 'waiting');
      lines.push(`${str(x.id).slice(0, 8)}  ${rjust(when(x.at as number), 16)}  ${await rooms.name(str(x.room))} → ${await rooms.name(str(x.to_room))}: `
        + `${str(lookup(RELAY_STATUS, st) ?? x.status ?? null)}${truthy(x.error) ? ` (${str(x.error)})` : ''}`);
    }
    return out(items, lines.length ? lines : ['(nič nečaká)']);
  }
  if (cmd === 'drafts') {
    let stash = await mx.account(STASH); // also before --clear: a server that does not answer stops it here, with every draft left
    const clear = s('clear');
    if (clear) {
      let rooms: Rooms, rid: string;
      if (clear === 'mail:new' || clear === 'edu:new') [rooms, rid] = [new Rooms(mx), clear];
      else if (/^(!|archive:)/.test(clear)) {
        rid = await longId(mx, clear);
        rooms = await new Rooms(mx).loadSome([rid]).catch((e) => {
          if (e instanceof HttpError || e instanceof NetError) return new Rooms(mx);
          throw e;
        });
      } else {
        rooms = await new Rooms(mx).load();
        rid = await findChat(rooms, clear);
      }
      const items = await draftsLeft(mx);
      await mx.putAccount(DRAFTS, { items: items.filter((x) => x.room !== rid) });
      // The agents' items in the stash get a tombstone, as Weft's own removal does; Karchi's stay. Read again right
      // before writing: a window's change made meanwhile is kept (and windows re-apply theirs anyway).
      stash = await mx.account(STASH);
      const at = Date.now();
      const gone: Json = Object.fromEntries(Object.entries(obj(or(stash.gone, {}))).filter(([, v]) => typeof v === 'number' && at - v < STASH_GONE_MS));
      const stashItems = list(or(stash.items, [])).map(obj);
      for (const it of stashItems) if (it.room === rid && truthy(it.by)) gone[str(it.id)] = at;
      for (const x of items) if (x.room === rid) gone[`agent:${str(x.id)}`] = at;
      await mx.putAccount(STASH, { items: stashItems.filter((it) => !(typeof it.id === 'string' && Object.hasOwn(gone, it.id))), gone });
      return out({ cleared: rid }, [`koncepty agentov v ${await rooms.name(rid)} zmazané`]);
    }
    const order = (x: Json) => Number(or(or(x.pos, x.at), 0));
    const items = list(or(stash.items, [])).map(obj).sort((x, y) => order(y) - order(x));
    const waiting = list((await mx.account(DRAFTS)).items ?? []).map(obj).filter((x) => !adopted(stash, x));
    const shown: Json[] = [...items, ...waiting.map((x) => ({ ...x, waiting: true }))];
    const rooms = await new Rooms(mx).loadSome(shown.map((x) => str(x.room)));
    const name = async (x: Json) => (x.room === 'mail:new' ? `nový mail pre ${str(dget(or(x.mail, {}), 'to', '?'))}: ${str(dget(or(x.mail, {}), 'subject', ''))}`
      : x.room === 'edu:new' ? `nová správa na EduPage pre ${list(get(obj(or(x.edu, {})), 'to')).map((c) => str(get(c, 'name'))).join(', ') || '?'}` : await rooms.name(str(x.room)));
    const lines: string[] = [];
    for (const x of shown) {
      lines.push(`${rjust(when(Number(or(x.at, 0))), 16)}  ${await name(x)}: ${pySlice(oneline(or(x.body, '')), 200)}`
        + (truthy(x.files) ? ` [${list(x.files).map((f) => str(get(f, 'name'))).join(', ')}]` : '')
        + (truthy(x.by) ? ` (od ${str(x.by)})` : '') + (truthy(x.waiting) ? ' (Weft ho ešte nevzal)' : ''));
    }
    return out(shown, lines.length ? lines : ['(žiadne)']);
  }
}


if (import.meta.main) {
  try {
    await main(Bun.argv.slice(2));
  } catch (e) {
    if (e instanceof ArgExit) {
      process.stdout.write(e.out);
      process.stderr.write(e.err);
      process.exit(e.code);
    }
    const message = e instanceof Fail ? `weft: ${e.message}` : e instanceof HttpError ? `weft: server: ${e.message}`
      : e instanceof NetError ? `weft: asus neodpovedá: ${e.message}` : `weft: ${e instanceof Error ? `${e.name}: ${e.message}` : String(e)}`;
    process.stderr.write(`${message}\n`);
    process.exit(1);
  }
}
