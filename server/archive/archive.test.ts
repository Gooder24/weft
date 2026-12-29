import { afterAll, describe, expect, test } from 'bun:test';
import { Database } from 'bun:sqlite';
import { createHash } from 'node:crypto';
import { linkSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Call } from '../lib/hs.ts';
import { Beeper, BadPiece, OtherOffset } from './beeper.ts';
import { BRIDGES, bridgeState, fetchMore } from './bridges.ts';
import { acceptsGzip, conversations, etagMatches, historyPage, joinChat, linkChat, messageExtras, messagePolls, roomStats, search, unlinkChat } from './core.ts';
import { cloneTo, open, write } from './db.ts';
import { dedupe } from './dedupe.ts';
import { Archive, config } from './index.ts';
import { archiveTitles } from './discord.ts';
import { exportText } from './local.ts';
import { draft, jpegOrientation, pillowFormat } from './media.ts';
import { mirrorRoom } from './mirror.ts';
import { importBeeper } from './beeper-import.ts';
import { importInstagram } from './instagram.ts';

import { digest } from './importing.ts';
import { importMessenger } from './messenger.ts';
import { pyDumps } from '../lib/py.ts';
import { Reader } from './query-worker.ts';
import { zip } from './zip-fixture.ts';

const dir = mkdtempSync(join(tmpdir(), 'archive-test-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const ME = '@karchi:test';

/** A fresh archive.db: one old Instagram chat (export) and one live room with an older export below it. */
function archive(name: string) {
  const c = open(join(dir, `${name}.db`));
  c.exec('PRAGMA synchronous = OFF');
  c.run("INSERT INTO chats VALUES ('ig1', 'instagram', 'Janka', NULL, 'instagram-export')");
  c.run("INSERT INTO chats VALUES ('!room:test', 'messenger', 'Fero', '!room:test', 'matrix')");
  c.run("INSERT INTO chats VALUES ('fb1', 'messenger', 'Fero', '!room:test', 'messenger-export')");
  for (let i = 0; i < 30; i++) c.run('INSERT INTO messages VALUES (?, ?, ?, ?, ?, ?)', [`ig1:${i}`, 'ig1', 1_700_000_000_000 + i * 60_000, 'Janka', i % 2, `ahoj ${i} čau`]);
  c.run("INSERT INTO messages VALUES ('$a', '!room:test', 1700000100000, 'Fero', 0, 'zajtra o piatej')");
  c.run("INSERT INTO messages VALUES ('fb1:1', 'fb1', 1690000000000, 'Fero', 0, 'stará správa')");
  return c;
}

describe('the chat list', () => {
  // It is made again after every new message: a walk over the whole collected history
  // read more than the unit's memory keeps, some 300 MB from the disk each time (2026-12-24).
  test('never walks the collected history, nor does a question for a few of its messages', () => {
    const file = join(dir, 'chat-list.db');
    const first = open(file);
    first.exec(`CREATE TABLE history_data (message TEXT PRIMARY KEY, network TEXT NOT NULL, account TEXT NOT NULL,
      chat TEXT NOT NULL, remote_id TEXT NOT NULL, raw TEXT NOT NULL)`);
    first.close();
    const c = open(file); // an archive made before the index gets it when it is opened
    const asked: string[] = [];
    const spy = new Proxy(c, { get: (t, k) => k === 'query' ? (sql: string) => (asked.push(sql), t.query(sql)) : Reflect.get(t, k).bind?.(t) ?? Reflect.get(t, k) });
    conversations(spy);
    const plan = (table: string) => asked.flatMap((sql) => c.query(`EXPLAIN QUERY PLAN ${sql}`).values().map((r) => String(r[3]))).filter((l) => l.split(' ')[1] === table);
    expect(plan('h')).toEqual(['SCAN h USING COVERING INDEX history_data_whatsapp']);
    asked.length = 0;
    messagePolls(spy, Array.from({ length: 200 }, (_, i) => `m${i}`));
    expect(c.query(`EXPLAIN QUERY PLAN ${asked.at(-1)}`).values(...Array(200).fill('m')).map((r) => String(r[3]))).toEqual(['SEARCH history_data USING INDEX sqlite_autoindex_history_data_1 (message=?)']);
    c.close();
  });
});

describe('the old Discord chats', () => {
  test('each by its newest message, never by a walk over all of them', () => {
    const c = archive('discord-titles');
    c.exec(`CREATE TABLE history_data (message TEXT PRIMARY KEY, network TEXT NOT NULL, account TEXT NOT NULL,
      chat TEXT NOT NULL, remote_id TEXT NOT NULL, raw TEXT NOT NULL)`);
    for (const [chat, channel, account] of [['d1', 'ch1', 'me'], ['d2', 'ch2', 'me'], ['d3', 'ch3', 'other']] as const) {
      c.run("INSERT INTO chats VALUES (?, 'discord', ?, NULL, 'history')", [chat, `chat ${chat}`]);
      for (const n of [2, 3, 1]) {
        c.run('INSERT INTO messages VALUES (?, ?, ?, ?, 0, ?)', [`${chat}:${n}`, chat, n * 1000, 'Fero', 'ahoj']);
        c.run("INSERT INTO history_data VALUES (?, 'discord', ?, ?, ?, '{}')", [`${chat}:${n}`, account, channel, String(n)]);
      }
    }
    const asked: string[] = [];
    const spy = new Proxy(c, { get: (t, k) => k === 'query' ? (sql: string) => (asked.push(sql), t.query(sql)) : Reflect.get(t, k).bind?.(t) ?? Reflect.get(t, k) });
    expect([...archiveTitles(spy, 'me')].sort()).toEqual([
      ['ch1', { chat: 'd1', title: 'chat d1', ts: 3000 }], ['ch2', { chat: 'd2', title: 'chat d2', ts: 3000 }]]);
    const plan = c.query(`EXPLAIN QUERY PLAN ${asked.at(-1)}`).values('me').map((r) => String(r[3]));
    expect(plan.filter((l) => l.split(' ')[1] === 'h')).toEqual(['SEARCH h USING INDEX sqlite_autoindex_history_data_1 (message=?)']);
    c.close();
  });
});

describe('search', () => {
  test('words by their start, newest first, at most the limit; the homeserver\'s own rows left to Weft', () => {
    const c = archive('search');
    const hits = search(c, 'Ahoj ca', 5);
    expect(hits.map((h) => h.id)).toEqual(['ig1:29', 'ig1:28', 'ig1:27', 'ig1:26', 'ig1:25']);
    expect(hits[0]).toMatchObject({ room: 'archive:ig1', me: true, body: 'ahoj 29 čau' });
    expect(search(c, 'zajtra', 10)).toEqual([]);
    expect(search(c, 'stará', 10).map((h) => h.room)).toEqual(['!room:test']);
    expect(search(c, '!!', 10)).toEqual([]);
    // One chat's own: the newest hits of other chats never push its old ones out of the limit.
    const all = search(c, 'ahoj', 500);
    for (const room of new Set(all.map((h) => h.room as string))) expect(search(c, 'ahoj', 2, 1, room)).toEqual(all.filter((h) => h.room === room).slice(0, 2));
    expect(search(c, 'ahoj', 5, undefined, 'archive:nikto')).toEqual([]);
  });

  test('hits of the same millisecond come by their ids, whichever was stored first', () => {
    const c = archive('search-ties');
    for (const id of ['ig1:t-b', 'ig1:t-c', 'ig1:t-a']) c.run('INSERT INTO messages VALUES (?, ?, ?, ?, ?, ?)', [id, 'ig1', 1_800_000_000_000, 'Janka', 0, 'rovnako naraz']);
    expect(search(c, 'rovnako', 2).map((h) => h.id)).toEqual(['ig1:t-c', 'ig1:t-b']);
  });

  test('a common word, walked newest first, gives what sorting its matches gives', () => {
    const c = archive('search-walk');
    const T = 1_700_000_000_000;
    const add = (id: string, chat: string, ts: number, body = 'ahoj znova') => c.run('INSERT INTO messages VALUES (?, ?, ?, ?, ?, ?)', [id, chat, ts, 'Fero', 0, body]);
    c.run("INSERT INTO chats VALUES ('br', 'messenger', 'Fero', '!room:test', 'bridge')");
    c.run("INSERT INTO chats VALUES ('ige', 'instagram', 'Fero', '!room:test', 'instagram-export')");
    c.run("INSERT INTO chats VALUES ('hist', 'whatsapp', 'Fero', '!room:test', 'history')");
    add('bridge:1', 'br', T - 500_000);          // the bridge's page: the room's floor
    add('ige:below', 'ige', T - 900_000);        // an export below the floor: shown
    add('ige:above', 'ige', T - 100_000);        // above it: the homeserver or the bridge has it
    add('fb1:dup', 'fb1', T - 500_000);          // Messenger's export of the bridge's message: once
    add('fb1:own', 'fb1', T - 700_000);
    add('hist:1', 'hist', T + 50_000);           // the history store's copy of a message Matrix has: hidden
    add('hist:2', 'hist', T + 70_000);
    add('$native', '!room:test', T + 50_000, 'ahoj na serveri');
    c.run("INSERT INTO history_native VALUES ('hist:1', '$native')");
    for (const id of ['ig1:x', 'ig1:z', 'ig1:y']) add(id, 'ig1', T + 60_000); // the millisecond of ig1:1
    const sorted = search(c, 'ahoj', 500, Infinity).map((h) => h.id);
    expect(sorted).toHaveLength(37);
    expect(sorted.slice(0, 3)).toEqual(['ig1:29', 'ig1:28', 'ig1:27']);
    expect(sorted.filter((id) => !/^ig1:\d+$/.test(String(id)))).toEqual(['hist:2', 'ig1:z', 'ig1:y', 'ig1:x', 'bridge:1', 'fb1:own', 'ige:below']);
    const matches = 41; // every message with „ahoj“, shown or not: where the two ways switch
    for (const from of [1, matches - 1, matches, matches + 1]) {
      for (const limit of [1, 5, 37, 100, 500]) expect(search(c, 'ahoj', limit, from).map((h) => h.id)).toEqual(sorted.slice(0, limit));
    }
    expect(search(c, 'ahoj znova', 500, 1)).toEqual(search(c, 'ahoj znova', 500, Infinity));
    c.run('DROP INDEX messages_ts'); // an archive.db from before the index still answers
    expect(search(c, 'ahoj', 500, 1).map((h) => h.id)).toEqual(sorted);
  });
});

describe("the card's stats", () => {
  const T = 1_700_000_000_000;
  /** An empty archive with these chats [id, room, source] and messages [id, chat, ts, me]. */
  function stats(name: string, chats: [string, string | null, string][], messages: [string, string, number | bigint, number][]) {
    const c = open(join(dir, `stats-${name}.db`));
    for (const [id, room, source] of chats) c.run('INSERT INTO chats VALUES (?, ?, ?, ?, ?)', [id, 'instagram', 'Janka', room, source]);
    for (const [id, chat, ts, me] of messages) c.run('INSERT INTO messages VALUES (?, ?, ?, ?, ?, ?)', [id, chat, ts, 'Janka', me, 'ahoj']);
    return c;
  }

  test('messages of the same millisecond count in the order of their ids, whichever was stored first', () => {
    const chats: [string, string | null, string][] = [['!r:test', '!r:test', 'matrix']];
    const rows: [string, string, number, number][] = [['a', '!r:test', T, 0], ['b', '!r:test', T + 10, 1], ['c', '!r:test', T + 10, 0], ['d', '!r:test', T + 20, 1]];
    const want = { total: 4, me: 2, them: 2, first: T, reply: { them: 0, me: 10 } };
    expect(roomStats(stats('ties', chats, rows), ['!r:test'])).toMatchObject(want);
    expect(roomStats(stats('ties-reversed', chats, rows.toReversed()), ['!r:test'])).toMatchObject(want);
    // the other way round at that millisecond: Karchi answered at once, the person never did
    const swapped = rows.map(([id, chat, ts, me]): [string, string, number, number] => [id, chat, ts, id === 'b' ? 0 : id === 'c' ? 1 : me]);
    expect(roomStats(stats('ties-swapped', chats, swapped.toReversed()), ['!r:test'])).toMatchObject({ total: 4, reply: { them: null, me: 0 } });
  });

  test('an export counts whole without a bridge, and only below the first message the bridge or the homeserver has', () => {
    const exported: [string, string, number, number][] = [['e1', 'ex', T, 0], ['e2', 'ex', T + 1000, 1], ['e3', 'ex', T + 2000, 0]];
    const alone = stats('no-bridge', [['ex', '!r:test', 'instagram-export']], exported);
    expect(roomStats(alone, ['!r:test'])).toMatchObject({ total: 3, me: 1, them: 2 });
    const below = stats('bridge-below', [['ex', '!r:test', 'instagram-export'], ['br', '!r:test', 'bridge'], ['!r:test', '!r:test', 'matrix']],
      [...exported, ['bridge:1', 'br', T + 1500, 1], ['$m', '!r:test', T + 5000, 0]]);
    expect(roomStats(below, ['!r:test'])).toMatchObject({ total: 4, me: 2, them: 2, first: T }); // e1, e2, the bridge's, the homeserver's
    // a room asked together with another keeps its own floor
    const two = stats('two-rooms', [['ex', '!r:test', 'instagram-export'], ['br', '!r:test', 'bridge'], ['ex2', '!s:test', 'instagram-export']],
      [...exported, ['bridge:1', 'br', T + 1500, 1], ['f1', 'ex2', T + 3000, 0], ['f2', 'ex2', T + 4000, 0]]);
    expect(roomStats(two, ['!r:test', '!s:test'])).toMatchObject({ total: 5, me: 2, them: 3 });
  });

  test('an old chat without a room has no floor, also when a native chat carries its archive name', () => {
    const c = stats('null-room', [['ex', null, 'instagram-export'], ['nat', 'archive:ex', 'matrix']],
      [['e1', 'ex', T + 9000, 0], ['$n', 'nat', T, 1]]);
    expect(roomStats(c, ['archive:ex'])).toMatchObject({ total: 2, me: 1, them: 1 });
  });

});

describe('a page of history', () => {
  const T = 1_700_000_000_000;
  function room(name: string, chats: [string, string | null, string][], messages: [string, string, number | bigint][]) {
    const c = open(join(dir, `page-${name}.db`));
    for (const [id, r, source] of chats) c.run('INSERT INTO chats VALUES (?, ?, ?, ?, ?)', [id, 'instagram', 'Janka', r, source]);
    for (const [id, chat, ts] of messages) c.run('INSERT INTO messages VALUES (?, ?, ?, ?, ?, ?)', [id, chat, ts, 'Janka', 0, id]);
    return c;
  }
  /** Every page of the room, as Weft asks for them: older than the last row of the page before. */
  function pages(c: Database, r: string, where: string, limit: number) {
    const out: string[][] = [];
    let before = 2 ** 62, id = '';
    for (;;) {
      const rows = historyPage(c, r, where, [], before, id, limit);
      if (rows.length) out.push(rows.map((x) => String(x[0])));
      if (rows.length < limit) return out;
      before = Number(rows.at(-1)![1]);
      id = String(rows.at(-1)![0]);
    }
  }

  test('the chats of a room read as one history, newest first, a millisecond shared across chats by id', () => {
    const c = room('two', [['h', '!r:test', 'history'], ['x', '!r:test', 'instagram-export'], ['other', '!s:test', 'history']],
      [['h1', 'h', T], ['x2', 'x', T + 1], ['h3', 'h', T + 2], ['h4', 'h', T + 2], ['z9', 'x', T + 2], ['o1', 'other', T + 5]]);
    expect(pages(c, '!r:test', "c.source != 'matrix'", 2)).toEqual([['z9', 'h4'], ['h3', 'x2'], ['h1']]);
    expect(pages(c, '!r:test', "c.source != 'matrix'", 200)).toEqual([['z9', 'h4', 'h3', 'x2', 'h1']]);
    expect(pages(c, '!r:test', "c.source = 'history'", 2)).toEqual([['h4', 'h3'], ['h1']]); // narrowed before the limit
    expect(pages(c, '!none:test', "c.source != 'matrix'", 2)).toEqual([]);
  });

  test('an old chat without a room pages under its archive name', () => {
    const c = room('null', [['ex', null, 'instagram-export']], [['e1', 'ex', T], ['e2', 'ex', T + 1], ['e3', 'ex', T + 1]]);
    expect(pages(c, 'archive:ex', "c.source != 'matrix'", 2)).toEqual([['e3', 'e2'], ['e1']]);
  });

  test('a room of very many chats still pages', () => {
    const n = 60;
    const c = room('many', Array.from({ length: n }, (_, i): [string, string, string] => [`c${i}`, 'archive:c0', 'instagram-export']),
      Array.from({ length: n }, (_, i): [string, string, number] => [`m${String(i).padStart(2, '0')}`, `c${i}`, T + i]));
    expect(pages(c, 'archive:c0', "c.source != 'matrix'", 25).map((p) => [p[0], p.at(-1), p.length])).toEqual([['m59', 'm35', 25], ['m34', 'm10', 25], ['m09', 'm00', 10]]);
  });
});

describe('old chats', () => {
  test('a mail with a one-time code says so, read from the whole mail, also when the code is past the preview', () => {
    const c = archive('codes');
    c.run("INSERT INTO chats VALUES ('g1', 'gmail', 'ty@example.com · Overenie prihlásenia', NULL, 'gmail')");
    c.run("INSERT INTO chats VALUES ('g2', 'gmail', 'ty@example.com · Novinky', NULL, 'gmail')");
    c.run("INSERT INTO chats VALUES ('g3', 'gmail', 'ty@example.com · Prihlásenie', NULL, 'gmail')");
    const far = `${'Dobrý deň, toto je dlhý úvod o vašom účte. '.repeat(20)}\nTvoj overovací kód je 482913.`;
    c.run('INSERT INTO messages VALUES (?, ?, ?, ?, ?, ?)', ['g1:1', 'g1', Date.now() - 60_000, 'Účet', 0, far]);
    c.run('INSERT INTO messages VALUES (?, ?, ?, ?, ?, ?)', ['g2:1', 'g2', Date.now() - 50_000, 'Kód', 0, 'Kód #412: Rust na mikrokontroléroch']);
    c.run('INSERT INTO messages VALUES (?, ?, ?, ?, ?, ?)', ['g3:1', 'g3', Date.now() - 40_000, 'Ty', 1, 'Môj kód je 123456']);
    const by = new Map(conversations(c).map((x) => [x.id, (x.last as { code?: boolean; body: string })]));
    expect(by.get('archive:g1')!.body.length).toBe(500);
    expect(by.get('archive:g1')!.code).toBe(true);
    expect(by.get('archive:g2')!.code).toBe(false);
    expect(by.get('archive:g3')!.code).toBeUndefined(); // his own mail: no word on it
    expect(by.get('archive:ig1')!.code).toBeUndefined(); // not mail
    c.run("INSERT INTO chats VALUES ('g4', 'gmail', 'ty@example.com · Starý kód', NULL, 'gmail')");
    c.run('INSERT INTO messages VALUES (?, ?, ?, ?, ?, ?)', ['g4:1', 'g4', Date.now() - 50 * 86_400_000, 'Účet', 0, 'Tvoj overovací kód je 482913.']);
    expect((conversations(c).find((x) => x.id === 'archive:g4')!.last as { code?: boolean }).code).toBeUndefined(); // too old to read
  });

  test('a link moves the conversation into the live room, unlink brings it back', () => {
    const c = archive('link');
    expect(conversations(c).map((x) => x.id)).toEqual(['archive:ig1']);
    expect(write(c, () => linkChat(c, 'archive:ig1', '!ig:test'))).toBe(true);
    expect(conversations(c)).toEqual([]);
    expect(write(c, () => linkChat(c, 'archive:ig1', '!ig:test'))).toBe(false);
    expect(unlinkChat(c, 'ig1')).toBe(true);
    expect(conversations(c).map((x) => x.id)).toEqual(['archive:ig1']);
    expect(write(c, () => linkChat(c, 'archive:ig1', '!ig:test'))).toBe(true); // unlinked by hand, linked again by Weft
  });
});

describe('mail gone from the mailbox', () => {
  test('a thread shows its newest mail still there, one with every mail gone leaves the list, search keeps them', () => {
    const c = archive('gone');
    c.run("INSERT INTO chats VALUES ('gmail:a:t1', 'gmail', 'me@x.example · Dražba', 'archive:gmail:a:t1', 'gmail')");
    c.run("INSERT INTO chats VALUES ('gmail:a:t2', 'gmail', 'me@x.example · Zľava', 'archive:gmail:a:t2', 'gmail')");
    c.run("INSERT INTO messages VALUES ('gmail:a:1', 'gmail:a:t1', 1710000000000, 'Shop <news@shop.example>', 0, 'prvá dražba')");
    c.run("INSERT INTO messages VALUES ('gmail:a:2', 'gmail:a:t1', 1710000060000, 'Shop <news@shop.example>', 0, 'druhá dražba')");
    c.run("INSERT INTO messages VALUES ('gmail:a:3', 'gmail:a:t2', 1710000120000, 'Shop <news@shop.example>', 0, 'zľava týždňa')");
    const last = () => Object.fromEntries(conversations(c).map((x) => [x.id, (x.last as { id: string }).id]));
    expect(last()).toMatchObject({ 'archive:gmail:a:t1': 'gmail:a:2', 'archive:gmail:a:t2': 'gmail:a:3' });
    c.run("INSERT INTO mail_gone VALUES ('gmail:a:2', 1), ('gmail:a:3', 1)");
    expect(last()['archive:gmail:a:t1']).toBe('gmail:a:1');
    expect(last()['archive:gmail:a:t2']).toBeUndefined();
    expect(search(c, 'zľava', 10).map((h) => h.id)).toEqual(['gmail:a:3']);
    c.run("DELETE FROM mail_gone WHERE id = 'gmail:a:3'"); // back in the mailbox
    expect(last()['archive:gmail:a:t2']).toBe('gmail:a:3');
  });
});

describe('export', () => {
  test('one file per conversation, a dot and slash in the name made safe, an unchanged file linked from the last copy', () => {
    const c = archive('export');
    c.run("UPDATE chats SET title = '.a/b' WHERE id = 'ig1'");
    const first = exportText(c, join(dir, 'export1'));
    expect([...first.values()].sort()).toEqual([['instagram', 'a_b'], ['messenger', 'Fero']]);
    const text = readFileSync(join(dir, 'export1/messenger/Fero.txt'), 'utf8').split('\n');
    expect(text[0]).toMatch(/^2023-07-22 \d\d:\d\d {2}Fero: stará správa$/);
    expect(text[1]).toMatch(/ {2}Fero: zajtra o piatej$/);
    exportText(c, join(dir, 'export2'), join(dir, 'export1'));
    expect(statSync(join(dir, 'export2/messenger/Fero.txt')).ino).toBe(statSync(join(dir, 'export1/messenger/Fero.txt')).ino);
  });
});

describe('HTTP', async () => {
  const hs = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: (req) => {
    const auth = req.headers.get('authorization');
    if (new URL(req.url).pathname === '/_matrix/client/v3/account/whoami' && auth === 'Bearer good') return Response.json({ user_id: ME });
    if (auth === 'Bearer other') return Response.json({ user_id: '@other:test' });
    return Response.json({ errcode: 'M_UNKNOWN_TOKEN' }, { status: 401 });
  } });
  afterAll(() => hs.stop(true));
  archive('http').close();
  const a = new Archive({ ...config({}), home: dir, db: join(dir, 'http.db'), hs: `http://127.0.0.1:${hs.port}`, ownerFile: join(dir, 'owner'),
    media: join(dir, 'media'), thumbs: join(dir, 'thumbs') });
  const get = (path: string, headers: Record<string, string> = {}) => a.fetch(new Request(`http://archive${path}`, { headers: { Authorization: 'Bearer good', ...headers } }));

  test('only the owner: the first account that calls it', async () => {
    expect((await get('/_archive/chats', { Authorization: '' })).status).toBe(401);
    expect((await get('/_archive/chats')).status).toBe(200);
    expect(readFileSync(join(dir, 'owner'), 'utf8')).toBe(ME);
    expect((await get('/_archive/chats', { Authorization: 'Bearer other' })).status).toBe(401);
    expect((await get('/_archive/nothing')).status).toBe(404);
  });

  test('the old chats list: gzip when asked, 304 on its own ETag', async () => {
    const plain = await get('/_archive/chats');
    const tag = plain.headers.get('etag')!;
    expect(tag).toMatch(/^W\/"[0-9a-f]{32}"$/);
    expect(((await plain.json()) as { chats: unknown[] }).chats).toHaveLength(1);
    const zipped = await get('/_archive/chats', { 'Accept-Encoding': 'gzip' });
    expect(zipped.headers.get('content-encoding')).toBe('gzip');
    expect((await get('/_archive/chats', { 'If-None-Match': `"x", ${tag}` })).status).toBe(304);
    expect((await get('/_archive/chats', { 'If-None-Match': 'W/"x"' })).status).toBe(200);
  });

  test('a Weft that has the list takes only what changed since its mark', async () => {
    const c = open(join(dir, 'http.db'));
    type List = { chats: { id: string }[]; gone?: string[] };
    const since = async (mark: string) => { const r = await get(`/_archive/chats?since=${mark}`); return { mark: r.headers.get('x-weft-mark')!, ...(await r.json()) as List }; };
    const all = await since('');
    expect(all.gone).toBeUndefined();
    expect(all.chats).toHaveLength(1);
    expect((await since('other.1')).gone).toBeUndefined(); // the mark of a service before: everything again
    expect(await since(all.mark)).toEqual({ mark: all.mark, chats: [], gone: [] });
    c.run("INSERT INTO chats VALUES ('gmail:d:t', 'gmail', 'me@x.example · Žltá', 'archive:gmail:d:t', 'gmail')");
    c.run("INSERT INTO messages VALUES ('gmail:d:1', 'gmail:d:t', 1710000000000, 'news@shop.example', 0, 'čučoriedky')");
    const more = await since(all.mark);
    expect(more.gone).toEqual([]);
    expect(more.chats).toEqual([expect.objectContaining({ id: 'archive:gmail:d:t', last: expect.objectContaining({ body: 'čučoriedky' }) })]);
    c.run("DELETE FROM messages WHERE id = 'gmail:d:1'");
    c.run("DELETE FROM chats WHERE id = 'gmail:d:t'");
    c.close();
    expect(await since(more.mark)).toMatchObject({ chats: [], gone: ['archive:gmail:d:t'] });
  });

  test('the list says how much an import brought: an exported message changes it, a mail or a bridged one does not', async () => {
    const c = open(join(dir, 'http.db'));
    const stamp = async (headers = {}) => (await get('/_archive/chats', headers)).headers.get('x-weft-imports');
    const was = await stamp();
    expect(was).toMatch(/^\d+$/);
    const tag = (await get('/_archive/chats')).headers.get('etag')!;
    expect(await stamp({ 'If-None-Match': tag })).toBe(was); // a 304 carries it too
    c.run("INSERT INTO chats VALUES ('gmail:s:t', 'gmail', 'me@x.example · Stamp', 'archive:gmail:s:t', 'gmail')");
    c.run("INSERT INTO messages VALUES ('gmail:s:1', 'gmail:s:t', 1710000000000, 'news@shop.example', 0, 'mail')");
    c.run("INSERT INTO chats VALUES ('br:s', 'instagram', 'Stamp', '!stamp:test', 'bridge')");
    c.run("INSERT INTO messages VALUES ('bridge:s:1', 'br:s', 1710000000000, 'Eva', 0, 'z mosta')");
    expect(await stamp()).toBe(was);
    c.run("INSERT INTO messages VALUES ('ig1:stamp', 'ig1', 1500000000000, 'Eva', 0, 'z nového exportu')");
    expect(await stamp()).toBe(String(Number(was) + 1));
    c.run("DELETE FROM messages WHERE id IN ('gmail:s:1', 'bridge:s:1', 'ig1:stamp')");
    c.run("DELETE FROM chats WHERE id IN ('gmail:s:t', 'br:s')");
    c.close();
  });

  test('the list is built again for a message in an old chat or mail, not for one in a live room', async () => {
    const c = open(join(dir, 'http.db'));
    const ask = a.chatReader.ask.bind(a.chatReader);
    let built = 0;
    a.chatReader.ask = ((x: { op: 'chats' }) => (built++, ask(x))) as typeof a.chatReader.ask;
    c.run("INSERT INTO chats VALUES ('!live:test', 'discord', 'Live', '!live:test', 'matrix')");
    c.run("INSERT INTO chats VALUES ('gmail:b:t', 'gmail', 'me@x.example · Nová', 'archive:gmail:b:t', 'gmail')");
    await get('/_archive/chats');
    built = 0;
    for (let i = 0; i < 5; i++) {
      c.run('INSERT INTO messages VALUES (?, ?, ?, ?, 0, ?)', [`$live${i}`, '!live:test', 1710000000000 + i, 'Eva', 'ahoj']);
      await get('/_archive/chats');
    }
    expect(built).toBe(0);
    c.run("INSERT INTO messages VALUES ('gmail:b:1', 'gmail:b:t', 1710000000000, 'news@shop.example', 0, 'nový mail')");
    expect(await (await get('/_archive/chats')).text()).toContain('nový mail');
    expect(built).toBe(1);
    c.run("UPDATE chats SET room = 'archive:ig1' WHERE id = 'ig1'");
    c.run("INSERT INTO chats VALUES ('ig9', 'instagram', 'Janka', 'archive:ig9', 'instagram-export')");
    c.run("INSERT INTO messages VALUES ('ig9:1', 'ig9', 1720000000000, 'Janka', 0, 'z druhého exportu')");
    const jankas = async () => ((await (await get('/_archive/chats')).json()) as { chats: { id: string }[] }).chats.filter((x) => /ig[19]$/.test(x.id)).length;
    expect(await jankas()).toBe(2);
    built = 0;
    expect(joinChat(c, 'ig9', 'ig1')).toBe(true); // by another process (main.ts join)
    expect(await jankas()).toBe(1);
    expect(built).toBe(1);
    c.run("UPDATE chats SET room = NULL WHERE id = 'ig1'");
    c.run("DELETE FROM messages WHERE chat = 'ig9'");
    c.run("DELETE FROM chats WHERE id = 'ig9'");
    c.run("DELETE FROM joined WHERE chat = 'ig9'");
    a.chatReader.ask = ask;
    c.run("DELETE FROM messages WHERE chat IN ('gmail:b:t', '!live:test')");
    c.run("DELETE FROM chats WHERE id IN ('gmail:b:t', '!live:test')");
    c.close();
  });

  test('a mail found gone changes the list and its ETag at once', async () => {
    const c = open(join(dir, 'http.db'));
    c.run("INSERT INTO chats VALUES ('gmail:h:t', 'gmail', 'me@x.example · Pozvánka', 'archive:gmail:h:t', 'gmail')");
    c.run("INSERT INTO messages VALUES ('gmail:h:1', 'gmail:h:t', 1710000000000, 'news@shop.example', 0, 'pozvánka')");
    const ids = async () => ((await (await get('/_archive/chats')).json()) as { chats: { id: string }[] }).chats.map((x) => x.id);
    expect(await ids()).toContain('archive:gmail:h:t');
    const tag = (await get('/_archive/chats')).headers.get('etag')!;
    c.run("INSERT INTO mail_gone VALUES ('gmail:h:1', 1710000001000)");
    expect((await get('/_archive/chats', { 'If-None-Match': tag })).status).toBe(200);
    expect(await ids()).not.toContain('archive:gmail:h:t');
    c.run("DELETE FROM mail_gone WHERE id = 'gmail:h:1'");
    c.run("DELETE FROM messages WHERE id = 'gmail:h:1'");
    c.run("DELETE FROM chats WHERE id = 'gmail:h:t'");
    c.close();
  });

  // a broken picture is there whole, but no thumbnail of it will ever come: 415, not the 502 of a read that failed this time
  test.skipIf(!Bun.which('ffprobe'))('a file no thumbnail can be made of answers 415, a homeserver that does not give it 502', async () => {
    mkdirSync(join(dir, 'media/x'), { recursive: true });
    writeFileSync(join(dir, 'media/x/broken.jpg'), 'this was never a picture');
    const c = open(join(dir, 'http.db'));
    c.run("INSERT INTO message_media (message, position, path, kind, mime, bytes, original_uri) VALUES ('ig1:1', 7, 'x/broken.jpg', 'image', 'image/jpeg', 24, 'x/broken.jpg')");
    c.run("INSERT INTO message_media (message, position, path, kind, mime, bytes, original_uri) VALUES ('ig1:1', 8, NULL, 'image', 'image/jpeg', 24, 'mxc://test/away')");
    const id = (pos: number) => (c.query('SELECT rowid FROM message_media WHERE message = ? AND position = ?').get('ig1:1', pos) as { rowid: number }).rowid;
    const [broken, away] = [id(7), id(8)];
    try {
      expect((await get(`/_archive/media/${broken}`)).status).toBe(200);
      expect((await get(`/_archive/media/${broken}?w=480&fit=scale`)).status).toBe(415);
      expect((await get(`/_archive/media/${broken}?w=320`)).status).toBe(415);
      expect((await get(`/_archive/media/${away}?w=480&fit=scale`)).status).toBe(502);
    } finally {
      c.run("DELETE FROM message_media WHERE message = 'ig1:1' AND position IN (7, 8)");
      c.close();
    }
  });

  test('a room\'s older messages page by time and id; the export below a live room', async () => {
    const first = (await (await get('/_archive/rooms/archive%3Aig1/messages?limit=10')).json()) as { messages: { id: string; ts: number }[]; until: unknown };
    expect(first.messages.map((m) => m.id).slice(0, 2)).toEqual(['ig1:29', 'ig1:28']);
    const last = first.messages.at(-1)!;
    const next = (await (await get(`/_archive/rooms/archive%3Aig1/messages?limit=10&before=${last.ts}&id=${last.id}`)).json()) as { messages: { id: string }[] };
    expect(next.messages[0]!.id).toBe('ig1:19');
    // an old chat no bridge serves ends with the page that came short; a full page may have more below it
    const ends = async (path: string) => ((await (await get(path)).json()) as { end?: boolean; messages: unknown[] });
    expect((first as { end?: boolean }).end).toBeUndefined();
    expect(await ends('/_archive/rooms/archive%3Aig1/messages?limit=500&stored=1')).toMatchObject({ end: true, messages: { length: 30 } });
    expect((await ends('/_archive/rooms/archive%3Aig1/messages?limit=30')).end).toBeUndefined();
    const live = (await (await get('/_archive/rooms/!room%3Atest/messages')).json()) as { messages: { body: string }[]; end?: boolean };
    expect(live.messages.map((m) => m.body)).toEqual(['stará správa']);
    expect(live.end).toBe(true); // no bridge serves this room here; with one the page never says the end (the stored=1 test)
    expect((await get('/_archive/rooms/x/messages?limit=nie')).status).toBe(400);
    expect((await (await get('/_archive/search?q=ahoj&limit=2')).json())).toMatchObject({ results: [{ id: 'ig1:29' }, { id: 'ig1:28' }] });
  });

});

