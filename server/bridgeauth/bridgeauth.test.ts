import { expect, test } from 'bun:test';
import { bridgeAuth } from './index.ts';

const people: Record<string, string> = { own: '@owner:home.test', ann: '@anna:home.test', far: '@eve:other.test' };
const asked: string[] = [];
const svc = bridgeAuth({
  owner: '@owner:home.test',
  port: 0,
  whoami: async (t) => {
    asked.push(t);
    return people[t] ?? null;
  },
});
const ask = async (path: string, headers: Record<string, string> = {}, method = 'GET') => {
  const res = await svc.fetch!(new Request('http://127.0.0.1' + path, { method, headers }));
  return { status: res.status, user: res.headers.get('x-weft-user'), body: await res.json() };
};

test("the owner's bridges let in the owner only", async () => {
  expect(await ask('/_bridges/auth', { Authorization: 'Bearer own' })).toEqual({ status: 200, user: '@owner:home.test', body: {} });
  for (const t of ['ann', 'far', 'nobody']) {
    expect(await ask('/_bridges/auth', { Authorization: `Bearer ${t}` })).toMatchObject({ status: 401, user: null, body: { errcode: 'M_UNKNOWN_TOKEN' } });
  }
  expect((await ask('/_bridges/auth')).status).toBe(401);
});

test("the guests' bridges let in every other account of this server, never the owner or another server's", async () => {
  expect(await ask('/_bridges/auth-guest?x=1', { Authorization: 'Bearer ann' })).toEqual({ status: 200, user: '@anna:home.test', body: {} });
  expect((await ask('/_bridges/auth-guest', { Authorization: 'Bearer own' })).status).toBe(401);
  expect((await ask('/_bridges/auth-guest', { Authorization: 'Bearer far' })).status).toBe(401);
});

test('a websocket brings its token as a subprotocol, and it wins over the header', async () => {
  const r = await ask('/_bridges/auth-guest', { Authorization: 'Bearer own', 'Sec-WebSocket-Protocol': 'com.gitlab.beeper.discord, mxtoken.ann' });
  expect(r).toEqual({ status: 200, user: '@anna:home.test', body: {} });
});

test('no token asks the homeserver nothing; other paths and methods are 404', async () => {
  asked.length = 0;
  await ask('/_bridges/auth');
  await ask('/_bridges/auth', { 'Sec-WebSocket-Protocol': 'mxtoken.' });
  expect(asked).toEqual([]);
  expect((await ask('/_bridges/telegram/setup', { Authorization: 'Bearer own' })).status).toBe(404);
  expect((await ask('/_bridges/auth', { Authorization: 'Bearer own' }, 'POST')).status).toBe(404);
});
