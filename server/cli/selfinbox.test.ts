// `weft selfinbox`: which messages become items and what each run does with them. The posts, the pictures' text and the
// speech are made up (Io), and so is every message; nothing is downloaded.
import { afterAll, describe, expect, test } from 'bun:test';
import { mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { open } from '../archive/db.ts';
import { allLinks, collect, keyOf, Listeners, MAX_TRIES, pageText, pick, readable, report, Store, streams, type Io, type Said } from './selfinbox.ts';

const NOW = Date.parse('2026-12-30T12:00:00Z'), MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR;
const dirs: string[] = [];
const temp = () => {
  const d = mkdtempSync(join(tmpdir(), 'weft-self-test-'));
  dirs.push(d);
  return d;
};
afterAll(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));

let n = 0;
const said = (minutesAgo: number, text: string, more: Partial<Said> = {}): Said => ({ id: `$${++n}`, ts: NOW - minutesAgo * MIN, me: true, text, net: 'instagram', files: [], ...more });
const file = (mime: string, name = 'subor') => ({ files: [{ id: '$f', name, mime, size: 9 }] });
const reel = (code: string) => `[Video] [https://www.instagram.com/reel/${code}/](https://www.instagram.com/reel/${code}/?id=1_2&is_sponsored=false)  (weft file '$x', 2 MB)`;

describe('messages to items', () => {
  test('a shared post is one item, with the words sent right after it as his note', () => {
    const post = said(60, reel('Aaa1')), note = said(60, 'treba využiť');
    note.ts = post.ts + 300;
    const { items } = pick([note, post], []);
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ link: 'https://www.instagram.com/reel/Aaa1/', kind: 'instagram', note: 'treba využiť', with: [note.id] });
  });
  test("the post's own caption is not his note, words beside a plain link are", () => {
    const { items } = pick([said(60, '[Obrázok] **autor Popis príspevku…**\n[https://www.instagram.com/p/Bbb2/](https://www.instagram.com/p/Bbb2/?id=3)', file('image/jpeg')),
      said(50, 'toto skús https://example.org/a?utm_source=x', { net: 'whatsapp' })], []);
    expect(items.map((x) => x.note)).toEqual(['', 'toto skús']);
    expect(items[1]!.link).toBe('https://example.org/a');
  });
  test('words of a later minute are an idea of their own', () => {
    expect(pick([said(60, reel('Ccc3')), said(59, 'iný nápad')], []).items.map((x) => x.kind)).toEqual(['instagram', 'note']);
  });
  test('every link of a message is an item, one post under two addresses only once', () => {
    expect(allLinks('https://a.example/1 https://b.example/2, https://c.example/3 (https://d.example/4)')).toHaveLength(4);
    expect(allLinks('https://www.instagram.com/reel/Ddd4/ https://www.instagram.com/someone/reel/Ddd4/?igsh=1')).toHaveLength(1);
    expect(keyOf('https://youtu.be/abc')).toBe(keyOf('https://www.youtube.com/watch?v=abc&t=3'));
    expect(keyOf('https://youtube.com/shorts/abc')).toBe('youtube:abc');
    expect(keyOf('https://twitter.com/a/status/12?s=20')).toBe('x:12');
  });
  test('voice messages, his own videos and a text that greets somebody are listed, never read', () => {
    const { items } = pick([said(5, "[Zvuková správa]  (weft file '$f')", file('audio/ogg')), said(4, '[Video]', file('video/mp4')), said(3, 'Dobrý deň, je ešte k dispozícii?'), said(2, 'Ahojky sú pozdrav')], []);
    expect(items.map((x) => x.state)).toEqual(['skipped', 'skipped', 'skipped', 'ok']);
    expect(items.slice(0, 3).every((x) => x.reason)).toBe(true);
    expect(JSON.stringify(items)).not.toContain('dispozícii');
  });
  test('what never arrived is told, the bridge\'s album line is not an item, nor what others wrote', () => {
    const { items } = pick([said(5, 'Failed to transfer media'), said(4, 'Sent an album with 2 images:'), said(3, 'cudzie', { me: false }), said(2, '**Message unavailable** This content may have been deleted')], []);
    expect(items.map((x) => [x.state, x.tries])).toEqual([['failed', MAX_TRIES], ['failed', MAX_TRIES]]);
  });
});

