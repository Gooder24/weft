// Weft's reply relay: when someone answers a message Karchi is waiting on, a picture of that answer goes to a friend's
// chat, so he does not have to screenshot and forward it himself.
//
// Weft (or `weft relay`) keeps what to watch in his account data under sk.karchi.relay as
// {"items": [{id, room, rooms?, from_event?, from_ts, to_room, note?, send?, who?, at, expires, status}]}: `room` is the
// chat he waits in (`rooms`, when given, all rooms of a merged chat), `to_room` the friend's chat. While an item is
// "waiting", the first message from someone else after `from_ts` is an answer. Once the answer has settled (no new
// message from them for a while, Karchi wrote again, or it is long), this draws Karchi's message and the answer as Weft
// draws them (snap.html with Weft's app.css, in headless Chromium) and uploads the PNG. The picture hides the other
// side's name and photo unless the item says `who: true`. With `send: true` the picture (then the note) goes to
// sk.karchi.sendlater, due now, and the send-later service sends it as Karchi; without it, a draft
// {id: "relay-<id>", room: to_room, body: note, files: [{url, name, mimetype, size, w, h}]} goes to sk.karchi.drafts,
// which Weft puts on the friend's chat's stash. The item turns "captured" (or "expired" / "failed").
//
// Reading here never sends a receipt or read marker; the service itself sends nothing, the send-later service does.
// Its own device logs in once with a token from mint-login-token.py; the token stays in ~/matrix-spike/relay/token
// (0600). Chromium runs only while a picture is drawn, in a scope of its own capped at 800 MB (weft-api's 256 MB
// stays for the small services), one browser at a time on the machine (the lock of tools/browser-slot).
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { logger, type Service } from '../api/service.ts';
import { env, envInt, expandHome } from '../lib/config.ts';
import { type Call, HttpError, homeserver, homeserverRaw, q, type Raw, tokenLogin } from '../lib/hs.ts';
import { colours, crop, decode, encode, type Image, pixel } from './png.ts';
import { pyRepr, pyStrip } from '../lib/py.ts';

const KEY = 'sk.karchi.relay';
const DRAFTS = 'sk.karchi.drafts';
const LATER = 'sk.karchi.sendlater'; // server/sendlater: {"items": [{id, room, at, seq, batch, content}]}
const MAX_REPLY = 10; // at most this many of their messages in one picture
const MAX_ANCHOR = 4; // and the last this many of Karchi's before them
const KEEP_DONE_MS = 7 * 24 * 3600e3;
const TRIES = 3; // a picture that fails this often turns the item "failed"
const MESSAGE_TYPES = ['m.room.message', 'm.sticker'];
const BOT = /^@(messenger|instagram|discord|edupage|whatsapp|gmail|telegram|meta|teams)bot:/;
const NETWORKS: Record<string, string> = {
  facebookgo: 'messenger', facebook: 'messenger', instagramgo: 'instagram', instagram: 'instagram', discordgo: 'discord',
  discord: 'discord', whatsapp: 'whatsapp', edupage: 'edupage', gmail: 'gmail', teams: 'teams',
};
const ICONS: Record<string, [string, string]> = {
  messenger: ['Messenger', 'messenger.ico'], instagram: ['Instagram', 'instagram.png'], discord: ['Discord', 'discord.png'],
  whatsapp: ['WhatsApp', 'whatsapp.webp'], edupage: ['EduPage', 'edupage.png'], gmail: ['Gmail', 'gmail.ico'], teams: ['Teams', 'teams.png'],
};
const log = logger('relay'); // counts and ids only, never what anyone wrote

type Json = Record<string, unknown>;
type Event = Json & { event_id: string; sender: string; origin_server_ts: number; type: string; room_id: string; content: Json };
type Info = { name: string; net: string; bridge: string; members: Record<string, { name: string; avatar: unknown }> };
export type Item = Json & { id: string };

