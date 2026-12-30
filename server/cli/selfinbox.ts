// weft selfinbox: what Karchi sent to their own chat since the last run, made ready to read (Karchi, 2026-12-30). Each link
// is opened, what is said in it is written down and the text in its pictures read, so an agent starts from words.
//
// One file, a JSON line an item (type Item): ~/matrix-spike/selfinbox/polozky.jsonl on asus. It is also the memory of what
// is done: a message whose id is in it is not taken again. What failed says why in `reason` and is tried again by a later
// run (an hour later at the earliest, five times at most). Nothing is left out silently: what is not read on purpose has a
// line too (`state: "skipped"`): voice messages, his own videos and texts that greet somebody, as they may be for others.
//
// The chat is every conversation with himself Weft merged into one (openOwnChat in weft.ts). Posts are read without a login,
// Instagram one at a time with a pause and not at all after three refusals in a row. Pictures are read here by tesseract;
// speech goes to the weaker computers (WEFT_SPEECH_HOSTS), as an hour of it overheated asus. Nothing leaves his machines but
// the requests for the posts themselves.
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { decodeHTML } from 'entities';
import { classify, LINK_RE, trimLink } from '../../app/src/links.ts';
import { cleanLink } from '../../app/src/things.ts';
import { publicGet } from '../lib/public-net.ts';
import { arr, isRecord, obj } from '../lib/py.ts';

export type State = 'ok' | 'failed' | 'skipped';
export type Item = {
  id: string; // the message; `<message>#2` is its second link
  with: string[]; // the messages whose words are in `note`
  date: string; // when he sent it, this computer's time
  ts: number;
  from: string; // the network of the conversation
  kind: string; // instagram, x, youtube, …, web, photo, video, voice, file, note
  note: string; // his own words
  link: string;
  author: string;
  text: string; // the post's caption or the page's words
  speech: string;
  images: string; // text read from the pictures or the video's frames
  state: State;
  reason: string;
  file: string; // `weft file <this>` gives what the message carries
  tries: number;
  run: string; // the run that made this line ready: all new lines of one run share it
};
export type Said = { id: string; ts: number; me: boolean; text: string; net: string; files: { id: string; name: string; mime: string; size: number }[] };

const MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR;
export const MAX_TRIES = 5;
const NOTE_WITHIN = 10_000; // Instagram sends the words beside a shared post as a message of their own, half a second later
const LONG = 20 * 60; // s: of a longer video only the sound is taken

// ------------------------------------------------------------------ from messages to items

const ALBUM = /^Sent an album with \d+ (?:image|video|item)s?/; // the bridge's; the photos follow as messages
const LOST = /^(?:Failed to transfer media|\*\*Message unavailable\*\*)/;
const GREETS = /^(?:dobr[ýy] (?:de[ňn]|ve[čc]er)|dobr[ée] r[áa]no|ahoj|[čc]au|zdrav[íi]m|v[áa][žz]en[áaýyíi]|hello|hi|dear)(?![\p{L}])/iu;
const FILE_MARK = /\s*\(weft file [^)]*\)/g;
const KIND = /^\[(?:Obrázok|Video|Zvuková správa|Súbor(?::[^\]]*)?|Fotka)\]\s*/;

const local = (ts: number) => {
  const d = new Date(ts), p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
};

/** Every page a text links to, each once (linksIn of the app stops at three). */
export function allLinks(text: string) {
  const out: string[] = [];
  for (const m of text.matchAll(LINK_RE)) {
    const url = trimLink(m[0]);
    if (!URL.canParse(url)) continue;
    const clean = cleanLink(url);
    if (!out.some((x) => keyOf(x) === keyOf(clean))) out.push(clean);
  }
  return out;
}

/** One post under one key, however its address was written. */
export function keyOf(link: string) {
  const u = new URL(link);
  const post = /(?:^|\/)(?:p|reels?|tv)\/([\w-]+)/.exec(u.pathname);
  if (/(^|\.)instagram\.com$/.test(u.hostname) && post) return `instagram:${post[1]}`;
  const tweet = /\/status\/(\d+)/.exec(u.pathname);
  if (/(^|\.)(x|twitter)\.com$/.test(u.hostname) && tweet) return `x:${tweet[1]}`;
  const video = u.hostname === 'youtu.be' ? u.pathname.slice(1) : /(^|\.)youtube\.com$/.test(u.hostname) ? (u.searchParams.get('v') ?? /^\/(?:shorts|live|embed)\/([\w-]+)/.exec(u.pathname)?.[1]) : null;
  if (video) return `youtube:${video}`;
  return `${u.host.replace(/^www\./, '')}${u.pathname.replace(/\/+$/, '')}${u.search}`;
}

