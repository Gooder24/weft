// How much room a history import would take, told before anything is imported or downloaded (estimate.py before):
//
//   bun main.ts estimate archive               what Weft keeps now, and this archive's own sizes per message
//   bun main.ts estimate gmail ADDRESS         a connected Gmail account: every mail's date and exact size (IMAP
//                                              metadata only: no bodies, no flags, read-only mailbox)
//   bun main.ts estimate messenger ZIP...      a Messenger end-to-end export (messages.zip)
//   bun main.ts estimate instagram ZIP...      Instagram "Download your information" exports
//   bun main.ts estimate beeper DIR            a copy of Beeper Desktop's data folder (index.db, media/)
//   bun main.ts estimate whatsapp              the history the phone sent at pairing, still in the bridge's database
//
// Each answers for the last 30, 90 and 365 days and for everything: messages, the archive database, photos and files,
// thumbnails and the total. Sizes a source states (export files, Gmail's message sizes, Beeper's cached files) are
// counted as they are ("exact"); the rest comes from per-message sizes measured in a real archive (PROFILES),
// recomputed from the local archive with --calibrate. --text prints Slovak lines instead of JSON.
//
// Nothing here writes, sends or marks anything. Import code can call summarize(items) on what it is about to add.
import { Database } from 'bun:sqlite';
import { arrayRows } from '../lib/sqlite.ts';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { ImapFlow } from 'imapflow';
import { byCodePoint, isRecord, pyAdd, pyDiv, PyFloat, PyInt, pyIntValue, pyIsInt, pyLess, pyLoads, pyLoadsFloats, pyMul, pyNum, pyRound, pyRoundInt, pySub, pySum, pyTrue, PyValueError, pyBytesRepr, pyIntDigits, type PyV } from '../lib/py.ts';
import { Zip } from '../lib/zip.ts';
import { igThreads, KeyError } from './instagram.ts';
import { body as messengerBody, mediaName, purePosix, readThreads } from './messenger.ts';
import { pyDumps } from '../lib/py.ts';

const PERIODS: [string, number | null][] = [['30', 30], ['90', 90], ['365', 365], ['all', null]];
const DAY_MS = 86_400_000;
const THUMB = 7_500n; // one stored thumbnail (main.ts thumbs), measured: 110 MB for about 14 600 photos and videos

/** Sizes of one network's messages in archive.db and its media folder: text bytes per message, bytes of the source's
 *  original data kept beside it, the share of messages with at least one file, files per such message, bytes per file.
 *  Each a Python int (bigint) or float (number), as estimate.py had them. */
export type Profile = { body: PyV; raw: PyV; mediaShare: PyV; files: PyV; fileBytes: PyV };
const profileOf = (body: PyV, raw: PyV, mediaShare: PyV, files: PyV, fileBytes: PyV): Profile => ({ body, raw, mediaShare, files, fileBytes });

// Measured on 2026-11-24 in one archive of about 260 000 messages (aggregates only). OVERHEAD is every byte of
// archive.db that is neither text nor raw data (indexes, full-text search, rows), divided by the messages.
export const OVERHEAD = 790;
export const PROFILES: Record<string, Profile> = {
  messenger: profileOf(40n, 135n, 0.050, 1.04, 1_026_000n),
  instagram: profileOf(35n, 0n, 0.044, 1.16, 371_000n),
  whatsapp: profileOf(51n, 2_100n, 0.156, 1.0, 1_825_000n),
  discord: profileOf(35n, 1_250n, 0.053, 1.1, 586_000n),
  gmail: profileOf(6_900n, 0n, 0.056, 2.3, 677_000n),
  outlook: profileOf(6_900n, 0n, 0.056, 2.3, 677_000n),
  teams: profileOf(60n, 0n, 0.03, 1.0, 500_000n),
  edupage: profileOf(490n, 1_200n, 0.02, 1.0, 300_000n),
};
const FALLBACK = profileOf(60n, 0n, 0.05, 1.0, 600_000n);

/** One message a source would bring. ts: its milliseconds as the source has them (an int past 2^53 stays exact, an
 *  export may give a float; anything else is Python's TypeError when summarize subtracts it). media: the sizes of its
 *  files (null for a file of unknown size); null instead of a list when the source cannot tell whether the message has
 *  files at all. Sizes as the source has them (a whole JS number is an int, a float is a PyFloat); summarize adds
 *  them as Python's sum(). */