const isRecord = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v);
/** Python's truth, which the lists were written for: 0, "", [], {} and null are false. */
const t = (v: unknown) => (Array.isArray(v) ? v.length > 0 : isRecord(v) ? Object.keys(v).length > 0 : Boolean(v));
const obj = (v: unknown): Json => (isRecord(v) ? v : {});
const str = (v: unknown) => (t(v) ? String(v) : '');
const clip = (s: string, n: number) => [...s].slice(0, n).join('');
/** Python's round(): halves go to the even number. */
const pyRound = (x: number) => {
  const r = Math.round(x);
  return Math.abs(x % 1) === 0.5 && r % 2 !== 0 ? r - 1 : r;
};
const strip = pyStrip;
const status = (it: Json) => ('status' in it ? it.status : 'waiting');

/** An answer no window holds: drawing it again cannot help, so the item fails at once with this reason. */
export class TooLong extends Error {}

// ------------------------------------------------------------------ Matrix

export class Mx {
  constructor(readonly call: Call, readonly raw: Raw, public token: string, public user: string) {}

  api(method: string, path: string, body?: unknown, timeoutMs?: number) {
    return this.call(method, `/_matrix/client/v3${path}`, body, this.token, timeoutMs);
  }

  async account(key: string): Promise<Json> {
    try {
      return obj(await this.api('GET', `/user/${q(this.user)}/account_data/${key}`));
    } catch (e) {
      if (e instanceof HttpError && e.status === 404) return {};
      throw e;
    }
  }

  async putAccount(key: string, content: unknown) {
    await this.api('PUT', `/user/${q(this.user)}/account_data/${key}`, content);
  }

  async upload(data: Uint8Array, name: string, type: string) {
    const r = await this.raw('POST', `/_matrix/media/v3/upload?filename=${q(name)}`, this.token, { data, type, timeoutMs: 120_000 });
    return String(obj(JSON.parse(new TextDecoder().decode(r.body))).content_uri);
  }