describe('the homeserver copy', () => {
  test('pages back until it meets a message it has; edits and redactions left out; the network from m.bridge', async () => {
    const c = archive('mirror');
    const pages: Record<string, unknown> = {
      '': { chunk: [{ event_id: '$new', type: 'm.room.message', sender: '@x:test', origin_server_ts: 1700000200000, content: { msgtype: 'm.text', body: 'nová' } },
        { event_id: '$edit', type: 'm.room.message', sender: ME, origin_server_ts: 1700000150000, content: { body: '* x', 'm.relates_to': { rel_type: 'm.replace' } } },
        { event_id: '$gone', type: 'm.room.message', sender: ME, origin_server_ts: 1700000140000, content: {} },
        { event_id: '$a', type: 'm.room.message', sender: '@x:test', origin_server_ts: 1700000100000, content: { body: 'zajtra o piatej' } }], end: 'p2' },
      p2: { chunk: [{ event_id: '$never', type: 'm.room.message', sender: ME, origin_server_ts: 1, content: { body: 'x' } }] },
    };
    const call: Call = async (_m, path) => {
      if (path.endsWith('/state')) return [{ type: 'm.bridge', content: { protocol: { id: 'facebookgo' } } }, { type: 'm.room.member', state_key: '@x:test', content: { displayname: 'Fero' } }];
      return pages[new URL(`http://x${path}`).searchParams.get('from') ?? '']!;
    };
    expect(await mirrorRoom(c, call, 'token', ME, '!room:test')).toBe(1);
    expect(c.query("SELECT sender, me, body FROM messages WHERE id = '$new'").values()).toEqual([['Fero', 0, 'nová']]);
    expect(c.query("SELECT count(*) FROM messages WHERE id IN ('$edit', '$gone', '$never')").values()[0]![0]).toBe(0);
  });
});

