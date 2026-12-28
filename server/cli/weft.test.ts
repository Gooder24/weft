// weft's own rules: CLI parsing, repeat flags, and calendar parity with app/src/calendar.ts.
process.env.TZ = 'Europe/Bratislava';
import { describe, expect, test } from 'bun:test';
import { Parser } from '../lib/args.ts';
import { alarmFrom, Fail, fold, HttpError, iso, linkClassify, linksIn, type Matrix, occurrences, parseWhen, Rooms, ruleFrom, search, sizeOf, summary, whom } from './weft.ts';
import * as z from './zoned.ts';

const GOLD = {
  fold: [['Peťo', 'peto'], ['ĽUBOŠ', 'lubos'], ['Straße', 'strasse'], ['ﬁ', 'fi'], ['İstanbul', 'istanbul'], ['Ǆ', 'ǆ'], ['', '']],
  summary: [[{}, '(odstránená)'], [{ body: null }, 'None'], [{ msgtype: 'm.file', body: 'a.pdf' }, '[Súbor: a.pdf]'],
    [{ msgtype: 'm.image', body: 'x', filename: 'y.jpg' }, '[Obrázok] x'], [{ body: '> a\n> b\n\n  text ' }, 'text'], [{ 'm.poll': { question: 'Q?' } }, 'Anketa: Q?'],
    [{ body: '> ↷ Forwarded\n> ahoj\n> #kanál • 2026-11-30 10:00 UTC' }, 'Preposlané z #kanál: ahoj']],
  links: [['pozri https://www.youtube.com/watch?v=x&t=1, a https://youtu.be/x).', ['https://www.youtube.com/watch?v=x&t=1']],
    ['<a href="https://a.sk">https://b.sk/c.PNG</a> https://ČUČO.sk/ľ?q=á#ž', ['https://xn--uo-dmab.sk/%C4%BE?q=%C3%A1#%C5%BE']],
    ['(https://e.sk/a_(b)) [https://e.sk/c] https://f.sk/😀', ['https://e.sk/a_(b)', 'https://e.sk/c', 'https://f.sk/']]],
  size: [[0, '1 kB'], [1, '1 kB'], [511, '1 kB'], [512, '1 kB'], [1535, '1 kB'], [1536, '2 kB'], [2560, '2 kB'], [1048575, '1024 kB'], [1048576, '1.0 MB'],
    [1101005, '1.1 MB'], [1153434, '1.1 MB'], [26214400, '25.0 MB']],
  classify: [['https://m.youtube.com/shorts/x', ['youtube', 'short']], ['https://www.instagram.com/stories/a/1', ['instagram', 'story']],
    ['https://vm.tiktok.com/x', ['tiktok', 'short_link']], ['https://fb.watch/x', ['facebook', 'video']], ['https://twitter.com/a/status/1', ['x', 'post']],
    ['https://example.com', ['web', 'page']]],
} as const;

describe('as weft.py', () => {
  test('fold', () => GOLD.fold.forEach(([s, want]) => expect(fold(s)).toBe(want)));
  test('summary', () => GOLD.summary.forEach(([c, want]) => expect(summary(c)).toBe(want)));
  test('links', () => GOLD.links.forEach(([t, want]) => expect(linksIn(t)).toEqual([...want])));
  test('size', () => GOLD.size.forEach(([n, want]) => expect(sizeOf(n)).toBe(want)));
  test('classify', () => GOLD.classify.forEach(([u, want]) => expect(linkClassify(u)).toEqual([...want])));
});