  /** A picture as a data: URI (authenticated media, a thumbnail when the server makes one), or null. */
  async media(mxc: unknown, thumb = 640) {
    const m = /^mxc:\/\/([^/]+)\/([^/?#]+)$/.exec(typeof mxc === 'string' ? mxc : '');
    if (!m) return null;
    const paths = [
      ...(thumb ? [`/_matrix/client/v1/media/thumbnail/${m[1]}/${m[2]}?width=${thumb}&height=${thumb}&method=scale`] : []),
      `/_matrix/client/v1/media/download/${m[1]}/${m[2]}`,
    ];
    for (const path of paths) {
      let got: { body: Uint8Array; type: string };
      try {
        got = await this.raw('GET', path, this.token);
      } catch {
        continue;
      }
      if (got.body.length && got.type.startsWith('image/') && got.body.length < 8e6) {
        return `data:${got.type.split(';')[0]};base64,${Buffer.from(got.body).toString('base64')}`;
      }
    }
    return null;
  }
}

// ------------------------------------------------------------------ what the answer is

/** Name, network and members ({mxid: {name, avatar}}) of a room, from its state. */
export async function roomInfo(mx: Mx, rid: string): Promise<Info> {
  const info: Info = { name: '', net: '', bridge: '', members: {} };
  const state = await mx.api('GET', `/rooms/${q(rid)}/state`);
  for (const ev of (Array.isArray(state) ? state : []).map(obj)) {
    const type = ev.type;
    const c = obj(ev.content);
    const key = typeof ev.state_key === 'string' ? ev.state_key : '';
    const protocol = str(obj(c.protocol).id);
    if (type === 'm.room.name' && key === '') info.name = str(c.name);
    else if (type === 'm.bridge' && NETWORKS[protocol]) {
      info.net = NETWORKS[protocol];
      info.bridge = str(obj(c.channel).displayname);
    } else if (type === 'm.room.member' && c.membership === 'join') {
      info.members[key] = { name: str(c.displayname) || (key.slice(1).split(':')[0] ?? ''), avatar: c.avatar_url };
      const bot = BOT.exec(key);
      if (bot && !info.net) info.net = bot[1] === 'meta' ? '' : bot[1]!;
    }
  }
  return info;
}

const people = (info: Info, me: string) => Object.keys(info.members).filter((u) => u !== me && !BOT.test(u));

function title(info: Info, me: string) {
  if (info.name) return info.name;
  if (info.bridge) return info.bridge;
  const names = people(info, me).map((u) => info.members[u]!.name);
  return names.length ? names.slice(0, 3).join(', ') + (names.length > 3 ? ` +${names.length - 3}` : '') : 'Chat';
}

/** The room's messages from `since` (ms) on, oldest first, each with its newest edit and the room id. */
export async function messagesSince(mx: Mx, rid: string, since: number): Promise<Event[]> {
  const flt = q(JSON.stringify({ types: MESSAGE_TYPES, lazy_load_members: true }));
  const out: Event[] = [];
  const edits = new Map<unknown, Json>();
  let from: string | null = null;
  for (let page = 0; page < 6; page++) { // at most 300 messages back: an answer comes after them or not at all
    const r = obj(await mx.api('GET', `/rooms/${q(rid)}/messages?dir=b&limit=50&filter=${flt}${from ? `&from=${q(from)}` : ''}`));
    const chunk = (Array.isArray(r.chunk) ? r.chunk : []).map(obj) as Event[];
    for (const ev of chunk) {
      const c = obj(ev.content);
      const rel = obj(c['m.relates_to']);
      if (rel.rel_type === 'm.replace') {
        if (!edits.has(rel.event_id)) edits.set(rel.event_id, t(c['m.new_content']) ? obj(c['m.new_content']) : c);
      } else if (ev.origin_server_ts >= since) out.push(ev);
    }
    from = typeof r.end === 'string' ? r.end : null;
    if (!from || !chunk.length || chunk.at(-1)!.origin_server_ts < since) break;
  }
  for (const ev of out) {
    ev.room_id = rid;
    const edit = edits.get(ev.event_id);
    if (edit) ev.content = edit;
  }
  return out.sort((a, b) => a.origin_server_ts - b.origin_server_ts);
}

/** A message from a person other than Karchi: not his, not a bridge bot's, not a bridge notice, not removed. */
const isAnswer = (ev: Event, me: string) => t(ev.content) && ev.sender !== me && !BOT.test(ev.sender) && obj(ev.content).msgtype !== 'm.notice';

/** [anchor, reply, null] once the answer to Karchi's messages has settled, else [null, null, when to look again].
 *  `events` are the watched rooms' messages from the item's from_ts on, oldest first. */
export function answer(events: Event[], me: string, now: number, settle: number): [Event[] | null, Event[] | null, number | null] {
  const first = events.findIndex((ev) => isAnswer(ev, me));
  if (first < 0) return [null, null, null];
  const anchor = events.slice(0, first).filter((ev) => ev.sender === me && t(ev.content)).slice(-MAX_ANCHOR);
  const reply: Event[] = [];
  let done = false;
  for (const ev of events.slice(first)) {
    if (ev.sender === me && t(ev.content)) {
      done = true; // Karchi wrote again: their answer is what came before
      break;
    }
    if (isAnswer(ev, me)) {
      reply.push(ev);
      if (reply.length >= MAX_REPLY) {
        done = true;
        break;
      }
    }
  }
  const last = reply.at(-1)!.origin_server_ts;
  if (done || now - last >= settle) return [anchor, reply, null];
  return [null, null, last + settle];
}

// ------------------------------------------------------------------ the picture

const DAYS = ['Nedeľa', 'Pondelok', 'Utorok', 'Streda', 'Štvrtok', 'Piatok', 'Sobota'];
const WEEKDAY: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
const CLOCK = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Europe/Bratislava', year: 'numeric', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23', weekday: 'short',
});
const parts = (ms: number) => Object.fromEntries(CLOCK.formatToParts(new Date(ms)).map((p) => [p.type, p.value]));
const two = (n: string | undefined) => String(Number(n)).padStart(2, '0');

/** Weft's day row ("Pondelok 16.11."): a date, not "Dnes", so the picture stays true when it goes out later. */
export function dayLabel(ts: number, now: number) {
  const d = parts(ts);
  const year = d.year === parts(now).year ? '' : d.year;
  return `${DAYS[WEEKDAY[d.weekday!]!]} ${two(d.day)}.${two(d.month)}.${year}`;
}

