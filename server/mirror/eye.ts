// How far the people of a copy have read, shown to the group itself (MirrorItem.seen): Karchi's reaction with each one's
// sign (👁️ at first) stands on the newest message of the group they have read and moves on as they read. A reaction in his
// name, as they have no account there; one message in the group says whose sign is whose.
//
// - What they read comes from the copy: their read receipts, and whatever they write or react there (some send no receipts).
// - Messenger, Instagram, WhatsApp and Teams keep one reaction of a person on a message. So several who read up to the same
//   message share 👀 there (the group is told: whoever's sign is nowhere else), and a message Karchi reacted to himself is
//   passed over for the one before it: his own reaction is never replaced.
// - It moves at most once in EYE ms: a reaction can ring at the message's author.
// - A paused copy shows nothing, like one turned off: its sign comes back with it.
// - Each reaction is written down before it goes out (eye_put without an event). When the answer is lost, the group itself
//   says whether it came (`placed`), so none stays behind.
// - They pick their sign in the copy: „/znak 🦊“. One the group often reacts with is taken too, with a better one offered.
import { type MirrorItem, MIRROR, SAY, eyeText } from '../../app/src/mirror-text.ts';
import { HttpError, q } from '../lib/hs.ts';
import type { Mirror } from './index.ts';
import { Stopped } from './past.ts';

type Json = Record<string, unknown>;
export const EYE = 15e3;
const SHARED = '👀';
const SIGNS = ['👁️', '🦊', '🦉', '🐢', '🐼', '🦔', '🐙', '🐝', '🦁', '🐧', '🐸', '🦄', '🐬', '🦋', '🍀', '🌵', '🍄', '🌻', '🚲', '🎈'];
const OFTEN = 3; // of the group's last reactions: this many make a sign one that could be taken for a real reaction
const COMMAND = /^\/(?:znak|sign|emoji)(?![\p{L}\p{N}_])(.*)$/isu; // with more words too: none of it is for the group
const ANY = '*'; // a message that takes no sign at all
const REFUSED = '-'; // in place of an event: the server does not take this reaction, so it is not tried again

export const EYE_SCHEMA = `
  CREATE TABLE IF NOT EXISTS eye_sign (room TEXT NOT NULL, who TEXT NOT NULL, sign TEXT NOT NULL, PRIMARY KEY (room, who));
  CREATE TABLE IF NOT EXISTS eye_read (item TEXT NOT NULL, who TEXT NOT NULL, row INTEGER NOT NULL, PRIMARY KEY (item, who));
  CREATE TABLE IF NOT EXISTS eye_put (room TEXT NOT NULL, target TEXT NOT NULL, sign TEXT NOT NULL, event TEXT NOT NULL, n INTEGER NOT NULL, PRIMARY KEY (room, target, sign));
  CREATE TABLE IF NOT EXISTS eye_own (event TEXT PRIMARY KEY, room TEXT NOT NULL, target TEXT NOT NULL, sign TEXT NOT NULL);
`;

const obj = (v: unknown): Json => (typeof v === 'object' && v !== null && !Array.isArray(v) ? v as Json : {});
const str = (v: unknown) => (typeof v === 'string' ? v : '');
const arr = (v: unknown) => (Array.isArray(v) ? v : []);
const bare = (sign: string) => sign.replace(/\uFE0F/g, '');
const oneOnly = (net: string) => !['discord', 'matrix', 'priamo'].includes(net);
const letters = new Intl.Segmenter('sk', { granularity: 'grapheme' });
/** The first emoji of `text` as the networks write it, or ''. */
function emojiOf(text: string) {
  const one = /^\p{RGI_Emoji}$/v;
  for (const { segment } of letters.segment(text)) {
    const sign = [segment, `${bare(segment)}\uFE0F`].find((x) => one.test(x));
    if (sign) return sign;
  }
  return '';
}
type Put = { target: string; sign: string; event: string; n: number };
type Guest = { who: string; name: string; item: MirrorItem };
/** What a copy's person read: an event there, or everything up to a moment. */
export type Read = { who: string; event?: string; ts?: number };