describe("a mail's files", () => {
  test('the list says them, and an Outlook one comes from the bridge the first time it is opened, then from asus', async () => {
    const c = archive('mail-files');
    const uri = 'outlook-attachment/o/AAMk/f%2F1/mapa%20v%C3%BDletu.png';
    c.run("INSERT INTO chats VALUES ('o1', 'outlook', 'ty@example.com · Mapa', 'archive:o1', 'outlook')");
    c.run("INSERT INTO messages VALUES ('o1:1', 'o1', 1796000000000, 'Eva <eva@example.com>', 0, 'Mapa\n[Príloha: mapa výletu.png]')");
    c.run('INSERT INTO message_media (message, position, kind, mime, bytes, original_uri) VALUES (?, 0, ?, ?, 9, ?)', ['o1:1', 'image', 'image/png', uri]);
    const id = Number(c.query("SELECT rowid FROM message_media WHERE message = 'o1:1'").values()[0]![0]);
    const files = () => (conversations(c).find((x) => x.id === 'archive:o1')!.last as { files?: unknown[] }).files;
    expect(files()).toEqual([{ id, name: 'mapa výletu.png', kind: 'image', mime: 'image/png', size: 9, here: false }]);
    expect((conversations(c).find((x) => x.id === 'archive:ig1')!.last as { files?: unknown[] }).files).toBeUndefined();

    writeFileSync(join(dir, 'bridge-token'), 'secret\n');
    const asked: (string | null)[] = [];
    let there = false;
    const bridge = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: (req) => {
      const u = new URL(req.url);
      if (u.pathname !== '/attachment' || req.headers.get('authorization') !== 'Bearer secret') return new Response('no', { status: 401 });
      asked.push(u.searchParams.get('uri'));
      return there ? new Response('PNG bytes') : new Response('gone', { status: 404 });
    } });
    BRIDGES.outlook = `http://127.0.0.1:${bridge.port}`;
    const hs = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: () => Response.json({ user_id: ME }) });
    const a = new Archive({ ...config({}), home: dir, db: join(dir, 'mail-files.db'), hs: `http://127.0.0.1:${hs.port}`, ownerFile: join(dir, 'files-owner'),
      media: join(dir, 'media'), thumbs: join(dir, 'thumbs') });
    const get = () => a.fetch(new Request(`http://archive/_archive/media/${id}`, { headers: { Authorization: 'Bearer good' } }));
    try {
      expect((await get()).status).toBe(502); // no longer in the mailbox: said, and asked again next time
      there = true;
      const res = await get();
      expect([res.status, res.headers.get('content-type'), await res.text()]).toEqual([200, 'image/png', 'PNG bytes']);
      expect(res.headers.get('content-disposition')).toContain("mapa%20v%C3%BDletu.png");
      expect(await (await get()).text()).toBe('PNG bytes');
      expect(asked).toEqual([uri, uri]);
      expect(files()).toMatchObject([{ id, here: true, size: 9 }]);
    } finally {
      bridge.stop(true);
      hs.stop(true);
    }
  });

  test('the files of mail kept by their names only change the stamp once, so that devices read the mail again', () => {
    const c = archive('files-stamp');
    c.run('CREATE TABLE outlook_files (account TEXT PRIMARY KEY, next TEXT NOT NULL, done INTEGER NOT NULL)');
    c.run("INSERT INTO outlook_files VALUES ('o', 'x', 0)");
    const stamp = () => new Archive({ ...config({}), home: dir, db: join(dir, 'files-stamp.db'), media: join(dir, 'media'), thumbs: join(dir, 'thumbs') }).importsStamp();
    const before = stamp();
    c.run("UPDATE outlook_files SET next = '', done = 1");
    expect(stamp()).toBe(`${before}+1`);
  });
});