export type Item = { network: string; ts: unknown; body?: number | bigint | null; raw?: number | bigint | null; media?: unknown[] | null };

const profile = (network: string, profiles: Record<string, Profile>) => (Object.hasOwn(profiles, network) ? profiles[network]! : FALLBACK);
type Sums = Record<string, PyV>; // a collections.Counter
const add = (into: Sums, row: Sums) => {
  for (const [k, v] of Object.entries(row)) into[k] = pyAdd(into[k] ?? 0n, v);
};

/** Per period and network: messages, archive bytes, media files and bytes (exact or estimated), thumbnails. */
export function summarize(items: Iterable<Item>, nowMs: number | bigint | null = null, profiles: Record<string, Profile> | null = null, overhead: number | bigint = OVERHEAD) {
  profiles ||= PROFILES;
  const now = pyNum(nowMs || Date.now());
  const out = new Map(PERIODS.map(([name]) => [name, new Map<string, Sums>()]));
  const oldest = new Map<string, [unknown, PyV]>(); // the value as the source gave it, and as a number
  for (const it of items) {
    const p = profile(it.network, profiles);
    const body = it.body === null || it.body === undefined ? p.body : pyNum(it.body, '+');
    const raw = it.raw === null || it.raw === undefined ? p.raw : pyNum(it.raw, '+');
    const row: Sums = { messages: 1n, archive_bytes: pyAdd(pyAdd(pyNum(overhead), body), raw) };
    if (it.media === null || it.media === undefined) {
      const files = pyMul(p.mediaShare, p.files);
      add(row, { media_files: files, media_bytes: pyMul(files, p.fileBytes), thumb_bytes: pyMul(files, THUMB), guessed_media_bytes: pyMul(files, p.fileBytes) });
    } else {
      const known = it.media.filter((b) => b !== null && b !== undefined);
      const unknown = BigInt(it.media.length - known.length);
      add(row, {
        media_files: BigInt(it.media.length), media_bytes: pyAdd(pySum(known), pyMul(unknown, p.fileBytes)),
        thumb_bytes: pyMul(BigInt(it.media.length), THUMB), guessed_media_bytes: pyMul(unknown, p.fileBytes),
      });
    }
    const ts = pyNum(it.ts);
    const age = pySub(now, ts);
    for (const [name, days] of PERIODS) {
      if (days === null || age <= days * DAY_MS) {
        const nets = out.get(name)!;
        if (!nets.has(it.network)) nets.set(it.network, {});
        add(nets.get(it.network)!, row);
      }
    }
    const old = oldest.get(it.network) ?? [it.ts, ts];
    oldest.set(it.network, pyLess(ts, old[1]) ? [it.ts, ts] : old); // min(): the first of equals stays
  }
  const periods: Record<string, unknown> = {};
  for (const [name] of PERIODS) {
    const nets: Record<string, unknown> = {};
    const total: Sums = {};
    for (const [net, c] of [...out.get(name)!].sort(([a], [b]) => byCodePoint(a, b))) {
      nets[net] = finish(c);
      add(total, c);
    }
    periods[name] = { networks: nets, total: finish(total) };
  }
  return { periods, oldest: Object.fromEntries([...oldest].sort(([a], [b]) => byCodePoint(a, b)).map(([k, [v]]) => [k, v])) } as Record<string, unknown>;
}

type Count = number | bigint; // an int: a number while exact
export type Totals = { messages: Count; media_files: Count; archive_bytes: Count; media_bytes: Count; thumb_bytes: Count; total_bytes: Count; media_exact: PyFloat };
const exactInt = (v: bigint): Count => (v >= -9007199254740991n && v <= 9007199254740991n ? Number(v) : v);
function finish(c: Sums): Totals {
  const r = (k: string) => pyRoundInt(c[k] ?? 0n);
  const d = { messages: r('messages'), media_files: r('media_files'), archive_bytes: r('archive_bytes'), media_bytes: r('media_bytes'), thumb_bytes: r('thumb_bytes') };
  // How much of the media figure is a guess from PROFILES rather than sizes the source stated.
  const media = c.media_bytes ?? 0n;
  return {
    messages: exactInt(d.messages), media_files: exactInt(d.media_files), archive_bytes: exactInt(d.archive_bytes), media_bytes: exactInt(d.media_bytes),
    thumb_bytes: exactInt(d.thumb_bytes), total_bytes: exactInt(d.archive_bytes + d.media_bytes + d.thumb_bytes),
    media_exact: new PyFloat(pyTrue(media) ? pyRound(1 - pyDiv(c.guessed_media_bytes ?? 0n, media), 2) : 1),
  };
}