test('text of pictures: noise and repeated lines go, words stay', () => {
  expect(readable(['How to start\n|_ ~ x 1\nHOW TO START!', 'Krok 2: predaj\naa bb'])).toBe('How to start\nKrok 2: predaj');
});
test("a page's text is without its menu and scripts", () => {
  expect(pageText('<title>A &amp; B</title><nav>Menu</nav><script>x()</script><p>Prvý</p><p>Druhý&nbsp;odsek</p>')).toEqual({ title: 'A & B', text: 'Prvý\nDruhý odsek' });
});
test('a video is taken whole when it can be, else its sound beside its picture', () => {
  const f = (url: string, vcodec: string | null, acodec: string | null, height: number | null = null) => ({ url, vcodec, acodec, height, width: height, protocol: 'https' });
  expect(streams({ formats: [f('sound', 'none', 'aac'), f('whole', null, null), f('picture', 'vp9', 'none', 720)] })).toEqual(['whole']);
  expect(streams({ formats: [f('sound', 'none', 'aac'), f('big', 'vp9', 'none', 2160), f('picture', 'vp9', 'none', 720)] })).toEqual(['picture', 'sound']);
  expect(streams({ thumbnails: [] })).toEqual([]);
});

describe('runs', () => {
  type World = { posts: Record<string, Record<string, unknown>>; asked: string[]; deaf?: boolean };
  const io = (w: World): Io => ({
    async ytdlp(url) {
      w.asked.push(keyOf(url));
      const post = w.posts[keyOf(url)];
      if (!post) throw new Error('Instagram post is private');
      return post;
    },
    ytdlpFile: async () => 'video',
    get: async (url) => ({ type: 'image/jpeg', body: Buffer.from(url), url }),
    save: (body) => body.toString(),
    file: async (id) => `file:${id}`,
    card: async () => '',
    probe: async (path) => ({ path, seconds: 30, sound: true, picture: true }),
    frames: async (v) => [`frame of ${v.path}`],
    ocr: async (path) => `Words on ${path}`,
    speech: async (v) => {
      if (w.deaf) throw new Error('dell neodpovedá');
      return `[en] spoken in ${v.path}`;
    },
  });
  const go = (dir: string, w: World, messages: Said[], now = NOW, more: { retry?: boolean; up?: number } = {}) => collect({
    store: new Store(dir), messages: async (since) => messages.filter((m) => m.ts >= since), days: null, retry: more.retry ?? false, note: () => {},
    temp: join(temp(), 'items'), io: () => io(w), ready: async () => ({ up: more.up ?? 1, no: [] }), now,
  });
  const lines = (dir: string) => new Store(dir).items;

  test('all pictures of a post are read, and a second run does nothing', async () => {
    const dir = temp(), w: World = { asked: [], posts: { 'instagram:Eee5': { uploader: 'Autor', title: 'Post by x', description: 'Popis', entries: [{ thumbnail: 'https://cdn/one' }, { thumbnail: 'https://cdn/two' }, { formats: [{ url: 'https://cdn/three' }] }] } } };
    const messages = [said(60, reel('Eee5')), said(30, 'nápad')];
    const first = await go(dir, w, messages);
    expect(first.prepared).toHaveLength(2);
    expect(lines(dir)[0]).toMatchObject({ state: 'ok', author: 'Autor', text: 'Popis', speech: '[en] spoken in https://cdn/three', images: 'Words on https://cdn/one\nWords on https://cdn/two\nWords on frame of https://cdn/three' });
    expect(statSync(join(dir, 'polozky.jsonl')).mode & 0o777).toBe(0o600);
    const before = readFileSync(join(dir, 'polozky.jsonl'), 'utf8');
    const second = await go(dir, w, messages, NOW + 5 * MIN);
    expect(second.prepared).toHaveLength(0);
    expect(report(second)[0]).toBe('nič nové');
    expect(w.asked).toHaveLength(1);
    expect(readFileSync(join(dir, 'polozky.jsonl'), 'utf8')).toBe(before);
  });
  test('only what came since is taken, also with older messages at hand', async () => {
    const dir = temp(), w: World = { asked: [], posts: {} };
    const old = said(20 * 24 * 60, 'dávno'), one = said(60, 'prvý');
    expect((await go(dir, w, [old, one])).prepared.map((x) => x.note)).toEqual(['prvý']);
    const two = { ...said(0, 'druhý'), ts: NOW + HOUR };
    expect((await go(dir, w, [old, one, two], NOW + DAY)).prepared.map((x) => x.note)).toEqual(['druhý']);
  });
  test('the last minute waits, so a note that follows a post is not cut from it', async () => {
    const dir = temp(), w: World = { asked: [], posts: {} };
    expect((await go(dir, w, [said(0.5, 'práve teraz')])).prepared).toHaveLength(0);
  });
  test('what failed says why, waits an hour, is tried again and then done', async () => {
    const dir = temp(), w: World = { asked: [], posts: {} }, messages = [said(60, reel('Fff6'))];
    const first = await go(dir, w, messages);
    expect(first.failed[0]!.reason).toContain('private');
    expect(report(first).join('\n')).toContain('Fff6');
    await go(dir, w, messages, NOW + 5 * MIN);
    expect(w.asked).toHaveLength(1);
    w.posts['instagram:Fff6'] = { description: 'Popis', formats: [{ url: 'https://cdn/v' }] };
    expect((await go(dir, w, messages, NOW + 2 * HOUR)).failed).toHaveLength(0);
    expect(lines(dir)[0]).toMatchObject({ state: 'ok', text: 'Popis', reason: '', tries: 2 });
  });
  test('a failed post is given up after five tries, and --retry still asks', async () => {
    const dir = temp(), w: World = { asked: [], posts: {} }, messages = [said(60, reel('Ggg7'))];
    for (let i = 0; i < 8; i++) await go(dir, w, messages, NOW + i * 2 * HOUR);
    expect(w.asked).toHaveLength(MAX_TRIES);
    const lost = said(30, 'Failed to transfer media');
    await go(dir, w, [...messages, lost], NOW + 17 * HOUR, { retry: true });
    const last = await go(dir, w, [...messages, lost], NOW + 18 * HOUR, { retry: true });
    expect(w.asked).toHaveLength(MAX_TRIES + 2);
    expect(last.failed.find((x) => x.id === lost.id)!.reason).toContain('nepreniesol'); // nothing to ask for again
  });
  test('speech nobody could write down keeps the rest of the item and fails it', async () => {
    const dir = temp(), w: World = { asked: [], deaf: true, posts: { 'instagram:Hhh8': { description: 'Popis', formats: [{ url: 'https://cdn/v' }] } } };
    await go(dir, w, [said(60, reel('Hhh8'))]);
    expect(lines(dir)[0]).toMatchObject({ state: 'failed', text: 'Popis', reason: 'prepis reči: dell neodpovedá' });
  });
  test('without a computer for speech nothing is downloaded and the links stay new', async () => {
    const dir = temp(), w: World = { asked: [], posts: {} }, messages = [said(60, reel('Iii9'))];
    await expect(go(dir, w, messages, NOW, { up: 0 })).rejects.toThrow('nič sa nesťahovalo');
    expect(w.asked).toHaveLength(0);
    expect((await go(dir, w, messages)).prepared).toHaveLength(1);
  });
  test('with somebody waiting for each, things are made ready one at a time, also without speech', async () => {
    const dir = temp(), store = new Store(dir), seen: number[] = [], w: World = { asked: [], posts: { 'instagram:Kkk1': { title: 'x', description: 'Prvý' }, 'instagram:Kkk2': { title: 'x', description: 'Druhý' } } };
    await collect({ store, messages: async () => [said(60, 'nápad'), said(50, reel('Kkk1')), said(40, reel('Kkk2'))], days: null, retry: false, note: () => {}, temp: join(temp(), 'items'), io: () => io(w),
      ready: async () => ({ up: 0, no: ['dell'] }), now: NOW, each: async () => { seen.push(store.items.length); } });
    expect(seen).toEqual([1, 2, 3]);
  });
  test('a post sent twice is read once, words that came late join their post', async () => {
    const dir = temp(), w: World = { asked: [], posts: { 'instagram:Jjj1': { description: 'Popis', thumbnail: 'https://cdn/j' } } };
    const one = said(60, reel('Jjj1')), two = said(50, reel('Jjj1')), late = { ...said(0, 'pozri'), ts: one.ts + 400 };
    await go(dir, w, [one, two]);
    expect(w.asked).toHaveLength(1);
    expect(lines(dir).map((x) => x.text)).toEqual(['Popis', 'Popis']);
    expect((await go(dir, w, [one, two, late], NOW + MIN)).prepared.map((x) => x.note)).toEqual(['pozri']);
    expect((await go(dir, w, [one, two, late], NOW + 2 * MIN)).prepared).toHaveLength(0);
  });
  test('one run at a time; a dead one leaves no lock', () => {
    const store = new Store(temp()), unlock = store.lock()!;
    expect(store.lock()).toBeNull();
    unlock();
    expect(store.lock()).toBeFunction();
  });
});