export const timeLabel = (ts: number) => {
  const d = parts(ts);
  return `${two(d.hour)}:${two(d.minute)}`;
};

type Bubble = { kind: string; text?: string; src?: string; w?: number; h?: number; caption?: string };

/** What one message shows, as Weft's bubbleBody draws it, without anything to click. */
async function bubble(mx: Mx, ev: Event): Promise<Bubble> {
  const c = obj(ev.content);
  const kind = c.msgtype;
  const body = str(c.body).replace(/^(> [^\n]*\n)+\n/, '');
  const caption = t(c.filename) && body && body !== c.filename ? body : '';
  const size = (info: Json, most: number) => {
    const w = Math.min(t(info.w) ? Number(info.w) : most, most);
    const h = t(info.w) && t(info.h) ? pyRound((w * Number(info.h)) / Number(info.w)) : 200;
    return { w, h: Math.min(h, 360) };
  };
  if (ev.type === 'm.sticker' || kind === 'm.image') {
    const info = obj(c.info);
    const src = await mx.media(c.url, info.mimetype === 'image/gif' ? 0 : 640);
    if (src) return { kind: 'image', src, ...size(info, ev.type === 'm.sticker' ? 180 : 300), caption: clip(caption, 1500) };
    return { kind: 'label', text: '[Obrázok]', caption: clip(caption, 1500) };
  }
  if (kind === 'm.video') {
    const info = obj(c.info);
    const src = await mx.media(info.thumbnail_url, 640);
    if (src) return { kind: 'image', src, ...size(info, 300), caption: clip(`▶ Video${caption ? ` · ${caption}` : ''}`, 1500) };
    return { kind: 'label', text: '▶ Video', caption: clip(caption, 1500) };
  }
  if (kind === 'm.audio') {
    const secs = pyRound(Number(obj(c.info).duration || 0) / 1000);
    return { kind: 'label', text: secs ? `Hlasová správa ${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, '0')}` : 'Hlasová správa' };
  }
  if (kind === 'm.file') return { kind: 'label', text: `Súbor: ${str(c.filename) || body || 'súbor'}`, caption };
  const poll = t(c['org.matrix.msc3381.poll.start']) ? c['org.matrix.msc3381.poll.start'] : c['m.poll'];
  if (t(poll)) {
    const question = t(obj(poll).question) ? obj(poll).question : {};
    return { kind: 'label', text: `Anketa: ${isRecord(question) ? str(question.body) || str(question['org.matrix.msc1767.text']) : String(question)}` };
  }
  return { kind: 'text', text: strip(kind === 'm.emote' ? `* ${body}` : body) };
}

/** snap.html's JSON: the chat's head and its messages, grouped and dated as Weft's chatView does. `hide` leaves out the
 *  other side's names and photos: the head names only the network, a group's people are „Osoba 1, 2…“. */
export async function snapData(mx: Mx, infos: Record<string, Info>, me: string, events: Event[], now: number, appDir: string, hide = true) {
  const info = infos[events.at(-1)!.room_id]!;
  const person = people(info, me);
  const group = person.length > 1;
  const icon = ICONS[info.net];
  const headAvatar = hide || group || !person.length ? null : await mx.media(info.members[person[0]!]!.avatar, 96);
  const avatars = new Map<string, string | null>();
  const nth = new Map<string, number>();
  const out: Json[] = [];
  let prev: Event | null = null;
  let day = '';
  for (const ev of events) {
    const sender = ev.sender;
    let who: { name: string; avatar?: unknown } = infos[ev.room_id]!.members[sender] ?? { name: sender.slice(1).split(':')[0] ?? '' };
    if (hide && sender !== me) {
      if (!nth.has(sender)) nth.set(sender, nth.size + 1);
      who = { name: `Osoba ${nth.get(sender)}` };
    }
    if (sender !== me && !avatars.has(sender)) avatars.set(sender, await mx.media(who.avatar, 96));
    const label = dayLabel(ev.origin_server_ts, now);
    const grouped = !!prev && prev.sender === sender && ev.origin_server_ts - prev.origin_server_ts < 5 * 60e3 && label === day;
    out.push({
      ...(await bubble(mx, ev)), mine: sender === me, name: who.name, avatar: avatars.get(sender) ?? null, time: timeLabel(ev.origin_server_ts),
      grouped, day: label !== day ? label : null,
    });
    prev = ev;
    day = label;
  }
  return {
    title: hide ? (icon ? icon[0] : 'Chat') : title(info, me), hidden: hide, group, avatar: headAvatar,
    net: icon ? { name: icon[0], icon: `file://${join(appDir, icon[1])}` } : null, messages: out,
  };
}

