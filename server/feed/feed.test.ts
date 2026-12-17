// Feed's service against a fake network and clock: reading windows, sources (RSS, X with FxTwitter's retries,
// YouTube), redirects checked at every hop, Instagram (connect, stories and posts, unfollow) and the picture cache.
process.env.TZ = 'Europe/Bratislava';
import { afterAll, describe, expect, test } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { serve } from '../api/main.ts';
import { bearer, json } from '../lib/http.ts';
import { feedService, HTTPError, type Net, type Reply } from './index.ts';

const dir = mkdtempSync(join(tmpdir(), 'weft-feed-'));
const data = join(dir, 'data');
const apps = join(dir, 'appservices');
mkdirSync(apps);
writeFileSync(join(apps, 'net.yaml'), "id: net\nsender_localpart: netbot\nnamespaces:\n  users:\n  - exclusive: true\n    regex: '@net_.*:weft\\.test'\n");
process.env.APPSERVICE_DIR = apps;
const PEOPLE: Record<string, string> = { owner: '@owner:weft.test', anna: '@anna:weft.test', ghost: '@net_ghost:weft.test' };
const hs = Bun.serve({
  port: 0,
  hostname: '127.0.0.1',
  routes: {
    '/_matrix/client/v3/account/whoami': (req) => {
      const user = PEOPLE[bearer(req)];
      return user ? json({ user_id: user }) : json({ errcode: 'M_UNKNOWN_TOKEN' }, 401);
    },
  },
});

// ------------------------------------------------------------------ the fake world

let clock = Date.parse('2026-11-30T09:00:00+01:00');
const DNS: Record<string, string[]> = { 'example.org': ['93.184.215.14'], 'www.youtube.com': ['142.250.1.1'], 'api.fxtwitter.com': ['104.21.1.1'], 'x.com': ['104.244.42.1'], 'inside.example': ['192.168.1.5'] };
const pages = new Map<string, Reply | (() => Reply | Promise<Reply>)>();
const asked: string[] = [];
const sent: { url: string; method: string; headers: Record<string, string>; body?: string }[] = [];
const igAnswers = new Map<string, () => Reply>();
const reply = (body: string | Uint8Array, status = 200, headers: Record<string, string> = {}): Reply => ({ status, headers, body: typeof body === 'string' ? Buffer.from(body) : body });
const jsonReply = (v: unknown, status = 200) => reply(JSON.stringify(v), status);

const net: Net = {
  async lookup(host) {
    const a = DNS[host];
    if (!a) throw new HTTPError(0); // any OSError
    return a;
  },
  async publicGet(url) {
    asked.push(url);
    const p = pages.get(url);
    if (!p) return reply('', 404);
    return typeof p === 'function' ? p() : p;
  },
  async request(url, init) {
    sent.push({ url, method: init.method, headers: init.headers, body: init.body });
    if (url.startsWith('https://ig.test/')) {
      const answer = igAnswers.get(url.slice('https://ig.test/'.length).split('?')[0]!);
      return answer ? answer() : jsonReply({ message: 'nope' }, 404);
    }
    if (url.includes('/account_data/')) return jsonReply({});
    const p = pages.get(url);
    return p ? (typeof p === 'function' ? p() : p) : reply('', 404);
  },
};

/** When a refresh stops waiting for a late source: never by itself, so no test depends on time. */
let soon = new Promise<void>(() => {});

const svc = feedService({
  hs: `http://127.0.0.1:${hs.port}`, owner: PEOPLE.owner!, port: 0, data, igSession: join(data, 'instagram-session.json'), igPaused: false,
  windowMinutes: 10, windowCount: 3, webEvery: 600, xApi: 'https://api.fxtwitter.com/2/profile/', igApi: 'https://ig.test/', xPause: 0, net,
  soon: () => soon, now: () => clock,
});
const server = serve(svc);
afterAll(() => {
  svc.stop?.();
  server.stop(true);
  hs.stop(true);
  rmSync(dir, { recursive: true, force: true });
});

