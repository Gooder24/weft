// The daily choice's part of the feed service: whose it is, what it may read outside a window and when, what the networks'
// start pages recommend, and the marks.
process.env.TZ = 'Europe/Bratislava';
import { afterAll, beforeAll, expect, test } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { serve } from '../api/main.ts';
import { fakeWhoami, PEOPLE } from '../lib/fake-whoami.ts';
import { feedService, type Net, type Reply } from './index.ts';
import { instagramHome, youtubeHome } from './pick.ts';

const dir = mkdtempSync(join(tmpdir(), 'weft-pick-')), data = join(dir, 'data'), apps = join(dir, 'appservices');
mkdirSync(apps);
mkdirSync(data);
writeFileSync(join(apps, 'net.yaml'), "id: net\nsender_localpart: netbot\nnamespaces:\n  users:\n  - exclusive: true\n    regex: '@net_.*:weft\\.test'\n");
process.env.APPSERVICE_DIR = apps;
const hs = fakeWhoami();

let clock = Date.parse('2026-12-30T09:00:00+01:00');
const asked: string[] = [];
const bodies: string[] = [];
let answer: (url: string, body: string) => unknown = () => ({});
const bytes = (v: unknown): Reply => ({ status: 200, headers: {}, body: Buffer.from(typeof v === 'string' ? v : JSON.stringify(v)) });
const net: Net = {
  lookup: async () => ['93.184.215.14'],
  publicGet: async (url) => { asked.push(url); return bytes('<?xml version="1.0"?><rss version="2.0"><channel><title>Blog</title><item><title>Post</title><link>https://example.org/1</link></item></channel></rss>'); },
  request: async (url, init) => {
    asked.push(url);
    bodies.push(String(init.body ?? ''));
    const got = answer(url, String(init.body ?? ''));
    return typeof got === 'number' ? { status: got, headers: {}, body: Buffer.from('{"message":"challenge_required"}') } : bytes(got);
  },
};
const svc = feedService({
  hs: `http://127.0.0.1:${hs.port}`, owner: PEOPLE.owner, port: 0, data, igSession: join(data, 'instagram-session.json'), igPaused: false,
  windowMinutes: 10, windowCount: 3, webEvery: 600, xApi: 'https://api.fxtwitter.com/2/profile/', igApi: 'https://ig.test/', xPause: 0, net, soon: () => new Promise(() => {}), now: () => clock,
});
const server = serve(svc);
afterAll(() => {
  svc.stop?.();
  server.stop(true);
  hs.stop(true);
  rmSync(dir, { recursive: true, force: true });
});
const call = async (token: string, method: string, path: string, body?: unknown) => {
  const res = await fetch(`http://127.0.0.1:${server.port}/_feed/${path}`, { method, headers: { Authorization: `Bearer ${token}` }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: res.status, body: (await res.json()) as any };
};

const lockup = (id: string, title: string, channel: string, ago: string, type = 'VIDEO') => ({ richItemRenderer: { content: { lockupViewModel: { contentId: id, contentType: `LOCKUP_CONTENT_TYPE_${type}`, metadata: { lockupMetadataViewModel: {
  title: { content: title }, metadata: { contentMetadataViewModel: { metadataRows: [{ metadataParts: [{ text: { content: channel } }] }, { metadataParts: [{ text: { content: '12K views' } }, { text: { content: ago } }] }] } } } } } } } });
const startPage = { contents: [lockup('aaaaaaaaaaa', 'How compilers work', 'Chan', '2 days ago'), lockup('PLlist', 'Mix', 'YouTube', '', 'PLAYLIST'),
  { richItemRenderer: { content: { adSlotRenderer: lockup('adadadadada', 'Buy', 'Shop', '1 day ago') } } }] };
const post = (pk: string, user: Record<string, unknown>, more = {}) => ({ pk, code: `C${pk}`, taken_at: clock / 1000 - 30, caption: { text: `post ${pk}` }, user: { username: `u${user.pk}`, ...user }, ...more });
const homeTimeline = { status: 'ok', feed_items: [
  { media_or_ad: post('1', { pk: '5', friendship_status: { following: true } }) },
  { media_or_ad: post('2', { pk: '6', friendship_status: { following: false } }) },
  { media_or_ad: post('3', { pk: '7', friendship_status: { following: false }, is_private: true }) },
  { media_or_ad: post('4', { pk: '8' }, { ad_id: 'x' }) },
  { explore_story: { media_or_ad: post('5', { pk: '9' }, { explore: { explanation: 'Suggested' } }) } },
  { media_or_ad: post('6', { pk: '10' }) }, // followed, known by the following feed
] };

beforeAll(async () => {
  writeFileSync(join(data, 'settings.json'), JSON.stringify({ instagram: true, sources: [{ id: 'r', kind: undefined, name: 'Blog', url: 'https://example.org/rss' }, { id: 'x1', kind: 'x', handle: 'dev', name: 'Dev', url: 'https://x.com/dev' }] }));
  writeFileSync(join(data, 'instagram-session.json'), JSON.stringify({ cookies: { sessionid: 's', csrftoken: 'c', ds_user_id: '1' }, sessionid: 's', csrftoken: 'c', ds_user_id: '1' }));
  writeFileSync(join(data, 'youtube-session.json'), JSON.stringify({ cookies: { SAPISID: 'a', SID: 'b' } }));
  for (let i = 0; i < 100 && (await call('owner', 'GET', 'doc')).status === 503; i++) await Bun.sleep(20);
  answer = (url, body) => url.includes('/feed/timeline/') ? (url.includes('following') ? { status: 'ok', items: [post('6', { pk: '10' })] } : homeTimeline)
    : url.includes('ig.test') ? { status: 'ok', tray: [] }
    : url.includes('hl=en&persist') ? '"INNERTUBE_CLIENT_VERSION":"2.2026","LOGGED_IN":true'
    : body.includes('FEwhat_to_watch') ? startPage : url.includes('fxtwitter') ? { results: [] } : {};
});

test('what the start pages recommend: no ads, playlists, private accounts nor followed people', () => {
  expect(youtubeHome(startPage, clock)).toEqual([expect.objectContaining({ id: 'yth:aaaaaaaaaaa', author: 'Chan', title: 'How compilers work', at: clock - 2 * 86400_000, source: 'youtubeHome' })]);
  const saw: Record<string, number> = {};
  expect(instagramHome(homeTimeline as never, new Set(['10']), saw).map((i) => i.id)).toEqual(['igh:post:2', 'igh:post:5']);
  expect(saw.recommended).toBe(2);
  expect(saw.ad! + saw.followed!).toBeGreaterThan(1);
});

test('it is the owner’s, off until switched on, and off it reads nothing', async () => {
  expect((await call('anna', 'GET', 'doc')).body.pick).toBeUndefined();
  expect((await call('anna', 'POST', 'pick/settings', { on: true })).status).toBe(404);
  expect((await call('owner', 'GET', 'doc')).body.pick).toEqual({ on: false, off: [], error: '', days: [] });
  asked.length = 0;
  expect((await call('owner', 'POST', 'pick/collect')).status).toBe(403);
  expect(asked).toEqual([]);
  expect((await call('owner', 'POST', 'pick/settings', { off: ['mail'] })).status).toBe(400);
  expect((await call('owner', 'POST', 'pick/settings', { on: true, off: ['x'] })).body.pick).toMatchObject({ on: true, off: ['x'] });
});

test('it collects outside a window, without what is off, and Instagram once a day with Feed’s own batch', async () => {
  asked.length = 0;
  expect((await call('owner', 'POST', 'refresh')).status).toBe(403); // Feed itself still only in a window
  expect((await call('owner', 'POST', 'pick/collect')).body).toEqual({ busy: false });
  expect(asked.some((u) => u.includes('fxtwitter'))).toBe(false);
  expect(asked.filter((u) => u.includes('ig.test')).map((u) => u.replace(/\?.*following.*/, '?following').replace(/^.*v1\/|https:\/\/ig\.test\//, ''))).toEqual(['feed/reels_tray/', 'feed/timeline/?following', 'feed/timeline/?count=30']);
  const home = JSON.parse(readFileSync(join(data, 'pick', 'home.json'), 'utf8'));
  expect(home.youtube.map((i: any) => i.id)).toEqual(['yth:aaaaaaaaaaa']);
  expect(home.instagram.map((i: any) => i.id)).toEqual(['igh:post:2', 'igh:post:5']);
  // Nothing of it in Feed, and X, which was left out, is still due there.
  const feed = JSON.parse(readFileSync(join(data, 'feed.json'), 'utf8'));
  expect(feed.items.some((i: any) => /Home$/.test(i.source))).toBe(false);
  expect(JSON.parse(readFileSync(join(data, 'attempt.json'), 'utf8')).webAt).toBeUndefined();
  asked.length = 0;
  await call('owner', 'POST', 'pick/collect');
  expect(asked.some((u) => u.includes('ig.test') || u.includes('browse') && bodies.at(-1)!.includes('FEwhat'))).toBe(false);
});

test('a challenge ends the day’s batch: no home timeline, no second try, and it is told', async () => {
  clock += 86400_000;
  const before = answer;
  answer = (url, body) => (url.includes('/feed/timeline/') && url.includes('following') ? 403 : before(url, body));
  asked.length = 0;
  await call('owner', 'POST', 'pick/collect');
  await call('owner', 'POST', 'pick/collect');
  expect(asked.filter((u) => u.includes('timeline')).length).toBe(1);
  expect(JSON.parse(readFileSync(join(data, 'pick', 'home.json'), 'utf8')).instagramError).toContain('overiť prihlásenie');
  answer = before;
});

test('the picks show only in a window; the marks keep the words', async () => {
  const day = { day: '2026-12-31', at: clock, read: { rss: 3 }, fakes: [], errors: [], usd: 0.2, tookMs: 1000, dropped: [{ id: 'z', why: 'secret' }],
    picks: [{ id: 'rss:1', source: 'rss', author: 'Blog', title: 'Post', url: 'https://example.org/1', at: clock, kind: 'learn', text: 'Čítaj.', truth: { level: 'unverified', why: '' } }] };
  mkdirSync(join(data, 'pick', 'days'), { recursive: true });
  writeFileSync(join(data, 'pick', 'days', '2026-12-31.json'), JSON.stringify(day));
  expect((await call('owner', 'GET', 'doc')).body.pick.days).toEqual([]);
  await call('owner', 'POST', 'window', { feedOnly: true });
  const shown = (await call('owner', 'GET', 'doc')).body.pick.days;
  expect(shown[0].picks[0].id).toBe('rss:1');
  expect(JSON.stringify(shown)).not.toContain('secret');
  expect((await call('owner', 'POST', 'pick/mark', { id: 'nope', mark: 'yes' })).status).toBe(400);
  expect((await call('owner', 'POST', 'pick/mark', { id: 'rss:1', mark: 'no', done: true })).body.pick.days[0].picks[0]).toMatchObject({ mark: 'no', done: true });
  expect(JSON.parse(readFileSync(join(data, 'pick', 'marks.json'), 'utf8'))['rss:1']).toMatchObject({ mark: 'no', title: 'Post', text: 'Čítaj.' });
  await call('owner', 'POST', 'pick/mark', { id: 'rss:1', mark: null, done: false });
  expect(JSON.parse(readFileSync(join(data, 'pick', 'marks.json'), 'utf8'))).toEqual({});
  expect((await call('anna', 'POST', 'pick/mark', { id: 'rss:1', mark: 'no' })).status).toBe(404);
  expect(existsSync(join(data, 'users', 'anna', 'pick'))).toBe(false);
});