/** What to do about messages (any order) not in `known` yet: `items` to prepare, and in `known` the late words of a post
 *  that is there already. Only what he sent himself. */
export function pick(messages: Said[], known: Item[]) {
  const seen = new Set(known.flatMap((x) => [x.id, x.id.split('#')[0]!, ...x.with]));
  const items: Item[] = [], noted: Item[] = [];
  const last = new Map<string, { item: Item; ts: number }>(); // the post before, in each conversation
  for (const m of [...messages].sort((a, b) => a.ts - b.ts)) {
    if (!m.me) continue;
    const words = m.text.replace(FILE_MARK, '').trim();
    const file = m.files[0];
    const base: Item = { id: m.id, with: [], date: local(m.ts), ts: m.ts, from: m.net, kind: 'note', note: '', link: '', author: '', text: '', speech: '', images: '', state: 'ok', reason: '', file: file?.id ?? '', tries: 0, run: '' };
    if (LOST.test(words)) {
      last.delete(m.net);
      if (!seen.has(m.id)) items.push({ ...base, state: 'failed', tries: MAX_TRIES, reason: words.startsWith('Failed') ? 'súbor sa nepreniesol zo siete do Weftu' : 'príspevok je zmazaný alebo skrytý už v správe' });
      continue;
    }
    const links = allLinks(words);
    if (links.length) {
      // A shared post brings its own words in bold; only what stands beside a plain link is his.
      const own = words.replace(KIND, '').replace(/^\*\*[\s\S]*?\*\*/, (x) => (m.net === 'instagram' ? '' : x))
        .replace(/\[[^\]]*\]\([^)]*\)/g, ' ').replace(LINK_RE, ' ').replace(/\s+/g, ' ').trim();
      links.forEach((link, i) => {
        const id = i ? `${m.id}#${i + 1}` : m.id;
        const item = known.find((x) => x.id === id) ?? { ...base, id, link, kind: classify(link)[0], note: own };
        last.set(m.net, { item, ts: m.ts });
        if (!seen.has(m.id)) items.push(item);
      });
      continue;
    }
    if (m.files.length) {
      last.delete(m.net);
      if (seen.has(m.id)) continue;
      const note = words.replace(KIND, '');
      const kind = file!.mime.startsWith('image/') ? 'photo' : file!.mime.startsWith('video/') ? 'video' : file!.mime.startsWith('audio/') ? 'voice' : 'file';
      const why = { photo: '', voice: 'hlasovka: môže byť pre niekoho iného, neprepisuje sa', video: 'vlastné video: môže byť pre niekoho iného, neprepisuje sa', file: `súbor ${file!.name}: neotvára sa` }[kind];
      items.push({ ...base, kind, note, ...(why ? { state: 'skipped' as const, reason: why } : {}) });
      continue;
    }
    if (!words || ALBUM.test(words)) continue;
    const before = last.get(m.net);
    last.delete(m.net);
    if (before && m.ts - before.ts <= NOTE_WITHIN) {
      if (before.item.with.includes(m.id) || known.some((x) => x.id === m.id)) continue;
      before.item.with.push(m.id);
      before.item.note = [before.item.note, words].filter(Boolean).join('\n');
      if (known.includes(before.item)) noted.push(before.item);
      continue;
    }
    if (seen.has(m.id)) continue;
    items.push(GREETS.test(words) ? { ...base, state: 'skipped', reason: 'text pre niekoho iného (začína pozdravom), tu nie je' } : { ...base, note: words });
  }
  return { items, noted };
}

/** What a later run tries again. */
export const due = (x: Item, now: number) => x.state === 'failed' && x.tries < MAX_TRIES && now - Date.parse(x.run) > HOUR;

// ------------------------------------------------------------------ from an item to its words

