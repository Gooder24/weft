import { expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { crc32, deflateRawSync } from 'node:zlib';
import { Database } from 'bun:sqlite';
import { build, collect, fix, full, norm, People } from './people.ts';
import { Zip } from '../lib/zip.ts';

// [name, norm, fix, full, shown name after "(WA)"], as people.py (Python 3.13) answered.
const PYTHON: [string, string, string, boolean, string][] = [
  ['Tomáš Kováč (WA)', 'tomas kovac', 'Tomáš Kováč (WA)', false, 'Tomáš Kováč'],
  ['Tomas  Kovac', 'tomas kovac', 'Tomas  Kovac', true, 'Tomas  Kovac'],
  ['Jana (WA)\n', 'jana', 'Jana (WA)\n', false, 'Jana'],
  ['Jana (WA)\nx', 'jana (wa) x', 'Jana (WA)\nx', false, 'Jana (WA)\nx'],
  ['𝒥𝒶𝓃𝓀𝒶 𝒩𝑜𝓋𝒶́𝓀𝑜𝓋𝒶', 'janka novakova', '𝒥𝒶𝓃𝓀𝒶 𝒩𝑜𝓋𝒶́𝓀𝑜𝓋𝒶', false, '𝒥𝒶𝓃𝓀𝒶 𝒩𝑜𝓋𝒶́𝓀𝑜𝓋𝒶'],
  ['janka_n', 'janka_n', 'janka_n', false, 'janka_n'],
  ["Mária-Anna O'Neil", "maria-anna o'neil", "Mária-Anna O'Neil", true, "Mária-Anna O'Neil"],
  ['  ΟΔΥΣΣΕΥΣ  ', 'οδυσσευς', '  ΟΔΥΣΣΕΥΣ  ', false, 'ΟΔΥΣΣΕΥΣ'],
  ['Ǆemal Ďurica', 'dzemal durica', 'Ǆemal Ďurica', false, 'Ǆemal Ďurica'],
  ['ﬁlip ﬁala', 'filip fiala', 'ﬁlip ﬁala', false, 'ﬁlip ﬁala'],
  ['\x1cAb Cd\x1c', 'ab cd', '\x1cAb Cd\x1c', true, 'Ab Cd'],
  ['Jo 2', 'jo 2', 'Jo 2', false, 'Jo 2'],
  ['ab½ cd', 'ab1⁄2 cd', 'ab½ cd', false, 'ab½ cd'],
  ['Ana (IG) ', 'ana', 'Ana (IG) ', false, 'Ana (IG)'],
  ['Ã¡no Ã¡no', 'a¡no a¡no', 'áno áno', false, 'Ã¡no Ã¡no'],
  ['Ã', 'a', 'Ã', false, 'Ã'],
  ['Peter Horák　', 'peter horak', 'Peter Horák　', false, 'Peter Horák'],
  ['Ⅻ ab', 'xii ab', 'Ⅻ ab', false, 'Ⅻ ab'],
  ['ǅa ab', 'dza ab', 'ǅa ab', false, 'ǅa ab'],
];

test("names fold, mend and count as full names the way people.py's did", () => {
  for (const [name, n, fixed, isFull, shown] of PYTHON) {
    expect([name, norm(name), fix(name), full(name)]).toEqual([name, n, fixed, isFull]);
    const people = new People({});
    people.touch(name);
    expect([name, [...people.p.values()][0]?.names.keys().next().value]).toEqual([name, shown]);
  }
});

/** A zip like Instagram's export: one stored and one deflated entry. */
function zipFile(path: string, files: Record<string, string>) {
  const local: Buffer[] = [], central: Buffer[] = [];
  let at = 0;
  for (const [i, [name, text]] of Object.entries(files).entries()) {
    const raw = Buffer.from(text), data = i % 2 ? deflateRawSync(raw) : raw, n = Buffer.from(name);
    const h = Buffer.alloc(30);
    h.writeUInt32LE(0x04034b50, 0), h.writeUInt16LE(0x800, 6), h.writeUInt16LE(i % 2 ? 8 : 0, 8);
    h.writeUInt32LE(crc32(raw), 14), h.writeUInt32LE(data.length, 18), h.writeUInt32LE(raw.length, 22), h.writeUInt16LE(n.length, 26);
    const c = Buffer.alloc(46);
    c.writeUInt32LE(0x02014b50, 0), c.writeUInt16LE(0x800, 8), c.writeUInt16LE(i % 2 ? 8 : 0, 10);
    c.writeUInt32LE(crc32(raw), 16), c.writeUInt32LE(data.length, 20), c.writeUInt32LE(raw.length, 24), c.writeUInt16LE(n.length, 28), c.writeUInt32LE(at, 42);
    local.push(h, n, data), central.push(c, n);
    at += 30 + n.length + data.length;
  }
  const dir = Buffer.concat(central), end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0), end.writeUInt16LE(central.length / 2, 8), end.writeUInt16LE(central.length / 2, 10);
  end.writeUInt32LE(dir.length, 12), end.writeUInt32LE(at, 16);
  writeFileSync(path, Buffer.concat([...local, dir, end]));
}

