// What Karchi writes in Weft into the chat of a platform whose mails take replies (YC Co-Founder Matching: „You can
// also reply directly to this email to send Filip a message“). The homeserver hands it to the appservice and it goes
// out once, as a mail answering the newest mail of that chat that takes replies: to its Reply-To, from the account it
// came to, in its Gmail thread (the bridge's /send with `reply`). Weft hears how it went as from any bridge (the
// bot's send status ✓, or the notice with the reason, outbox.ts' `say`). When the person's next mail lists it among
// the conversation's past messages, the host takes his message already in the chat for it (`echo`): it shows once.
import type { Database } from 'bun:sqlite';
import type { Matrix } from './matrix.ts';
import { MARK, plain, say } from './outbox.ts';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const MAX = 10_000; // characters of one message
/** Room state of a chat that takes messages: `{ how: 'mail' }`, put once its first mail that takes replies came. */
export const REPLY = 'sk.karchi.connect.reply';

/** Room state of a chat whose person only invited Karchi: `{ link }`, the invitation on the platform. Weft shows it until REPLY. */
export const INVITE = 'sk.karchi.connect.invite';

/** The mail an answer goes to: its archive id, its thread's (the archive's chat id) and its subject. */
export type Target = { mail: string; chat: string; subject: string };
/** How sending went: unsure when the bridge took the request but never answered. */
export type Sent = { ok: true } | { ok: false; error: string; unsure?: boolean };

type Ev = { type?: unknown; event_id?: unknown; room_id?: unknown; sender?: unknown; origin_server_ts?: unknown; content?: unknown };
type Content = { msgtype?: unknown; body?: unknown; 'm.relates_to'?: { rel_type?: unknown } } & Record<string, unknown>;

/** Spaces and line ends as the platform's mail prints a message back: compared, never shown. */
const same = (s: string) => s.replace(/\s+/g, ' ').trim().toLowerCase();

export class Answers {
  private sending: Promise<void> | null = null;

  constructor(private db: Database, private matrix: Matrix, private now: () => number, private send: (to: Target, text: string) => Promise<Sent>,
    private connectors: Set<string>) {
    // answerable: per chat, the newest mail that takes replies. answers: each of Karchi's messages once; state new →
    // going (asked the bridge) → sent | failed | unknown. said: Weft heard how it went. echoed: a later mail showed it.
    db.exec(`CREATE TABLE IF NOT EXISTS answerable (connector TEXT NOT NULL, thread TEXT NOT NULL, mail TEXT NOT NULL, chat TEXT NOT NULL,
        subject TEXT NOT NULL, ts INTEGER NOT NULL, PRIMARY KEY (connector, thread));
      CREATE TABLE IF NOT EXISTS answers (event TEXT PRIMARY KEY, room TEXT NOT NULL, text TEXT NOT NULL, created INTEGER NOT NULL,
        state TEXT NOT NULL, done INTEGER, error TEXT NOT NULL DEFAULT '', said INTEGER NOT NULL DEFAULT 0, echoed INTEGER NOT NULL DEFAULT 0);`);
  }

  /** A mail of the chat that takes replies; the newest one is answered. Returns whether the chat could not take
   *  messages before (its room then learns REPLY). */
  note(connector: string, thread: string, to: Target, ts: number) {
    const had = !!this.db.query('SELECT 1 FROM answerable WHERE connector = ? AND thread = ?').get(connector, thread);
    this.db.query(`INSERT INTO answerable VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT (connector, thread) DO UPDATE SET mail = excluded.mail,
      chat = excluded.chat, subject = excluded.subject, ts = excluded.ts WHERE excluded.ts >= answerable.ts`).run(connector, thread, to.mail, to.chat, to.subject, ts);
    return !had;
  }

  /** The homeserver's events (an appservice transaction): Karchi's messages in such chats are kept once (a
   *  transaction sent again adds nothing) and go out in the background, so the homeserver never waits on a mail. */
  async take(events: unknown[]) {
    let added = false;
    for (const ev of events as Ev[]) {
      if (ev?.type !== 'm.room.message' || ev.sender !== this.matrix.admin || typeof ev.event_id !== 'string' || typeof ev.room_id !== 'string') continue;
      const c = (ev.content ?? {}) as Content;
      if (c[MARK]) continue; // his own message from an earlier mail, which the host posted as him
      const chat = this.db.query<{ connector: string; thread: string }, [string]>('SELECT connector, thread FROM rooms WHERE room = ?').get(ev.room_id);
      if (!chat || !this.connectors.has(chat.connector) || this.db.query('SELECT 1 FROM answers WHERE event = ?').get(ev.event_id)) continue;
      const ts = typeof ev.origin_server_ts === 'number' ? ev.origin_server_ts : this.now();
      const why = this.now() - ts > HOUR ? 'Správa prišla až po hodine, tak som ju už neposlal.' : this.refuse(chat, c);
      if (typeof why === 'string') {
        this.db.query("INSERT OR IGNORE INTO answers (event, room, text, created, state, done, error) VALUES (?, ?, '', ?, 'failed', ?, ?)")
          .run(ev.event_id, ev.room_id, ts, this.now(), why);
        await this.tell(ev.event_id);
        continue;
      }
      this.db.query("INSERT OR IGNORE INTO answers (event, room, text, created, state) VALUES (?, ?, ?, ?, 'new')").run(ev.event_id, ev.room_id, why.text, ts);
      added = true;
    }
    if (added) void this.flush();
  }

