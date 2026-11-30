import { afterAll, describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { serve } from '../api/main.ts';
import { bearer, json } from '../lib/http.ts';
import { type Answer, classify, type Connect, type Fetcher, fetchPage, limits, linksService, once, parseMeta, Reader, Refused, resolve, splitRefuses, Timeout, TooBig, vttText } from './index.ts';

const page = (html: string, status = 200, ctype = 'text/html'): Answer => ({ status, headers: { 'content-type': ctype }, body: new TextEncoder().encode(html) });
const site = (pages: Record<string, Answer>): Connect => async (url) => pages[url] ?? page('', 404);

describe('fetch reaches only the public internet', () => {
  const ok: Connect = async () => page('<title>ok</title>');
  test('private, loopback, link-local, NAT64 local and multicast addresses are refused before connecting', async () => {
    for (const url of ['http://127.0.0.1/', 'http://10.1.2.3/', 'http://[::1]/', 'http://169.254.169.254/latest', 'http://[64:ff9b:1::a00:1]/', 'http://[64:ff9b::a00:1]/', 'http://224.0.0.1/', 'http://[::ffff:192.168.1.1]/', 'http://localhost/']) {
      await expect(fetchPage(url, 1000, '*/*', ok)).rejects.toBeInstanceOf(Refused);
    }
    expect((await fetchPage('http://[64:ff9b::808:808]/', 1000, '*/*', ok))[1]).toBe(200); // NAT64 of a public address
  });
  test('only http(s) on 80/443, no name and password', async () => {
    for (const url of ['ftp://8.8.8.8/', 'http://8.8.8.8:8080/', 'http://u:p@8.8.8.8/', 'file:///etc/passwd', 'http://[::1']) {
      await expect(fetchPage(url, 1000, '*/*', ok)).rejects.toBeInstanceOf(Refused);
    }
  });
  test('every redirect is checked again, and at most five are followed', async () => {
    const to = (location: string): Answer => ({ status: 302, headers: { location }, body: new Uint8Array() });
    await expect(fetchPage('http://8.8.8.8/', 1000, '*/*', site({ 'http://8.8.8.8/': to('http://127.0.0.1/admin') }))).rejects.toThrow('nie je verejná');
    const chain = site(Object.fromEntries(Array.from({ length: 7 }, (_, i) => [`http://8.8.8.8/${i}`, to(`/${i + 1}`)])));
    await expect(fetchPage('http://8.8.8.8/0', 1000, '*/*', chain)).rejects.toThrow('priveľa presmerovaní');
    const [final, status] = await fetchPage('http://8.8.8.8/a', 1000, '*/*', site({ 'http://8.8.8.8/a': to('b?x=1'), 'http://8.8.8.8/b?x=1': page('fine') }));
    expect([final, status]).toEqual(['http://8.8.8.8/b?x=1', 200]);
  });
  test('a body over its cap is refused', async () => {
    await expect(fetchPage('http://8.8.8.8/', 3, '*/*', ok)).rejects.toThrow('too big');
  });
  test('a real connection: pinned to the checked address, ends at its deadline, stops at its cap', async () => {
    const slow = Bun.serve({
      hostname: '127.0.0.1',
      port: 0,
      fetch(req) {
        const path = new URL(req.url).pathname;
        // One byte every 50 ms, for ever.
        if (path === '/trickle') return new Response(new ReadableStream({ pull: async (c) => (await Bun.sleep(50), c.enqueue(new Uint8Array([120]))) }));
        if (path === '/big') return new Response('x'.repeat(100));
        if (path === '/moved') return new Response(null, { status: 302, headers: { location: '/x' } });
        return new Response(req.headers.get('host') + ' ' + req.headers.get('user-agent'));
      },
    });
    const at = (path: string, cap = 1000, ms = 2000) => once(new URL(`http://pinned.invalid:${slow.port}${path}`), { address: '127.0.0.1', family: 4 }, cap, '*/*', Date.now() + ms);
    try {
      const plain = await at('/');
      expect(new TextDecoder().decode(plain.body)).toBe(`pinned.invalid:${slow.port} Mozilla/5.0 (X11; Linux x86_64) WeftLinkReader/1.0`);
      const started = Date.now();
      await expect(at('/trickle', 1_000_000, 300)).rejects.toBeInstanceOf(Timeout);
      expect(Date.now() - started).toBeLessThan(1500);
      await expect(at('/big', 50)).rejects.toBeInstanceOf(TooBig);
      expect(await at('/moved')).toMatchObject({ status: 302, headers: { location: '/x' } });
    } finally {
      slow.stop(true);
    }
  });
  test('a public name that answers a local address is refused before any byte goes out', async () => {
    // The network itself, against a server on 127.0.0.1 reached as a public name: refused before any byte goes out.
    let reached = 0;
    const local = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch: () => (reached++, new Response('x')) });
    try {
      expect((await resolve(`http://localhost:${local.port}/`)).status).toBe('blocked');
      expect((await resolve('http://localhost/')).status).toBe('blocked');
      expect(reached).toBe(0);
    } finally {
      local.stop(true);
    }
  });
});