export class Eye {
  constructor(private m: Mirror, private now: () => number, private pause = EYE) {}

  /** The copy shows how far its people read. */
  on(it: MirrorItem | undefined): it is MirrorItem { return !!it && !!it.seen && it.status === 'on'; }
  /** It does, or will once it is not paused: what they read and which sign they pick counts. */
  counts(it: MirrorItem | undefined): it is MirrorItem { return !!it && !!it.seen && it.status !== 'ended'; }
  private round: { room: string; next: number } | null = null; // the group being put right now, and what was asked for meanwhile
  /** The group's signs stand otherwise than they should: put right soon (`now`: with the next work). */
  soon(room: string, now = false) {
    const due = now ? this.now() : Math.max(this.now() + Math.min(this.pause, 3000), Number(this.m.meta(`eye-last:${room}`)) + this.pause);
    if (this.round?.room === room) { this.round.next = Math.min(this.round.next, due); return; }
    const was = this.m.meta(`eye-due:${room}`);
    if (!was || Number(was) > due) this.m.setMeta(`eye-due:${room}`, String(due));
  }
  forget(item: string) { this.m.run('DELETE FROM eye_read WHERE item = ?', item); }
  /** Karchi's own reaction in the group, which a sign never replaces. */
  own(room: string, event: string, target: string, key: string) {
    this.m.run('INSERT OR REPLACE INTO eye_own VALUES (?, ?, ?, ?)', event, room, target, bare(key));
    // Also when no sign is known there: a network takes the sign away first when his own reaction replaces it.
    if (this.m.get('SELECT who FROM eye_sign WHERE room = ?', room)) this.soon(room);
  }
  /** An event of the group was removed: a reaction, or a message, which then carries no sign. */
  gone(room: string, event: string) {
    this.m.run('DELETE FROM eye_own WHERE event = ?', event);
    this.m.run('DELETE FROM eye_put WHERE event = ?', event);
    if (this.m.get('SELECT id FROM sent WHERE src = ?', event)) this.own(room, `gone:${event}`, event, ANY);
  }

  /** Somebody in the copy read it as far as `r` says. */
  async read(it: MirrorItem, r: Read) {
    let row = r.event ? this.m.get<{ id: number }>('SELECT max(id) id FROM sent WHERE item = ? AND dst = ?', it.id, r.event)?.id ?? 0 : 0;
    if (!row) {
      // What they wrote themselves, Karchi's words to them or an edit: everything copied before it is read.
      const ts = r.ts ?? Number(obj(await this.m.api('GET', `/rooms/${q(it.to_room)}/event/${q(r.event!)}`).catch((e) => { if (e instanceof HttpError && e.status < 500 && e.status !== 429 && e.status !== 401) return {}; throw e; })).origin_server_ts) ?? 0;
      row = this.m.get<{ id: number }>('SELECT max(id) id FROM sent WHERE item = ? AND at <= ?', it.id, ts || 0)?.id ?? 0;
    }
    if (!row || row <= (this.m.get<{ row: number }>('SELECT row FROM eye_read WHERE item = ? AND who = ?', it.id, r.who)?.row ?? 0)) return;
    this.m.run('INSERT OR REPLACE INTO eye_read VALUES (?, ?, ?)', it.id, r.who, row);
    this.soon(it.room);
  }