describe('repeat flags give the rules Weft’s editor writes', () => {
  const A = (k: Record<string, string | number | null> = {}) => ({ repeat: null, every: null, days: null, count: null, until: null, ...k });
  test('rules', () => {
    expect(ruleFrom(A())).toBeNull();
    expect(ruleFrom(A({ repeat: 'týždenne', days: 'st,pi', count: 5 }))).toEqual({ FREQ: 'WEEKLY', INTERVAL: 1, BYDAY: ['WE', 'FR'], COUNT: 5 });
    expect(ruleFrom(A({ repeat: 'pracovne' }))).toEqual({ FREQ: 'DAILY', INTERVAL: 1, BYDAY: ['MO', 'TU', 'WE', 'TH', 'FR'] });
    expect(ruleFrom(A({ repeat: 'mesacne', days: '3st', until: '2027-02-28' }))).toEqual({ FREQ: 'MONTHLY', INTERVAL: 1, BYDAY: ['3WE'], UNTIL: '20270228T225959Z' });
    expect((ruleFrom(A({ repeat: 'mesacne', days: '-1pi' })) as { BYDAY: string[] }).BYDAY).toEqual(['-1FR']);
    expect((ruleFrom(A({ repeat: 'tyzdenne', days: 'Št' })) as { BYDAY: string[] }).BYDAY).toEqual(['TH']);
    expect(ruleFrom(A({ repeat: 'denne', every: 2, count: 3 }))).toEqual({ FREQ: 'DAILY', INTERVAL: 2, COUNT: 3 });
    const old = { FREQ: 'WEEKLY', BYDAY: ['MO'], COUNT: 4 };
    expect(ruleFrom(A(), old)).toBe(old);
    expect(ruleFrom(A({ until: '2026-12-31' }), old)).toEqual({ FREQ: 'WEEKLY', BYDAY: ['MO'], UNTIL: '20261231T225959Z' });
    expect(ruleFrom(A({ repeat: 'nie' }), old)).toBeNull();
    for (const bad of [A({ repeat: 'občas' }), A({ count: 3 }), A({ repeat: 'tyzdenne', days: 'xx' })]) expect(() => ruleFrom(bad)).toThrow(Fail);
    expect([alarmFrom('15'), alarmFrom('nie'), alarmFrom(null)]).toEqual([15, '', null]);
  });
});

test('weft cal reads repeating events as Weft does (app/src/calendar.ts)', async () => {
  const C = (await import(String(new URL('../../app/src/calendar.ts', import.meta.url)))) as {
    occurrences: (e: unknown, from: number, to: number) => { start: number; end: number }[];
  };
  const L = (y: number, mo: number, d: number, h = 0, mi = 0) => z.local(y, mo, d, h, mi);
  const ev = (start: z.Zoned, end: z.Zoned, rule: unknown = null, ex: z.Zoned[] = [], allDay = false) =>
    ({ uid: 'x', title: 'x', start: iso(start), end: iso(end), allDay, rrule: rule, exdates: ex.map(iso) });
  const cases = [
    ev(L(2026, 11, 2, 17), L(2026, 11, 2, 18), { FREQ: 'WEEKLY', BYDAY: ['MO', 'WE'], COUNT: 10 }, [L(2026, 11, 18, 17)]),
    ev(L(2026, 11, 18, 9), L(2026, 11, 18, 10), { FREQ: 'MONTHLY', BYDAY: ['3WE'], UNTIL: '20270228T225959Z' }),
    ev(L(2026, 11, 27, 9), L(2026, 11, 27, 10), { FREQ: 'MONTHLY', BYDAY: ['-1FR'] }),
    ev(L(2026, 11, 30, 8), L(2026, 11, 30, 9), { FREQ: 'MONTHLY', BYDAY: ['MO', 'TU', 'WE', 'TH', 'FR'], BYSETPOS: [-1] }),
    ev(L(2026, 11, 16, 7), L(2026, 11, 16, 7, 30), { FREQ: 'DAILY', BYDAY: ['MO', 'TU', 'WE', 'TH', 'FR'] }),
    ev(L(2026, 10, 20, 8), L(2026, 10, 20, 9), { FREQ: 'DAILY', INTERVAL: 3, COUNT: 20 }), // across the clock change
    ev(L(2026, 1, 31, 12), L(2026, 1, 31, 13), { FREQ: 'MONTHLY' }), // no 31st in many months
    ev(L(2024, 2, 29), L(2024, 3, 1), { FREQ: 'YEARLY' }, [], true),
    ev(L(2026, 10, 24), L(2026, 10, 26), { FREQ: 'WEEKLY', INTERVAL: 2, UNTIL: '20270101' }, [], true),
    ev(L(2026, 3, 1, 10), L(2026, 3, 1, 11), { FREQ: 'YEARLY', BYMONTH: [3, 9], BYDAY: ['1SU'] }),
    ev(L(2020, 1, 6, 8), L(2020, 1, 6, 9), { FREQ: 'WEEKLY', BYDAY: 'MO,TH' }), // an old series: starts near the window
    ev(L(2026, 11, 20, 10), L(2026, 11, 20, 11)),
  ];
  const lo = L(2026, 10, 1), hi = L(2027, 12, 31);
  const ours = cases.map((c) => occurrences(c, lo, hi).map(([s, e]) => [iso(s), iso(e)]));
  const weft = cases.map((c) => C.occurrences(c, Date.parse(iso(lo)), Date.parse(iso(hi))).map((o) => [new Date(o.start).toISOString(), new Date(o.end).toISOString()]));
  expect(ours).toEqual(weft);
  expect(ours.flat().length).toBeGreaterThan(200);
});