describe('what a link is', () => {
  test('classify', () => {
    expect(classify('https://www.instagram.com/p/X/')).toEqual(['instagram', 'post']);
    expect(classify('https://instagram.com/stories/a/1')).toEqual(['instagram', 'story']);
    expect(classify('https://youtu.be/abc')).toEqual(['youtube', 'video']);
    expect(classify('https://m.youtube.com/@chan')).toEqual(['youtube', 'profile']);
    expect(classify('https://vm.tiktok.com/Z/')).toEqual(['tiktok', 'short_link']);
    expect(classify('https://www.tiktok.com/@u/photo/1')).toEqual(['tiktok', 'post']);
    expect(classify('https://fb.watch/x')).toEqual(['facebook', 'video']);
    expect(classify('https://x.com/a/status/1')).toEqual(['x', 'post']);
    expect(classify('http://[::1')).toEqual(['web', 'page']);
  });
  test('meta tags: quoted ">", entities, the first of a kind, Python\'s whitespace', () => {
    const m = parseMeta('<meta content="a>b &amp; c" property="og:title"><meta property="og:title" content="second"><meta name=description content=x\u0085y><title>\n T  i  </title>');
    expect(m).toEqual({ 'og:title': 'a>b & c', description: 'x', title: 'T i' });
  });
  test('subtitles: header, numbers, timings and tags go, repeated lines once', () => {
    expect(vttText(new TextEncoder().encode('WEBVTT\n\n1\n00:00.000 --> 00:01.000\n<c>Ahoj</c> svet\n\n2\n00:01.000 --> 00:02.000\nAhoj svet\nNOTE x\nĎalej'))).toBe('Ahoj svet Ďalej');
  });
  test('cards: a page, a private Instagram post, a story, a YouTube video with its captions listed', async () => {
    const fetcher = (pages: Record<string, [number, string, string]>): Fetcher => async (url) => {
      const p = pages[url] ?? [404, 'text/html', ''];
      return [url, p[0], p[1], new TextEncoder().encode(p[2])];
    };
    const web = await resolve('https://example.org/a', fetcher({ 'https://example.org/a': [200, 'text/html', '<meta property="og:title" content="T"><meta property="og:image" content="/i.png">'] }));
    expect(web).toMatchObject({ status: 'ok', title: 'T', image: 'https://example.org/i.png', source: 'opengraph' });
    const ig = await resolve('https://www.instagram.com/p/X/', fetcher({ 'https://www.instagram.com/p/X/': [200, 'text/html', '<title>Instagram</title>'] }));
    expect(ig.status).toBe('private');
    expect((await resolve('https://instagram.com/stories/a/1', fetcher({}))).status).toBe('unsupported');
    const yt = 'https://www.youtube.com/watch?v=dQw4w9WgXcQ';
    const card = await resolve(yt, fetcher({
      [`https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(yt)}`]: [200, 'application/json', JSON.stringify({ title: 'Song', author_name: 'A', author_url: 'https://www.youtube.com/@a' })],
      [yt]: [200, 'text/html', 'var ytInitialPlayerResponse = {"videoDetails":{"shortDescription":"D"},"captions":{"playerCaptionsTracklistRenderer":{"captionTracks":[{"languageCode":"sk","kind":"asr"}]}}};</script>'],
    }));
    expect(card).toMatchObject({ title: 'Song', description: 'D', source: 'oembed+watch-page', captions: { state: 'listed', languages: ['sk (auto)'] } });
  });
});

describe('the reader: per person, cached, limited', () => {
  test('two asks at once fetch once; a card names images only for its own person', async () => {
    let fetched = 0;
    const r = new Reader(async (url) => (fetched++, await Bun.sleep(20), [url, 200, 'text/html', new TextEncoder().encode('<meta property="og:title" content="t"><meta property="og:image" content="https://i.org/a.png">')]));
    const [a, b] = await Promise.all([r.get('https://p.org/x'), r.get('https://p.org/x')]);
    expect(a).toBe(b);
    expect(fetched).toBe(1);
    expect(r.imageOk('https://i.org/a.png')).toBe(true);
    expect(r.imageOk('https://i.org/a.png', '@anna:weft.test')).toBe(false);
  });
  test('broken brackets cost no fetch and no limit; a broken og:image leaves the card without a picture', async () => {
    let fetched = 0;
    const r = new Reader(async (url) => (fetched++, [url, 200, 'text/html', new TextEncoder().encode('<meta property="og:title" content="t"><meta property="og:image" content="//">')]));
    for (const bad of ['http://[::1', 'http://example.com]', 'http://[127.0.0.1]/', 'http://x[::1]/', 'http://[::1]]/']) {
      expect(await r.get(bad)).toMatchObject({ status: 'error', reason: 'Neplatná adresa.' });
    }
    expect(fetched).toBe(0);
    expect(splitRefuses('http://[::1]:8080/')).toBe(false);
    expect(await r.get('https://p.org/x')).toMatchObject({ status: 'ok', title: 't', image: '' });
  });
  test('an image a new card names again stays allowed when older ones go', async () => {
    const imgs: Record<string, string> = { a: 'https://i.org/x.png', b: 'https://i.org/y.png', c: 'https://i.org/x.png', d: 'https://i.org/z.png' };
    const r = new Reader(async (url) => [url, 200, 'text/html', new TextEncoder().encode(`<meta property="og:title" content="t"><meta property="og:image" content="${imgs[url.slice(-1)]}">`)]);
    const keep = limits.CACHE_MAX;
    limits.CACHE_MAX = 2;
    try {
      for (const k of 'abcd') await r.get(`https://p.org/${k}`);
    } finally {
      limits.CACHE_MAX = keep;
    }
    expect(r.imageOk('https://i.org/x.png') && !r.imageOk('https://i.org/y.png')).toBe(true);
  });
});

