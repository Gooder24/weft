// The group mirror: someone without an account on a network reads a group there as a copy on a network they do have,
// and may write back into it through Karchi.
//
// Weft keeps what to copy in his account data under sk.karchi.mirror (app/src/mirror-text.ts MirrorItem: the group
// `room`, its copy `to_room`, who reads it, whether they may write) and makes the copy's chat itself. This service
// reads both rooms as one more device of his, sends each message of the group into the copy as him with its author's
// name in front, and, when `write` is on, what they write in the copy into the group with theirs. How it looks is
// app/src/mirror-text.ts (designed with „the copy must read as if they were in the group“ in mind).
//
// What it promises:
// - A message goes once. Events are queued in one SQLite transaction with the sync token, and each send's transaction
//   id comes from the event it copies, so a crash or a restart in the middle repeats the same request.
// - A copy is never copied again: what this service sends carries sk.karchi.mirror in its content.
// - What Karchi writes into the copy himself stays there, and what they answer to it waits for their 👍 (SAY.held), so
//   a word said aside never reaches the group by mistake.
// - It sends slowly (GAP between two messages into a chat), joins short messages when many wait, and after a long
//   outage leaves out the oldest, saying how many.
// - Older messages go only when Karchi asks for the whole history (past.ts).
// - It never sends a read receipt. (Messenger and Instagram mark a chat read by themselves when he writes into it, so
//   also when they write through him.)
// How each item stands goes to sk.karchi.mirror.state (MirrorState), which Weft shows; it is there as soon as the
// service runs, which is how Weft knows the server offers this.
import type { Database } from 'bun:sqlite';
import { mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import {
  type MirrorItem, type MirrorState, type Part, MIRROR, MIRROR_STATE, SAY, announceText, aside, cleanName, introText, escapeHtml, isMedia, kindOf, merged, named,
  partsOf, quoted, reacted, shortNames, styleOf, textOf, wordsOf, worthSaying,
} from '../../app/src/mirror-text.ts';
import { logger, type Service } from '../api/service.ts';
import { env, envInt, expandHome } from '../lib/config.ts';
import { type Call, HttpError, homeserver, homeserverRaw, MINT, q, tokenLogin } from '../lib/hs.ts';
import { openDb } from '../lib/sqlite.ts';
import { EYE_SCHEMA, Eye, type Read } from './eye.ts';
import { PAST_SCHEMA, PastSender, type PastSource, Stopped } from './past.ts';
import { READERS_SCHEMA, RESPONSES, Readers, commandOf, voteOf } from './readers.ts';

type Json = Record<string, unknown>;
export type Event = { event_id: string; type: string; sender: string; origin_server_ts: number; content: Json; state_key?: string; redacts?: string; unsigned?: Json };
type Job = { id: number; item: string; kind: string; src: string; due: number; state: string; batch: number | null; data: string };
type Sent = { id: number; item: string; src: string; part: number; dst: string; dir: 'in' | 'out'; kind: string; author: string; text: string; html: string; at: number; status: string; line: string; lines: number; ts: number; sender: string };

const BOT = /^@(messenger|instagram|discord|edupage|whatsapp|telegram|meta|teams|matrix)(guest)?bot:/;
const TYPES = ['m.room.message', 'm.sticker', 'm.reaction', 'm.room.redaction', 'm.room.member', 'm.room.name', 'm.room.avatar',
  'org.matrix.msc3381.poll.start', 'm.poll.start', 'com.beeper.message_send_status', ...RESPONSES];
const EDITABLE = 14 * 60e3; // every network lets a message change for 15 minutes; WhatsApp and Messenger no longer
const ASIDE = 10 * 60e3; // an answer this soon after Karchi's own words in the copy is meant for him
const REACTS = 60e3; // reactions to one message gather this long, then go together
const MANY = { group: 6, dm: 3 }; // this many waiting messages are joined
const TOO_MANY = 200; // more than this after an outage: only the newest KEEP go
const KEEP = 100;
const FILES = ['file', 'pastfile']; // kinds of a sent copy that is a file: its words cannot change
const log = logger('mirror'); // counts and ids only, never what anyone wrote

const obj = (v: unknown): Json => (typeof v === 'object' && v !== null && !Array.isArray(v) ? v as Json : {});
const str = (v: unknown) => (typeof v === 'string' ? v : '');
const arr = (v: unknown) => (Array.isArray(v) ? v : []);
const isItem = (v: unknown): v is MirrorItem => { const o = obj(v); return ['id', 'room', 'to_room', 'net', 'to_net'].every((k) => str(o[k])) && typeof o.at === 'number' && o.room !== o.to_room; };
const replyTo = (c: Json) => str(obj(obj(c['m.relates_to'])['m.in_reply_to']).event_id);
const relOf = (c: Json) => obj(c['m.relates_to']);

/** What somebody wrote into the group through another copy, without the name that copy put before it: `as` is whose
 *  words they are (null: the name stays in the text, undefined: Karchi let it go out as his own). */
export function unsigned(c: Json, mark: Json): { content: Json | null; as?: string | null } {
  const from = str(mark.from);
  if (!mark.sign) return { content: c };
  const body = str(c.body);
  const file = kindOf('m.room.message', c) !== 'text';
  if (body === from) return file ? { content: { ...c, body: str(c.filename), format: undefined, formatted_body: undefined }, as: from } : { content: null }; // the line before a file, which comes with the name itself
  if (!body.startsWith(`${from}:`)) return { content: c, as: file ? from : null };
  const html = str(c.formatted_body).replace(`<strong>${escapeHtml(from)}:</strong>`, '').replace(/^(\s|<br>)+/, '');
  return { content: { ...c, body: body.slice(from.length + 1).trimStart(), ...(html ? { formatted_body: html } : {}) }, as: from };
}

/** A message as an edit left it. Some networks send only a file's new words: the file itself stays. */
export function rewritten(was: Json, now: Json): Json {
  if (!(was.url || was.file) || now.url || now.file) return { ...was, ...now };
  return { ...was, format: undefined, formatted_body: undefined, ...now, msgtype: was.msgtype, filename: str(was.filename) || str(was.body) };
}

const SCHEMA = `
  CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS seen (event TEXT PRIMARY KEY, at INTEGER NOT NULL);
  CREATE TABLE IF NOT EXISTS item (id TEXT PRIMARY KEY, json TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS job (id INTEGER PRIMARY KEY AUTOINCREMENT, item TEXT NOT NULL, kind TEXT NOT NULL, src TEXT NOT NULL,
    due INTEGER NOT NULL, state TEXT NOT NULL DEFAULT 'wait', batch INTEGER, data TEXT NOT NULL);
  CREATE INDEX IF NOT EXISTS job_item ON job (item, state, id);
  CREATE TABLE IF NOT EXISTS sent (id INTEGER PRIMARY KEY AUTOINCREMENT, item TEXT NOT NULL, src TEXT NOT NULL, part INTEGER NOT NULL, dst TEXT NOT NULL,
    dir TEXT NOT NULL, kind TEXT NOT NULL, author TEXT NOT NULL, text TEXT NOT NULL, html TEXT NOT NULL, at INTEGER NOT NULL, status TEXT NOT NULL DEFAULT '', line TEXT NOT NULL DEFAULT '', lines INTEGER NOT NULL DEFAULT 0,
    ts INTEGER NOT NULL DEFAULT 0, sender TEXT NOT NULL DEFAULT '');
  CREATE UNIQUE INDEX IF NOT EXISTS sent_src ON sent (item, src, part);
  CREATE INDEX IF NOT EXISTS sent_dst ON sent (dst);
  CREATE TABLE IF NOT EXISTS react (event TEXT NOT NULL, item TEXT NOT NULL, target TEXT NOT NULL, who TEXT NOT NULL, key TEXT NOT NULL, PRIMARY KEY (event, item));
  CREATE TABLE IF NOT EXISTS fail (item TEXT NOT NULL, event TEXT NOT NULL, room TEXT NOT NULL, why TEXT NOT NULL, at INTEGER NOT NULL, out INTEGER NOT NULL, PRIMARY KEY (item, event));
`;

export type MirrorOptions = { gap?: number; reacts?: number; now?: () => number; wait?: (ms: number) => Promise<void>;
  /** Where older messages and their files come from; without it no history is sent. */
  past?: PastSource; pastGap?: number; pastDay?: number;
  /** How long a sign of who read the group stays before it moves on. */
  eye?: number;
  /** How long the reactions of who of the group read a copy stay before they change. */
  readers?: number };

export class Mirror {
  readonly db: Database;
  items = new Map<string, MirrorItem>();
  private members = new Map<string, { at: number; names: Map<string, string> }>();
  private lastSend = new Map<string, number>();
  private busy = false;
  private shown = '';
  private now: () => number;
  private wait: (ms: number) => Promise<void>;
  private gap: number;
  private reacts: number;
  readonly past: PastSender | null;
  readonly eye: Eye;
  readonly readers: Readers;

  constructor(readonly call: Call, readonly me: { user: string; token: string }, dbPath: string, opts: MirrorOptions = {}) {
    this.db = openDb(dbPath);
    this.db.exec(SCHEMA + PAST_SCHEMA + EYE_SCHEMA + READERS_SCHEMA);
    // A database from before a copy knew when its message was written and by whom.
    const cols = new Set(this.all<{ name: string }>('PRAGMA table_info(sent)').map((c) => c.name));
    if (!cols.has('ts')) this.db.exec('ALTER TABLE sent ADD COLUMN ts INTEGER NOT NULL DEFAULT 0');
    if (!cols.has('sender')) this.db.exec("ALTER TABLE sent ADD COLUMN sender TEXT NOT NULL DEFAULT ''");
    this.now = opts.now ?? Date.now;
    this.wait = opts.wait ?? ((ms) => Bun.sleep(ms));
    this.gap = opts.gap ?? 1500;
    this.reacts = opts.reacts ?? REACTS;
    this.past = opts.past ? new PastSender(this, opts.past, this.now, opts.pastGap, opts.pastDay) : null;
    this.eye = new Eye(this, this.now, opts.eye);
    this.readers = new Readers(this, this.now, opts.readers);
    for (const { json } of this.all<{ json: string }>('SELECT json FROM item')) { const it: unknown = JSON.parse(json); if (isItem(it)) this.items.set(it.id, it); }
  }

  // ---------------------------------------------------------------- small helpers

  all<T>(sql: string, ...params: (string | number | null)[]) { return this.db.query(sql).all(...params) as T[]; }
  get<T>(sql: string, ...params: (string | number | null)[]) { return (this.db.query(sql).get(...params) ?? undefined) as T | undefined; }
  run(sql: string, ...params: (string | number | null)[]) { return this.db.query(sql).run(...params); }
  meta(key: string) { return this.get<{ value: string }>('SELECT value FROM meta WHERE key = ?', key)?.value ?? ''; }
  setMeta(key: string, value: string) { this.run('INSERT INTO meta VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value', key, value); }
  api(method: string, path: string, body?: unknown, timeoutMs?: number) { return this.call(method, `/_matrix/client/v3${path}`, body, this.me.token, timeoutMs); }
  active() { return [...this.items.values()].filter((it) => it.status !== 'ended'); }
  person(user: string) { return user !== this.me.user && !BOT.test(user); }

  queue(item: string, kind: string, src: string, data: unknown, due = this.now()) {
    this.run('INSERT INTO job (item, kind, src, due, data) VALUES (?, ?, ?, ?, ?)', item, kind, src, due, JSON.stringify(data));
  }
  note(it: MirrorItem, text: string, reply = '', src = `note:${crypto.randomUUID()}`) { this.queue(it.id, 'note', src, { text, reply }); }
  copies(item: string, src: string) { return this.all<Sent>('SELECT * FROM sent WHERE item = ? AND src = ? ORDER BY part', item, src); }
  /** Something new waits to be sent for this copy. */
  waits(item: string) { return !!this.get("SELECT id FROM job WHERE item = ? AND state = 'wait' AND due <= ? LIMIT 1", item, this.now()); }
  private byDst(item: string, dst: string) { return this.all<Sent>('SELECT * FROM sent WHERE item = ? AND dst = ? ORDER BY id', item, dst); }

  /** Display names of a room's people by their shortest form; Karchi's own names for them win. */
  async names(it: MirrorItem, fresh = false) {
    let got = this.members.get(it.room);
    if (!got || fresh || this.now() - got.at > 10 * 60e3) {
      const joined = obj(obj(await this.api('GET', `/rooms/${q(it.room)}/joined_members`)).joined);
      got = { at: this.now(), names: new Map(Object.entries(joined).filter(([id]) => !BOT.test(id)).map(([id, m]) => [id, str(obj(m).display_name) || id.slice(1).split(':')[0]!])) };
      this.members.set(it.room, got);
    }
    const short = shortNames([...got.names, ...it.people.map((p): [string, string] => [`guest:${p.id}`, p.name])]);
    for (const [id, name] of Object.entries(it.names || {})) if (cleanName(name)) short.set(id, cleanName(name));
    return short;
  }
  /** Its people by their whole names, without the bridges' bots. */
  async fullNames(it: MirrorItem) { await this.names(it); return this.members.get(it.room)!.names; }
  clean(name: string) { return cleanName(name); }
  short(people: [string, string][]) { return shortNames(people); }
  /** The whole name of one who wrote there, also once they left. */
  async fullName(it: MirrorItem, user: string) {
    const m = obj(await this.api('GET', `/rooms/${q(it.room)}/state/m.room.member/${q(user)}`).catch((e) => { if (e instanceof HttpError) return {}; throw e; }));
    return str(m.displayname) || 'Niekto';
  }
  async nameOf(it: MirrorItem, user: string) {
    const known = (await this.names(it)).get(user) || (await this.names(it, true)).get(user);
    if (known) return known;
    const m = obj(await this.api('GET', `/rooms/${q(it.room)}/state/m.room.member/${q(user)}`).catch(() => ({}))); // wrote and left
    return shortNames([[user, str(m.displayname) || 'Niekto']]).get(user)!;
  }
  /** Who writes in the copy: the person picked when it was made, else the name their network shows. */
  async guestName(it: MirrorItem, user: string) {
    const names = await this.names(it);
    const p = it.people.find((x) => x.id === user);
    if (p) return names.get(`guest:${p.id}`)!;
    const member = async (id: string) => obj(await this.api('GET', `/rooms/${q(it.to_room)}/state/m.room.member/${q(id)}`).catch((e) => { if (e instanceof HttpError && e.status === 404) return {}; throw e; }));
    const shown = cleanName(str((await member(user)).displayname));
    if (shown) return shortNames([[user, shown]]).get(user)!;
    // Nameless: the one picked, when they never came under the id they were picked by (WhatsApp has two for everybody)
    // and nobody else is there. Anybody else is never signed as them.
    const only = it.people.length === 1 ? it.people[0]! : null;
    if (only && !(await member(only.id)).membership) {
      const there = Object.keys(obj(obj(await this.api('GET', `/rooms/${q(it.to_room)}/joined_members`)).joined)).filter((id) => this.person(id));
      if (there.length === 1 && there[0] === user) return names.get(`guest:${only.id}`)!;
    }
    return 'Niekto';
  }

  /** Who is in the copy besides Karchi. */
  async inCopy(it: MirrorItem) { return Object.keys(obj(obj(await this.api('GET', `/rooms/${q(it.to_room)}/joined_members`)).joined)).filter((id) => this.person(id)); }

  // ---------------------------------------------------------------- what Weft asks for

  /** Takes the list as Weft keeps it; returns the items whose rooms have to be read back to where they began. */
  take(list: unknown) {
    const next = arr(obj(list).items).filter(isItem);
    const begun: MirrorItem[] = [];
    this.db.transaction(() => {
      for (const it of next) {
        const was = this.items.get(it.id);
        if (was && JSON.stringify(was) === JSON.stringify(it)) continue;
        if (!was) {
          if (it.status === 'ended') continue;
          if (this.now() - it.at < 864e5) {
            this.begin(it);
          } else this.setMeta(`floor:${it.id}`, String(this.now())); // known before this database was: its past is not sent again
          if (it.seen) this.eye.soon(it.room, true);
          begun.push(it);
        } else if (it.status === 'ended' && was.status !== 'ended') {
          this.run("DELETE FROM job WHERE item = ?", it.id);
          this.past?.forget(it.id);
          this.note(it, SAY.ended, '', `ended:${it.id}`);
        } else if (it.status !== 'ended') {
          if (it.status === 'paused' && was.status === 'on') this.run("DELETE FROM job WHERE item = ? AND kind IN ('copy', 'out', 'edit', 'outedit', 'reacts')", it.id);
          if (!it.write) this.run("DELETE FROM job WHERE item = ? AND kind IN ('out', 'outedit')", it.id); // also what still waited or was held for a 👍
          if (was.write !== it.write) this.note(it, it.write ? SAY.writeOn : SAY.writeOff);
          if (it.status === 'on' && was.status === 'paused') { this.run('DELETE FROM meta WHERE key = ?', `told-paused:${it.id}`); begun.push(it); }
        }
        if (was && (!!was.seen !== !!it.seen || (it.seen && was.status !== it.status))) this.eye.soon(it.room, true);
        if (was?.readers && !it.readers) {
          this.run('DELETE FROM meta WHERE key IN (?, ?)', `rd-told:${it.id}`, `rd-react:${it.id}`);
          if (it.status !== 'ended') this.note(it, SAY.readersOff);
        }
        if (was && (!!was.readers !== !!it.readers || (it.readers && was.status !== it.status))) this.readers.soon(it.id, true);
        this.items.set(it.id, it);
        if (this.readers.on(it) && !this.meta(`rd-told:${it.id}`)) {
          // Once: the group, and the copy unless its first message says it.
          this.setMeta(`rd-told:${it.id}`, '1');
          const fresh = !was && this.now() - it.at < 864e5, n = `${it.id}:${this.now()}`;
          if (!fresh || !it.announce) this.queue(it.id, 'rdtell', `rdtell:${n}`, { group: true, copy: !fresh, n });
        }
        this.run('INSERT INTO item VALUES (?, ?) ON CONFLICT (id) DO UPDATE SET json = excluded.json', it.id, JSON.stringify(it));
      }
      // Gone from the list whole: nothing more is sent for it.
      for (const id of [...this.items.keys()]) if (!next.some((x) => x.id === id)) {
        if (this.items.get(id)!.seen) this.eye.soon(this.items.get(id)!.room, true);
        this.items.delete(id);
        this.eye.forget(id);
        this.readers.forget(id);
        this.readers.soon(id, true); // its reactions go
        for (const table of ['job', 'sent', 'react', 'fail']) this.run(`DELETE FROM ${table} WHERE item = ?`, id);
        this.past?.forget(id);
        this.run('DELETE FROM item WHERE id = ?', id);
      }
    })();
    return begun;
  }

  private begin(it: MirrorItem) {
    this.queue(it.id, 'intro', `intro:${it.id}`, {});
    if (it.announce) this.queue(it.id, 'announce', `announce:${it.id}`, {});
  }

  // ---------------------------------------------------------------- reading both rooms

  /** Queues what a room's new events ask for. All of it is one transaction with `also` (the sync token). */
  ingest(byRoom: Map<string, Event[]>, also: () => void = () => {}) {
    this.db.transaction(() => {
      for (const [room, events] of byRoom) {
        const joins = events.filter((ev) => ev.type === 'm.room.member').length;
        for (const ev of [...events].sort((a, b) => a.origin_server_ts - b.origin_server_ts)) {
          if (!ev.event_id || !this.run('INSERT OR IGNORE INTO seen VALUES (?, ?)', ev.event_id, this.now()).changes) continue;
          this.readers.saw(room, ev);
          for (const it of this.active()) {
            if (it.room === room) this.fromGroup(it, ev, joins > 3);
            else if (it.to_room === room) this.fromCopy(it, ev);
          }
        }
      }
      also();
    })();
  }
  private since(it: MirrorItem) { return Math.max(it.at, it.since || 0, Number(this.meta(`floor:${it.id}`)) || 0); }

  /** A change of a message still waiting changes what will be sent; true when it was still waiting. */
  private changeWaiting(it: MirrorItem, src: string, kind: string, content: Json | null) {
    const job = this.get<Job>("SELECT * FROM job WHERE item = ? AND src = ? AND kind = ? AND batch IS NULL", it.id, src, kind);
    if (!job) return false;
    if (!content) { this.run('DELETE FROM job WHERE id = ?', job.id); return true; }
    const data = obj(JSON.parse(job.data));
    const ev = obj(data.ev);
    const kept = obj(ev.content)['m.relates_to'];
    this.run('UPDATE job SET data = ? WHERE id = ?', JSON.stringify({ ...data, ev: { ...ev, content: { ...(content.url || content.file || !(obj(ev.content).url || obj(ev.content).file) ? content : rewritten(obj(ev.content), content)), ...(kept ? { 'm.relates_to': kept } : {}) } } }), job.id);
    return true;
  }
  private inFlight(it: MirrorItem, src: string) { return !!this.get('SELECT id FROM job WHERE item = ? AND src = ? AND batch IS NOT NULL', it.id, src); }

  private fromGroup(it: MirrorItem, ev: Event, crowd: boolean) {
    const c = obj(ev.content);
    if (ev.type === 'com.beeper.message_send_status') return this.network(it, c, 'out');
    const mark = obj(c[MIRROR]);
    // What somebody reading through another copy wrote here is news for this one; the rest of the mirror's is not.
    const other = MIRROR in c && mark.item !== it.id && (mark.kind === 'out' || (mark.kind === 'edit' && !!mark.from));
    if (MIRROR in c && !other) return;
    if (BOT.test(ev.sender)) return this.refusal(it, c, 'out');
    if (ev.type === 'm.room.redaction') { this.eye.gone(it.room, ev.redacts || str(c.redacts)); return this.removed(it, ev.redacts || str(c.redacts), ev); }
    const rel = relOf(c);
    if (ev.type === 'm.reaction' && ev.sender === this.me.user) this.eye.own(it.room, ev.event_id, str(rel.event_id), str(rel.key));
    if (it.status !== 'on' || ev.origin_server_ts < this.since(it)) {
      // Nothing goes now, but what still waits goes later as it reads then.
      const to = str(rel.event_id), now = obj(other ? unsigned(obj(c['m.new_content']), mark).content : c['m.new_content']);
      if (rel.rel_type === 'm.replace' && to && Object.keys(now).length && !c['com.beeper.dont_render_edited'] && !this.changeWaiting(it, to, 'copy', now)) this.past?.change(it, to, now);
      return;
    }
    if (other) {
      if (rel.rel_type === 'm.replace') return this.edited(it, { ...ev, content: { ...c, 'm.new_content': unsigned(obj(c['m.new_content']), mark).content } }, 'copy');
      const { content, as } = unsigned(c, mark);
      if (content) this.queue(it.id, 'copy', ev.event_id, { ev: { type: ev.type, sender: ev.sender, content, ts: ev.origin_server_ts, ...(as === undefined ? {} : { as }) } });
      return;
    }
    if (ev.type === 'm.reaction') {
      const target = str(rel.event_id);
      const key = /^mxc:/.test(str(rel.key)) ? str(c['com.beeper.reaction.shortcode']) || '🙂' : str(rel.key);
      if (!target || !key) return;
      // Karchi's is a real reaction in the copy; the others' stand as words, as a real one would say he reacted.
      if (ev.sender === this.me.user) return this.queue(it.id, 'react', ev.event_id, { target, key: str(rel.key) });
      if (!this.get('SELECT id FROM sent WHERE item = ? AND (dst = ? OR src = ?)', it.id, target, target) && !this.get('SELECT id FROM job WHERE item = ? AND src = ?', it.id, target)) return;
      this.run('INSERT OR REPLACE INTO react VALUES (?, ?, ?, ?, ?)', ev.event_id, it.id, target, ev.sender, key);
      return this.reactsSoon(it, target);
    }
    if (ev.type === 'm.room.member') {
      const who = ev.state_key || '';
      if (!this.person(who) || crowd) return;
      const before = str(obj(obj(ev.unsigned).prev_content).membership);
      this.members.delete(it.room);
      if (c.membership === 'join' && before !== 'join' && !(obj(ev.unsigned).replaces_state && !before)) this.queue(it.id, 'event', ev.event_id, { who, how: 'joined' });
      if (c.membership === 'leave' && before === 'join') this.queue(it.id, 'event', ev.event_id, { who, how: 'left', name: str(c.displayname) || str(obj(obj(ev.unsigned).prev_content).displayname) });
      return;
    }
    if (ev.type === 'm.room.name' || ev.type === 'm.room.avatar') { if (it.kind === 'group') this.queue(it.id, 'state', ev.event_id, { type: ev.type }); return; }
    if (rel.rel_type === 'm.replace') return this.edited(it, ev, 'copy');
    const kind = kindOf(ev.type, c);
    if (kind === 'call') return this.queue(it.id, 'event', ev.event_id, { how: 'call', body: str(c.body) });
    if (kind !== 'none') this.queue(it.id, 'copy', ev.event_id, { ev: { type: ev.type, sender: ev.sender, content: c, ts: ev.origin_server_ts } });
  }

  private edited(it: MirrorItem, ev: Event, kind: 'copy' | 'out') {
    const c = obj(ev.content);
    const src = str(relOf(c).event_id);
    const content = obj(c['m.new_content']);
    if (!src || !Object.keys(content).length || c['com.beeper.dont_render_edited']) return; // a bridge filling a shared video in is no edit
    if (this.changeWaiting(it, src, kind, content) || (kind === 'copy' && this.past?.change(it, src, content))) return;
    if (this.copies(it.id, src).length || this.inFlight(it, src)) this.queue(it.id, kind === 'out' ? 'outedit' : 'edit', ev.event_id, { src, content, sender: ev.sender });
  }
  private removed(it: MirrorItem, src: string, ev: Event) {
    if (!src) return;
    const reaction = this.get<{ target: string }>('SELECT target FROM react WHERE event = ? AND item = ?', src, it.id);
    if (reaction) { this.run('DELETE FROM react WHERE event = ? AND item = ?', src, it.id); return this.reactsSoon(it, reaction.target); }
    if (this.changeWaiting(it, src, 'copy', null) || this.changeWaiting(it, src, 'out', null) || this.past?.change(it, src, null)) return;
    if (this.copies(it.id, src).length || this.inFlight(it, src)) this.queue(it.id, 'remove', ev.event_id, { src });
  }
  private reactsSoon(it: MirrorItem, target: string) {
    if (!this.get("SELECT id FROM job WHERE item = ? AND kind = 'reacts' AND src = ?", it.id, target)) this.queue(it.id, 'reacts', target, {}, this.now() + this.reacts);
  }

  /** The network's word on a message this service sent (com.beeper.message_send_status). */
  private network(it: MirrorItem, c: Json, dir: 'in' | 'out') {
    const target = str(relOf(c).event_id);
    const status = str(c.status);
    const hit = target && this.byDst(it.id, target).find((s) => s.dir === dir);
    if (!hit) return;
    if (status === 'SUCCESS') return this.taken(it, hit);
    if (/^FAIL/.test(status)) this.refused(it, hit, str(c.message) || str(c.reason) || status);
  }
  /** The legacy Discord bridge says it only with a notice, which names no message: the newest one it was sent. */
  private refusal(it: MirrorItem, c: Json, dir: 'in' | 'out') {
    const why = /Your [\w ]+? (?:was not|may not have been) bridged: ([\s\S]*)$/.exec(str(c.body))?.[1];
    if (!why) return;
    const target = replyTo(c) || str(relOf(c).event_id);
    const hit = target ? this.byDst(it.id, target).find((s) => s.dir === dir) : this.get<Sent>('SELECT * FROM sent WHERE item = ? AND dir = ? ORDER BY id DESC LIMIT 1', it.id, dir);
    if (hit) this.refused(it, hit, why);
  }
  private taken(it: MirrorItem, hit: Sent) {
    if (hit.status === 'taken') return;
    this.run("UPDATE sent SET status = 'taken' WHERE dst = ?", hit.dst);
    this.run('DELETE FROM fail WHERE event = ?', hit.dst);
    // A tick under their first message says it went; a tick on every one would only ping. In a one-to-one chat it is
    // not clear which words went to the group, so there each one has it.
    if (hit.dir === 'out' && hit.kind === 'out' && (it.kind === 'dm' || !this.meta(`ticked:${it.id}`))) {
      this.setMeta(`ticked:${it.id}`, '1');
      this.queue(it.id, 'tick', `tick:${hit.src}`, { target: hit.src });
    }
  }
  private refused(it: MirrorItem, hit: Sent, why: string) {
    if (hit.status === 'refused') return;
    this.run("UPDATE sent SET status = 'refused' WHERE dst = ?", hit.dst);
    this.failed(it, hit.dst, hit.dir === 'out' ? it.room : it.to_room, why, hit.dir === 'out');
    if (hit.dir === 'out' && hit.kind === 'out') this.note(it, SAY.failed, hit.src);
  }
  failed(it: MirrorItem, event: string, room: string, why: string, out: boolean) {
    this.run('INSERT OR REPLACE INTO fail VALUES (?, ?, ?, ?, ?, ?)', it.id, event, room, why.slice(0, 200), this.now(), out ? 1 : 0);
  }

  private fromCopy(it: MirrorItem, ev: Event) {
    const c = obj(ev.content);
    if (ev.type === 'com.beeper.message_send_status') return this.network(it, c, 'in');
    if (MIRROR in c) return;
    if (BOT.test(ev.sender)) return this.refusal(it, c, 'in');
    if (ev.origin_server_ts < this.since(it) && it.status === 'on') return;
    if (ev.type === 'm.room.member') {
      // The last one left: copies would go to an empty group.
      if (it.kind === 'group' && this.person(ev.state_key || '') && ['join', 'leave', 'ban'].includes(str(c.membership))) this.queue(it.id, 'members', ev.event_id, {});
      if (it.seen) this.eye.soon(it.room);
      return;
    }
    if (ev.type === 'm.room.redaction') return ev.sender === this.me.user ? undefined : this.removed(it, ev.redacts || str(c.redacts), ev);
    const rel = relOf(c);
    // Whoever writes or reacts there has read it, also when their network sends no receipts.
    if (ev.sender !== this.me.user && ev.type !== 'com.beeper.message_send_status') this.readThere(it, ev.type === 'm.reaction' ? { who: ev.sender, event: str(rel.event_id) } : { who: ev.sender, ts: ev.origin_server_ts });
    if (ev.type === 'm.reaction' && ev.sender === this.me.user) this.readers.own(it, str(rel.event_id));
    if (ev.type === 'm.reaction') {
      if (!str(rel.key).startsWith('👍')) return;
      const freed = this.run("UPDATE job SET state = 'wait', due = ? WHERE item = ? AND src = ? AND kind = 'out' AND state = 'held'", this.now(), it.id, str(rel.event_id)).changes;
      if (freed) this.run('DELETE FROM meta WHERE key = ?', `aside:${it.id}`); // they talk to the group again
      return;
    }
    const vote = voteOf(ev);
    if (vote) { if (ev.sender !== this.me.user && this.readers.isPoll(it, vote.poll)) this.queue(it.id, 'vote', ev.event_id, { who: ev.sender, answers: vote.answers }); return; }
    const kind = kindOf(ev.type, c);
    if (rel.rel_type === 'm.replace') { if (ev.sender !== this.me.user && this.mayWrite(it)) this.edited(it, ev, 'out'); return; }
    if (kind === 'none' || kind === 'call') return;
    this.setMeta(`last:${it.to_room}`, JSON.stringify({ item: '', at: ev.origin_server_ts })); // a copy after this names its group again
    // Commands for this service: none of it goes to the group.
    const cmd = ev.sender !== this.me.user ? commandOf(textOf(c).text) : undefined;
    if (cmd) {
      if (!this.answers(it, replyTo(c))) return;
      if (cmd.cmd === 'sign' && it.seen && !it.readers) return this.queue(it.id, 'sign', ev.event_id, { who: ev.sender, sign: cmd.arg });
      return this.queue(it.id, 'rdcmd', ev.event_id, { who: ev.sender, ...cmd, reply: replyTo(c) });
    }
    if (ev.sender === this.me.user) { if (it.kind === 'group') this.setMeta(`aside:${it.id}`, String(ev.origin_server_ts)); return; }
    this.written(it, ev, kind);
  }

  /** Several copies in one chat (a person's own chat): a command is the business of the copy it answers, else of the one
   *  that brought the newest message there, so it is answered once. */
  private answers(it: MirrorItem, reply: string) {
    const ids = this.active().filter((o) => o.to_room === it.to_room).map((o) => o.id);
    if (ids.length < 2) return true;
    const among = `item IN (${ids.map(() => '?').join(', ')})`;
    // A copy it brought there, or their own message it took to the group.
    const owner = (reply && this.get<{ item: string }>(`SELECT item FROM sent WHERE ((dst = ? AND dir = 'in') OR (src = ? AND dir = 'out')) AND ${among} LIMIT 1`, reply, reply, ...ids))
      || this.get<{ item: string }>(`SELECT item FROM sent WHERE dir = 'in' AND kind IN ('copy', 'joined', 'file') AND ${among} ORDER BY id DESC LIMIT 1`, ...ids);
    return (owner?.item ?? ids[0]) === it.id;
  }

  /** The read receipts of a room (an m.receipt event's content). */
  receipts(room: string, content: Json) {
    this.readers.receipts(room, content);
    for (const it of this.active()) if (it.to_room === room) for (const [event, by] of Object.entries(content)) for (const who of Object.keys(obj(obj(by)['m.read']))) if (this.person(who)) this.readThere(it, { who, event });
  }
  /** Only their newest reading counts: one waits at a time. */
  private readThere(it: MirrorItem, r: Read) {
    if (!this.eye.counts(it)) return;
    this.run("DELETE FROM job WHERE item = ? AND kind = 'read' AND src = ? AND batch IS NULL", it.id, r.who);
    this.queue(it.id, 'read', r.who, r);
  }

  /** What the person wrote in the copy: into the group, held for their 👍, or only for Karchi. */
  private written(it: MirrorItem, ev: Event, kind: string) {
    if (!it.write) return;
    const c = obj(ev.content);
    const answers = replyTo(c);
    const copy = answers ? this.byDst(it.id, answers)[0] : undefined;
    const own = answers ? this.get('SELECT id FROM sent WHERE item = ? AND src = ?', it.id, answers) : undefined;
    let content = c;
    if (it.kind === 'dm') {
      const body = str(c.body).replace(/^(> [^\n]*\n)+\n/, '');
      const hash = /^#\s*(?=\S)/.exec(body)?.[0];
      // „#“ goes to the group whose copy came last; an answer to a copy to that copy's group.
      if (!copy && !(hash && this.newestDm(it) === it.id)) return;
      if (hash && !copy) { const { format: _f, formatted_body: _h, ...rest } = c; content = { ...rest, body: body.slice(hash.length) }; }
    }
    if (it.status === 'paused') {
      if (!this.meta(`told-paused:${it.id}`)) { this.setMeta(`told-paused:${it.id}`, '1'); this.note(it, SAY.paused, ev.event_id); }
      return;
    }
    if (kind === 'poll') return this.note(it, SAY.poll, ev.event_id);
    this.queue(it.id, 'out', ev.event_id, { ev: { type: ev.type, sender: ev.sender, content, ts: ev.origin_server_ts } });
    const spoke = Number(this.meta(`aside:${it.id}`)) || 0;
    const toKarchi = answers ? !copy && !own && !this.isNote(it, answers) : spoke > 0 && ev.origin_server_ts - spoke < ASIDE;
    if (it.kind === 'group' && toKarchi) {
      this.run("UPDATE job SET state = 'held' WHERE item = ? AND src = ? AND kind = 'out'", it.id, ev.event_id);
      this.note(it, SAY.held, ev.event_id);
    }
  }
  private newestDm(it: MirrorItem) {
    const same = this.active().filter((x) => x.kind === 'dm' && x.to_room === it.to_room && x.write);
    return same.map((x) => ({ id: x.id, at: this.get<{ at: number }>("SELECT max(at) at FROM sent WHERE item = ? AND dir = 'in'", x.id)?.at || 0 })).sort((a, b) => b.at - a.at)[0]?.id;
  }
  private isNote(it: MirrorItem, event: string) { return !!this.get("SELECT id FROM sent WHERE item = ? AND dst = ? AND kind = 'note'", it.id, event); }

  // ---------------------------------------------------------------- sending

  /** `still` is asked once the pause between two messages is over: what Weft turned off meanwhile does not go. */
  async send(it: MirrorItem, room: string, part: Part, txn: string, still?: () => boolean) {
    const wait = (this.lastSend.get(room) || 0) + this.gap - this.now();
    if (wait > 0) await this.wait(wait);
    if (still && !still()) throw new Stopped();
    const path = `/rooms/${q(room)}/send/${q(part.type)}/${q(`mirror:${Bun.hash(`${it.id}:${txn}`).toString(36)}`)}`;
    const r = obj(await this.api('PUT', path, part.content));
    this.lastSend.set(room, this.now());
    return str(r.event_id);
  }
  mark(part: Part, it: MirrorItem, kind: string, extra: Json = {}): Part { return { type: part.type, content: { ...part.content, [MIRROR]: { item: it.id, kind, ...extra } } }; }
  /** `from`: when the message it copies was written, and by whom. */
  keep(it: MirrorItem, src: string, part: number, dst: string, dir: 'in' | 'out', kind: string, author = '', words = { text: '', html: '' }, from = { ts: 0, sender: '' }) {
    this.run('INSERT OR REPLACE INTO sent (item, src, part, dst, dir, kind, author, text, html, at, ts, sender) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      it.id, src, part, dst, dir, kind, author, words.text, words.html, this.now(), from.ts, from.sender);
  }

  /** Sends what is due, one chat after another; returns how many jobs it finished. A network or server that does not
   *  answer throws (Retry), so the same jobs are tried again later. */
  async work() {
    if (this.busy) return 0;
    this.busy = true;
    let done = 0;
    try {
      for (const it of [...this.items.values()]) {
        this.thin(it);
        for (;;) {
          const job = this.get<Job>("SELECT * FROM job WHERE item = ? AND state = 'wait' AND due <= ? ORDER BY id LIMIT 1", it.id, this.now());
          if (!job) break;
          const now = this.items.get(it.id); // Weft may have changed or ended it meanwhile
          if (!now) break;
          const ids = await this.one(now, job);
          this.db.transaction(() => { for (const id of ids) this.run('DELETE FROM job WHERE id = ?', id); })();
          done += ids.length;
        }
      }
      while (await this.eye.step()) done++;
      while (await this.readers.step()) done++;
    } finally {
      this.busy = false;
    }
    return done;
  }
  /** After a long outage only the newest messages go, and a line says how many are missing. */
  private thin(it: MirrorItem) {
    const waiting = this.all<{ id: number }>("SELECT id FROM job WHERE item = ? AND kind = 'copy' AND state = 'wait' AND batch IS NULL ORDER BY id", it.id);
    if (waiting.length <= TOO_MANY) return;
    const drop = waiting.slice(0, waiting.length - KEEP);
    const last = drop.at(-1)!.id;
    this.db.transaction(() => {
      for (const { id } of drop) this.run('DELETE FROM job WHERE id = ?', id);
      // In the place of the last dropped one, so it stands before the newer ones.
      this.run('INSERT INTO job (id, item, kind, src, due, data) VALUES (?, ?, ?, ?, ?, ?)', last, it.id, 'note', `skipped:${last}`, this.now(), JSON.stringify({ text: SAY.skipped(drop.length), reply: '' }));
    })();
  }

  /** Whether their words go into the group at this moment; Weft may have changed it while a message was going out. */
  private mayWrite(it: MirrorItem) { const now = this.items.get(it.id); return !!now && now.write && now.status === 'on'; }

  /** Does one job (or the messages joined with it); returns the ids of the finished jobs. */
  private async one(it: MirrorItem, job: Job): Promise<number[]> {
    const data = obj(JSON.parse(job.data));
    let batch = [job];
    if (job.kind === 'copy') batch = this.together(it, job);
    else this.run('UPDATE job SET batch = ? WHERE id = ?', job.id, job.id);
    const ids = batch.map((j) => j.id);
    if (it.status === 'ended' && job.kind !== 'note') return ids;
    if (job.kind === 'out' && !this.mayWrite(it)) return ids;
    if (this.meta(`left:${it.id}`) && job.kind !== 'members') return ids;
    try {
      if (job.kind === 'copy') await this.copy(it, batch);
      else if (job.kind === 'out') await this.out(it, job, data);
      else if (job.kind === 'edit' || job.kind === 'outedit') await this.edit(it, job, data);
      else if (job.kind === 'remove') await this.remove(it, job, data);
      else if (job.kind === 'react') await this.react(it, job, data);
      else if (job.kind === 'reacts') await this.summary(it, job);
      else if (job.kind === 'event') await this.happened(it, job, data);
      else if (job.kind === 'state') await this.state(it, data);
      else if (job.kind === 'members') await this.whoIsThere(it);
      else if (job.kind === 'tick') await this.send(it, it.to_room, this.mark({ type: 'm.reaction', content: { 'm.relates_to': { rel_type: 'm.annotation', event_id: str(data.target), key: '✅' } } }, it, 'tick'), job.src);
      else if (job.kind === 'note') await this.say(it, job.src, str(data.text), str(data.reply));
      else if (job.kind === 'read') await this.eye.read(it, data as Read);
      else if (job.kind === 'sign') await this.eye.choose(it, str(data.who), str(data.sign), job.src);
      else if (job.kind === 'rdcmd') await this.readers.command(it, data, job.src);
      else if (job.kind === 'gread') await this.readers.resolve(it, data);
      else if (job.kind === 'vote') await this.readers.vote(it, data);
      else if (job.kind === 'rdtell') await this.readers.tell(it, data);
      else if (job.kind === 'intro') await this.intro(it, job);
      else if (job.kind === 'announce') {
        const id = await this.send(it, it.room, this.mark({ type: 'm.room.message', content: { msgtype: 'm.text', body: announceText(it), 'm.mentions': {} } }, it, 'announce'), job.src);
        this.keep(it, job.src, 0, id, 'out', 'announce');
      }
    } catch (e) {
      if (e instanceof Stopped) return ids;
      // The homeserver said no for good (a room he left, a message it does not take): this one is given up and shown.
      if (e instanceof HttpError && e.status >= 400 && e.status < 500 && e.status !== 429 && e.status !== 401) {
        log.error(`${job.kind} refused`, e.status, str(e.body.errcode));
        const out = job.kind === 'out' || job.kind === 'announce';
        if (['copy', 'out', 'announce', 'intro'].includes(job.kind)) this.failed(it, job.src, out ? it.room : it.to_room, str(e.body.error) || String(e.status), out);
        if (job.kind === 'out') this.note(it, SAY.failed, job.src);
        return ids;
      }
      throw e;
    }
    return ids;
  }

  /** The copies joined into one message: only while many wait, only short plain text that answers nothing. Which ones
   *  they are is written down first, so a retry sends the same message. */
  private together(it: MirrorItem, job: Job) {
    if (job.batch) return this.all<Job>('SELECT * FROM job WHERE item = ? AND batch = ? ORDER BY id', it.id, job.batch);
    const waiting = this.all<Job>("SELECT * FROM job WHERE item = ? AND state = 'wait' AND batch IS NULL AND due <= ? ORDER BY id LIMIT 60", it.id, this.now());
    const short = (j: Job) => {
      if (j.kind !== 'copy') return 0;
      const ev = obj(obj(JSON.parse(j.data)).ev);
      const c = obj(ev.content);
      const text = kindOf(str(ev.type), c) === 'text' ? textOf(c).text : '';
      return ev.as !== null && text && text.length <= 200 && !/https?:\/\/|^>/m.test(text) && !replyTo(c) ? text.length : 0;
    };
    const batch = [job];
    if (waiting.filter((j) => j.kind === 'copy').length >= MANY[it.kind] && short(job)) {
      let length = short(job);
      for (const j of waiting.slice(waiting.findIndex((x) => x.id === job.id) + 1)) {
        const n = short(j);
        if (!n || batch.length >= 8 || length + n > 600) break;
        batch.push(j);
        length += n;
      }
    }
    this.db.transaction(() => { for (const j of batch) this.run('UPDATE job SET batch = ? WHERE id = ?', job.id, j.id); })();
    return batch;
  }
  /** In a one-to-one chat the first copy after anything else says which group it is from. */
  private headed(it: MirrorItem, name: string) {
    if (it.kind !== 'dm') return name;
    const last = obj(JSON.parse(this.meta(`last:${it.to_room}`) || '{}'));
    return last.item === it.id && this.now() - Number(last.at) < 30 * 60e3 ? name : `${name} (${cleanName(it.name)})`;
  }

  private async copy(it: MirrorItem, batch: Job[]) {
    const style = styleOf(it.to_net);
    const going = () => this.items.get(it.id)?.status === 'on';
    const list = batch.map((j) => ({ src: j.src, ev: obj(obj(JSON.parse(j.data)).ev) }));
    const names: string[] = [];
    for (const { ev } of list) names.push('as' in ev ? str(ev.as) : await this.nameOf(it, str(ev.sender)));
    const first = names[0] ? this.headed(it, names[0]) : ''; // without a name it already carries one
    if (list.length > 1) {
      const lines = list.map(({ ev }, i) => ({ name: names[i]!, words: textOf(obj(ev.content)) }));
      // Only the first line of the first author wears the group's name, so the next ones still count as theirs.
      const part = merged(lines, style);
      if (first !== names[0]) for (const key of ['body', 'formatted_body']) if (typeof part.content[key] === 'string') part.content[key] = (part.content[key] as string).replace(names[0]!, () => first);
      const id = await this.send(it, it.to_room, this.mark(part, it, 'copy'), `${list[0]!.src}:joined`, going);
      this.db.transaction(() => list.forEach(({ src, ev }, i) => this.keep(it, src, 0, id, 'in', 'joined', names[i], lines[i]!.words, { ts: Number(ev.ts) || 0, sender: str(ev.sender) })))();
    } else {
      const { src, ev } = list[0]!;
      const c = obj(ev.content);
      const { reply, quote } = await this.answered(it, replyTo(c));
      const parts = partsOf(str(ev.type), c, first || null, style, quote);
      const done = new Map(this.copies(it.id, src).map((s) => [s.part, s.dst])); // a retry after its first part went
      const own = wordsOf(kindOf(str(ev.type), c), c);
      const words = quote ? quoted(own, quote) : own;
      for (const [i, part] of parts.entries()) {
        if (done.has(i)) continue;
        if (reply && i === 0) part.content['m.relates_to'] = { 'm.in_reply_to': { event_id: reply } };
        const id = await this.send(it, it.to_room, this.mark(part, it, 'copy'), `${src}:${i}`, going);
        this.keep(it, src, i, id, 'in', isMedia(kindOf(str(ev.type), c)) ? 'file' : 'copy', first, words, { ts: Number(ev.ts) || 0, sender: str(ev.sender) });
      }
    }
    this.setMeta(`last:${it.to_room}`, JSON.stringify({ item: it.id, at: this.now() }));
  }
  /** What a message of the group answers, as the copy can show it: a real answer to its copy (or to their own message),
   *  else a quote, when there is no copy or it was joined with others. */
  private async answered(it: MirrorItem, target: string): Promise<{ reply: string; quote: { name: string; text: string } | null }> {
    if (!target) return { reply: '', quote: null };
    const theirs = this.byDst(it.id, target).find((s) => s.dir === 'out' && s.kind === 'out');
    if (theirs) return { reply: theirs.src, quote: null };
    const copy = this.copies(it.id, target).at(-1);
    if (copy && copy.kind !== 'joined') return { reply: copy.dst, quote: null };
    if (copy) return { reply: '', quote: { name: copy.author, text: copy.text } };
    const ev = obj(await this.api('GET', `/rooms/${q(it.room)}/event/${q(target)}`).catch((e) => { if (e instanceof HttpError && e.status < 500) return {}; throw e; }));
    const c = obj(ev.content);
    const kind = kindOf(str(ev.type), c);
    if (kind === 'none' || kind === 'call') return { reply: '', quote: null };
    const label: Record<string, string> = { image: 'fotka', video: 'video', file: 'súbor' };
    return { reply: '', quote: { name: await this.nameOf(it, str(ev.sender)), text: wordsOf(kind, c).text || label[kind] || kind } };
  }

  private async out(it: MirrorItem, job: Job, data: Json) {
    const ev = obj(data.ev);
    const c = obj(ev.content);
    const name = await this.guestName(it, str(ev.sender));
    const target = replyTo(c);
    const copy = target ? this.byDst(it.id, target)[0] : undefined;
    const own = target ? this.copies(it.id, target)[0] : undefined;
    const reply = copy && copy.dir === 'in' && !['joined', 'history'].includes(copy.kind) && copy.src.startsWith('$') ? copy.src : own?.dir === 'out' ? own.dst : '';
    const done = new Set(this.copies(it.id, job.src).map((s) => s.part));
    const words = wordsOf(kindOf(str(ev.type), c), c);
    for (const [i, part] of partsOf(str(ev.type), c, it.sign ? name : null, styleOf(it.net)).entries()) {
      if (done.has(i)) continue;
      if (!this.mayWrite(it)) return;
      if (reply && i === 0) part.content['m.relates_to'] = { 'm.in_reply_to': { event_id: reply } };
      const id = await this.send(it, it.room, this.mark(part, it, 'out', { from: name, sign: it.sign }), `${job.src}:${i}`, () => this.mayWrite(it));
      this.keep(it, job.src, i, id, 'out', 'out', it.sign ? name : '', words, { ts: this.now(), sender: str(ev.sender) });
      // This bridge reports no success, so having sent it is all that is known.
      if (it.net === 'discord' && i === 0) this.taken(it, this.byDst(it.id, id)[0]!);
    }
  }

  private async edit(it: MirrorItem, job: Job, data: Json) {
    const src = str(data.src);
    const content = obj(data.content);
    const sent = this.copies(it.id, src);
    const at = sent[0];
    if (!at) return;
    const out = at.dir === 'out';
    if (out && !this.mayWrite(it)) return;
    const room = out ? it.room : it.to_room;
    const words = wordsOf(kindOf('m.room.message', content), content);
    if (words.text === at.text) return;
    const keep = () => this.run('UPDATE sent SET text = ?, html = ? WHERE item = ? AND src = ?', words.text, words.html, it.id, src);
    const by = out ? { from: await this.guestName(it, str(data.sender)), sign: it.sign } : {};
    if (this.changeable(sent)) {
      await this.change(it, at, { ...at, ...words }, job.src, by);
      return void keep();
    }
    if (!worthSaying(at.text, words.text)) return void keep();
    const name = at.author || (out ? '' : await this.nameOf(it, str(data.sender)));
    const fixed = { text: `oprava: ${words.text}`, html: `oprava: ${words.html}` };
    const part = partsOf('m.room.message', { msgtype: 'm.text', body: fixed.text, format: 'org.matrix.custom.html', formatted_body: fixed.html }, name || null, styleOf(out ? it.net : it.to_net))[0]!;
    if (at.kind !== 'joined') part.content['m.relates_to'] = { 'm.in_reply_to': { event_id: at.dst } };
    await this.send(it, room, this.mark(part, it, out ? 'out' : 'copy', by), job.src, out ? () => this.mayWrite(it) : undefined);
    keep();
  }
  /** Whether the network still lets a sent message change. */
  private changeable(sent: Sent[]) { return sent.length === 1 && !FILES.includes(sent[0]!.kind) && this.canChange(sent[0]!.at); }
  canChange(at: number) { return this.now() - at < EDITABLE; }
  /** Rewrites one sent message (`to`: its words and reactions now); in a joined one only that line. */
  private async change(it: MirrorItem, at: Sent, to: Pick<Sent, 'text' | 'html' | 'line'>, txn: string, extra: Json = {}) {
    const out = at.dir === 'out';
    const style = styleOf(out ? it.net : it.to_net);
    const words = reacted(to, to.line);
    const part = at.kind === 'joined' ? merged(this.byDst(it.id, at.dst).map((r) => ({ name: r.author, words: r.src === at.src ? words : reacted(r, r.line) })), style)
      : partsOf('m.room.message', { msgtype: 'm.text', body: words.text, format: 'org.matrix.custom.html', formatted_body: words.html }, at.author || null, style)[0]!;
    await this.replace(it, out ? it.room : it.to_room, at.dst, part, txn, extra, out ? () => this.mayWrite(it) : undefined);
  }
  async replace(it: MirrorItem, room: string, dst: string, part: Part, txn: string, extra: Json = {}, still?: () => boolean) {
    await this.send(it, room, this.mark({ type: part.type, content: { ...part.content, body: `* ${str(part.content.body)}`, 'm.new_content': part.content, 'm.relates_to': { rel_type: 'm.replace', event_id: dst } } }, it, 'edit', extra), txn, still);
  }

  /** Takes a sent message back. */
  async unsend(room: string, event: string, txn: string) { await this.api('PUT', `/rooms/${q(room)}/redact/${q(event)}/${q(`mirror:${Bun.hash(`${txn}:${event}`).toString(36)}`)}`, {}); }
  private async remove(it: MirrorItem, job: Job, data: Json) {
    const src = str(data.src);
    for (const s of this.copies(it.id, src)) {
      const room = s.dir === 'out' ? it.room : it.to_room;
      const rest = s.kind === 'joined' ? this.byDst(it.id, s.dst).filter((r) => r.src !== src) : [];
      if (rest.length) {
        await this.replace(it, room, s.dst, merged(rest.map((r) => ({ name: r.author, words: reacted(r, r.line) })), styleOf(it.to_net)), job.src);
      } else {
        await this.api('PUT', `/rooms/${q(room)}/redact/${q(s.dst)}/${q(`mirror:${Bun.hash(`${it.id}:${job.src}:${s.part}`).toString(36)}`)}`, {});
      }
      this.run('DELETE FROM sent WHERE id = ?', s.id);
    }
  }

  /** Karchi's own reaction in the group, on the copy (or on their message): true there as well. */
  private async react(it: MirrorItem, job: Job, data: Json) {
    const target = str(data.target);
    const theirs = this.byDst(it.id, target).find((s) => s.dir === 'out' && s.kind === 'out');
    const copy = this.copies(it.id, target).at(-1);
    const on = theirs ? theirs.src : copy && copy.kind !== 'joined' ? copy.dst : '';
    if (!on) return;
    await this.readers.clear(it, on); // the network keeps one reaction of his on a message
    const id = await this.send(it, it.to_room, this.mark({ type: 'm.reaction', content: { 'm.relates_to': { rel_type: 'm.annotation', event_id: on, key: str(data.key) } } }, it, 'react'), job.src);
    this.keep(it, job.src, 0, id, 'in', 'react');
  }
  /** „❤️ Peter, Zuzka · 😂 Tomáš“: under a copied message's words while it can still change (nobody's phone rings for
   *  an edit), under a file, a message in several pieces and their own one as one line, which later reactions change. */
  private async summary(it: MirrorItem, job: Job) {
    const theirs = this.byDst(it.id, job.src).find((s) => s.dir === 'out');
    const sent = theirs ? [] : this.copies(it.id, job.src);
    const at = theirs || sent.at(-1);
    if (!at) return;
    const by = new Map<string, string[]>();
    for (const r of this.all<{ who: string; key: string }>('SELECT who, key FROM react WHERE item = ? AND target = ? ORDER BY rowid', it.id, job.src)) by.set(r.key, [...(by.get(r.key) || []), await this.nameOf(it, r.who)]);
    const text = [...by].map(([key, who]) => `${key} ${who.join(', ')}`).join(' · ');
    if (!theirs && !FILES.includes(at.kind) && sent.length === 1) {
      // Meta lets a message change five times: the rest stays for what its author changes.
      if (text === at.line || !this.changeable(sent) || (['messenger', 'instagram'].includes(it.to_net) && this.byDst(it.id, at.dst).reduce((n, r) => n + r.lines, 0) >= 3)) return;
      await this.change(it, at, { ...at, line: text }, `reacts:${job.src}:${job.id}`);
      this.run('UPDATE sent SET line = ?, lines = lines + 1 WHERE id = ?', text, at.id);
      return;
    }
    const was = this.copies(it.id, `reacts:${job.src}`)[0];
    if (!was) { if (text) await this.say(it, `reacts:${job.src}`, text, theirs ? theirs.src : at.dst, 'react'); return; }
    if (was.text === text || this.now() - was.at > EDITABLE) return;
    await this.replace(it, it.to_room, was.dst, aside(text || '–', styleOf(it.to_net)), `reacts:${job.src}:${job.id}`);
    this.run('UPDATE sent SET text = ? WHERE id = ?', text, was.id);
  }
  async say(it: MirrorItem, src: string, text: string, reply = '', kind = 'note') {
    const part = aside(text, styleOf(it.to_net));
    if (reply) part.content['m.relates_to'] = { 'm.in_reply_to': { event_id: reply } };
    const id = await this.send(it, it.to_room, this.mark(part, it, kind), src);
    this.keep(it, src, 0, id, 'in', 'note', '', { text, html: '' });
  }
  private async intro(it: MirrorItem, job: Job) {
    // Nobody is in the group yet (their privacy wants an invitation first): the first message waits for them.
    if (it.kind === 'group') {
      await this.whoIsThere(it);
      if (this.meta(`left:${it.id}`)) return this.setMeta(`intro-due:${it.id}`, '1');
    }
    const names = await this.names(it, true);
    const members = [...names].filter(([id]) => !id.startsWith('guest:')).map(([, name]) => name);
    const text = introText(it, members);
    const id = await this.send(it, it.to_room, this.mark({ type: 'm.room.message', content: { msgtype: 'm.text', body: text, 'm.mentions': {} } }, it, 'intro'), job.src);
    this.keep(it, job.src, 0, id, 'in', 'note', '', { text: '', html: '' });
  }
  private async happened(it: MirrorItem, job: Job, data: Json) {
    const name = () => (data.name ? Promise.resolve(shortNames([[str(data.who), str(data.name)]]).get(str(data.who))!) : this.nameOf(it, str(data.who)));
    const text = data.how === 'call' ? SAY.call(str(data.body)) : data.how === 'joined' ? SAY.joined(await name()) : SAY.left(await name());
    await this.say(it, job.src, text, '', 'copy'); // it waits for Karchi's reading window like the group's words
  }
  /** The copy wears the group's name and picture as they are now. */
  private async state(it: MirrorItem, data: Json) {
    const type = str(data.type);
    const read = async (room: string) => obj(await this.api('GET', `/rooms/${q(room)}/state/${q(type)}`).catch((e) => { if (e instanceof HttpError && e.status === 404) return {}; throw e; }));
    const key = type === 'm.room.name' ? 'name' : 'url';
    const now = str((await read(it.room))[key]);
    if (now && now !== str((await read(it.to_room))[key])) await this.api('PUT', `/rooms/${q(it.to_room)}/state/${q(type)}`, { [key]: now });
  }
  private async whoIsThere(it: MirrorItem) {
    const joined = Object.keys(obj(obj(await this.api('GET', `/rooms/${q(it.to_room)}/joined_members`)).joined));
    if (!joined.some((id) => this.person(id))) return this.setMeta(`left:${it.id}`, '1');
    this.run('DELETE FROM meta WHERE key = ?', `left:${it.id}`);
    if (this.run('DELETE FROM meta WHERE key = ?', `intro-due:${it.id}`).changes) this.begin(it);
  }

  // ---------------------------------------------------------------- how it stands

  stateOf(it: MirrorItem): MirrorState {
    const count = (sql: string) => this.get<{ n: number }>(sql, it.id)?.n || 0;
    return {
      sent: count("SELECT count(DISTINCT src) n FROM sent WHERE item = ? AND dir = 'in' AND kind IN ('copy', 'joined', 'file')"),
      out: count("SELECT count(DISTINCT src) n FROM sent WHERE item = ? AND dir = 'out' AND kind = 'out'"),
      waiting: count("SELECT count(*) n FROM job WHERE item = ? AND state = 'wait' AND kind IN ('copy', 'out')"),
      held: this.all<Job>("SELECT * FROM job WHERE item = ? AND state = 'held' ORDER BY id DESC LIMIT 20", it.id).map((j) => ({ event: j.src, at: j.due })),
      failed: this.all<{ room: string; event: string; why: string; at: number; out: number }>('SELECT * FROM fail WHERE item = ? ORDER BY at DESC LIMIT 5', it.id)
        .map((f) => ({ room: f.room, event: f.event, why: f.why, at: f.at, ...(f.out ? { out: true } : {}) })),
      ...(this.meta(`left:${it.id}`) ? { left: true } : {}),
      ...(this.eye.on(it) ? { signs: this.eye.stateOf(it) } : {}),
      ...(this.readers.stateOf(it) ? { readers: this.readers.stateOf(it) } : {}),
      ...(it.history && this.past ? { history: this.past.stateOf(it) } : {}),
    };
  }
  /** Tells Weft how each copy stands, when that changed. */
  async report() {
    const state = { items: Object.fromEntries([...this.items.values()].map((it) => [it.id, this.stateOf(it)])) };
    const json = JSON.stringify(state);
    if (json === this.shown) return;
    await this.api('PUT', `/user/${q(this.me.user)}/account_data/${MIRROR_STATE}`, state);
    this.shown = json;
  }

  // ---------------------------------------------------------------- the loop

  private filter() {
    const rooms = [...new Set(this.active().flatMap((it) => [it.room, it.to_room]))];
    return JSON.stringify({
      presence: { types: [] }, account_data: { types: [MIRROR] },
      room: { ...(rooms.length ? { rooms } : { rooms: ['!none:none'] }), ephemeral: { types: this.active().some((it) => it.seen || it.readers) ? ['m.receipt'] : [] }, account_data: { types: [] }, state: { types: [] }, timeline: { limit: 100, types: TYPES } },
    });
  }
  /** A room's events from `since` on, read back from its end (a new item, or a sync that left some out). */
  private async back(room: string, since: number, from = '') {
    const out: Event[] = []; // newest first, as they are read
    const flt = q(JSON.stringify({ types: TYPES }));
    for (let page = 0; page < 30; page++) {
      const r = obj(await this.api('GET', `/rooms/${q(room)}/messages?dir=b&limit=100&filter=${flt}${from ? `&from=${q(from)}` : ''}`));
      const chunk = arr(r.chunk) as Event[];
      out.push(...chunk.filter((ev) => ev.origin_server_ts >= since));
      from = str(r.end);
      if (!from || !chunk.length || chunk.every((ev) => ev.origin_server_ts < since || this.get('SELECT event FROM seen WHERE event = ?', ev.event_id))) break;
    }
    return out.reverse(); // many share one second on some networks, so only this order is right
  }
  /** One sync and what it brought; `timeout` is how long the homeserver may wait for something new. */
  async sync(timeout = 30_000) {
    const since = this.meta('since');
    const r = obj(await this.api('GET', `/sync?timeout=${since ? timeout : 0}&filter=${q(this.filter())}${since ? `&since=${q(since)}` : ''}`, undefined, timeout + 60_000));
    const account = arr(obj(r.account_data).events).map(obj).find((ev) => ev.type === MIRROR);
    const begun = account ? this.take(account.content) : [];
    const byRoom = new Map<string, Event[]>();
    for (const [room, data] of Object.entries(obj(obj(r.rooms).join))) {
      const t = obj(obj(data).timeline);
      const events = arr(t.events) as Event[];
      const oldest = Math.min(...this.active().filter((it) => it.room === room || it.to_room === room).map((it) => this.since(it)), Infinity);
      const more = since && t.limited && oldest !== Infinity ? await this.back(room, oldest, str(t.prev_batch)) : [];
      byRoom.set(room, since ? [...more, ...events] : events.filter((ev) => ev.origin_server_ts >= oldest));
    }
    // A new copy starts at the moment Weft made it, which this sync's filter did not cover yet.
    for (const it of begun) for (const room of [it.room, it.to_room]) byRoom.set(room, [...await this.back(room, this.since(it)), ...(byRoom.get(room) || [])]);
    this.ingest(byRoom, () => {
      for (const [room, data] of Object.entries(obj(obj(r.rooms).join))) for (const ev of arr(obj(obj(data).ephemeral).events).map(obj)) if (ev.type === 'm.receipt') this.receipts(room, obj(ev.content));
      this.setMeta('since', str(r.next_batch));
    });
    this.run('DELETE FROM seen WHERE at < ?', this.now() - 60 * 864e5);
    this.readers.prune();
  }
}

export default function mirror(): Service {
  return mirrorService({
    base: env('HOMESERVER', 'http://127.0.0.1:8008'), dir: expandHome(env('MIRROR_DIR', join(homedir(), 'matrix-spike', 'mirror'))),
    mint: expandHome(env('MINT_LOGIN', MINT)), gap: envInt('MIRROR_GAP_MS', 1500), archive: env('ARCHIVE_URL', 'http://127.0.0.1:29324'),
  });
}

export function mirrorService(o: { base: string; dir: string; mint: string; gap?: number; reacts?: number; archive?: string; pastGap?: number; eye?: number; readers?: number }): Service {
  let stopped = false;
  return {
    name: 'mirror',
    stop: () => { stopped = true; },
    async start() {
      mkdirSync(o.dir, { recursive: true, mode: 0o700 });
      const call = homeserver(o.base);
      const me = await tokenLogin(call, { tokenFile: join(o.dir, 'token'), mint: o.mint, device: 'Weft: kópie skupín' });
      const raw = homeserverRaw(o.base);
      const past: PastSource | undefined = o.archive ? {
        archive: (path) => fetch(`${o.archive}${path}`, { headers: { Authorization: `Bearer ${me.token}` }, signal: AbortSignal.timeout(120_000) }),
        upload: async (data, type, name) => str(obj(JSON.parse(new TextDecoder().decode((await raw('POST', `/_matrix/media/v3/upload?filename=${q(name)}`, me.token, { data, type, timeoutMs: 120_000 })).body))).content_uri),
      } : undefined;
      const m = new Mirror(call, me, join(o.dir, 'mirror.db'), { ...o, past });
      await m.report();
      // Nothing goes out before it is read what was removed or rewritten while the service was down.
      const caught = m.sync(0);
      const reading = (async () => { await caught; while (!stopped) await m.sync(); })();
      const sending = (async () => {
        await caught;
        let pause = 1000;
        while (!stopped) {
          try {
            await m.work();
            await m.report();
            pause = 1000;
          } catch (e) {
            // The homeserver does not answer: the same jobs wait and are tried again.
            log.error('sending waits', pause / 1000, 's:', e instanceof Error ? e.message : e);
            pause = Math.min(pause * 2, 5 * 60e3);
          }
          await Bun.sleep(pause);
        }
      })();
      // The history has a loop of its own: the archive being away never holds what is written now.
      const older = (async () => {
        await caught;
        let pause = 1000;
        while (!stopped) {
          try {
            while (!stopped && await m.past?.step()) await m.report();
            pause = 1000;
          } catch (e) {
            log.error('history waits:', e instanceof Error ? e.message : e);
            pause = 10e3; // a copy it does not go into waits by itself (past.ts)
          }
          for (let t = 0; t < pause && !stopped; t += 1000) await Bun.sleep(1000);
        }
      })();
      try { await Promise.all([reading, sending, older]); } finally { stopped = true; await Promise.allSettled([reading, sending, older]); m.db.close(); stopped = false; }
    },
  };
}