test('a time in the spring gap is read as zoneinfo reads it', () => {
  expect(iso(parseWhen('2026-03-29 02:30')[0])).toBe('2026-03-29T01:30:00.000Z');
  expect(parseWhen('2026-03-29')[1]).toBe(true);
  expect(() => parseWhen('29.3.2026')).toThrow(Fail);
});

test('argparse: abbreviations, errors and help as Python prints them', () => {
  const p = new Parser('t', { description: 'd' });
  p.option('--from', { dest: 'frm' }).option('--file').flag('--yes').option('-n', { type: 'int', default: 3 });
  expect(p.parse(['--fr', 'x', '--y', '-n5'])).toMatchObject({ frm: 'x', yes: true, n: 5 });
  expect(() => p.parse(['--f', 'x'])).toThrow('ambiguous option: --f could match --from, --file');
  expect(() => p.parse(['-n', 'x'])).toThrow("argument -n: invalid int value: 'x'");
});

test('a chat whose short /sync holds only an edit still lists, with the edited text; an edit never outranks a message', () => {
  const rooms = new Rooms({} as Matrix);
  const room = () => ({ id: '!a', name: '#announcements', net: 'discord', bridge: '', members: new Map<string, string>(), last: null as { ts: number; sender: string; text: string; edit?: true } | null });
  const msg = (ts: number, body: string) => ({ type: 'm.room.message', origin_server_ts: ts, sender: '@e', content: { msgtype: 'm.text', body } });
  const edit = (ts: number, body: string) => ({ type: 'm.room.message', origin_server_ts: ts, sender: '@e',
    content: { msgtype: 'm.text', body: `* ${body}`, 'm.new_content': { msgtype: 'm.text', body }, 'm.relates_to': { rel_type: 'm.replace', event_id: '$x' } } });
  const only = room();
  rooms.apply(only, edit(20, 'Handicaps!'));
  expect(only.last).toEqual({ ts: 20, sender: '@e', text: 'Handicaps!', edit: true });
  const both = room();
  for (const ev of [msg(10, 'Handicaps'), edit(20, 'Handicaps!')]) rooms.apply(both, ev);
  expect(both.last).toEqual({ ts: 10, sender: '@e', text: 'Handicaps' });
  const later = room();
  for (const ev of [edit(20, 'staré'), msg(30, 'nové')]) rooms.apply(later, ev);
  expect(later.last).toEqual({ ts: 30, sender: '@e', text: 'nové' });
  const older = room(); // the edit of a newer post, then an older post
  for (const ev of [edit(20, 'staré'), msg(10, 'pôvodné')]) rooms.apply(older, ev);
  expect(older.last).toEqual({ ts: 10, sender: '@e', text: 'pôvodné' });
});

test('weft chats reads the last messages of a room whose limited /sync held none; a room it cannot read still lists the others', async () => {
  const member = { type: 'm.room.member', state_key: '@d', origin_server_ts: 5, content: { membership: 'join' } };
  const post = { type: 'm.room.message', origin_server_ts: 7, sender: '@e', content: { msgtype: 'm.text', body: 'Handicaps' } };
  const sync = { rooms: { join: { '!a': { timeline: { limited: true, events: [member] } }, '!gone': { timeline: { limited: true, events: [member] } },
    '!b': { timeline: { limited: true, events: [{ ...post, origin_server_ts: 9, content: { msgtype: 'm.text', body: 'b' } }] } } } } };
  const asked: string[] = [];
  const mx = { user: '@karchi:x', account: async () => ({}), call: async (_m: string, path: string) => {
    if (path.startsWith('/sync')) return sync;
    if (path === '/pushrules/') return {};
    asked.push(path.split('?')[0]!);
    if (path.includes('gone')) throw new HttpError(403, { errcode: 'M_FORBIDDEN' });
    return { chunk: [post] };
  } } as unknown as Matrix;
  const rooms = await new Rooms(mx).load();
  expect(rooms.rooms.get('!a')!.last).toEqual({ ts: 7, sender: '@e', text: 'Handicaps' });
  expect(rooms.rooms.get('!b')!.last?.text).toBe('b');
  expect(rooms.rooms.get('!gone')!.last).toBeNull();
  expect(asked.sort()).toEqual(['/rooms/%21a/messages', '/rooms/%21gone/messages']);
});

