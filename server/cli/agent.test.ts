// What agents get wrong with weft, as cases: each one below failed on a real command line before (2026-12: a live
// message's id given to `weft file`, --json after the command, an empty or a misspelt name), and what must never happen
// (a client of `weft mcp` sending something). The real command against a pretend homeserver; every person is made up.
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { open } from '../archive/db.ts';
import { handle, TOOLS } from './mcp.ts';
import { closest, isBot, kindOf, waiting, type Said } from './waiting.ts';
import { command } from './weft.ts';

type Json = Record<string, unknown>;
const ME = '@you:x', MIN = 60_000, NOW = Date.now();
const id = (name: string) => `!${name}${'0'.repeat(43 - name.length)}`;
type Line = [minutesAgo: number, who: string, text: string, more?: Json];
type Room = { net: string; dm?: boolean; name?: string; people: Record<string, string>; lines: Line[]; account?: Json };

const hi = { 'm.mentions': { user_ids: [ME] } };
const photo = { msgtype: 'm.image', filename: 'vystup.png', url: 'mxc://x/foto', info: { mimetype: 'image/png', size: 2048 } };
const ROOMS: Record<string, Room> = {
  [id('jana')]: { net: 'whatsapp', dm: true, people: { '@whatsapp_1:x': 'Jana Nová' }, lines: [[90, ME, 'Som doma'], [60, '@whatsapp_1:x', 'Mozes mi poslat ten rozvrh'], [59, '@whatsapp_1:x', '?']] },
  [id('ivan')]: { net: 'messenger', dm: true, people: { '@facebook_2:x': 'Ivan Starý' }, lines: [[50, '@facebook_2:x', 'Prídeš?'], [40, ME, 'Prídem']] },
  [id('eva')]: { net: 'instagram', dm: true, people: { '@instagram_3:x': 'Eva Biela' }, lines: [[30, '@instagram_3:x', 'Ďakujem veľmi pekne 🙏']] },
  [id('olga')]: { net: 'instagram', dm: true, people: { '@instagram_4:x': 'Oľga Malá' }, lines: [[20, '@instagram_4:x', 'Vidíme sa zajtra', { react: true }]] },
  [id('igor')]: { net: 'whatsapp', dm: true, people: { '@whatsapp_5:x': 'Igor Tichý' }, lines: [[10, '@whatsapp_5:x', 'Kedy ideš?']], account: { low: true } },
  [id('helper')]: { net: 'discord', dm: true, people: { '@discord_6:x': 'Helper (bot)' }, lines: [[5, '@discord_6:x', 'Can you rate this server?']] },
  [id('tim')]: { net: 'discord', name: 'Tím', people: { '@discord_7:x': 'kubko', '@discord_8:x': 'nela' }, lines: [
    [200, ME, 'Dal som to tam', { id: '$moje' }], [120, '@discord_7:x', 'Kto má čas?'], [100, '@discord_8:x', 'Nejde mi to spustiť', { 'm.relates_to': { 'm.in_reply_to': { event_id: '$moje' } } }], [80, '@discord_7:x', 'a mne tiež', hi]] },
  // Karchi's own Discord bot: a person's chat has the connector host's bot in it too, and its notice about a message that did not go.
  [id('rado')]: { net: 'discordbot', dm: true, people: { '@connectbot:x': 'connectbot', '@cx_discordbot_1:x': 'Rado Testovací' }, lines: [[72, '@cx_discordbot_1:x', 'appka mi padá pri štarte'], [71, '@connectbot:x', '⚠️ Your message was not bridged: nejde to', { msgtype: 'm.notice' }]] },
  [id('foto')]: { net: 'messenger', dm: true, people: { '@facebook_9:x': 'Jana Novák' }, lines: [[3000, '@facebook_9:x', '', { ...photo, id: '$fotka' }], [2990, ME, 'Pekné']] },
};
const NET: Record<string, string> = { messenger: 'facebookgo', whatsapp: 'whatsapp', instagram: 'instagramgo', discord: 'discordgo', discordbot: 'discordbot' };

let asked: string[] = [], put: unknown = null;
let server: ReturnType<typeof Bun.serve>, dir = '';