describe('older pages through a bridge', () => {
  test('pages until one brings a message, then knows the chat\'s start', async () => {
    const c = archive('bridge');
    const tokenFile = join(dir, 'bridge-token');
    writeFileSync(tokenFile, 'secret\n');
    const seen: string[] = [];
    const bridge = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: (req) => {
      const u = new URL(req.url);
      if (req.headers.get('authorization') !== 'Bearer secret') return new Response('no', { status: 401 });
      seen.push(u.searchParams.get('cursor') ?? '');
      if (!u.searchParams.get('cursor')) return Response.json({ messages: [], cursor: 'c1', has_more: true }); // only reactions
      return Response.json({ messages: [{ id: 'm1', ts: 1600000000000, me: false, sender: 'Fero', parts: [{ kind: 'm.text', body: ' prvá ' }, { kind: 'm.image' }] }], cursor: 'c2', has_more: false });
    } });
    BRIDGES.messenger = `http://127.0.0.1:${bridge.port}`;
    const cfg = { media: join(dir, 'media'), tokenFile };
    try {
      expect(bridgeState(c, cfg, '!room:test')).toEqual(['messenger', false, false]);
      expect(await fetchMore(c, cfg, 'messenger', '!room:test', ME, () => false)).toBe(true);
      expect(seen).toEqual(['', 'c1']);
      expect(c.query("SELECT body FROM messages WHERE chat = 'bridge:!room:test'").values()).toEqual([['prvá [Fotka]']]);
      expect(bridgeState(c, cfg, '!room:test')).toEqual(['messenger', true, true]);
      expect(await fetchMore(c, cfg, 'messenger', '!room:test', ME, () => false)).toBe(false);
    } finally {
      bridge.stop(true);
    }
  });

  test('a line the bridge says the network wrote is a note: out of the list and the search, marked in the history', async () => {
    const c = archive('notes');
    const tokenFile = join(dir, 'bridge-token');
    writeFileSync(tokenFile, 'secret\n');
    const line = (id: string, ts: number, body: string, admin = true) => ({ id, ts, me: false, sender: 'Fero', parts: [{ kind: 'm.text', body, ...(admin ? { admin } : {}) }] });
    const bridge = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: () => Response.json({ has_more: false, cursor: 'c', messages: [
      line('w1', 1, 'ideme na lyže', false), line('n1', 2, 'Fero got a new gadget for lyže.'), line('n2', 3, 'Fero started a video chat. lyže')] }) });
    BRIDGES.messenger = `http://127.0.0.1:${bridge.port}`;
    try {
      expect(await fetchMore(c, { media: join(dir, 'media'), tokenFile }, 'messenger', '!room:test', ME, () => false)).toBe(true);
    } finally {
      bridge.stop(true);
    }
    const id = (n: string) => `bridge:!room:test:${n}`;
    expect(c.query('SELECT message FROM chat_notes').values()).toEqual([[id('n1')]]); // a call stays among the messages
    expect([...messageExtras(c, [id('w1'), id('n1')]).values()]).toEqual([{}, { note: true }]);
    expect(search(c, 'lyze', 10).map((r) => r.id)).toEqual([id('n2'), id('w1')]);

    // the chat list: what somebody wrote, and the chat stands where that message puts it
    c.run("INSERT INTO chats VALUES ('messenger:x', 'messenger', 'Lyžiari', NULL, 'messenger-export')");
    c.run("INSERT INTO messages VALUES ('x1', 'messenger:x', 1000, 'Eva', 0, 'kto ide?'), ('x2', 'messenger:x', 1900000000000, 'Eva', 0, 'Eva changed the group photo.')");
    const list = conversations(c);
    expect(list.find((x) => x.id === 'archive:messenger:x')!.last).toMatchObject({ id: 'x1', ts: 1000, body: 'kto ide?' });
    expect(list.at(-1)!.id).toBe('archive:messenger:x');
    expect(search(c, 'group photo', 10)).toEqual([]);
  });

  test("an old voice message without a file: its page is asked for once, and every voice message of it is kept", async () => {
    const c = archive('voice');
    writeFileSync(join(dir, 'bridge-token'), 'secret\n');
    const chat = 'bridge:!room:test', native = '99999999999999999';
    c.run("INSERT INTO chats VALUES (?, 'messenger', NULL, '!room:test', 'bridge')", [chat]);
    for (const [id, ts, body] of [['fb:v0', 10, '[Zvuková správa]'], ['fb:v1', 20, '[Zvuková správa]'], ['fb:t2', 30, 'ahoj'], ['wa:v3', 40, '[Zvuková správa]']] as const) {
      c.run('INSERT INTO messages VALUES (?, ?, ?, ?, 0, ?)', [`${chat}:${id}`, chat, ts, 'Fero', body]);
    }
    c.run('INSERT INTO fetched (room, cursor) VALUES (?, ?)', ['!room:test', `{"timestamp":10,"open_thread_id":${native},"message_id":"v0"}`]);
    mkdirSync(join(dir, 'media', 'messenger'), { recursive: true });
    writeFileSync(join(dir, 'media', 'messenger', 'v.ogg'), 'OggS');
    const asked: string[] = [];
    let there = true;
    const part = { kind: 'm.audio', file: 'messenger/v.ogg', mime: 'audio/ogg', duration: 3200 };
    const bridge = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: (req) => {
      const a = new URL(req.url).searchParams;
      asked.push(`${a.get('before_id')} ${a.get('before_ts')} ${a.get('cursor')}`);
      return Response.json({ messages: there ? [{ id: 'fb:v0', ts: 10, parts: [part] }, { id: 'fb:v1', ts: 20, parts: [part] }] : [], has_more: true, cursor: 'x' });
    } });
    BRIDGES.messenger = `http://127.0.0.1:${bridge.port}`;
    const hs = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: () => Response.json({ user_id: ME }) });
    const a = new Archive({ ...config({}), home: dir, db: join(dir, 'voice.db'), hs: `http://127.0.0.1:${hs.port}`, ownerFile: join(dir, 'voice-owner'),
      media: join(dir, 'media'), thumbs: join(dir, 'thumbs') });
    const play = (id: string) => a.fetch(new Request(`http://archive/_archive/voice/${encodeURIComponent(`${chat}:${id}`)}`, { headers: { Authorization: 'Bearer good' } }));
    try {
      const res = await play('fb:v1');
      expect([res.status, res.headers.get('content-type'), await res.text()]).toEqual([200, 'audio/ogg', 'OggS']);
      expect(asked).toEqual([`fb:t2 30 {"timestamp":30,"open_thread_id":${native},"message_id":"t2"}`]);
      expect((await play('fb:v0')).status).toBe(200);
      expect((await play('fb:t2')).status).toBe(404); // no voice message
      expect(asked.length).toBe(1);
      expect(messageExtras(c, [`${chat}:fb:v0`]).get(`${chat}:fb:v0`)).toMatchObject({ files: [{ kind: 'audio', here: true, dur: 3200 }] });
      there = false;
      expect((await play('wa:v3')).status).toBe(404); // the network has it no more
      expect(asked[1]).toBe('null null ');
      expect(c.query('SELECT cursor FROM fetched').values()).toEqual([[`{"timestamp":10,"open_thread_id":${native},"message_id":"v0"}`]]); // paging goes on where it was
    } finally {
      bridge.stop(true);
      hs.stop(true);
    }
  });

  test('stored=1 never asks the bridge: what archive.db has, the export below the room included', async () => {
    archive('stored').close();
    writeFileSync(join(dir, 'bridge-token'), 'secret\n');
    let asked = 0;
    const bridge = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: () => { asked++; return Response.json({ messages: [], has_more: false }); } });
    BRIDGES.messenger = `http://127.0.0.1:${bridge.port}`;
    const hs = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: () => Response.json({ user_id: ME }) });
    const a = new Archive({ ...config({}), home: dir, db: join(dir, 'stored.db'), hs: `http://127.0.0.1:${hs.port}`, ownerFile: join(dir, 'stored-owner'),
      media: join(dir, 'media'), thumbs: join(dir, 'thumbs') });
    const older = async (q: string) => ((await (await a.fetch(new Request(`http://archive/_archive/rooms/!room%3Atest/messages?${q}`, { headers: { Authorization: 'Bearer good' } }))).json()) as { messages: { body: string }[] }).messages.map((m) => m.body);
    try {
      expect(await older('stored=1')).toEqual(['stará správa']);
      expect(asked).toBe(0);
      const page = (await (await a.fetch(new Request('http://archive/_archive/rooms/!room%3Atest/messages?stored=1', { headers: { Authorization: 'Bearer good' } }))).json()) as { end?: boolean };
      expect(page.end).toBeUndefined(); // a bridge serves the room: a short page is not its end
      await older('');
      expect(asked).toBeGreaterThan(0); // without it the bridge is asked first, as when Karchi scrolls
    } finally {
      bridge.stop(true);
      hs.stop(true);
    }
  });
});