test('a chat read elsewhere up to an older message is unread, though the server counts nothing after the receipt', async () => {
  const post = (id: string, ts: number, msgtype = 'm.text', more = {}, type = 'm.room.message') => ({ type, event_id: id, origin_server_ts: ts, sender: '@e', content: { msgtype, body: id, ...more } });
  const edit = { 'm.new_content': { msgtype: 'm.text', body: 'x' }, 'm.relates_to': { rel_type: 'm.replace', event_id: '$1' } };
  const room = (on: string, events: unknown[], state: unknown[] = []) => ({ timeline: { events }, state: { events: state }, unread_notifications: { notification_count: 0 },
    ephemeral: { events: [{ type: 'm.receipt', content: { [on]: { 'm.read': { '@karchi:x': { ts: 99 } } } } }] } });
  const vinted = { type: 'm.bridge', state_key: '', content: { protocol: { id: 'vinted' } } };
  const join = { '!part': room('$1', [post('$1', 1), post('$2', 2)]), '!all': room('$2', [post('$1', 1), post('$2', 2)]),
    '!far': room('$0', [post('$2', 2)]), '!muted': room('$1', [post('$1', 1), post('$2', 2)]), '!notice': room('$1', [post('$1', 1), post('$2', 2, 'm.notice')]),
    '!before': room('$1', [post('$1', 1), post('$2', 2), post('$3', 3, 'm.notice')]), '!edit': room('$1', [post('$2', 2, 'm.text', edit)]), '!sticker': room('$1', [post('$1', 1), post('$2', 2, '', {}, 'm.sticker')]),
    '!answered': room('$1', [post('$1', 1), post('$2', 2), { ...post('$3', 3), sender: '@karchi:x' }, post('$4', 4, 'm.notice')]),
    '!thread': { ...room('$2', [post('$1', 1), post('$2', 2)]), ephemeral: { events: [{ type: 'm.receipt', content: { $2: { 'm.read': { '@karchi:x': { ts: 10, thread_id: 'main' } } }, $1: { 'm.read': { '@karchi:x': { ts: 99, thread_id: '$root' } } } } }] } },
    '!mails': room('$1', [post('$1', 1), post('$2', 2)], [vinted]), '!never': { timeline: { events: [post('$1', 1)] } } };
  const mx = { user: '@karchi:x', account: async () => ({}), call: async (_m: string, path: string) => path.startsWith('/sync') ? { rooms: { join } }
    : path === '/pushrules/' ? { global: { room: [{ rule_id: '!muted', actions: [] }] } } : post('$0', 0.5) } as unknown as Matrix;
  const rooms = await new Rooms(mx).load();
  const fresh = await Promise.all([...rooms.rooms].map(async ([id, it]) => [id, await rooms.isNew(id, it)]));
  expect(Object.fromEntries(fresh)).toEqual({ '!part': true, '!all': false, '!far': true, '!muted': true, '!notice': false, '!before': true, '!edit': false, '!sticker': false, '!answered': false, '!thread': false, '!mails': false, '!never': false });
});

