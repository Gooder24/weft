// The people map Weft shows on Ctrl+M: who Karchi knows, and from where. A oneshot (unit matrix-spike-people, weekly).
//
//   bun server/people/people.ts                build the map and save it as Karchi's account data sk.karchi.friends
//   bun server/people/people.ts --dry [FILE]   only print a summary (and write the map to FILE)
//
// It reads, on asus and nothing from the network:
//   - the message archive (~/matrix-spike/archive/archive.db): how much and when he wrote with each person;
//   - the homeserver: who is in which group chat, and the room of each one-to-one chat (so Weft can open it);
//   - the WhatsApp bridge's copy of his phone's address book: the name he saved a number under beats a nickname;
//   - Instagram's "Download your information" exports in ~/exports/instagram: who was in which Instagram group;
//   - facts.json (PEOPLE_FACTS, ~/matrix-spike/people/facts.json; private, mode 600, never in git): the branches with
//     their colours, which group chat belongs to which branch, and private per-person metadata (name, branches,
//     relations, a note). "was" lists the branches a person used to be in (left a club): they stay on the map there,
//     marked as former, even while a group chat still puts them in.
//
// Karchi's own corrections in Weft (sk.karchi.friends.edits) are separate and never touched here. Names are compared
// the way people.py (Python 3.13) compared them; only characters Unicode 15.1 did not have yet may fold differently.
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { env, expandHome } from '../lib/config.ts';
import { openDb } from '../lib/sqlite.ts';
import { byCodePoint, PY_SPACE, pyDumps, pyIter, pyStrip, truthy } from '../lib/py.ts';
import { Zip } from '../lib/zip.ts';
import COMBINING from './combining.json' with { type: 'json' };

type Obj = Record<string, unknown>;
type Fact = Obj & { b?: unknown; was?: unknown };
type Facts = { me?: string[]; same?: string[][]; people: Record<string, Fact>; groups: Record<string, string | string[]>; branches: unknown; talked_from?: number; others_from?: number };
type Person = { names: Map<string, number>; n: number; first: number | null; last: number | null; groups: Set<string>; rooms: Set<string>; mxids: Set<string> };

const KEY = 'sk.karchi.friends';
const NETS = new Set(['facebookgo', 'facebook', 'instagramgo', 'instagram', 'discordgo', 'discord', 'whatsapp', 'teams']);
const S = `[${PY_SPACE}]`;
const TAG = new RegExp(`${S}*\\((WA|IG|FB)\\)${S}*$`);
const WA = new RegExp(`${S}*\\(WA\\)(?=\\n?$)`); // Python's $ also stands before a final newline
const SPACES = new RegExp(`${S}+`, 'g');
const SKIP = /^(\+|instagram user|pouzivatel facebooku|wordle|webhook)|\(bot\)$/iu;
const sorted = (xs: Iterable<string>) => [...xs].sort(byCodePoint);

/** unicodedata.combining(ch) != 0, from Python's own table (ranges of code points). */
const combining = (cp: number) => {
  let lo = 0, hi = COMBINING.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const [a = 0, b = 0] = COMBINING[mid]!;
    if (cp < a) hi = mid - 1;
    else if (cp > b) lo = mid + 1;
    else return true;
  }
  return false;
};

/** One key for a person's names across networks: 'Tomáš Kováč (WA)' and 'Tomas Kovac' meet. */
export function norm(name: string | null | undefined) {
  const n = pyStrip((name || '').replace(TAG, ''));
  const plain = [...n.normalize('NFKD')].filter((ch) => !combining(ch.codePointAt(0)!)).join('');
  return pyStrip(plain.toLowerCase().replace(SPACES, ' '));
}

/** Meta writes UTF-8 bytes as if each were a Latin-1 character. */
export function fix(s: string) {
  if (![...s].every((ch) => ch.charCodeAt(0) < 256)) return s;
  try {
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(Uint8Array.from(s, (ch) => ch.charCodeAt(0)));
  } catch {
    return s;
  }
}

