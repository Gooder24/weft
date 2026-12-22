// bun test server/connect/discord.test.ts: Karchi's Discord bot against a stand-in for Discord and a small homeserver.
// Nothing here reaches Discord or a real account.
import { Database } from 'bun:sqlite';
import { afterEach, expect, test } from 'bun:test';
import { existsSync, mkdtempSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CONNECTORS } from './connectors/index.ts';
import { itemsOf, type Message } from './connectors/discordbot.ts';
import { DiscordBot } from './discord.ts';
import { BOT, fakeDiscord, OWNER, TOKEN } from './fake-discord.ts';
import { Host } from './host.ts';
import { Matrix } from './matrix.ts';

const cleanup: (() => void)[] = [];
afterEach(() => { for (const f of cleanup.splice(0).toReversed()) f(); });

async function until<T>(what: string, get: () => T | undefined | false | null, ms = 4000) {
  for (const end = Date.now() + ms; Date.now() < end; await Bun.sleep(10)) {
    const v = get();
    if (v) return v;
  }
  throw new Error(`timed out: ${what}`);
}

type Put = { room: string; type: string; user: string; ts: number; content: Record<string, any>; event: string };
async function setup() {
  const dir = mkdtempSync(join(tmpdir(), 'discord-bot-'));
  const puts: Put[] = [], rooms: Record<string, any>[] = [], names = new Map<string, string>();
  let n = 0;
  const hs = Bun.serve({
    port: 0,
    async fetch(req) {
      const url = new URL(req.url);
      const path = decodeURIComponent(url.pathname).replace('/_matrix/client/v3', '');
      if (path.includes('/media/')) return Response.json({ content_uri: `mxc://test/${++n}` });
      const body = (await req.json().catch(() => ({}))) as Record<string, any>;
      if (path === '/createRoom') return Response.json({ room_id: `!r${rooms.push(body)}:test` });
      if (path.endsWith('/displayname')) names.set(path.split('/')[2]!, body.displayname);
      const send = path.match(/^\/rooms\/([^/]+)\/send\/([^/]+)\//);
      if (!send) return Response.json({});
      const event = `$e${++n}`;
      puts.push({ room: send[1]!, type: send[2]!, user: url.searchParams.get('user_id')!, ts: Number(url.searchParams.get('ts')), content: body, event });
      return Response.json({ event_id: event });
    },
  });
  new Database(join(dir, 'archive.db'), { create: true }).close();
  const discord = fakeDiscord();
  const matrix = new Matrix(`http://127.0.0.1:${hs.port}`, 'as', 'puppet', '@me:test', '@connectbot:test');
  const file = join(dir, 'discord-bot.json');
  const files = new Map<string, Buffer>();
  const make = () => {
    const host = new Host({
      archive: join(dir, 'archive.db'), state: join(dir, 'connect.db'), matrix, connectors: CONNECTORS,
      get: async (url) => ({ url, headers: {}, status: files.has(url) ? 200 : 404, body: files.get(url) ?? Buffer.alloc(0) }),
    });
    const bot = new DiscordBot(host, file, discord.api, discord.cdn);
    cleanup.push(() => bot.close());
    return { host, bot };
  };
  cleanup.push(() => rmSync(dir, { recursive: true, force: true }), () => hs.stop(true), () => discord.stop());
  const { host, bot } = make();
  await bot.connect(TOKEN);
  await until('the gateway', () => bot.status().live);
  const said = () => puts.filter((p) => p.type === 'm.room.message' && p.user !== '@connectbot:test');
  /** Karchi writes in Weft; what Weft hears about it. */
  const write = async (b: DiscordBot, room: string, body: string, reply?: string, event = `$mine${++n}`) => {
    // The homeserver has a message a moment before the host wrote down that it posted it; nobody answers that fast.
    const newest = said().findLast((p) => p.room === room)?.event;
    if (newest) await until('the host to note its message', () => host.db.query('SELECT 1 FROM posted WHERE event = ?').get(newest));
    await b.heardFromWeft([{ type: 'm.room.message', event_id: event, room_id: room, sender: '@me:test', origin_server_ts: Date.now(),
      content: { msgtype: 'm.text', body, ...(reply ? { 'm.relates_to': { 'm.in_reply_to': { event_id: reply } } } : {}) } }]);
    return until('how it went', () => puts.find((p) => p.user === '@connectbot:test' && JSON.stringify(p.content['m.relates_to']).includes(`"${event}"`)));
  };
  return { discord, puts, rooms, names, said, write, bot, host, make, file, files };
}

let next = 1000;
const JANA = { id: '201', username: 'jana.dev', global_name: 'Jana' };
const msg = (over: Partial<Message> = {}): Message =>
  ({ id: String(++next), channel_id: '301', type: 0, author: JANA, content: 'the app crashes on start', timestamp: new Date().toISOString(), attachments: [], mentions: [], ...over });
const menu = (m: Message, by = OWNER, over = {}) => ({ id: '71', token: `t${m.id}`, type: 2, application_id: '800', user: by, channel: { id: m.channel_id, type: 1 },
  data: { type: 3, target_id: m.id, resolved: { messages: { [m.id]: m } } }, ...over });
const posts = (d: ReturnType<typeof fakeDiscord>) => d.calls.filter((c) => c.method === 'POST' && /^\/channels\/\d+\/messages$/.test(c.path));

test('the token is kept for this user only and never shown; the bot sets itself up; a wrong token changes nothing', async () => {
  const s = await setup();
  expect(statSync(s.file).mode & 0o777).toBe(0o600);
  expect(s.bot.status()).toEqual({ connected: true, live: true, error: '', name: 'agentbot', invite: 'https://discord.com/oauth2/authorize?client_id=800', content: false, command: 'Send to my agent' });
  expect(s.discord.calls.find((c) => c.path === '/applications/800/commands')?.body).toEqual({ name: 'Send to my agent', type: 3, integration_types: [0, 1], contexts: [0, 1, 2] });
  expect(Object.keys(s.discord.calls.find((c) => c.method === 'PATCH')?.body.integration_types_config)).toEqual(['0', '1']);
  await expect(s.bot.connect('wrong')).rejects.toThrow('401');
  expect(s.bot.status().live).toBe(true);
  s.bot.disconnect();
  expect(existsSync(s.file)).toBe(false);
  expect(s.bot.status()).toMatchObject({ connected: false, live: false, name: '' });
});

test('who writes to the bot is a chat of their own, and Karchi answers there as the bot, once', async () => {
  const s = await setup();
  const m = msg({ author: { ...JANA, avatar: 'abc' } });
  s.discord.dispatch('MESSAGE_CREATE', m);
  s.discord.dispatch('MESSAGE_CREATE', msg({ author: { ...JANA, id: '202' }, channel_id: '302', content: 'another Jana' }));
  s.discord.dispatch('MESSAGE_CREATE', msg({ author: BOT, content: 'my own' }));
  const [first, second] = await until('both', () => s.said().length === 2 && s.said());
  expect(s.rooms.map((r) => [r.name, r.initial_state[0].content.protocol.id, r.initial_state[0].content['com.beeper.room_type']])).toEqual([['Jana', 'discordbot', 'dm'], ['Jana', 'discordbot', 'dm']]);
  expect(first!.user).not.toBe(second!.user); // two people of one name
  expect(first!.content).toMatchObject({ msgtype: 'm.text', body: 'the app crashes on start' });

  expect((await s.write(s.bot, first!.room, 'Fixed in 1.2 @everyone')).content.status).toBe('SUCCESS');
  await s.write(s.bot, first!.room, 'and this one', first!.event);
  expect(posts(s.discord).map((c) => [c.path, c.body.content, c.body.allowed_mentions.parse, c.body.message_reference?.message_id])).toEqual([
    ['/channels/301/messages', 'Fixed in 1.2 @everyone', [], undefined], ['/channels/301/messages', 'and this one', [], m.id]]);

  // The homeserver hands the same transaction over again: nothing goes out twice.
  await s.write(s.bot, first!.room, 'only once', undefined, '$same');
  await s.write(s.bot, first!.room, 'only once', undefined, '$same');
  expect(posts(s.discord)).toHaveLength(3);
});

test('a refusal says why; Discord down for a moment gets the same message again, not a second one', async () => {
  const s = await setup();
  s.discord.dispatch('MESSAGE_CREATE', msg());
  const room = (await until('the message', () => s.said()[0])).room;
  s.discord.answers.push({ status: 403, body: { code: 50007, message: 'Cannot send messages to this user' } });
  expect((await s.write(s.bot, room, 'hey')).content.body).toBe('⚠️ Your message was not bridged: Tento človek správy od bota neprijíma.');
  s.discord.answers.push({ status: 502, body: {} });
  expect((await s.write(s.bot, room, 'again')).content.status).toBe('SUCCESS');
  const [, a, b] = posts(s.discord);
  expect(a!.body.nonce).toBe(b!.body.nonce);
  expect(b!.body.enforce_nonce).toBe(true);
  expect((await s.write(s.bot, room, 'x'.repeat(2001))).content.body).toContain('2000');
  expect(posts(s.discord)).toHaveLength(3);
});

test('„Send to my agent“ in a chat of two people brings the message with its author, only for Karchi, and the bot does not answer it', async () => {
  const s = await setup();
  const m = msg({ channel_id: '555', content: 'login is broken since the update' });
  s.discord.dispatch('INTERACTION_CREATE', menu(m, { id: '666', username: 'stranger' }));
  s.discord.dispatch('INTERACTION_CREATE', menu({ ...m, author: OWNER }));
  s.discord.dispatch('INTERACTION_CREATE', menu(m));
  const got = await until('the message', () => s.said()[0]);
  expect(got.content).toMatchObject({ body: 'login is broken since the update', 'sk.karchi.connect': { sent: `https://discord.com/channels/@me/555/${m.id}` } });
  expect(s.rooms).toHaveLength(1);
  expect(s.rooms[0]!.name).toBe('Jana');
  const back = () => s.discord.calls.filter((c) => c.path.startsWith('/interactions/')).map((c) => [c.body.type, c.body.data.flags, c.body.data.content]);
  expect(back()).toEqual([[4, 64, 'This app only takes messages from its owner.'], [4, 64, 'That one is yours. Pick a message someone else wrote.'], [5, 64, undefined]]);
  const done = () => s.discord.calls.filter((c) => c.path.startsWith('/webhooks/800/')).map((c) => c.body.content);
  await until('its answer', () => done().length === 1);
  s.discord.dispatch('INTERACTION_CREATE', menu(m));
  await until('the second', () => done().length === 2);
  expect(done()).toEqual(['Your agent can see it now.', 'Your agent already has it.']);
  expect(s.said()).toHaveLength(1);

  expect((await s.write(s.bot, got.room, 'on it')).content.body).toContain(`Odpovedz v Discorde: https://discord.com/channels/@me/555/${m.id}`);
  expect(posts(s.discord)).toHaveLength(0);
});

test('a server gives only what mentions Karchi or the bot, in the channel\'s chat', async () => {
  const s = await setup();
  s.discord.dispatch('MESSAGE_CREATE', msg({ guild_id: '401', channel_id: '402', content: '' }));
  s.discord.dispatch('MESSAGE_CREATE', msg({ guild_id: '401', channel_id: '402', content: `<@${BOT.id}> any news <:wave:123>?`, mentions: [BOT] }));
  s.discord.dispatch('MESSAGE_CREATE', msg({ guild_id: '401', channel_id: '402', content: '', mentions: [OWNER] })); // Discord hides its words from the bot
  const [a, b] = await until('both', () => s.said().length === 2 && s.said());
  expect(s.rooms.map((r) => r.name)).toEqual(['#general · Dev server']);
  expect(a!.content).toMatchObject({ body: '@agentbot any news :wave:?', 'm.mentions': { user_ids: ['@me:test'] } });
  expect(b!.content.body).toContain('https://discord.com/channels/401/402/');
});

test('files come as files; one that cannot be had is said', async () => {
  const s = await setup();
  s.files.set('https://cdn.test/a.png', Buffer.from('png'));
  s.discord.dispatch('MESSAGE_CREATE', msg({ content: 'look', attachments: [
    { filename: 'a.png', url: 'https://cdn.test/a.png', size: 3, content_type: 'image/png', width: 20, height: 10 }, { filename: 'b.log', url: 'https://cdn.test/b.log', size: 9 }] }));
  const all = await until('all three', () => s.said().length === 3 && s.said());
  expect(all.map((p) => [p.content.msgtype, p.content.body])).toEqual([['m.text', 'look'], ['m.image', 'a.png'], ['m.text', '[b.log: súbor sa nepodarilo stiahnuť]']]);
  expect(all[1]!.content).toMatchObject({ url: 'mxc://test/' + all[1]!.content.url.split('/').at(-1), info: { mimetype: 'image/png', size: 3, w: 20, h: 10 } });
  expect(all[0]!.ts < all[1]!.ts && all[1]!.ts < all[2]!.ts).toBe(true);
});

test('what came while the service was down comes after it: by a resume, or from the chats themselves when Discord forgot the session', async () => {
  const s = await setup();
  const m = msg();
  s.discord.dispatch('MESSAGE_CREATE', m);
  await until('the first', () => s.said()[0]);
  await until('its number kept', () => s.host.db.query<{ value: string }, []>("SELECT value FROM kv WHERE key = 'discordbot'").get()?.value.includes('"seq":2'));
  s.bot.close();
  s.discord.dispatch('MESSAGE_CREATE', msg({ content: 'while you were away' }));
  const again = s.make().bot;
  await again.start();
  await until('the missed one', () => s.said().length === 2);
  expect(s.said()[1]!.content.body).toBe('while you were away');
  expect(s.discord.state.ops.filter((op) => op === 2)).toHaveLength(1); // one sign-in, then a resume

  again.close();
  s.discord.state.forget = true;
  s.discord.stored.set('301', [m, { ...msg({ content: 'much later' }) }]);
  const third = s.make().bot;
  await third.start();
  await until('from the chat', () => s.said().length === 3, 9000); // Discord wants 1 to 5 s before the new sign-in
  expect(s.said()[2]!.content.body).toBe('much later');
}, 15_000);

test('a message sent from the menu weeks later is news with its date; one forwarded inside Discord and a bot\'s card have their words', () => {
  const at = Date.UTC(2026, 11, 22, 10);
  const [old] = itemsOf(msg({ timestamp: '2026-12-01T10:00:00Z' }), { dm: true }, at);
  expect([old!.ts, old!.item.text]).toEqual([at, '[1. 12. 2026] the app crashes on start']);
  const [fwd] = itemsOf(msg({ content: '', message_snapshots: [{ message: { content: 'original words' } }] }), { dm: true });
  expect(fwd!.item.text).toBe('original words');
  expect(itemsOf(msg({ content: '' }), { dm: true })).toEqual([]);
  const [news] = itemsOf(msg({ content: '', embeds: [{ type: 'rich', author: { name: 'octo' }, title: 'Issue opened: crash', description: 'It crashes', fields: [{ name: 'Label', value: 'bug' }], url: 'https://example.com/1' }] }), { dm: true });
  expect(news!.item.text).toBe('octo\nIssue opened: crash\nIt crashes\nLabel: bug\nhttps://example.com/1'); // a bot's card
  expect(itemsOf(msg({ content: 'https://example.com', embeds: [{ type: 'link', title: 'Example' }] }), { dm: true })[0]!.item.text).toBe('https://example.com'); // a link's preview is not
});
