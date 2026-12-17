// Who of the group read what, shown to the people of its copy (MirrorItem.readers, Karchi's switch, off until he turns
// it on; the group is told once). The group's read receipts say how far each member read, and so does whatever a member
// writes or reacts with. Nothing of the commands below goes to the group.
//
// - „/videli“ answers a message of the copy (without an answer: the newest) with who of the group has it read, who not
//   yet and whose reading cannot be seen (no receipts from them). Their own messages there too.
// - „/reakcie zap“, or „/nastavenia“ (a poll where the network has polls), puts Karchi's reaction on the newest copies:
//   a member's sign when only they read it, 2️⃣ 3️⃣ … when that many did, ✅ when everyone whose reading shows did. One
//   reaction a message, as WhatsApp, Messenger and Instagram keep one of a person. Never on their own messages (it would
//   ring at them) and never over Karchi's own reaction there.
// - It changes at most once in PAUSE, at most CHANGES reactions a round, and only on the newest LAST copies.
// - „/znak Jana 🦊“ gives a member another sign.
import { type MirrorItem, MIRROR, READ_POLL, SAY, readersText, seenText, settingsText } from '../../app/src/mirror-text.ts';
import { HttpError, q } from '../lib/hs.ts';
import { emojiOf } from './eye.ts';
import type { Event, Mirror } from './index.ts';
import { Stopped } from './past.ts';

type Json = Record<string, unknown>;
export const PAUSE = 60e3;
const LAST = 10, CHANGES = 6;
const ALL = '✅';
const REFUSED = '-';
const SIGNS = ['🦊', '🦉', '🐢', '🐼', '🦔', '🐙', '🐝', '🦁', '🐧', '🐸', '🦄', '🐬', '🦋', '🍀', '🌵', '🍄', '🌻', '🚲', '🎈', '🐞', '🦀', '🐳', '🌈', '⭐'];
const POLL = 'org.matrix.msc3381.poll.start';
const POLLS = ['whatsapp']; // where a poll from Karchi's account comes back with their votes
export const RESPONSES = ['org.matrix.msc3381.poll.response', 'm.poll.response'];
const COMMAND = /^\/(videli|seen|nastavenia|settings|reakcie|reactions|znak|sign|emoji)(?![\p{L}\p{N}_])(.*)$/isu;
const ON = /^(zap\S*|áno|ano|on|yes|1)$/i, OFF = /^(vyp\S*|nie|off|no|0)$/i;

export const READERS_SCHEMA = `
  CREATE TABLE IF NOT EXISTS rd_read (room TEXT NOT NULL, who TEXT NOT NULL, ts INTEGER NOT NULL, PRIMARY KEY (room, who));
  CREATE TABLE IF NOT EXISTS rd_ev (event TEXT PRIMARY KEY, ts INTEGER NOT NULL, at INTEGER NOT NULL);
  CREATE TABLE IF NOT EXISTS rd_sign (item TEXT NOT NULL, who TEXT NOT NULL, sign TEXT NOT NULL, PRIMARY KEY (item, who));
  CREATE TABLE IF NOT EXISTS rd_put (item TEXT NOT NULL, room TEXT NOT NULL, target TEXT NOT NULL, key TEXT NOT NULL, event TEXT NOT NULL, n INTEGER NOT NULL, PRIMARY KEY (item, target));
  CREATE TABLE IF NOT EXISTS rd_own (item TEXT NOT NULL, target TEXT NOT NULL, PRIMARY KEY (item, target));
  CREATE TABLE IF NOT EXISTS rd_poll (event TEXT PRIMARY KEY, item TEXT NOT NULL);
`;

const obj = (v: unknown): Json => (typeof v === 'object' && v !== null && !Array.isArray(v) ? v as Json : {});
const str = (v: unknown) => (typeof v === 'string' ? v : '');
const arr = (v: unknown) => (Array.isArray(v) ? v : []);
const bare = (sign: string) => sign.replace(/\uFE0F/g, '');
const keycap = (n: number) => (n >= 10 ? '🔟' : `${n}\uFE0F\u20E3`);
const plain = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
const refused = (e: unknown) => e instanceof HttpError && e.status >= 400 && e.status < 500 && e.status !== 429 && e.status !== 401;

