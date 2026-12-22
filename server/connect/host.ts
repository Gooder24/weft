// The connector host: reads new mail from the archive (read-only) and takes what Karchi's phone sends, lets each
// switched-on connector make items of it, and posts them into one Matrix room per thread through the appservice. Its own state (where each connector
// is in the archive, rooms, ghosts, what was posted, the switches) is one SQLite file. A mail a connector took goes to
// Trash in its mailbox when Karchi lets that connector (`trashes`): the bridges move it (Gmail IMAP, Outlook Graph),
// never expunge it, and the archive keeps its copy.
import { Database } from 'bun:sqlite';
import { flatten } from './mail.ts';
import { Matrix, MatrixError } from './matrix.ts';
import { key as phoneKey, parse as phoneItem, same, SOCIAL_NETS } from './connectors/phone.ts';
import { MARK, Outbox } from './outbox.ts';
import { Answers, INVITE, REPLY, type Sent, type Target } from './answer.ts';
import type { Connector, Item, Mail, PhoneItem } from './types.ts';
import { publicGet, publicPost } from '../lib/public-net.ts';
import { addrOf, offer, OPTOUT_GRACE, OPTOUT_PER_ROUND, OPTOUT_STUCK, OPTOUT_TRIES, SENDERS, unwanted, type Offer, type Optout, type OptState } from './unsubscribe.ts';
import { FORWARD, forwardFits, forwards } from '../../app/src/mail-forward.ts';
import { isToken, TOKEN_KEEP } from './token-mail.ts';
import { fold, lateBy, lateNotice, TRACK, type TrackState } from './track.ts';

const DAY = 86_400_000;
export const BACK = 30 * DAY; // how far back a connector looks the first time (and after being off), unless it says `back`
const MAX_FILE = 25 * 1024 * 1024;
const SEEN = DAY; // an item older than this when it comes is posted read: it is history, not news
const WEFT_SEEN = 'sk.karchi.edupage.seen'; // „seen up to“ per room that `weft chats` reads; Weft's inbox counts by receipt
/** Bumped when the rules read shipments differently: the connectors that track read their BACK again from scratch
 *  (what was posted is not posted again), so every chat's state is folded anew. */
const TRACKS = '1';
/** Room state: who a chat is with (types.ts Profile), at the top of the chat in Weft. */
export const PROFILE = 'sk.karchi.connect.profile';

type Row = { rowid: number; id: string; chat: string; ts: number; sender: string; body: string };

/** How many of a sender's newest mails unsubOffer asks a bridge about before it gives up. */
const UNSUB_TRIES = 5;
const GONE = 'Ich maily už v schránke nie sú, takže sa nedá zistiť, ako sa odhlásiť.';
const NO_MAIL = 'Od tejto adresy tu nie je mail, z ktorého by sa dalo zistiť, ako sa odhlásiť.';
/** The old mail of how many senders one round looks up: each is a pass over the whole archive. */
const PAST_PER_ROUND = 5;
/** Subjects of papers worth keeping: a Nechcem sender's old ones stay in the mailbox. */
const PAPERS = /fakt[uú]r|invoice|receipt|objedn[aá]v|\border\b|[uú][cč]ten|letenk|vstupenk|\btickets?\b|zmluv|contract|potvrdenie o (?:platbe|zaplaten)|\bpayment\b/i;
/** The account data „Maily“ keeps its settings in; `tokens: false` leaves mails with a code in the mailbox. */
const MAIL_PREFS = 'sk.karchi.mail';
/** Forwarding: how far back a round looks (an outage), how many mails a rule sends in a day, tries of one mail. */
const FORWARD_BACK = 2 * DAY;
const FORWARD_A_DAY = 50;
const FORWARD_TRIES = 3;
type Unsubscribed = { how: Offer['how']; sent: boolean; url?: string; error?: string; group?: string; site?: string };

export class Host {
  readonly db: Database;
  readonly archive: Database;
  readonly outbox: Outbox;
  readonly answers: Answers;
  private revising = new Set<string>(); // connectors reading their `back` again for a new `rev` (pass, post)
  private busy: Promise<number> | null = null;
  private line: Promise<unknown> = Promise.resolve(); // mail and the phone post one at a time: a new thread gets one room

  constructor(readonly opts: {
    archive: string; state: string; matrix: Matrix; connectors: Connector[]; now?: () => number;
    bridges?: { gmail: string; outlook: string }; // the provisioning roots that take `POST …/trash {ids}`
    post?: typeof publicPost; // the one-click unsubscribe's POST (tests give a fake)
    get?: typeof publicGet; // an item's file (tests give a fake)
  }) {
    this.db = new Database(opts.state, { create: true, strict: true });
    this.db.exec(`PRAGMA journal_mode = WAL;
      CREATE TABLE IF NOT EXISTS cursors (connector TEXT PRIMARY KEY, rowid INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS switches (connector TEXT PRIMARY KEY, active INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS rooms (connector TEXT NOT NULL, thread TEXT NOT NULL, room TEXT NOT NULL, PRIMARY KEY (connector, thread));
      CREATE TABLE IF NOT EXISTS ghosts (mxid TEXT PRIMARY KEY, name TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS members (room TEXT NOT NULL, mxid TEXT NOT NULL, PRIMARY KEY (room, mxid));
      CREATE TABLE IF NOT EXISTS posted (key TEXT PRIMARY KEY, connector TEXT NOT NULL, room TEXT NOT NULL, event TEXT NOT NULL, ts INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS unseen (room TEXT PRIMARY KEY, ts INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS trashing (connector TEXT PRIMARY KEY, active INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS trash (mail TEXT PRIMARY KEY, connector TEXT NOT NULL, ts INTEGER NOT NULL, done INTEGER NOT NULL DEFAULT 0);
      CREATE TABLE IF NOT EXISTS kv (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS tracks (connector TEXT NOT NULL, thread TEXT NOT NULL, state TEXT NOT NULL, PRIMARY KEY (connector, thread));
      CREATE TABLE IF NOT EXISTS links (connector TEXT NOT NULL, ref TEXT NOT NULL, thread TEXT NOT NULL, PRIMARY KEY (connector, ref, thread));
      CREATE TABLE IF NOT EXISTS profiles (connector TEXT NOT NULL, thread TEXT NOT NULL, state TEXT NOT NULL, PRIMARY KEY (connector, thread));
      CREATE TABLE IF NOT EXISTS optout (addr TEXT PRIMARY KEY, state TEXT NOT NULL, how TEXT NOT NULL, site TEXT NOT NULL, url TEXT NOT NULL,
        grp TEXT NOT NULL, error TEXT NOT NULL, at INTEGER NOT NULL, tries INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS forwarded (rule TEXT NOT NULL, mail TEXT NOT NULL, state TEXT NOT NULL, error TEXT NOT NULL, at INTEGER NOT NULL, tries INTEGER NOT NULL, PRIMARY KEY (rule, mail));`);
    // The phone an item came from: an answer to it goes back through the same phone (outbox.ts).
    if (!this.db.query<{ name: string }, []>('PRAGMA table_info(posted)').all().some((c) => c.name === 'device')) this.db.exec('ALTER TABLE posted ADD COLUMN device TEXT');
    // The picture a ghost wears, by its hash: a phone's notification shows the person's (outbox, SOCIAL).
    if (!this.db.query<{ name: string }, []>('PRAGMA table_info(ghosts)').all().some((c) => c.name === 'avatar')) this.db.exec('ALTER TABLE ghosts ADD COLUMN avatar TEXT');
    this.archive = new Database(opts.archive, { readonly: true, strict: true });
    this.outbox = new Outbox(this.db, opts.matrix, () => this.now());
    this.answers = new Answers(this.db, opts.matrix, () => this.now(), (to, text) => this.answerMail(to, text),
      new Set(opts.connectors.filter((c) => c.answers).map((c) => c.id)));
  }