// ---------------------------------------------------------------- sources

// exact: ints as bigint (past 2^53 too), as Python's sqlite3 reads them; every other column is read through Number().
const ro = (path: string, exact = false) => new Database(resolve(path), { readonly: true, safeIntegers: exact });
const hasTable = (c: Database, name: string) => Boolean(c.query('SELECT 1 FROM sqlite_master WHERE name = ?').get(name));

/** What archive.db holds now, with each message's real sizes. */
export function* fromArchive(db: string): Generator<Item> {
  const c = ro(db, true);
  try {
    const raw = new Map<string, number>();
    for (const [table, col] of [['history_data', 'raw'], ['messenger_message_data', 'data']] as const) {
      if (!hasTable(c, table)) continue;
      for (const [mid, n] of c.query(`SELECT message, length(CAST(${col} AS BLOB)) FROM ${table}`).values()) raw.set(String(mid), (raw.get(String(mid)) ?? 0) + Number(n));
    }
    const media = new Map<string, unknown[]>();
    if (hasTable(c, 'message_media')) {
      // Only files it holds: Discord's are fetched on request (the rows of the others carry their size anyway).
      // Each size as sqlite3 reads it: an INTEGER exactly, a REAL a float, text as text (sum() refuses it).
      for (const [mid, size] of c.query('SELECT message, bytes FROM message_media WHERE path IS NOT NULL').values()) {
        const list = media.get(String(mid)) ?? [];
        list.push(typeof size === 'number' ? new PyFloat(size) : size);
        media.set(String(mid), list);
      }
    }
    // ts as Python's sqlite3 reads it: an INTEGER exactly (past 2^53 too), a REAL as a float
    const rows = c.query(`SELECT m.id, coalesce(c.network, '') AS net, m.ts, typeof(m.ts) AS kind,
        length(CAST(m.body AS BLOB)) AS n FROM messages m JOIN chats c ON c.id = m.chat`);
    for (const [mid, net, ts, kind, n] of arrayRows<[string, string, unknown, string, bigint]>(rows)) {
      const at = kind === 'real' ? new PyFloat(Number(ts)) : ts;
      yield { network: net || 'other', ts: at, body: Number(n), raw: raw.get(mid) ?? 0, media: media.get(mid) ?? [] };
    }
  } finally {
    c.close();
  }
}

/** PROFILES and OVERHEAD from the local archive, measured as the built-in ones were: raw data over the messages that
 *  carry it, and every file row with its size, also the ones the archive fetches only on request (Discord). */
export function calibrate(db: string): [Record<string, Profile>, number] {
  const c = ro(db);
  const rows = new Map<string, [number, number | null]>();
  const raw = new Map<string, number>(), rawN = new Map<string, number>();
  const media = new Map<string, [number, number, number, number | null]>();
  try {
    for (const [net, n, body] of c.query(`SELECT coalesce(c.network, ''), count(*), sum(length(CAST(m.body AS BLOB)))
        FROM messages m JOIN chats c ON c.id = m.chat GROUP BY 1`).values()) rows.set(String(net), [Number(n), body === null ? null : Number(body)]);
    for (const [table, col] of [['history_data', 'raw'], ['messenger_message_data', 'data']] as const) {
      if (!hasTable(c, table)) continue;
      for (const [net, n, size] of c.query(`SELECT coalesce(c.network, ''), count(*), sum(length(CAST(t.${col} AS BLOB))) FROM ${table} t
          JOIN messages m ON m.id = t.message JOIN chats c ON c.id = m.chat GROUP BY 1`).values()) {
        raw.set(String(net), (raw.get(String(net)) ?? 0) + Number(size ?? 0));
        rawN.set(String(net), (rawN.get(String(net)) ?? 0) + Number(n));
      }
    }
    if (hasTable(c, 'message_media')) {
      for (const [net, msgs, files, sized, size] of c.query(`SELECT coalesce(c.network, ''), count(DISTINCT mm.message), count(*), count(mm.bytes), sum(mm.bytes)
          FROM message_media mm JOIN messages m ON m.id = mm.message JOIN chats c ON c.id = m.chat GROUP BY 1`).values()) {
        media.set(String(net), [Number(msgs), Number(files), Number(sized), size === null ? null : Number(size)]);
      }
    }
  } finally {
    c.close();
  }
  const n = [...rows.values()].reduce((a, [k]) => a + k, 0);
  const text = [...rows.values()].reduce((a, [, b]) => a + (b ?? 0), 0) + [...raw.values()].reduce((a, b) => a + b, 0);
  // The main file only: the write-ahead log holds pages a checkpoint folds back into it.
  const overhead = n ? Math.max(200, pyRound((statSync(db).size - text) / n)) : OVERHEAD; // an int
  const profiles = { ...PROFILES };
  for (const [net, [count, body]] of rows) {
    if (count < 200) continue;
    const base = profile(net, PROFILES);
    const [msgs, files, sized, mbytes] = media.get(net) ?? [0, 0, 0, 0];
    // Python's / makes a float of each measured value; the ones taken from PROFILES keep their type
    profiles[net] = profileOf((body ?? 0) / count, rawN.get(net) ? raw.get(net)! / rawN.get(net)! : base.raw, msgs / count,
      msgs ? files / msgs : base.files, sized >= 20 ? (mbytes ?? 0) / sized : base.fileBytes);
  }
  return [profiles, overhead];
}