export type Video = { path: string; seconds: number; sound: boolean; picture: boolean };
/** The world outside, so the tests can stand in for it. Paths are files in the run's temporary folder. */
export type Io = {
  ytdlp(url: string): Promise<Record<string, unknown>>; // --dump-single-json; throws with the site's reason
  ytdlpFile(url: string, soundOnly: boolean): Promise<string>;
  get(url: string): Promise<{ type: string; body: Buffer; url: string }>; // public addresses only; throws unless 2xx
  save(body: Buffer): string;
  file(id: string): Promise<string>; // a file of his message
  card(url: string): Promise<string>; // what the link reader (server/links) knows, '' for nothing
  probe(path: string): Promise<Video>;
  frames(video: Video): Promise<string[]>;
  ocr(path: string): Promise<string>;
  speech(video: Video): Promise<string>;
};
export type Found = { author: string; text: string; images: string[]; speech: Promise<string>[]; wrong: string[]; notes: string[] };

const why = (e: unknown) => (e instanceof Error ? e.message : String(e)).replace(/\s+/g, ' ').trim().slice(0, 200);
const text = (v: unknown) => (typeof v === 'string' ? v.trim() : '');

/** Lines a person could read, each once: a video's frame gives mostly noise. */
export function readable(pages: string[]) {
  const seen = new Set<string>(), out: string[] = [];
  for (const line of pages.join('\n').split('\n').map((l) => l.replace(/\s+/g, ' ').trim())) {
    const letters = line.match(/\p{L}/gu)?.length ?? 0, words = line.match(/\p{L}{3,}/gu) ?? [];
    if (letters < line.replace(/\s/g, '').length * 0.6 || !(words.length > 1 || words.some((w) => w.length > 4))) continue;
    const key = line.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(line);
  }
  return out.join('\n');
}

/** The words of a page without its menus and scripts. */
export function pageText(html: string) {
  const title = decodeHTML(/<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1] ?? '').trim();
  const body = html.replace(/<(title|script|style|noscript|svg|nav|header|footer|template|head)\b[\s\S]*?<\/\1>/gi, ' ').replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<(?:br|\/p|\/div|\/li|\/h\d|\/tr|\/section)\b[^>]*>/gi, '\n').replace(/<[^>]+>/g, ' ');
  const lines = decodeHTML(body).split('\n').map((l) => l.replace(/\s+/g, ' ').trim()).filter(Boolean);
  return { title, text: lines.join('\n').slice(0, 12_000) };
}

/** Three at a time, in their order: more would heat the computer. */
async function three<T, R>(all: T[], fn: (x: T) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(all.length);
  let next = 0;
  await Promise.all([0, 1, 2].map(async () => {
    for (let i = next++; i < all.length; i = next++) out[i] = await fn(all[i]!);
  }));
  return out;
}

type Format = { url: string; height: number; sound: boolean; picture: boolean };
/** A video's addresses as yt-dlp lists them: one with picture and sound, at most 1080 lines, else the two apart. */
export function streams(info: Record<string, unknown>): string[] {
  const all = arr(info.formats).filter(isRecord).filter((f) => /^https?$/.test(text(f.protocol) || 'https') && text(f.url))
    .map((f): Format => ({ url: text(f.url), height: Math.min(Number(f.height) || 0, Number(f.width) || Infinity), sound: f.acodec !== 'none', picture: f.vcodec !== 'none' }));
  const best = (list: Format[]) => list.filter((f) => f.height <= 1080).sort((a, b) => b.height - a.height)[0] ?? list[0];
  const whole = best(all.filter((f) => f.sound && f.picture));
  if (whole) return [whole.url];
  return [best(all.filter((f) => f.picture)), all.find((f) => f.sound && !f.picture)].filter((f) => !!f).map((f) => f.url);
}