  /** Sends Karchi's answer as a mail: to the Reply-To of the mail it answers, from the account that mail came to, into
   *  its thread. The Gmail bridge reads the header (read-only) and sends through Gmail's SMTP, so it stays in Sent. */
  private async answerMail(to: Target, text: string): Promise<Sent> {
    const root = this.opts.bridges?.gmail;
    if (!root || !to.mail.startsWith('gmail:')) return { ok: false, error: 'Odpovedať sa dá len na mail, ktorý prišiel do Gmailu.' };
    // trash: also a mail moved to Trash meanwhile (by hand, or Nechcem on the platform's address in Maily)
    const head = await this.ownerPost(`${root}/unsubscribe/headers`, { id: to.mail, trash: true });
    if (!head) return { ok: false, error: 'Gmail teraz neodpovedá, správa neodišla. Skús to o chvíľu.' };
    if (head.status === 404) return { ok: false, error: 'Mail, na ktorý by správa odpovedala, už v Gmaile nie je ani v Koši. Napíš na ich stránke.' };
    const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
    if (head.status !== 200) return { ok: false, error: str(head.data.error) || 'Most hlavičku mailu neprečítal, správa neodišla.' };
    const replyTo = str(head.data.reply_to);
    if (!replyTo.includes('@') || /no-?reply@/i.test(replyTo)) return { ok: false, error: 'Ich mail nemá adresu, na ktorú sa dá odpovedať. Napíš na ich stránke.' };
    const subject = /^re:/i.test(to.subject) ? to.subject : `Re: ${to.subject}`;
    const res = await this.ownerPost(`${root}/send/${q(str(head.data.login))}`, { to: replyTo, subject, text, reply: `archive:${to.chat}` });
    if (!res) return { ok: false, unsure: true, error: 'Gmail neodpovedal.' };
    if (res.status === 200) return { ok: true };
    return { ok: false, error: str(res.data.error) || 'Mail neodišiel.' };
  }

  now() {
    return (this.opts.now ?? Date.now)();
  }

  isOn(id: string) {
    const row = this.db.query<{ active: number }, [string]>('SELECT active FROM switches WHERE connector = ?').get(id);
    return row ? row.active === 1 : true; // a connector reads only mail already here: on unless Karchi turns it off
  }

  /** Off stops new items at once; on again catches up on the last BACK as on the first start (nothing comes twice). */
  setOn(id: string, active: boolean) {
    if (!this.opts.connectors.some((c) => c.id === id)) return false;
    this.db.query('INSERT INTO switches VALUES (?, ?) ON CONFLICT (connector) DO UPDATE SET active = excluded.active').run(id, active ? 1 : 0);
    if (!active) this.db.query('DELETE FROM cursors WHERE connector = ?').run(id);
    return true;
  }

  trashes(id: string) {
    const c = this.opts.connectors.find((x) => x.id === id);
    if (!c?.mail) return false;
    const row = this.db.query<{ active: number }, [string]>('SELECT active FROM trashing WHERE connector = ?').get(id);
    return row ? row.active === 1 : c.trash === true;
  }

  /** On: from now each mail it takes, and the ones it already took, go to Trash. Off: what has not gone yet stays. */
  setTrash(id: string, active: boolean) {
    if (!this.opts.connectors.some((c) => c.id === id && c.mail)) return false;
    this.db.query('INSERT INTO trashing VALUES (?, ?) ON CONFLICT (connector) DO UPDATE SET active = excluded.active').run(id, active ? 1 : 0);
    if (!active) this.db.query('DELETE FROM trash WHERE connector = ? AND done = 0').run(id);
    else {
      const add = this.db.query('INSERT OR IGNORE INTO trash (mail, connector, ts) VALUES (?, ?, ?)');
      for (const { key, ts } of this.db.query<{ key: string; ts: number }, [string]>('SELECT key, ts FROM posted WHERE connector = ?').all(id)) {
        const mail = key.slice(id.length + 1).replace(/:\d+$/, '');
        if (TRASHABLE.test(mail)) add.run(mail, id, ts);
      }
    }
    return true;
  }

  status() {
    return this.opts.connectors.map((c) => {
      const n = this.db.query<{ chats: number }, [string]>('SELECT COUNT(*) AS chats FROM rooms WHERE connector = ?').get(c.id);
      const p = this.db.query<{ items: number; last: number | null }, [string]>('SELECT COUNT(*) AS items, MAX(ts) AS last FROM posted WHERE connector = ?').get(c.id);
      const t = this.db.query<{ trashed: number }, [string]>('SELECT COUNT(*) AS trashed FROM trash WHERE connector = ? AND done = 1').get(c.id);
      return {
        id: c.id, name: c.name, on: this.isOn(c.id), chats: n?.chats ?? 0, items: p?.items ?? 0, last: p?.last ?? null,
        ...(c.mail ? { trash: this.trashes(c.id), trashed: t?.trashed ?? 0 } : {}),
      };
    });
  }

  /** Asks the bridges to move the waiting mails to Trash (each mail once; what a bridge no longer finds counts as gone).
   *  A mail with a file or a picture of its own (a ticket, an invoice) stays in the mailbox: done = 2. A bridge that is away keeps them for the
   *  next call. Returns how many went. */
  async emptyTrash() {
    const bridges = this.opts.bridges;
    if (!bridges) return 0;
    let moved = 0;
    const hasFile = this.archive.query('SELECT 1 FROM message_media WHERE message = ? LIMIT 1');
    // A connector's mail with a file stays; an unsubscribed sender's goes whole (`unsub:<address>`).
    const unsub = this.db.query<{ one: number }, [string]>("SELECT 1 AS one FROM trash WHERE mail = ? AND connector LIKE 'unsub:%'");
    const keep = this.db.query('UPDATE trash SET done = 2 WHERE mail = ?');
    for (const [net, root] of Object.entries(bridges)) {
      const ids = this.db.query<{ mail: string }, [string, number]>("SELECT mail FROM trash WHERE done = 0 AND mail LIKE ? AND (connector <> 'codes' OR ts < ?) ORDER BY ts LIMIT 100").all(`${net}:%`, this.now() - TOKEN_KEEP)
        .map((r) => r.mail).filter((id) => unsub.get(id) || !(hasFile.get(id) && keep.run(id)));
      if (!ids.length) continue;
      const res = await this.ownerFetch(`${root}/trash`, { ids });
      if (!res) continue;
      const done = this.db.query('UPDATE trash SET done = 1 WHERE mail = ?');
      for (const id of [...(res.trashed ?? []), ...(res.missing ?? [])]) if (typeof id === 'string') done.run(id);
      moved += res.trashed?.length ?? 0;
    }
    return moved;
  }

  /** A POST to a bridge's provisioning API as Karchi, which is the only one they serve: with a token of his own device
   *  „Weft: konektory“ (an appservice login through the double puppet), kept in `kv` and made again when refused. */
  private async ownerFetch(url: string, body: unknown): Promise<{ trashed?: unknown[]; missing?: unknown[] } | null> {
    const res = await this.ownerPost(url, body);
    if (res && res.status !== 200) console.log(`trash: ${url}: ${res.status}`);
    return res?.status === 200 ? res.data : null;
  }

  /** ownerFetch's call with the bridge's answer whatever its status; null when the bridge is away. */
  private async ownerPost(url: string, body: unknown): Promise<{ status: number; data: Record<string, unknown> } | null> {
    for (const fresh of [false, true]) {
      const token = await this.ownerToken(fresh);
      const res = await fetch(url, {
        method: 'POST', body: JSON.stringify(body), signal: AbortSignal.timeout(120_000),
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      }).catch((err) => { console.log(`bridge: ${url}: ${err instanceof Error ? err.name : err}`); return null; });
      if (!res) return null;
      if ((res.status === 401 || res.status === 403) && !fresh) continue;
      const data: Record<string, unknown> = await res.json().catch(() => ({}));
      return { status: res.status, data };
    }
    return null;
  }