/** The IMAP part estimate needs: a read-only mailbox and one raw UID FETCH. Its replies are read as imaplib read them:
 *  the line's own bytes (imapflow's handleResponse sees each one first), so the same patterns match the same rows. */
export type Mailbox = {
  list(): Promise<{ path: string; specialUse?: string; flags?: Set<string> }[]>;
  mailboxOpen(path: string, opts: { readOnly: boolean }): Promise<{ exists: number }>;
  exec(command: string, attributes: unknown[], opts: { untagged: { FETCH: () => Promise<void> } }): Promise<{ next(): void }>;
  tagCounter: number;
  close(): void;
  streamer: { _transform(chunk: Uint8Array, encoding: string, next: () => void): void };
};

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
class RuntimeError extends Error {
  override name = 'RuntimeError';
}
// imaplib.IMAP4.abort and imaplib.IMAP4.error, which estimate.py prints and exits on
const imapAbort = (message: string) => Object.assign(new Error(message), { name: 'abort' });
const imapError = (message: string) => Object.assign(new Error(message), { name: 'error' });
// imaplib's patterns (bytes read as latin1, one character per byte; a line never holds "\n"), matched from the start
const UNTAGGED_RESPONSE = /^\* ([A-Z-]+)(?: ([\s\S]*))?/; // "* OK …"
const UNTAGGED_STATUS = /^\* ([0-9]+) ([A-Z-]+)(?: ([\s\S]*))?/; // "* 1 FETCH (…)": its data is "1 (…)"
const CONTINUATION = /^\+/;
const TAGGED = /^\S+ ([A-Z]+) ([\s\S]*)/;
const LITERAL = /^[\s\S]*\{([0-9]+)\}$/;

/** What imaplib makes of the bytes a server sent for one `UID FETCH` tagged `tag` (latin1): the FETCH rows (the line
 *  up to each literal, with its "{n}", is one row, the line after it another), or the error estimate.py ends with:
 *  imaplib's for the command, or the one its logout raises reading on after it. `final` once the bytes decide it. */