const escapeHtml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#x27;');

export function page(data: unknown, appDir: string, template = readFileSync(join(import.meta.dir, 'snap.html'), 'utf8')) {
  // Inside <script type="application/json"> no "<" may stay: "</script" ends the block, "<!--<script" escapes it.
  return template
    .split('{{APP}}').join(`file://${escapeHtml(appDir)}`)
    .split('{{DATA}}').join(JSON.stringify(data).replace(/</g, '\\u003c'));
}

const END = [255, 0, 255] as const; // snap.html's #end bar
/** snap.html's script, from snap.ts. */
const snapJs = () => new Bun.Transpiler({ loader: 'ts' }).transformSync(readFileSync(join(import.meta.dir, 'snap.ts'), 'utf8'));

export type Draw = { chromium: string; scope: boolean; slot: string | null };

/** Holds the machine's one browser slot (tools/browser-slot's lock) until `release()`; also when this process dies,
 *  as the lock goes with the holder's stdin. */
async function browserSlot(lock: string) {
  const holder = Bun.spawn(['flock', lock, 'sh', '-c', 'echo held; exec cat >/dev/null'], { stdin: 'pipe', stdout: 'pipe', stderr: 'ignore' });
  const reader = holder.stdout.getReader();
  const first = await reader.read();
  reader.releaseLock();
  if (first.done) throw new Error('browser slot not taken');
  return () => {
    void holder.stdin.end();
  };
}

// Errors named as Python's relay.py named them: the name is what a failed item says in Weft („obrázok sa nepodaril: …“).
class ChromiumFailed extends Error {
  override name = 'CalledProcessError';
}
class ChromiumTimeout extends Error {
  override name = 'TimeoutExpired';
}
const named = (name: string, message: string) => Object.assign(new Error(message), { name });

async function chromium(draw: Draw, args: string[]) {
  const unit = `weft-relay-${process.pid}-${Date.now()}`;
  // A scope of its own: Chromium's memory is not weft-api's, and a stuck one is stopped whole.
  const cmd = draw.scope
    ? ['systemd-run', '--user', '--scope', '--quiet', '--collect', `--unit=${unit}`, '-p', 'MemoryMax=800M', '--', draw.chromium, ...args]
    : [draw.chromium, ...args];
  let proc: ReturnType<typeof Bun.spawn>;
  try {
    proc = Bun.spawn(cmd, { stdout: 'ignore', stderr: 'ignore' });
  } catch (e) {
    // subprocess.run's error for a program that is not there
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') throw named('FileNotFoundError', `No such file or directory: ${pyRepr(cmd[0])}`);
    throw e;
  }
  let late = false;
  const timer = setTimeout(() => {
    late = true;
    if (draw.scope) Bun.spawnSync(['systemctl', '--user', 'stop', `${unit}.scope`]);
    proc.kill('SIGKILL');
  }, 120_000);
  const code = await proc.exited;
  clearTimeout(timer);
  if (late) throw new ChromiumTimeout('chromium timed out after 120 s');
  if (code !== 0) throw new ChromiumFailed(`chromium exited ${code}`);
}

/** PNG bytes of the snap, 420 CSS px wide, cut at snap.html's end bar; and its size in pixels. A long answer is drawn
 *  again in a taller window until the bar is inside it (a very long one at 1× instead of 2×); an answer too long for
 *  the last window fails rather than giving a cut picture. */
