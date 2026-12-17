// A copied group's history: everything written there before the copy began, sent into the copy when Karchi asks for it
// (MirrorItem.history). No network lets a message wear an older time, so the time stands in the text: the old messages
// of a day come together under its date, „9:41 Peter: ideme?“ on each line; a photo or a file comes by itself with its
// day, time and author under it.
//
// - It is gathered once into the table `past` (the homeserver back to the room's start, then what the archive has
//   stored; no bridge is asked for anything) and sent from there, oldest first, so a restart goes on where it was.
// - It never stands in the way of what is written now: it goes only while nothing new waits, slowly (PAST_GAP), at
//   most PAST_DAY messages a day, as the networks block accounts that send a lot at once.
// - What was removed or rewritten in the group while it waited goes out as it is there now.
import { type MirrorItem, type MirrorState, type Part, type Rich, MIRROR, SAY, escapeHtml, isMedia, kindOf, named, partsOf, pieces, plain, stacked, styleOf, wordsOf } from '../../app/src/mirror-text.ts';
import { HttpError, q } from '../lib/hs.ts';
import { type Event, type Mirror, rewritten, unsigned } from './index.ts';

type Json = Record<string, unknown>;
/** What Weft turned off while a message waited for its turn does not go. */
export class Stopped extends Error {}
class Refused extends Error { constructor(readonly status: number) { super(`archive ${status}`); } }
/** One old message: `who` is a user id, or a name the archive knows („name:Peter Malý“). `file`: what is sent for it,
 *  a message's content on the homeserver or a file of the archive. */
type File = { type: string; content: Json } | { archive: number; name: string; kind: string; mime: string; caption: string };
type Past = { item: string; ts: number; seq: number; id: string; who: string; text: string; html: string; line: string; quote: string; file: string | null; batch: number | null; tried: number; dirty: number };
type ArchiveFile = { id: number; name?: string | null; kind?: string; mime?: string; size?: number | null; here?: boolean };
type Archived = { id: string; ts: number; sender: string; me: boolean; body: string; files?: ArchiveFile[]; poll?: unknown };

export const PAST_GAP = 6000;
export const PAST_DAY = 600;
const BLOCK = 1500; // characters of one message with a day's lines
const LINES = 25;
const FILE_MAX = 64 * 2 ** 20; // a larger archive file is only named
const TRIES = 8; // of a file the archive fails on, each later than the one before (HOLD): four minutes
const HOLD = [1000, 5 * 60e3] as const; // a copy whose history does not go waits so long, twice as long each time
const ZONE = 'Europe/Bratislava';
const PAST_TYPES = ['m.room.message', 'm.sticker', 'm.reaction', 'org.matrix.msc3381.poll.start', 'm.poll.start'];
/** How the archive writes a file in a message's words. */
const LABEL = /^\[(?:\d+ )?(?:Fotka|fotky|Video|Súbor|Zvuková správa|Zvuk|Nálepka|GIF)\]\s*/;
const WORD: Record<string, string> = { image: '📷 fotka', video: '🎬 video', audio: '🎵 zvuk', file: '📎 súbor', sticker: 'nálepka' };

export const PAST_SCHEMA = `
  CREATE TABLE IF NOT EXISTS past (item TEXT NOT NULL, ts INTEGER NOT NULL, seq INTEGER NOT NULL, id TEXT NOT NULL, who TEXT NOT NULL,
    text TEXT NOT NULL, html TEXT NOT NULL, line TEXT NOT NULL, quote TEXT NOT NULL, file TEXT, batch INTEGER, tried INTEGER NOT NULL DEFAULT 0, dirty INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (item, id));
  CREATE INDEX IF NOT EXISTS past_order ON past (item, ts, seq);
`;

const obj = (v: unknown): Json => (typeof v === 'object' && v !== null && !Array.isArray(v) ? v as Json : {});
const str = (v: unknown) => (typeof v === 'string' ? v : '');
const arr = (v: unknown) => (Array.isArray(v) ? v : []);
const DAY = new Intl.DateTimeFormat('sk', { weekday: 'long', day: 'numeric', month: 'numeric', year: 'numeric', timeZone: ZONE });
const DATE = new Intl.DateTimeFormat('sk', { day: 'numeric', month: 'numeric', year: 'numeric', timeZone: ZONE });
const HOUR = new Intl.DateTimeFormat('sk', { hour: 'numeric', minute: '2-digit', hour12: false, timeZone: ZONE });
const said = (f: Intl.DateTimeFormat, ts: number) => f.format(ts).replace(/\s+/g, ' ');
const dayOf = (ts: number) => said(DAY, ts);
const cutTo = (text: string, n: number) => { const t = [...text.replace(/\s+/g, ' ').trim()]; return t.length > n ? `${t.slice(0, n - 1).join('')}…` : t.join(''); };