const isNfkc = (s: string) => s.normalize('NFKC') === s;

/** 'Jana Nováková' rather than 'janka_n', 'Janka' or '𝒥𝒶𝓃𝓀𝒶': two words of plain letters. */
export function full(name: string | null | undefined): boolean {
  if (!name) return false;
  return (name.match(/[\p{L}\p{Nl}\p{No}]{2,}/gu) ?? []).length >= 2 && !/[\p{Nd}_.@]/u.test(name) && isNfkc(name)
    && [...pyStrip(name)].every((ch) => /[\p{L}\p{Z}]/u.test(ch) || ch === '-' || ch === "'");
}

const nice = (n: string) => isNfkc(n) && /^\p{Uppercase}/u.test(n);
const isAscii = (n: string) => /^[\x00-\x7f]*$/.test(n);
const sha10 = (s: string) => createHash('sha1').update(s, 'utf8').digest('hex').slice(0, 10);
const month = (ms: number | null) => (ms ? new Date(Math.floor(ms / 1000) * 1000).toISOString().slice(0, 7) : null);
const compact = (o: Obj) => Object.fromEntries(Object.entries(o).filter(([, v]) => truthy(v)));

export class People {
  readonly p = new Map<string, Person>();
  readonly me: Set<string>;
  readonly same: Map<string, string>;

  constructor(facts: Pick<Facts, 'me' | 'same'>) {
    this.me = new Set((facts.me ?? []).map(norm));
    // One person behind two accounts: the second name's key folds into the first's.
    this.same = new Map((facts.same ?? []).flatMap(([a = '', ...rest]) => rest.map((b) => [norm(b), norm(a)] as const)));
  }

  key(name: string) {
    const key = norm(name);
    return this.same.get(key) ?? key;
  }

  touch(name: string, group?: string | null, mxid?: string) {
    const key = this.key(name);
    if (!key || this.me.has(key) || SKIP.test(key)) return null;
    let p = this.p.get(key);
    if (!p) this.p.set(key, (p = { names: new Map(), n: 0, first: null, last: null, groups: new Set(), rooms: new Set(), mxids: new Set() }));
    const shown = pyStrip(name.replace(WA, ''));
    p.names.set(shown, (p.names.get(shown) ?? 0) + 1);
    if (group) p.groups.add(group);
    if (mxid) p.mxids.add(mxid);
    return p;
  }

  talk(p: Person, n: number, first: number | null, last: number | null) {
    p.n += n;
    const firsts = [p.first, first].filter((x): x is number => !!x);
    const lasts = [p.last, last].filter((x): x is number => !!x);
    p.first = firsts.length ? Math.min(...firsts) : null;
    p.last = lasts.length ? Math.max(...lasts) : null;
  }
}

export type Sources = {
  call: (method: string, path: string, body?: unknown) => Promise<unknown>;
  archiveDb: string;
  discordDb: string;
  whatsappDb: string;
  exports: string;
};