export function imaplibFetch(stream: string, tag: string): { rows: string[]; error: Error | null; final: boolean } {
  let pos = 0;
  let short = false; // the bytes end before imaplib would stop reading
  const line = (): string | null => {
    const nl = stream.indexOf('\n', pos);
    if (nl < 0) {
      short = true;
      return null;
    }
    const got = stream.slice(pos, nl + 1);
    pos = nl + 1;
    if (!got.endsWith('\r\n')) throw imapAbort(`socket error: unterminated line: ${pyBytesRepr(got)}`);
    return got.slice(0, -2);
  };
  const ours = (resp: string) => resp === tag || resp.startsWith(`${tag} `);
  // one untagged reply (_get_response): put(type, data) for each row it makes
  const untagged = (resp: string, put: (typ: string, dat: string) => void) => {
    let typ: string, dat: string;
    const plain = UNTAGGED_RESPONSE.exec(resp);
    const status = plain ? null : UNTAGGED_STATUS.exec(resp);
    if (plain) [typ, dat] = [plain[1]!, plain[2] ?? ''];
    else if (status) [typ, dat] = [status[2]!, status[3] ? `${status[1]} ${status[3]}` : status[1]!];
    else if (CONTINUATION.test(resp)) return;
    else throw imapAbort(`unexpected response: ${pyBytesRepr(resp)}`);
    for (let lit = LITERAL.exec(dat); lit; lit = LITERAL.exec(dat)) {
      const size = pyIntDigits(lit[1]!); // int(): ValueError past 4300 digits
      put(typ, dat);
      if (size > BigInt(stream.length - pos)) {
        pos = stream.length;
        short = true;
        return;
      }
      pos += Number(size);
      const next = line();
      if (next === null) return;
      dat = next;
    }
    put(typ, dat);
  };
  const rows: string[] = [];
  let bye: string | null = null;
  let done: RegExpExecArray | null = null;
  let error: Error | null = null;
  try {
    for (let resp = line(); resp !== null; resp = line()) {
      if (ours(resp)) {
        done = TAGGED.exec(resp);
        if (!done) throw imapAbort(`unexpected response: ${pyBytesRepr(resp)}`);
        break;
      }
      untagged(resp, (typ, dat) => {
        if (typ === 'FETCH') rows.push(dat);
        if (typ === 'BYE') bye = dat;
      });
      const said = bye as string | null;
      if (said !== null) throw imapAbort(said.replace(/[\x80-\xff]/g, '\ufffd')); // _check_bye before the next line
    }
  } catch (e) {
    error = e instanceof PyValueError ? e : imapAbort(`command: UID => ${(e as Error).message}`);
  }
  if (!error) {
    if (done?.[1] === 'BAD') error = imapError(`UID command error: BAD [${pyBytesRepr(done[2]!)}]`);
    else if (done && done[1] !== 'OK') error = new RuntimeError('IMAP command refused'); // cleanup.ok
    return { rows, error, final: !!done };
  }
  if (bye !== null || (done && pos === stream.length)) return { rows, error, final: true }; // logout sees the BYE, or nothing more
  // estimate.py's finally: logout reads on, through the command's own line (its tag still known), until a BYE
  short = false;
  try {
    for (let resp = line(); resp !== null; resp = line()) {
      if (ours(resp)) return { rows, error, final: true };
      let gone = false;
      untagged(resp, (typ) => { gone ||= typ === 'BYE'; });
      if (gone) return { rows, error, final: true };
    }
  } catch (e) {
    return { rows, error: e instanceof PyValueError ? e : imapAbort(`command: LOGOUT => ${(e as Error).message}`), final: true };
  }
  return { rows, error, final: !short };
}

const FETCH_ROW = /RFC822\.SIZE ([0-9]+)/; // estimate.py's FETCH_ROW, searched
const INTERNALDATE = /^[^\n]*INTERNALDATE "([ 0123][0-9])-([A-Z][a-z][a-z])-([0-9]{4}) ([0-9]{2}):([0-9]{2}):([0-9]{2}) ([-+])([0-9]{2})([0-9]{2})"/;
/** int(time.mktime(imaplib.Internaldate2tuple(line)) * 1000): calendar.timegm minus the zone, in milliseconds. */
function internalDateMs(line: string): number | null {
  const m = INTERNALDATE.exec(line);
  if (!m) return null;
  const [, day, mon, year, hour, min, sec, sign, zh, zm] = m as unknown as string[];
  const month = MONTHS.indexOf(mon!);
  if (month < 0) throw Object.assign(new KeyError(''), { message: `b'${mon}'` }); // Mon2num[b"Foo"]
  if (Number(year) < 1) throw new PyValueError('year 0 is out of range'); // datetime.date in calendar.timegm
  const d = new Date(0);
  d.setUTCFullYear(Number(year), month, Number(day));
  d.setUTCHours(Number(hour), Number(min), Number(sec), 0);
  const zone = (Number(zh) * 60 + Number(zm)) * 60_000;
  return d.getTime() - (sign === '-' ? -zone : zone);
}

/** Every mail in All Mail: its date and its exact size, from one metadata FETCH. The text Weft keeps is the mail's
 *  plain text, the rest (attachments, base64-encoded in the mail) goes to the media folder. */