  /** How the sender `addr` offers unsubscribing, read from the headers of its newest mails a bridge still has (nothing
   *  is sent): a mail gone from the mailbox (deleted there, so the bridge answers 404) or one without the header gives
   *  way to the next older, up to UNSUB_TRIES. An error is a sentence for Karchi. */
  async unsubOffer(addr: string): Promise<{ offer: Offer; net: string; login: string } | { error: string }> {
    const bridges = this.opts.bridges;
    const want = addr.trim().toLowerCase();
    const gone = this.archive.query("SELECT 1 FROM sqlite_master WHERE name = 'mail_gone'").get() ? '(m.id IN (SELECT id FROM mail_gone))' : '0';
    // NOT INDEXED: one pass over the table. Through messages_ts SQLite would walk every message by time for a
    // sender with fewer than 50 mails, which most have (twice as slow).
    const rows = this.archive.query<{ id: string; sender: string; network: string; gone: number }, [string]>(`SELECT m.id AS id, m.sender AS sender, c.network AS network,
      ${gone} AS gone FROM messages m NOT INDEXED JOIN chats c ON c.id = m.chat WHERE c.network IN ('gmail', 'outlook') AND m.me = 0 AND instr(lower(m.sender), ?) > 0
      ORDER BY m.ts DESC LIMIT 50`).all(want);
    const theirs = rows.filter((r) => addrOf(r.sender) === want && TRASHABLE.test(r.id));
    const mails = theirs.filter((r) => !r.gone).slice(0, UNSUB_TRIES);
    if (!mails.length) return { error: theirs.length ? GONE : NO_MAIL };
    const str = (v: unknown) => (typeof v === 'string' ? v : '');
    let none: { offer: Offer; net: string; login: string } | null = null;
    let error = '';
    for (const mail of mails) {
      const root = bridges?.[mail.network as keyof typeof bridges];
      if (!root) { error ||= 'Most tohto účtu tu nie je.'; continue; }
      const res = await this.ownerPost(`${root}/unsubscribe/headers`, { id: mail.id });
      if (!res) return none ?? { error: 'Most teraz neodpovedá, skús to o chvíľu.' };
      if (res.status === 404) { error ||= GONE; continue; }
      if (res.status !== 200) return none ?? { error: typeof res.data.error === 'string' && res.data.error ? res.data.error : 'Most hlavičku mailu neprečítal.' };
      const got = { offer: offer(str(res.data.unsubscribe), str(res.data.post)), net: mail.network, login: str(res.data.login) };
      if (got.offer.how !== 'none') return got;
      none ??= got;
    }
    return none ?? { error };
  }

  /** Unsubscribes from `addr` the way it offers: a one-click POST (public addresses only, no redirect), a mail from the
   *  same account through the bridge, or the page's address for the browser. `sent` says a request went out. A
   *  discussion list (`group`) is left only when `leave` says Karchi asked for it („Odísť zo skupiny“); by itself the
   *  host never ends the mail of the list's other people. What became of it is kept in `optout`. */
  async unsubscribe(addr: string, leave = true): Promise<Unsubscribed> {
    // Once sent, or on its way (two presses, two windows, a round meanwhile): nothing goes again.
    const was = this.optout(addr);
    if (was?.state === 'sent') return { how: was.how as Offer['how'], sent: true, site: was.site, ...(was.group ? { group: was.group } : {}) };
    if (was?.state === 'going' || this.going.has(addr)) return { how: (was?.how || 'none') as Offer['how'], sent: false, error: 'Žiadosť práve odchádza.' };
    this.going.add(addr);
    try {
      const done = await this.unsubscribeOnce(addr, leave);
      this.noteOptout(addr, done);
      return done;
    } finally {
      this.going.delete(addr);
    }
  }