describe('HTTP helpers', () => {
  test('If-None-Match and Accept-Encoding as archive.py read them', () => {
    expect(etagMatches(['W/"abc"'], 'W/"abc"')).toBe(true);
    expect(etagMatches([' W/"x" , "abc"'], 'W/"abc"')).toBe(true);
    expect(etagMatches(['*'], 'W/"abc"')).toBe(true);
    expect(etagMatches(['abc'], 'W/"abc"')).toBe(false);
    expect(etagMatches(['"ab\x01c"'], 'W/"ab\x01c"')).toBe(false);
    expect(acceptsGzip('gzip;q=0, *')).toBe(false);
    expect(acceptsGzip('br, *;q=0.5')).toBe(true);
    expect(acceptsGzip(null)).toBe(false);
  });
});

describe('pictures', () => {
  test('a JPEG\'s EXIF orientation, Pillow\'s formats and its JPEG draft scale', () => {
    // SOI, APP1 Exif (little endian) with one IFD entry: Orientation = 6
    const tiff = [0x49, 0x49, 0x2a, 0, 8, 0, 0, 0, 1, 0, 0x12, 0x01, 3, 0, 1, 0, 0, 0, 6, 0, 0, 0, 0, 0, 0, 0];
    const app1 = [...new TextEncoder().encode('Exif\0\0'), ...tiff];
    const jpeg = Uint8Array.from([0xff, 0xd8, 0xff, 0xe1, (app1.length + 2) >> 8, (app1.length + 2) & 255, ...app1, 0xff, 0xda, 0, 2]);
    expect(jpegOrientation(jpeg)).toBe(6);
    expect(jpegOrientation(Uint8Array.from([0xff, 0xd8, 0xff, 0xda, 0, 2]))).toBe(null);
    expect(pillowFormat(jpeg)).toEqual({ format: 'JPEG', mime: 'image/jpeg' });
    expect(pillowFormat(new TextEncoder().encode('GIF89a...'))).toEqual({ format: 'GIF', mime: 'image/gif' });
    expect(pillowFormat(new TextEncoder().encode('<svg'))).toBe(null);
    expect(draft(4032, 3024, 640)).toEqual({ scale: 4, w: 1008, h: 756 });
    expect(draft(1000, 700, 640)).toEqual({ scale: 1, w: 1000, h: 700 });
  });
});

