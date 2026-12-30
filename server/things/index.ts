// What a link someone saved for themselves is about, for „Moje veci“ in Labs (app/src/main/61-labs.ts): the videos and
// posts Karchi sends to their own chat and to the board, sorted by topic.
//
//   POST /_things/sort {"links": [{"url": "https://…", "text": "what the message already says about it"}, …]}
//     -> {"sorted": {"<url>": {"group": "ai", "title": "…"}, …}, "waiting": 3}
//   GET /_things/advice?since=<ms>
//     -> {"at": <ms>, "answers": [{"id": "$event", "verdict": "worth", "text": "…", "by": "Claude Opus 5.6"}, …]}
//        what the AI said to what they sent themselves (server/cli/advice.ts writes the file), newer than `since`
//
// The app finds the links and says what the bridge knew of them; what is not sorted yet is worked through here in the
// background, in the order it came, and the app asks again. A link without words of its own (an Instagram reel comes
// with none) is read by the link reader (server/links), Instagram one page each 20 s and at most 60 a day, without an
// account: a burst of reads could get the address blocked. The topic comes from the model the calendar judge runs
// already (unit matrix-spike-when-llm), so nothing leaves asus. On 34 real captions sorted by hand first it agreed
// with 31; Laya, a classifier of 322 M parameters, with 17 (2026-12-25).
//
// For the owner only: the model and the reads are one person's worth. Kept in state/sorted.sqlite: a hash of the
// address, the topic and the title.
//
//   bun server/things/index.ts ask "caption"   the model's topic for a text, for checks
import { createHash } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, readFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import type { Database } from 'bun:sqlite';
import { logger, type Service } from '../api/service.ts';
import { env, envInt } from '../lib/config.ts';
import { bearer, body, fail, json } from '../lib/http.ts';
import { isRecord } from '../lib/py.ts';
import { openDb } from '../lib/sqlite.ts';
import { Users } from '../lib/users.ts';

/** `none`: the words do not say what it is about. */
export const GROUPS = ['ai', 'app', 'firma', 'predaj', 'rast', 'ine', 'none'] as const;
export type Group = (typeof GROUPS)[number];
export type Sorted = { group: Group; title: string };
type Link = { url: string; text: string };
/** What the link reader found: its words, `null` when the page has none to give, or a throw when it may later. */
export type Read = (url: string, token: string) => Promise<string | null>;

const PROMPT = `You sort posts a person saved for later. Read the post (author: caption) and answer with its group.
Groups:
ai - AI models, AI agents, Claude, tools and research about AI
app - programming, software, web and app design, open source code, security, hardware
firma - startups, founders, investors, funding, business ideas, running a company
predaj - marketing, selling, launching and promoting a product, content and social media
rast - learning, study, productivity, thinking, personal growth
ine - a clear topic that is none of the above
none - the caption does not say what the post is about
AI wins over app when the post is about AI.
Judge only the caption; the author's name says nothing about this post. When the caption is a mere reaction, a day \
number, a tease or a call to comment that names no topic, the group is none.
Examples: "Tom: day 12" is none; "ai.daily: wait for it" is none; "Eva | founder: comment YES and I'll send it" is \
none; "Tom: day 12 of learning Rust" is app; "Eva: how I found my first investor" is firma.`;

const SCHEMA = { type: 'object', properties: { group: { enum: GROUPS } }, required: ['group'] };

