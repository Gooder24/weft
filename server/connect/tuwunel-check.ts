// The phone's way back (outbox.ts) and the Discord bot (discord.ts) against a real, throwaway Tuwunel: the connector host
// as the service runs it, a paired stand-in phone over HTTP, a stand-in Discord, and Karchi writing through his own
// account. Nothing reaches a real account.
//   TUWUNEL=~/matrix-spike/bin/tuwunel bun tuwunel-check.ts
import { Database } from 'bun:sqlite';
import { existsSync, mkdtempSync, mkdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fakeDiscord, OWNER, TOKEN } from './fake-discord.ts';

const TUWUNEL = (process.env.TUWUNEL ?? 'tuwunel').replace(/^~/, process.env.HOME ?? '');
const base = mkdtempSync(join(tmpdir(), 'weft-outbox-'));
const free = () => { const s = Bun.serve({ port: 0, fetch: () => new Response() }); const p = s.port; s.stop(true); return p; };
const [hsPort, hostPort] = [free(), free()];
const hex = () => Buffer.from(crypto.getRandomValues(new Uint8Array(16))).toString('hex');
const [asToken, hsToken, dpToken, reg] = [hex(), hex(), hex(), hex()];
const discord = fakeDiscord();
const procs: Bun.Subprocess[] = [];
let failed = 0;
const check = (ok: boolean, what: string) => { console.log(`${ok ? 'PASS' : 'FAIL'} ${what}`); if (!ok) failed++; };