export type Command = { cmd: 'seen' | 'settings' | 'react' | 'sign'; arg: string };
/** A command written in the copy, or undefined. An answer's quote of what it answers is no part of it. */
export function commandOf(body: string): Command | undefined {
  const m = COMMAND.exec(body.replace(/^(?:>[^\n]*\n)+\n?/, '').trim());
  if (!m) return undefined;
  const word = m[1]!.toLowerCase();
  const cmd = ({ videli: 'seen', seen: 'seen', nastavenia: 'settings', settings: 'settings', reakcie: 'react', reactions: 'react' } as const)[word as 'videli'] ?? 'sign';
  return { cmd, arg: m[2]!.trim() };
}
type Put = { item: string; room: string; target: string; key: string; event: string; n: number };
type Copy = { ts: number; senders: Set<string> };
type People = { names: Map<string, string>; known: Map<string, number> };

export class Readers {
  constructor(private m: Mirror, private now: () => number, private pause = PAUSE) {}

  /** They see it now. */
  on(it: MirrorItem | undefined): it is MirrorItem { return !!it && !!it.readers && it.status === 'on'; }
  /** They will once it is not paused: what the group reads counts. */
  counts(it: MirrorItem | undefined): it is MirrorItem { return !!it && !!it.readers && it.status !== 'ended'; }
  /** They want a reaction on each copy. */
  reacts(it: MirrorItem) { return this.m.meta(`rd-react:${it.id}`) === '1'; }
  watches(room: string) { return this.m.active().some((it) => it.room === room && this.counts(it)); }
  any() { return this.m.active().some((it) => this.counts(it)); }

  // ---------------------------------------------------------------- what the group reads

  /** A group's event: when it was, and what it says about its sender's reading. */
  saw(room: string, ev: Event) {
    if (!ev.event_id || !this.watches(room)) return;
    this.m.run('INSERT OR IGNORE INTO rd_ev VALUES (?, ?, ?)', ev.event_id, ev.origin_server_ts, this.now());
    const c = obj(ev.content);
    if (!this.m.person(ev.sender) || MIRROR in c) return;
    if (ev.type === 'm.reaction') { const ts = this.tsOf(str(obj(c['m.relates_to']).event_id)); if (ts) this.bump(room, ev.sender, ts); return; }
    if (['m.room.message', 'm.sticker', POLL, 'm.poll.start', ...RESPONSES].includes(ev.type)) this.bump(room, ev.sender, ev.origin_server_ts);
  }
  /** The group's read receipts; one not known yet is read from the homeserver (job 'gread'). */
  receipts(room: string, content: Json) {
    const it = this.m.active().find((x) => x.room === room && this.counts(x));
    if (!it) return;
    for (const [event, by] of Object.entries(content)) for (const who of Object.keys(obj(obj(by)['m.read']))) {
      if (!this.m.person(who)) continue;
      const ts = this.tsOf(event);
      if (ts) { this.bump(room, who, ts); continue; }
      this.m.run("DELETE FROM job WHERE item = ? AND kind = 'gread' AND src = ? AND batch IS NULL", it.id, who);
      this.m.queue(it.id, 'gread', who, { who, event });
    }
  }
  async resolve(it: MirrorItem, data: Json) {
    const ev = obj(await this.m.api('GET', `/rooms/${q(it.room)}/event/${q(str(data.event))}`).catch((e) => { if (refused(e)) return {}; throw e; }));
    const ts = Number(ev.origin_server_ts) || 0;
    if (!ts) return;
    this.m.run('INSERT OR IGNORE INTO rd_ev VALUES (?, ?, ?)', str(data.event), ts, this.now());
    this.bump(it.room, str(data.who), ts);
  }
  /** When a group's event was, from what this service knows. */
  private tsOf(event: string) {
    return this.m.get<{ ts: number }>('SELECT ts FROM rd_ev WHERE event = ?', event)?.ts
      || this.m.get<{ ts: number }>('SELECT max(ts) ts FROM sent WHERE src = ? AND ts > 0', event)?.ts
      || this.m.get<{ at: number }>("SELECT max(at) at FROM sent WHERE dst = ? AND dir = 'out'", event)?.at || 0;
  }
  private bump(room: string, who: string, ts: number) {
    if (ts <= (this.m.get<{ ts: number }>('SELECT ts FROM rd_read WHERE room = ? AND who = ?', room, who)?.ts ?? 0)) return;
    this.m.run('INSERT OR REPLACE INTO rd_read VALUES (?, ?, ?)', room, who, ts);
    for (const it of this.m.active()) if (it.room === room && this.on(it) && this.reacts(it)) this.soon(it.id);
  }
  forget(item: string) { for (const t of ['rd_sign', 'rd_own', 'rd_poll']) this.m.run(`DELETE FROM ${t} WHERE item = ?`, item); }
  prune() { this.m.run('DELETE FROM rd_ev WHERE at < ?', this.now() - 30 * 864e5); }

