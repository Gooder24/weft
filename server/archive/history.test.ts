import { Database } from 'bun:sqlite';
import { afterAll, beforeAll, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { discord, openStore } from './history.ts';

// A fake Discord: guild 1 has channels 10 and 11 (text) and 12 (announcements); 10 and 11 each have one archived
// thread (20, 21). Every path asked is kept, so the test sees what the collector read.
const asked: string[] = [];
const msgs: Record<string, { id: string; channel_id: string; timestamp: string; content: string; author: { id: string; username: string } }[]> = {};
for (const ch of ['10', '11', '12', '20', '21']) {
  msgs[ch] = [1, 2].map((n) => ({ id: `${ch}00${n}`, channel_id: ch, timestamp: `2026-01-0${n}T10:00:00+00:00`, content: `m${n} in ${ch}`, author: { id: '5', username: 'x' } }));
}
let server: ReturnType<typeof Bun.serve>;
let root = '';

beforeAll(() => {
  server = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    fetch(req) {
      const url = new URL(req.url);
      const path = url.pathname.replace(/^\/api/, '');
      asked.push(path);
      if (path === '/guilds/1/channels') return Response.json([{ id: '10', type: 0, name: 'a' }, { id: '11', type: 0, name: 'b' }, { id: '12', type: 5, name: 'c' }]);
      if (path === '/guilds/1/threads/active') return Response.json({ threads: [] });
      const archived = /^\/channels\/(\d+)\/threads\/archived\/public$/.exec(path);
      if (archived) {
        const thread = ({ '10': { id: '20', type: 11, parent_id: '10', name: 't' }, '11': { id: '21', type: 11, parent_id: '11', name: 'u' } } as Record<string, object>)[archived[1] ?? ''];
        return Response.json({ threads: thread ? [thread] : [], has_more: false });
      }
      if (/^\/channels\/\d+\/users\/@me\/threads\/archived\/private$/.test(path)) return Response.json({ threads: [], has_more: false });
      const page = /^\/channels\/(\d+)\/messages$/.exec(path);
      if (page) return Response.json(url.searchParams.get('before') ? [] : [...(msgs[page[1] ?? ''] ?? [])].reverse());
      return new Response('{}', { status: 404 });
    },
  });
  process.env.DISCORD_API = `http://127.0.0.1:${server.port}/api`;
  root = mkdtempSync(join(tmpdir(), 'weft-history-'));
  mkdirSync(join(root, 'discord'));
  const b = new Database(join(root, 'discord/bridge.db'), { create: true });
  b.exec(`CREATE TABLE user (dcid TEXT, discord_token TEXT);
    CREATE TABLE guild (dcid TEXT, plain_name TEXT);
    CREATE TABLE portal (dcid TEXT, plain_name TEXT, mxid TEXT, type INTEGER, dc_guild_id TEXT);
    CREATE TABLE message (dcid TEXT, dc_thread_id TEXT, dc_chan_id TEXT, mxid TEXT);
    INSERT INTO user VALUES ('me', 'token');
    INSERT INTO guild VALUES ('1', 'Server');
    INSERT INTO portal VALUES ('10', 'a', '!a:hs', 0, '1'), ('11', 'b', NULL, 0, '1'), ('12', 'c', '!c:hs', 5, '1');`);
  b.close();
});

afterAll(() => {
  server.stop(true);
  delete process.env.DISCORD_API;
  rmSync(root, { recursive: true, force: true });
});

test('--channel reads only the chosen channels and their threads', async () => {
  const c = openStore(join(root, 'only.db'));
  const counts = await discord(c, root, '1', false, () => {}, new Set(['10', '12']));
  const chats = c.query("SELECT DISTINCT chat FROM items ORDER BY chat").values().map((r) => String(r[0]));
  expect(chats).toEqual(['10', '12', '20']);
  expect(c.query("SELECT chat FROM channels ORDER BY chat").values().map((r) => String(r[0]))).toEqual(['10', '12', '20']);
  expect(asked.some((p) => p.startsWith('/channels/11/'))).toBe(false);
  expect(asked.some((p) => p.startsWith('/channels/21/'))).toBe(false);
  expect(counts).toMatchObject({ channels: 3, complete: 3, messages: 6 });
  c.close();
});

test('a channel the guild does not have is refused before any message is read', async () => {
  asked.length = 0;
  const c = openStore(join(root, 'missing.db'));
  await expect(discord(c, root, '1', false, () => {}, new Set(['10', '99']))).rejects.toThrow('Not channels of guild 1: 99');
  expect(asked.some((p) => p.includes('/messages'))).toBe(false);
  c.close();
});

test('without --channel the whole guild is read', async () => {
  const c = openStore(join(root, 'all.db'));
  await discord(c, root, '1', false, () => {});
  expect(c.query("SELECT DISTINCT chat FROM items ORDER BY chat").values().map((r) => String(r[0]))).toEqual(['10', '11', '12', '20', '21']);
  c.close();
});