/** Where the archive answers as Karchi and where its files are put so a bridge can take them. */
export type PastSource = {
  archive: (path: string) => Promise<Response>;
  upload: (data: Uint8Array, type: string, name: string) => Promise<string>;
};

/** What stands on an old message's line: a file is named there, its own words behind it. */
function wordsIn(type: string, content: Json): Rich {
  const kind = kindOf(type, content);
  const words = wordsOf(kind, content);
  const word = isMedia(kind) && kind !== 'voice' && kind !== 'sticker' ? WORD[kind] || kind : '';
  return word ? { text: [word, words.text].filter(Boolean).join(' '), html: [word, words.html].filter(Boolean).join(' ') } : words;
}
/** „Peter“, for an answer „Peter ↩ „kto berie auto?““. */
const author = (p: Past, who: string) => (p.quote ? `${who} ↩ „${p.quote}“` : who);
/** An old message on its line: „9:41 Peter ↩ „kto berie auto?“: ja“, with the group's reactions behind it. */
function lineOf(p: Past, who: string): Rich {
  const at = said(HOUR, p.ts);
  const words = named(author(p, who), { text: p.text, html: p.html, block: /^<(blockquote|ul|ol|pre)\b/.test(p.html) });
  const tail = p.line ? ` (${p.line})` : '';
  return { text: `${at} ${words.text}${tail}`, html: `${at} ${words.html}${escapeHtml(tail)}` };
}

export class PastSender {
  private lastSend = 0;
  private tries = new Map<string, number>();
  private late = new Map<string, [string, Json | null]>();
  private held = new Map<string, { until: number; wait: number }>();
  constructor(private m: Mirror, private from: PastSource, private now: () => number, private gap = PAST_GAP, private day = PAST_DAY) {}

  wanted(it: MirrorItem | undefined): it is MirrorItem { return !!it && it.status === 'on' && !!it.history && !it.history.stop; }
  private gathered(it: MirrorItem) { return !!this.m.meta(`past:${it.id}`); }
  stateOf(it: MirrorItem): MirrorState['history'] {
    if (!it.history) return undefined;
    if (!this.gathered(it)) return { total: 0, left: 0 };
    return { total: Number(this.m.meta(`past:${it.id}`)), left: this.m.get<{ n: number }>('SELECT count(*) n FROM past WHERE item = ?', it.id)!.n, ready: true, ...(Number(this.m.meta(`past-lost:${it.id}`)) ? { lost: Number(this.m.meta(`past-lost:${it.id}`)) } : {}), ...(this.sentToday() >= this.day ? { tomorrow: true } : {}) };
  }
  forget(item: string) {
    this.m.run('DELETE FROM past WHERE item = ?', item);
    this.m.run('DELETE FROM meta WHERE key IN (?, ?, ?, ?)', `past:${item}`, `past-names:${item}`, `past-lost:${item}`, `past-gen:${item}`);
  }
  /** A change in the group of a message that still waits here; true when it did. */
  change(it: MirrorItem, id: string, content: Json | null) {
    if (it.history && !this.gathered(it)) this.late.set(`${it.id}\n${id}`, [id, content]); // it may be read already: again once it is kept
    const p = this.m.get<Past>('SELECT * FROM past WHERE item = ? AND id = ?', it.id, id);
    if (!p) return false;
    // On its way (its answer may even be lost): it keeps its place, and what went out is taken back (again).
    const going = p.batch !== null;
    if (!content && going) this.m.run("UPDATE past SET text = '', html = '', line = '', quote = '', file = NULL, dirty = 1 WHERE item = ? AND id = ?", it.id, id);
    else if (!content) this.m.run('DELETE FROM past WHERE item = ? AND id = ?', it.id, id);
    else if (p.text) {
      const file = p.file ? JSON.parse(p.file) as File : null;
      const now = file && 'content' in file ? rewritten(file.content, content) : content;
      const w = wordsIn('m.room.message', now);
      if (w.text === p.text && w.html === p.html) return true;
      this.m.run('UPDATE past SET text = ?, html = ?, dirty = ?, file = ? WHERE item = ? AND id = ?', w.text, w.html, going ? 1 : 0, file && 'content' in file ? JSON.stringify({ ...file, content: now }) : p.file, it.id, id);
    }
    return true;
  }