  /** The group's members (not Karchi, not the bridges) by their short names, and how far each one is known to have read. */
  private async people(it: MirrorItem): Promise<People> {
    const full = await this.m.fullNames(it), short = await this.m.names(it);
    const names = new Map([...full.keys()].filter((id) => this.m.person(id)).map((id) => [id, short.get(id) || this.m.clean(full.get(id)!)]));
    const known = new Map(this.m.all<{ who: string; ts: number }>('SELECT who, ts FROM rd_read WHERE room = ?', it.room).filter((r) => names.has(r.who)).map((r) => [r.who, r.ts]));
    return { names, known };
  }
  /** Each member's sign in this copy: given once, in order, until they run out. */
  private signs(it: MirrorItem, names: Map<string, string>) {
    const had = new Map(this.m.all<{ who: string; sign: string }>('SELECT who, sign FROM rd_sign WHERE item = ?', it.id).map((r) => [r.who, r.sign]));
    const taken = new Set([...had.values()].map(bare));
    for (const who of [...names.keys()].sort()) {
      if (had.has(who)) continue;
      const sign = SIGNS.find((s) => !taken.has(bare(s)));
      if (!sign) break;
      this.m.run('INSERT INTO rd_sign VALUES (?, ?, ?)', it.id, who, sign);
      had.set(who, sign); taken.add(bare(sign));
    }
    return had;
  }
  private legend(names: Map<string, string>, signs: Map<string, string>) { return [...names].filter(([id]) => signs.has(id)).map(([id, name]) => ({ name, sign: signs.get(id)! })); }

  // ---------------------------------------------------------------- what they ask in the copy

