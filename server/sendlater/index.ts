// Weft's "send later": sends Karchi's scheduled messages when they come due, whether Weft is open or not.
//
// Weft keeps them in his account data under sk.karchi.sendlater as {"items": [{id, room, at, seq, content}]}, `at` in
// ms. An item with `gap` (ms, Rozoslať) is paced: its batch goes only `gap` after the last paced batch of the same
// network (`net`, else its room) went, so a list due all at once after an outage still goes out one by one. This waits
// on /sync for changes to that list (or until the next one is due), sends each due item with its id as the transaction
// id, so a retry after a crash cannot send it twice, and marks it sent (or failed, with the server's error). Weft shows
// what is still waiting and can cancel it or move it to now. Its own device logs in once with a token from
// mint-login-token.py; the token stays in ~/matrix-spike/sendlater/token (0600).
//
// Every other person of this server gets the same, as themselves: their Weft says hello (POST /_sendlater/hello on
// 127.0.0.1:29336 behind Caddy, with their Matrix token) the first time it schedules something, and from then on this
// watches their list too, acting as them through the double puppet's appservice token (DOUBLEPUPPET_TOKEN_FILE). Whom
// it watches is kept in ~/matrix-spike/sendlater/people.json (0600).
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import type { Service } from '../api/service.ts';
import { logger } from '../api/service.ts';
import { env, envInt, expandHome } from '../lib/config.ts';
import { bearer, json } from '../lib/http.ts';
import { Users } from '../lib/users.ts';

export const KEY = 'sk.karchi.sendlater';
const KEEP_DONE_MS = 7 * 24 * 3600e3; // sent and failed items stay a week, so Weft can still say what happened
const log = logger('sendlater');

type Json = Record<string, unknown>;
export type Item = Json & { id: string; room: string };
type Results = Record<string, Json>;

const isRecord = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v);
/** Python's truth, which the list was written for: 0, "", [], {} and null are false. */
const t = (v: unknown) => (Array.isArray(v) ? v.length > 0 : isRecord(v) ? Object.keys(v).length > 0 : Boolean(v));
/** `(v or {})` for a value that is an object or nothing. */
const obj = (v: unknown): Json => (isRecord(v) ? v : {});
const num = (v: unknown) => (typeof v === 'number' ? v : 0);
const isNum = (v: unknown) => v === undefined || v === null || typeof v === 'number';
/** An item Weft could have written: its content an object, `at` a number, `gap` and `seq` numbers when given. Any
 *  other is never sent (Python's service stopped at it). */
const wellFormed = (it: Item) => isRecord(it.content) && typeof it.at === 'number' && isNum(it.gap) && isNum(it.seq);
/** Python's urllib.parse.quote(s, safe=""): also ! ' ( ) * are escaped, so ids and paths come out the same. */
export const q = (s: string) => encodeURIComponent(s).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
/** Python's == on JSON values (key order does not matter). */
const same = (a: unknown, b: unknown): boolean => {
  if (Array.isArray(a) || Array.isArray(b)) return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((x, i) => same(x, b[i]));
  if (isRecord(a) || isRecord(b)) {
    if (!isRecord(a) || !isRecord(b)) return false;
    const ka = Object.keys(a);
    return ka.length === Object.keys(b).length && ka.every((k) => k in b && same(a[k], b[k]));
  }
  return a === b;
};

export class HttpError extends Error {
  constructor(readonly status: number, readonly body: Json) {
    super(`${status} ${String(body.errcode ?? '')}`);
  }
}

/** A token, or an appservice token acting as one person: every request then carries ?user_id= (the homeserver checks it). */
export type Token = string | { token: string; user: string };

export type Call = (method: string, path: string, body?: unknown, token?: Token, timeoutMs?: number) => Promise<unknown>;

export function homeserver(base: string): Call {
  return async (method, path, body, token, timeoutMs = 60_000) => {
    let bearerToken = typeof token === 'string' ? token : token?.token;
    if (token && typeof token !== 'string') path += `${path.includes('?') ? '&' : '?'}user_id=${q(token.user)}`;
    const res = await fetch(base + path, {
      method,
      body: body === undefined ? undefined : JSON.stringify(body),
      headers: { 'Content-Type': 'application/json', ...(bearerToken ? { Authorization: `Bearer ${bearerToken}` } : {}) },
      signal: AbortSignal.timeout(timeoutMs),
    });
    const text = await res.text();
    if (!res.ok) {
      let data: unknown = {};
      try {
        data = JSON.parse(text);
      } catch {
        data = {};
      }
      throw new HttpError(res.status, obj(data));
    }
    return JSON.parse(text);
  };
}