test('loadSome fetches only unique Matrix room states with bounded concurrency and tolerates HTTP errors', async () => {
  const asked: string[] = [];
  let inFlight = 0, maxInFlight = 0;
  const mx = { user: '@karchi:x', account: async (k: string) => (k === 'sk.karchi.nicknames' ? { '!a': 'Ali' } : {}), call: async (_m: string, path: string) => {
    inFlight++;
    maxInFlight = Math.max(maxInFlight, inFlight);
    asked.push(path);
    await Bun.sleep(2);
    inFlight--;
    if (path.includes('gone')) throw new HttpError(404, { errcode: 'M_NOT_FOUND' });
    if (path.includes('limit')) throw new HttpError(429, { errcode: 'M_LIMIT_EXCEEDED' });
    return [{ type: 'm.room.name', state_key: '', content: { name: 'Alpha' } }];
  } } as unknown as Matrix;
  const rooms = await new Rooms(mx).loadSome(['!a', '!a', '!gone', '!limit', '!r1', '!r2', '!r3', '!r4', '!r5', '!r6', '!r7', 'mail:new', 'archive:gmail:1']);
  expect(maxInFlight).toBeLessThanOrEqual(6);
  expect(asked).toContain('/rooms/%21a/state');
  expect(asked).toContain('/rooms/%21gone/state');
  expect(asked).toContain('/rooms/%21limit/state');
  expect(rooms.title(rooms.rooms.get('!a')!)).toBe('Ali');
  expect(rooms.rooms.has('!gone')).toBe(false);
  expect(rooms.rooms.has('!limit')).toBe(false);
});

test('switched-off Discord servers skip /messages and /event/ fetches, and listing(needUnread=false) skips /event/', async () => {
  const member = { type: 'm.room.member', state_key: '@d', origin_server_ts: 5, content: { membership: 'join' } };
  const post = (id: string, ts: number) => ({ type: 'm.room.message', event_id: id, origin_server_ts: ts, sender: '@e', content: { msgtype: 'm.text', body: id } });
  const discord = (sid: string) => ({ type: 'm.bridge', state_key: '', content: { protocol: { id: 'discord' }, network: { id: sid, displayname: 'Srv' }, channel: { id: 'c1', displayname: 'chan' } } });
  const receipt = { events: [{ type: 'm.receipt', content: { $old: { 'm.read': { '@karchi:x': { ts: 99 } } } } }] };
  const join = {
    '!off_lim': { state: { events: [discord('s-off')] }, timeline: { limited: true, events: [member] } },
    '!off_msg': { state: { events: [discord('s-off')] }, timeline: { events: [post('$2', 2)] }, unread_notifications: { notification_count: 0 }, ephemeral: receipt },
    '!on_msg': { state: { events: [discord('s-on')] }, timeline: { events: [post('$2', 2)] }, unread_notifications: { notification_count: 0 }, ephemeral: receipt },
  };
  const asked: string[] = [];
  const mx = { user: '@karchi:x', account: async (k: string) => (k === 'sk.karchi.discord.servers' ? { off: { 's-off': 'Srv' } } : {}), call: async (_m: string, path: string) => {
    if (path.startsWith('/sync')) return { rooms: { join } };
    if (path === '/pushrules/') return {};
    asked.push(path.split('?')[0]!);
    return post('$old', 1);
  } } as unknown as Matrix;
  const rooms = await new Rooms(mx).load();
  expect(asked).toEqual([]); // !off_lim skipped /messages
  await rooms.listing(false, false, false);
  expect(asked).toEqual([]); // needUnread=false skipped /event/ for all rooms
  const rows = await rooms.listing(false, false, true);
  expect(rows.map((r) => r.room)).toEqual(['!on_msg']);
  expect(asked).toEqual(['/rooms/%21on_msg/event/%24old']); // !off_msg skipped /event/
});