export async function render(html: string, draw: Draw): Promise<[Uint8Array, number, number]> {
  const work = mkdtempSync(join(tmpdir(), 'weft-relay-'));
  let release = () => {};
  try {
    // Inside tools/browser-slot (a test) the slot is ours already: taking it again would wait on ourselves.
    if (draw.slot) release = await browserSlot(draw.slot);
    const src = join(work, 'snap.html');
    const out = join(work, 'snap.png');
    writeFileSync(src, html);
    writeFileSync(join(work, 'snap.js'), snapJs());
    let img: Image | null = null;
    let end: number | null = null;
    let scale = 2;
    for (const [height, s] of [[2400, 2], [6000, 2], [16000, 1], [32000, 1]] as const) {
      scale = s;
      // A busy machine sometimes ends Chromium before it writes the picture: one more go before a try counts.
      for (let go = 0; go < 2; go++) {
        rmSync(out, { force: true }); // a picture of the smaller window before must not pass for this one
        await chromium(draw, [
          '--headless=new', '--disable-gpu', '--no-first-run', '--hide-scrollbars', '--mute-audio', `--user-data-dir=${join(work, 'profile')}`,
          '--allow-file-access-from-files', `--force-device-scale-factor=${scale}`, `--window-size=420,${height}`, '--virtual-time-budget=4000',
          '--blink-settings=preferredColorScheme=0', // Weft is dark, as Karchi's desktop
          `--screenshot=${out}`, `file://${src}`,
        ]);
        if (await Bun.file(out).exists()) break;
      }
      if (!(await Bun.file(out).exists())) throw named('FileNotFoundError', `no picture at ${out}`);
      const shot = decode(new Uint8Array(await Bun.file(out).arrayBuffer()));
      img = shot;
      const bar = (y: number) => {
        for (let x = 0; x < shot.width; x += 7) {
          const p = pixel(shot, x, y);
          if (p[0] !== END[0] || p[1] !== END[1] || p[2] !== END[2]) return false;
        }
        return true;
      };
      end = null;
      for (let y = shot.height - 1; y >= 0; y--) {
        if (bar(y)) {
          end = y;
          break;
        }
      }
      if (end !== null) {
        while (end > 0 && bar(end - 1)) end--;
        break;
      }
    }
    if (!img || end === null) throw new TooLong('odpoveď je na obrázok príliš dlhá');
    const cut = crop(img, end);
    // A page that did not draw (a broken template, Chromium without fonts) is not sent on as a picture.
    if (cut.height < 60 * scale || colours(cut, 8) < 8) throw named('ValueError', 'prázdny obrázok');
    return [encode(cut), cut.width, cut.height];
  } finally {
    release();
    rmSync(work, { recursive: true, force: true });
  }
}

export function slug(text: string) {
  const plain = text.normalize('NFD').replace(/\p{M}/gu, '');
  const s = plain.replace(/[^A-Za-z0-9]+/g, '-').replace(/^-+|-+$/g, '').toLowerCase();
  return clip(s, 40) || 'chat';
}

// ------------------------------------------------------------------ the list

const listOf = (data: Json) => (Array.isArray(data.items) ? data.items.map(obj) : []);
export const items = async (mx: Mx) => listOf(await mx.account(KEY)) as Item[];

/** Writes what happened onto the list as it is now on the server: Weft may have changed it meanwhile. Done items stay
 *  a week, so Weft and `weft relays` can still say what happened. */
async function mark(mx: Mx, changes: Record<string, Json>, now: number) {
  const current = await items(mx);
  for (const it of current) if (typeof it.id === 'string' && it.id in changes && status(it) === 'waiting') Object.assign(it, changes[it.id]);
  const keep = current.filter((it) => status(it) === 'waiting' || now - Number(it.done_at || it.at || now) < KEEP_DONE_MS);
  if (Object.keys(changes).length || keep.length !== current.length) await mx.putAccount(KEY, { items: keep });
}

/** One draft per item, also when a crash makes this run twice. */
async function addDraft(mx: Mx, draft: Json) {
  const current = listOf(await mx.account(DRAFTS));
  if (current.some((d) => d.id === draft.id)) return;
  await mx.putAccount(DRAFTS, { items: [...current, draft] });
}

/** The picture and its note, due now, for the send-later service; once only, also when a crash makes this run twice
 *  (the ids are the item's, and sendlater sends each id once). */
