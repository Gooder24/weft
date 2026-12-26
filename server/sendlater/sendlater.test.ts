import { afterAll, describe, expect, test } from 'bun:test';
import { chmodSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { serve } from '../api/main.ts';
import { bearer, json } from '../lib/http.ts';
import { type Call, HttpError, q } from '../lib/hs.ts';
import { type Item, KEY, nextDue, sendDue, sendlaterService } from './index.ts';

const USER = '@me:test';
const DATA = `/_matrix/client/v3/user/${q(USER)}/account_data/${KEY}`;

/** Account data and sent messages in memory; a transaction id goes through once, as on a real homeserver. */
class FakeHS {
  data: { items: Item[] };
  sent: [string, unknown][] = [];
  txns = new Set<string>();
  constructor(items: Item[]) {
    this.data = { items: structuredClone(items) };
  }
  call: Call = async (method, path, body) => {
    if (path === DATA) {
      if (method === 'GET') return structuredClone(this.data);
      this.data = structuredClone(body) as { items: Item[] };
      return {};
    }
    if (path.includes('/send/m.room.message/') && method === 'PUT') {
      const txn = path.slice(path.lastIndexOf('/') + 1);
      if (!this.txns.has(txn)) {
        this.txns.add(txn);
        this.sent.push([txn, body]);
      }
      return { event_id: `$ev-${txn}` };
    }
    if (path.endsWith('/state')) return []; // no Discord rooms here
    throw new Error(`unexpected ${method} ${path}`);
  };
  ids = () => this.sent.map(([id]) => id);
}

const batch = (bc: string, person: string, room: string, net: string, at: number, parts = 2): Item[] =>
  Array.from({ length: parts }, (_, seq) => ({
    id: `bc-${bc}-${person}-${seq}`, room, net, at, seq, batch: `bc-${bc}-${person}`, gap: 25_000,
    content: { msgtype: 'm.text', body: `${person} ${seq}` },
  }));

const T0 = 1_800_000_000_000;

describe('pacing (gap, Rozoslať), the clock passed in', () => {
  test('after an outage each network sends one batch per gap, plain items at once', async () => {
    const hs = new FakeHS([
      ...batch('x', 'a', '!a', 'messenger', T0), ...batch('x', 'b', '!b', 'messenger', T0 + 30_000),
      ...batch('x', 'c', '!c', 'whatsapp', T0 + 60_000), ...batch('x', 'd', '!d', 'messenger', T0 + 90_000, 1),
      { id: 'plain', room: '!a', at: T0, seq: 0, content: { msgtype: 'm.text', body: 'later' } },
    ]);
    const now = T0 + 3600_000;
    await sendDue(hs.call, 'tok', USER, now);
    expect(hs.ids().sort()).toEqual(['bc-x-a-0', 'bc-x-a-1', 'bc-x-c-0', 'bc-x-c-1', 'plain']);
    expect(await nextDue(hs.call, 'tok', USER)).toBe(now + 25_000);
    await sendDue(hs.call, 'tok', USER, now + 10_000);
    expect(hs.sent).toHaveLength(5);
    await sendDue(hs.call, 'tok', USER, now + 25_000);
    expect(hs.ids().slice(5)).toEqual(['bc-x-b-0', 'bc-x-b-1']);
    await sendDue(hs.call, 'tok', USER, now + 40_000);
    expect(hs.sent).toHaveLength(7);
    await sendDue(hs.call, 'tok', USER, now + 50_000);
    expect(hs.ids().slice(7)).toEqual(['bc-x-d-0']);
    expect(hs.data.items.every((it) => it.sent)).toBe(true);
    expect(new Set(hs.ids()).size).toBe(8);
    expect(await nextDue(hs.call, 'tok', USER)).toBeNull();
  });

  test('the same ids twice in the list go once', async () => {
    const hs = new FakeHS([...batch('y', 'a', '!a', 'messenger', T0), ...batch('y', 'a', '!a', 'messenger', T0)]);
    await sendDue(hs.call, 'tok', USER, T0 + 1000);
    expect(hs.ids()).toEqual(['bc-y-a-0', 'bc-y-a-1']);
  });

  test('when the text was refused its file never goes alone', async () => {
    const hs = new FakeHS(batch('z', 'a', '!a', 'messenger', T0));
    hs.data.items[0]!.failed = T0;
    await sendDue(hs.call, 'tok', USER, T0 + 1000);
    expect(hs.sent).toHaveLength(0);
    expect(hs.data.items[1]!.failed).toBeTruthy();
    expect(String(hs.data.items[1]!.error)).toContain('before');
  });

  test('three networks at once: one each', async () => {
    const hs = new FakeHS([...batch('w', 'a', '!a', 'messenger', T0, 1), ...batch('w', 'b', '!b', 'discord', T0, 1), ...batch('w', 'c', '!c', 'instagram', T0, 1)]);
    await sendDue(hs.call, 'tok', USER, T0 + 1000);
    expect(hs.sent).toHaveLength(3);
  });

  test('a slow read of the list never shortens a gap', async () => {
    const hs = new FakeHS([...batch('v', 'a', '!a', 'messenger', T0, 1), ...batch('v', 'b', '!b', 'messenger', T0, 1)]);
    let clock = T0 + 24_000;
    await sendDue(hs.call, 'tok', USER, T0, () => clock);
    expect(hs.data.items.find((it) => it.sent)?.sent).toBe(T0 + 24_000);
    clock = T0 + 25_000;
    await sendDue(hs.call, 'tok', USER, T0 + 25_000, () => clock);
    expect(hs.sent).toHaveLength(1);
    expect(await nextDue(hs.call, 'tok', USER)).toBe(T0 + 49_000);
  });

  test("a refusal marks the item failed with the server's words; a busy server leaves it for the next round", async () => {
    const hs = new FakeHS([{ id: 'r1', room: '!a', at: T0, content: { body: 'x' } }, { id: 'r2', room: '!b', at: T0, content: { body: 'y' } }]);
    const base = hs.call;
    let status = 403;
    hs.call = async (method, path, body, token) => {
      if (path.includes('/send/') && path.includes('!a'.replace('!', '%21'))) throw new HttpError(status, { errcode: 'M_FORBIDDEN', error: 'not in room' });
      return base(method, path, body, token);
    };
    await sendDue(hs.call, 'tok', USER, T0);
    expect(hs.data.items[0]).toMatchObject({ failed: T0, error: 'not in room' });
    expect(hs.ids()).toEqual(['r2']);
    hs.data.items = [{ id: 'r3', room: '!a', at: T0, content: {} }];
    status = 502;
    await sendDue(hs.call, 'tok', USER, T0);
    expect(hs.data.items[0]!.failed).toBeUndefined();
  });

  test('an item Weft could not have written never goes: no content, a time or gap that is not a number', async () => {
    const hs = new FakeHS([
      { id: 'no-content', room: '!a', at: T0 } as Item,
      { id: 'text-at', room: '!a', at: String(T0), content: { body: 'x' } } as unknown as Item,
      { id: 'text-gap', room: '!a', at: T0, gap: '5', content: { body: 'x' } } as unknown as Item,
      { id: 'fine', room: '!a', at: T0, content: { body: 'y' } },
    ]);
    await sendDue(hs.call, 'tok', USER, T0 + 1000);
    expect(hs.ids()).toEqual(['fine']);
    expect(await nextDue(hs.call, 'tok', USER)).toBeNull();
  });

  test('ids and rooms are escaped as Python quote() escapes them', () => {
    expect(q("!a:b.c_d-e~f*g'h(i)")).toBe('%21a%3Ab.c_d-e~f%2Ag%27h%28i%29');
  });
});

describe('the service: the owner and the people who said hello, each as themselves', () => {
  const dir = mkdtempSync(join(tmpdir(), 'weft-sendlater-'));
  process.env.APPSERVICE_DIR = join(dir, 'appservices');
  const OWNER = '@owner:weft.test';
  const TOKENS: Record<string, string> = { owner: OWNER, anna: '@anna:weft.test', boris: '@boris:weft.test' };
  const lists = new Map<string, { items: Item[] }>();
  const said: { room: string; sender: string; body: unknown }[] = [];
  const txns = new Set<string>();
  // The appservice token acts as whoever ?user_id= names.
  const caller = (req: Request) => {
    const token = bearer(req);
    if (token === 'dp') return new URL(req.url).searchParams.get('user_id');
    return TOKENS[token] ?? null;
  };
  const hs = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    async fetch(req) {
      const url = new URL(req.url);
      const who = caller(req);
      if (!who) return json({ errcode: 'M_UNKNOWN_TOKEN', error: 'nope' }, 401);
      const p = decodeURIComponent(url.pathname);
      if (p === '/_matrix/client/v3/account/whoami') return json({ user_id: who });
      const data = /^\/_matrix\/client\/v3\/user\/(.+)\/account_data\/sk\.karchi\.sendlater$/.exec(p);
      if (data) {
        if (data[1] !== who) return json({ errcode: 'M_FORBIDDEN' }, 403);
        if (req.method === 'PUT') {
          lists.set(who, (await req.json()) as { items: Item[] });
          return json({});
        }
        return lists.has(who) ? json(lists.get(who)) : json({ errcode: 'M_NOT_FOUND' }, 404);
      }
      const send = /^\/_matrix\/client\/v3\/rooms\/(.+)\/send\/m\.room\.message\/(.+)$/.exec(p);
      if (send && req.method === 'PUT') {
        const key = `${who}\n${send[2]}`;
        if (!txns.has(key)) {
          txns.add(key);
          said.push({ room: send[1]!, sender: who, body: ((await req.json()) as { body: unknown }).body });
        }
        return json({ event_id: `$${send[2]}` });
      }
      if (p.endsWith('/state')) return json([]);
      if (p === '/_matrix/client/v3/sync') {
        await Bun.sleep(50);
        return json({ next_batch: 's' });
      }
      return json({ errcode: 'M_UNRECOGNIZED' }, 404);
    },
  });
  const files = { tokenFile: join(dir, 'token'), peopleFile: join(dir, 'people.json'), doublepuppet: join(dir, 'dp') };
  writeFileSync(files.tokenFile, 'owner');
  writeFileSync(files.doublepuppet, 'dp');
  const item = (text: string, room: string) => ({ items: [{ id: `t-${text}`, room, at: Date.now() - 1000, content: { msgtype: 'm.text', body: text } }] });
  lists.set(OWNER, item('owner', '!o:weft.test'));
  lists.set('@anna:weft.test', item('anna', '!a:weft.test'));
  lists.set('@boris:weft.test', item('boris', '!b:weft.test'));
  const service = sendlaterService({ ...files, hs: `http://127.0.0.1:${hs.port}`, port: 0, mint: '/nonexistent' });
  const server = serve(service);
  afterAll(async () => {
    service.stop?.();
    await Bun.sleep(200); // the loops' current /sync (50 ms here) ends before the homeserver goes
    server.stop(true);
    hs.stop(true);
    rmSync(dir, { recursive: true, force: true });
  });
  const until = async (check: () => unknown) => {
    for (let i = 0; i < 100 && !check(); i++) await Bun.sleep(50);
    return check();
  };
  const hello = (token: string) =>
    fetch(`http://127.0.0.1:${server.port}/_sendlater/hello`, { method: 'POST', headers: { Authorization: `Bearer ${token}` } }).then((r) => r.status);
  const from = (body: string) => said.find((s) => s.body === body)?.sender;

  test("the owner's message goes as him, and is marked sent", async () => {
    expect(await until(() => from('owner'))).toBe(OWNER);
    expect(await until(() => lists.get(OWNER)?.items[0]?.sent)).toBeTruthy();
    expect(from('anna')).toBeUndefined(); // anna's waits for her hello
  });

  test('hello: a bad token gets 401, anna says hello and her message goes as anna', async () => {
    expect(await hello('nope')).toBe(401);
    expect(await hello('anna')).toBe(200);
    expect(await until(() => from('anna'))).toBe('@anna:weft.test');
    expect(await until(() => lists.get('@anna:weft.test')?.items[0]?.sent)).toBeTruthy();
  });

  test('a hello the service cannot act on is refused, and the next one works', async () => {
    chmodSync(files.doublepuppet, 0);
    expect(await hello('boris')).toBe(503);
    chmodSync(files.doublepuppet, 0o600);
    expect(from('boris')).toBeUndefined();
    expect(readFileSync(files.peopleFile, 'utf8')).toContain('@anna:weft.test');
    expect(statSync(files.peopleFile).mode & 0o777).toBe(0o600);
    expect(await hello('owner')).toBe(200);
    expect(readFileSync(files.peopleFile, 'utf8')).not.toContain(OWNER);
    expect(await hello('boris')).toBe(200);
    expect(await until(() => from('boris'))).toBe('@boris:weft.test');
    expect(said).toHaveLength(3); // each once
  });
});