function eventsOf(rid: string) {
  const r = ROOMS[rid]!, out: Json[] = [];
  r.lines.forEach(([ago, who, body, more = {}], i) => {
    const { react, id: own, ...rest } = more;
    const event_id = (own as string) ?? `$${rid.slice(1, 5)}${i}`, at = NOW - ago * MIN;
    out.push({ type: 'm.room.message', event_id, sender: who, origin_server_ts: at, content: { msgtype: 'm.text', body, ...rest } });
    if (react) out.push({ type: 'm.reaction', event_id: `${event_id}r`, sender: ME, origin_server_ts: at + MIN, content: { 'm.relates_to': { rel_type: 'm.annotation', event_id, key: '👍' } } });
  });
  return out;
}
const stateOf = (rid: string): Json[] => [
  { type: 'm.bridge', state_key: 'b', content: { protocol: { id: NET[ROOMS[rid]!.net] }, channel: { id: rid }, ...(ROOMS[rid]!.dm ? { 'com.beeper.room_type': 'dm' } : {}) } },
  ...(ROOMS[rid]!.name ? [{ type: 'm.room.name', state_key: '', content: { name: ROOMS[rid]!.name } }] : []),
  ...[[ME, 'You'], ...Object.entries(ROOMS[rid]!.people)].map(([u, displayname]) => ({ type: 'm.room.member', state_key: u, content: { membership: 'join', displayname } })),
];

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'weft-agent-'));
  writeFileSync(join(dir, 'token'), 'tok');
  open(join(dir, 'archive.db')).close(); // an empty archive: never the real one of the machine this runs on
  server = Bun.serve({ hostname: '127.0.0.1', port: 0, async fetch(req) {
    const url = new URL(req.url), p = decodeURIComponent(url.pathname).replace('/_matrix/client/v3', '');
    asked.push(`${req.method} ${p}`);
    const json = (o: unknown, status = 200) => Response.json(o, { status });
    if (p === '/account/whoami') return json({ user_id: ME });
    if (p === '/joined_rooms') return json({ joined_rooms: Object.keys(ROOMS) });
    if (p === '/pushrules/') return json({ global: {} });
    if (p.endsWith('/account_data/sk.karchi.inbox')) return json(Object.fromEntries(Object.entries(ROOMS).filter(([, r]) => r.account).map(([k, r]) => [k, r.account])));
    if (req.method === 'PUT' && p.includes('/account_data/')) return (put = await req.json()), json({});
    if (p === '/sync') return json({ rooms: { join: Object.fromEntries(Object.keys(ROOMS).map((k) => [k, { state: { events: stateOf(k) }, timeline: { events: eventsOf(k).filter((e) => e.type === 'm.room.message').slice(-5) } }])) } });
    if (p === '/_archive/chats') return json({ chats: [{ id: 'archive:instagram:inbox/ivan_1', title: 'Ivan Starý', network: 'instagram', last: { ts: NOW - 9e9, sender: 'Ivan Starý', body: 'dávno' } }] });
    if (p === '/_archive/search') return json({ results: [] });
    if (p === '/search') {
      const { rooms } = ((await req.json()) as { search_categories: { room_events: { filter: { rooms?: string[] } } } }).search_categories.room_events.filter;
      const results = (rooms ?? Object.keys(ROOMS)).flatMap((k) => eventsOf(k).filter((e) => String((e.content as Json).body).includes('Prídem')).map((e) => ({ result: { ...e, room_id: k } })));
      return json({ search_categories: { room_events: { results } } });
    }
    // The WhatsApp bridge: Jana has a chat, 420608123456 is there without one, nobody else is.
    if (p === '/whatsapp/_matrix/provision/v3/resolve_identifier/421905111222') return json({ id: '421905111222', name: 'Jana Nová', dm_room_mxid: Object.keys(ROOMS)[0] });
    if (p === '/whatsapp/_matrix/provision/v3/resolve_identifier/420608123456') return json({ id: '420608123456', name: 'Predajca' });
    if (p === '/whatsapp/_matrix/provision/v3/create_dm/420608123456') return json({ dm_room_mxid: Object.keys(ROOMS)[0] });
    if (req.method === 'POST' && p.endsWith('/join')) return json({});
    if (req.method === 'PUT' && p.includes('/send/m.room.message/')) return (put = await req.json()), json({ event_id: '$new' });
    if (p === '/_matrix/client/v1/media/download/x/foto') return new Response('PNG');
    const m = /^\/rooms\/([^/]+)\/(state|messages|event)(?:\/(.+))?$/.exec(p);
    if (m && ROOMS[m[1]!]) {
      if (m[2] === 'state') return json(stateOf(m[1]!));
      if (m[2] === 'messages') return json({ chunk: eventsOf(m[1]!).reverse() });
      const ev = eventsOf(m[1]!).find((e) => e.event_id === m[3]);
      if (ev) return json(ev);
    }
    return json({ errcode: 'M_NOT_FOUND' }, 404);
  } });
});
afterAll(() => {
  server.stop(true);
  rmSync(dir, { recursive: true, force: true });
});
beforeEach(() => {
  asked = [];
  put = null;
});

