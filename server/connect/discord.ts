// Karchi's own Discord bot, the way to Discord its terms allow: an application he makes in Discord's developer portal,
// its token given once in Settings → Účty → Discord bot. It hears what Discord lets a bot hear (connectors/discordbot.ts):
// direct messages to the bot, mentions of him or the bot in servers it is in, and any message he sends it from
// Discord's own menu (Apps → „Send to my agent“), which works in every chat once he added the app to his account.
// Never his account's token, so it cannot read his other direct messages by itself.
//
// What he writes in Weft under a message the bot can answer goes out as the bot, at most once (table `bot_out`, the
// same rules as answer.ts), and Weft hears how it went from `say`. A message he sent here from another chat cannot be
// answered by the bot: its link says where to write.
//
// The gateway: one websocket; a restart resumes the session (the last event handled is in `kv`), so what came meanwhile
// comes again. When Discord forgot the session, each known direct chat is read from its last message on.
import type { Database } from 'bun:sqlite';
import { chmodSync, existsSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { discordbot, itemsOf, linkOf, nameOf, type Message, type Place, type User } from './connectors/discordbot.ts';
import type { Host } from './host.ts';
import { MatrixError } from './matrix.ts';
import { MARK, plain, say } from './outbox.ts';

export const COMMAND = 'Send to my agent';
const HOUR = 3_600_000;
const MAX = 2000; // Discord's own limit of one message
const INTENTS = 1 << 9 | 1 << 12; // GUILD_MESSAGES, DIRECT_MESSAGES
const CONTENT = 1 << 15; // MESSAGE_CONTENT: words of a server message that mentions him and not the bot; only when the portal allows it
const CONTENT_FLAGS = 1 << 18 | 1 << 19; // the application's flags that say so
const FATAL: Record<number, string> = { 4004: 'Discord token bota neprijal. Vlož nový.', 4013: 'Discord odmietol nastavenie bota.', 4014: 'Discord odmietol nastavenie bota.' };

type Json = Record<string, unknown>;
type Session = { id: string; url: string; seq: number };
type App = { id: string; name: string; flags?: number; integration_types_config?: Json; owner?: User; team?: { owner_user_id?: string } | null; bot?: User };
type Interaction = {
  id: string; token: string; type: number; application_id: string; guild_id?: string; user?: User; member?: { user: User };
  channel?: { id: string; type: number; name?: string | null; recipients?: User[] };
  data?: { type?: number; target_id?: string; resolved?: { messages?: Record<string, Message> } };
};
type Ev = { type?: unknown; event_id?: unknown; room_id?: unknown; sender?: unknown; origin_server_ts?: unknown; content?: unknown };
type Content = { msgtype?: unknown; body?: unknown; 'm.relates_to'?: { rel_type?: unknown; 'm.in_reply_to'?: { event_id?: unknown } } } & Json;

export class DiscordError extends Error {
  constructor(readonly status: number, readonly code: number, message: string) {
    super(message);
  }
}

export class DiscordBot {
  private token = '';
  private app: App | null = null;
  private error = '';
  private ws: WebSocket | null = null;
  private live = false; // READY or RESUMED came on this connection
  private seq = 0; // the newest event received; the one handled is in kv
  private beat: ReturnType<typeof setInterval> | null = null;
  private again: ReturnType<typeof setTimeout> | null = null;
  private tries = 0;
  private run = 0; // which try to connect is the current one
  private line: Promise<unknown> = Promise.resolve(); // events one at a time, in order
  private sending: Promise<void> | null = null;
  private places = new Map<string, string>(); // a server's channel → its title
  private faces = new Map<string, string>(); // user:hash → the picture, base64 PNG
  private db: Database;

  constructor(private host: Host, private file: string, private api = 'https://discord.com/api/v10', private cdn = 'https://cdn.discordapp.com') {
    this.db = host.db;
    // bot_dms: the direct chats the bot has, each with the last message handled. bot_out: each of Karchi's messages once;
    // state new → going → sent | failed | unknown.
    this.db.exec(`CREATE TABLE IF NOT EXISTS bot_dms (channel TEXT PRIMARY KEY, last TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS bot_out (event TEXT PRIMARY KEY, room TEXT NOT NULL, channel TEXT NOT NULL, reply TEXT, text TEXT NOT NULL,
        created INTEGER NOT NULL, state TEXT NOT NULL, done INTEGER, error TEXT NOT NULL DEFAULT '', said INTEGER NOT NULL DEFAULT 0);`);
  }

  // ---------------------------------------------------------------- on and off

  /** At the service's start: with the token kept, if there is one. */
  async start() {
    if (!existsSync(this.file)) return;
    this.token = (JSON.parse(readFileSync(this.file, 'utf8')) as { token: string }).token;
    await this.open();
  }

  /** A new token: asked at Discord first, kept (mode 600) only when it is a bot's. Throws Discord's refusal. */
  async connect(token: string) {
    const app = await this.call<App>('GET', '/applications/@me', undefined, token);
    this.close();
    this.kv(null);
    this.places.clear();
    writeFileSync(`${this.file}.new`, JSON.stringify({ token }), { mode: 0o600 });
    chmodSync(`${this.file}.new`, 0o600);
    renameSync(`${this.file}.new`, this.file);
    this.token = token;
    this.app = app;
    await this.open();
  }

  /** Karchi took the bot away: the token goes, its chats stay. */
  disconnect() {
    this.close(1000);
    rmSync(this.file, { force: true });
    this.kv(null);
    this.token = '';
    this.app = null;
    this.error = '';
  }

  close(code = 4000) {
    this.run++;
    if (this.again) clearTimeout(this.again);
    if (this.beat) clearInterval(this.beat);
    this.again = this.beat = null;
    this.live = false;
    const ws = this.ws;
    this.ws = null; // its close event is then nobody's
    ws?.close(code); // 4000 keeps the session for a resume, 1000 ends it
  }

  status() {
    const app = this.app;
    return {
      connected: !!this.token, live: this.live, error: this.error, name: app?.bot?.username ?? app?.name ?? '',
      invite: app ? `https://discord.com/oauth2/authorize?client_id=${app.id}` : '', content: !!((app?.flags ?? 0) & CONTENT_FLAGS), command: COMMAND,
    };
  }

  /** Whose bot it is: only his menu command is taken, and a mention of him counts. */
  private get owner() {
    return this.app?.team?.owner_user_id ?? this.app?.owner?.id ?? '';
  }

  // ---------------------------------------------------------------- REST

  private async call<T>(method: string, path: string, body?: unknown, token = this.token, tries = 3): Promise<T> {
    for (let n = 1; ; n++) {
      const res = await fetch(`${this.api}${path}`, {
        method, signal: AbortSignal.timeout(20_000), body: body === undefined ? undefined : JSON.stringify(body),
        headers: { Authorization: `Bot ${token}`, 'Content-Type': 'application/json', 'User-Agent': 'DiscordBot (https://localhost, 1.0)' },
      });
      const data = (await res.json().catch(() => ({}))) as Json;
      if (res.ok) return data as T;
      if (res.status === 429 && n < tries) {
        await Bun.sleep(Math.min(Number(data.retry_after ?? 1) * 1000, 30_000));
        continue;
      }
      throw new DiscordError(res.status, Number(data.code ?? 0), String(data.message ?? `HTTP ${res.status}`));
    }
  }

  /** What the application needs to work in Karchi's chats, set by the bot itself so he only gives its token: it can be
   *  added to an account as well as to a server, and has the menu command. */
  private async prepare() {
    this.app = await this.call<App>('GET', '/applications/@me');
    this.error = '';
    try {
      const had = this.app.integration_types_config ?? {};
      if (!had['1'] || !had['0']) {
        await this.call('PATCH', '/applications/@me', { integration_types_config: {
          0: had['0'] ?? { oauth2_install_params: { scopes: ['applications.commands', 'bot'], permissions: String(1 << 10 | 1 << 11 | 1 << 16) } }, // see channels, write, read back
          1: { oauth2_install_params: { scopes: ['applications.commands'], permissions: '0' } },
        } });
      }
      await this.call('POST', `/applications/${this.app.id}/commands`, { name: COMMAND, type: 3, integration_types: [0, 1], contexts: [0, 1, 2] });
    } catch (err) {
      if (passing(err)) throw err;
      this.error = `„${COMMAND}“ sa do menu Discordu nepodarilo pridať: ${err instanceof Error ? err.message : err}`; // direct messages work without it
    }
  }

  // ---------------------------------------------------------------- the gateway

  private kv(session: Session | null) {
    if (session) this.db.query("INSERT INTO kv VALUES ('discordbot', ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value").run(JSON.stringify(session));
    else this.db.query("DELETE FROM kv WHERE key = 'discordbot'").run();
  }

  private session() {
    const row = this.db.query<{ value: string }, []>("SELECT value FROM kv WHERE key = 'discordbot'").get();
    return row ? (JSON.parse(row.value) as Session) : null;
  }

  private async open() {
    const run = ++this.run;
    try {
      await this.prepare();
      const kept = this.tries < 4 && this.session(); // a resume address that no longer answers is given up
      const url = kept ? kept.url : (await this.call<{ url: string }>('GET', '/gateway/bot')).url;
      if (run !== this.run) return; // another token, or none, meanwhile
      this.listen(new WebSocket(`${url.replace(/\/$/, '')}/?v=10&encoding=json`));
    } catch (err) {
      if (run !== this.run) return;
      const refused = err instanceof DiscordError && err.status === 401;
      this.error = refused ? FATAL[4004]! : 'Discord teraz neodpovedá, skúšam to ďalej.';
      console.log(`discord bot: ${err instanceof Error ? err.message : err}`);
      if (!refused) this.later();
    }
  }

  /** Another try, each time later, up to five minutes: Discord counts the sign-ins of a day. */
  private later(ms = Math.min(5000 * 2 ** this.tries++, 300_000)) {
    this.close();
    this.again = setTimeout(() => void this.open(), ms);
  }

  private listen(ws: WebSocket) {
    this.ws = ws;
    let acked = true;
    const send = (op: number, d: unknown) => ws.readyState === WebSocket.OPEN && ws.send(JSON.stringify({ op, d }));
    const pulse = () => {
      if (!acked) return this.later(1000); // no answer to the last one: the connection is dead
      acked = false;
      send(1, this.seq || null);
    };
    ws.onmessage = (e) => {
      if (this.ws !== ws) return;
      const { op, d, s, t } = JSON.parse(String(e.data)) as { op: number; d: Json; s: number | null; t: string | null };
      if (s) this.seq = s;
      if (op === 10) {
        const every = Number(d.heartbeat_interval);
        setTimeout(() => { if (this.ws === ws) pulse(); }, every * Math.random());
        this.beat = setInterval(pulse, every);
        const kept = this.session();
        if (kept) {
          this.seq = Math.max(kept.seq, this.seq); // what is received and still in line is not asked for again
          send(6, { token: this.token, session_id: kept.id, seq: this.seq });
        } else {
          this.seq = 0;
          send(2, { token: this.token, intents: INTENTS | ((this.app?.flags ?? 0) & CONTENT_FLAGS ? CONTENT : 0), properties: { os: 'linux', browser: 'bot', device: 'bot' } });
        }
      } else if (op === 11) acked = true;
      else if (op === 1) pulse();
      else if (op === 7) this.later(1000);
      else if (op === 9) {
        if (!(d as unknown as boolean)) this.kv(null);
        this.later(1000 + Math.random() * 4000);
      } else if (op === 0) this.hear(t ?? '', d, s ?? 0);
    };
    ws.onclose = (e) => {
      if (this.ws !== ws) return;
      console.log(`discord bot: closed ${e.code}`);
      if (FATAL[e.code]) {
        this.close();
        this.error = FATAL[e.code]!;
        return;
      }
      if (e.code === 4007 || e.code === 4009) this.kv(null); // the session is gone
      this.later();
    };
  }

  /** One event after another; its number is kept once it is handled, so a restart gets the rest again. While the
   *  homeserver is away it waits; an event it refuses is left out. */
  private hear(t: string, d: Json, s: number) {
    if (t === 'READY') {
      this.kv({ id: String(d.session_id), url: String(d.resume_gateway_url), seq: s });
    }
    if (t === 'READY' || t === 'RESUMED') {
      this.live = true;
      this.tries = 0;
      console.log(`discord bot: ${t}`);
    }
    const id = this.session()?.id;
    this.line = this.line.then(async () => {
      for (;;) {
        try {
          if (t === 'READY') await this.missed();
          else if (t === 'MESSAGE_CREATE') await this.message(d as unknown as Message);
          else if (t === 'INTERACTION_CREATE') await this.command(d as unknown as Interaction);
          break;
        } catch (err) {
          console.log(`discord bot: ${t}: ${err instanceof Error ? err.message : err}`);
          if (!passing(err)) break;
          if (!this.token) return;
          await Bun.sleep(5000);
        }
      }
      const kept = this.session();
      if (kept && kept.id === id && s > kept.seq) this.kv({ ...kept, seq: s });
    });
  }

  /** A new session starts empty: what came to the known direct chats since their last message. */
  private async missed() {
    for (const { channel, last } of this.db.query<{ channel: string; last: string }, []>('SELECT channel, last FROM bot_dms ORDER BY CAST(last AS INTEGER) DESC LIMIT 50').all()) {
      const list = await this.call<Message[]>('GET', `/channels/${channel}/messages?after=${last}&limit=100`).catch((err: unknown) => {
        if (err instanceof DiscordError && err.status < 500) return []; // the chat is gone
        throw err;
      });
      for (const m of list.toReversed()) await this.message(m);
    }
  }

  // ---------------------------------------------------------------- what it hears

  private async message(m: Message) {
    if (m.author.id === this.app?.bot?.id || m.author.bot || ![0, 19].includes(m.type ?? 0)) return; // 0 a message, 19 a reply
    const guild = m.guild_id;
    if (!guild) {
      await this.take(m, { dm: true });
      this.db.query('INSERT INTO bot_dms VALUES (?, ?) ON CONFLICT (channel) DO UPDATE SET last = excluded.last WHERE CAST(excluded.last AS INTEGER) > CAST(bot_dms.last AS INTEGER)').run(m.channel_id, m.id);
    } else if (m.mentions?.some((u) => u.id === this.owner || u.id === this.app?.bot?.id)) {
      if (!m.content && !m.attachments?.length) m = { ...m, content: `Spomenutie bez textu, Discord ho botovi neukázal: ${linkOf(m)}` };
      await this.take(m, { dm: false, title: await this.title(m.channel_id, guild) });
    }
  }

  /** Its items into Weft; false when every one was there already. `sent`: from Karchi's menu, so the bot cannot answer it. */
  private async take(m: Message, at: Place, sent?: { at: number; link: string }) {
    const key = `${discordbot.id}:${sent ? `sent:${m.guild_id ?? '@me'}:` : ''}${m.channel_id}:${m.id}`;
    const avatar = await this.face(m.author);
    let posted = false;
    for (const [i, { item, ts }] of itemsOf(m, at, sent?.at).entries()) {
      const origin: Record<string, string> = sent ? { sent: sent.link } : {};
      posted = (await this.host.heard(discordbot.id, i ? `${key}:${i}` : key, ts, { ...item, ...(avatar ? { avatar } : {}) }, origin)) || posted;
    }
    return posted;
  }

  /** „Send to my agent“ in a message's menu, anywhere in Discord. Answered at once (Discord waits 3 s), only for him. */
  private async command(d: Interaction) {
    const m = d.data?.resolved?.messages?.[d.data.target_id ?? ''];
    if (d.type !== 2 || d.data?.type !== 3 || !m) return;
    const by = d.member?.user ?? d.user;
    const answer = (type: number, content?: string) => this.call('POST', `/interactions/${d.id}/${d.token}/callback`, { type, data: { flags: 64, ...(content ? { content } : {}) } })
      .catch((err: unknown) => console.log(`discord bot: command: ${err instanceof Error ? err.message : err}`)); // too late: the message still comes
    if (by?.id !== this.owner) return void await answer(4, 'This app only takes messages from its owner.');
    if (m.author.id === this.owner) return void await answer(4, 'That one is yours. Pick a message someone else wrote.');
    await answer(5);
    const done = (content: string) => this.call('PATCH', `/webhooks/${d.application_id}/${d.token}/messages/@original`, { content })
      .catch((err: unknown) => console.log(`discord bot: command: ${err instanceof Error ? err.message : err}`));
    const here = { ...m, channel_id: m.channel_id ?? d.channel?.id ?? '', guild_id: d.guild_id };
    const solo = !d.guild_id && d.channel?.type === 1;
    const others = d.channel?.recipients?.filter((u) => u.id !== this.owner).map((u) => nameOf(u)).join(', ');
    const at: Place = solo ? { dm: true } : { dm: false, title: d.guild_id ? `#${d.channel?.name ?? 'kanál'} · Discord` : d.channel?.name || others || 'Skupina na Discorde' };
    try {
      if (!this.host.isOn(discordbot.id)) return void await done('Weft has this app switched off.');
      if (!itemsOf(here, at).length) return void await done('There is no text or file in that message.');
      const known = this.db.query('SELECT 1 FROM posted WHERE key = ?').get(`${discordbot.id}:${here.channel_id}:${here.id}`);
      const posted = !known && await this.take(here, at, { at: this.host.now(), link: linkOf(here, d.guild_id) });
      await done(posted ? 'Your agent can see it now.' : 'Your agent already has it.');
    } catch (err) {
      await done('That did not work. Try again in a minute.');
      throw err;
    }
  }

  private async title(channel: string, guild: string) {
    const known = this.places.get(channel);
    if (known) return known;
    const [c, g] = await Promise.all([this.call<{ name?: string }>('GET', `/channels/${channel}`), this.call<{ name?: string }>('GET', `/guilds/${guild}`)]);
    const title = `#${c.name ?? 'kanál'} · ${g.name ?? 'Discord'}`;
    this.places.set(channel, title);
    return title;
  }

  /** The person's picture, once per picture; none when they have none or it cannot be had. */
  private async face(u: User) {
    if (!u.avatar) return '';
    const key = `${u.id}:${u.avatar}`;
    if (!this.faces.has(key)) {
      const got = await fetch(`${this.cdn}/avatars/${u.id}/${u.avatar}.png?size=96`, { signal: AbortSignal.timeout(10_000) }).catch(() => null);
      if (!got?.ok) return '';
      if (this.faces.size > 200) this.faces.clear();
      this.faces.set(key, Buffer.from(await got.arrayBuffer()).toString('base64'));
    }
    return this.faces.get(key)!;
  }

  // ---------------------------------------------------------------- what Karchi writes

  /** The homeserver's events (an appservice transaction): his messages in the bot's chats, each kept once. */
  async heardFromWeft(events: unknown[]) {
    let added = false;
    for (const ev of events as Ev[]) {
      if (ev?.type !== 'm.room.message' || ev.sender !== this.host.opts.matrix.admin || typeof ev.event_id !== 'string' || typeof ev.room_id !== 'string') continue;
      const c = (ev.content ?? {}) as Content;
      if (c[MARK] || !this.db.query('SELECT 1 FROM rooms WHERE room = ? AND connector = ?').get(ev.room_id, discordbot.id)) continue;
      if (this.db.query('SELECT 1 FROM bot_out WHERE event = ?').get(ev.event_id)) continue;
      const ts = typeof ev.origin_server_ts === 'number' ? ev.origin_server_ts : this.host.now();
      const to = this.host.now() - ts > HOUR ? 'Správa prišla k botovi až po hodine, tak ju už neposlal.' : this.target(ev.room_id, c);
      const bad = typeof to === 'string';
      this.db.query('INSERT INTO bot_out (event, room, channel, reply, text, created, state, done, error) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
        .run(ev.event_id, ev.room_id, bad ? '' : to.channel, bad ? null : to.reply, bad ? '' : to.text, ts, bad ? 'failed' : 'new', bad ? this.host.now() : null, bad ? to : '');
      if (bad) await this.tell(ev.event_id);
      else added = true;
    }
    if (added) void this.flush();
  }

  /** Where a message goes: under the one it answers, else to the chat of the newest one. Why not, when it cannot. */
  private target(room: string, c: Content): string | { channel: string; reply: string | null; text: string } {
    const rel = c['m.relates_to'];
    if (rel?.rel_type === 'm.replace') return 'Úpravu bot poslať nevie, platí pôvodná správa.';
    if (c.msgtype !== 'm.text' || typeof c.body !== 'string') return 'Cez bota ide zatiaľ len text.';
    const picked = rel?.['m.in_reply_to']?.event_id;
    const text = (picked ? plain(c.body) : c.body).trim();
    if (!text) return 'Prázdna správa sa neposiela.';
    if (text.length > MAX) return `Discord berie najviac ${MAX} znakov, správa neodišla.`;
    if (!this.token) return 'Bot nie je pripojený (Nastavenia → Účty → Discord bot).';
    const row = this.db.query<{ key: string }, [string, string, string]>(`SELECT key FROM posted WHERE room = ? AND (? = '' OR event = ?) ORDER BY ts DESC LIMIT 1`)
      .get(room, typeof picked === 'string' ? picked : '', typeof picked === 'string' ? picked : '');
    if (!row) return 'Na túto správu bot odpovedať nevie, vyber inú.';
    const [, sent, ...rest] = row.key.split(':');
    if (sent === 'sent') return `Túto správu si poslal z chatu, do ktorého bot písať nesmie. Odpovedz v Discorde: https://discord.com/channels/${rest.slice(0, 3).join('/')}`;
    return { channel: sent!, reply: picked ? rest[0]! : null, text };
  }

  /** Sends what waits, one at a time; marked `going` first, so nothing goes out twice across a restart. */
  flush() {
    this.sending ??= (async () => {
      for (;;) {
        const r = this.db.query<{ event: string; channel: string; reply: string | null; text: string }, []>("SELECT event, channel, reply, text FROM bot_out WHERE state = 'new' ORDER BY created LIMIT 1").get();
        if (!r || !this.token) return;
        this.db.query("UPDATE bot_out SET state = 'going', done = ? WHERE event = ?").run(this.host.now(), r.event);
        const [state, error] = await this.post(r);
        this.db.query('UPDATE bot_out SET state = ?, done = ?, error = ? WHERE event = ?').run(state, this.host.now(), error.slice(0, 300), r.event);
        console.log(`discord bot: message ${state}`);
        await this.tell(r.event);
      }
    })().finally(() => { this.sending = null; });
    return this.sending;
  }

  private async post(r: { event: string; channel: string; reply: string | null; text: string }): Promise<['sent' | 'failed' | 'unknown', string]> {
    const body = {
      content: r.text, allowed_mentions: { parse: [], replied_user: true },
      // The same nonce makes a second try the same message, not another one.
      nonce: new Bun.CryptoHasher('sha256').update(r.event).digest('hex').slice(0, 24), enforce_nonce: true,
      ...(r.reply ? { message_reference: { message_id: r.reply, fail_if_not_exists: false } } : {}),
    };
    for (let n = 1; ; n++) {
      try {
        await this.call('POST', `/channels/${r.channel}/messages`, body);
        return ['sent', ''];
      } catch (err) {
        if (err instanceof DiscordError && err.status < 500) return ['failed', refusal(err)];
        if (n === 3) return ['unknown', 'Discord neodpovedal.'];
        await Bun.sleep(2000 * n);
      }
    }
  }

  /** Every minute: one a restart cut is unsure, one still waiting goes unless it waited an hour, what Weft did not hear is said again. */
  async expire() {
    if (!this.sending) {
      this.db.query("UPDATE bot_out SET state = 'unknown', done = ?, error = 'Služba sa medzitým reštartovala.' WHERE state = 'going'").run(this.host.now());
      this.db.query("UPDATE bot_out SET state = 'failed', done = ?, error = 'Bot bol hodinu odpojený, správu už neposlal.' WHERE state = 'new' AND created < ?").run(this.host.now(), this.host.now() - HOUR);
      void this.flush();
    }
    for (const r of this.db.query<{ event: string }, [number]>("SELECT event FROM bot_out WHERE said = 0 AND state IN ('sent', 'failed', 'unknown') AND done > ?").all(this.host.now() - 24 * HOUR)) await this.tell(r.event);
    this.db.query("DELETE FROM bot_out WHERE state IN ('sent', 'failed', 'unknown') AND done < ?").run(this.host.now() - 30 * 24 * HOUR);
  }

  private async tell(event: string) {
    const r = this.db.query<{ room: string; state: 'sent' | 'failed' | 'unknown'; error: string }, [string]>('SELECT room, state, error FROM bot_out WHERE event = ?').get(event)!;
    const why = r.state === 'unknown' ? `Nevedno, či správa odišla: ${r.error} Pozri sa do Discordu.` : r.error;
    if (await say(this.host.opts.matrix, r.room, event, r.state, why, 'discord')) this.db.query('UPDATE bot_out SET said = 1 WHERE event = ?').run(event);
  }
}

/** The homeserver or Discord is away or slows us down: the same thing may work in a while. */
function passing(err: unknown) {
  if (err instanceof MatrixError || err instanceof DiscordError) return err.status >= 500 || err.status === 429;
  return typeof (err as { code?: unknown }).code === 'string' || (err as Error).name === 'TimeoutError'; // no connection
}

/** Discord's refusal in words (its JSON error codes). */
function refusal(err: DiscordError) {
  if (err.code === 50007) return 'Tento človek správy od bota neprijíma.';
  if (err.code === 50001 || err.code === 50013) return 'Bot v tomto kanáli písať nesmie.';
  if (err.code === 10003) return 'Tento chat na Discorde už nie je.';
  if (err.status === 429) return 'Discord bota práve brzdí, skús to o chvíľu.';
  if (err.status === 401) return FATAL[4004]!;
  return `Discord správu odmietol: ${err.message}`;
}