  async command(it: MirrorItem, data: Json, event: string) {
    const who = str(data.who), arg = str(data.arg);
    if (!it.readers && !(data.cmd === 'sign' && it.seen)) return this.m.note(it, SAY.readersNot, event);
    if (data.cmd === 'seen') return this.seen(it, str(data.reply), event);
    if (data.cmd === 'settings') return this.settings(it, event);
    if (data.cmd === 'react') return ON.test(arg) ? this.setReact(it, true, event) : OFF.test(arg) ? this.setReact(it, false, event) : this.settings(it, event, false);
    if (it.readers && await this.memberSign(it, arg, event)) return;
    if (it.seen) return this.m.eye.choose(it, who, arg, event);
    const p = await this.people(it), first = [...p.names.values()][0] ?? 'Jana';
    this.m.note(it, SAY.memberHow(`${first} 🦊`), event);
  }
  /** „/videli“: who of the group has that message read. */
  private async seen(it: MirrorItem, reply: string, event: string) {
    const target = reply || this.m.get<{ dst: string }>("SELECT dst FROM sent WHERE item = ? AND dir = 'in' AND kind IN ('copy', 'joined', 'file') ORDER BY id DESC LIMIT 1", it.id)?.dst || '';
    const rows = target ? this.m.all<{ src: string; dir: string; kind: string; ts: number; sender: string }>('SELECT src, dir, kind, ts, sender FROM sent WHERE item = ? AND dst = ? ORDER BY id', it.id, target) : [];
    const copies = rows.filter((r) => r.dir === 'in' && ['copy', 'joined', 'file', 'history', 'pastfile'].includes(r.kind) && r.src.startsWith('$'));
    let group = '', ts = 0;
    const senders = new Set<string>();
    if (copies.length) {
      const last = copies.at(-1)!;
      group = last.src; ts = last.ts;
      for (const c of copies) if (c.sender) senders.add(c.sender);
    } else {
      const theirs = this.m.get<{ dst: string }>("SELECT dst FROM sent WHERE item = ? AND src = ? AND dir = 'out' AND kind = 'out' ORDER BY part DESC LIMIT 1", it.id, target);
      if (theirs) { group = theirs.dst; ts = this.tsOf(theirs.dst); }
    }
    if (!group) return this.m.note(it, rows.length ? SAY.readersAside : SAY.readersUnknown, event);
    if (!ts || (copies.length && !senders.size)) {
      const ev = obj(await this.m.api('GET', `/rooms/${q(it.room)}/event/${q(group)}`).catch((e) => { if (refused(e)) return {}; throw e; }));
      ts ||= Number(ev.origin_server_ts) || 0;
      if (str(ev.sender)) senders.add(str(ev.sender));
    }
    if (!ts) return this.m.note(it, SAY.readersUnknown, event);
    const p = await this.people(it), signs = this.signs(it, p.names);
    const named = (id: string) => (signs.has(id) ? `${signs.get(id)} ${p.names.get(id)}` : p.names.get(id)!);
    const base = [...p.names.keys()].filter((id) => !senders.has(id));
    this.m.note(it, seenText({
      seen: base.filter((id) => (p.known.get(id) ?? 0) >= ts).map(named),
      not: base.filter((id) => p.known.has(id) && p.known.get(id)! < ts).map(named),
      unknown: base.filter((id) => !p.known.has(id)).map((id) => p.names.get(id)!),
    }), event);
  }
  /** „/nastavenia“: how it stands, and a poll to choose where the network has one. */
  private async settings(it: MirrorItem, event: string, poll = true) {
    const p = await this.people(it), signs = this.signs(it, p.names);
    const ask = poll && POLLS.includes(it.to_net);
    await this.m.say(it, `settings:${event}`, settingsText(this.reacts(it), this.legend(p.names, signs), ask), event);
    if (!ask) return;
    const fallback = `${READ_POLL.question}\n1. ${READ_POLL.react}\n2. ${READ_POLL.ask}`;
    const part = { type: POLL, content: {
      [POLL]: { kind: 'org.matrix.msc3381.poll.disclosed', max_selections: 1, question: { 'org.matrix.msc1767.text': READ_POLL.question },
        answers: [{ id: 'react', 'org.matrix.msc1767.text': READ_POLL.react }, { id: 'ask', 'org.matrix.msc1767.text': READ_POLL.ask }] },
      'org.matrix.msc1767.text': fallback, body: fallback, 'm.mentions': {} } };
    const id = await this.m.send(it, it.to_room, this.m.mark(part, it, 'poll'), `poll:${event}`);
    this.m.run('INSERT OR IGNORE INTO rd_poll VALUES (?, ?)', id, it.id);
    this.m.keep(it, `poll:${event}`, 0, id, 'in', 'note');
  }
  /** A vote in that poll (a vote taken back changes nothing). */
  isPoll(it: MirrorItem, event: string) { return !!this.m.get('SELECT event FROM rd_poll WHERE event = ? AND item = ?', event, it.id); }
  async vote(it: MirrorItem, data: Json) {
    if (!it.readers) return;
    const answer = str(arr(data.answers)[0]);
    if (answer === 'react' || answer === 'ask') await this.setReact(it, answer === 'react', '');
  }
  private async setReact(it: MirrorItem, on: boolean, event: string) {
    if (on) this.m.setMeta(`rd-react:${it.id}`, '1');
    else this.m.run('DELETE FROM meta WHERE key = ?', `rd-react:${it.id}`);
    const p = await this.people(it), signs = this.signs(it, p.names);
    this.m.note(it, on ? SAY.reactOn(this.legend(p.names, signs)) : SAY.reactOff, event);
    this.soon(it.id, true);
  }
  /** „/znak Jana 🦊“; false when it names nobody of the group, as „/znak 🦊“ is their own sign (eye.ts). */
  private async memberSign(it: MirrorItem, arg: string, event: string) {
    const sign = emojiOf(arg);
    const name = plain(arg.replace(sign, ' ').replace(/[^\p{L}\p{N}\s.'-]/gu, ' ').replace(/\s+/g, ' ').trim());
    if (!name) return false;
    const p = await this.people(it), signs = this.signs(it, p.names);
    const hits = [...p.names].filter(([, n]) => plain(n) === name || plain(n).split(' ')[0] === name);
    const found = hits.length ? hits : [...p.names].filter(([, n]) => name.length >= 3 && plain(n).startsWith(name));
    if (found.length !== 1) {
      if (it.seen) return false; // „/znak 🦉 dík“ is their own sign
      this.m.note(it, SAY.memberWho(arg.replace(sign, '').trim(), [...p.names.values()]), event);
      return true;
    }
    const [who, shown] = found[0]!;
    if (!sign || bare(sign) === bare(ALL) || /\u20E3/.test(sign) || sign === '🔟') { this.m.note(it, SAY.memberHow(`${shown} 🦊`), event); return true; }
    const other = [...signs].find(([id, s]) => id !== who && bare(s) === bare(sign));
    if (other) { this.m.note(it, SAY.memberTaken(sign, p.names.get(other[0]) ?? ''), event); return true; }
    this.m.run('INSERT OR REPLACE INTO rd_sign VALUES (?, ?, ?)', it.id, who, sign);
    this.m.note(it, SAY.memberSign(shown, sign), event);
    if (this.reacts(it)) this.soon(it.id, true);
    return true;
  }

  /** Once on: the group is told (`group`), and the copy unless its first message said it already (`copy`). */
  async tell(it: MirrorItem, data: Json) {
    const id = it.id;
    if (!this.on(it)) { this.m.run('DELETE FROM meta WHERE key = ?', `rd-told:${id}`); return; } // told once it is on again
    if (data.group) {
      const id = await this.m.send(it, it.room, this.m.mark({ type: 'm.room.message', content: { msgtype: 'm.text', body: readersText(it), 'm.mentions': {} } }, it, 'announce'), `rdtell:${str(data.n)}`);
      this.m.keep(it, `rdtell:${str(data.n)}`, 0, id, 'out', 'announce');
    }
    if (data.copy) await this.m.say(it, `rdhow:${str(data.n)}`, SAY.readersOn(it.people.length > 1));
  }

  // ---------------------------------------------------------------- the reactions

  /** Karchi reacted on a copy himself: no sign goes there (the network took ours away for his). */
  own(it: MirrorItem, target: string) {
    this.m.run('INSERT OR IGNORE INTO rd_own VALUES (?, ?)', it.id, target);
    this.m.run('DELETE FROM rd_put WHERE item = ? AND target = ?', it.id, target);
  }
  /** Before Karchi's own reaction goes on a copy: ours goes first, as a later removal would take his. */
  async clear(it: MirrorItem, target: string) {
    const p = this.m.get<Put>('SELECT * FROM rd_put WHERE item = ? AND target = ?', it.id, target);
    const event = p && (p.event || await this.placed(p));
    if (p && event && event !== REFUSED) await this.m.unsend(p.room, event, `rd:${it.id}`).catch((e) => { if (!refused(e)) throw e; });
    this.own(it, target);
  }
  soon(item: string, now = false) {
    const due = now ? this.now() : Math.max(this.now() + Math.min(this.pause, 3000), Number(this.m.meta(`rd-last:${item}`)) + this.pause);
    const was = this.m.meta(`rd-due:${item}`);
    if (!was || Number(was) > due) this.m.setMeta(`rd-due:${item}`, String(due));
  }
  /** Puts one copy's reactions right, when that is due; true when it did. */
  async step(): Promise<boolean> {
    const due = this.m.all<{ key: string; value: string }>("SELECT key, value FROM meta WHERE key LIKE 'rd-due:%'").find((r) => Number(r.value) <= this.now());
    if (!due) return false;
    const id = due.key.slice('rd-due:'.length);
    this.m.run('DELETE FROM meta WHERE key = ?', due.key); // what changes meanwhile asks for the next round
    this.m.setMeta(`rd-last:${id}`, String(this.now())); // before it, so that round comes a pause later
    try { await this.settle(id); } catch (e) {
      if (e instanceof Stopped || refused(e)) { this.soon(id); return true; }
      this.m.setMeta(due.key, String(this.now() + this.pause));
      throw e;
    }
    return true;
  }
  private async settle(id: string) {
    const it = this.m.items.get(id);
    const wanted = this.on(it) && this.reacts(it) && !this.m.meta(`left:${id}`) ? await this.wanted(it) : new Map<string, string>();
    let changes = 0;
    for (const p of this.m.all<Put>('SELECT * FROM rd_put WHERE item = ? ORDER BY n DESC', id)) {
      const event = p.event || await this.placed(p);
      if (wanted.has(p.target)) {
        if (event) this.m.run('UPDATE rd_put SET event = ? WHERE item = ? AND n = ?', event, id, p.n);
        else this.m.run('DELETE FROM rd_put WHERE item = ? AND n = ?', id, p.n); // never came: it goes again below
        continue; // another key is taken away just before the new one goes, so the message is never left bare
      }
      if (changes >= CHANGES) { this.soon(id); break; }
      if (event && event !== REFUSED) await this.m.unsend(p.room, event, `rd:${id}`).catch((e) => { if (!refused(e)) throw e; });
      this.m.run('DELETE FROM rd_put WHERE item = ? AND n = ?', id, p.n);
      changes++;
    }
    if (!it) return;
    const fresh = [...wanted].filter(([target, key]) => this.m.get<Put>('SELECT * FROM rd_put WHERE item = ? AND target = ?', id, target)?.key !== key);
    // Karchi's own reactions there, also ones from before this service knew to look: no sign goes over them.
    const his = fresh.length ? await this.his(it) : new Set<string>();
    for (const [target, key] of wanted) {
      const was = this.m.get<Put>('SELECT * FROM rd_put WHERE item = ? AND target = ?', id, target);
      if (was?.key === key) continue;
      if (his.has(target)) { this.own(it, target); continue; }
      if (changes >= CHANGES) { this.soon(id); break; }
      if (was) {
        if (was.event !== REFUSED) await this.m.unsend(was.room, was.event, `rd:${id}`).catch((e) => { if (!refused(e)) throw e; });
        this.m.run('DELETE FROM rd_put WHERE item = ? AND n = ?', id, was.n);
      }
      const n = Number(this.m.meta(`rd-n:${id}`)) + 1;
      this.m.setMeta(`rd-n:${id}`, String(n));
      this.m.run('INSERT INTO rd_put VALUES (?, ?, ?, ?, ?, ?)', id, it.to_room, target, key, '', n);
      const part = this.m.mark({ type: 'm.reaction', content: { 'm.relates_to': { rel_type: 'm.annotation', event_id: target, key } } }, it, 'readers', { n });
      try {
        const event = await this.m.send(it, it.to_room, part, `rd:${n}`, () => { const now = this.m.items.get(id); return this.on(now) && this.reacts(now); });
        this.m.run('UPDATE rd_put SET event = ? WHERE item = ? AND n = ?', event, id, n);
      } catch (e) {
        if (e instanceof Stopped) { this.m.run('DELETE FROM rd_put WHERE item = ? AND n = ?', id, n); throw e; }
        if (!refused(e)) throw e;
        this.m.run('UPDATE rd_put SET event = ? WHERE item = ? AND n = ?', REFUSED, id, n);
      }
      changes++;
    }
  }
  /** The reaction whose answer never came, if it did reach the copy. */
  private async placed(p: Put) {
    const r = obj(await this.m.api('GET', `/rooms/${q(p.room)}/messages?dir=b&limit=100&filter=${q(JSON.stringify({ types: ['m.reaction'] }))}`));
    return str(arr(r.chunk).map(obj).find((ev) => { const mark = obj(obj(ev.content)[MIRROR]); return ev.sender === this.m.me.user && mark.kind === 'readers' && mark.item === p.item && mark.n === p.n; })?.event_id);
  }
  /** The copies Karchi reacted on himself (the newest 100 reactions of the copy's chat). */
  private async his(it: MirrorItem) {
    const r = obj(await this.m.api('GET', `/rooms/${q(it.to_room)}/messages?dir=b&limit=100&filter=${q(JSON.stringify({ types: ['m.reaction'] }))}`));
    return new Set(arr(r.chunk).map(obj).filter((ev) => ev.type === 'm.reaction' && ev.sender === this.m.me.user && !(MIRROR in obj(ev.content)) && !obj(ev.unsigned).redacted_because)
      .map((ev) => str(obj(obj(ev.content)['m.relates_to']).event_id)));
  }
  /** Which reaction each of the newest copies should wear now. */
  private async wanted(it: MirrorItem) {
    const p = await this.people(it), signs = this.signs(it, p.names);
    const rows = this.m.all<{ dst: string; src: string; part: number; ts: number; sender: string }>(
      "SELECT dst, src, part, ts, sender FROM sent WHERE item = ? AND dir = 'in' AND kind IN ('copy', 'joined', 'file') AND src LIKE '$%' AND ts > 0 ORDER BY id DESC LIMIT 60", it.id);
    // A message in pieces (a file after its line, a long text) wears it on its last piece.
    const lastPart = new Map<string, number>();
    for (const r of rows) lastPart.set(r.src, Math.max(lastPart.get(r.src) ?? -1, r.part));
    const copies = new Map<string, Copy>();
    for (const r of rows) {
      if (r.part !== lastPart.get(r.src)) continue;
      const c = copies.get(r.dst) ?? { ts: 0, senders: new Set<string>() };
      c.ts = Math.max(c.ts, r.ts); c.senders.add(r.sender);
      copies.set(r.dst, c);
    }
    const own = new Set(this.m.all<{ target: string }>('SELECT target FROM rd_own WHERE item = ?', it.id).map((r) => r.target));
    const out = new Map<string, string>();
    for (const [dst, c] of [...copies].slice(0, LAST)) {
      if (own.has(dst)) continue;
      const base = [...p.known].filter(([id]) => !c.senders.has(id));
      const read = base.filter(([, ts]) => ts >= c.ts).map(([id]) => id);
      if (!read.length) continue;
      out.set(dst, read.length === base.length && read.length > 1 ? ALL : read.length === 1 ? signs.get(read[0]!) ?? keycap(1) : keycap(read.length));
    }
    return out;
  }
  stateOf(it: MirrorItem) { return this.counts(it) ? { react: this.reacts(it) } : undefined; }
}
/** A poll answer from the copy: its poll and the answers' ids. */
export function voteOf(ev: Event) {
  if (!RESPONSES.includes(ev.type)) return undefined;
  const c = obj(ev.content);
  const answers = arr(obj(c['org.matrix.msc3381.poll.response'] ?? c['m.poll.response']).answers).map(str);
  return { poll: str(obj(c['m.relates_to']).event_id), answers };
}