async function weft(args: string[], input?: string) {
  const base = `http://127.0.0.1:${server.port}`;
  const p = Bun.spawn([process.execPath, join(import.meta.dir, 'weft.ts'), ...args], {
    stdin: input === undefined ? 'ignore' : new Blob([input]), stdout: 'pipe', stderr: 'pipe',
    env: { ...process.env, TZ: 'Europe/Bratislava', HS: base, ARCHIVE: base, LINKS: base, BRIDGES: base, ARCHIVE_DB: join(dir, 'archive.db'), TOKEN_FILE: join(dir, 'token'), NAMES_FILE: join(dir, 'names.json') },
  });
  const [out, err, code] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited]);
  return { out, err, code };
}

describe('weft send wa:NUMBER', () => {
  const T = ['Dobrý deň'];
  test('without --yes it opens no chat and sends nothing; an unknown number and half a number say so', async () => {
    const [dry, nobody, half] = await Promise.all([weft(['send', 'wa:+420 608 123 456', ...T]), weft(['send', 'wa:0905999999', ...T]), weft(['send', 'wa:608123456', ...T])]);
    expect(dry.out).toContain('NEODOSLANÉ. Odišlo by do nového chatu: Predajca (whatsapp, +420608123456)');
    expect(nobody.err).toContain('+421905999999 nie je na WhatsAppe');
    expect(half.err).toContain('nie je celé číslo');
    expect(asked.filter((x) => x.includes('create_dm') || x.includes('/send/') || x.endsWith('/join'))).toEqual([]);
    expect(put).toBeNull();
  });
  test('--yes opens the chat and sends once; a known number uses its chat', async () => {
    const { out, code } = await weft(['send', 'wa:+420608123456', '--yes', '-'], 'Dobrý deň');
    expect([code, out]).toEqual([0, expect.stringContaining('odoslané do')]);
    expect(put).toMatchObject({ body: 'Dobrý deň' });
    expect(asked.filter((x) => x.includes('create_dm') || x.includes('/send/')).length).toBe(2);
    asked = [];
    await weft(['send', 'wa:0905 111 222', ...T, '--yes']);
    expect(asked.some((x) => x.includes('create_dm'))).toBe(false);
    expect(asked.filter((x) => x.includes('/send/')).length).toBe(1);
  });
});

describe('weft waiting', () => {
  test('lists who had the last word or mentioned him, those who asked first; thanks, bots and low chats apart', async () => {
    const { out } = await weft(['waiting']);
    const who = out.trimEnd().split('\n').map((l) => l.split('  —  ')[0]!.trim().split(/\s{2,}|\s(?=whatsapp|discord)/).slice(1).join(' '));
    expect(who).toEqual(['question whatsapp Jana Nová (2 správy)', 'problem discord kubko · Tím (2 správy)', 'message discordbot Rado Testovací', '']);
    expect(out).toContain('Mozes mi poslat ten rozvrh / ?');
    expect(out).toContain('+ 1 s poďakovaním');
    expect(asked.every((a) => a.startsWith('GET '))).toBe(true);
  });
  test('--all adds the thanks, --net keeps one network', async () => {
    const rows = JSON.parse((await weft(['waiting', '--all', '--net', 'instagram', '--json'])).out) as Json[];
    expect(rows.map((r) => [r.who, r.kind])).toEqual([['Eva Biela', 'ack']]);
  });
  test('what the words are', () => {
    const kinds: Record<string, string[]> = {
      question: ['?', 'Kedy prídeš', 'co je to', 'Hej vies kde to je', 'marek mozes prist', 'can you check it', 'Je niekto doma'],
      problem: ['Nejde mi prihlásenie', 'the app crashed again', 'nefunguje to?'],
      request: ['Pošli mi to prosím', 'zavolaj mi', 'please take a look'],
      message: ['Už idem', 'ako som vravel, prídem', 'no idea, they both work there'],
      ack: ['Kk', 'oukej', 'Ďakujem veľmi pekne 🙏', '😂', 'ok super, dik', 'Sure np!'],
      hello: ['Ahoj', 'hey yo'],
      file: ['[Obrázok]', 'https://example.org/x', 'Incoming call. Use the WhatsApp app to answer.', 'This image can only be replayed once. Use the Instagram app to view.'],
    };
    for (const [kind, texts] of Object.entries(kinds)) for (const t of texts) expect([t, kindOf(t)]).toEqual([t, kind]);
    expect(['Helper (bot)', 'Carl-bot', 'Bot', 'Abbot', 'Robot Marek'].map(isBot)).toEqual([true, true, true, false, false]);
  });
  test('his word or his reaction ends it, in any order of messages', () => {
    const m = (ts: number, me: boolean, text: string, more: Partial<Said> = {}): Said => ({ id: `$${ts}`, ts, room: '!a', me, sender: me ? 'Ja' : 'Jana', text, ...more });
    expect(waiting([m(2, false, 'Kedy?'), m(1, true, 'Ahoj'), m(3, false, 'Haló')], true)).toMatchObject({ kind: 'question', since: 2, ts: 3, count: 2, before: 'Ahoj' });
    expect(waiting([m(1, false, 'Kedy?'), m(2, true, 'Zajtra')], true)).toBeNull();
    expect(waiting([m(1, false, 'Kedy?', { reacted: true })], true)).toBeNull();
    expect(waiting([m(1, false, 'Kedy?')], false)).toBeNull();
    expect(waiting([m(1, false, 'Kedy?', { names: true }), m(2, false, 'nič')], false)).toMatchObject({ count: 1 });
  });
});