  /** „/znak 🦊“ written in the copy; undefined: it is no such message. */
  command(body: string) { const m = COMMAND.exec(body.trim()); return m ? m[1]!.trim() : undefined; }
  /** They pick their sign; the answer goes under their message. */
  async choose(it: MirrorItem, who: string, text: string, event: string) {
    const guests = await this.guests(it.room, true);
    const me = guests.find((g) => g.who === who && g.item.id === it.id);
    if (!me) return;
    const signs = this.signs(it.room);
    const used = await this.used(it.room);
    const free = this.free(it.room, used).slice(0, 3);
    const sign = emojiOf(text);
    if (!sign || bare(sign) === bare(SHARED)) return this.m.note(it, text ? SAY.signBad(free) : SAY.signNow(signs.get(who) ?? '', free), event);
    const other = guests.find((g) => g.who !== who && bare(signs.get(g.who) ?? '') === bare(sign));
    if (other) return this.m.note(it, SAY.signTaken(sign, other.name, free), event);
    this.m.run('INSERT OR REPLACE INTO eye_sign VALUES (?, ?, ?)', it.room, who, sign);
    const often = used.get(bare(sign)) ?? 0;
    this.m.note(it, SAY.signSet(sign, often >= OFTEN ? free : []), event);
    this.soon(it.room, true);
  }
  private signs(room: string) { return new Map(this.m.all<{ who: string; sign: string }>('SELECT who, sign FROM eye_sign WHERE room = ?', room).map((r) => [r.who, r.sign])); }
  /** How often the group reacted with what lately; Karchi's own ones from before he turned this on are noted too. */
  private async used(room: string) {
    const r = obj(await this.m.api('GET', `/rooms/${q(room)}/messages?dir=b&limit=200&filter=${q(JSON.stringify({ types: ['m.reaction'] }))}`));
    const out = new Map<string, number>();
    for (const ev of arr(r.chunk).map(obj)) {
      const c = obj(ev.content), key = bare(str(obj(c['m.relates_to']).key));
      if (ev.type !== 'm.reaction' || !key || MIRROR in c) continue;
      out.set(key, (out.get(key) ?? 0) + 1);
      if (ev.sender === this.m.me.user) this.own(room, str(ev.event_id), str(obj(c['m.relates_to']).event_id), key);
    }
    return out;
  }
  /** Signs nobody has, those the group does not react with first. */
  private free(room: string, used: Map<string, number>) {
    const taken = new Set([...this.signs(room).values()].map(bare));
    const left = SIGNS.filter((s) => !taken.has(bare(s)));
    return [...left.filter((s) => (used.get(bare(s)) ?? 0) < OFTEN), ...left.filter((s) => (used.get(bare(s)) ?? 0) >= OFTEN)];
  }

  /** Everybody who reads the group through a copy that shows it (`paused`: also those that would), each once. */
  private async guests(room: string, paused = false): Promise<Guest[]> {
    const out: Guest[] = [];
    for (const item of [...this.m.items.values()]) {
      if (item.room !== room || !(paused ? this.counts(item) : this.on(item)) || this.m.meta(`left:${item.id}`)) continue;
      try {
        for (const who of await this.m.readers(item)) if (!out.some((g) => g.who === who)) out.push({ who, name: await this.m.guestName(item, who), item });
      } catch (e) { if (!refused(e)) throw e; } // a copy Karchi left: nobody is seen reading there
    }
    return out;
  }
  stateOf(it: MirrorItem) {
    return this.on(it) ? arr(JSON.parse(this.m.meta(`eye-list:${it.id}`) || '[]')) as { name: string; sign: string }[] : undefined;
  }