export async function* fromGmail(conn: Mailbox): AsyncGenerator<Item> {
  const all = (await conn.list()).find((m) => m.specialUse === '\\All' || m.flags?.has('\\All'));
  if (!all) throw new RuntimeError('Required special-use mailbox missing');
  const box = await conn.mailboxOpen(all.path, { readOnly: true });
  if (!box.exists) return;
  // imaplib reads the server's bytes itself, so they are taken as they come (after any COMPRESS), not as imapflow
  // parsed them; its own last line is the command's tagged one.
  // Once those bytes decide an error imaplib would stop on, imapflow may still wait (for a literal imaplib never
  // read): the connection is closed then.
  const streamer = conn.streamer;
  const tag = (conn.tagCounter + 1).toString(16).toUpperCase(); // the one exec takes
  const chunks: Buffer[] = [];
  let tail = '';
  let decided: ReturnType<typeof imaplibFetch> | null = null;
  const transform = streamer._transform;
  streamer._transform = (chunk, encoding, next) => {
    const bytes = Buffer.from(chunk);
    chunks.push(bytes);
    const text = bytes.toString('latin1');
    if (!decided && `${tail}${text}`.includes(`\n${tag}`)) {
      const got = imaplibFetch(Buffer.concat(chunks).toString('latin1'), tag);
      if (got.final && got.error) {
        decided = got;
        conn.close();
      }
    }
    tail = text.slice(-16);
    return transform.call(streamer, chunk, encoding, next);
  };
  let failed: unknown = null;
  try {
    const done = await conn.exec('UID FETCH', [{ type: 'SEQUENCE', value: '1:*' }, [{ type: 'ATOM', value: 'RFC822.SIZE' }, { type: 'ATOM', value: 'INTERNALDATE' }]], {
      untagged: { FETCH: async () => {} },
    });
    done.next();
  } catch (e) {
    failed = e;
  } finally {
    Reflect.deleteProperty(streamer, '_transform'); // imapflow's own, from its prototype, again
  }
  const { rows, error } = decided ?? imaplibFetch(Buffer.concat(chunks).toString('latin1'), tag);
  if (error) throw error;
  if (failed) throw failed;
  for (const line of rows) {
    const found = FETCH_ROW.exec(line);
    const when = internalDateMs(line);
    if (!found || when === null) continue;
    const size = pyIntDigits(found[1]!);
    const body = size < BigInt(PROFILES.gmail!.body) ? size : BigInt(PROFILES.gmail!.body);
    // Attachments: what is left beyond the text and headers, decoded from base64 (3 bytes for every 4).
    const rest = size - body - 4_000n;
    yield { network: 'gmail', ts: when, body, raw: 0, media: rest > 50_000n ? [(rest * 3n) / 4n] : [] };
  }
}

/** A connected Gmail account's login: OAuth through Google (the bridge's own client) or an app password. */
export async function gmailConnect(spike: string, address: string, host = 'imap.gmail.com', port = 993, secure = true) {
  const state = join(spike, 'gmail', 'state');
  const accounts = pyLoads(readFileSync(join(state, 'accounts.json'), 'utf8')) as Record<string, Record<string, string>>;
  const creds = Object.values(accounts).find((c) => (c.email ?? '').toLowerCase() === address.toLowerCase());
  if (!creds) throw new Exit('No such Gmail account is connected');
  let auth: { user: string; pass?: string; accessToken?: string };
  if ('refresh_token' in creds) {
    const client = pyLoads(readFileSync(join(state, 'google-client.json'), 'utf8')) as Record<string, string>;
    const res = await fetch(process.env.GOOGLE_TOKEN_URL ?? 'https://oauth2.googleapis.com/token', {
      method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: creds.refresh_token!, client_id: client.client_id!, client_secret: client.client_secret! }),
      signal: AbortSignal.timeout(20_000),
    });
    const token = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    if (!res.ok || !token.access_token) throw new Error(`Google refused the account's token (${String(token.error ?? res.status)})`);
    auth = { user: creds.email!, accessToken: String(token.access_token) };
  } else auth = { user: creds.email!, pass: creds.password! };
  const conn = new ImapFlow({ host, port, secure, auth, logger: false, disableAutoIdle: true });
  await conn.connect();
  return conn;
}

/** Member sizes by path, matched exactly as the importers match a message's files. */
function zipSizes(path: string) {
  const z = new Zip(path);
  z.close();
  return new Map(z.entries.filter((e) => !e.name.endsWith('/')).map((e) => [purePosix(e.name).str, e.size]));
}
const lookup = (sizes: Map<string, number>, uri: string) => sizes.get(purePosix(uri).str) ?? null;
const utf8 = (s: string) => new TextEncoder().encode(s).length;