const call = async (token: string | null, method: string, path: string, body?: unknown) => {
  const res = await fetch(`http://127.0.0.1:${server.port}/_feed/${path}`, {
    method, headers: token ? { Authorization: `Bearer ${token}` } : {}, body: body === undefined ? undefined : JSON.stringify(body),
  });
  const type = res.headers.get('content-type') ?? '';
  return { status: res.status, type, body: type.startsWith('application/json') ? ((await res.json()) as any) : new Uint8Array(await res.arrayBuffer()) };
};
const ready = async () => {
  for (let i = 0; i < 100 && (await call('owner', 'GET', 'doc')).status === 503; i++) await Bun.sleep(20);
};

const RSS = (items: string) => `<?xml version="1.0"?><rss version="2.0"><channel><title>Blog</title>${items}</channel></rss>`;
const item = (n: number, date: string) => `<item><title>Post ${n}</title><link>https://example.org/${n}</link><pubDate>${date}</pubDate></item>`;

describe('feed', () => {
  test('only people of this server', async () => {
    await ready();
    expect((await call(null, 'GET', 'doc')).status).toBe(401);
    expect((await call('ghost', 'GET', 'doc')).status).toBe(401);
    expect((await call('nobody', 'GET', 'doc')).status).toBe(401);
    const r = await call('owner', 'GET', 'doc');
    expect(r.status).toBe(200);
    expect(r.type).toBe('application/json; charset=utf-8');
    expect(r.body).toMatchObject({ items: [], access: false, canOpen: true, locked: false, window: null, policy: { count: 3, minutes: 10, next: null } });
  });

  test('reading windows: open, the same one again, mirrored, closed, counted', async () => {
    sent.length = 0;
    let r = await call('owner', 'POST', 'window');
    expect(r.body.access).toBe(true);
    const start = r.body.window.start;
    expect(r.body.window).toEqual({ day: '2026-11-30', start, end: start + 600000, used: 1, count: 3, minutes: 10 });
    clock += 60000;
    r = await call('owner', 'POST', 'open');
    expect(r.body.window.start).toBe(start); // the running one, never a new one
    const put = sent.find((s) => s.url.includes('/account_data/sk.karchi.window'))!;
    expect(put.url).toBe(`http://127.0.0.1:${hs.port}/_matrix/client/v3/user/%40owner%3Aweft.test/account_data/sk.karchi.window`);
    expect(put.method).toBe('PUT');
    expect(put.headers.Authorization).toBe('Bearer owner');
    expect(JSON.parse(put.body!)).toMatchObject({ start, used: 1 });
    r = await call('owner', 'POST', 'window/close', { start: start + 1 }); // a late close of an older window
    expect(r.body.access).toBe(true);
    expect((await call('owner', 'POST', 'window/close', { start: 'x' })).status).toBe(400);
    r = await call('owner', 'POST', 'window/close', { start });
    expect(r.body.access).toBe(false);
    expect(r.body.window.end).toBe(clock);
    await call('owner', 'POST', 'window');
    clock += 11 * 60000;
    await call('owner', 'POST', 'window');
    clock += 11 * 60000;
    r = await call('owner', 'POST', 'window');
    expect(r.body).toMatchObject({ access: false, canOpen: false, locked: true, window: { used: 3 } });
    expect((await call('owner', 'POST', 'refresh')).status).toBe(403);
    expect((await call('owner', 'GET', 'media?id=x&n=0')).status).toBe(403);
  });

  test('a policy applies from tomorrow', async () => {
    expect((await call('owner', 'POST', 'policy', { count: 9, minutes: 10 })).status).toBe(400);
    expect((await call('owner', 'POST', 'policy', { count: true, minutes: 10 })).status).toBe(400);
    let r = await call('owner', 'POST', 'policy', { count: 5, minutes: 20 });
    expect(r.body.policy).toEqual({ count: 3, minutes: 10, next: { count: 5, minutes: 20, from: '2026-12-01' } });
    clock = Date.parse('2026-12-01T00:00:30+01:00');
    r = await call('owner', 'GET', 'doc');
    expect(r.body.policy).toEqual({ count: 5, minutes: 20, next: null });
    expect(r.body.canOpen).toBe(true);
    r = await call('owner', 'POST', 'window');
    expect(r.body.window).toMatchObject({ day: '2026-12-01', used: 1, minutes: 20 });
  });

  test('sources: RSS, an X profile after two failed tries, YouTube, and what cannot be added', async () => {
    let tries = 0;
    pages.set('https://api.fxtwitter.com/2/profile/someone/statuses', () => (++tries < 3 ? reply('', 503) : jsonReply({ code: 200, results: [{ id: '1', author: { screen_name: 'SomeOne' } }] })));
    pages.set('https://www.youtube.com/@chan', reply('<html>"externalId":"UCaaaaaaaaaaaaaaaaaaaaaa"</html>'));
    pages.set('https://www.youtube.com/feeds/videos.xml?channel_id=UCaaaaaaaaaaaaaaaaaaaaaa', reply('<feed xmlns="http://www.w3.org/2005/Atom"><title>Chan</title><entry><title>V</title><author><name>Kanál</name></author><link href="https://www.youtube.com/watch?v=a"/></entry></feed>'));
    let r = await call('owner', 'POST', 'settings', {
      sources: [{ url: 'example.org/feed.xml', name: '<b>Blog</b>', category: 'Tech' }, { url: 'https://x.com/someone' }, { url: 'https://www.youtube.com/@chan' }],
    });
    expect(r.status).toBe(200);
    expect(tries).toBe(3);
    expect(r.body.settings.sources.map((s: any) => [s.url, s.name, s.kind, s.category])).toEqual([
      ['https://example.org/feed.xml', 'Blog', undefined, 'Tech'],
      ['https://x.com/SomeOne', '@SomeOne', 'x', undefined],
      ['https://www.youtube.com/feeds/videos.xml?channel_id=UCaaaaaaaaaaaaaaaaaaaaaa', 'Chan', 'youtube', undefined],
    ]);
    expect(r.body.settings.sources[0].id).toMatch(/^[0-9a-f]{16}$/);
    const before = readFileSync(join(data, 'settings.json'), 'utf8');
    r = await call('owner', 'POST', 'settings', {
      sources: [{ url: 'https://inside.example/feed' }, { url: 'https://example.org:8443/x' }, 'x', { url: 'https://x.com/home' }, { url: 'https://nowhere.test/' }],
    });
    expect(r.status).toBe(400);
    expect(r.body).toEqual({ error: 'Niektoré zdroje sa nedajú pridať. Skontroluj adresu RSS, kanála YouTube alebo profilu na X.', field: 'sources', invalidIndices: [0, 1, 2, 3, 4] });
    expect(readFileSync(join(data, 'settings.json'), 'utf8')).toBe(before);
    expect(statSync(join(data, 'settings.json')).mode & 0o777).toBe(0o600);
  });

  test('refresh reads the sources once a window, a redirect inside is refused, failures keep the old items', async () => {
    pages.set('https://example.org/feed.xml', reply('', 302, { location: '/moved.xml' }));
    pages.set('https://example.org/moved.xml', reply(RSS(item(1, 'Tue, 01 Dec 2026 08:00:00 +0100') + item(2, 'Tue, 01 Dec 2026 09:00:00 +0100'))));
    // The second is a repost of someone who is not a source: only people Karchi follows show.
    pages.set('https://api.fxtwitter.com/2/profile/SomeOne/statuses', jsonReply({ code: 200, results: [{ id: '7', text: 'hi', author: { screen_name: 'SomeOne', name: 'S' }, created_timestamp: 1764576000 },
      { id: '8', text: 'repost', author: { screen_name: 'Stranger', name: 'X' }, created_timestamp: 1764576100 }] }));
    asked.length = 0;
    let r = await call('owner', 'POST', 'refresh');
    expect(r.status).toBe(200);
    expect(r.body.items.map((i: any) => i.title)).toEqual(['Post 2', 'Post 1', 'hi', 'V']);
    expect(r.body.errors).toEqual([{ source: 'instagram', message: 'Feed potrebuje vlastné prihlásenie do Instagramu. Prihlásenie správ nepoužíva.' }]);
    expect(asked).toContain('https://example.org/moved.xml');
    const n = asked.length;
    r = await call('owner', 'POST', 'refresh'); // not due again yet
    expect(asked.length).toBe(n);
    clock += 601_000;
    pages.set('https://example.org/moved.xml', reply('', 301, { location: 'https://inside.example/x' }));
    r = await call('owner', 'POST', 'refresh');
    expect(r.body.errors).toContainEqual({ source: r.body.settings.sources[0].id, message: 'RSS Blog sa nenačítalo.' });
    expect(asked).not.toContain('https://inside.example/x');
    expect(r.body.items.map((i: any) => i.title)).toContain('Post 2'); // kept from the last read
  });

  test('Instagram: connect checks the account, collects stories and posts, unfollows', async () => {
    expect((await call('owner', 'POST', 'instagram/connect', { cookies: { sessionid: 'x', csrftoken: 'y', ds_user_id: '1', other: 'z' } })).status).toBe(400);
    expect((await call('owner', 'POST', 'instagram/connect', { cookies: { sessionid: 'x', csrftoken: 'y', ds_user_id: 'abc' } })).status).toBe(400);
    igAnswers.set('accounts/current_user/', () => jsonReply({ status: 'ok', user: { pk: 2 } }));
    let r = await call('owner', 'POST', 'instagram/connect', { cookies: { sessionid: 's', csrftoken: 'c', ds_user_id: '1' } });
    expect(r).toMatchObject({ status: 409, body: { error: 'Instagram nepotvrdil prihlásenie. Dokonči ho v prihlasovacom okne.' } });
    igAnswers.set('accounts/current_user/', () => jsonReply({ status: 'ok', user: { pk: 1 } }));
    r = await call('owner', 'POST', 'instagram/connect', { cookies: { sessionid: 's', csrftoken: 'c', ds_user_id: '1' } });
    expect(r.status).toBe(200);
    expect(r.body.instagramConnected).toBe(true);
    expect(statSync(join(data, 'instagram-session.json')).mode & 0o777).toBe(0o600);
    const hdr = sent.at(-1)!.headers;
    expect(hdr.Cookie).toBe('sessionid=s; csrftoken=c; ds_user_id=1');
    expect(Buffer.from(hdr.Authorization!.slice('Bearer IGT:2:'.length), 'base64').toString()).toBe('{"ds_user_id":"1","sessionid":"s"}');
    const cdn = 'https://scontent.cdninstagram.com/v/a.jpg';
    igAnswers.set('feed/reels_tray/', () => jsonReply({ status: 'ok', tray: [{ user: { pk: 5, username: 'friend', full_name: 'Friend' } }, { user: { pk: 1 } }] }));
    igAnswers.set('feed/reels_media/', () => jsonReply({ status: 'ok', reels: { 5: { user: { pk: 5 }, items: [{ pk: '9_5', taken_at: clock / 1000 - 60, image_versions2: { candidates: [{ width: 720, url: cdn }] } }] } } }));
    igAnswers.set('feed/timeline/', () => jsonReply({ status: 'ok', items: [
      { pk: '11', code: 'Ab', taken_at: clock / 1000 - 30, caption: { text: 'post' }, user: { pk: 6, username: 'other', friendship_status: { following: true } } },
      { pk: '12', is_ad: true, user: { pk: 7, friendship_status: { following: true } } },
      // a followed person's post often comes without friendship_status; a stranger's says following: false
      { pk: '13', code: 'Cd', taken_at: clock / 1000 - 40, caption: { text: 'friend post' }, user: { pk: 8, username: 'friend2' } },
      { pk: '14', code: 'Ef', taken_at: clock / 1000 - 20, user: { pk: 9, username: 'stranger', friendship_status: { following: false } } },
    ], feed_items: [
      // a recommended post says so on its wrapper or on itself, without friendship_status or ad_id
      { media_or_ad: { pk: '15', code: 'Gh', taken_at: clock / 1000 - 10, user: { pk: 10, username: 'rec1' } }, injected: { label: 'Suggested' } },
      { media_or_ad: { pk: '16', code: 'Ij', taken_at: clock / 1000 - 10, explore: { explanation: 'Suggested' }, user: { pk: 11, username: 'rec2' } } },
      { media_or_ad: { pk: '17', code: 'Kl', taken_at: clock / 1000 - 50, user: { pk: 12, username: 'friend3' } } },
    ] }));
    r = await call('owner', 'POST', 'refresh');
    expect(r.status).toBe(200);
    expect(r.body.items.filter((i: any) => i.source === 'instagram').map((i: any) => [i.id, i.url])).toEqual([
      ['ig:post:11', 'https://www.instagram.com/p/Ab/'], ['ig:post:13', 'https://www.instagram.com/p/Cd/'], ['ig:post:17', 'https://www.instagram.com/p/Kl/'], ['ig:story:9_5', 'https://www.instagram.com/stories/friend/9/'],
    ]);
    expect(r.body.coverage).toEqual({ stories: 1, storyBatch: 1, posts: 3, bounded: false });
    expect(sent.find((s) => s.url.startsWith('https://ig.test/feed/reels_media/'))!.url).toBe('https://ig.test/feed/reels_media/?reel_ids=5');
    // Instagram refuses a GET of the timeline (405): it goes as the app sends it, a POST with why it asks.
    const tl = sent.find((s) => s.url.startsWith('https://ig.test/feed/timeline/'))!;
    expect(tl.method).toBe('POST');
    expect(String(tl.body)).toContain('reason=cold_start_fetch');

    // a picture: once from the network, then from the cache
    const bytes = new Uint8Array([0xff, 0xd8, 1, 2]);
    pages.set(cdn, reply(bytes, 200, { 'content-type': 'Image/PNG; x=1' }));
    let m = await call('owner', 'GET', 'media?id=ig:story:9_5&n=0');
    expect(m.status).toBe(200);
    expect(m.type).toBe('image/png');
    expect([...m.body]).toEqual([...bytes]);
    pages.delete(cdn);
    m = await call('owner', 'GET', 'media?id=ig:story:9_5&n=0');
    expect([...m.body]).toEqual([...bytes]);
    expect((await call('owner', 'GET', 'media?id=ig:story:9_5&n=1')).status).toBe(404);
    expect((await call('owner', 'GET', 'media?id=ig:story:9_5&n=x')).status).toBe(404);

    // hidden stories go to hiddenItems
    r = await call('owner', 'POST', 'settings', { hiddenStories: { 5: '<i>Friend</i>', x: 'no' } });
    expect(r.body.settings.hiddenStories).toEqual({ 5: 'Friend' });
    expect(r.body.hiddenItems.map((i: any) => i.id)).toEqual(['ig:story:9_5']);

    expect((await call('owner', 'POST', 'unfollow', { user: '6', username: 'other' })).status).toBe(400); // not confirmed
    expect((await call('owner', 'POST', 'unfollow', { user: '6', username: 'else', confirm: true })).status).toBe(400);
    igAnswers.set('friendships/destroy/6/', () => jsonReply({ status: 'ok', friendship_status: { following: false } }));
    r = await call('owner', 'POST', 'unfollow', { user: '6', username: 'other', confirm: true });
    expect(r.status).toBe(200);
    expect(r.body.users.find((u: any) => u.id === '6').following).toBe(false);
    expect(r.body.items.some((i: any) => i.user === '6')).toBe(false);
    const body = new URLSearchParams(sent.at(-1)!.body);
    expect(JSON.parse(body.get('signed_body')!.slice('SIGNATURE.'.length))).toEqual({ _uid: '1', _csrftoken: 'c', user_id: '6', container_module: 'profile', _uuid: '' });

    igAnswers.set('feed/reels_tray/', () => jsonReply({ message: 'login_required' }, 403));
    clock += 86_400_000;
    await call('owner', 'POST', 'window');
    r = await call('owner', 'POST', 'refresh');
    expect(r.body.errors.find((e: any) => e.source === 'instagram').message).toMatch(/^Instagram odhlásil feed\. .* Naposledy sa načítal 1\. 12\. o \d\d:\d\d\.$/);

    r = await call('owner', 'POST', 'instagram/disconnect');
    expect(r.body).toMatchObject({ instagramConnected: false, users: [], coverage: {} });
    expect(existsSync(join(data, 'instagram-session.json'))).toBe(false);
    expect(r.body.items.some((i: any) => i.source === 'instagram')).toBe(false);
  });

  test("YouTube: the bell's videos and unlisted streams join their channel's tile, once", async () => {
    const yt = 'https://www.youtube.com';
    const home = `${yt}/?hl=en&persist_hl=1`;
    const menu = `${yt}/youtubei/v1/browse?prettyPrint=false`;
    const signedIn = reply('<script>ytcfg.set({"INNERTUBE_CLIENT_VERSION":"2.20261210.01.00-canary_control_2.20261210","LOGGED_IN":true})</script>'); // as YouTube sends it to some
    const notice = (videoId: string, message: string, ago: string, url = `/watch?v=${videoId}`) => ({ notificationRenderer: {
      shortMessage: { simpleText: message }, sentTimeText: { simpleText: ago }, read: false,
      navigationEndpoint: { commandMetadata: { webCommandMetadata: { url } }, watchEndpoint: { videoId } } } });
    const menuWith = (...items: unknown[]) => jsonReply({ actions: [{ openPopupAction: { popup: { multiPageMenuRenderer: { sections: [
      { multiPageMenuNotificationSectionRenderer: { items } }] } } } }] });

    expect((await call('owner', 'POST', 'youtube/connect', { cookies: { SAPISID: 'a', SID: 'b', evil: 'c' } })).status).toBe(400);
    expect((await call('owner', 'POST', 'youtube/connect', { cookies: { SID: 'b' } })).status).toBe(400);
    pages.set(home, reply('<script>ytcfg.set({"INNERTUBE_CLIENT_VERSION":"2.20261210.01.00","LOGGED_IN":false})</script>'));
    let r = await call('owner', 'POST', 'youtube/connect', { cookies: { SAPISID: 'sap', SID: 'sid', '__Secure-3PAPISID': 'sap3' } });
    expect(r).toMatchObject({ status: 409, body: { error: 'YouTube odhlásil feed. Prihlás ho znova cez Zdroje a filtre → YouTube.' } });
    expect(existsSync(join(data, 'youtube-session.json'))).toBe(false);

    pages.set(home, signedIn);
    r = await call('owner', 'POST', 'youtube/connect', { cookies: { SAPISID: 'sap', SID: 'sid', '__Secure-3PAPISID': 'sap3' } });
    expect(r.status).toBe(200);
    expect(r.body.youtubeConnected).toBe(true);
    expect(statSync(join(data, 'youtube-session.json')).mode & 0o777).toBe(0o600);

    // The channel „Chan“ is a source (its RSS has video a); its unlisted stream comes only through the bell.
    pages.set(menu, menuWith(
      notice('LiveStream1', '🔴 Chan is live: Unlisted stream', '5 minutes ago'),
      notice('aaaaaaaaaaa', 'Chan uploaded: V', '1 hour ago'), // in the RSS too (its link below)
      notice('Other123456', 'Someone Else uploaded: Hello', '2 hours ago'),
      notice('Comment1234', 'Someone replied: nice', '1 hour ago', '/watch?v=Comment1234&lc=Ugx'),
      { notificationRenderer: { shortMessage: { simpleText: 'Recommended: something' }, navigationEndpoint: { watchEndpoint: { videoId: 'Recommend12' } } } }));
    pages.set('https://www.youtube.com/feeds/videos.xml?channel_id=UCaaaaaaaaaaaaaaaaaaaaaa', reply('<feed xmlns="http://www.w3.org/2005/Atom"><title>Chan</title><entry><title>V</title><link href="https://www.youtube.com/watch?v=aaaaaaaaaaa"/></entry></feed>'));
    clock += 86_400_000;
    await call('owner', 'POST', 'window');
    sent.length = 0;
    r = await call('owner', 'POST', 'refresh');
    expect(r.status).toBe(200);
    const chan = r.body.settings.sources.find((s: any) => s.kind === 'youtube').id;
    const notified = r.body.items.filter((i: any) => i.id.startsWith('ytn:'));
    expect(notified.map((i: any) => [i.id, i.source, i.author, i.title, !!i.live, i.at])).toEqual([
      ['ytn:LiveStream1', chan, 'Chan', 'Unlisted stream', true, clock - 5 * 60000],
      ['ytn:Other123456', 'youtube', 'Someone Else', 'Hello', false, clock - 2 * 3600000],
    ]);
    expect(notified[0].url).toBe('https://www.youtube.com/watch?v=LiveStream1');
    expect(r.body.items.filter((i: any) => i.url === 'https://www.youtube.com/watch?v=aaaaaaaaaaa')).toHaveLength(1);
    // signed the way YouTube's page signs it, and only to www.youtube.com
    const asked = sent.find((s) => s.url === menu)!;
    expect(asked.method).toBe('POST');
    expect(asked.headers.Cookie).toBe('SOCS=CAI; SAPISID=sap; SID=sid; __Secure-3PAPISID=sap3');
    expect(asked.headers.Authorization).toMatch(/^SAPISIDHASH \d+_[0-9a-f]{40} SAPISID3PHASH \d+_[0-9a-f]{40}$/);
    expect(JSON.parse(asked.body!)).toMatchObject({ context: { client: { clientName: 'WEB', clientVersion: '2.20261210.01.00' } }, browseId: 'FEnotifications_inbox' });

    // Signed out on YouTube: the error says so, the videos read before stay.
    clock += 601_000;
    pages.set(home, reply('', 401));
    r = await call('owner', 'POST', 'refresh');
    expect(r.body.errors.find((e: any) => e.source === 'youtube').message).toMatch(/^YouTube odhlásil feed\. .* Naposledy sa načítal \d+\. \d+\. o \d\d:\d\d\.$/);
    expect(r.body.items.map((i: any) => i.id)).toContain('ytn:LiveStream1');

    r = await call('owner', 'POST', 'youtube/disconnect');
    expect(r.body.youtubeConnected).toBe(false);
    expect(existsSync(join(data, 'youtube-session.json'))).toBe(false);
    expect(r.body.items.some((i: any) => i.id.startsWith('ytn:'))).toBe(false);
    expect(r.body.errors.some((e: any) => e.source === 'youtube')).toBe(false);

    // Google's whole session from a browser that signed in: YouTube's sign-in redirects hand it over to YouTube's own
    // cookies, each cookie only where its domain goes, never past Google's and YouTube's sign-in hosts.
    const signin = 'https://accounts.google.com/ServiceLogin?service=youtube&passive=true&uilel=3&continue='
      + encodeURIComponent('https://www.youtube.com/signin?action_handle_signin=true&app=desktop&hl=en&next=https%3A%2F%2Fwww.youtube.com%2F');
    const setSid = 'https://accounts.youtube.com/accounts/SetSID?ssdc=1';
    const moved = (location: string, cookies: string[] = []): Reply => ({ status: 302, headers: { location, 'set-cookie': cookies }, body: Buffer.from('') });
    const google = [
      { name: 'SID', value: 'gsid', domain: '.google.com', path: '/' },
      { name: 'LSID', value: 'lsid', domain: 'accounts.google.com', path: '/' },
      { name: 'OSID', value: 'osid', domain: 'myaccount.google.com', path: '/' },
    ];
    expect((await call('owner', 'POST', 'youtube/connect', { google: [{ name: 'SID', value: 'x', domain: '.evil.com', path: '/' }] })).status).toBe(400);
    pages.set(signin, moved(setSid));
    pages.set(setSid, reply('', 200));
    r = await call('owner', 'POST', 'youtube/connect', { google });
    expect(r).toMatchObject({ status: 409, body: { error: 'YouTube prihlásenie z Googlu neprevzal. Prihlás sa znova.' } });

    pages.set(signin, moved(setSid, ['LSID=lsid2; Domain=accounts.google.com; Path=/; Secure']));
    pages.set(setSid, moved('https://www.youtube.com/signin?next=1', ['SID=ysid; Domain=.youtube.com; Path=/', 'SAPISID=ysap; Domain=youtube.com; Path=/',
      'VISITOR_INFO1_LIVE=; Domain=.youtube.com; Max-Age=0', 'NID=n; Domain=.google.com; Path=/']));
    pages.set('https://www.youtube.com/signin?next=1', moved('https://evil.example/steal', ['LOGIN_INFO=li; Domain=.youtube.com; Path=/']));
    pages.set(home, signedIn);
    sent.length = 0;
    r = await call('owner', 'POST', 'youtube/connect', { google });
    expect(r.status).toBe(200);
    expect(r.body.youtubeConnected).toBe(true);
    expect(JSON.parse(readFileSync(join(data, 'youtube-session.json'), 'utf8'))).toEqual({ cookies: { SID: 'ysid', SAPISID: 'ysap', LOGIN_INFO: 'li' } });
    expect(sent.map((s) => [s.url, s.headers.Cookie])).toEqual([
      [signin, 'SID=gsid; LSID=lsid'],
      [setSid, undefined],
      ['https://www.youtube.com/signin?next=1', 'SID=ysid; SAPISID=ysap'],
      [home, 'SOCS=CAI; SID=ysid; SAPISID=ysap; LOGIN_INFO=li'],
    ]);
    await call('owner', 'POST', 'youtube/disconnect');
  });

  test("each person's own files", async () => {
    await call('anna', 'POST', 'window');
    expect(existsSync(join(data, 'users', 'anna', 'window.json'))).toBe(true);
    expect(statSync(join(data, 'users', 'anna')).mode & 0o777).toBe(0o700);
    const r = await call('anna', 'GET', 'doc');
    expect(r.body.settings.sources).toEqual([]);
    expect(sent.at(-1)!.url).toContain('/user/%40anna%3Aweft.test/');
  });

  test("Feed's own window holds the messages; the eye lets them into it without a new one", async () => {
    let r = await call('owner', 'GET', 'doc');
    const before = r.body.window; // the one the policy test opened, still running
    clock = Math.max(clock, before.end + 60000);
    r = await call('owner', 'POST', 'window', { feedOnly: true });
    const own = r.body.window;
    expect(own).toMatchObject({ used: before.used + 1, feedOnly: true, msgEnd: before.end });
    expect(r.body.access).toBe(true);
    clock += 60000;
    r = await call('owner', 'POST', 'window'); // the eye
    expect(r.body.window).toEqual({ day: own.day, start: own.start, end: own.end, used: own.used, count: own.count, minutes: own.minutes });
    r = await call('owner', 'POST', 'window', { feedOnly: true }); // Feed again: the same window, the messages stay in
    expect(r.body.window.feedOnly).toBeUndefined();
    clock = own.end + 60000;
    r = await call('owner', 'POST', 'window', { feedOnly: true });
    expect(r.body.window).toMatchObject({ used: own.used + 1, feedOnly: true, msgEnd: own.end });
    r = await call('owner', 'POST', 'window/close', { start: r.body.window.start });
    expect(r.body.window).toMatchObject({ feedOnly: true, msgEnd: own.end, end: clock });
  });

  test('a refresh answers with RSS before a slow X, which joins for whoever waits for the rest', async () => {
    const blog = 'https://example.org/moved.xml';
    const x = 'https://api.fxtwitter.com/2/profile/SomeOne/statuses';
    const before = [pages.get(blog)!, pages.get(x)!] as const;
    const held = () => {
      let open = (_: Reply) => {};
      const answer = new Promise<Reply>((r) => (open = r));
      return { answer, open };
    };
    const xPage = (id: string, text: string) => jsonReply({ code: 200, results: [{ id, text, author: { screen_name: 'SomeOne', name: 'S' }, created_timestamp: 1764576200 }] });
    const titles = (r: { body: any }) => r.body.items.map((i: any) => i.title);

    clock += 86_400_000;
    await call('owner', 'POST', 'window');
    let slow = held();
    pages.set(blog, reply(RSS(item(3, 'Tue, 01 Dec 2026 10:00:00 +0100'))));
    pages.set(x, () => slow.answer);
    let r = await call('owner', 'POST', 'refresh', { first: true });
    expect(r.body.busy).toBe(true);
    expect(titles(r)).toContain('Post 3');
    expect(titles(r)).toContain('hi'); // what X had last time stays until it answers
    const n = asked.length;
    const others = [call('owner', 'POST', 'refresh', { rest: true }), call('owner', 'POST', 'refresh', {})]; // an older window waits for all
    expect((await call('owner', 'POST', 'refresh', { first: true })).body.busy).toBe(true); // joins, starts nothing
    slow.open(xPage('9', 'late'));
    for (const done of await Promise.all(others)) {
      expect(done.body.busy).toBe(false);
      expect(titles(done)).toContain('late');
      expect(titles(done)).toContain('Post 3');
    }
    expect(asked.length).toBe(n);
    expect((await call('owner', 'POST', 'refresh', { rest: true })).body.busy).toBe(false); // nothing left: at once

    // A news site that hangs does not hold the others either: after `soon` the answer has what came.
    clock += 601_000;
    await call('owner', 'POST', 'window');
    slow = held();
    pages.set(blog, () => slow.answer);
    pages.set(x, xPage('10', 'quick'));
    soon = Promise.resolve();
    r = await call('owner', 'POST', 'refresh', { first: true });
    expect(r.body.busy).toBe(true);
    expect(titles(r)).toContain('Post 3');
    slow.open(reply(RSS(item(4, 'Tue, 01 Dec 2026 11:00:00 +0100'))));
    r = await call('owner', 'POST', 'refresh', { rest: true });
    expect(titles(r)).toContain('Post 4');
    expect(titles(r)).toContain('quick');
    soon = new Promise(() => {});
    pages.set(blog, before[0]);
    pages.set(x, before[1]);
  });
});