export async function items(call: Call, token: Token, user: string): Promise<Item[]> {
  try {
    const data = obj(await call('GET', `/_matrix/client/v3/user/${q(user)}/account_data/${KEY}`, undefined, token));
    return Array.isArray(data.items) ? (data.items as Item[]) : [];
  } catch (e) {
    if (e instanceof HttpError && e.status === 404) return [];
    throw e;
  }
}

/** Writes what happened onto the list as it is now on the server: Weft may have changed it meanwhile. */
async function mark(call: Call, token: Token, user: string, results: Results, now: number) {
  let current = await items(call, token, user);
  for (const it of current) if (it.id in results) Object.assign(it, results[it.id]);
  const legacy = (it: Item) => !t(it.batch) && !t(it.replyTo);
  const keep = (it: Item) => {
    const done = t(it.sent) ? it.sent : it.failed;
    if (!t(done) || now - num(done) < KEEP_DONE_MS) return true;
    // An older Weft's first part stays while a later part of its room waits: gone would read as cancelled (`orphan`).
    return legacy(it) && !t(it.seq) && current.some((x) => legacy(x) && t(x.seq) && x.room === it.room && !(t(x.sent) || t(x.failed)));
  };
  current = current.filter(keep);
  await call('PUT', `/_matrix/client/v3/user/${q(user)}/account_data/${KEY}`, { items: current }, token);
}

/** The room is bridged to Discord (its m.bridge state names the protocol). */
async function isDiscord(call: Call, token: Token, room: string) {
  const state = await call('GET', `/_matrix/client/v3/rooms/${q(room)}/state`, undefined, token);
  for (const ev of Array.isArray(state) ? state : []) {
    const e = obj(ev);
    if ((e.type === 'm.bridge' || e.type === 'uk.half-shot.bridge') && ['discordgo', 'discord'].includes(String(obj(obj(e.content).protocol).id))) return true;
  }
  return false;
}

const replyRel = (it: Item) => obj(obj(it.content)['m.relates_to'])['m.in_reply_to'];

/** Why a due Discord reply must not go out, or null. The bridge has no threads: a reply to a message from a Discord
 *  thread goes to the whole channel, and so may one whose target cannot be read any more. */
async function heldReply(call: Call, token: Token, it: Item) {
  // Weft names the reply on every item of a batch (`replyTo`), also on those that carry no reply themselves.
  const eventId = obj(replyRel(it)).event_id;
  const to = t(eventId) ? eventId : it.replyTo;
  if (!t(to) || !(await isDiscord(call, token, it.room))) return null;
  let ev: Json;
  try {
    ev = obj(await call('GET', `/_matrix/client/v3/rooms/${q(it.room)}/event/${q(String(to))}`, undefined, token));
  } catch (e) {
    if (e instanceof HttpError && (e.status === 429 || e.status >= 500)) throw e;
    if (!(e instanceof HttpError)) throw e;
    return 'the message it answers cannot be read, and the reply could go to the whole Discord channel';
  }
  if (!t(ev.content) || 'redacted_because' in obj(ev.unsigned) || obj(obj(ev.content)['m.relates_to']).rel_type === 'm.thread') {
    return 'a reply to a message from a Discord thread would go to the whole channel';
  }
  return null;
}

/** The items that carry the reply `it` was scheduled with, when `it` (a file or the text after the first part) does not
 *  carry it itself. Weft's batch: its part with the reply. An older Weft wrote no `batch`/`replyTo` and its `at` may
 *  have moved („Poslať teraz“), so its batch is not known: every unsent reply of the same room it wrote. */
function carriers(it: Item, every: Item[]) {
  if (t(replyRel(it))) return [];
  if (t(it.batch)) return every.filter((x) => x !== it && x.batch === it.batch && t(replyRel(x)));
  if (t(it.replyTo) || !t(it.seq)) return [];
  return every.filter((x) => x !== it && x.room === it.room && !t(x.batch) && !t(x.seq) && !t(x.sent) && t(replyRel(x)));
}