describe('the service: every person of the server, each only about their own', () => {
  const dir = mkdtempSync(join(tmpdir(), 'weft-links-'));
  writeFileSync(join(dir, 'net.yaml'), "id: net\nsender_localpart: netbot\nnamespaces:\n  users:\n  - exclusive: true\n    regex: '@net_.*:weft\\.test'\n");
  process.env.APPSERVICE_DIR = dir;
  const PEOPLE: Record<string, string> = { owner: '@owner:weft.test', anna: '@anna:weft.test', boris: '@boris:weft.test', ghost: '@net_ghost:weft.test' };
  const hs = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    routes: {
      '/_matrix/client/v3/account/whoami': (req) => {
        const user = PEOPLE[bearer(req)];
        return user ? json({ user_id: user }) : json({ errcode: 'M_UNKNOWN_TOKEN', error: 'nope' }, 401);
      },
    },
  });
  const fetched: string[] = [];
  const reader = new Reader(async (url) => {
    fetched.push(url);
    return [url, 200, 'text/html', new TextEncoder().encode('<meta property="og:title" content="Titulok"><meta property="og:image" content="https://example.org/a.png">')];
  });
  const server = serve(linksService({ hs: `http://127.0.0.1:${hs.port}`, owner: PEOPLE.owner!, port: 0, reader, image: async (url) => [url, 200, 'image/png; x=1', new Uint8Array([1, 2])] }));
  afterAll(() => {
    server.stop(true);
    hs.stop(true);
    rmSync(dir, { recursive: true, force: true });
  });
  const get = (token: string, url = 'https://example.org/x', path = 'resolve') =>
    fetch(`http://127.0.0.1:${server.port}/_links/${path}?url=${encodeURIComponent(url)}`, { headers: { Authorization: `Bearer ${token}` } });
  const card = async (token: string, url?: string) => (await (await get(token, url)).json()) as { status: string; title: string };

  test('anna gets a card; boris gets his own, not hers; anna again from her cache', async () => {
    const res = await get('anna');
    expect(res.status).toBe(200);
    expect(res.headers.get('vary')).toBe('Authorization');
    expect(((await res.json()) as { title: string }).title).toBe('Titulok');
    await card('boris');
    await card('anna');
    expect(fetched).toHaveLength(2);
  });
  test('images: only one a card of the same person named', async () => {
    expect((await get('owner', 'https://example.org/a.png', 'image')).status).toBe(404);
    const img = await get('anna', 'https://example.org/a.png', 'image');
    expect([img.status, img.headers.get('content-type'), (await img.arrayBuffer()).byteLength]).toEqual([200, 'image/png', 2]);
  });
  test('a bad token or a bridge ghost gets nothing; no url or a long one is a 400', async () => {
    expect((await get('nope')).status).toBe(401);
    expect((await get('ghost')).status).toBe(401);
    expect((await get('anna', '')).status).toBe(400);
    expect((await get('anna', `https://example.org/${'x'.repeat(2048)}`)).status).toBe(400);
    expect((await fetch(`http://127.0.0.1:${server.port}/other`)).status).toBe(404);
  });
  test("a friend's links never use up the owner's reading", async () => {
    const same = [];
    for (let i = 0; i < 9; i++) same.push((await card('boris', `https://same.org/${i}`)).status);
    expect(same.filter((s) => s === 'limited').length).toBeGreaterThanOrEqual(1);
    expect((await card('owner', 'https://same.org/owner')).status).toBe('ok');
    const many = [];
    for (let i = 0; i < 12; i++) many.push((await card('boris', `https://ex${i}.org/`)).status);
    expect(many.filter((s) => s === 'limited').length).toBeGreaterThanOrEqual(2);
    expect((await card('owner', 'https://owner.org/o')).status).toBe('ok');
  });
});