describe('Beeper upload', () => {
  const body = (b: Uint8Array<ArrayBuffer>, ...more: Uint8Array<ArrayBuffer>[]) => new Blob([b, ...more]).stream();
  test('index.db first, each piece at the end of what came, a wrong start refused', async () => {
    const b = new Beeper({ uploads: join(dir, 'uploads'), db: join(dir, 'b.db'), spike: dir, media: dir, importer: '/nonexistent', spare: 0, memory: '1G' });
    const head = new Uint8Array(32);
    head.set(new TextEncoder().encode('SQLite format 3\0'));
    expect(() => b.checkPiece(null, 'index.db-wal', 0, 10)).toThrow(BadPiece);
    b.checkPiece(null, 'index.db', 0, 32);
    await expect(b.receivePiece(null, 'index.db', 0, 32, body(new Uint8Array(32)))).rejects.toThrow("not Beeper's index.db");
    // a piece that ends early leaves no upload behind
    await expect(b.receivePiece(null, 'index.db', 0, 64, body(head))).rejects.toThrow('the piece ended early');
    expect(readdirSync(join(dir, 'uploads'))).toEqual([]);
    const [id, size] = await b.receivePiece(null, 'index.db', 0, 32, body(head.subarray(0, 5), head.subarray(5)));
    expect(size).toBe(32);
    await expect(b.receivePiece(id, 'index.db', 0, 32, body(head))).rejects.toThrow(OtherOffset);
    // a later piece cut short goes back to where it started, so the next try resumes there
    await expect(b.receivePiece(id, 'index.db', 32, 64, body(head))).rejects.toThrow('the piece ended early');
    await expect(b.receivePiece(id, 'index.db', 32, 16, body(head))).rejects.toThrow('longer');
    expect(statSync(join(b.folder(id)!, 'index.db')).size).toBe(32);
    expect(await b.receivePiece(id, 'index.db', 32, 32, body(head))).toEqual([id, 64]);
    expect(await b.receivePiece(id, 'media/abc.jpg', 0, 32, body(head))).toEqual([id, 32]);
    b.forget(b.folder(id)!);
    expect(b.folder(id)).toBe(null);
  });
  test('pieces at once: one of the same file waits for the other\'s end, a new upload never takes a streaming one', async () => {
    const b = new Beeper({ uploads: join(dir, 'uploads2'), db: join(dir, 'b.db'), spike: dir, media: dir, importer: '/nonexistent', spare: 0, memory: '1G' });
    const head = new Uint8Array(32);
    head.set(new TextEncoder().encode('SQLite format 3\0'));
    b.checkPiece(null, 'index.db', 0, 32);
    /** A body that sends its first bytes now and ends (or breaks off) when told. */
    const held = (first: Uint8Array<ArrayBuffer>) => {
      let ctl!: ReadableStreamDefaultController<Uint8Array>;
      const stream = new ReadableStream<Uint8Array>({ start: (c) => { ctl = c; c.enqueue(first); } });
      return { stream, end: (rest?: Uint8Array<ArrayBuffer>) => { if (rest) ctl.enqueue(rest); ctl.close(); } };
    };
    const tick = () => new Promise(setImmediate); // let the pieces run up to where they wait for bytes
    const [id] = await b.receivePiece(null, 'index.db', 0, 32, body(head));
    // the first breaks off: the second starts where the file really ends, not where the first would have
    let one = held(head.subarray(0, 16)); // past the 16 bytes read before anything is written
    const a = b.receivePiece(id, 'index.db', 32, 24, one.stream);
    await tick();
    const c = b.receivePiece(id, 'index.db', 32, 16, body(head.subarray(0, 16)));
    await tick();
    one.end();
    await expect(a).rejects.toThrow('the piece ended early');
    expect(await c).toEqual([id, 48]);
    // the first ends whole: the second hears the size after it
    one = held(head.subarray(0, 16));
    const d = b.receivePiece(id, 'index.db', 48, 24, one.stream);
    await tick();
    const e = b.receivePiece(id, 'index.db', 48, 16, body(head.subarray(0, 16)));
    await tick();
    one.end(head.subarray(16, 24));
    expect(await d).toEqual([id, 72]);
    expect(await e.catch((x: unknown) => (x instanceof OtherOffset ? x.size : x))).toBe(72);
    // two new uploads: the one finished last stays, as when Python took them one after the other
    one = held(head.subarray(0, 16));
    const f = b.receivePiece(null, 'index.db', 0, 32, one.stream);
    await tick();
    const [g] = await b.receivePiece(null, 'index.db', 0, 32, body(head));
    one.end(head.subarray(16));
    const [h] = await f;
    expect(b.folder(g)).toBe(null);
    expect(readdirSync(join(dir, 'uploads2'))).toEqual([h]);
  });
});