test('search without --chat or --net loads only matched rooms without /sync and hides switched-off or unreadable Discord rooms', async () => {
  const discord = (sid: string) => ({ type: 'm.bridge', state_key: '', content: { protocol: { id: 'discord' }, network: { id: sid, displayname: 'Srv' }, channel: { id: 'c1', displayname: 'chan' } } });
  const asked: string[] = [];
  const origFetch = globalThis.fetch;
  globalThis.fetch = (async (url: string | URL | Request) => {
    asked.push(String(url));
    return new Response(JSON.stringify({ results: [] }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  }) as unknown as typeof fetch;
  try {
    const mx = {
      user: '@karchi:x', token: '', links: false, note: () => {},
      account: async (k: string) => (k === 'sk.karchi.nicknames' ? { '!hit': 'Peťo' } : k === 'sk.karchi.discord.servers' ? { off: { 's-off': 'Srv' } } : {}),
      call: async (_m: string, path: string) => {
        asked.push(path);
        if (path === '/search') {
          return { search_categories: { room_events: { results: [
            { result: { room_id: '!hit', origin_server_ts: 30, sender: '@u:x', content: { msgtype: 'm.text', body: 'ahoj' } } },
            { result: { room_id: '!off', origin_server_ts: 20, sender: '@u:x', content: { msgtype: 'm.text', body: 'skryte' } } },
            { result: { room_id: '!err', origin_server_ts: 10, sender: '@u:x', content: { msgtype: 'm.text', body: 'neznama' } } },
          ] } } };
        }
        if (path === '/rooms/%21hit/state') return [{ type: 'm.room.member', state_key: '@u:x', content: { membership: 'join', displayname: 'U' } }];
        if (path === '/rooms/%21off/state') return [discord('s-off')];
        if (path === '/rooms/%21err/state') throw new HttpError(500, { errcode: 'M_UNKNOWN' });
        throw new Error(`unexpected call: ${path}`);
      },
    } as unknown as Matrix;
    const hits = await search(mx, new Rooms(mx), 'ahoj', 5, null, null);
    expect(asked.some((p) => p.startsWith('/sync'))).toBe(false);
    expect(asked.filter((p) => p.startsWith('/')).sort()).toEqual(['/rooms/%21err/state', '/rooms/%21hit/state', '/rooms/%21off/state', '/search']);
    expect(hits.map((h) => ({ room: h.room, chat: h.chat, sender: h.sender, text: h.text }))).toEqual([
      { room: '!hit', chat: 'Peťo', sender: 'U', text: 'ahoj' },
    ]);
    // Also verify hidden EduPage notices are still filtered when room state fails and no Discord server is off
    const mxEdu = {
      user: '@karchi:x', token: '', links: false, note: () => {},
      account: async () => ({}),
      call: async (_m: string, path: string) => {
        if (path === '/search') {
          return { search_categories: { room_events: { results: [
            { result: { room_id: '!edu', origin_server_ts: 10, sender: '@u:x', content: { msgtype: 'm.notice', body: 'supl', 'sk.karchi.edupage': '1', 'sk.karchi.edupage.kind': 'substitution' } } },
          ] } } };
        }
        if (path === '/rooms/%21edu/state') throw new HttpError(500, { errcode: 'M_UNKNOWN' });
        throw new Error(`unexpected call: ${path}`);
      },
    } as unknown as Matrix;
    expect(await search(mxEdu, new Rooms(mxEdu), 'supl', 5, null, null)).toEqual([]);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('weft people: starts of words over name, nickname, group and town, his corrections first', () => {
  const map = {
    branches: [{ id: 'skaut', name: 'Skauti', subs: [{ id: 'ba', name: 'Bratislavskí skauti' }] }, { id: 'kocky', name: 'Cubing' }],
    people: [
      { id: '1', name: 'jankaa', alias: ['Janka'], b: ['skaut/ba'], place: 'Bratislava?', last: '2026-10', n: 9, rooms: ['!a:x', 'archive:instagram:inbox/janka_1'] },
      { id: '2', name: 'Eva Malá', b: ['kocky'], was: ['kocky'], last: '2026-12', n: 2 },
      { id: '3', name: 'Oto Skrytý', b: ['kocky'], place: 'Bratislava' },
    ],
  };
  const edits = { 1: { name: 'Jana Nová' }, 2: { place: 'Bratislava, Petržalka' }, 3: { hide: true } };
  const names = (q: string) => whom(map, edits, q).map((p) => p.name);
  expect(names('')).toEqual(['Eva Malá', 'Jana Nová']);
  expect(names('petrz')).toEqual(['Eva Malá']);
  expect(names('bratislava skaut')).toEqual(['Jana Nová']);
  expect(names('JANKAA')).toEqual(['Jana Nová']);
  expect(names('atislava')).toEqual([]);
  expect(whom(map, edits, 'jana')).toMatchObject([{ alias: ['jankaa', 'Janka'], place: 'Bratislava?', groups: ['Bratislavskí skauti'], room: '!a:x' }]);
  expect(whom(map, edits, 'eva')[0]!.groups).toEqual(['Cubing (predtým)']);
});