/** A later part an older Weft wrote (no `batch`) whose first part is gone from the list: cancelled, since a sent one
 *  stays listed. Whether that part carried a reply is not known any more. */
function orphan(it: Item, every: Item[]) {
  return !t(it.batch) && !t(it.replyTo) && t(it.seq) && !t(replyRel(it)) &&
    !every.some((x) => x !== it && x.room === it.room && !t(x.batch) && !t(x.seq));
}

const done = (x: Item, results: Results, k: 'sent' | 'failed') => (t(x[k]) ? x[k] : results[x.id]?.[k]);

/** When the last paced batch of `it`'s network went (ms), from the list and this round's results. */
function pacedLast(every: Item[], it: Item, results: Results) {
  const net = (x: Item) => (t(x.net) ? x.net : x.room);
  const went = every.filter((x) => t(x.gap) && net(x) === net(it)).map((x) => done(x, results, 'sent')).filter(t);
  return went.length ? Math.max(...went.map(num)) : 0;
}

/** null when a paced item may go now, "wait" while a part of its batch before it has not gone or (its first part)
 *  another batch of its network went less than `gap` ago, else why it must not go at all. */
function paced(every: Item[], it: Item, results: Results, now: number) {
  if (!t(it.gap)) return null;
  const mates = every.filter((x) => x !== it && t(it.batch) && x.batch === it.batch);
  const earlier = mates.filter((x) => num(x.seq) < num(it.seq));
  if (earlier.some((x) => t(done(x, results, 'failed')) && !t(done(x, results, 'sent')))) return 'the message before it did not go';
  if (earlier.length) return earlier.some((x) => !t(done(x, results, 'sent'))) ? 'wait' : null;
  if (mates.some((x) => t(done(x, results, 'sent')))) return null;
  return now - pacedLast(every, it, results) < num(it.gap) ? 'wait' : null;
}

/** Sends what is due at `now`. `clock` says the time each message goes (the service: the real one; a slow read of the
 *  list must not shorten a `gap`), by default `now` itself (tests). */
export async function sendDue(call: Call, token: Token, user: string, now: number, clock: () => number = () => now) {
  const every = await items(call, token, user);
  const due = every
    .filter((it) => wellFormed(it) && !t(it.sent) && !t(it.failed) && num(it.at) <= now)
    .sort((a, b) => num(a.at) - num(b.at) || num(a.seq) - num(b.seq));
  const results: Results = {};
  // The files and text scheduled together with a held reply stay with it: one `batch` (Weft writes it; older items:
  // the later `seq` of the same room and time).
  const held = new Map<string, string>();
  const group = (it: Item) => (t(it.batch) ? `b${JSON.stringify(it.batch)}` : `r${JSON.stringify([it.room, it.at])}`);
  const sent = (x: Item) => done(x, results, 'sent');
  const failed = (x: Item) => done(x, results, 'failed');
  const queue = [...due];
  const waited = new Set<string>();
  while (queue.length) {
    const it = queue.shift()!;
    const pace = paced(every, it, results, clock());
    if (pace === 'wait') continue; // nextDue says when
    try {
      let why: string | null = pace || ((t(it.batch) || t(it.seq) ? held.get(group(it)) : null) ?? null) || (await heldReply(call, token, it));
      let content = obj(it.content);
      if (!why) {
        // A part after the reply goes only once its reply went: never alone to the channel.
        const cs = carriers(it, every);
        for (const c of cs) {
          if (!t(sent(c)) && (await heldReply(call, token, c))) {
            why = await heldReply(call, token, c);
            break;
          }
        }
        if (!why && cs.some((c) => t(failed(c)) && !t(sent(c)))) why = 'the reply it was scheduled with did not go';
        if (!why && cs.some((c) => !t(sent(c)))) {
          // Its reply goes later (or later in this round): this part waits for it.
          if (!waited.has(it.id) && cs.some((c) => queue.some((x) => same(x, c)))) {
            waited.add(it.id);
            queue.push(it);
          }
          continue;
        }
        if (!why && t(it.batch) && t(it.replyTo) && !cs.length) {
          // Its reply's part was taken off the list: this part answers instead of going without it.
          content = { ...content, 'm.relates_to': { 'm.in_reply_to': { event_id: it.replyTo } } };
        }
        if (!why && orphan(it, every) && (await isDiscord(call, token, it.room))) {
          why = 'its first part was cancelled, and it may belong to a Discord reply; send it again from Weft';
        }
      }
      if (why) {
        held.set(group(it), why);
        results[it.id] = { failed: clock(), error: why };
        log.info(`held ${it.id}: ${why}`);
        continue;
      }
      const r = obj(await call('PUT', `/_matrix/client/v3/rooms/${q(it.room)}/send/m.room.message/${q(it.id)}`, content, token));
      results[it.id] = { sent: clock(), event_id: r.event_id ?? null };
      log.info(`sent ${it.id}`);
    } catch (e) {
      if (!(e instanceof HttpError)) throw e;
      if (e.status === 429 || e.status >= 500) break; // the server is busy: the same item goes out on the next round
      results[it.id] = { failed: clock(), error: t(e.body.error) ? e.body.error : e.message };
      log.info(`failed ${it.id}: ${e.message}`);
    }
  }
  if (Object.keys(results).length) await mark(call, token, user, results, now);
}