  // ---------------------------------------------------------------- gathering

  private async page(path: string): Promise<Archived[]> {
    const res = await this.from.archive(path);
    if (res.status === 404) return []; // no archive of this chat
    if (!res.ok) throw new Error(`archive ${res.status}`);
    return arr(obj(await res.json()).messages) as Archived[];
  }
  private async gather(it: MirrorItem) {
    const rows: Past[] = [];
    let seq = 0;
    const add = (p: Omit<Past, 'item' | 'seq' | 'batch' | 'tried' | 'dirty'>) => { rows.push({ ...p, item: it.id, seq: seq--, batch: null, tried: 0, dirty: 0 }); };
    const edits = new Map<string, Json>();
    const reactions = new Map<string, [string, string][]>();
    const answers = new Map<string, string>(); // message -> what it answers
    let lowest = it.at;
    const filter = q(JSON.stringify({ types: PAST_TYPES }));
    for (let from = ''; ;) {
      const r = obj(await this.m.api('GET', `/rooms/${q(it.room)}/messages?dir=b&limit=500&filter=${filter}${from ? `&from=${q(from)}` : ''}`));
      const chunk = arr(r.chunk) as Event[];
      for (const ev of chunk) {
        const c = obj(ev.content), rel = obj(c['m.relates_to']);
        if (rel.rel_type === 'm.replace') {
          const to = str(rel.event_id);
          if (!edits.has(to) && !c['com.beeper.dont_render_edited'] && !(MIRROR in c)) edits.set(to, obj(c['m.new_content'])); // the newest comes first
          continue;
        }
        if (ev.type === 'm.reaction') {
          const to = str(rel.event_id), key = /^mxc:/.test(str(rel.key)) ? str(c['com.beeper.reaction.shortcode']) || '🙂' : str(rel.key);
          if (to && key && !(MIRROR in c)) reactions.set(to, [[ev.sender, key], ...(reactions.get(to) || [])]);
          continue;
        }
        // An edit or a reaction counts whenever it came, a message only from before the copy.
        if (ev.origin_server_ts >= it.at) continue;
        lowest = Math.min(lowest, ev.origin_server_ts);
        const mark = obj(c[MIRROR]);
        if (MIRROR in c && mark.kind !== 'out') continue; // what another copy told the group
        const now = edits.get(ev.event_id);
        const got: { content: Json | null; as?: string | null } = MIRROR in c ? unsigned(c, mark) : { content: now ? rewritten(c, now) : c };
        const kind = got.content ? kindOf(ev.type, got.content) : 'none';
        if (!got.content || kind === 'none' || kind === 'call') continue;
        const words = wordsIn(ev.type, got.content);
        if (!words.text) continue;
        const to = str(obj(rel['m.in_reply_to']).event_id);
        if (to) answers.set(ev.event_id, to);
        const here = isMedia(kind) && !!(str(got.content.url) || str(obj(got.content.file).url));
        add({ ts: ev.origin_server_ts, id: ev.event_id, who: got.as ? `name:${got.as}` : ev.sender, text: words.text, html: words.html, line: '', quote: '',
          file: here ? JSON.stringify({ type: ev.type, content: got.content }) : null });
      }
      const next = str(r.end);
      if (!next || next === from || !chunk.length) break;
      from = next;
    }
    const archived = async (query: (before: number, id: string) => string) => {
      for (let before = it.at, id = ''; ;) {
        const list = await this.page(`/_archive/rooms/${q(it.room)}/messages?${query(before, id)}&limit=500`);
        for (const a of list) this.archivedRow(a, add);
        const last = list.at(-1);
        if (!last || (last.ts === before && last.id === id)) return;
        before = last.ts; id = last.id;
      }
    };
    // As Weft shows an old chat: the holes inside the homeserver's own range, then what is older than it.
    if (['messenger', 'discord', 'whatsapp'].includes(it.net) && lowest < it.at) await archived((before, id) => `local=1&after=${lowest}&before=${before}&id=${q(id)}`);
    const floor = lowest;
    await archived((before, id) => `stored=1&before=${id ? before : floor}${id ? `&id=${q(id)}` : ''}`);

    const names = await this.names(it, rows, reactions);
    const byId = new Map(rows.map((p) => [p.id, p]));
    for (const p of rows) {
      const by = new Map<string, string[]>();
      for (const [who, key] of reactions.get(p.id) || []) by.set(key, [...(by.get(key) || []), names[who] || 'Niekto']);
      p.line = [...by].map(([key, who]) => `${key} ${who.join(', ')}`).join(' · ');
      const to = byId.get(answers.get(p.id) || '');
      if (to) p.quote = cutTo(to.text, 40);
    }
    this.m.db.transaction(() => {
      this.m.run('DELETE FROM past WHERE item = ?', it.id);
      for (const p of rows) this.m.run('INSERT OR IGNORE INTO past VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, 0, 0)', p.item, p.ts, p.seq, p.id, p.who, p.text, p.html, p.line, p.quote, p.file);
      this.m.setMeta(`past-names:${it.id}`, JSON.stringify(names));
      this.m.setMeta(`past:${it.id}`, String(this.m.get<{ n: number }>('SELECT count(*) n FROM past WHERE item = ?', it.id)!.n));
    })();
    for (const [key, [id, content]] of [...this.late]) if (key.startsWith(`${it.id}\n`)) { this.late.delete(key); this.change(it, id, content); }
  }
  private archivedRow(a: Archived, add: (p: Omit<Past, 'item' | 'seq' | 'batch' | 'tried' | 'dirty'>) => void) {
    if (!Number.isFinite(a.ts) || !a.id) return;
    const who = a.me ? this.m.me.user : `name:${a.sender}`;
    const words = plain(str(a.body).replace(LABEL, '').trim());
    const base = { ts: a.ts, who, line: '', quote: '' };
    const files = arr(a.files) as ArchiveFile[];
    // The message's words stand under its first file; newest first, as everything here is read.
    for (const [i, f] of [...files.entries()].reverse()) {
      const kind = WORD[str(f.kind)] ? str(f.kind) : 'file';
      const caption = i ? '' : words.text;
      const w = plain([WORD[kind], kind === 'file' ? str(f.name) : '', caption].filter(Boolean).join(' '));
      add({ ...base, id: `${a.id}${i ? `#${i}` : ''}`, text: w.text, html: w.html,
        file: f.here === false || Number(f.size) > FILE_MAX ? null : JSON.stringify({ archive: f.id, name: str(f.name), kind, mime: str(f.mime), caption }) });
    }
    if (files.length) return;
    const poll = obj(a.poll);
    const asked = str(poll.question) ? plain([`📊 ${str(poll.question)}`, ...arr(poll.answers).map((x, i) => `${i + 1}. ${str(obj(x).text)}`)].join('\n')) : null;
    const w = asked || (words.text ? words : plain(str(a.body).trim())); // a file the archive lacks keeps its label
    if (w.text) add({ ...base, id: a.id, text: w.text, html: w.html, file: null });
  }
  /** Everyone who wrote there by the shortest name that is theirs alone, also those who left and those only an export
   *  knows; the same person in both is one. */
  private async names(it: MirrorItem, rows: Past[], reactions: Map<string, [string, string][]>) {
    const keys = new Set([...rows.map((p) => p.who), ...[...reactions.values()].flat().map(([who]) => who)]);
    const members = await this.m.fullNames(it);
    const left: [string, string][] = [];
    for (const key of keys) if (!key.startsWith('name:') && !members.has(key)) left.push([key, await this.m.fullName(it, key)]);
    const byName = new Map([...left, ...members].map(([id, name]) => [this.m.clean(name).toLowerCase(), id]));
    const person = (key: string) => (key.startsWith('name:') ? byName.get(this.m.clean(key.slice(5)).toLowerCase()) : key) || key;
    const strangers = [...keys].filter((key) => person(key) === key && key.startsWith('name:')).map((key): [string, string] => [key, key.slice(5)]);
    const short = this.m.short([...members, ...left, ...strangers, ...it.people.map((p): [string, string] => [`guest:${p.id}`, p.name])]);
    return Object.fromEntries([...keys].map((key) => [key, this.m.clean(it.names?.[person(key)] || '') || short.get(person(key)) || 'Niekto']));
  }