export async function collect(facts: Facts, src: Sources) {
  const people = new People(facts);
  const me = ((await src.call('GET', '/_matrix/client/v3/account/whoami')) as { user_id: string }).user_id;
  const db = openDb(src.archiveDb, { readonly: true });
  const counts = new Map<string, [number, number | null, number | null][]>(); // archive chat -> [(n, first, last)]
  for (const r of db.query('SELECT chat, sender, me, count(*) AS n, min(ts) AS a, max(ts) AS b FROM messages GROUP BY 1, 2, 3').all() as Obj[]) {
    const chat = r.chat as string;
    if (!counts.has(chat)) counts.set(chat, []);
    counts.get(chat)!.push([r.n as number, r.a as number | null, r.b as number | null]);
  }
  const chats = new Map<string, [string, string | null, string]>();
  for (const r of db.query('SELECT id, title, room, source FROM chats').all() as Obj[]) {
    chats.set(r.id as string, [r.title as string, r.room as string | null, r.source as string]);
  }
  db.close();
  const byRoom = new Map<string, string[]>();
  for (const [cid, [, room]] of chats) {
    if (!room) continue;
    if (!byRoom.has(room)) byRoom.set(room, []);
    byRoom.get(room)!.push(cid);
  }
  const talked = (p: Person, cids: string[]) => {
    for (const cid of cids) for (const [n, a, b] of counts.get(cid) ?? []) people.talk(p, n, a, b);
  };

  // The homeserver: one-to-one chats and who is in each group. A Discord channel counts as its server.
  const dc = openDb(src.discordDb, { readonly: true });
  const guilds = new Map((dc.query('SELECT dcid, name FROM guild').all() as Obj[]).map((r) => [r.dcid as string, r.name as string | null]));
  const guildOf = new Map(
    (dc.query('SELECT mxid, dc_guild_id FROM portal WHERE mxid IS NOT NULL').all() as Obj[]).map((r) => [r.mxid as string, guilds.get(r.dc_guild_id as string) ?? null]),
  );
  dc.close();
  for (const rid of ((await src.call('GET', '/_matrix/client/v3/joined_rooms')) as { joined_rooms: string[] }).joined_rooms) {
    let state: { type: string; state_key: string; content: Obj }[];
    try {
      state = (await src.call('GET', `/_matrix/client/v3/rooms/${encodeURIComponent(rid)}/state`)) as typeof state;
    } catch {
      continue;
    }
    const name = ((state.find((e) => e.type === 'm.room.name')?.content.name as string | undefined) || '') as string;
    const bridge = state.find((e) => e.type === 'm.bridge' || e.type === 'uk.half-shot.bridge');
    const net = bridge ? ((bridge.content.protocol ?? {}) as Obj).id : undefined;
    const members = state
      .filter((e) => e.type === 'm.room.member' && e.content.membership === 'join' && !e.state_key.includes('bot:') && e.state_key !== me)
      .map((e) => [(e.content.displayname as string) || e.state_key, e.state_key] as const);
    if (typeof net !== 'string' || !NETS.has(net)) continue;
    const guild = guildOf.get(rid);
    const group = guild ? `discord:${guild}` : name || rid;
    if (members.length === 1 && !guild && !name.startsWith('#')) {
      const p = people.touch(members[0]![0], null, members[0]![1]);
      if (p) {
        p.rooms.add(rid);
        talked(p, (byRoom.get(rid) ?? []).filter((c) => chats.get(c)![2] === 'matrix'));
      }
    } else if (members.length >= 2) {
      for (const [m, mxid] of members) people.touch(m, group, mxid);
    }
  }

  // Instagram's export: its one-to-one chats (the long history) and who was in each group.
  const threads = new Map<string, { title: string; people: Set<string> }>();
  let zips: string[] = [];
  try {
    zips = readdirSync(src.exports).filter((f) => f.endsWith('.zip')).sort(byCodePoint).map((f) => join(src.exports, f));
  } catch {}
  for (const path of zips) {
    const zip = new Zip(path);
    try {
      for (const entry of zip.entries) {
        const m = /\/messages\/(inbox\/[^/]+)\/message_\p{Nd}+\.json$/u.exec(entry.name);
        if (!m) continue;
        const d = JSON.parse(new TextDecoder().decode(zip.bytes(entry))) as Obj;
        const key = m[1]!;
        if (!threads.has(key)) threads.set(key, { title: '', people: new Set() });
        const t = threads.get(key)!;
        t.title = fix((d.title as string) || '');
        for (const x of (d.participants as Obj[] | undefined) ?? []) t.people.add(fix(x.name as string));
      }
    } finally {
      zip.close();
    }
  }
  for (const [path, t] of threads) {
    const others = [...t.people].filter((x) => !people.me.has(norm(x)));
    const cid = `instagram:${path}`;
    if (others.length === 1) {
      const p = people.touch(others[0]!);
      const chat = chats.get(cid);
      if (p && chat) {
        talked(p, [cid]);
        if (chat[1]) p.rooms.add(chat[1]);
      }
    } else {
      for (const x of others) people.touch(x, t.title);
    }
  }
  return people;
}