test('the map from the archive, the homeserver, the address book and an Instagram export', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'people-'));
  const archive = new Database(join(dir, 'archive.db'));
  archive.exec(`CREATE TABLE messages (chat TEXT, sender TEXT, me INT, ts INT); CREATE TABLE chats (id TEXT, title TEXT, room TEXT, source TEXT);
    INSERT INTO chats VALUES ('m1', 'Jana', '!dm:hs', 'matrix'), ('instagram:inbox/peter_1', 'Peter', NULL, 'instagram');`);
  for (let i = 0; i < 20; i++) archive.run('INSERT INTO messages VALUES (?, ?, ?, ?)', ['m1', i % 2 ? '@me:hs' : '@wa:hs', i % 2, 1_700_000_000_000 + i * 86_400_000]);
  for (let i = 0; i < 3; i++) archive.run('INSERT INTO messages VALUES (?, ?, ?, ?)', ['instagram:inbox/peter_1', 'x', 0, 1_600_000_000_000]);
  archive.close();
  const discord = new Database(join(dir, 'discord.db'));
  discord.exec("CREATE TABLE guild (dcid TEXT, name TEXT); CREATE TABLE portal (mxid TEXT, dc_guild_id TEXT); INSERT INTO guild VALUES ('g', 'Kocky'); INSERT INTO portal VALUES ('!dc:hs', 'g');");
  discord.close();
  const wa = new Database(join(dir, 'wa.db'));
  wa.exec("CREATE TABLE whatsmeow_contacts (their_jid TEXT, full_name TEXT); INSERT INTO whatsmeow_contacts VALUES ('421900@s.whatsapp.net', ' Jana Nováková ');");
  wa.close();
  const exports = join(dir, 'exports');
  mkdirSync(exports);
  zipFile(join(exports, 'a.zip'), {
    'your_instagram_activity/messages/inbox/peter_1/message_1.json': JSON.stringify({ title: 'Peter', participants: [{ name: 'Peter KrÃ¡l' }, { name: 'Ja Sám' }] }),
    'your_instagram_activity/messages/inbox/skupina_2/message_1.json': JSON.stringify({ title: 'Skupina', participants: [{ name: 'Ema' }, { name: 'Ja Sám' }, { name: 'Peter Kráľ' }] }),
  });
  expect(new Zip(join(exports, 'a.zip')).entries.map((e) => e.name)).toHaveLength(2);

  const member = (user: string, displayname: string) => ({ type: 'm.room.member', state_key: user, content: { membership: 'join', displayname } });
  const bridge = (id: string) => ({ type: 'm.bridge', state_key: 'x', content: { protocol: { id } } });
  const rooms: Record<string, unknown[]> = {
    '!dm:hs': [bridge('whatsapp'), member('@me:hs', 'Ja'), member('@whatsapp_421900:hs', 'janka'), member('@whatsappbot:hs', 'bot')],
    '!dc:hs': [bridge('discord'), { type: 'm.room.name', state_key: '', content: { name: '#vsetko' } }, member('@discord_1:hs', 'Ema'), member('@discord_2:hs', 'Fero')],
    '!x:hs': [bridge('telegram'), member('@t:hs', 'Nikto')],
  };
  const call = async (_m: string, path: string) => {
    if (path.endsWith('/whoami')) return { user_id: '@me:hs' };
    if (path.endsWith('/joined_rooms')) return { joined_rooms: [...Object.keys(rooms), '!gone:hs'] };
    const room = decodeURIComponent(path.split('/')[5]!);
    if (!rooms[room]) throw new Error('404');
    return rooms[room];
  };
  const facts = {
    me: ['Ja Sám'], same: [], branches: [{ id: 'kocky' }], talked_from: 15, others_from: 150,
    groups: { 'discord:Kocky': 'kocky', Skupina: '~kocky' },
    people: { Fero: { b: ['kocky/mladsi'], note: 'n', place: 'Trnava?' }, 'Pani Učiteľka': { b: ['skola'], extra: true } },
  };
  const people = await collect(facts, { call, archiveDb: join(dir, 'archive.db'), discordDb: join(dir, 'discord.db'), whatsappDb: join(dir, 'wa.db'), exports });
  const map = build(people, facts, new Map([['421900', 'Jana Nováková']]), 5);
  expect(map.at).toBe(5);
  const byName = Object.fromEntries(map.people.map((x) => [x.name as string, x]));
  // janka has no branch and fewer than others_from messages, so she stays off the map.
  expect(Object.keys(byName).sort()).toEqual(['Ema', 'Fero', 'Pani Učiteľka']);
  expect(byName.Fero).toMatchObject({ b: ['kocky/mladsi'], note: 'n', place: 'Trnava?' });
  expect(byName.Ema).toMatchObject({ b: ['kocky'] }); // Discord server's rule; Skupina's "~" alone would not put her there
  expect(byName['Pani Učiteľka']).toMatchObject({ b: ['skola'] });
  const jana = people.p.get('janka')!;
  expect([jana.n, jana.rooms.has('!dm:hs'), [...jana.mxids]]).toEqual([20, true, ['@whatsapp_421900:hs']]);
  const peter = people.p.get('peter kral')!; // "Kráľ" and the export's broken "KrÃ¡l" are one person once mended
  expect([...peter.names.keys()]).toEqual(['Peter Král', 'Peter Kráľ']);
  expect(peter.n).toBe(3);
});