export async function find(item: Item, io: Io): Promise<Found> {
  const out: Found = { author: '', text: '', images: [], speech: [], wrong: [], notes: [] };
  const attempt = async (what: string, fn: () => Promise<void>) => {
    try {
      await fn();
      return true;
    } catch (e) {
      out.wrong.push(`${what}: ${why(e)}`);
      return false;
    }
  };
  const watch = async (path: string) => {
    const v = await io.probe(path);
    if (v.sound) {
      const said = io.speech(v);
      said.catch(() => {}); // finish() tells it; until then it is no unhandled one
      out.speech.push(said);
    }
    if (v.picture) out.images.push(...await three(await io.frames(v), io.ocr));
  };
  const picture = async (url: string) => out.images.push(await io.ocr(io.save((await io.get(url)).body)));

  if (item.kind === 'photo') {
    await attempt('fotka', async () => void out.images.push(await io.ocr(await io.file(item.file))));
    return out;
  }
  if (item.kind === 'x' && keyOf(item.link).startsWith('x:')) {
    await attempt('príspevok na X', async () => {
      const t = obj(obj(JSON.parse((await io.get(`https://api.fxtwitter.com/status/${keyOf(item.link).slice(2)}`)).body.toString())).tweet);
      const body = (x: Record<string, unknown>): string => {
        const article = obj(x.article);
        return [text(x.text), text(article.title), ...arr(obj(article.content).blocks).map((b) => text(obj(b).text))].filter(Boolean).join('\n');
      };
      if (!t.id) throw new Error('príspevok nie je dostupný');
      const quote = obj(t.quote);
      out.author = text(obj(t.author).name) || text(obj(t.author).screen_name);
      out.text = [body(t), quote.id ? `Citované (${text(obj(quote.author).name)}): ${body(quote)}` : ''].filter(Boolean).join('\n');
      const media = [t, quote].flatMap((x) => arr(obj(x.media).all)).map(obj);
      for (const [i, m] of media.entries()) {
        const mp4 = arr(m.formats).map(obj).filter((f) => f.container === 'mp4').sort((a, b) => Number(b.bitrate) - Number(a.bitrate));
        const url = m.type === 'photo' ? text(m.url) : text((mp4.find((f) => Number(f.bitrate) <= 2_500_000) ?? mp4.at(-1))?.url) || text(m.url);
        await attempt(`${m.type === 'photo' ? 'obrázok' : 'video'} ${i + 1}`, async () => void (m.type === 'photo' ? await picture(url) : await watch(io.save((await io.get(url)).body))));
      }
    });
    return out;
  }
  if (['instagram', 'youtube', 'tiktok', 'facebook'].includes(item.kind)) {
    let info: Record<string, unknown> = {};
    const opened = await attempt('príspevok', async () => {
      info = await io.ytdlp(item.link);
    });
    const parts = arr(info.entries).filter(isRecord);
    out.author = text(info.uploader) || text(info.channel) || text(parts[0]?.uploader);
    const title = /^(?:Video|Post) by /.test(text(info.title)) ? '' : text(info.title);
    const caption = text(info.description) || text(parts[0]?.description);
    out.text = [caption.startsWith(title) ? '' : title, caption].filter(Boolean).join('\n');
    if (item.kind === 'youtube' && opened) {
      const long = Number(info.duration) > LONG;
      if (long) out.notes.push('dlhé video: obraz sa nečítal');
      await attempt('video', async () => watch(await io.ytdlpFile(item.link, long)));
      return out;
    }
    const one = async (part: Record<string, unknown>, i: number) => {
      const n = parts.length ? ` ${i + 1}/${parts.length}` : '';
      const from = streams(part);
      // The video his message carries saves a download; a carousel's message has only its first picture.
      if (from.length && !parts.length && item.file && await attempt('video zo správy', async () => watch(await io.file(item.file)))) return;
      if (from.length) for (const url of from) await attempt(`video${n}`, async () => watch(io.save((await io.get(url)).body)));
      else {
        const shots = arr(part.thumbnails).map(obj).sort((a, b) => (Number(b.width) || 0) - (Number(a.width) || 0));
        const url = text(part.thumbnail) || text(shots[0]?.url);
        await attempt(`obrázok${n}`, async () => {
          if (!url) throw new Error('príspevok ho neukázal');
          await picture(url);
        });
      }
    };
    for (const [i, part] of (parts.length ? parts : opened ? [info] : []).entries()) await one(part, i);
    if (!opened) {
      // What is at hand without the site: the card the link reader kept and the file in the message.
      out.text = await io.card(item.link).catch(() => '');
      if (item.file) await attempt('súbor zo správy', async () => {
        const path = await io.file(item.file), v = await io.probe(path);
        if (v.picture && v.seconds > 0) await watch(path);
        else out.images.push(await io.ocr(path));
      });
    }
    return out;
  }
  await attempt('stránka', async () => {
    const page = await io.get(item.link);
    if (/^image\//.test(page.type)) return void out.images.push(await io.ocr(io.save(page.body)));
    if (!/html|text\/plain|json|xml|markdown/.test(page.type)) throw new Error(`${page.type || 'neznámy súbor'} sa nečíta`);
    const got = /html/.test(page.type) ? pageText(page.body.toString()) : { title: '', text: page.body.toString().slice(0, 12_000) };
    out.author = got.title;
    out.text = got.text;
    if (got.text.length < 200) out.text = [got.text, await io.card(item.link).catch(() => '')].filter(Boolean).join('\n');
    if (out.text.length < 40) throw new Error('stránka nedala žiadny text (asi sa skladá až v prehliadači alebo chce prihlásenie)');
  });
  return out;
}

/** The item with what was found; a failed try never takes away what an earlier one brought. */
export async function finish(item: Item, found: Found, run: string): Promise<Item> {
  const said = await Promise.allSettled(found.speech);
  const wrong = [...found.wrong, ...said.flatMap((s) => (s.status === 'rejected' ? [`prepis reči: ${why(s.reason)}`] : []))];
  const speech = said.flatMap((s) => (s.status === 'fulfilled' && s.value ? [s.value] : [])).join('\n');
  if (item.kind === 'photo' && !wrong.length && !readable(found.images)) found.notes.push('vo fotke sa nenašiel text (kresba, rukopis?): pozri ju');
  if (!wrong.length && item.kind !== 'photo' && !found.text && !speech && !readable(found.images)) wrong.push('nenašiel sa žiadny text ani reč');
  return { ...item, author: found.author || item.author, text: found.text || item.text, speech: speech || item.speech, images: readable(found.images) || item.images,
    state: wrong.length ? 'failed' : 'ok', reason: [...wrong, ...found.notes].join('; '), tries: item.tries + 1, run };
}

// ------------------------------------------------------------------ the real world outside

async function sh(cmd: string[], opts: { input?: Blob; timeoutS?: number } = {}) {
  const p = Bun.spawn(cmd, { stdin: opts.input ?? 'ignore', stdout: 'pipe', stderr: 'pipe', timeout: Math.ceil((opts.timeoutS ?? 180) * 1000), env: { ...process.env, OMP_THREAD_LIMIT: '1' } });
  const [out, err, code] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited]);
  if (code !== 0) throw new Error(/ERROR: (.*)/.exec(err)?.[1] ?? (err.trim().split('\n').at(-1) || `${cmd[0]} skončil s ${p.signalCode ?? code}`));
  return out;
}