export function* fromMessenger(zips: string[]): Generator<Item> {
  const sizes = new Map<string, Map<string, number>>();
  for (const t of readThreads(zips)) {
    if (!sizes.has(t.zip)) sizes.set(t.zip, zipSizes(t.zip));
    for (const m of t.data.messages) {
      // As the importer keeps them: a removed message stays as a line, a file the export lacks has none.
      const names = ((m.media ?? []) as { uri: string }[]).map((a) => mediaName(a.uri));
      const files = names.flatMap((n) => (n ? [lookup(sizes.get(t.zip)!, n)] : [])).filter((s) => s !== null);
      yield { network: 'messenger', ts: pyIntValue(m.timestamp), body: utf8(messengerBody(m)), raw: utf8(pyDumps(m, null)), media: files };
    }
  }
}

export function* fromInstagram(zips: string[]): Generator<Item> {
  // collections.ChainMap(*sizes): the first ZIP that has a path answers for it
  const merged = new Map<string, number>();
  for (const z of zips) for (const [k, v] of zipSizes(z)) if (!merged.has(k)) merged.set(k, v);
  const threads = igThreads(zips);
  if (!threads.size) throw new Error('No Instagram messages found in these ZIP files');
  for (const t of threads.values()) {
    for (const [ts, , body, files] of t.messages.values()) {
      yield { network: 'instagram', ts, body: utf8(body), raw: 0, media: files.map(([, uri]) => lookup(merged, uri)).filter((s) => s !== null) };
    }
  }
}

// Beeper's bridge protocol ids and the rows that are no message, as the Beeper import reads them.
const BEEPER_NETWORKS: Record<string, string> = {
  facebookgo: 'messenger', facebook: 'messenger', instagramgo: 'instagram', instagram: 'instagram', whatsapp: 'whatsapp', discordgo: 'discord', discord: 'discord',
};
const BEEPER_SKIP = new Set(['REACTION', 'MEMBERSHIP', 'HIDDEN']);
const get = (o: unknown, k: string): unknown => (isRecord(o) ? o[k] : undefined);

/** Beeper Desktop's index.db: each message of every chat, with the sizes of the files Beeper cached. */
export function* fromBeeper(folder: string): Generator<Item> {
  const cached = join(folder, 'media', 'local.beeper.com');
  const b = ro(join(folder, 'index.db'), true);
  try {
    const nets = new Map<string, string>();
    for (const [id, thread] of b.query(`SELECT threadID, thread FROM threads WHERE COALESCE(room_type, '') NOT IN
        ('m.space', 'com.beeper.reminders', 'com.beeper.removed_messages', 'com.beeper.transcriptions')`).values()) {
      const bridge = get(get(pyLoads(String(thread)), 'extra') || {}, 'bridge') || {};
      const proto = String(get(get(bridge, 'protocol') || {}, 'id') || '');
      nets.set(String(id), Object.hasOwn(BEEPER_NETWORKS, proto) ? BEEPER_NETWORKS[proto]! : proto || 'beeper');
    }
    const rows = b.query('SELECT roomID, type, timestamp, typeof(timestamp), message FROM mx_room_messages WHERE isDeleted = 0');
    for (const [room, type, raw, kind, message] of arrayRows<[string, string, unknown, string, string]>(rows)) {
      const ts = kind === 'real' ? new PyFloat(Number(raw)) : raw; // as sqlite3 reads it
      if (BEEPER_SKIP.has(type) || !raw || (raw instanceof Uint8Array && !raw.length) || !nets.has(room)) continue; // not m["timestamp"]
      const msg = pyLoadsFloats(message); // isinstance(size, int): 5.0 is no int
      const files: unknown[] = [];
      for (const a of (get(msg, 'attachments') || []) as unknown[]) {
        const src = get(a, 'srcURL');
        if (!src) continue;
        const local = join(cached, String(src).split('?')[0]!.split('/').at(-1)!);
        const size = get(a, 'fileSize');
        files.push(isFileSize(local) ?? (pyIsInt(size) ? pyIntValue(size) : null));
      }
      yield { network: nets.get(room)!, ts, body: utf8(String(get(msg, 'text') || '')), raw: utf8(message), media: files };
    }
  } finally {
    b.close();
  }
}
const isFileSize = (path: string) => {
  try {
    const s = statSync(path);
    return s.isFile() ? s.size : null;
  } catch {
    return null;
  }
};

