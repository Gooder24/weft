// Weft's judge for calendar suggestions: is a message with a time a plan to put into the calendar?
//
//   POST /_when/judge {"text": "...", "when": "št 19. 11. 17:00"}  ->  {"plan": true, "title": "Tréning"}
//   POST /_when/reply {"text": "..."}                              ->  {"reply": true}
//
// app/src/when.ts finds the time on the device; this only answers what words cannot: "zajtra o 17:00 tréning, nemôžem
// ostať dlho" is a plan, "tréning sa presúva" and "pošlem ti video, preskoč na 12:34" are not. A small language model
// runs on asus itself (llama.cpp's llama-server, unit matrix-spike-when-llm, set up by setup.sh), so the text never
// leaves Karchi's machines. For the people of this server, checked with the homeserver. Only the verdict is kept, by a
// hash of the text and time (neither the text nor the title) in state/judged.sqlite; one question is asked of the
// model at a time, and when it is busy or down the app falls back to what when.ts alone would offer.
//
// The second question is for „Bez odpovede“ in Labs: does the sender wait for an answer? app/src/attention.ts knows
// question marks and the usual words; "kedy mám prísť" has neither. On 40 made-up Slovak messages without a question
// mark, 20 of them waiting for an answer, the rule found 1 and this model all 20 with 2 false (2026-12-25; Laya, a
// classifier of 322 M parameters, found 7 with 2 false).
//
//   bun server/when/index.ts ask "text" "when"   asks the model once (no cache), for checks
//   bun server/when/index.ts reply "text"        the same for the second question
import { createHash } from 'node:crypto';
import { chmodSync, mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import type { Database } from 'bun:sqlite';
import type { Service } from '../api/service.ts';
import { env, envInt } from '../lib/config.ts';
import { bearer, fail, json } from '../lib/http.ts';
import { isRecord, pySlice, truthy } from '../lib/py.ts';
import { openDb } from '../lib/sqlite.ts';
import { Limit, Users } from '../lib/users.ts';

const PROMPT = `You read one chat message (Slovak or English) and decide whether it states a plan, appointment or \
deadline that its reader would put into a calendar at the time given. The time was read from the message already.

Answer plan=false when the message cancels, refuses or moves the event without giving this as the new time, when it \
is past, only a wish or a question about something else, a score or a guess, a time inside a video or a song, an \
amount, or something sent or done at that time rather than an event. A plan stays a plan when the writer only adds \
that they cannot stay long or will be late. When it says the event was moved (presunuli, posunuli mi termín, moved, \
rescheduled) and still names the time read, that is its new time: a plan.

Examples: "V piatok o 18:00 krúžok, prídem neskôr" is a plan; "Krúžok v piatok o 18:00 odpadá" is not; "Party on \
Saturday at 8, I'll leave early" is a plan; "I'll send you the notes on Saturday at 8" is not; "Krúžok presunuli na \
štvrtok o 16:00" is a plan; "The meeting moved from Friday at 3, new date TBD" is not; "Zajtra o 7 futbal?" and \
"Lunch on Friday at 12?" are plans (a question that proposes or confirms the meeting is a plan).

title: what happens, 1 to 5 words in the message's language, without the day or time, first letter capital \
("Tréning", "Diktát zo slovenčiny", "Dinner with Anna"). Empty when the message names nothing.`;

const SCHEMA = {
  type: 'object',
  properties: { plan: { type: 'boolean' }, title: { type: 'string', maxLength: 60 } },
  required: ['plan', 'title'],
};

const REPLY_PROMPT = `You read one chat message, mostly Slovak and often without a question mark, and say what kind of \
message it is.

question: asks the reader something, also indirectly or without "?" ("Kde si", "Rád by som vedel, či prídete")
request: wants the reader to do, send, find or decide something ("Pošli mi to heslo na wifi", "Potrebujem od teba ten podpis")
offer: offers something the reader has to accept or refuse ("Môžem ťa zviezť, ak chceš")
info: tells news, a plan or a state, also when it concerns the reader ("Už idem", "Zajtra nás bude päť", "Začnite bez Petra")
done: something is finished, sent, attached or fixed ("Balík je na pošte", "Tu máš tie fotky")
thanks: thanks or praise
agreement: a confirmation, an agreement, a refusal or an answer ("Super, tak dohodnuté", "Neviem")
reaction: laughter, surprise, a joke, a feeling
greeting: a greeting, a wish, a goodbye, an apology ("Dúfam, že sa máš dobre")
notice: an advert, a code, an automatic or mass message`;

// The kind, not yes or no: asked for yes or no, the same model said yes to 12 of 44 made-up messages that ask nothing,
// asked for the kind to 2 (2026-12-25; it finds 41 of 44 that do ask).
const ASKING = ['question', 'request', 'offer'];
const KINDS = [...ASKING, 'info', 'done', 'thanks', 'agreement', 'reaction', 'greeting', 'notice'];
const REPLY_SCHEMA = { type: 'object', properties: { kind: { type: 'string', enum: KINDS } }, required: ['kind'] };

type Verdict = { plan: boolean; title: string | null };

/** The model's answer as an object; throws when it cannot answer now. */
async function answer(llm: string, prompt: string, schema: unknown, content: string, maxTokens: number, timeoutMs: number) {
  const res = await fetch(`${llm}/v1/chat/completions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      messages: [{ role: 'system', content: prompt }, { role: 'user', content }],
      temperature: 0, max_tokens: maxTokens, cache_prompt: true,
      response_format: { type: 'json_schema', json_schema: { name: 'judgement', schema } },
    }),
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) throw new Error(`model ${res.status}`);
  const data: unknown = await res.json();
  const out: unknown = JSON.parse(String((data as { choices?: { message?: { content?: unknown } }[] }).choices?.[0]?.message?.content));
  if (!isRecord(out)) throw new Error('model answered no object');
  return out;
}

export async function ask(llm: string, text: string, when: string, timeoutMs: number): Promise<Verdict> {
  const out = await answer(llm, PROMPT, SCHEMA, `Message: ${text}\nTime read from it: ${when}`, 48, timeoutMs);
  const title = pySlice(String(truthy(out.title) ? out.title : '').split(/\s+/).filter(Boolean).join(' '), 60);
  return { plan: truthy(out.plan), title: title || null };
}

/** Whether the sender waits for an answer, as `plan`. */
export async function askReply(llm: string, text: string, timeoutMs: number): Promise<Verdict> {
  const out = await answer(llm, REPLY_PROMPT, REPLY_SCHEMA, `Message: ${text}`, 24, timeoutMs);
  if (typeof out.kind !== 'string' || !KINDS.includes(out.kind)) throw new Error('model answered no verdict');
  return { plan: ASKING.includes(out.kind), title: null };
}

/** One holder at a time; a waiter may give up after a while. */
class Turn {
  ownerWaiting = 0; // the owner's questions waiting for the model: others then wait their turn
  private busy = false;
  private queue: (() => void)[] = [];
  tryTake() {
    if (this.busy) return false;
    this.busy = true;
    return true;
  }
  take(timeoutMs: number) {
    if (this.tryTake()) return Promise.resolve(true);
    return new Promise<boolean>((resolve) => {
      const go = () => {
        clearTimeout(timer);
        resolve(true);
      };
      const timer = setTimeout(() => {
        this.queue = this.queue.filter((w) => w !== go);
        resolve(false);
      }, timeoutMs);
      this.queue.push(go);
    });
  }
  release() {
    const next = this.queue.shift();
    if (next) next(); // the turn passes on, still busy
    else this.busy = false;
  }
}

export class Judge {
  readonly db: Database;
  asked: { at: number; friend: boolean }[] = [];

  /** `file`: where this judge keeps its verdicts; `ask`: its question; `model`: the turn at the model, one for both. */
  constructor(readonly model: Turn, readonly opts: { state: string; file: string; ask: (text: string, when: string) => Promise<Verdict>; waitMs: number; perMinute: number }) {
    mkdirSync(opts.state, { recursive: true, mode: 0o700 });
    const path = join(opts.state, opts.file);
    this.db = openDb(path);
    chmodSync(path, 0o600);
    this.db.exec('create table if not exists verdicts (key text primary key, plan integer, at real)');
  }

  private kept(key: string): Verdict | null {
    const row = this.db.query<{ plan: number }, [string]>('select plan from verdicts where key = ?').get(key);
    // The title is not kept: the device falls back to its own.
    return row ? { plan: Boolean(row.plan), title: null } : null;
  }

  /** person: "" for the owner (his verdicts keep their keys), anyone else's Matrix ID, so a kept verdict never tells
   *  one person what another person's messages said. null when the model is busy or down. */
  async get(text: string, when: string, person = ''): Promise<Verdict | null> {
    const key = createHash('sha256').update(person ? `${person}\n${when}\n${text}` : `${when}\n${text}`).digest('hex');
    const known = this.kept(key);
    if (known) return known;
    // The owner waits for the model; anyone else asks only while it is free, so at most one of their questions (a few
    // seconds) is ever ahead of his.
    if (person) {
      if (this.model.ownerWaiting || !this.model.tryTake()) return null;
    } else {
      this.model.ownerWaiting++;
      let got: boolean;
      try {
        got = await this.model.take(this.opts.waitMs);
      } finally {
        this.model.ownerWaiting--;
      }
      if (!got) return null;
    }
    try {
      const meanwhile = this.kept(key); // asked meanwhile by another window
      if (meanwhile) return meanwhile;
      // The owner's minute counts only his questions; everyone else shares two thirds of it on top.
      const now = Date.now() / 1000;
      this.asked = this.asked.filter((a) => now - a.at < 60);
      const friend = Boolean(person);
      const cap = friend ? Math.max(1, Math.floor((this.opts.perMinute * 2) / 3)) : this.opts.perMinute;
      if (this.asked.filter((a) => a.friend === friend).length >= cap) return null;
      this.asked.push({ at: now, friend });
      let out: Verdict;
      try {
        out = await this.opts.ask(text, when);
      } catch {
        return null;
      }
      this.db.query('insert or replace into verdicts values (?, ?, ?)').run(key, out.plan ? 1 : 0, now);
      return out;
    } finally {
      this.model.release();
    }
  }
}

export function whenService(opts: { hs: string; owner: string; port: number; llm: string; state: string; waitMs?: number; perMinute?: number }) {
  const common = { state: opts.state, waitMs: opts.waitMs ?? 25_000, perMinute: opts.perMinute ?? 40 };
  const model = new Turn(); // one question to the model at a time
  const judge = new Judge(model, { ...common, file: 'judged.sqlite', ask: (text, when) => ask(opts.llm, text, when, common.waitMs) });
  const replies = new Judge(model, { ...common, file: 'replies.sqlite', ask: (text) => askReply(opts.llm, text, common.waitMs) });
  const users = new Users({ hs: opts.hs, owner: opts.owner });
  const asks = new Limit(120, 3600); // questions an hour of one person other than the owner: the model is shared
  const service: Service & { judge: Judge } = {
    name: 'when',
    port: opts.port,
    judge,
    async fetch(req) {
      const url = new URL(req.url);
      const reply = url.pathname === '/_when/reply';
      if (req.method !== 'POST' || (url.pathname !== '/_when/judge' && !reply)) return fail(404, 'not found');
      const user = await users.who(bearer(req));
      if (!user) return fail(401, "a token of this server's people only");
      const person = user === opts.owner ? '' : user;
      let text: string;
      let when: string;
      try {
        const raw = new Uint8Array(await req.arrayBuffer()).subarray(0, 8192);
        const body: unknown = raw.length ? JSON.parse(new TextDecoder().decode(raw)) : {};
        if (!isRecord(body)) throw new Error('not an object');
        const t = body.text;
        const w = reply ? '' : body.when;
        if ((typeof t !== 'string' && typeof t !== 'number') || (typeof w !== 'string' && typeof w !== 'number')) throw new Error('missing');
        [text, when] = [String(t), String(w)];
      } catch {
        return fail(400, reply ? 'text, please' : 'text and when, please');
      }
      if (!text.trim() || [...text].length > 500 || [...when].length > 60) return fail(400, 'text missing or too long');
      if (person && !asks.take(person)) return fail(503, 'the model is busy or down');
      const out = await (reply ? replies : judge).get(text, when, person);
      if (reply) return out ? json({ reply: out.plan }) : fail(503, 'the model is busy or down');
      return out ? json(out) : fail(503, 'the model is busy or down');
    },
  };
  return service;
}

export default function when() {
  return whenService({
    hs: env('WHEN_HS', 'http://127.0.0.1:8008'),
    owner: env('OWNER'), // the owner's Matrix ID, ~/.config/weft/weft.env
    port: envInt('WHEN_PORT', 29331),
    llm: env('WHEN_LLM', 'http://127.0.0.1:29332'),
    state: env('WHEN_STATE', join(homedir(), 'matrix-spike', 'when', 'state')),
  });
}

if (import.meta.main && process.argv[2] === 'ask') {
  console.log(JSON.stringify(await ask(env('WHEN_LLM', 'http://127.0.0.1:29332'), process.argv[3] ?? '', process.argv[4] ?? '', 25_000)));
}
if (import.meta.main && process.argv[2] === 'reply') {
  console.log(JSON.stringify({ reply: (await askReply(env('WHEN_LLM', 'http://127.0.0.1:29332'), process.argv[3] ?? '', 25_000)).plan }));
}