/** The hottest sensor of this computer in °C, 0 when it has none. */
function heat() {
  const dir = '/sys/class/thermal';
  const zones = existsSync(dir) ? readdirSync(dir).filter((z) => z.startsWith('thermal_zone')) : [];
  return Math.max(0, ...zones.map((z) => {
    try {
      return Number(readFileSync(join(dir, z, 'temp'), 'utf8')) / 1000;
    } catch {
      return 0;
    }
  }));
}
/** Lets a hot computer cool, two minutes at most: another job may be what heats it. */
async function cool() {
  for (let i = 0; i < 24 && heat() > 82; i++) await Bun.sleep(5000);
}

// Runs on the weaker computers: a WAV on standard input, a line of JSON back. It waits while the computer is hot.
const LISTENER = `import glob, io, json, os, sys, time, wave
os.nice(10)
import numpy as np
from faster_whisper import WhisperModel
def heat():
    t = [0]
    for p in glob.glob('/sys/class/thermal/thermal_zone*/temp'):
        try: t.append(int(open(p).read()) / 1000)
        except Exception: pass
    return max(t)
w = wave.open(io.BytesIO(sys.stdin.buffer.read()))
x = np.frombuffer(w.readframes(w.getnframes()), np.int16).astype(np.float32) / 32768
m = WhisperModel('small', device='cpu', compute_type='int8', cpu_threads=3)
parts, info = m.transcribe(x, vad_filter=True, beam_size=5, condition_on_previous_text=False)
said = []
for p in parts:
    said.append(p.text.strip())
    while heat() > 85: time.sleep(5)
print(json.dumps({'language': info.language, 'text': ' '.join(said)}))
`;
const SPEECH_DIR = '.local/share/weft-prepis';
const SETUP = `set -e; export PATH="$HOME/.local/bin:$PATH"; mkdir -p ~/${SPEECH_DIR}; cd ~/${SPEECH_DIR}
[ -e venv/ready-1 ] || { rm -rf venv; uv venv -q --python 3.12 venv; uv pip install -q --python venv/bin/python faster-whisper==1.2.1 numpy; touch venv/ready-1; }
cat > listen.py`;