try {
  mkdirSync(join(base, 'appservices'));
  writeFileSync(join(base, 'appservices', 'connect.yaml'), `id: connect\nurl: http://127.0.0.1:${hostPort}\nas_token: ${asToken}\nhs_token: ${hsToken}
sender_localpart: connectbot\nrate_limited: false\nnamespaces:\n  users:\n  - regex: ^@connectbot:weft\\.test$\n    exclusive: true\n  - regex: ^@cx_.*:weft\\.test$\n    exclusive: true\n`);
  writeFileSync(join(base, 'appservices', 'doublepuppet.yaml'), `id: doublepuppet\nurl: null\nas_token: ${dpToken}\nhs_token: ${hex()}
sender_localpart: doublepuppet\nrate_limited: false\nnamespaces:\n  users:\n  - regex: ^@karchi:weft\\.test$\n    exclusive: false\n`);
  writeFileSync(join(base, 'tuwunel.toml'), ['[global]', 'server_name = "weft.test"', `database_path = "${join(base, 'db')}"`, 'address = ["127.0.0.1"]',
    `port = ${hsPort}`, 'allow_registration = true', `registration_token = "${reg}"`, 'allow_federation = false', 'log = "warn"',
    `appservice_dir = "${join(base, 'appservices')}"`, ''].join('\n'));
  procs.push(Bun.spawn([TUWUNEL, '-c', join(base, 'tuwunel.toml')], { stdout: Bun.file(join(base, 'hs.log')), stderr: 'pipe' }));
  const hs = `http://127.0.0.1:${hsPort}`;
  const until = async <T>(what: string, get: () => Promise<T | null | undefined | false>, ms = 30_000) => {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      const v = await get().catch(() => null);
      if (v) return v;
      await Bun.sleep(250);
    }
    throw new Error(`timed out: ${what}`);
  };
  await until('homeserver', async () => (await fetch(`${hs}/_matrix/client/versions`)).ok);

  const call = async (method: string, path: string, token: string, body?: unknown) => {
    const res = await fetch(`${hs}/_matrix/client/v3${path}`, { method, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
    return (await res.json()) as Record<string, unknown>;
  };
  // Karchi's own account, as Weft logs in.
  const first = await fetch(`${hs}/_matrix/client/v3/register`, { method: 'POST', body: JSON.stringify({ username: 'karchi', password: 'pw-test-only' }) }).then((r) => r.json()) as { session?: string };
  const made = await fetch(`${hs}/_matrix/client/v3/register`, { method: 'POST', body: JSON.stringify({ username: 'karchi', password: 'pw-test-only', auth: { type: 'm.login.registration_token', token: reg, session: first.session } }) }).then((r) => r.json()) as { access_token: string };
  const me = made.access_token;

  writeFileSync(join(base, 'reg.yaml'), `as_token: ${asToken}\nhs_token: ${hsToken}\n`);
  writeFileSync(join(base, 'puppet.yaml'), `as_token: ${dpToken}\n`);
  const archive = new Database(join(base, 'archive.db'), { create: true });
  archive.exec(`CREATE TABLE chats (id TEXT PRIMARY KEY, network TEXT, title TEXT, room TEXT, source TEXT NOT NULL);
    CREATE TABLE messages (id TEXT PRIMARY KEY, chat TEXT NOT NULL, ts INTEGER NOT NULL, sender TEXT NOT NULL, me INTEGER NOT NULL, body TEXT NOT NULL);`);
  archive.close();
  procs.push(Bun.spawn([process.execPath, join(import.meta.dir, 'main.ts')], {
    env: { ...process.env, ADMIN_MXID: '@karchi:weft.test', HOMESERVER: hs, REGISTRATION: join(base, 'reg.yaml'), DOUBLEPUPPET: join(base, 'puppet.yaml'),
      ARCHIVE_DB: join(base, 'archive.db'), CONNECT_STATE: join(base, 'connect.db'), CONNECT_PORT: String(hostPort), PHONE_URL: '',
      DISCORD_API: discord.api, DISCORD_CDN: discord.cdn },
    stdout: Bun.file(join(base, 'host.log')), stderr: Bun.file(join(base, 'host.err')),
  }));
  const host = `http://127.0.0.1:${hostPort}`;
  const post = async (path: string, token: string, body: unknown) => {
    const res = await fetch(`${host}${path}`, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    return (await res.json()) as Record<string, unknown>;
  };
  const code = await until('host', async () => (await post('/_connect/phones/code', me, {})).code as string);
  const phone = (await post('/_connect/phone/claim', '', { code, name: 'Test' })).token as string;
  const now = Date.now();
  await post('/_connect/phone/items', phone, { items: [
    { id: 'sms:1', kind: 'sms', ts: now - 60_000, address: '0900123456', name: 'Mama', text: 'Kedy prídeš?' },
    { id: 'n:com.app:1:a', kind: 'notification', ts: now - 30_000, app: 'com.app', appName: 'App', title: 'Jano', text: 'Ideš večer?' },
  ] });
  const state = new Database(join(base, 'connect.db'), { readonly: true });
  const room = (c: string) => state.query<{ room: string }, [string]>('SELECT room FROM rooms WHERE connector = ?').get(c)!.room;
  const [smsRoom, appRoom] = [room('sms'), room('phone')];
  const asked = state.query<{ event: string }, []>("SELECT event FROM posted WHERE key LIKE 'phone:n:%'").get()!.event;
  const say = (r: string, content: Record<string, unknown>) => call('PUT', `/rooms/${encodeURIComponent(r)}/send/m.room.message/t${hex()}`, me, content);
  const messages = async (r: string) => ((await call('GET', `/rooms/${encodeURIComponent(r)}/messages?dir=b&limit=50`, me)).chunk as { type: string; sender: string; content: Record<string, unknown> }[])
    .filter((e) => e.type === 'm.room.message');

  const sent = await say(smsRoom, { msgtype: 'm.text', body: 'O siedmej' });
  const out = await until('the SMS in the outbox', async () => ((await post('/_connect/phone/outbox', phone, { wait: 5 })).items as { id: string; kind: string; to: string; text: string }[]).at(0));
  check(out.id === sent.event_id && out.kind === 'sms' && out.to === '+421900123456' && out.text === 'O siedmej', 'Karchi\'s SMS reaches the phone through the homeserver\'s transaction');
  await post('/_connect/phone/outbox', phone, { done: [{ id: out.id, ok: true }] });
  const status = await call('GET', `/rooms/${encodeURIComponent(smsRoom)}/messages?dir=b&limit=50`, me);
  check((status.chunk as { type: string; sender: string; content: { status?: string; 'm.relates_to'?: { event_id?: string } } }[])
    .some((e) => e.type === 'com.beeper.message_send_status' && e.sender === '@connectbot:weft.test' && e.content.status === 'SUCCESS' && e.content['m.relates_to']?.event_id === out.id),
  'the phone\'s „sent“ is the bridge bot\'s send status Weft shows as ✓');
  const before = (await messages(smsRoom)).length;
  await post('/_connect/phone/items', phone, { items: [{ id: 'sms:2', kind: 'sms', ts: Date.now(), address: '+421 900 123 456', name: 'Mama', text: 'O siedmej', out: true }] });
  check((await messages(smsRoom)).length === before, 'its echo from the phone\'s SMS store posts nothing');

  await say(appRoom, { msgtype: 'm.text', body: 'Hej' });
  await until('the notice for an answer to nobody', async () => (await messages(appRoom)).some((e) => e.content.msgtype === 'm.notice' && String(e.content.body).startsWith('\u26a0\ufe0f Your message was not bridged: Odpovedz na konkrétnu správu')));
  check(true, 'a message in an app\'s chat that answers nothing is refused in the chat');
  const answer = await say(appRoom, { msgtype: 'm.text', body: '> <@cx_phone:weft.test> Ideš večer?\n\nÁno', 'm.relates_to': { 'm.in_reply_to': { event_id: asked } } });
  const reply = await until('the answer in the outbox', async () => ((await post('/_connect/phone/outbox', phone, { wait: 5 })).items as { id: string; kind: string; to: string; text: string }[]).at(0));
  check(reply.id === answer.event_id && reply.kind === 'reply' && reply.to === 'n:com.app:1:a' && reply.text === 'Áno', 'an answer goes to the notification it answers, without the quote');
  await post('/_connect/phone/outbox', phone, { done: [{ id: reply.id, ok: false, error: 'Táto notifikácia už v telefóne nie je.' }] });
  check((await messages(appRoom)).some((e) => e.content.msgtype === 'm.notice' && e.content.body === '\u26a0\ufe0f Your message was not bridged: Táto notifikácia už v telefóne nie je.'), 'what the phone could not send is said under it');
  check(((await post('/_connect/phone/outbox', phone, {})).items as unknown[]).length === 0, 'nothing is handed out again');

  // The Discord bot: its token as Settings give it, a person's message, the answer as the bot, and what it must not answer.
  const setBot = async (method: string, body?: unknown) => {
    const res = await fetch(`${host}/_connect/discord-bot`, { method, headers: { Authorization: `Bearer ${me}` }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: res.status, body: (await res.json()) as Record<string, unknown> };
  };
  check((await setBot('PUT', { token: TOKEN.replace('made', 'nope') })).status === 400 && !(await setBot('GET')).body.connected, 'a token Discord refuses is not kept');
  await setBot('PUT', { token: TOKEN });
  await until('the bot on the gateway', async () => (await setBot('GET')).body.live);
  const kept = statSync(join(base, 'discord-bot.json'));
  check((kept.mode & 0o777) === 0o600 && !JSON.stringify((await setBot('GET')).body).includes(TOKEN), 'the token is kept for the service alone and never given back');
  const ada = { id: '200', username: 'ada', global_name: 'Ada', avatar: 'abc' };
  const flake = (n: number) => String((BigInt(Date.now() - 1_420_070_400_000) << 22n) + BigInt(n));
  const [asks, elsewhere] = [flake(1), flake(2)];
  discord.dispatch('MESSAGE_CREATE', { id: asks, channel_id: '300', author: ada, content: 'Dá sa to exportovať?', timestamp: new Date().toISOString(), attachments: [], mentions: [], type: 0 });
  const dm = await until('the bot\'s chat', async () => state.query<{ room: string }, []>("SELECT room FROM rooms WHERE connector = 'discordbot'").get()?.room);
  const heard = await until('the message in it', async () => (await messages(dm)).find((e) => e.content.body === 'Dá sa to exportovať?'));
  const ghost = (await call('GET', `/profile/${encodeURIComponent(heard.sender)}`, me)) as { displayname?: string; avatar_url?: string };
  check(heard.sender.startsWith('@cx_') && ghost.displayname === 'Ada' && !!ghost.avatar_url, 'a message to the bot comes from its person, with their name and picture');
  await say(dm, { msgtype: 'm.text', body: 'Áno, do CSV' });
  const went = await until('the bot\'s answer at Discord', async () => discord.calls.find((c) => c.method === 'POST' && c.path === '/channels/300/messages'));
  check(went.body.content === 'Áno, do CSV', 'what Karchi writes there goes out as the bot');
  await until('its send status', async () => ((await call('GET', `/rooms/${encodeURIComponent(dm)}/messages?dir=b&limit=20`, me)).chunk as { type: string; content: { status?: string } }[]).some((e) => e.type === 'com.beeper.message_send_status' && e.content.status === 'SUCCESS'));
  discord.dispatch('INTERACTION_CREATE', { id: '1', token: 'itoken', type: 2, application_id: '800', user: OWNER, channel: { id: '301', type: 1 },
    data: { type: 3, target_id: elsewhere, resolved: { messages: { [elsewhere]: { id: elsewhere, channel_id: '301', author: { id: '201', username: 'grace' }, content: 'Pozrieš mi na to?', timestamp: new Date().toISOString(), attachments: [], mentions: [], type: 0 } } } } });
  const other = await until('the chat of a message sent from the menu', async () => state.query<{ room: string }, [string]>("SELECT room FROM rooms WHERE connector = 'discordbot' AND room <> ?").get(dm)?.room);
  await until('that message', async () => (await messages(other)).some((e) => e.content.body === 'Pozrieš mi na to?'));
  const posts = discord.calls.filter((c) => c.method === 'POST' && c.path.endsWith('/messages')).length;
  await say(other, { msgtype: 'm.text', body: 'Pozriem' });
  await until('the refusal with the link', async () => (await messages(other)).some((e) => e.content.msgtype === 'm.notice' && String(e.content.body).includes(`https://discord.com/channels/@me/301/${elsewhere}`)));
  check(discord.calls.filter((c) => c.method === 'POST' && c.path.endsWith('/messages')).length === posts, 'a message from a chat the bot is not in is never answered by it, the notice links to Discord');
  await setBot('DELETE');
  check(!(await setBot('GET')).body.connected && !existsSync(join(base, 'discord-bot.json')), 'taking the bot away deletes its token');
  state.close();
} catch (err) {
  console.log(`FAIL ${err instanceof Error ? err.message : err}`);
  failed++;
} finally {
  for (const p of procs) p.kill();
  discord.stop();
  await Promise.all(procs.map((p) => p.exited));
  if (failed) console.log(`logs kept in ${base}`);
  else rmSync(base, { recursive: true, force: true });
}
console.log(failed ? `${failed} FAILED` : 'ALL PASS');
process.exit(failed ? 1 : 0);