  /** Puts the signs of one group where they belong, when that is due; true when it did. */
  async step(): Promise<boolean> {
    const due = this.m.all<{ key: string; value: string }>("SELECT key, value FROM meta WHERE key LIKE 'eye-due:%'").find((r) => Number(r.value) <= this.now());
    if (!due) return false;
    const room = due.key.slice('eye-due:'.length);
    const round = this.round = { room, next: Infinity };
    try { await this.settle(room); } catch (e) {
      // Changed while it went out: the next round has it. Refused for good (a group he left): the next reading tries again.
      if (!(e instanceof Stopped) && !refused(e)) { this.round = null; if (round.next < Infinity) this.soon(room, true); throw e; }
    }
    this.round = null;
    if (round.next < Infinity) this.m.setMeta(due.key, String(round.next));
    else this.m.run('DELETE FROM meta WHERE key = ?', due.key);
    return true;
  }
  private async settle(room: string) {
    const guests = await this.guests(room);
    // Without a sign, or with one somebody else took while theirs did not show.
    const had = this.signs(room), taken = new Set<string>();
    const without = guests.filter((g) => { const sign = bare(had.get(g.who) ?? ''); if (!sign || taken.has(sign)) return true; taken.add(sign); return false; });
    if (without.length) {
      const used = await this.used(room);
      for (const g of without) this.m.run('INSERT OR REPLACE INTO eye_sign VALUES (?, ?, ?)', room, g.who, this.free(room, used)[0] ?? '👁️');
    }
    const signs = this.signs(room);
    for (const it of this.m.items.values()) if (it.room === room) this.m.setMeta(`eye-list:${it.id}`, JSON.stringify(guests.filter((g) => g.item.id === it.id).map((g) => ({ name: g.name, sign: signs.get(g.who)! }))));

    const wanted = this.wanted(room, guests);
    for (const p of this.m.all<Put>('SELECT target, sign, event, n FROM eye_put WHERE room = ?', room)) {
      const event = p.event || await this.placed(room, p);
      // Still wanted and nowhere to be seen: it goes again as the same one, so a slow first try cannot make two.
      if (wanted.get(p.target)?.includes(p.sign)) { this.m.run('UPDATE eye_put SET event = ? WHERE room = ? AND n = ?', event, room, p.n); continue; }
      // No message has it any more, whatever the answer: wanted there again, it is another reaction.
      this.m.run('UPDATE eye_put SET target = ?, event = ? WHERE room = ? AND n = ?', `off:${p.n}`, event || REFUSED, room, p.n);
      if (event && event !== REFUSED) await this.m.unsend(room, event, `eye:${room}`).catch((e) => { if (!refused(e)) throw e; });
      this.m.run('DELETE FROM eye_put WHERE room = ? AND n = ?', room, p.n);
    }
    const it = guests[0]?.item;
    if (!it) return;
    await this.tell(it, guests, signs);
    for (const [target, list] of wanted) for (const sign of list) {
      const was = this.m.get<Put>('SELECT * FROM eye_put WHERE room = ? AND target = ? AND sign = ?', room, target, sign);
      if (was?.event) continue;
      const n = was?.n ?? Number(this.m.meta(`eye-n:${room}`)) + 1;
      if (!was) {
        this.m.setMeta(`eye-n:${room}`, String(n));
        this.m.run('INSERT INTO eye_put VALUES (?, ?, ?, ?, ?)', room, target, sign, '', n);
      }
      const part = this.m.mark({ type: 'm.reaction', content: { 'm.relates_to': { rel_type: 'm.annotation', event_id: target, key: sign } } }, it, 'eye', { n });
      // Asked again after the pause before it goes: they read on, Karchi reacted there himself or turned it off.
      const still = () => !!this.wanted(room, guests).get(target)?.includes(sign);
      try {
        const event = await this.m.send(it, room, part, `eye:${n}`, still);
        this.m.run('UPDATE eye_put SET event = ? WHERE room = ? AND n = ?', event, room, n);
      } catch (e) {
        if (e instanceof Stopped) this.m.run('DELETE FROM eye_put WHERE room = ? AND n = ?', room, n);
        if (!refused(e)) throw e;
        this.m.run('UPDATE eye_put SET event = ? WHERE room = ? AND n = ?', REFUSED, room, n);
      }
      this.m.setMeta(`eye-last:${room}`, String(this.now()));
    }
  }
  /** The reaction whose answer never came, if it did reach the group. */
  private async placed(room: string, p: Put) {
    const r = obj(await this.m.api('GET', `/rooms/${q(room)}/messages?dir=b&limit=100&filter=${q(JSON.stringify({ types: ['m.reaction'] }))}`));
    return str(arr(r.chunk).map(obj).find((ev) => { const mark = obj(obj(ev.content)[MIRROR]); return ev.sender === this.m.me.user && mark.kind === 'eye' && mark.n === p.n; })?.event_id);
  }
  /** Which signs stand on which message, as everything is at this moment. */
  private wanted(room: string, guests: Guest[]) {
    const signs = this.signs(room);
    const out = new Map<string, string[]>();
    for (const g of guests) {
      const it = this.m.items.get(g.item.id), sign = signs.get(g.who);
      const target = this.on(it) && sign ? this.target(it, g.who, sign) : undefined;
      if (target) out.set(target, [...(out.get(target) ?? []), sign!]);
    }
    if (oneOnly(guests[0]?.item.net ?? '')) for (const [target, list] of out) if (list.length > 1) out.set(target, [SHARED]);
    return out;
  }
  /** The newest message of the group a person read in their copy that can carry their sign. */
  private target(it: MirrorItem, who: string, sign: string) {
    const row = this.m.get<{ row: number }>('SELECT row FROM eye_read WHERE item = ? AND who = ?', it.id, who)?.row ?? 0;
    return this.m.get<{ src: string }>(`SELECT src FROM sent WHERE item = ? AND id <= ? AND dir = 'in' AND kind IN ('copy', 'joined', 'file') AND src LIKE '$%'
      AND src NOT IN (SELECT target FROM eye_own WHERE room = ? AND (? OR sign = ? OR sign = '${ANY}')) ORDER BY id DESC LIMIT 1`, it.id, row, it.room, oneOnly(it.net) ? 1 : 0, bare(sign))?.src;
  }
  /** Whose sign is whose: one message in the group, changed while it can be, said again after; and each copy is told once
   *  that it is shown and how to pick another sign. */
  private async tell(it: MirrorItem, guests: Guest[], signs: Map<string, string>) {
    for (const item of new Map(guests.map((g) => [g.item.id, g.item])).values()) {
      if (this.m.meta(`eye-noted:${item.id}`)) continue;
      const here = guests.filter((g) => g.item.id === item.id).map((g) => ({ name: g.name, sign: signs.get(g.who)! }));
      this.m.note(item, SAY.signs(here, item.kind === 'dm' ? this.m.clean(item.name) : ''), '', `eye-noted:${item.id}`);
      this.m.setMeta(`eye-noted:${item.id}`, '1');
    }
    // Nothing new to say when somebody's copy ended or is paused: what was said still holds for the others.
    const told = obj(JSON.parse(this.m.meta(`eye-told:${it.room}`) || '{}'));
    const list = guests.map((g) => ({ name: g.name, sign: signs.get(g.who)! }));
    if (list.every((g) => arr(told.list).map(obj).some((t) => t.name === g.name && t.sign === g.sign))) return;
    const text = eyeText(list, oneOnly(it.net) ? SHARED : '');
    const part = { type: 'm.room.message', content: { msgtype: 'm.text', body: text, 'm.mentions': {} } };
    const n = Number(told.n ?? 0) + 1, txn = `eye-told:${n}:${text}`;
    const still = () => guests.some((g) => this.on(this.m.items.get(g.item.id)));
    let event = str(told.event), at = Number(told.at);
    if (event && this.m.canChange(at)) await this.m.replace(it, it.room, event, part, txn, {}, still);
    else { event = await this.m.send(it, it.room, this.m.mark(part, it, 'announce'), txn, still); at = this.now(); }
    this.m.setMeta(`eye-told:${it.room}`, JSON.stringify({ list, event, at, n }));
  }
}
const refused = (e: unknown) => e instanceof HttpError && e.status >= 400 && e.status < 500 && e.status !== 429 && e.status !== 401;