/** WhatsApp ghost id ('421900123456' or 'lid-2206…') -> the name saved for that number in the owner's phone. */
export function addressBook(path: string) {
  const db = openDb(path, { readonly: true });
  const out = new Map<string, string>();
  for (const r of db.query("SELECT their_jid, full_name FROM whatsmeow_contacts WHERE full_name != ''").all() as Obj[]) {
    const jid = r.their_jid as string;
    const at = jid.indexOf('@');
    const [user, server] = at < 0 ? [jid, ''] : [jid.slice(0, at), jid.slice(at + 1)];
    out.set(server === 'lid' ? `lid-${user}` : user, pyStrip(r.full_name as string));
  }
  db.close();
  return out;
}

/** Python's max() by a tuple key: the first of the largest. */
function maxBy<T>(xs: Iterable<T>, key: (x: T) => (boolean | number | string)[]) {
  let best: T | undefined, bestKey: (boolean | number | string)[] = [];
  const cmp = (a: (boolean | number | string)[], b: (boolean | number | string)[]) => {
    for (let i = 0; i < a.length; i++) {
      const x = a[i]!, y = b[i]!;
      const d = typeof x === 'string' ? byCodePoint(x, y as string) : Number(x) - Number(y);
      if (d) return d;
    }
    return 0;
  };
  for (const x of xs) {
    const k = key(x);
    if (best === undefined || cmp(k, bestKey) > 0) (best = x), (bestKey = k);
  }
  return best!;
}

export function build(people: People, facts: Facts, book: Map<string, string>, now = Date.now()) {
  // Group title (a Discord server as "discord:<name>") -> "branch/sub". A rule starting with "~" only tags people
  // already on the map, so a 150-member group chat does not bring in everyone who ever joined it.
  const groups = new Map(Object.entries(facts.groups));
  const known = new Map<string, Fact>();
  for (const [k, v] of Object.entries(facts.people)) known.set(people.key(k), v);
  const out: Obj[] = [];
  const emitted = new Set<string>();
  for (const [key, p] of people.p) {
    const fact = known.get(key) ?? {};
    const b = pyIter(fact.b ?? []) as string[];
    const was = pyIter(fact.was ?? []) as string[];
    const refs = [...b, ...was.filter((r) => !b.includes(r))];
    const onmap = truthy(fact) || p.n >= (facts.talked_from ?? 15);
    for (const g of sorted(p.groups)) {
      const rule = groups.get(g) || [];
      for (let ref of typeof rule === 'string' ? [rule] : rule) { // a list: the group belongs to several branches
        if (ref.startsWith('~')) {
          if (!onmap) continue;
          ref = ref.slice(1);
        }
        if (ref && !refs.includes(ref) && !refs.some((r) => r.startsWith(ref + '/'))) refs.push(ref);
      }
    }
    let kept = refs.filter((r) => !refs.some((o) => o !== r && o.startsWith(r + '/'))); // a sub-branch says the branch
    if (!kept.length && p.n >= (facts.others_from ?? 150)) kept = ['ine'];
    if (!kept.length || truthy(fact.hide)) continue;
    emitted.add(key);
    // Of the names a person goes by in different chats: a first and last name beats a nickname, plain capitalised
    // letters beat 𝚏𝚊𝚗𝚌𝚢 or lowercase ones, and "Nováková" beats "Novakova".
    const handle = maxBy(p.names.keys(), (n) => [full(n), nice(n), !isAscii(n), p.names.get(n)!, n]);
    const ghost = (m: string) => m.split(':')[0]!.slice('@whatsapp_'.length);
    const saved = sorted(p.mxids).filter((m) => m.startsWith('@whatsapp_') && book.has(ghost(m))).map((m) => book.get(ghost(m))!)[0] ?? null;
    // His saved name wins over a nickname, not over a full name ("Peter" in the phone, "Peter Horák" in chats).
    const name = (truthy(fact.name) && fact.name) || (truthy(fact.real) && fact.real) || (full(saved) && !full(handle) ? saved : handle);
    out.push(compact({
      id: sha10(key), name,
      alias: [...p.names.keys()].filter((n) => n !== name).slice(0, 4), b: kept, sib: fact.sib,
      was: was.filter((r) => kept.includes(r)), rel: fact.rel, note: fact.note, n: p.n,
      sibq: fact.sibq, unsure: fact.unsure,
      first: month(p.first), last: month(p.last), rooms: sorted(p.rooms),
    }));
  }
  // People known only from elsewhere (teachers from EduPage, family without a chat).
  for (const [name, fact] of Object.entries(facts.people)) {
    if (!truthy(fact.extra) || emitted.has(norm(name))) continue;
    const b = fact.b as string[];
    out.push(compact({
      id: sha10(norm(name)), name: (truthy(fact.name) && fact.name) || name,
      b: [...b, ...(pyIter(fact.was ?? []) as string[]).filter((r) => !b.includes(r))], was: fact.was, rel: fact.rel, note: fact.note, sib: fact.sib,
    }));
  }
  out.sort((x, y) => (Number(y.n) || 0) - (Number(x.n) || 0));
  return { at: now, branches: facts.branches, people: out };
}