  // ---------------------------------------------------------------- sending

  /** How many went today, of every copy together. */
  private sentToday() { const [day, n] = this.m.meta('past-day').split(' '); return day === new Date(this.now()).toISOString().slice(0, 10) ? Number(n) : 0; }
  private count() { this.m.setMeta('past-day', `${new Date(this.now()).toISOString().slice(0, 10)} ${this.sentToday() + 1}`); }

  /** One message of somebody's history, when one is due: true when it did something. Throws when a server does not
   *  answer. A copy whose history does not go waits alone, later and later; the others' goes on. */
  async step(): Promise<boolean> {
    if (this.now() - this.lastSend < this.gap) return false;
    let trouble: unknown;
    for (const { id } of [...this.m.items.values()]) {
      const it = this.m.items.get(id), held = this.held.get(id);
      if (!this.wanted(it) || this.m.meta(`left:${id}`) || this.m.waits(id) || (held && this.now() < held.until)) continue;
      try {
        const did = await this.turn(it);
        this.held.delete(id);
        if (did) return true;
      } catch (e) {
        if (e instanceof Stopped) return true;
        const wait = Math.min(held ? held.wait * 2 : HOLD[0], HOLD[1]);
        this.held.set(id, { until: this.now() + wait, wait });
        trouble ??= e;
      }
    }
    if (trouble) throw trouble;
    return false;
  }
  private async turn(it: MirrorItem): Promise<boolean> {
    const id = it.id;
    if (!this.gathered(it)) { await this.gather(it); return true; }
    const first = this.m.get<Past>('SELECT * FROM past WHERE item = ? ORDER BY ts, seq LIMIT 1', id);
    if (!first) {
      if (this.m.meta(`past-end:${id}`)) return false;
      this.m.setMeta(`past-end:${id}`, '1');
      if (this.m.meta(`past:${id}`) !== '0') this.m.note(it, SAY.pastEnd, '', `past-end:${id}`);
      return true;
    }
    if (this.sentToday() >= this.day) return false;
    const files = !!it.history?.files;
    let rows = first.batch === null ? [] : this.batch(it, first.batch);
    // Tried before: what of it the copy has is asked there, as the answer may have been lost.
    const there = rows.length ? await this.arrived(it, this.key(it, rows), first.tried) : new Map<number, string>();
    // One of the archive that is on its way was only named then (its files were off), so it stays named.
    const file = !!first.file && files && rows.length < 2 && !(rows.length && 'archive' in JSON.parse(first.file));
    if (!rows.length) {
      if (file && !await this.fetched(first)) { this.m.run('UPDATE past SET file = NULL WHERE item = ? AND id = ?', id, first.id); return this.turn(it); }
      if (file && !this.m.get('SELECT id FROM past WHERE item = ? AND id = ? AND file IS NOT NULL', id, first.id)) return true; // removed meanwhile
      // Which lines go together is written down first, so a retry after a crash sends the same message.
      rows = this.together(it, file);
      if (!rows.length) return true;
    }
    const key = this.key(it, rows), src = file ? rows[0]!.id : `past:${id}:${key}`;
    const dirty = () => !!this.m.get('SELECT id FROM past WHERE item = ? AND batch = ? AND dirty = 1 LIMIT 1', id, rows[0]!.batch);
    try {
      if (!dirty()) {
        const { parts, label } = file ? this.fileParts(it, rows[0]!) : this.blockParts(it, rows);
        for (const [i, part] of parts.entries()) {
          const at = there.get(i) ?? await this.m.send(it, it.to_room, this.m.mark(part, it, 'history', { past: key, part: i }), `past:${id}:${key}:${i}`, () => this.wanted(this.m.items.get(id)) && !dirty());
          there.set(i, at);
          this.m.keep(it, src, i, at, 'in', file ? 'pastfile' : 'history', label);
        }
      }
    } catch (e) {
      if (e instanceof Stopped && !dirty()) throw e;
      // A room he is no longer in (or a server that has enough) waits, or all of it would be lost.
      if (!(e instanceof Stopped) && (!(e instanceof HttpError) || e.status < 400 || e.status >= 500 || [401, 403, 404, 429].includes(e.status))) throw e;
      // The server does not take this one: a file is only named, a day's messages go one by one, and only the one it
      // still refuses is left out.
      if (e instanceof HttpError && !dirty()) {
        const batch = rows[0]!.batch!, each = (sql: string) => { for (const p of rows) this.m.run(`${sql} WHERE item = ? AND id = ?`, id, p.id); };
        // What of it did go is taken back first, so nothing stands there in halves or twice.
        if (file) each('UPDATE past SET file = NULL');
        if (there.size) { each('UPDATE past SET dirty = 1'); await this.takeBack(it, batch, [...there.values()]); }
        if (file) each('UPDATE past SET batch = NULL');
        else if (rows.length > 1) each('UPDATE past SET batch = seq');
        else {
          this.m.failed(it, first.id, it.to_room, str(e.body.error) || String(e.status), false);
          each('DELETE FROM past');
          this.m.setMeta(`past-lost:${id}`, String(Number(this.m.meta(`past-lost:${id}`)) + 1));
        }
        return this.went();
      }
    }
    // Something in it was rewritten or removed while it was on its way: it is taken back and goes again as it reads now.
    if (dirty()) await this.takeBack(it, rows[0]!.batch!, [...there.values()]);
    else this.done(it, rows);
    return this.went();
  }
  private went() { this.lastSend = this.now(); this.count(); return true; }
  private batch(it: MirrorItem, n: number) { return this.m.all<Past>('SELECT * FROM past WHERE item = ? AND batch = ? ORDER BY ts, seq', it.id, n); }
  /** What a message says of itself, so it is known again in the copy. After one was taken back the next is another one. */
  private key(it: MirrorItem, rows: Past[]) { return `${rows[0]!.batch}:${this.m.meta(`past-gen:${it.id}`) || 0}`; }
  /** The parts of a message that did come into the copy: part → event. */
  private async arrived(it: MirrorItem, key: string, since: number) {
    const out = new Map<number, string>();
    for (let from = ''; ;) {
      const r = obj(await this.m.api('GET', `/rooms/${q(it.to_room)}/messages?dir=b&limit=100${from ? `&from=${q(from)}` : ''}`));
      const chunk = arr(r.chunk) as Event[];
      for (const ev of chunk) {
        const mark = obj(obj(ev.content)[MIRROR]);
        if (ev.sender === this.m.me.user && mark.item === it.id && mark.past === key) out.set(Number(mark.part), ev.event_id);
      }
      const next = str(r.end);
      if (!next || next === from || !chunk.length || chunk.at(-1)!.origin_server_ts < since - 5 * 60e3) return out;
      from = next;
    }
  }
  private async takeBack(it: MirrorItem, batch: number, events: string[]) {
    for (const id of events) {
      await this.m.unsend(it.to_room, id, `past:${it.id}:gone`);
      this.m.run('DELETE FROM sent WHERE item = ? AND dst = ?', it.id, id);
    }
    this.m.db.transaction(() => {
      this.m.run("DELETE FROM past WHERE item = ? AND batch = ? AND text = ''", it.id, batch);
      this.m.run('UPDATE past SET batch = NULL, dirty = 0 WHERE item = ? AND batch = ?', it.id, batch);
      this.m.setMeta(`past-gen:${it.id}`, String(Number(this.m.meta(`past-gen:${it.id}`)) + 1));
    })();
  }
  private done(it: MirrorItem, rows: Past[]) {
    this.m.db.transaction(() => { for (const p of rows) this.m.run('DELETE FROM past WHERE item = ? AND id = ?', it.id, p.id); })();
    this.m.setMeta(`last:${it.to_room}`, JSON.stringify({ item: '', at: this.now() })); // in a one-to-one chat the next copy names its group again
  }
  private who(it: MirrorItem, p: Past) { return this.m.clean(it.names?.[p.who] || '') || str(obj(JSON.parse(this.m.meta(`past-names:${it.id}`) || '{}'))[p.who]) || 'Niekto'; }
  private head(it: MirrorItem, ts: number) { return ['História', it.kind === 'dm' ? this.m.clean(it.name) : '', dayOf(ts)].filter(Boolean).join(' · '); }

