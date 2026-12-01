// Each person of the server has a feed of their own (sources, reading windows, Instagram session):
// bun tests/hostia/feed.ts (weft-api with the feed alone, Instagram a stand-in)
import { existsSync, mkdtempSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { Server, call, done, freePort, ok } from './harness.ts';

const ROOT = join(import.meta.dir, '..', '..');

// never Instagram itself: it answers that the cookies are account 1's
const ig = Bun.serve({
  hostname: '127.0.0.1', port: 0,
  fetch: (req) => Response.json({ status: 'ok', user: { pk: 1 } }, { status: new URL(req.url).pathname.startsWith('/api/v1/accounts/current_user/') ? 200 : 404 }),
});

{
  await using hs = await Server.start();
  const data = mkdtempSync(join(hs.base, 'feed-'));
  const port = await freePort();
  await hs.service(['bun', join(ROOT, 'server/api/main.ts'), '--only', 'feed', '--port', String(port)],
    { FEED_DATA: data, FEED_HS: hs.url, FEED_INSTAGRAM_PAUSED: '0', FEED_IG_API: `http://127.0.0.1:${ig.port}/api/v1/` }, port);
  const url = `http://127.0.0.1:${port}/_feed`;
  const doc = (who: string) => call('GET', `${url}/doc`, undefined, who);
  const post = (who: string, path: string, body: unknown = {}) => call('POST', `${url}/${path}`, body, who);
  const account = (who: string, user: string) => call('GET', `${hs.url}/_matrix/client/v3/user/${encodeURIComponent(user)}/account_data/sk.karchi.window`, undefined, who);
  const anna = join(data, 'users', 'anna');

  // A literal public address: an RSS source is only checked to be public, never read, when it is added.
  let [s, b] = await post(hs.anna[1], 'settings', { sources: [{ url: 'https://93.184.215.14/anna.xml', name: 'Annin blog' }] });
  ok('feed: anna adds a source', s === 200 && b.settings.sources.map((x: { name: string }) => x.name).join() === 'Annin blog', [s, b]);
  [s, b] = await doc(hs.boris[1]);
  ok('feed: boris has no sources', s === 200 && b.settings.sources.length === 0, b?.settings);
  [s, b] = await doc(hs.owner[1]);
  ok('feed: nor has the owner', s === 200 && b.settings.sources.length === 0, b?.settings);
  [s, b] = await post(hs.anna[1], 'policy', { count: 5, minutes: 20 });
  ok('feed: anna sets her windows', s === 200 && b.policy.next.count === 5, b?.policy);
  [s, b] = await doc(hs.owner[1]);
  ok("feed: the owner's windows stay his", b.policy.next == null, b?.policy);
  [s, b] = await post(hs.anna[1], 'window');
  ok('feed: anna opens a window', s === 200 && b.access === true, [s, b?.access]);
  [s, b] = await doc(hs.boris[1]);
  ok("feed: boris's stays closed", s === 200 && b.access === false && !(b.window ?? {}).start, b?.window);
  [s, b] = await account(hs.anna[1], hs.anna[0]);
  ok("feed: anna's window reaches her own account data", s === 200 && b.start, [s, b]);
  [s, b] = await account(hs.owner[1], hs.owner[0]);
  ok("feed: nothing reached the owner's", s === 404, [s, b]);
  [s, b] = await post(hs.boris[1], 'refresh');
  ok('feed: boris cannot collect without his own window', s === 403, s);

  [s, b] = await post(hs.anna[1], 'instagram/connect', { cookies: { sessionid: 'x', csrftoken: 'y', ds_user_id: '1' } });
  ok("feed: anna's Instagram session is kept in her folder", s === 200 && b.instagramConnected && existsSync(join(anna, 'instagram-session.json')), [s, b?.instagramConnected]);
  [s, b] = await doc(hs.owner[1]);
  ok("feed: the owner's Instagram is not anna's", !b.instagramConnected && !existsSync(join(data, 'instagram-session.json')), b?.instagramConnected);
  [s, b] = await doc(hs.boris[1]);
  ok("feed: nor is boris's", !b.instagramConnected, b?.instagramConnected);
  ok("feed: anna's files are under users/anna", existsSync(join(anna, 'settings.json')));
  ok("feed: the owner's folder has none of anna's", !existsSync(join(data, 'settings.json')) || !readFileSync(join(data, 'settings.json'), 'utf8').includes('anna'));
  ok("feed: anna's folder is hers only", (statSync(anna).mode & 0o777) === 0o700);
  await call('POST', `${hs.url}/_matrix/client/v3/logout`, {}, hs.boris[1]);
  [s] = await doc(hs.boris[1]);
  ok('feed: a logged-out token gets nothing at once', s === 401, s);
  [s] = await doc(hs.puppet[1] + 'x');
  ok('feed: a bad token gets nothing', s === 401, s);
  [s] = await doc(hs.puppet[1]);
  ok("feed: a bridge's ghost gets nothing", s === 401, s);
}
ig.stop(true);
done();
