// Who is calling a Weft service, and where that person's data lives (the TS twin of server/common/weft_users.py).
//
// Every account of this homeserver is a Weft user with data of their own; only the bridges' puppets and bots are not.
//
//   const users = new Users({ hs: HS, owner: OWNER });
//   const user = await users.who(token, asUser);   // the caller's Matrix ID, or null
//   const dir = home(DATA, user, OWNER);           // DATA for the owner (his files never move), DATA/users/<localpart> for others
//
// `asUser` is the `user_id` query of an appservice token (a bridge's double puppet acting as someone); the homeserver
// checks it. Who is a puppet comes from the exclusive user namespaces in the appservice registrations (APPSERVICE_DIR,
// by default ~/matrix-spike/appservices), read again when that folder changes.
import { mkdirSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

// What a homeserver may register (the spec's historical user id grammar: printable ASCII without a colon).
const LOCALPART = /^[\x21-\x39\x3b-\x7e]+$/;

export const localpart = (user: string | null | undefined) =>
  user?.startsWith('@') ? (user.slice(1).split(':', 1)[0] ?? '') : '';

/** The folder of this user's data. The owner keeps the service's own folder; anyone else gets users/<localpart>. */
export function home(base: string, user: string, owner: string) {
  if (user === owner) return base;
  const lp = localpart(user);
  if (!LOCALPART.test(lp)) throw new Error(`not a user id: ${JSON.stringify(user)}`);
  // One folder name per localpart, never "." or "..": every character but a-z 0-9 _ = - is written as %xx.
  const name = [...lp].map((c) => (/[a-z0-9_=-]/.test(c) ? c : `%${c.charCodeAt(0).toString(16).padStart(2, '0')}`)).join('');
  const path = join(base, 'users', name);
  // Like os.makedirs(path, mode=0o700): only the person's own folder is 700, `users` keeps the umask's mode.
  mkdirSync(join(base, 'users'), { recursive: true });
  mkdirSync(path, { recursive: true, mode: 0o700 });
  return path;
}

const yamlFiles = (folder: string) => {
  try {
    return readdirSync(folder).filter((f) => f.endsWith('.yaml')).sort().map((f) => join(folder, f));
  } catch {
    return [];
  }
};

// PyYAML reads YAML 1.1, where yes/on/true in these spellings are true; Bun.YAML reads 1.2 and gives them as strings.
// (A quoted "yes" is a string in PyYAML but looks the same here: such a namespace counts as exclusive, the safe side.)
const YAML_TRUE = new Set(['yes', 'Yes', 'YES', 'true', 'True', 'TRUE', 'on', 'On', 'ON']);
const yamlTrue = (v: unknown) => v === true || (typeof v === 'string' && YAML_TRUE.has(v));

export class UnreadablePattern extends Error {}

const ESCAPABLE = new Set([...'.^$|()[]{}*+?\\/-:@_=#!~&%,;<>\'"`', 'd', 'D', 'w', 'W', 's', 'S']);
const CLASS_ESCAPABLE = new Set([...'.-]^\\[_:@=/', 'd', 'w', 's']);

/** Whether a pattern uses only syntax Python's re and JS RegExp read alike for the printable-ASCII user ids a homeserver
 *  allows: literals, escaped punctuation, \d \w \s, classes without a leading ], groups, alternation, greedy and lazy
 *  quantifiers (not possessive, not {,n}), ^ and $.
 *  It also keeps the match small: JS gives up on a long backtrack and answers "no match" (a puppet would pass as a
 *  person), so a group is never quantified and a pattern has at most 2 quantifiers, counts up to 255 (an id's length)
 *  and 8 alternatives. A registration's `@net_.*:server` needs one. */
function plainSyntax(source: string) {
  let i = 0;
  const lead = /^\(\?[ims]+\)/.exec(source);
  if (lead) i = lead[0].length;
  let depth = 0;
  let quantifiable = false;
  let afterGroup = false;
  let quantifiers = 0;
  let bars = 0;
  while (i < source.length) {
    const c = source[i]!;
    const code = c.charCodeAt(0);
    if (code < 0x20 || code > 0x7e) return false;
    if (c === '\\') {
      const next = source[i + 1];
      if (next === undefined || !ESCAPABLE.has(next)) return false;
      i += 2;
      quantifiable = true;
      afterGroup = false;
    } else if (c === '[') {
      i++;
      if (source[i] === '^') i++;
      if (source[i] === ']') return false; // Python: a literal ]; JS: an empty class
      for (;;) {
        const k = source[i];
        if (k === undefined) return false;
        if (k === ']') break;
        if (k === '[' || k.charCodeAt(0) < 0x20 || k.charCodeAt(0) > 0x7e) return false;
        if (k === '\\') {
          if (!CLASS_ESCAPABLE.has(source[i + 1] ?? '')) return false;
          i += 2;
        } else i++;
      }
      i++;
      quantifiable = true;
      afterGroup = false;
    } else if (c === '(') {
      if (source.startsWith('(?:', i)) i += 3;
      else if (source[i + 1] === '?') return false;
      else i++;
      depth++;
      quantifiable = false;
    } else if (c === ')') {
      if (--depth < 0) return false;
      i++;
      quantifiable = true;
      afterGroup = true;
    } else if (c === '*' || c === '+' || c === '?' || c === '{') {
      if (!quantifiable || afterGroup || ++quantifiers > 2) return false;
      if (c === '{') {
        const m = /^\{(\d+)(?:,(\d*))?\}/.exec(source.slice(i));
        if (!m || Number(m[1]) > 255 || Number(m[2] || 0) > 255) return false;
        i += m[0].length;
      } else i++;
      if (source[i] === '?') i++;
      if (source[i] === '+' || source[i] === '*' || source[i] === '{') return false; // possessive or stacked
      quantifiable = false;
    } else if (c === '|' || c === '^' || c === '$') {
      if (c === '|' && ++bars > 8) return false;
      i++;
      quantifiable = false;
    } else {
      i++;
      quantifiable = true;
      afterGroup = false;
    }
  }
  return depth === 0;
}

/** A registration's regex as Python's re.match reads it (anchored at the start, a leading (?i) and the like as flags).
 *  Throws UnreadablePattern for anything outside the syntax both engines read alike, also for a pattern Python itself
 *  would refuse: such a registration makes the answer unknown, the safe side. */
export function pythonRegex(source: string) {
  if (!plainSyntax(source)) throw new UnreadablePattern(source);
  let flags = '';
  const lead = /^\(\?([ims]+)\)/.exec(source);
  if (lead) {
    for (const f of lead[1]!) if (!flags.includes(f)) flags += f;
    source = source.slice(lead[0].length);
  }
  try {
    return new RegExp(`^(?:${source})`, flags);
  } catch {
    throw new UnreadablePattern(source);
  }
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** The exclusive user patterns and bot ids of every appservice registration in folder. */
export function namespaces(folder: string) {
  const patterns: RegExp[] = [];
  const bots = new Set<string>();
  // A pattern outside the syntax both engines read alike makes the answer unknown: then nobody but the owner is a person.
  let unreadable = false;
  for (const file of yamlFiles(folder)) {
    // A file that is not a registration (half written, a note) is skipped: the homeserver ignores it too.
    let reg: unknown;
    try {
      reg = Bun.YAML.parse(readFileSync(file, 'utf8'));
    } catch {
      continue;
    }
    if (!isRecord(reg)) continue;
    if (reg.sender_localpart) bots.add(String(reg.sender_localpart));
    const users = isRecord(reg.namespaces) ? reg.namespaces.users : undefined;
    // A registration without exclusive users (the double puppet's @.*) owns nobody.
    for (const ns of Array.isArray(users) ? users : []) {
      if (!isRecord(ns) || !yamlTrue(ns.exclusive) || !ns.regex) continue;
      try {
        patterns.push(pythonRegex(String(ns.regex)));
      } catch {
        unreadable = true;
      }
    }
  }
  return { patterns, bots, unreadable };
}

type Homeserver = string | (() => string);

export class Users {
  readonly hs: Homeserver;
  readonly owner: string;
  readonly dir: string;
  readonly ttl: number;
  readonly server: string;
  private cache = new Map<string, { user: string; at: number }>();
  private seen: number | null = null;
  private patterns: RegExp[] = [];
  private bots = new Set<string>();
  private unreadable = false;

  /** ttl in seconds, like the Python version. hs may be a function: the service may move its homeserver (tests). */
  constructor(opts: { hs: Homeserver; owner: string; appserviceDir?: string; ttl?: number }) {
    this.hs = opts.hs;
    this.owner = opts.owner;
    this.ttl = opts.ttl ?? 60;
    this.dir = opts.appserviceDir || process.env.APPSERVICE_DIR || join(homedir(), 'matrix-spike', 'appservices');
    this.server = opts.owner.includes(':') ? opts.owner.slice(opts.owner.indexOf(':') + 1) : '';
  }

  private current() {
    let stamp = 0;
    try {
      for (const f of yamlFiles(this.dir)) stamp = Math.max(stamp, statSync(f).mtimeMs);
    } catch {
      stamp = 0;
    }
    if (stamp !== this.seen) {
      ({ patterns: this.patterns, bots: this.bots, unreadable: this.unreadable } = namespaces(this.dir));
      this.seen = stamp;
    }
    return { patterns: this.patterns, bots: this.bots };
  }

  /** A person's account of this server: not another server's, not a bridge's puppet or bot. */
  human(user: string | null | undefined) {
    if (!user?.startsWith('@') || user.slice(user.indexOf(':') + 1) !== this.server || !user.includes(':')) return false;
    const lp = localpart(user);
    if (!LOCALPART.test(lp)) return false;
    const { patterns, bots } = this.current();
    if (this.unreadable) throw new Error('an appservice namespace cannot be read');
    return !bots.has(lp) && !patterns.some((p) => p.test(user));
  }

  async whoami(token: string, asUser?: string | null) {
    const query = asUser ? `?${new URLSearchParams({ user_id: asUser })}` : '';
    const hs = typeof this.hs === 'function' ? this.hs() : this.hs;
    const res = await fetch(`${hs}/_matrix/client/v3/account/whoami${query}`, {
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) throw new Error(`whoami ${res.status}`);
    const data: unknown = await res.json();
    if (!isRecord(data) || typeof data.user_id !== 'string') throw new Error('whoami without user_id');
    return data.user_id;
  }

  /** The caller's Matrix ID when the token is good and belongs to a person of this server, else null. */
  async who(token: string | null | undefined, asUser?: string | null) {
    if (!token) return null;
    const key = JSON.stringify([token, asUser ?? null]);
    const now = Date.now() / 1000;
    for (const [k, v] of this.cache) if (now - v.at >= this.ttl) this.cache.delete(k);
    const hit = this.cache.get(key);
    if (hit) return hit.user;
    let user: string;
    try {
      user = await this.whoami(token, asUser);
    } catch {
      return null;
    }
    // The owner never depends on the registrations being readable; anyone else is refused if they are not.
    let person = false;
    try {
      person = user === this.owner || this.human(user);
    } catch {
      person = false;
    }
    if (!person) return null;
    this.cache.set(key, { user, at: now });
    return user;
  }
}

/** At most `count` uses per `per` seconds for each key (a user), so no account can wear out a shared resource. */
export class Limit {
  private used = new Map<string, number[]>();
  constructor(readonly count: number, readonly per: number) {}

  take(key: string) {
    const now = Date.now() / 1000;
    const times = (this.used.get(key) ?? []).filter((t) => now - t < this.per);
    if (times.length >= this.count) {
      this.used.set(key, times);
      return false;
    }
    times.push(now);
    this.used.set(key, times);
    return true;
  }
}