  /** The next messages that go as one: a file alone, else a day's lines as many as fit. */
  private together(it: MirrorItem, file: boolean) {
    const rows: Past[] = [];
    const max = Math.min(BLOCK, styleOf(it.to_net).max);
    let length = 0;
    for (const p of this.m.all<Past>('SELECT * FROM past WHERE item = ? ORDER BY ts, seq LIMIT ?', it.id, file ? 1 : LINES)) {
      if (!rows.length) length = this.head(it, p.ts).length;
      const n = [...lineOf(p, this.who(it, p)).text].length + 1;
      if (rows.length && (length + n > max || dayOf(p.ts) !== dayOf(rows[0]!.ts) || p.batch !== null || (p.file && it.history?.files))) break;
      rows.push(p);
      length += n;
    }
    const batch = rows[0]?.seq ?? null;
    this.m.db.transaction(() => { for (const p of rows) this.m.run('UPDATE past SET batch = ?, tried = ?, dirty = 0 WHERE item = ? AND id = ?', batch, this.now(), it.id, p.id); })();
    return batch === null ? [] : this.batch(it, batch);
  }
  private blockParts(it: MirrorItem, rows: Past[]) {
    const style = styleOf(it.to_net);
    const head = this.head(it, rows[0]!.ts);
    const title: Rich = { text: head, html: `<strong>${escapeHtml(head)}</strong>` };
    const lines = rows.map((p) => lineOf(p, this.who(it, p)));
    const whole = [title, ...lines];
    const parts = whole.reduce((n, l) => n + [...l.text].length + 1, 0) <= style.max - 20 ? [stacked(whole, style)]
      // One message longer than the network takes: in pieces, each under the date.
      : pieces(lines.map((l) => l.text).join('\n'), style.max - head.length - 20).map((piece) => stacked([title, plain(piece)], style));
    return { parts, label: '' };
  }
  private fileParts(it: MirrorItem, p: Past): { parts: Part[]; label: string } {
    const file = JSON.parse(p.file!) as Extract<File, { type: string }>;
    const label = [`${said(DATE, p.ts)} ${said(HOUR, p.ts)}`, it.kind === 'dm' ? `(${this.m.clean(it.name)})` : '', author(p, this.who(it, p))].filter(Boolean).join(' ');
    return { parts: partsOf(file.type, file.content, label, styleOf(it.to_net)), label };
  }
  /** Whether its file is on the homeserver, where the bridges take files from; one of the archive is put there first. */
  private async fetched(p: Past): Promise<boolean> {
    const file = JSON.parse(p.file!) as File;
    if (!('archive' in file)) return true;
    const key = `${p.item}:${p.id}`;
    try {
      const res = await this.from.archive(`/_archive/media/${file.archive}`);
      if ([403, 404, 410].includes(res.status)) return false;
      if (!res.ok) throw new Refused(res.status);
      if (Number(res.headers.get('content-length')) > FILE_MAX) { await res.body?.cancel(); return false; }
      const data = new Uint8Array(await res.arrayBuffer());
      const name = file.name || ({ image: 'fotka.jpg', video: 'video.mp4', audio: 'zvuk.mp3' } as Record<string, string>)[file.kind] || 'subor';
      const url = await this.from.upload(data, file.mime || 'application/octet-stream', name);
      const ready = { type: 'm.room.message', content: { msgtype: ({ image: 'm.image', video: 'm.video', audio: 'm.audio' } as Record<string, string>)[file.kind] || 'm.file',
        url, filename: name, body: file.caption || name, info: { mimetype: file.mime || 'application/octet-stream', size: data.length } } };
      this.m.run('UPDATE past SET file = ? WHERE item = ? AND id = ?', JSON.stringify(ready), p.item, p.id); // a retry does not upload it again
      this.tries.delete(key);
      return true;
    } catch (e) {
      const status = e instanceof HttpError || e instanceof Refused ? e.status : 0;
      if (e instanceof HttpError && status >= 400 && status < 500 && ![401, 408, 429].includes(status)) return false; // too large for the homeserver
      // Nobody answers there, or not now: it waits. Only what keeps failing while they run is given up.
      if ((!status && (e as Error).name !== 'TimeoutError') || [401, 408, 429, 502, 503, 504].includes(status)) throw e;
      const n = (this.tries.get(key) || 0) + 1;
      this.tries.set(key, n);
      if (n >= TRIES) { this.tries.delete(key); return false; }
      throw e;
    }
  }
}