async function addLater(mx: Mx, parts: Json[]) {
  const current = listOf(await mx.account(LATER));
  if (current.some((x) => x.id === parts[0]!.id)) return;
  await mx.putAccount(LATER, { items: [...current, ...parts] });
}

export type Settings = { settle: number; appDir: string; draw: Draw; render?: typeof render };

async function capture(mx: Mx, it: Item, infos: Record<string, Info>, anchor: Event[], reply: Event[], now: number, s: Settings) {
  const events = [...anchor, ...reply];
  const hide = !t(it.who);
  const data = await snapData(mx, infos, mx.user, events, now, s.appDir, hide);
  const [png, w, h] = await (s.render ?? render)(page(data, s.appDir), s.draw);
  const chat = title(infos[events.at(-1)!.room_id]!, mx.user);
  const name = hide ? 'odpoved.png' : `odpoved-${slug(chat)}.png`;
  const url = await mx.upload(png, name, 'image/png');
  const done = { status: 'captured', done_at: now, reply_events: reply.map((ev) => ev.event_id) };
  if (t(it.send)) {
    const image = { msgtype: 'm.image', body: name, url, info: { mimetype: 'image/png', size: png.length, w, h } };
    const parts: Json[] = [image, ...(t(it.note) ? [{ msgtype: 'm.text', body: it.note }] : [])];
    const batch = `relay-${it.id}`;
    const later = parts.map((content, seq) => ({ id: `${batch}-${seq}`, room: it.to_room, at: now, seq, batch, by: 'relay', content }));
    await addLater(mx, later);
    return { ...done, later: later.map((x) => x.id) };
  }
  const draft = {
    id: `relay-${it.id}`, room: it.to_room, body: t(it.note) ? it.note : '', at: now, by: 'relay',
    files: [{ url, name, mimetype: 'image/png', size: png.length, w, h }], relay: { id: it.id, room: events.at(-1)!.room_id, title: chat },
  };
  await addDraft(mx, draft);
  return { ...done, draft_id: draft.id };
}

/** One look at every waiting item. Returns when to look again (ms), or null when nothing waits. */
export async function processItems(mx: Mx, s: Settings, now = Date.now()) {
  const changes: Record<string, Json> = {};
  const infos: Record<string, Info> = {};
  let wake: number | null = null;
  const soon = (at: number) => (wake = wake === null ? at : Math.min(wake, at));
  for (const it of await items(mx)) {
    if (status(it) !== 'waiting') continue;
    if (!t(it.to_room) || !(t(it.rooms) || t(it.room))) {
      changes[it.id] = { status: 'failed', done_at: now, error: 'chýba chat' };
      continue;
    }
    if (t(it.expires) && now >= Number(it.expires)) {
      changes[it.id] = { status: 'expired', done_at: now };
      continue;
    }
    if (t(it.expires)) soon(Number(it.expires));
    const rooms = (t(it.rooms) ? it.rooms : [it.room]) as string[];
    try {
      const since = Number(it.from_ts || it.at || now);
      // One room after another, as relay.py: the first that fails decides what happens to the item.
      const all = [];
      for (const rid of rooms) all.push(...(await messagesSince(mx, rid, since)));
      const events = all.sort((a, b) => a.origin_server_ts - b.origin_server_ts);
      const [anchor, reply, later] = answer(events, mx.user, now, s.settle);
      if (!anchor || !reply) {
        if (later) soon(later);
        continue;
      }
      for (const rid of rooms) infos[rid] ??= await roomInfo(mx, rid);
      changes[it.id] = await capture(mx, it, infos, anchor, reply, now, s);
      log.info(`captured ${it.id}: ${anchor.length}+${reply.length} messages`);
    } catch (e) {
      if (e instanceof HttpError) {
        if (e.status === 429 || e.status >= 500) continue; // the server is busy: the same item on the next round
        changes[it.id] = { status: 'failed', done_at: now, error: `server: ${str(e.body.error) || e.message}` };
        log.info(`failed ${it.id}: ${e.message}`);
      } else if (e instanceof TooLong) {
        changes[it.id] = { status: 'failed', done_at: now, error: e.message };
        log.info(`failed ${it.id}: too long`);
      } else {
        const tries = Number(it.tries || 0) + 1;
        const name = e instanceof Error ? e.name : 'Error';
        changes[it.id] = tries < TRIES ? { tries } : { status: 'failed', done_at: now, error: `obrázok sa nepodaril: ${name}` };
        log.info(`try ${tries} of ${it.id} failed: ${name}: ${e instanceof Error ? e.message : e}`);
        soon(now + 60_000);
      }
    }
  }
  await mark(mx, changes, now);
  return wake as number | null;
}