/** Speech to text on the computers of `hosts`, one recording on each at a time. */
export class Listeners {
  private free: string[] = [];
  private waiting: ((host: string) => void)[] = [];
  private up = 0;
  constructor(readonly hosts: string[], readonly run = sh) {}

  private ssh = (host: string, command: string) => ['ssh', '-o', 'BatchMode=yes', '-o', 'ConnectTimeout=8', '-o', 'ServerAliveInterval=15', host, command];

  /** Prepares each computer (the first time a few minutes); says which cannot be used and why. */
  async start() {
    const no: string[] = [];
    await Promise.all(this.hosts.map(async (host) => {
      try {
        await this.run(this.ssh(host, SETUP), { input: new Blob([LISTENER]), timeoutS: 900 });
        this.up++;
        this.give(host);
      } catch (e) {
        no.push(`${host}: ${why(e)}`);
      }
    }));
    return { up: this.up, no };
  }

  private give(host: string) {
    const next = this.waiting.shift();
    if (next) next(host);
    else this.free.push(host);
  }
  private take = () => (this.free.length ? Promise.resolve(this.free.shift()!) : new Promise<string>((r) => this.waiting.push(r)));

  async hear(wav: Blob, seconds: number) {
    if (!this.up) throw new Error('žiadny počítač na prepis neodpovedá');
    for (let left = 2; ; left--) {
      const host = await this.take();
      try {
        const got = obj(JSON.parse(await this.run(this.ssh(host, `cd ~/${SPEECH_DIR} && HF_HUB_DISABLE_TELEMETRY=1 venv/bin/python listen.py`), { input: wav, timeoutS: 600 + seconds * 10 })));
        return text(got.text) ? `[${text(got.language)}] ${text(got.text)}` : '';
      } catch (e) {
        if (left <= 1) throw e;
      } finally {
        this.give(host);
      }
    }
  }
}

/** What Instagram answered in this run and when it was asked, for all its items together. */
export type Gate = { refused: number; next: number };