describe('one chat', () => {
  test('its short id reads it alone, without asking for every room', async () => {
    const { out } = await weft(['read', '!jana0000', '-n', '1']);
    expect(out).toContain('# Jana Nová (!jana0000)');
    expect(asked).not.toContain('GET /sync');
  });
  test('an empty name and an unknown one say what to do; a close one is named', async () => {
    const [none, off, near] = await Promise.all([weft(['read', '']), weft(['read', 'Xaver Qwer']), weft(['read', 'Oľga Mala Ova'])]);
    expect([none.code, off.code, near.code]).toEqual([1, 1, 1]);
    expect(none.err).toContain('prázdne meno');
    expect(off.err).toContain('weft search');
    expect(near.err).toContain('podobné: Oľga Malá');
    expect(closest('ivan stary', [['stary ivan', 'Starý Ivan'], ['eva', 'Eva']])).toEqual(['Starý Ivan']);
  });
  test('two chats of one name: reading takes the live one and names the other, writing refuses', async () => {
    const [r, d, part] = await Promise.all([weft(['read', 'Ivan Starý']), weft(['draft', 'Ivan Starý', 'ahoj']), weft(['draft', 'Jana Nov', 'ahoj'])]);
    expect(r.out).toContain('Prídem');
    expect(r.err).toContain('archive:instagram:inbox/ivan_1');
    expect([d.code, part.code]).toEqual([1, 1]);
    expect(part.err).toMatch(/sedí na 2 chatov.*!jana0000/s);
    expect(put).toBeNull();
  });
  test('--json anywhere before --, one line per item; text after -- is text', async () => {
    expect(command(['read', 'Jana', '--json']).json).toBe(true);
    expect(command(['--json', 'read', 'Jana']).json).toBe(true);
    expect(command(['draft', 'Jana', '--', '--json'])).toMatchObject({ json: false, text: ['--json'] });
    const { out } = await weft(['chats', '--net', 'instagram', '--json']);
    expect(out.trim().split('\n')).toHaveLength(2 + (JSON.parse(out) as unknown[]).length);
  });
  test('search in a chat only the archive has asks the archive for that chat, never the homeserver', async () => {
    const { code, err } = await weft(['search', 'dávno', '--chat', 'archive:instagram:inbox/ivan_1']);
    expect([code, err]).toEqual([0, '']);
    expect(asked).toContain('GET /_archive/search');
    expect(asked).not.toContain('POST /search');
  });
  test('search --net keeps one network and refuses an unknown one', async () => {
    const [m, w, bad] = await Promise.all([weft(['search', 'Prídem', '--net', 'messenger']), weft(['search', 'Prídem', '--net', 'whatsapp']), weft(['search', 'x', '--net', 'insta'])]);
    expect(m.out).toContain('Ivan Starý');
    expect(w.out).not.toContain('Ivan Starý');
    expect(bad.err).toContain('sú: messenger, instagram');
  });
});

describe('weft file', () => {
  test('takes the id weft read printed for a live message', async () => {
    const read = await weft(['read', '!foto0000']);
    expect(read.out).toContain("(weft file '$fotka', 2 kB)");
    const [all, one, none, empty] = await Promise.all([weft(['file', '$fotka']), weft(['file', '$fotka', '--chat', '!foto0000']), weft(['file', '$niet']), weft(['file', ''])]);
    expect([all.out, one.out]).toEqual(['PNG', 'PNG']);
    expect(none.err).toContain('v živých chatoch nie je');
    expect(empty.err).toContain('prázdne id');
  });
});