describe('query worker', () => {
  test('the chat list, search and stats answer as on the main thread, and a failure comes back as an error', async () => {
    const c = archive('worker');
    const r = new Reader(join(dir, 'worker.db'));
    try {
      const body = await r.ask({ op: 'chats' });
      expect(JSON.parse(new TextDecoder().decode(body.raw))).toEqual({ chats: conversations(c) });
      expect(gunzipSync(body.gz)).toEqual(Buffer.from(body.raw));
      expect(body.tag).toHaveLength(32);
      expect(await r.ask({ op: 'search', text: 'ahoj', limit: 3 })).toEqual(search(c, 'ahoj', 3));
      const both = await Promise.all([r.ask({ op: 'stats', rooms: ['archive:ig1'] }), r.ask({ op: 'search', text: 'stará', limit: 1 })]);
      expect(both[1]).toHaveLength(1);
      expect(both[0]).toBeObject();
    } finally {
      r.stop();
      c.close();
    }
    const gone = new Reader(join(dir, 'no-such', 'x.db'));
    await expect(gone.ask({ op: 'search', text: 'ahoj', limit: 1 })).rejects.toThrow();
    gone.stop();
  });
});

test('a stopped query worker starts again for the next ask', async () => {
  const c = archive('restart');
  const r = new Reader(join(dir, 'restart.db'));
  try {
    expect(await r.ask({ op: 'search', text: 'ahoj', limit: 1 })).toHaveLength(1);
    r.stop();
    expect(await r.ask({ op: 'search', text: 'ahoj', limit: 2 })).toHaveLength(2);
  } finally {
    r.stop();
    c.close();
  }
});

describe('imports', () => {
  test("a Messenger message is known by its content (an id stays the same from import to import), so a second import adds nothing", async () => {
    const z = join(dir, 'float.zip'), db = join(dir, 'float.db');
    zip(z, { '1.json': '{"threadName":"A","participants":["A","B"],"messages":[{"senderName":"A","timestamp":1700000000000,"text":"ahoj","isUnsent":false,"type":"text"}]}' });
    const first = await importMessenger([z], db, join(dir, 'float-media'), null, 'B');
    expect(first.added_messages).toBe(1);
    const key = createHash('sha256').update('{"isUnsent":false,"senderName":"A","text":"ahoj","timestamp":1700000000000,"type":"text"}').digest('hex');
    const c = open(db);
    expect(c.query('SELECT id FROM messages').values().map(([id]) => String(id).split(':').slice(-2).join(':'))).toEqual([`${key}:1`]);
    c.close();
    expect((await importMessenger([z], db, join(dir, 'float-media'), null, 'B')).added_messages).toBe(0);
  });

  test("a chat pairs with the bridge's room its messages share times with, kept there in nanoseconds or milliseconds", async () => {
    const bridge = join(dir, 'pair-bridge.db');
    const b = new Database(bridge);
    b.run('CREATE TABLE portal (id TEXT, receiver TEXT, mxid TEXT, name TEXT)');
    b.run('CREATE TABLE message (room_id TEXT, room_receiver TEXT, timestamp INTEGER)');
    b.run("INSERT INTO portal VALUES ('p', 'r', '!room:x', 'Someone else')");
    for (const t of [1700000000001000000n, 1700000004001999999n, 1700000008001n]) b.query("INSERT INTO message VALUES ('p', 'r', ?)").run(t);
    b.close();
    const thread = (ts: string[]) => `{"threadName":"A","participants":["A","B"],"messages":[${ts.map((t) => `{"senderName":"A","timestamp":${t},"text":"${t}"}`).join(',')}]}`;
    const room = async (name: string, ts: string[]) => {
      const z = join(dir, `${name}.zip`), db = join(dir, `${name}.db`);
      zip(z, { '1.json': thread(ts) });
      await importMessenger([z], db, join(dir, `${name}-media`), bridge, 'B');
      const c = open(db);
      try { return c.query('SELECT room FROM chats').values() as unknown[][]; } finally { c.close(); }
    };
    expect(await room('pair-off', ['1700000000501', '1700000004501', '1700000008501'])).toEqual([[null]]);
    expect(await room('pair-on', ['1700000000001', '1700000004001', '1700000008001'])).toEqual([['!room:x']]);
  });

  test("Instagram: a message's id is made of its time, sender and text; one without a time ends the import, no row", async () => {
    const spike = join(dir, 'ig-spike');
    mkdirSync(join(spike, 'instagram'), { recursive: true });
    const b = new Database(join(spike, 'instagram', 'bridge.db'));
    b.run('CREATE TABLE portal (id TEXT, mxid TEXT, name TEXT)');
    b.run('CREATE TABLE message (room_id TEXT, timestamp INTEGER)');
    b.close();
    const run = async (name: string, stamps: string[]) => {
      const z = join(dir, `${name}.zip`), db = join(dir, `${name}.db`);
      const msgs = stamps.map((t, i) => `{"sender_name":"A","timestamp_ms":${t},"content":"m${i}"}`).join(',');
      zip(z, { 'your_instagram_activity/messages/inbox/a_1/message_1.json': `{"title":"A","participants":[{"name":"A"},{"name":"B"}],"messages":[${msgs}]}` });
      const c = open(db);
      try {
        const err = await importInstagram({ db: c, dbPath: db, media: join(dir, `${name}-media`), spike }, [z], () => {}).then(() => null, (e: Error) => e);
        const rows = new Database(db, { readonly: true, safeIntegers: true });
        try { return [err, rows.query('SELECT id, ts, typeof(ts) FROM messages ORDER BY id').values()] as const; } finally { rows.close(); }
      } finally {
        c.close();
      }
    };
    const id = (ts: string, body: string) => `ig:inbox/a_1:${createHash('sha1').update(`${ts}|A|${body}`).digest('hex').slice(0, 16)}`;
    const [err, rows] = await run('ig-exact', ['1700000000001', '1700000000000']);
    expect(err).toBeNull();
    expect(rows).toEqual([[id('1700000000001', 'm0'), 1700000000001n, 'integer'], [id('1700000000000', 'm1'), 1700000000000n, 'integer']].sort((x, y) => (String(x[0]) < String(y[0]) ? -1 : 1)));
    const [huge, none] = await run('ig-no-time', ['1', 'null']);
    expect(huge).toBeInstanceOf(Error);
    expect(none).toEqual([]);
  });

  /** An empty Beeper index with one WhatsApp chat. */
  const beeperIndex = (name: string): [string, Database] => {
    const folder = join(dir, name);
    mkdirSync(folder, { recursive: true });
    const c = new Database(join(folder, 'index.db'), { create: true });
    c.exec(`CREATE TABLE threads (threadID TEXT, accountID TEXT, thread TEXT, room_type TEXT);
      CREATE TABLE participants (room_id TEXT, id TEXT, full_name TEXT, nickname TEXT);
      CREATE TABLE mx_room_messages (roomID TEXT, id INTEGER, eventID TEXT, type TEXT, timestamp INTEGER, message TEXT,
        isDeleted INTEGER, isSentByMe INTEGER, senderContactID TEXT);`);
    c.run("INSERT INTO threads VALUES ('!r', 'wa', ?, NULL)", [JSON.stringify({ title: 'A', extra: { bridge: { protocol: { id: 'whatsapp' }, channel: { id: 'c1' } } } })]);
    return [folder, c];
  };

  test("Beeper: a chat is planned (with its network's oldest message) and imported", async () => {
    const [folder, c] = beeperIndex('beeper-exact');
    for (const [i, ts] of [1700000000002, 1700000000001].entries()) {
      c.query("INSERT INTO mx_room_messages VALUES ('!r', ?, ?, 'TEXT', ?, ?, 0, 0, 'p')").run(i, `$e${i}`, ts, JSON.stringify({ text: `t${i}` }));
    }
    c.close();
    const db = join(dir, 'beeper-exact.db');
    const plan = await importBeeper(folder, db, join(dir, 'no-spike'), null, true);
    expect(pyDumps(plan, null)).toContain('"oldest": 1700000000001');
    await importBeeper(folder, db, join(dir, 'no-spike'), null, false);
    const rows = new Database(db, { readonly: true, safeIntegers: true });
    expect(rows.query('SELECT ts FROM messages ORDER BY ts').values()).toEqual([[1700000000001n], [1700000000002n]]);
    rows.close();
  });

  test("Beeper: what a live room's own history covers (from 3 s before its first message) is not imported", async () => {
    const [folder, c] = beeperIndex('beeper-real-floor');
    c.query("INSERT INTO mx_room_messages VALUES ('!r', 0, '$e0', 'TEXT', ?, ?, 0, 0, 'p')").run(1700000000000, JSON.stringify({ text: 'nové' }));
    c.close();
    const db = join(dir, 'beeper-real-floor.db');
    const a = open(db);
    // an earlier import placed the Beeper chat in the live room '!r'
    a.query("INSERT INTO chats VALUES (?, 'whatsapp', 'A', '!r', 'beeper')").run(`beeper:whatsapp:${digest(['wa', 'c1'])}`);
    a.run("INSERT INTO chats VALUES ('live', 'whatsapp', 'A', '!r', 'matrix')");
    a.query("INSERT INTO messages VALUES ('m', 'live', ?, 's', 0, 'staré')").run(1700000003000);
    a.close();
    const plan = pyDumps(await importBeeper(folder, db, join(dir, 'no-spike'), null, true), null);
    expect(plan).toContain('"inside_weft_history": 1');
    expect(plan).toContain('"new": 0');
  });

});

