import { afterAll, expect, test } from 'bun:test';
import { mkdtempSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { serve } from '../api/main.ts';
import { fakeWhoami, PEOPLE } from '../lib/fake-whoami.ts';
import { json } from '../lib/http.ts';
import { whenService } from './index.ts';

const dir = mkdtempSync(join(tmpdir(), 'weft-when-'));
process.env.APPSERVICE_DIR = join(dir, 'appservices'); // none: every account of the fake server is a person
const hs = fakeWhoami();
// The model: counts questions, answers after `delay` ms with `content`.
const model = { asked: 0, delay: 0, down: false, content: JSON.stringify({ plan: true, title: '  Tréning \n večer ' }) as unknown };
const llm = Bun.serve({
  port: 0,
  hostname: '127.0.0.1',
  async fetch(req) {
    const body = (await req.json()) as { messages: { content: string }[] };
    model.asked++;
    await Bun.sleep(model.delay);
    const said = body.messages[1]?.content ?? '';
    if (!said.startsWith('Message: ') || model.down) return json({}, 400);
    // The question whether a message waits for an answer names no time: here a question mark is what waits.
    if (!said.includes('Time read from it')) return json({ choices: [{ message: { content: JSON.stringify({ kind: said.includes('?') ? 'question' : 'info' }) } }] });
    return json({ choices: [{ message: { content: model.content } }] });
  },
});
const service = whenService({ hs: `http://127.0.0.1:${hs.port}`, owner: PEOPLE.owner, port: 0, llm: `http://127.0.0.1:${llm.port}`, state: join(dir, 'state'), waitMs: 2_500, perMinute: 40 });
const server = serve(service);
afterAll(() => {
  server.stop(true);
  hs.stop(true);
  llm.stop(true);
  rmSync(dir, { recursive: true, force: true });
});

const judge = async (token: string, text: string | unknown = 'zajtra o 17:00 tréning', raw?: string) => {
  const res = await fetch(`http://127.0.0.1:${server.port}/_when/judge`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: raw ?? JSON.stringify({ text, when: '2026-11-27T17:00' }),
  });
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
};

test('a verdict per person; the owner\'s kept one answers again without the model', async () => {
  expect(await judge('anna')).toEqual({ status: 200, body: { plan: true, title: 'Tréning večer' } });
  const before = model.asked;
  expect((await judge('boris')).status).toBe(200);
  expect(model.asked).toBe(before + 1); // not answered from anna's verdict
  expect((await judge('owner')).status).toBe(200);
  expect(model.asked).toBe(before + 2);
  expect(await judge('owner')).toEqual({ status: 200, body: { plan: true, title: null } }); // kept: no title
  expect(model.asked).toBe(before + 2);
  expect(statSync(join(dir, 'state')).mode & 0o777).toBe(0o700);
  expect(statSync(join(dir, 'state', 'judged.sqlite')).mode & 0o777).toBe(0o600);
  // Neither the text nor the title is kept.
  const rows = service.judge.db.query<{ key: string }, []>('select key from verdicts').all();
  expect(rows.every((r) => /^[0-9a-f]{64}$/.test(r.key))).toBe(true);
});

test('refusals: bad token, bad body, too long, other paths', async () => {
  expect((await judge('nope')).status).toBe(401);
  expect((await judge('owner', '', '[1]')).body).toEqual({ error: 'text and when, please' });
  expect((await judge('owner', '', '{"text": "a"}')).status).toBe(400);
  expect((await judge('owner', '   ')).body).toEqual({ error: 'text missing or too long' });
  expect((await judge('owner', 'x'.repeat(501))).status).toBe(400);
  expect((await fetch(`http://127.0.0.1:${server.port}/_when/judge`)).status).toBe(404);
});

test('a model that answers nonsense or is down: 503, nothing kept', async () => {
  model.content = 'not json';
  expect((await judge('owner', 'pondelok o 9:00 schôdza')).status).toBe(503);
  model.content = JSON.stringify({ plan: [], title: 7 });
  expect((await judge('owner', 'pondelok o 9:00 schôdza')).body).toEqual({ plan: false, title: '7' });
  model.content = JSON.stringify({ plan: true, title: 'Tréning' });
});

test("a slow model: friends' questions never make the owner wait past his limit, one friend at a time", async () => {
  model.delay = 1_500;
  const friends = [0, 1, 2, 3].map((i) => judge('boris', `piatok ${i} o 18:00`).then((r) => r.status));
  await Bun.sleep(200);
  const owner = (await judge('owner', 'sobota o 9:00 výlet')).status;
  const done = await Promise.all(friends);
  expect(owner).toBe(200);
  expect(done.filter((s) => s === 200).length).toBeLessThanOrEqual(1);
  model.delay = 0;
});

test("friends' questions never use up the owner's minute", async () => {
  const small = whenService({ hs: `http://127.0.0.1:${hs.port}`, owner: PEOPLE.owner, port: 0, llm: `http://127.0.0.1:${llm.port}`, state: join(dir, 'small'), waitMs: 2_500, perMinute: 3 });
  const s = serve(small);
  const ask = (token: string, text: string) =>
    fetch(`http://127.0.0.1:${s.port}/_when/judge`, { method: 'POST', headers: { Authorization: `Bearer ${token}` }, body: JSON.stringify({ text, when: 'x' }) }).then((r) => r.status);
  const friend = [];
  for (const i of [0, 1, 2]) friend.push(await ask('anna', `nedeľa ${i} o 10:00`));
  expect(friend).toEqual([200, 200, 503]);
  expect(await ask('owner', 'pondelok o 8:00 test')).toBe(200);
  s.stop(true);
});

test('whether a message waits for an answer: the model is asked once a text', async () => {
  const reply = async (token: string, body: unknown) => {
    const res = await fetch(`http://127.0.0.1:${server.port}/_when/reply`, { method: 'POST', headers: { Authorization: `Bearer ${token}` }, body: JSON.stringify(body) });
    return { status: res.status, body: (await res.json()) as Record<string, unknown> };
  };
  const before = model.asked;
  expect(await reply('owner', { text: 'Prídeš?' })).toEqual({ status: 200, body: { reply: true } });
  expect(await reply('owner', { text: 'Som doma.' })).toEqual({ status: 200, body: { reply: false } });
  expect(await reply('owner', { text: 'Prídeš?' })).toEqual({ status: 200, body: { reply: true } });
  expect(model.asked).toBe(before + 2);
  expect((await reply('anna', { text: 'Prídeš?' })).body).toEqual({ reply: true }); // asked again: nobody learns from another's verdict
  expect(model.asked).toBe(before + 3);
  expect((await reply('nope', { text: 'Prídeš?' })).status).toBe(401);
  expect(await reply('owner', {})).toEqual({ status: 400, body: { error: 'text, please' } });
  model.down = true;
  expect((await reply('owner', { text: 'A zajtra?' })).status).toBe(503);
  model.down = false;
  expect((await reply('owner', { text: 'A zajtra?' })).body).toEqual({ reply: true }); // a failure is not kept
});