describe('weft mcp', () => {
  const META = { _meta: { 'io.modelcontextprotocol/protocolVersion': '2026-07-28' } };
  const call = (n: number, name: string, args: Json, modern = true) => ({ jsonrpc: '2.0', id: n, method: 'tools/call', params: { name, arguments: args, ...(modern ? META : {}) } });
  const never = async () => { throw new Error('ran'); };

  test('answers a client that shakes hands and one that does not', async () => {
    const old = await handle({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18' } }, never) as { result: Json };
    expect(old.result).toMatchObject({ protocolVersion: '2025-06-18', serverInfo: { name: 'weft' } });
    expect(await handle({ jsonrpc: '2.0', method: 'notifications/initialized' }, never)).toBeNull();
    expect(await handle({ jsonrpc: '2.0', id: 2, method: 'server/discover', params: META }, never)).toMatchObject({ result: { resultType: 'complete', supportedVersions: ['2026-07-28', '2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'] } });
    expect(await handle({ jsonrpc: '2.0', id: 3, method: 'tools/list', params: { _meta: { 'io.modelcontextprotocol/protocolVersion': '2031-01-01' } } }, never)).toMatchObject({ error: { code: -32022 } });
    expect(await handle({ jsonrpc: '2.0', id: 4, method: 'nope' }, never)).toMatchObject({ error: { code: -32601 } });
  });
  test('refuses what is not in the table before weft runs', async () => {
    const text = async (name: string, args: Json) => ((await handle(call(1, name, args), never)) as { result: { isError: boolean; content: { text: string }[] } }).result;
    expect(await text('read', { chat: 'Jana', send: true })).toMatchObject({ isError: true, content: [{ text: 'unknown argument send (chat, limit)' }] });
    expect(await text('read', {})).toMatchObject({ isError: true, content: [{ text: 'chat is required' }] });
    expect(await text('draft', { chat: 'Jana', text: '-' })).toMatchObject({ isError: true });
    expect(await text('chats', { limit: 0 })).toMatchObject({ isError: true });
    expect(await handle(call(1, 'send', { chat: 'Jana', text: 'x' }), never)).toMatchObject({ error: { code: -32602 } });
  });
  test('an argument that looks like a flag stays a value', () => {
    for (const t of TOOLS) {
      const a = Object.fromEntries(Object.entries(t.props).map(([k, p]) => [k, p.type === 'integer' ? 3 : p.type === 'boolean' ? true : '--now']));
      const got = command(t.argv(a, '--me'));
      expect([t.name, got.cmd]).toEqual([t.name, t.name]);
      for (const [k, v] of Object.entries(a)) if (k !== 'days') expect(JSON.stringify(got)).toContain(JSON.stringify(v));
    }
  });
  test('every tool against the server: it reads, and writes only the drafts', async () => {
    const lines = [call(1, 'waiting', {}), call(2, 'chats', { name: 'jana' }), call(3, 'read', { chat: 'Ivan Starý' }), call(4, 'search', { words: 'Prídem' }),
      { jsonrpc: '2.0', id: 7, method: 'initialize', params: { protocolVersion: '2025-06-18', clientInfo: { name: 'claude-code', title: 'Claude Code' } } },
      call(5, 'draft', { chat: '!jana0000', text: 'Pošlem večer' }, false), call(6, 'read', { chat: 'Xaver' })];
    const { out, code } = await weft(['mcp'], `${lines.map((l) => JSON.stringify(l)).join('\n')}\n{zle\n`);
    expect(code).toBe(0);
    const got = new Map(out.trim().split('\n').map((l) => JSON.parse(l) as { id: number | null; result?: { isError: boolean; content: { text: string }[] }; error?: Json }).map((r) => [r.id, r]));
    const said = (n: number) => got.get(n)!.result!.content[0]!.text;
    expect(got.size).toBe(8);
    expect(got.get(null)!.error).toMatchObject({ code: -32700 });
    expect(said(1)).toContain('Jana Nová');
    expect(said(2)).toContain('Jana Novák');
    expect(said(3)).toMatch(/archive:instagram:inbox\/ivan_1.*Prídem/s); // what a terminal gets on standard error is in the answer
    expect(said(4)).toContain('Ivan Starý');
    expect(got.get(6)!.result!.isError).toBe(true);
    expect((put as { items: Json[] }).items).toMatchObject([{ room: id('jana'), body: 'Pošlem večer', by: 'Claude Code' }]);
    const wrote = asked.filter((a) => !a.startsWith('GET ') && a !== 'POST /search');
    expect(new Set(wrote)).toEqual(new Set([`PUT /user/${ME}/account_data/sk.karchi.drafts`]));
  });
});