  private refuse(chat: { connector: string; thread: string }, c: Content): string | { text: string } {
    if (c['m.relates_to']?.rel_type === 'm.replace') return 'Úpravu poslať nejde, platí pôvodná správa.';
    if (c.msgtype !== 'm.text' || typeof c.body !== 'string') return 'Mailom ide zatiaľ len text.';
    const text = plain(c.body).trim();
    if (!text) return 'Prázdna správa sa neposiela.';
    if (text.length > MAX) return `Správa je dlhšia než ${MAX} znakov, neodišla.`;
    if (!this.target(chat.connector, chat.thread)) return 'Od tohto človeka ešte neprišiel mail, na ktorý sa dá odpovedať. Napíš mu na ich stránke.';
    return { text };
  }

  private target(connector: string, thread: string) {
    return this.db.query<Target, [string, string]>('SELECT mail, chat, subject FROM answerable WHERE connector = ? AND thread = ?').get(connector, thread);
  }

  /** Sends what waits, one at a time. Marked `going` before the bridge is asked: a message is never sent twice, also
   *  across a restart (one left `going` is unknown, expire). */
  flush() {
    // .finally runs after the assignment even when the queue is empty (a try/finally inside would run before it and
    // leave `sending` set for good).
    this.sending ??= (async () => {
      for (;;) {
        const r = this.db.query<{ event: string; room: string; text: string }, []>("SELECT event, room, text FROM answers WHERE state = 'new' ORDER BY created LIMIT 1").get();
        if (!r) return;
        this.db.query("UPDATE answers SET state = 'going', done = ? WHERE event = ?").run(this.now(), r.event);
        const chat = this.db.query<{ connector: string; thread: string }, [string]>('SELECT connector, thread FROM rooms WHERE room = ?').get(r.room);
        const to = chat && this.target(chat.connector, chat.thread);
        const got: Sent = to ? await this.send(to, r.text).catch((err: unknown) => ({ ok: false, unsure: true, error: `${err instanceof Error ? err.message : err}` }))
          : { ok: false, error: 'Mail, na ktorý by správa odpovedala, tu už nie je.' };
        this.db.query('UPDATE answers SET state = ?, done = ?, error = ? WHERE event = ?')
          .run(got.ok ? 'sent' : got.unsure ? 'unknown' : 'failed', this.now(), got.ok ? '' : got.error.slice(0, 300), r.event);
        console.log(`answer: ${got.ok ? 'sent' : got.unsure ? 'unknown' : 'failed'}`);
        await this.tell(r.event);
      }
    })().finally(() => { this.sending = null; });
    return this.sending;
  }

  /** Every minute: one left `going` by a restart is unsure; one still waiting (a restart cut the queue) goes, unless it
   *  waited past the hour; what Weft did not hear yet is said again; old rows go. */
  async expire() {
    if (!this.sending) {
      this.db.query("UPDATE answers SET state = 'unknown', done = ?, error = 'Služba sa medzitým reštartovala, nevedno, či mail odišiel.' WHERE state = 'going'").run(this.now());
      this.db.query("UPDATE answers SET state = 'failed', done = ?, error = 'Služba bola dlhšie mimo, tak som ju po hodine už neposlal.' WHERE state = 'new' AND created < ?").run(this.now(), this.now() - HOUR);
      void this.flush();
    }
    for (const r of this.db.query<{ event: string }, [number]>("SELECT event FROM answers WHERE said = 0 AND state IN ('sent', 'failed', 'unknown') AND done > ?").all(this.now() - DAY)) {
      await this.tell(r.event);
    }
    this.db.query("DELETE FROM answers WHERE state IN ('failed', 'unknown') AND done < ?").run(this.now() - 30 * DAY);
  }

  /** Karchi's message a later mail shows among the past ones: his message in the chat that went out with these words
   *  and was not matched yet, or null (then it was written on the site and the host posts it). */
  echo(room: string, text: string) {
    const want = same(text);
    const rows = this.db.query<{ event: string; text: string }, [string]>("SELECT event, text FROM answers WHERE room = ? AND state IN ('sent', 'unknown') AND echoed = 0 ORDER BY created").all(room);
    // Past messages may cut a long message short, so a long one also matches by its start; a short one only whole
    // („Super“ on the site is not „Super, môžeme zajtra?“ from Weft).
    const starts = (a: string, b: string) => b.length >= 100 && a.startsWith(b.slice(0, 200));
    const hit = rows.find((r) => same(r.text) === want) ?? rows.find((r) => starts(same(r.text), want) || starts(want, same(r.text)));
    if (!hit) return null;
    this.db.query('UPDATE answers SET echoed = 1 WHERE event = ?').run(hit.event);
    return hit.event;
  }

  private async tell(event: string) {
    const r = this.db.query<{ room: string; state: string; error: string }, [string]>('SELECT room, state, error FROM answers WHERE event = ?').get(event);
    if (!r) return;
    const state = r.state === 'sent' ? 'sent' : r.state === 'unknown' ? 'unknown' : 'failed';
    const why = state === 'unknown' ? `Nevedno, či mail odišiel: ${r.error || 'Gmail neodpovedal.'} Pozri sa do Odoslanej pošty.` : r.error;
    if (await say(this.matrix, r.room, event, state, why, 'mail')) this.db.query('UPDATE answers SET said = 1 WHERE event = ?').run(event);
  }
}