export function realIo(opts: { dir: string; gate: Gate; listeners: Listeners; file: (id: string) => Promise<Buffer>; card: (url: string) => Promise<string>; pauseMs?: number }): Io {
  const gate = opts.gate;
  let n = 0;
  const path = (ext = '') => join(opts.dir, `${++n}${ext}`);
  const save = (body: Buffer) => {
    const p = path();
    writeFileSync(p, body);
    return p;
  };
  const isInstagram = (url: string) => keyOf(url).startsWith('instagram:');
  return {
    save,
    async ytdlp(url) {
      const ig = isInstagram(url);
      if (ig && gate.refused >= 3) throw new Error('Instagram teraz odmieta čítanie bez prihlásenia, ďalšie sa ho v tomto behu nepýtajú');
      if (ig) {
        await Bun.sleep(Math.max(0, gate.next - Date.now()));
        gate.next = Date.now() + (opts.pauseMs ?? 5000);
      }
      try {
        const info = obj(JSON.parse(await sh(['yt-dlp', '--ignore-config', '--ignore-no-formats-error', '--no-playlist', '--no-warnings', '--dump-single-json', '--', url])));
        if (ig) gate.refused = 0;
        return info;
      } catch (e) {
        if (ig) gate.refused++;
        throw e;
      }
    },
    async ytdlpFile(url, soundOnly) {
      const p = path();
      await sh(['yt-dlp', '--ignore-config', '-q', '--no-warnings', '--no-playlist', '-f', soundOnly ? 'ba/b' : 'b[height<=720]/bv*[height<=720]+ba/b', '--max-filesize', '400M', '-o', `${p}.%(ext)s`, '--', url], { timeoutS: 900 });
      const made = readdirSync(opts.dir).find((f) => f.startsWith(`${basename(p)}.`));
      if (!made) throw new Error('video sa nestiahlo (väčšie ako 400 MB?)');
      return join(opts.dir, made);
    },
    async get(url) {
      const res = await publicGet(url, { headers: { 'User-Agent': 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36', Accept: '*/*' }, timeoutMs: 60_000, maxBytes: 200 * 1024 * 1024 });
      if (res.status < 200 || res.status > 299) throw new Error(`server odpovedal ${res.status}`);
      return { type: String(res.headers['content-type'] ?? ''), body: res.body, url: res.url };
    },
    file: async (id) => save(await opts.file(id)),
    card: opts.card,
    async probe(p) {
      const info = obj(JSON.parse(await sh(['ffprobe', '-v', 'error', '-show_entries', 'format=duration:stream=codec_type', '-of', 'json', p])));
      const kinds = arr(info.streams).map((s) => obj(s).codec_type);
      return { path: p, seconds: Number(obj(info.format).duration) || 0, sound: kinds.includes('audio'), picture: kinds.includes('video') };
    },
    async frames(v) {
      const count = Math.max(6, Math.min(16, Math.round(v.seconds / 5)));
      const out = (await three(Array.from({ length: count }, (_, i) => i), async (i) => {
        const p = path('.jpg');
        await cool();
        await sh(['ffmpeg', '-v', 'error', '-y', '-threads', '1', '-ss', String((v.seconds * (i + 0.5)) / count), '-i', v.path, '-frames:v', '1', '-vf', 'scale=960:-2', p]);
        return p;
      })).filter((p) => existsSync(p));
      if (!out.length) throw new Error('z videa sa nedal vybrať obraz');
      return out;
    },
    async ocr(p) {
      await cool();
      return sh(['nice', 'tesseract', p, '-', '-l', 'eng+slk']);
    },
    async speech(v) {
      const p = path('.wav');
      await sh(['ffmpeg', '-v', 'error', '-y', '-threads', '2', '-i', v.path, '-vn', '-ac', '1', '-ar', '16000', p], { timeoutS: 600 });
      return opts.listeners.hear(new Blob([await readFile(p)]), v.seconds);
    },
  };
}

// ------------------------------------------------------------------ the file and a run

export class Store {
  readonly file: string;
  items: Item[] = [];
  constructor(readonly dir: string) {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    this.file = join(dir, 'polozky.jsonl');
    if (existsSync(this.file)) this.items = readFileSync(this.file, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l) as Item);
  }

  /** Puts items in (the same id replaces its line) and writes the file whole, so a killed run leaves a good one. */
  put(...items: Item[]) {
    const all = new Map(this.items.map((x) => [x.id, x]));
    for (const x of items) all.set(x.id, x);
    this.items = [...all.values()].sort((a, b) => a.ts - b.ts);
    const next = `${this.file}.next`;
    writeFileSync(next, this.items.map((x) => `${JSON.stringify(x)}\n`).join(''), { mode: 0o600 });
    chmodSync(next, 0o600);
    renameSync(next, this.file);
  }

  /** Where reading starts: `days` back when said; else what came late to the last week, never before the first line. */
  since(days: number | null, now: number) {
    if (days !== null || !this.items.length) return now - (days ?? 7) * DAY;
    return Math.max(this.items[0]!.ts, this.items.at(-1)!.ts - 7 * DAY);
  }

  /** One run at a time; a lock whose process is gone does not count. */
  lock() {
    const path = join(this.dir, 'lock');
    const alive = (pid: number) => {
      try {
        return pid > 0 && process.kill(pid, 0);
      } catch {
        return false;
      }
    };
    if (existsSync(path) && !alive(Number(readFileSync(path, 'utf8')))) unlinkSync(path);
    try {
      writeFileSync(path, String(process.pid), { flag: 'wx' });
    } catch {
      return null;
    }
    return () => rmSync(path, { force: true });
  }
}

export type Report = { file: string; run: string; prepared: Item[]; failed: Item[]; waiting: number };

/** One run: reads, prepares what is new and what failed before, writes each line as soon as it is ready. */
export async function collect(opts: {
  store: Store; messages: (since: number) => Promise<Said[]>; days: number | null; retry: boolean; note: (text: string) => void;
  temp: string; io: (dir: string) => Io; ready: () => Promise<{ up: number; no: string[] }>; now?: number;
  /** Called after what needs no reading and then after each item, which are then made ready one at a time. */
  each?: () => Promise<void>;
}): Promise<Report> {
  const { store, note } = opts, now = opts.now ?? Date.now(), run = new Date(now).toISOString();
  // A post and the words sent right after it belong together: the last minute waits for the next run.
  const messages = (await opts.messages(store.since(opts.days, now))).filter((m) => m.ts < now - MIN);
  const { items, noted } = pick(messages, store.items);
  const again = store.items.filter((x) => due(x, now) || (opts.retry && x.state === 'failed' && (x.link || x.file)));
  const plain = items.filter((x) => x.state !== 'ok' || x.kind === 'note').map((x) => ({ ...x, run }));
  const work = [...items.filter((x) => x.state === 'ok' && x.kind !== 'note'), ...again];
  const done: Item[] = [...plain, ...noted.map((x) => ({ ...x, run }))];
  if (done.length) store.put(...done);
  if (work.some((x) => x.kind !== 'photo')) {
    const { up, no } = await opts.ready();
    for (const x of no) note(`weft: na prepis reči sa nedá použiť ${x}\n`);
    // With somebody waiting for each item, a post without its speech is better than none.
    if (!up && !opts.each) throw new Error(`reč nemá kto prepísať, nič sa nesťahovalo (${no.join('; ')})`);
  }
  await opts.each?.();
  rmSync(opts.temp, { recursive: true, force: true }); // a killed run's leftovers
  mkdirSync(opts.temp, { recursive: true, mode: 0o700 });
  let n = 0;
  const same = new Map<string, Promise<Item>>(); // a post he sent twice is read once
  const good = new Map(store.items.filter((x) => x.link && x.state === 'ok').map((x) => [keyOf(x.link), x]));
  const last: Promise<unknown>[] = [];
  for (const item of work) {
    const key = item.link && keyOf(item.link);
    const twin = key ? same.get(key) ?? (good.has(key) ? Promise.resolve(good.get(key)!) : undefined) : undefined;
    const dir = mkdtempSync(join(opts.temp, 'item-'));
    // The pictures are read one item after another here, speech meanwhile elsewhere.
    const found = twin ? null : await find(item, opts.io(dir));
    const ready = (found ? finish(item, found, run) : twin!.then((t): Item => ({ ...item, author: t.author, text: t.text, speech: t.speech, images: t.images, state: t.state, reason: t.reason, tries: item.tries + 1, run })))
      .then((x) => {
        store.put(x);
        done.push(x);
        note(`weft: ${++n}/${work.length} ${x.date} ${x.kind} ${x.state === 'ok' ? 'hotové' : `nevyšlo: ${x.reason}`}\n`);
        return x;
      }).finally(() => rmSync(dir, { recursive: true, force: true }));
    if (key && !twin) same.set(key, ready);
    ready.catch(() => {}); // told by the wait below
    last.push(ready);
    if (opts.each) {
      await ready;
      await opts.each();
    }
  }
  await Promise.all(last);
  const failed = store.items.filter((x) => x.state === 'failed');
  return { file: store.file, run, prepared: done.sort((a, b) => a.ts - b.ts), failed, waiting: failed.filter((x) => x.tries < MAX_TRIES).length };
}

export function report(r: Report) {
  const count = (s: State) => r.prepared.filter((x) => x.state === s).length;
  const old = r.failed.filter((x) => x.run !== r.run && x.tries < MAX_TRIES);
  const line = (x: Item) => `  ${x.date}  ${x.link || x.kind}  ${x.reason}${x.tries >= MAX_TRIES ? ' (už sa neskúša)' : ''}`;
  return [
    r.prepared.length ? `pripravené: ${count('ok')}, zámerne vynechané: ${count('skipped')}, nevyšlo: ${count('failed')}` : 'nič nové',
    ...r.prepared.filter((x) => x.state !== 'ok').map(line),
    ...(old.length ? [`nevyšlo skôr: ${old.length}`, ...old.map(line)] : []),
    r.file,
  ];
}