/** The model's topic; throws when it cannot answer now. */
export async function ask(llm: string, text: string, timeoutMs = 60_000): Promise<Group> {
  const res = await fetch(`${llm}/v1/chat/completions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      messages: [{ role: 'system', content: PROMPT }, { role: 'user', content: text.slice(0, 900) }],
      temperature: 0, max_tokens: 40, cache_prompt: true,
      response_format: { type: 'json_schema', json_schema: { name: 'topic', schema: SCHEMA } },
    }),
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) throw new Error(`model ${res.status}`);
  const data = (await res.json()) as { choices?: { message?: { content?: unknown } }[] };
  const out: unknown = JSON.parse(String(data.choices?.[0]?.message?.content));
  const group = isRecord(out) ? GROUPS.find((g) => g === out.group) : undefined;
  if (!group) throw new Error('model answered no group');
  return group;
}

/** The words of a card from the link reader as "author: caption": Instagram's title is `Name na Instagrame: "caption"`
 *  (or `on Instagram`), its description repeats it after the likes. */
export function wordsOf(card: Record<string, unknown>): string {
  const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
  const title = str(card.title), description = str(card.description);
  const author = isRecord(card.author) ? str(card.author.name) : '';
  if (card.platform === 'instagram') {
    const m = /^(.*?) (?:na Instagrame|on Instagram):?\s*:?\s*(?:["“”„]([\s\S]*?)["“”]?)?$/.exec(title);
    if (m) return m[2]?.trim() ? `${m[1]!.trim()}: ${m[2].trim()}` : '';
  }
  return [author && !title.includes(author) ? `${author}:` : '', title, description && !title.includes(description) ? description : ''].filter(Boolean).join(' ').trim();
}

/** One line to show: the caption without its author, hashtags and links, cut at a word. */
export function titleOf(words: string): string {
  const caption = words.replace(/^[^:\n]{1,60}: /, '').replace(/https?:\/\/\S+/g, '').replace(/(?:^|\s)#[\p{L}\p{N}_]+/gu, ' ').replace(/\s+/g, ' ').trim();
  const chars = [...caption];
  return chars.length <= 110 ? caption : `${chars.slice(0, 110).join('').replace(/\s+\S*$/, '')}…`;
}

const isInstagram = (url: string) => /(^|\.)instagram\.com$/.test(new URL(url).hostname);
const DAY = 86_400;

export class Sorter {
  readonly db: Database;
  private queue = new Map<string, Link & { token: string }>(); // by key, in the order asked
  private later = new Map<string, number>(); // what could not be read, until when it is not tried again
  private reads: number[] = []; // when Instagram was read
  private working: string | null = null; // the key being sorted now
  private running: Promise<void> | null = null;
  private stopped = false;
  private log = logger('things');

  constructor(readonly opts: { state: string; read: Read; ask: (text: string) => Promise<Group>; gapMs: number; perDay: number }) {
    mkdirSync(opts.state, { recursive: true, mode: 0o700 });
    const path = join(opts.state, 'sorted.sqlite');
    this.db = openDb(path);
    chmodSync(path, 0o600);
    this.db.exec('create table if not exists sorted (key text primary key, topic text, title text, at real)');
  }

  private key = (url: string) => createHash('sha256').update(url).digest('hex');
  private kept(key: string): Sorted | null {
    const row = this.db.query<{ topic: Group; title: string }, [string]>('select topic, title from sorted where key = ?').get(key);
    return row ? { group: row.topic, title: row.title } : null;
  }

  /** What is sorted already; the rest waits its turn. */
  sort(links: Link[], token: string) {
    const sorted: Record<string, Sorted> = {};
    const now = Date.now() / 1000;
    for (const link of links) {
      const key = this.key(link.url);
      const known = this.kept(key);
      if (known) sorted[link.url] = known;
      else if (key !== this.working && (this.later.get(key) ?? 0) <= now) this.queue.set(key, { ...link, token });
    }
    if (this.queue.size && !this.stopped) this.running ??= this.work().finally(() => { this.running = null; });
    return { sorted, waiting: this.queue.size + (this.working ? 1 : 0) };
  }

  /** Waits until nothing is worked on (tests). */
  idle = () => this.running ?? Promise.resolve();
  stop() { this.stopped = true; }

  private async work() {
    while (this.queue.size && !this.stopped) {
      const now = Date.now() / 1000;
      this.reads = this.reads.filter((t) => now - t < DAY);
      const next = (this.reads.at(-1) ?? 0) + this.opts.gapMs / 1000;
      // What needs no Instagram goes on while Instagram waits for its turn.
      const all = [...this.queue];
      const pick = all.find(([, l]) => l.text || !isInstagram(l.url)) ?? (this.reads.length < this.opts.perDay ? all[0] : undefined);
      if (!pick) { // the day's reads are used up: the app brings these again
        this.queue.clear();
        return;
      }
      const [key, link] = pick;
      const instagram = !link.text && isInstagram(link.url);
      if (instagram && next > now) {
        await Bun.sleep(Math.min(1000, (next - now) * 1000));
        continue;
      }
      this.queue.delete(key);
      this.working = key;
      try {
        let words: string | null = link.text;
        if (!words) {
          if (instagram) this.reads.push(now);
          words = await this.opts.read(link.url, link.token);
        }
        // Fewer than three letters in a row anywhere (an emoji, nothing) says nothing: the model is not asked to guess.
        const group = words && /\p{L}{3}/u.test(words.replace(/^[^:\n]{1,60}: /, '')) ? await this.opts.ask(words) : 'none';
        this.db.query('insert or replace into sorted values (?, ?, ?, ?)').run(key, group, titleOf(words ?? ''), now);
      } catch (e) {
        this.log.error('not sorted now:', e instanceof Error ? e.message : e);
        this.later.set(key, Date.now() / 1000 + 3600);
      } finally {
        this.working = null;
      }
    }
  }
}

type Told = { id: string; at: number; upd?: number; verdict: string; text: string; by: string; kind?: string; truth?: unknown };
const toldAt = (a: Told) => Math.max(a.at, a.upd ?? 0);
/** The AI's answers in `file`, read again once it changed. `none` has no words: Weft then takes down what stood there. */
export function adviceOf(file: string) {
  let read = '', all: Told[] = [];
  return (since: number) => {
    const s = existsSync(file) ? statSync(file) : null, mark = s ? `${s.mtimeMs}|${s.size}|${s.ino}` : '';
    if (mark !== read) {
      all = s ? readFileSync(file, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l) as Told) : [];
      read = mark;
    }
    const answers = all.filter((a) => toldAt(a) > since).map(({ id, verdict, text, by, kind, truth }) => ({ id, verdict, text, by, ...(kind ? { kind } : {}), ...(truth ? { truth } : {}) }));
    return { at: all.reduce((n, a) => Math.max(n, toldAt(a)), 0), answers };
  };
}

export function thingsService(opts: { advice?: string; hs: string; owner: string; port: number; state: string; read: Read; ask: (text: string) => Promise<Group>; gapMs?: number; perDay?: number }) {
  const sorter = new Sorter({ state: opts.state, read: opts.read, ask: opts.ask, gapMs: opts.gapMs ?? 20_000, perDay: opts.perDay ?? 60 });
  const users = new Users({ hs: opts.hs, owner: opts.owner });
  const told = adviceOf(opts.advice ?? '');
  const service: Service & { sorter: Sorter } = {
    name: 'things',
    port: opts.port,
    sorter,
    async fetch(req) {
      const url = new URL(req.url), advice = req.method === 'GET' && url.pathname === '/_things/advice';
      if (!advice && (req.method !== 'POST' || url.pathname !== '/_things/sort')) return fail(404, 'not found');
      const token = bearer(req);
      const user = await users.who(token);
      if (!user) return fail(401, "a token of this server's people only");
      if (user !== opts.owner) return fail(404, 'not found'); // as for any service this server does not offer the account
      if (advice) return json(told(Number(url.searchParams.get('since')) || 0));
      const links = (await body(req))?.links;
      if (!Array.isArray(links) || links.length > 500) return fail(400, 'links, please (at most 500)');
      const good: Link[] = [];
      for (const l of links) {
        if (!isRecord(l) || typeof l.url !== 'string' || l.url.length > 2048 || !/^https?:\/\//.test(l.url) || !URL.canParse(l.url)) return fail(400, 'a link is not an address');
        good.push({ url: l.url, text: typeof l.text === 'string' ? l.text.trim().slice(0, 1500) : '' });
      }
      return json(sorter.sort(good, token));
    },
    stop: () => sorter.stop(),
  };
  return service;
}

/** The link reader's answer for the caller: it caches a page for a day, so a card opened in Weft is not read twice. */
export const linkReader = (base: string): Read => async (url, token) => {
  const res = await fetch(`${base}/_links/resolve?url=${encodeURIComponent(url)}`, { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(40_000) });
  if (!res.ok) throw new Error(`link reader ${res.status}`);
  const card: unknown = await res.json();
  if (!isRecord(card)) throw new Error('link reader answered no card');
  if (['ok', 'partial'].includes(String(card.status))) return wordsOf(card);
  if (['not_found', 'private', 'unsupported', 'blocked'].includes(String(card.status))) return null;
  throw new Error(`link reader: ${String(card.status)}`);
};

export default function things() {
  const llm = env('THINGS_LLM', 'http://127.0.0.1:29332');
  return thingsService({
    hs: env('THINGS_HS', 'http://127.0.0.1:8008'),
    owner: env('OWNER'), // the owner's Matrix ID, ~/.config/weft/weft.env
    port: envInt('THINGS_PORT', 29339),
    state: env('THINGS_STATE', join(homedir(), 'matrix-spike', 'things', 'state')),
    advice: env('ADVICE_FILE', join(homedir(), 'matrix-spike', 'selfinbox', 'odpovede.jsonl')),
    read: linkReader(env('THINGS_LINKS', 'http://127.0.0.1:29329')),
    ask: (text) => ask(llm, text),
  });
}

if (import.meta.main && process.argv[2] === 'ask') {
  console.log(await ask(env('THINGS_LLM', 'http://127.0.0.1:29332'), process.argv[3] ?? ''));
}