test('the command reads every conversation with himself and no other', async () => {
  const dir = temp(), ME = '@you:x', rid = (name: string) => `!${name}${'0'.repeat(43 - name.length)}`;
  // His own Instagram chat says it is his own, WhatsApp's only by being merged with it; a namesake merged by mistake writes back.
  const rooms: Record<string, { protocol: string; own?: boolean; lines: [string, string][] }> = {
    [rid('ig')]: { protocol: 'instagramgo', own: true, lines: [[ME, 'prvý nápad']] },
    [rid('wa')]: { protocol: 'whatsapp', lines: [[ME, 'druhý nápad']] },
    [rid('menovec')]: { protocol: 'facebookgo', lines: [[ME, 'pre menovca'], ['@facebook_1:x', 'Kto si?']] },
    [rid('jana')]: { protocol: 'whatsapp', lines: [[ME, 'pre Janu']] },
  };
  const asked: string[] = [], writes: string[] = [];
  const state = (id: string) => [
    { type: 'm.bridge', state_key: 'b', content: { protocol: { id: rooms[id]!.protocol }, channel: { id: 'ja', 'fi.mau.receiver': rooms[id]!.own ? 'ja' : 'iný' } } },
    { type: 'm.room.member', state_key: ME, content: { membership: 'join', displayname: 'You' } }];
  const events = (id: string) => rooms[id]!.lines.map(([sender, body], i) => ({ type: 'm.room.message', event_id: `$${id.slice(1, 5)}${i}`, sender, origin_server_ts: Date.now() - (60 - i) * MIN, content: { msgtype: 'm.text', body } }));
  const server = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch(req) {
    const p = decodeURIComponent(new URL(req.url).pathname).replace('/_matrix/client/v3', '');
    if (req.method !== 'GET') writes.push(`${req.method} ${p}`);
    if (p === '/account/whoami') return Response.json({ user_id: ME });
    if (p === '/pushrules/') return Response.json({ global: {} });
    if (p === '/sync') return Response.json({ rooms: { join: Object.fromEntries(Object.keys(rooms).map((k) => [k, { state: { events: state(k) }, timeline: { events: events(k) } }])) } });
    if (p.endsWith('/account_data/sk.karchi.merges')) return Response.json({ groups: [{ id: 'ja', rooms: [rid('wa'), rid('ig'), rid('menovec')] }] });
    const m = /^\/rooms\/([^/]+)\/messages$/.exec(p);
    if (m) {
      asked.push(m[1]!);
      return Response.json({ chunk: events(m[1]!).reverse() });
    }
    return Response.json({ errcode: 'M_NOT_FOUND' }, { status: 404 });
  } });
  await Bun.write(join(dir, 'token'), 'tok');
  open(join(dir, 'archive.db')).close();
  const base = `http://127.0.0.1:${server.port}`;
  const weft = async (...args: string[]) => {
    const p = Bun.spawn([process.execPath, join(import.meta.dir, 'weft.ts'), 'selfinbox', ...args], { stdin: 'ignore', stdout: 'pipe', stderr: 'pipe',
      env: { ...process.env, TZ: 'Europe/Bratislava', HOME: dir, HS: base, ARCHIVE: base, LINKS: base, BRIDGES: base, ARCHIVE_DB: join(dir, 'archive.db'), TOKEN_FILE: join(dir, 'token'), NAMES_FILE: join(dir, 'names.json'), SELFINBOX: join(dir, 'self'), WEFT_SPEECH_HOSTS: '' } });
    const [out, err, code] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited]);
    return { out, err, code };
  };
  try {
    const first = await weft();
    expect(first.out).toStartWith('pripravené: 2,');
    expect(first.err).toContain('píše v ňom aj niekto iný');
    expect(asked).not.toContain(rid('jana'));
    const shown = (await weft('--show')).out;
    expect(shown.trim().split('\n').map((l) => (JSON.parse(l) as { note: string }).note).sort()).toEqual(['druhý nápad', 'prvý nápad']);
    expect((await weft()).out).toStartWith('nič nové');
    expect(writes).toEqual([]);
  } finally {
    await server.stop(true);
  }
});

test('speech goes to another computer when one fails, and one that does not answer is named', async () => {
  const calls: string[] = [];
  const l = new Listeners(['prvy', 'druhy', 'treti'], async (cmd) => {
    const host = cmd.at(-2)!, setup = cmd.at(-1)!.includes('uv venv');
    if (host === 'treti') throw new Error('No route to host');
    if (setup) return '';
    calls.push(host);
    if (calls.length === 1) throw new Error('Killed');
    return JSON.stringify({ language: 'en', text: ' hello ' });
  });
  expect(await l.start()).toEqual({ up: 2, no: ['treti: No route to host'] });
  expect(await l.hear(new Blob(['x']), 3)).toBe('[en] hello');
  expect(new Set(calls).size).toBe(2);
});