test('a fresh archive with its owner known answers search and stats before anything made archive.db (db() first, as archive.py)', async () => {
  const home = mkdtempSync(join(dir, 'fresh-'));
  writeFileSync(join(home, 'owner'), ME);
  const hs = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: () => Response.json({ user_id: ME }) });
  const a = new Archive({ ...config({}), home, db: join(home, 'archive.db'), hs: `http://127.0.0.1:${hs.port}`, ownerFile: join(home, 'owner'),
    media: join(home, 'media'), thumbs: join(home, 'thumbs') });
  try {
    const get = (path: string) => a.fetch(new Request(`http://archive${path}`, { headers: { Authorization: 'Bearer good' } }));
    const search = await get('/_archive/search?q=ahoj');
    expect([search.status, await search.json()]).toEqual([200, { results: [] }]);
    expect((await get('/_archive/stats?room=!r:test')).status).toBe(200);
  } finally {
    a.queries.stop();
    a.chatReader.stop();
    hs.stop(true);
  }
});

test("a command archive.py refuses before its db() leaves no archive.db; export '' makes one, as there", () => {
  const run = (...args: string[]) => {
    const home = mkdtempSync(join(dir, 'cli-'));
    const p = Bun.spawnSync([process.execPath, join(import.meta.dir, 'main.ts'), ...args],
      { env: { ...process.env, ARCHIVE_HOME: home, ARCHIVE_SPIKE: home, HS: 'http://127.0.0.1:9' }, stdout: 'ignore', stderr: 'ignore' });
    return [p.exitCode, readdirSync(home).includes('archive.db')];
  };
  for (const args of [['mirror'], ['mirror', 'a', 'b'], ['instagram'], ['instagram', 'missing.zip', 'x'], ['instagram-media', 'missing.zip'], ['history', 'a', 'b'], ['export']]) {
    expect([args, ...run(...args)]).toEqual([args, 1, false]);
  }
  expect(run('export', '')).toEqual([1, true]);
});

test('the hourly copy of archive.db is whole and its own, also with news still in the WAL and one reading', () => {
  const src = join(dir, 'clone.db'), rows = (path: string) => { const c = new Database(path); try { return c.query('SELECT n FROM t ORDER BY n').values().flat(); } finally { c.close(); } };
  const c = new Database(src);
  c.run('PRAGMA journal_mode = WAL'); c.run('CREATE TABLE t(n)'); c.run('INSERT INTO t VALUES (1), (2)');
  // Where this disk shares blocks, the copy must too: else half a gigabyte is written each hour and nobody knows.
  const shares = Bun.spawnSync(['cp', '--reflink=always', src, join(dir, 'clone-0.db')], { stderr: 'ignore' }).exitCode === 0;
  expect(cloneTo(src, join(dir, 'clone-1.db'))).toBe(shares);
  c.run('INSERT INTO t VALUES (3)');
  expect(rows(join(dir, 'clone-1.db'))).toEqual([1, 2]);
  const reader = new Database(src);
  reader.run('BEGIN'); reader.query('SELECT count(*) FROM t').get();
  c.run('INSERT INTO t VALUES (4)');
  cloneTo(src, join(dir, 'clone-2.db'));
  reader.run('COMMIT'); reader.close();
  expect(rows(join(dir, 'clone-2.db'))).toEqual([1, 2, 3, 4]);
  expect(statSync(join(dir, 'clone-2.db')).mode & 0o777).toBe(0o600);
  c.run('INSERT INTO t VALUES (5)'); // nothing stays locked
  c.close();
});

test('files stored twice share their blocks, others stay as they are, and a second run looks only at new ones', () => {
  const a = join(dir, 'dup-a'), b = join(dir, 'dup-b'), stamp = join(dir, 'dup.stamp');
  mkdirSync(a); mkdirSync(join(b, 'deep'), { recursive: true });
  const photo = new Uint8Array(300_001).map((_, i) => (i * 31) % 251), other = photo.slice();
  other[150_000]! ^= 1; // the same length, beginning and end
  const files: [string, Uint8Array][] = [[join(a, 'one'), photo], [join(b, 'deep', 'two'), photo], [join(b, 'three'), other], [join(a, 'small'), photo.slice(0, 900)], [join(b, 'small'), photo.slice(0, 900)]];
  for (const [path, data] of files) writeFileSync(path, data);
  writeFileSync(join(a, 'late'), photo.subarray(0, 9000)); // still being written while the first run looks
  const did = dedupe([a, b, join(dir, 'none')], stamp);
  if (did.can) expect(did).toEqual({ files: 1, bytes: 300_001, can: true }); // the tests' disk may not share blocks
  for (const [path, data] of files) expect(Buffer.compare(readFileSync(path), data)).toBe(0);
  if (!did.can) return;
  writeFileSync(join(a, 'late'), photo);
  expect(dedupe([a, b], stamp).files).toBe(2); // and those of the hour before the last run once more
  const hourLater = () => { Bun.sleepSync(20); writeFileSync(stamp, new Date(Date.now() + 3600e3).toISOString()); Bun.sleepSync(20); }; // a file's time is a few ms behind the clock
  hourLater();
  // The hourly copy links the attachments elsewhere: they are no news.
  linkSync(join(a, 'one'), join(dir, 'dup-local-1')); linkSync(join(b, 'deep', 'two'), join(dir, 'dup-local-2'));
  expect(dedupe([a, b], stamp).files).toBe(0);
  // Nor is a second name of one file here a disk that cannot share.
  linkSync(join(b, 'three'), join(b, '.import-three'));
  hourLater();
  writeFileSync(join(b, 'four'), other);
  expect(dedupe([a, b], stamp).files).toBe(1);
});