  private async unsubscribeOnce(addr: string, leave: boolean): Promise<Unsubscribed> {
    const got = await this.unsubOffer(addr);
    if ('error' in got) return { how: 'none', sent: false, error: got.error };
    const o = got.offer;
    const site = o.how === 'click' || o.how === 'web' ? new URL(o.url).hostname : o.how === 'mail' ? o.to.slice(o.to.lastIndexOf('@') + 1) : '';
    const tag = { site, ...(o.group ? { group: o.group } : {}) };
    if (o.group && !leave) return { how: o.how, sent: false, ...tag, ...(o.how === 'click' || o.how === 'web' ? { url: o.url } : {}) };
    // Kept before it leaves: a restart before its answer is noted must not send it again.
    if (o.how === 'click' || o.how === 'mail') this.noteGoing(addr, o.how, site, tag.group ?? '');
    if (o.how === 'click') {
      const res = await (this.opts.post ?? publicPost)(o.url, 'List-Unsubscribe=One-Click', { headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': 'Weft' }, timeoutMs: 20_000 })
        .catch((err: unknown) => ({ status: 0, error: err instanceof Error ? err.message : String(err) }));
      console.log(`unsubscribe: one click answered ${res.status}`);
      // A 2xx is done. RFC 8058 forbids the sender a redirect, yet Substack answers 302 to its confirmation page
      // („…?unsubscribed_from=all“) once it unsubscribed: a redirect says the sender took it too. An error or no
      // answer leaves the page for the browser.
      if (res.status >= 200 && res.status < 400) return { how: 'click', sent: true, ...tag };
      return { how: 'web', sent: false, url: o.url, error: 'Odhlásenie jedným klikom neprešlo, dokonči ho na ich stránke.', ...tag };
    }
    if (o.how === 'mail') {
      const root = this.opts.bridges?.[got.net as 'gmail' | 'outlook'];
      const res = root && got.login ? await this.ownerPost(`${root}/send/${q(got.login)}`, { to: o.to, subject: o.subject, text: o.text }) : null;
      console.log(`unsubscribe: mail ${res?.status ?? 'not sent'}`);
      if (res?.status === 200) return { how: 'mail', sent: true, ...tag };
      return { how: 'mail', sent: false, error: typeof res?.data.error === 'string' && res.data.error ? res.data.error : 'Mail s odhlásením neodišiel.', ...tag };
    }
    if (o.how === 'web') return { how: 'web', sent: false, url: o.url, ...tag };
    return { how: 'none', sent: false, ...tag };
  }

  private readonly going = new Set<string>(); // unsubscribing now, in this process

  private noteGoing(addr: string, how: string, site: string, group: string) {
    const was = this.optout(addr);
    this.db.query(`INSERT INTO optout VALUES (?, 'going', ?, ?, '', ?, '', ?, ?) ON CONFLICT (addr) DO UPDATE SET state = 'going', how = excluded.how,
      site = excluded.site, grp = excluded.grp, error = '', at = excluded.at`).run(addr, how, site, group, this.now(), was?.tries ?? 0);
  }

  /** Keeps what became of unsubscribing from `addr`: once sent it stays sent (a later failure, say Karchi leaving a
   *  group that already let him go, does not undo it). */
  private noteOptout(addr: string, d: Unsubscribed) {
    const was = this.optout(addr);
    if (was?.state === 'sent' && !d.sent) return;
    const state: OptState = d.sent ? 'sent' : d.group ? 'group' : d.how === 'web' ? 'web'
      : d.error && d.error !== GONE && d.error !== NO_MAIL ? 'failed' : 'none';
    const tries = state === 'failed' ? (was?.state === 'failed' || was?.state === 'going' ? was.tries : 0) + 1 : 0;
    this.db.query(`INSERT INTO optout VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (addr) DO UPDATE SET state = excluded.state, how = excluded.how,
      site = excluded.site, url = excluded.url, grp = excluded.grp, error = excluded.error, at = excluded.at, tries = excluded.tries`)
      .run(addr, state, d.how, d.site ?? '', d.url ?? '', d.group ?? '', d.error ?? '', this.now(), tries);
  }

  private optout(addr: string) {
    const r = this.db.query<{ state: OptState; how: string; site: string; url: string; grp: string; error: string; at: number; tries: number }, [string]>('SELECT * FROM optout WHERE addr = ?').get(addr);
    return r ? { state: r.state, how: r.how, site: r.site, url: r.url, group: r.grp, error: r.error, at: r.at, tries: r.tries } satisfies Optout : null;
  }

  /** A mail of `addr` newer than `after` (not deleted in its mailbox meanwhile): one to read the headers from again. */
  private newerMail(addr: string, after: number) {
    const gone = this.archive.query("SELECT 1 FROM sqlite_master WHERE name = 'mail_gone'").get() ? 'AND m.id NOT IN (SELECT id FROM mail_gone)' : '';
    return this.archive.query<{ sender: string }, [string, number]>(`SELECT m.sender AS sender FROM messages m JOIN chats c ON c.id = m.chat
      WHERE c.network IN ('gmail', 'outlook') AND m.me = 0 AND instr(lower(m.sender), ?) > 0 AND m.ts > ? ${gone}`).all(addr, after).some((r) => addrOf(r.sender) === addr);
  }

  /** Whether unsubscribing from `addr` is still to be tried: never tried, on its way, failed with tries left, or its
   *  mail was gone from the mailbox and a newer one came since. Its mail waits for Trash until then, as the headers
   *  are read from a mail still in the mailbox. */
  private optoutDue(addr: string) {
    const was = this.optout(addr);
    if (!was || was.state === 'going') return true;
    if (was.state === 'failed') return was.tries < OPTOUT_TRIES;
    return was.state === 'none' && (was.error === GONE || was.error === NO_MAIL) && this.newerMail(addr, was.at);
  }

  /** Karchi's Nechcem, as account data (read as him); {} when he never decided. */
  senderRules() {
    return this.ownerData(SENDERS);
  }

  private async ownerData(key: string): Promise<unknown> {
    const m = this.opts.matrix;
    return m.call('GET', `/user/${q(m.admin)}/account_data/${key}`, undefined, { user: m.admin }).catch((err) => {
      if (err instanceof MatrixError && err.status === 404) return {};
      throw err;
    });
  }

  /** Nechcem unsubscribes: every address Karchi does not want, OPTOUT_GRACE after his word (Chcem meanwhile sends
   *  nothing), is unsubscribed the way it offers, at most OPTOUT_PER_ROUND a round; a discussion list or a page only is
   *  noted, never acted on; one that failed is tried again 10, then 20 minutes later. A Zrušiť odber of the older window is noted as it went, never sent again. Returns how many
   *  senders it tried. */
  async optoutRound(rules?: unknown) {
    const subs = unwanted(rules ?? (await this.senderRules()));
    // The grace is judged against when the rules were read, never later in a slow round: a Chcem saved within it is
    // in what was read, or the word was not yet two minutes old then.
    const read = this.now();
    // On its way when the host stopped: whether it left is unknown, so it is never sent again.
    this.db.query(`UPDATE optout SET state = 'failed', tries = ?, error = 'Nevedno, či žiadosť odišla: služba sa medzitým reštartovala.'
      WHERE state = 'going' AND at < ?`).run(OPTOUT_TRIES, read - OPTOUT_STUCK);
    let tried = 0;
    for (const [addr, { since, how }] of subs) {
      if (tried >= OPTOUT_PER_ROUND) break;
      const was = this.optout(addr);
      if (was?.state === 'going' || (was && !this.optoutDue(addr))) continue;
      if (was?.state === 'failed' && read - was.at < was.tries * 10 * 60_000) continue;
      if (how && !was) {
        this.noteOptout(addr, how === 'click' || how === 'mail' ? { how, sent: true } : { how: how === 'web' ? 'web' : 'none', sent: false });
        continue;
      }
      if (read - since < OPTOUT_GRACE) continue;
      tried++;
      const d = await this.unsubscribe(addr, false);
      console.log(`nechcem: ${d.sent ? `${d.how} sent` : d.group ? 'a group, only Trash' : d.how === 'web' ? 'a page only, only Trash' : d.error ? 'not sent' : 'nothing offered, only Trash'}`);
    }
    return tried;
  }

  /** Every unwanted sender's mail waits for Trash (`unsub:<address>`), what came after Karchi's Nechcem and, once,
   *  what came before (trashPast), as soon as unsubscribing from it was tried (optoutDue); a sender he wants again stops it, what has not gone yet stays. Account data is read as Karchi; returns how many were added. */
  async unsubRound(rules?: unknown) {
    const subs = unwanted(rules ?? (await this.senderRules()));
    for (const { connector } of this.db.query<{ connector: string }, []>("SELECT DISTINCT connector FROM trash WHERE connector LIKE 'unsub:%' AND done = 0").all()) {
      if (!subs.has(connector.slice('unsub:'.length))) this.db.query('DELETE FROM trash WHERE connector = ? AND done = 0').run(connector);
    }
    const rows = this.archive.query<{ id: string; sender: string; ts: number }, [string, number]>(`SELECT m.id AS id, m.sender AS sender, m.ts AS ts
      FROM messages m JOIN chats c ON c.id = m.chat WHERE c.network IN ('gmail', 'outlook') AND m.me = 0 AND instr(lower(m.sender), ?) > 0 AND m.ts > ?`);
    const add = this.db.query('INSERT OR IGNORE INTO trash (mail, connector, ts) VALUES (?, ?, ?)');
    let added = 0;
    let looked = 0;
    for (const [addr, { at, how, since }] of subs) {
      // Its mail stays in the mailbox until the headers were read from it (the older window's word was done then).
      if (!how && this.optoutDue(addr)) continue;
      if (looked < PAST_PER_ROUND && this.pastDue(addr, since)) {
        looked++;
        added += this.trashPast(addr, at, since);
      }
      for (const r of rows.all(addr, at)) {
        if (addrOf(r.sender) === addr && TRASHABLE.test(r.id)) added += add.run(r.id, `unsub:${addr}`, r.ts).changes;
      }
    }
    return added;
  }

  /** Whether the mail `addr` sent before Karchi's Nechcem is still to go to Trash (Karchi, 2026-12-22: „vymazávať
   *  automaticky tie predošlé emaily čo som ich unsubscribe“): once for each word, and never of someone who writes
   *  through a discussion list, as nobody was unsubscribed there. */
  private pastDue(addr: string, since: number) {
    const state = this.optout(addr)?.state;
    return !!state && state !== 'group' && !this.optout(addr)?.group && this.kv(`past:${addr}`) !== String(since);
  }

  /** The sender's old mail waits for Trash too, except what may be worth keeping: a file, an order, an invoice. */
  private trashPast(addr: string, at: number, since: number) {
    // NOT INDEXED: one pass over the table, as in unsubOffer.
    const rows = this.archive.query<{ id: string; sender: string; ts: number; head: string }, [string, number]>(`SELECT m.id AS id, m.sender AS sender, m.ts AS ts, substr(m.body, 1, 300) AS head
      FROM messages m NOT INDEXED JOIN chats c ON c.id = m.chat WHERE c.network IN ('gmail', 'outlook') AND m.me = 0 AND instr(lower(m.sender), ?) > 0 AND m.ts <= ?
      AND NOT EXISTS (SELECT 1 FROM message_media x WHERE x.message = m.id) ${this.notGone()}`).all(addr, at);
    const add = this.db.query('INSERT OR IGNORE INTO trash (mail, connector, ts) VALUES (?, ?, ?)');
    let added = 0;
    this.db.transaction(() => {
      for (const r of rows) {
        if (addrOf(r.sender) === addr && TRASHABLE.test(r.id) && !PAPERS.test(flatten(r.head).subject)) added += add.run(r.id, `unsub:${addr}`, r.ts).changes;
      }
      this.setKv(`past:${addr}`, String(since));
    })();
    return added;
  }

  private notGone() {
    return this.archive.query("SELECT 1 FROM sqlite_master WHERE name = 'mail_gone'").get() ? 'AND m.id NOT IN (SELECT id FROM mail_gone)' : '';
  }

  private kv(key: string) {
    return this.db.query<{ value: string }, [string]>('SELECT value FROM kv WHERE key = ?').get(key)?.value;
  }

  private setKv(key: string, value: string) {
    this.db.query('INSERT INTO kv VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value').run(key, value);
  }

  /** Mails that only carried a sign-in token (token-mail.ts) wait for Trash, old ones too; emptyTrash takes each
   *  TOKEN_KEEP after it came. Switched off (Settings → Maily), what waits stays. Returns how many were added. */
  async tokenRound(prefs?: unknown) {
    const p = (prefs ?? (await this.ownerData(MAIL_PREFS))) as { tokens?: unknown } | null;
    if (p?.tokens === false) {
      this.db.query("DELETE FROM trash WHERE connector = 'codes' AND done = 0").run();
      return 0;
    }
    const rows = this.archive.query<{ rowid: number; id: string; ts: number; body: string; network: string; me: number; files: number }, [number]>(`SELECT m.rowid AS rowid, m.id AS id, m.ts AS ts,
      substr(m.body, 1, 8000) AS body, c.network AS network, m.me AS me, EXISTS (SELECT 1 FROM message_media x WHERE x.message = m.id) AS files
      FROM messages m JOIN chats c ON c.id = m.chat WHERE m.rowid > ? AND c.network IN ('gmail', 'outlook') ${this.notGone()} ORDER BY m.rowid LIMIT 2000`);
    const add = this.db.query("INSERT OR IGNORE INTO trash (mail, connector, ts) VALUES (?, 'codes', ?)");
    let added = 0;
    for (;;) {
      const page = rows.all(Number(this.kv('tokens') ?? 0));
      if (!page.length) return added;
      this.db.transaction(() => {
        for (const r of page) if (!r.me && TRASHABLE.test(r.id) && isToken(r.body, r.files === 1)) added += add.run(r.id, r.ts).changes;
        this.setKv('tokens', String(page.at(-1)!.rowid));
      })();
      await Bun.sleep(0); // the phone and Weft are answered between the pages of a first pass
    }
  }

  /** Forwards the mail Karchi's rules name (app/src/mail-forward.ts), each once for each rule: the bridge of the
   *  account it came to sends it on whole. Never a sign-in token, never his own account's mail (two accounts that
   *  forward to each other would go round). Noted before it leaves, so a restart never sends one twice; what surely
   *  did not go is tried again, what may have gone is not. Returns how many went. */
  async forwardRound(raw?: unknown) {
    const rules = forwards(raw ?? (await this.ownerData(FORWARD)));
    this.db.query("UPDATE forwarded SET state = 'unknown', error = 'Služba sa medzitým reštartovala, nevedno, či mail odišiel.' WHERE state = 'going'").run();
    if (!rules.length || !this.opts.bridges) return 0;
    const own = new Set(this.archive.query<{ a: string }, []>("SELECT DISTINCT lower(substr(title, 1, instr(title, ' · ') - 1)) AS a FROM chats WHERE network IN ('gmail', 'outlook') AND instr(title, ' · ') > 1").all().map((r) => r.a));
    const now = this.now();
    const mails = this.archive.query<{ id: string; sender: string; network: string; body: string; files: number }, [number, string]>(`SELECT m.id AS id, m.sender AS sender, c.network AS network,
      substr(m.body, 1, 8000) AS body, EXISTS (SELECT 1 FROM message_media x WHERE x.message = m.id) AS files FROM messages m JOIN chats c ON c.id = m.chat
      WHERE m.ts > ? AND c.network IN ('gmail', 'outlook') AND m.me = 0 AND instr(lower(m.sender), ?) > 0 ORDER BY m.ts`);
    const was = this.db.query<{ state: string; at: number; tries: number }, [string, string]>('SELECT state, at, tries FROM forwarded WHERE rule = ? AND mail = ?');
    const note = this.db.query(`INSERT INTO forwarded VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT (rule, mail) DO UPDATE SET state = excluded.state, error = excluded.error, at = excluded.at, tries = excluded.tries`);
    const today = this.db.query<{ n: number }, [string, number]>("SELECT COUNT(*) AS n FROM forwarded WHERE rule = ? AND at > ? AND state IN ('sent', 'unknown')");
    let sent = 0;
    for (const [id, rule] of rules) {
      for (const m of mails.all(Math.max(rule.since, now - FORWARD_BACK), rule.from)) {
        const addr = addrOf(m.sender);
        if (own.has(addr) || !TRASHABLE.test(m.id) || !forwardFits(rule, addr, flatten(m.body.slice(0, 1000)).subject) || isToken(m.body, m.files === 1)) continue;
        const old = was.get(id, m.id);
        if (old && (old.state !== 'retry' || now - old.at < old.tries * 10 * 60_000)) continue;
        if (today.get(id, now - DAY)!.n >= FORWARD_A_DAY) break;
        const tries = (old?.tries ?? 0) + 1;
        note.run(id, m.id, 'going', '', now, tries);
        const res = await this.ownerPost(`${this.opts.bridges[m.network as 'gmail' | 'outlook']}/forward`, { id: m.id, to: rule.to.join(', ') })
          .catch((err: unknown) => ({ status: 503, data: { error: err instanceof Error ? err.message : String(err) } })); // no token of his: nothing was asked
        const error = typeof res?.data.error === 'string' ? res.data.error.slice(0, 300) : '';
        const state = !res || (res.data as { errcode?: unknown }).errcode === 'SK.KARCHI.MAYBE_SENT' ? 'unknown' : res.status === 200 ? 'sent' : (res.status >= 500 || res.status === 401) && tries < FORWARD_TRIES ? 'retry' : 'failed';
        note.run(id, m.id, state, state === 'sent' ? '' : error || (res ? 'Mail sa nepodarilo preposlať.' : 'Most neodpovedal, nevedno, či mail odišiel.'), now, tries);
        console.log(`forward: ${state}`);
        if (state === 'sent') sent++;
      }
    }
    return sent;
  }

  /** What each forwarding rule did (Settings → Maily): how many mails went, when the last one, and the error of the
   *  newest mail when that one did not go. */
  forwardStatus() {
    const out: Record<string, { sent: number; last: number; error: string }> = {};
    for (const r of this.db.query<{ rule: string; sent: number; last: number | null }, []>("SELECT rule, SUM(state = 'sent') AS sent, MAX(CASE WHEN state = 'sent' THEN at END) AS last FROM forwarded GROUP BY rule").all()) {
      const newest = this.db.query<{ error: string }, [string]>('SELECT error FROM forwarded WHERE rule = ? ORDER BY at DESC, rowid DESC LIMIT 1').get(r.rule);
      out[r.rule] = { sent: r.sent, last: r.last ?? 0, error: newest?.error ?? '' };
    }
    return out;
  }

  /** How many mails with a sign-in token went to Trash. */
  tokenStatus() {
    return this.db.query<{ n: number }, []>("SELECT COUNT(*) AS n FROM trash WHERE connector = 'codes' AND done = 1").get()!.n;
  }

  /** How many mails of each unwanted sender went to Trash (Settings → Maily: „N mailov → kôš“). */
  unsubStatus() {
    const out: Record<string, number> = {};
    for (const r of this.db.query<{ connector: string; n: number }, []>("SELECT connector, COUNT(*) AS n FROM trash WHERE connector LIKE 'unsub:%' AND done = 1 GROUP BY connector").all()) {
      out[r.connector.slice('unsub:'.length)] = r.n;
    }
    return out;
  }

  /** What became of unsubscribing from each sender (Settings → Maily). */
  optoutStatus() {
    const out: Record<string, Optout> = {};
    for (const { addr } of this.db.query<{ addr: string }, []>('SELECT addr FROM optout').all()) out[addr] = this.optout(addr)!;
    return out;
  }

  private async ownerToken(fresh: boolean) {
    const kept = this.db.query<{ value: string }, []>("SELECT value FROM kv WHERE key = 'owner_token'").get()?.value;
    if (kept && !fresh) return kept;
    const token = await this.opts.matrix.login('WEFT_CONNECT', 'Weft: konektory');
    this.db.query("INSERT INTO kv VALUES ('owner_token', ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value").run(token);
    return token;
  }

  /** One pass over new mail for every connector that is on; returns how many items it posted. Never two at once. */
  round() {
    this.busy ??= this.serial(() => this.pass()).finally(() => { this.busy = null; });
    return this.busy;
  }

  private serial<T>(work: () => Promise<T>) {
    const run = this.line.then(work, work);
    this.line = run.catch(() => {});
    return run;
  }

  /** What a phone sent: each item once (`phoneKey`), into its SMS or app chat; returns the ids taken, which the phone
   *  may forget, and how many were new (`counted` hears each at once, so a request that fails halfway still counts
   *  what it posted). An item a switched-off connector does not take is taken too, so the phone stops sending it. */
  phone(device: string, items: PhoneItem[], counted: () => void = () => {}) {
    return this.serial(async () => {
      const taken: string[] = [];
      let posted = 0;
      for (const p of items.toSorted((a, b) => a.ts - b.ts)) {
        const made = phoneItem(p);
        const key = `phone:${phoneKey(p)}`;
        const echo = made && !this.db.query('SELECT 1 FROM posted WHERE key = ?').get(key) ? this.outbox.echo(p, device) : null;
        if (made && echo) {
          // Karchi wrote it in Weft and the phone sent it: his message is already in the chat.
          this.db.query('INSERT INTO posted (key, connector, room, event, ts, device) VALUES (?, ?, ?, ?, ?, ?)').run(key, made[0].id, echo.room, echo.event, p.ts, device);
        } else if (made && this.isOn(made[0].id) && this.now() - p.ts < BACK) {
          await this.post(made[0], key, p.ts, made[1], { phone: device }, () => {
            posted++;
            counted();
          });
        }
        taken.push(p.id);
      }
      await this.markSeen();
      return { taken, posted };
    });
  }

  /** What a connector that keeps its own connection heard (discord.ts): posted once by `key` unless Karchi turned it off. */
  heard(id: string, key: string, ts: number, item: Item, origin: Record<string, string> = {}) {
    return this.serial(async () => {
      const c = this.opts.connectors.find((x) => x.id === id);
      if (!c || !this.isOn(id)) return false;
      return this.post(c, key, ts, item, origin);
    });
  }

  /** Each connector on its own: one that fails (the homeserver down, a mail its rules choke on) keeps its place in the
   *  archive for the next pass and does not stop the others. History is marked seen at the end, also after a failure. */
  private async pass() {
    let posted = 0;
    const failed: unknown[] = [];
    this.retrack();
    for (const c of this.opts.connectors) {
      if (!c.mail || !this.isOn(c.id)) continue;
      this.revise(c);
      try {
        posted += await this.read(c);
      } catch (err) {
        failed.push(err);
      }
    }
    try {
      posted += await this.lateRound();
    } catch (err) {
      failed.push(err);
    }
    try {
      await this.markSeen();
    } catch (err) {
      failed.push(err);
    }
    if (failed.length) throw failed[0];
    return posted;
  }

  /** Once per TRACKS: the tracking connectors forget their shipments and read their BACK again. */
  private retrack() {
    if (this.db.query<{ value: string }, []>("SELECT value FROM kv WHERE key = 'tracks'").get()?.value === TRACKS) return;
    this.db.transaction(() => {
      this.db.exec('DELETE FROM tracks; DELETE FROM links;');
      for (const c of this.opts.connectors) if (c.tracks) this.db.query('DELETE FROM cursors WHERE connector = ?').run(c.id);
      this.db.query("INSERT INTO kv VALUES ('tracks', ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value").run(TRACKS);
    })();
  }

  /** A connector with a new `rev` reads its `back` again (what it reads then is `revising` until it reached the end). */
  private revise(c: Connector) {
    if (!c.rev || this.revising.has(c.id)) return;
    if (this.db.query<{ value: string }, [string]>('SELECT value FROM kv WHERE key = ?').get(`rev:${c.id}`)?.value === c.rev) return;
    this.db.query('DELETE FROM cursors WHERE connector = ?').run(c.id);
    this.revising.add(c.id);
  }

  /** An item posted before in other words: its message is edited to the new ones, by whoever posted it. */
  private async reword(c: Connector, was: { room: string; event: string }, item: Item) {
    const m = this.opts.matrix;
    const ev = await m.call('GET', `/rooms/${q(was.room)}/event/${q(was.event)}`).catch((err) => {
      if (err instanceof MatrixError && err.status === 404) return null; // gone (redacted, or the room left)
      throw err;
    });
    const content = (ev?.content ?? {}) as { body?: unknown; msgtype?: unknown; [MARK]?: unknown };
    // Only what the host posted: Karchi's own message (one a later mail echoed) stays as he wrote it.
    if (!ev || !content[MARK] || typeof content.body !== 'string' || !item.text || content.body === item.text || typeof ev.sender !== 'string') return;
    const msgtype = typeof content.msgtype === 'string' ? content.msgtype : 'm.text';
    const txn = `cxe-${new Bun.CryptoHasher('sha256').update(`${was.event}\n${item.text}`).digest('hex').slice(0, 32)}`;
    await m.call('PUT', `/rooms/${q(was.room)}/send/m.room.message/${txn}`, {
      msgtype, body: `* ${item.text}`, 'm.new_content': { msgtype, body: item.text },
      'm.relates_to': { rel_type: 'm.replace', event_id: was.event }, [MARK]: { connector: c.id, edit: true },
    }, { user: ev.sender }).catch((err) => {
      if (!(err instanceof MatrixError && err.status === 403)) throw err;
      console.log(`${c.id}: edit in ${was.room} refused: ${err.message}`);
    });
  }

  /** Who the chat is with, as room state (PROFILE), written only when it changed; the room is made for it if needed. */
  private async putProfile(c: Connector, item: Item) {
    const json = JSON.stringify(item.profile);
    if (this.db.query<{ state: string }, [string, string]>('SELECT state FROM profiles WHERE connector = ? AND thread = ?').get(c.id, item.thread)?.state === json) return;
    const room = await this.room(c, item);
    await this.opts.matrix.call('PUT', `/rooms/${q(room)}/state/${PROFILE}/`, item.profile);
    this.db.query('INSERT INTO profiles VALUES (?, ?, ?) ON CONFLICT (connector, thread) DO UPDATE SET state = excluded.state').run(c.id, item.thread, json);
  }

  /** Where the person's invitation waits, for their chat (INVITE), written only when it changed. */
  private async putInvite(c: Connector, item: Item) {
    const key = `invite:${c.id}:${item.thread}`;
    const json = JSON.stringify(item.invite);
    if (this.db.query<{ value: string }, [string]>('SELECT value FROM kv WHERE key = ?').get(key)?.value === json) return;
    const room = await this.room(c, item);
    await this.opts.matrix.call('PUT', `/rooms/${q(room)}/state/${INVITE}/`, item.invite);
    this.db.query('INSERT INTO kv VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value').run(key, json);
  }

  /** A chat that takes Karchi's messages says so in its room (REPLY) once its first mail that takes replies came. */
  private async noteAnswer(c: Connector, item: Item, mail: Mail, chat: string) {
    if (!c.answers || !item.answer || !chat) return;
    const fresh = this.answers.note(c.id, item.thread, { mail: mail.id, chat, subject: mail.subject }, mail.ts);
    const room = this.db.query<{ room: string }, [string, string]>('SELECT room FROM rooms WHERE connector = ? AND thread = ?').get(c.id, item.thread)?.room;
    if (room && (fresh || this.revising.has(c.id))) await this.opts.matrix.call('PUT', `/rooms/${q(room)}/state/${REPLY}/`, { how: 'mail' });
  }

  /** A shipment's state in its chat, kept here and in the room (TRACK), written only when it changed. */
  track(connector: string, thread: string): TrackState | null {
    const row = this.db.query<{ state: string }, [string, string]>('SELECT state FROM tracks WHERE connector = ? AND thread = ?').get(connector, thread);
    return row ? JSON.parse(row.state) as TrackState : null;
  }

  private async putTrack(c: Connector, thread: string, state: TrackState) {
    const json = JSON.stringify(state);
    const was = this.db.query<{ state: string }, [string, string]>('SELECT state FROM tracks WHERE connector = ? AND thread = ?').get(c.id, thread)?.state;
    if (was === json) return;
    const room = this.db.query<{ room: string }, [string, string]>('SELECT room FROM rooms WHERE connector = ? AND thread = ?').get(c.id, thread)?.room;
    if (room) await this.opts.matrix.call('PUT', `/rooms/${q(room)}/state/${TRACK}/`, state);
    this.db.query('INSERT INTO tracks VALUES (?, ?, ?) ON CONFLICT (connector, thread) DO UPDATE SET state = excluded.state').run(c.id, thread, json);
  }

  /** Where an item goes: its own thread, or, when that thread is only a parcel's or order's key (a courier's mail),
   *  the chats that learned the key from earlier mails. */
  private targets(c: Connector, item: Item) {
    if (!item.ref || item.ref !== item.thread) return [item.thread];
    const known = this.db.query<{ thread: string }, [string, string]>('SELECT thread FROM links WHERE connector = ? AND ref = ? ORDER BY thread').all(c.id, item.ref)
      .map((r) => r.thread).filter((t) => t !== item.ref);
    return known.length ? known : [item.thread];
  }

  /** Each shipment that has just become late says so in its chat once per stage (unread): where it is stuck, how long,
   *  why. One past STALE is history and says nothing. */
  private async lateRound() {
    let posted = 0;
    const now = this.now();
    for (const row of this.db.query<{ connector: string; thread: string; state: string }, []>('SELECT connector, thread, state FROM tracks').all()) {
      const c = this.opts.connectors.find((x) => x.id === row.connector);
      const s = JSON.parse(row.state) as TrackState;
      if (!c || !this.isOn(c.id) || s.warned === s.stage || !lateBy(s, now)) continue;
      if (!this.db.query('SELECT 1 FROM rooms WHERE connector = ? AND thread = ?').get(c.id, row.thread)) continue;
      const item: Item = { thread: row.thread, title: row.thread, text: lateNotice(s, now) };
      if (await this.post(c, `${c.id}:late:${row.thread}:${s.stage}:${s.since}`, now, item, { late: s.stage })) posted++;
      await this.putTrack(c, row.thread, { ...s, warned: s.stage });
    }
    return posted;
  }

  private async read(c: Connector) {
    const rules = c.mail;
    if (!rules) return 0;
    let posted = 0;
    const cursor = this.db.query<{ rowid: number }, [string]>('SELECT rowid FROM cursors WHERE connector = ?').get(c.id)?.rowid ?? 0;
    const rows = this.archive.query<Row, [number, number]>(`SELECT m.rowid AS rowid, m.id AS id, m.chat AS chat, m.ts AS ts, m.sender AS sender, m.body AS body
      FROM messages m JOIN chats c ON c.id = m.chat
      WHERE c.network IN ('gmail', 'outlook') AND m.me = 0 AND m.rowid > ? AND m.ts > ? ORDER BY m.rowid LIMIT 2000`).all(cursor, this.now() - (c.back ?? BACK));
    // The archive takes old mail newest first: a batch goes in by time, so a chat reads in order. The cursor moves
    // only past a whole batch; a failure retries it, and what was posted is not posted again.
    const trash = this.trashes(c.id) ? this.db.query('INSERT OR IGNORE INTO trash (mail, connector, ts) VALUES (?, ?, ?)') : null;
    for (const row of rows.toSorted((a, b) => a.ts - b.ts)) {
      if (!rules.from(row.sender)) continue;
      const mail: Mail = { id: row.id, from: row.sender, ts: row.ts, ...flatten(row.body) };
      const items = rules.parse(mail);
      for (const [i, item] of items.entries()) {
        const own = item.once ? `${c.id}:once:${item.once}` : `${c.id}:${mail.id}:${i}`;
        for (const thread of this.targets(c, item)) {
          const key = thread === item.thread ? own : `${c.id}:once:${item.once ?? `${mail.id}:${i}`}:${thread}`;
          const one = { ...item, thread };
          // One mail's items a millisecond apart, ending at the mail's time: every reader keeps their order.
          if (item.text && await this.post(c, key, mail.ts - (items.length - 1 - i), one, { mail: mail.id })) posted++;
          if (item.profile) await this.putProfile(c, one);
          if (item.invite) await this.putInvite(c, one);
          await this.noteAnswer(c, one, mail, row.chat);
          if (item.ref && item.ref !== thread) this.db.query('INSERT OR IGNORE INTO links VALUES (?, ?, ?)').run(c.id, item.ref, thread);
          if (item.track) await this.putTrack(c, thread, fold(this.track(c.id, thread), item.track, mail.ts));
        }
      }
      // Only once it is in its chats; a mail with a problem stays whole where Karchi acts on it.
      if (items.length && !items.some((i) => i.keep) && TRASHABLE.test(mail.id)) trash?.run(mail.id, c.id, mail.ts);
    }
    const last = rows.at(-1);
    if (last) this.db.query('INSERT INTO cursors VALUES (?, ?) ON CONFLICT (connector) DO UPDATE SET rowid = excluded.rowid').run(c.id, last.rowid);
    if (rows.length < 2000 && this.revising.delete(c.id)) {
      this.db.query('INSERT INTO kv VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value').run(`rev:${c.id}`, c.rev!);
    }
    return posted;
  }

  /** History shows as seen in `weft` too: each room's newest old item goes into Karchi's „seen up to“ (kept in `unseen` until
   *  written, so a failure retries it). A later value already there (he opened the chat) stays. */
  private async markSeen() {
    const rows = this.db.query<{ room: string; ts: number }, []>('SELECT room, ts FROM unseen').all();
    if (!rows.length) return;
    const m = this.opts.matrix;
    const path = `/user/${q(m.admin)}/account_data/${WEFT_SEEN}`;
    const seen = await m.call('GET', path, undefined, { user: m.admin }).catch((err): Record<string, unknown> => {
      // None yet: everything before now counts as seen (Weft starts it so on its first run), so history needs no write.
      if (err instanceof MatrixError && err.status === 404) return { _all: this.now() };
      throw err;
    });
    let changed = false;
    for (const { room, ts } of rows) {
      const was = Number(seen[room] ?? seen._all ?? 0);
      if (!(was >= ts)) { seen[room] = ts; changed = true; }
    }
    if (changed) await m.call('PUT', path, seen, { user: m.admin });
    const done = this.db.query('DELETE FROM unseen WHERE room = ? AND ts = ?');
    for (const { room, ts } of rows) done.run(room, ts);
  }

  /** `key` makes it once; `origin` says in the event where it came from (a mail's archive id, a phone). `stored` hears
   *  each one posted (in its chat and, when old, read). */
  private async post(c: Connector, key: string, ts: number, item: Item, origin: Record<string, string>, stored = () => {}) {
    const was = this.db.query<{ room: string; event: string }, [string]>('SELECT room, event FROM posted WHERE key = ?').get(key);
    if (was) {
      if (this.revising.has(c.id)) await this.reword(c, was, item);
      return false;
    }
    const room = await this.room(c, item);
    // His answer that went from Weft, which a later mail lists among the past messages: already in the chat.
    const echo = item.mine && c.answers ? this.answers.echo(room, item.text) : null;
    if (echo) {
      this.db.query('INSERT INTO posted (key, connector, room, event, ts, device) VALUES (?, ?, ?, ?, ?, NULL)').run(key, c.id, room, echo, ts);
      return false;
    }
    const sender = item.mine ? this.opts.matrix.admin : await this.ghost(c, item.from, item.avatar, item.who); // his own SMS as himself, joined with the room
    await this.join(room, sender);
    const txn = `cx-${new Bun.CryptoHasher('sha256').update(key).digest('hex').slice(0, 32)}`;
    // A shipment's ordinary progress is a notice, which no unread count includes: its chat shows the new state, and
    // only what needs Karchi (or a late shipment) comes as news.
    const quiet = !!item.track && !item.track.needs;
    const content = {
      ...((item.file && await this.file(item.file, sender)) || { msgtype: quiet ? 'm.notice' : 'm.text', body: item.file ? `[${item.text}: súbor sa nepodarilo stiahnuť]` : item.text }),
      ...(item.names ? { 'm.mentions': { user_ids: [this.opts.matrix.admin] } } : {}), [MARK]: { connector: c.id, ...origin },
    };
    const sent = await this.opts.matrix.call('PUT', `/rooms/${q(room)}/send/m.room.message/${txn}`, content, { user: sender, query: { ts } })
      .catch((err) => {
        // Karchi left the chat and his own SMS cannot go in as him: skip it rather than hold up everything after it.
        if (!(item.mine && err instanceof MatrixError && err.status === 403)) throw err;
        console.log(`${key} not posted in ${room}: ${err.message}`);
        return null;
      });
    if (!sent) return false;
    const event = String(sent.event_id);
    // Old history comes read. Only then is it posted: a receipt that failed for now (5xx, network) sends again with
    // the same transaction id, which the homeserver answers with the same event, and the receipt is tried again. One
    // the homeserver refuses (Karchi left the room) never will be, so it does not hold up what comes after.
    if (!item.mine && !c.live && this.now() - ts > SEEN) {
      this.db.query('INSERT INTO unseen VALUES (?, ?) ON CONFLICT (room) DO UPDATE SET ts = MAX(ts, excluded.ts)').run(room, ts);
      await this.opts.matrix.call('POST', `/rooms/${q(room)}/receipt/m.read/${q(event)}`, {}, { user: this.opts.matrix.admin }).catch((err) => {
        if (!(err instanceof MatrixError && err.status >= 400 && err.status < 500 && err.status !== 408 && err.status !== 429)) throw err;
        console.log(`receipt in ${room} refused: ${err.message}`);
      });
    }
    this.db.query('INSERT INTO posted (key, connector, room, event, ts, device) VALUES (?, ?, ?, ?, ?, ?)').run(key, c.id, room, event, ts, origin.phone ?? null);
    stored();
    return true;
  }

  /** An item's file, downloaded (public addresses only) and uploaded to the homeserver; null when it cannot be had. */
  private async file(f: NonNullable<Item['file']>, sender: string) {
    try {
      const got = await (this.opts.get ?? publicGet)(f.url, { maxBytes: MAX_FILE });
      if (got.status !== 200) throw new Error(`HTTP ${got.status}`);
      const url = await this.opts.matrix.upload(got.body, f.type, sender);
      const kind = { image: 'm.image', video: 'm.video', audio: 'm.audio' }[f.type.split('/')[0]!] ?? 'm.file';
      return { msgtype: kind, body: f.name, filename: f.name, url, info: { mimetype: f.type, size: got.body.length, ...(f.w && f.h ? { w: f.w, h: f.h } : {}) } };
    } catch (err) {
      console.log(`file not taken: ${err instanceof Error ? err.message : err}`);
      return null;
    }
  }

  /** The connector's own ghost („Vinted“) or a person's in it („kupec42“), wearing `avatar` (base64 PNG) when given. */
  private async ghost(c: Connector, person?: string, avatar?: string, who?: string) {
    const m = this.opts.matrix;
    // A social network's chat is one per person however the phone spells the name („Jana“, „JANA“), so is its ghost.
    const seed = who ?? (person && SOCIAL_NETS.some((n) => n.id === c.id) ? same(person) : person);
    const local = seed ? `cx_${c.id}_${new Bun.CryptoHasher('sha256').update(seed).digest('hex').slice(0, 12)}` : `cx_${c.id}`;
    const mxid = `@${local}:${m.server}`;
    const name = person ?? c.name;
    const known = this.db.query<{ name: string; avatar: string | null }, [string]>('SELECT name, avatar FROM ghosts WHERE mxid = ?').get(mxid);
    if (known?.name === name) return this.wear(mxid, known.avatar, avatar);
    if (!known) {
      try {
        await m.call('POST', '/register', { type: 'm.login.application_service', username: local }, { user: null });
      } catch (err) {
        if (!(err instanceof MatrixError && err.errcode === 'M_USER_IN_USE')) throw err;
      }
    }
    await m.call('PUT', `/profile/${q(mxid)}/displayname`, { displayname: name }, { user: mxid });
    this.db.query('INSERT INTO ghosts (mxid, name) VALUES (?, ?) ON CONFLICT (mxid) DO UPDATE SET name = excluded.name').run(mxid, name);
    return this.wear(mxid, known?.avatar ?? null, avatar);
  }

  /** A new picture for a ghost, once per picture: uploaded as the ghost and set as its avatar. One that fails (not a
   *  PNG, the homeserver refuses it) leaves the old one; the message still goes. */
  private async wear(mxid: string, had: string | null, avatar?: string) {
    if (!avatar) return mxid;
    const hash = new Bun.CryptoHasher('sha256').update(avatar).digest('hex').slice(0, 32);
    if (hash === had) return mxid;
    const bytes = Buffer.from(avatar, 'base64');
    const png = bytes.length > 8 && bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
    try {
      if (!png) throw new Error('not a PNG');
      const url = await this.opts.matrix.upload(bytes, 'image/png', mxid);
      await this.opts.matrix.call('PUT', `/profile/${q(mxid)}/avatar_url`, { avatar_url: url }, { user: mxid });
      this.db.query('UPDATE ghosts SET avatar = ? WHERE mxid = ?').run(hash, mxid);
    } catch (err) {
      console.log(`picture of ${mxid} not set: ${err instanceof Error ? err.message : err}`);
    }
    return mxid;
  }

  private async room(c: Connector, item: Item) {
    const known = this.db.query<{ room: string }, [string, string]>('SELECT room FROM rooms WHERE connector = ? AND thread = ?').get(c.id, item.thread);
    if (known) return known.room;
    const m = this.opts.matrix;
    const bridge = {
      bridgebot: m.bot, creator: m.bot,
      protocol: { id: c.id, displayname: c.name, ...(c.link ? { external_url: c.link } : {}) },
      channel: { id: item.thread, displayname: item.title },
      ...(item.dm ? { 'com.beeper.room_type': 'dm' } : {}),
    };
    const made = await m.call('POST', '/createRoom', {
      preset: 'private_chat', invite: [m.admin], name: item.title,
      initial_state: [{ type: 'm.bridge', state_key: `${c.id}://${item.thread}`, content: bridge }],
      creation_content: { 'm.federate': false },
    });
    const room = String(made.room_id);
    this.db.query('INSERT INTO rooms VALUES (?, ?, ?)').run(c.id, item.thread, room);
    this.db.query('INSERT OR IGNORE INTO members VALUES (?, ?)').run(room, m.bot);
    await this.join(room, m.admin);
    return room;
  }

  private async join(room: string, mxid: string) {
    if (this.db.query('SELECT 1 FROM members WHERE room = ? AND mxid = ?').get(room, mxid)) return;
    const m = this.opts.matrix;
    if (mxid !== m.admin) {
      try {
        await m.call('POST', `/rooms/${q(room)}/invite`, { user_id: mxid });
      } catch (err) {
        if (!(err instanceof MatrixError && err.errcode === 'M_FORBIDDEN')) throw err; // already in
      }
    }
    await m.call('POST', `/join/${q(room)}`, {}, { user: mxid });
    this.db.query('INSERT OR IGNORE INTO members VALUES (?, ?)').run(room, mxid);
  }
}

const q = encodeURIComponent;
// The archive ids the bridges' /trash takes: Gmail's message id, Outlook's hash of its immutable id.
const TRASHABLE = /^(?:gmail:[0-9a-f]{20}:\d{1,20}|outlook:[0-9a-f]{20}:[0-9a-f]{32})$/;
