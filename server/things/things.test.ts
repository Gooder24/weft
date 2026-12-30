import { afterAll, expect, test } from 'bun:test';
import { mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { serve } from '../api/main.ts';
import { fakeWhoami, PEOPLE } from '../lib/fake-whoami.ts';
import { type Group, thingsService, titleOf, wordsOf } from './index.ts';

const dir = mkdtempSync(join(tmpdir(), 'weft-things-'));
process.env.APPSERVICE_DIR = join(dir, 'appservices'); // none: every account of the fake server is a person
const hs = fakeWhoami();
const stops: (() => void)[] = [];
afterAll(() => {
  for (const stop of stops) stop();
  hs.stop(true);
  rmSync(dir, { recursive: true, force: true });
});

const start = (name: string, more: Partial<Parameters<typeof thingsService>[0]> = {}) => {
  const seen = { read: [] as string[], asked: [] as string[] };
  const service = thingsService({
    hs: `http://127.0.0.1:${hs.port}`, owner: PEOPLE.owner, port: 0, state: join(dir, name), gapMs: 0,
    read: async (url) => { seen.read.push(url); return `Eva: about agents ${seen.read.length}`; },
    ask: async (text): Promise<Group> => { seen.asked.push(text); return text.includes('agents') ? 'ai' : 'app'; },
    ...more,
  });
  const server = serve(service);
  stops.push(() => { service.stop!(); server.stop(true); });
  const sort = async (links: unknown, token = 'owner') => {
    const res = await fetch(`http://127.0.0.1:${server.port}/_things/sort`, { method: 'POST', headers: { Authorization: `Bearer ${token}` }, body: JSON.stringify({ links }) });
    return { status: res.status, body: (await res.json()) as { sorted: Record<string, { group: string; title: string }>; waiting: number } };
  };
  return { service, sort, seen };
};
const reel = (id: string) => `https://www.instagram.com/reel/${id}/`;

test('a link is sorted once: by the words it came with, else by what the link reader finds', async () => {
  const { service, sort, seen } = start('once');
  const links = [{ url: reel('A'), text: '' }, { url: 'https://example.com/rust', text: 'tom: Rust in a week #rust https://example.com/x' }];
  expect(await sort(links)).toEqual({ status: 200, body: { sorted: {}, waiting: 2 } });
  await service.sorter.idle();
  expect((await sort(links)).body).toEqual({ sorted: {
    [reel('A')]: { group: 'ai', title: 'about agents 1' }, 'https://example.com/rust': { group: 'app', title: 'Rust in a week' },
  }, waiting: 0 });
  expect(seen.read).toEqual([reel('A')]);
  expect(seen.asked.length).toBe(2);
  expect(statSync(join(dir, 'once')).mode & 0o777).toBe(0o700);
  expect(statSync(join(dir, 'once', 'sorted.sqlite')).mode & 0o777).toBe(0o600);
  const keys = service.sorter.db.query<{ key: string }, []>('select key from sorted').all();
  expect(keys.every((r) => /^[0-9a-f]{64}$/.test(r.key))).toBe(true);
});

test('Instagram is read one page at a time with the gap between, and never more than the day allows', async () => {
  const at: number[] = [];
  const { service, sort } = start('slow', { gapMs: 300, perDay: 3, read: async () => { at.push(Date.now()); return 'Eva: agents'; } });
  const links = ['A', 'B', 'C', 'D', 'E'].map((id) => ({ url: reel(id), text: '' }));
  await sort(links);
  await service.sorter.idle();
  expect(at.length).toBe(3);
  expect(Math.min(at[1]! - at[0]!, at[2]! - at[1]!)).toBeGreaterThanOrEqual(295);
  await sort([...links, { url: reel('F'), text: 'eva: words of its own' }]);
  await service.sorter.idle();
  expect(at.length).toBe(3); // the day is used up, what needs no reading is still sorted
  expect(Object.keys((await sort([{ url: reel('F'), text: '' }])).body.sorted)).toEqual([reel('F')]);
});

test('no words to judge: no topic and no guess; what failed is not asked again at once', async () => {
  let asked = 0, reads = 0;
  const { service, sort } = start('none', {
    ask: async () => { asked++; throw new Error('model down'); },
    read: async (url) => { reads++; return url.includes('gone') ? null : '🫶'; },
  });
  await sort([{ url: reel('emoji'), text: '' }, { url: reel('gone'), text: '' }, { url: reel('down'), text: 'eva: about agents' }]);
  await service.sorter.idle();
  const after = (await sort([{ url: reel('emoji'), text: '' }, { url: reel('gone'), text: '' }, { url: reel('down'), text: 'eva: about agents' }])).body;
  await service.sorter.idle();
  expect(after).toEqual({ sorted: { [reel('emoji')]: { group: 'none', title: '🫶' }, [reel('gone')]: { group: 'none', title: '' } }, waiting: 0 });
  expect([asked, reads]).toEqual([1, 2]);
});

test('refusals: a stranger, another person of the server, what is no link', async () => {
  const { sort } = start('refuse');
  expect((await sort([], 'nope')).status).toBe(401);
  expect((await sort([], 'anna')).status).toBe(404);
  expect((await sort('x')).status).toBe(400);
  expect((await sort([{ url: 'file:///etc/passwd' }])).status).toBe(400);
  expect((await sort(Array.from({ length: 501 }, (_, i) => ({ url: reel(String(i)) })))).status).toBe(400);
});

test('the words of a card and the line the app shows', () => {
  expect(wordsOf({ platform: 'instagram', title: 'Eva | founder na Instagrame:: "How I found\nmy first investor"', description: '12 likes' })).toBe('Eva | founder: How I found\nmy first investor');
  expect(wordsOf({ platform: 'instagram', title: 'Eva on Instagram: "Hi"' })).toBe('Eva: Hi');
  expect(wordsOf({ platform: 'instagram', title: 'Eva na Instagrame:' })).toBe('');
  expect(wordsOf({ platform: 'youtube', title: 'Rust in a week', description: 'A course.', author: { name: 'Tom' } })).toBe('Tom: Rust in a week A course.');
  expect(titleOf('eva: Build agents #ai #agents https://example.com')).toBe('Build agents');
  expect([...titleOf(`eva: ${'word '.repeat(60)}`)].length).toBeLessThanOrEqual(111);
});

test('what the AI said is given to the owner only, and only what is newer than they have', async () => {
  const file = join(dir, 'odpovede.jsonl');
  const line = (id: string, at: number, verdict = 'skip') => `${JSON.stringify({ id, at, verdict, text: verdict === 'none' ? '' : `o ${id}`, by: 'AI', key: 'x', run: 'y' })}\n`;
  const { service } = start('advice', { advice: file });
  const get = async (since: number, token = 'owner') => {
    const res = await service.fetch!(new Request(`http://x/_things/advice?since=${since}`, { headers: { Authorization: `Bearer ${token}` } }));
    return { status: res.status, body: await res.json() as { at: number; answers: { id: string }[] } };
  };
  expect((await get(0)).body).toEqual({ at: 0, answers: [] });
  writeFileSync(file, line('$a', 5) + line('$b', 9));
  expect((await get(5)).body).toEqual({ at: 9, answers: [{ id: '$b', verdict: 'skip', text: 'o $b', by: 'AI' }] as never });
  writeFileSync(file, line('$a', 5) + line('$b', 12, 'none') + line('$c', 11));
  expect((await get(9)).body.answers.map((a) => a.id)).toEqual(['$b', '$c']);
  // a kind added to an old answer later reaches a device that has the answer already
  writeFileSync(file, line('$a', 5).replace('}', ',"kind":"learn","upd":20,"claim":"c","truth":{"level":"opinion","why":""}}'));
  expect((await get(12)).body).toEqual({ at: 20, answers: [{ id: '$a', verdict: 'skip', text: 'o $a', by: 'AI', kind: 'learn', truth: { level: 'opinion', why: '' } }] } as never);
  writeFileSync(file, line('$a', 5) + line('$b', 12, 'none') + line('$c', 11));
  expect((await get(0, 'anna')).status).toBe(404);
  expect((await get(0, 'nobody')).status).toBe(401);
});