export async function nextDue(call: Call, token: Token, user: string) {
  const every = await items(call, token, user);
  const open = every.filter((it) => wellFormed(it) && !t(it.sent) && !t(it.failed));
  // A part waiting for its reply is due when that reply is.
  const when = (it: Item): number => {
    const at = Math.max(num(it.at), ...carriers(it, every).filter((c) => !t(c.sent) && !t(c.failed)).map((c) => num(c.at)));
    if (!t(it.gap)) return at;
    // A paced batch's first part is due `gap` after its network's last one, its later parts with it.
    const earlier = every.filter((x) => x !== it && t(it.batch) && x.batch === it.batch && num(x.seq) < num(it.seq));
    if (earlier.length) return Math.max(at, ...earlier.filter((x) => !t(x.sent) && !t(x.failed)).map(when));
    return Math.max(at, pacedLast(every, it, {}) + num(it.gap));
  };
  const waiting = open.map(when);
  return waiting.length ? Math.min(...waiting) : null;
}

/** Sends one person's scheduled messages for as long as the service runs. */
async function watch(call: Call, token: Token, user: string, relogin: () => Promise<{ token: Token; user: string }>, life: Life) {
  const flt = q(JSON.stringify({ presence: { not_types: ['*'] }, account_data: { types: [KEY] }, room: { rooms: [] } }));
  let since: string | null = null;
  log.info(`waiting for scheduled messages of ${user}`);
  while (!life.stopped) {
    try {
      await sendDue(call, token, user, Date.now(), () => Date.now());
      const due = await nextDue(call, token, user);
      const left = due === null ? null : due - Date.now();
      // Still waiting after its time means the server turned it away for now: try again in a while.
      const wait = left === null ? 30_000 : left <= 0 ? 10_000 : Math.min(30_000, left);
      // /sync returns at once when the list changes, else after `wait`.
      const r = obj(await call('GET', `/_matrix/client/v3/sync?filter=${flt}&timeout=${wait}${since ? `&since=${q(since)}` : ''}`, undefined, token, wait + 30_000));
      if (typeof r.next_batch === 'string') since = r.next_batch;
    } catch (e) {
      if (life.stopped) return;
      if (e instanceof HttpError && e.status === 401) {
        try {
          ({ token, user } = await relogin());
        } catch (err) {
          log.error(`error: ${user}: no token (${err})`);
          await Bun.sleep(60_000);
        }
      } else {
        log.error(`error: ${e instanceof Error ? e.message : e}`);
        await Bun.sleep(10_000);
      }
    }
  }
}

/** Set `stopped` and every loop ends after its current wait (tests). */
type Life = { stopped: boolean };

type Paths = { hs: string; tokenFile: string; peopleFile: string; doublepuppet: string; mint: string };