if (import.meta.main) {
  const spike = join(homedir(), 'matrix-spike');
  const hs = env('PEOPLE_HS', 'http://127.0.0.1:8008');
  const token = readFileSync(join(spike, 'archive', 'token'), 'utf8').trim();
  const facts = JSON.parse(readFileSync(expandHome(env('PEOPLE_FACTS', join(spike, 'people', 'facts.json'))), 'utf8')) as Facts;
  const call = async (method: string, path: string, body?: unknown) => {
    const res = await fetch(hs + path, {
      method,
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(60_000),
    });
    if (!res.ok) throw new Error(`${method} ${path.split('?')[0]}: ${res.status}`);
    return res.json() as Promise<unknown>;
  };
  const collected = await collect(facts, {
    call,
    archiveDb: join(spike, 'archive', 'archive.db'),
    discordDb: join(spike, 'discord', 'bridge.db'),
    whatsappDb: join(spike, 'whatsapp', 'bridge.db'),
    exports: expandHome(env('PEOPLE_EXPORTS', '~/exports/instagram')),
  });
  const data = build(collected, facts, addressBook(join(spike, 'whatsapp', 'bridge.db')));
  // Facts whose person no chat knows any more (renamed account, typo): they quietly do nothing, so say so.
  const lost = Object.entries(facts.people).filter(([k, v]) => !truthy(v.extra) && !collected.p.has(collected.key(k))).map(([k]) => k);
  if (lost.length) console.log(`facts without a person (${lost.length}):`, lost.slice(0, 20).join(', '));
  const size = Buffer.byteLength(pyDumps(data, null));
  const per = new Map<string, number>();
  for (const x of data.people) for (const r of x.b as string[]) per.set(r.split('/')[0]!, (per.get(r.split('/')[0]!) ?? 0) + 1);
  const common = [...per].sort((a, b) => b[1] - a[1]);
  console.log(`${data.people.length} people, ${Math.floor(size / 1024)} kB:`, common.map(([k, v]) => `${k} ${v}`).join(', '));
  const args = process.argv.slice(2);
  const dry = args.includes('--dry');
  if (dry && args.at(-1) !== '--dry') writeFileSync(args.at(-1)!, pyDumps(data, null));
  if (!dry) {
    const me = ((await call('GET', '/_matrix/client/v3/account/whoami')) as { user_id: string }).user_id;
    await call('PUT', `/_matrix/client/v3/user/${encodeURIComponent(me)}/account_data/${KEY}`, data);
    console.log('saved as', KEY);
  }
}