// ------------------------------------------------------------------ the service

type Life = { stopped: boolean };

async function watch(mx: Mx, s: Settings, relogin: () => Promise<{ token: string; user: string }>, life: Life) {
  let since: string | null = null;
  log.info(`watching for answers of ${mx.user}`);
  while (!life.stopped) {
    try {
      const wake = await processItems(mx, s);
      const watched = [...new Set((await items(mx)).filter((it) => status(it) === 'waiting')
        .flatMap((it) => (t(it.rooms) ? (it.rooms as string[]) : [it.room])).filter((rid): rid is string => t(rid)))].sort();
      // /sync returns at once when the list changes or a watched room gets a message, else after `wait`.
      const flt = q(JSON.stringify({
        presence: { not_types: ['*'] }, account_data: { types: [KEY] },
        room: { rooms: watched, timeline: { limit: 1, types: MESSAGE_TYPES }, state: { not_types: ['*'] }, ephemeral: { not_types: ['*'] }, account_data: { not_types: ['*'] } },
      }));
      const left = wake === null ? null : wake - Date.now();
      const wait = left === null ? 30_000 : Math.max(1000, Math.min(30_000, left));
      const first = since === null; // the first sync only takes a since-token; what it holds is read through /messages
      const r = obj(await mx.api('GET', `/sync?filter=${flt}&set_presence=offline&timeout=${first ? 0 : wait}${first ? '' : `&since=${q(since!)}`}`, undefined, wait + 30_000));
      if (typeof r.next_batch === 'string') since = r.next_batch;
    } catch (e) {
      if (life.stopped) return;
      if (e instanceof HttpError && e.status === 401) {
        try {
          ({ token: mx.token, user: mx.user } = await relogin());
        } catch (err) {
          log.error(`error: no token (${err})`);
          await Bun.sleep(60_000);
        }
      } else {
        log.error(`error: ${e instanceof Error ? `${e.name}: ${e.message}` : e}`);
        await Bun.sleep(10_000);
      }
    }
  }
}

export function relayService(opts: { hs: string; tokenFile: string; mint: string } & Settings): Service {
  const call = homeserver(opts.hs);
  const life: Life = { stopped: false };
  const login = () => tokenLogin(call, { tokenFile: opts.tokenFile, mint: opts.mint, device: 'Weft: screenshot odpovede' });
  return {
    name: 'relay',
    async start() {
      const me = await login();
      await watch(new Mx(call, homeserverRaw(opts.hs), me.token, me.user), opts, login, life);
    },
    stop() {
      life.stopped = true;
    },
  };
}

export default function relay() {
  const here = join(homedir(), 'matrix-spike', 'relay');
  return relayService({
    hs: env('RELAY_HS', 'http://127.0.0.1:8008'),
    tokenFile: expandHome(env('RELAY_TOKEN_FILE', join(here, 'token'))),
    mint: join(homedir(), 'matrix-spike', 'homeserver', 'mint-login-token.py'),
    settle: envInt('RELAY_SETTLE_MS', 90_000), // an answer is whole after this long without more from them
    appDir: expandHome(env('RELAY_APP_DIR', join(homedir(), 'matrix-spike', 'app'))), // the served Weft: its app.css, font, icons
    draw: {
      chromium: env('RELAY_CHROMIUM', '/usr/bin/chromium'),
      scope: process.env.RELAY_SCOPE !== '0',
      // The same lock as tools/browser-slot: one headless browser at a time on this machine.
      slot: process.env.BROWSER_SLOT ? null : join(process.env.XDG_RUNTIME_DIR || `/run/user/${process.getuid?.() ?? 1000}`, 'browser-slot.lock'),
    },
  });
}