async function login(call: Call, paths: Paths) {
  if (existsSync(paths.tokenFile)) {
    const token = readFileSync(paths.tokenFile, 'utf8').trim();
    try {
      const who = obj(await call('GET', '/_matrix/client/v3/account/whoami', undefined, token));
      return { token: token as Token, user: String(who.user_id) };
    } catch (e) {
      if (!(e instanceof HttpError) || e.status !== 401) throw e;
    }
  }
  const mint = Bun.spawnSync(['python3', paths.mint], { stderr: 'inherit' });
  if (mint.exitCode !== 0) throw new Error(`mint-login-token.py exited ${mint.exitCode}`);
  const r = obj(await call('POST', '/_matrix/client/v3/login', {
    type: 'm.login.token', token: mint.stdout.toString().trim(), initial_device_display_name: 'Weft: odoslať neskôr',
  }));
  writeFileSync(paths.tokenFile, String(r.access_token), { mode: 0o600 });
  return { token: String(r.access_token) as Token, user: String(r.user_id) };
}

/** The people besides the owner whose lists this watches, each in a loop of its own. */
class People {
  known: Set<string>;
  private running = new Set<string>();
  constructor(readonly owner: string, readonly call: Call, readonly paths: Paths, readonly life: Life) {
    try {
      const list: unknown = JSON.parse(readFileSync(paths.peopleFile, 'utf8'));
      this.known = new Set(Array.isArray(list) ? list.map(String) : []);
    } catch {
      this.known = new Set();
    }
  }

  private puppet(user: string): Token {
    return { token: readFileSync(this.paths.doublepuppet, 'utf8').trim(), user };
  }

  start(user: string) {
    const token = this.puppet(user); // before it counts as running: a token that cannot be read is tried again next hello
    if (user === this.owner || this.running.has(user)) return;
    if (!this.known.has(user)) {
      // Kept first: a write that fails leaves nothing half done, the next hello retries.
      const tmp = `${this.paths.peopleFile}.tmp`;
      writeFileSync(tmp, JSON.stringify([...this.known, user].sort()), { mode: 0o600 });
      renameSync(tmp, this.paths.peopleFile);
      this.known.add(user);
    }
    this.running.add(user);
    const again = async () => {
      // The double puppet's token after a refusal, read again a minute later (it may have been replaced).
      await Bun.sleep(60_000);
      return { token: this.puppet(user), user };
    };
    void watch(this.call, token, user, again, this.life);
  }
}

export function sendlaterService(opts: Paths & { port: number }): Service {
  const call = homeserver(opts.hs);
  const life: Life = { stopped: false };
  let people: People | null = null;
  let users: Users | null = null;
  return {
    name: 'sendlater',
    port: opts.port,
    async fetch(req) {
      if (req.method !== 'POST') return json({}, 404);
      const user = users ? await users.who(bearer(req)) : null;
      if (new URL(req.url).pathname !== '/_sendlater/hello') return json({}, 404);
      if (!users || !people) return json({}, 503); // not logged in yet, or no double puppet to act as anyone
      if (!user) return json({}, 401);
      try {
        people.start(user);
      } catch {
        return json({}, 503);
      }
      return json({}, 200);
    },
    async start() {
      const me = await login(call, opts);
      if (existsSync(opts.doublepuppet)) {
        people = new People(me.user, call, opts, life);
        for (const other of [...people.known].sort()) {
          try {
            people.start(other);
          } catch (e) {
            log.error(`error: ${other}: ${e}`);
          }
        }
        users = new Users({ hs: opts.hs, owner: me.user });
      }
      await watch(call, me.token, me.user, () => login(call, opts), life);
    },
    stop() {
      life.stopped = true;
    },
  };
}

export default function sendlater() {
  const here = join(homedir(), 'matrix-spike', 'sendlater');
  return sendlaterService({
    hs: env('SENDLATER_HS', 'http://127.0.0.1:8008'),
    port: envInt('SENDLATER_PORT', 29336),
    tokenFile: expandHome(env('SENDLATER_TOKEN_FILE', join(here, 'token'))),
    peopleFile: expandHome(env('SENDLATER_PEOPLE_FILE', join(here, 'people.json'))),
    doublepuppet: expandHome(env('DOUBLEPUPPET_TOKEN_FILE', join(homedir(), 'matrix-spike', 'appservices', 'doublepuppet.as_token'))),
    mint: join(homedir(), 'matrix-spike', 'homeserver', 'mint-login-token.py'),
  });
}