/** What the phone sent at pairing (3 months, or a year with a full sync); the bridge deletes it once bridged. */
export function* fromWhatsapp(db: string): Generator<Item> {
  const c = ro(db, true);
  try {
    const rows = c.query('SELECT timestamp, typeof(timestamp), length(data) AS n FROM whatsapp_history_sync_message');
    for (const [raw, kind, n] of arrayRows<[unknown, string, unknown]>(rows)) {
      // ts * 1000 as Python: an int exactly, a float as a float; None or text fails in summarize
      if (raw === null) throw new TypeError("unsupported operand type(s) for *: 'NoneType' and 'int'"); // ts * 1000
      const ts = kind === 'real' ? new PyFloat(Number(raw) * 1000) : kind === 'integer' ? (raw as bigint) * 1000n : raw;
      yield { network: 'whatsapp', ts, body: null, raw: n === null ? null : Number(n), media: null };
    }
  } finally {
    c.close();
  }
}

/** What the archive takes now, to hold the estimate against: media files are stored once however many messages share
 *  them, and the homeserver's own media (media/matrix) belong to no archived message. */
export function onDisk(db: string) {
  const tree = (path: string): number => {
    if (!existsSync(path) || !statSync(path).isDirectory()) return 0;
    let n = 0;
    for (const e of readdirSync(path, { withFileTypes: true, recursive: true })) if (e.isFile()) n += statSync(join(e.parentPath, e.name)).size;
    return n;
  };
  const wal = `${db}-wal`;
  return { archive_db: statSync(db).size + (existsSync(wal) ? statSync(wal).size : 0), media: tree(join(db, '..', 'media')), thumbs: tree(join(db, '..', 'thumbs')) };
}

// ---------------------------------------------------------------- output

/** f"{x:.1f}": halves to even. */
const fixed1 = (x: number) => {
  const r = pyRound(x, 1);
  return r.toFixed(1);
};
export function human(n: number) {
  for (const [unit, size] of [['GB', 1e9], ['MB', 1e6], ['kB', 1e3]] as const) if (n >= size) return `${fixed1(n / size)} ${unit}`.replace('.', ',');
  return `${n} B`;
}

const LABELS: Record<string, string> = { '30': 'posledných 30 dní', '90': 'posledné 3 mesiace', '365': 'posledný rok', all: 'celá história' };

export function text(result: Record<string, unknown>) {
  const periods = result.periods as Record<string, { total: Totals }>;
  return PERIODS.map(([name]) => {
    const t = periods[name]!.total, exact = t.media_exact.value;
    const guess = exact >= 0.95 ? '' : exact < 0.05 ? ' (prílohy odhadom)' : ` (prílohy z ${pyRound(exact * 100)} % presne)`;
    return `${LABELS[name]}: ${String(t.messages).replace(/\B(?=(\d{3})+(?!\d))/g, ' ')} správ`
      + `, text ${human(Number(t.archive_bytes))}, fotky a súbory ${human(Number(BigInt(t.media_bytes) + BigInt(t.thumb_bytes)))}${guess}`
      + ` → spolu asi ${human(Number(t.total_bytes))}`;
  }).join('\n');
}

/** A refusal the command line prints as it is (SystemExit with a message). */
export class Exit extends Error {}

export type EstimateArgs = { source: string; paths: string[]; db: string; calibrate: boolean; text: boolean; spike: string };

export async function estimate(a: EstimateArgs) {
  const [profiles, overhead] = a.calibrate ? calibrate(a.db) : [PROFILES, OVERHEAD];
  let conn: ImapFlow | null = null;
  let result: Record<string, unknown>;
  try {
    let items: Iterable<Item> | AsyncIterable<Item>;
    if (a.source === 'archive') items = fromArchive(a.db);
    else if (a.source === 'gmail') {
      conn = await gmailConnect(a.spike, a.paths[0]!);
      items = fromGmail(conn as unknown as Mailbox);
    } else if (a.source === 'messenger') items = fromMessenger(a.paths);
    else if (a.source === 'instagram') items = fromInstagram(a.paths);
    else if (a.source === 'beeper') items = fromBeeper(a.paths[0]!);
    else items = fromWhatsapp(join(a.spike, 'whatsapp', 'bridge.db'));
    const all: Item[] = [];
    for await (const it of items) all.push(it);
    result = summarize(all, null, profiles, overhead);
    if (a.source === 'archive') result.disk = onDisk(a.db);
  } finally {
    if (conn) await conn.logout().catch(() => {});
  }
  if (!a.text) return pyDumps(result, 1);
  const lines = [text(result)];
  if (result.disk) lines.push(`dnes na disku: ${Object.entries(result.disk as Record<string, number>).map(([k, v]) => `${k} ${human(v)}`).join(', ')}`);
  return lines.join('\n');
}
