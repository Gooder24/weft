// What Feed makes of sources, against answers feed.py (Python 3.13) gave for the same input; the wide comparison is
// overenie/prepis-faza1/feed-diff (generated documents and items) and feed-svc (the whole service, step by step).
process.env.TZ = 'Europe/Bratislava';
import { describe, expect, test } from 'bun:test';
import { channelKey, clean, parseFeed, timestamp, xHandle, youtubeAddress, youtubeNotices } from './core.ts';

const cp1250 = (s: string) => Uint8Array.from([...s].map((c) => ({ Ť: 0x8d, ž: 0x9e, ň: 0xf2 })[c] ?? c.charCodeAt(0)));

describe('feeds', () => {
  test('RSS in windows-1250, a relative link, a date without a zone (local), CDATA with HTML', () => {
    const doc = cp1250('<?xml version="1.0" encoding="windows-1250"?><rss version="2.0" xmlns:dc="http://purl.org/dc/elements/1.1/"><channel><title>Blog &amp; spol.</title><item><title>Ťažký &lt;b&gt;deň&lt;/b&gt;</title><link>/a</link><dc:date>2026-11-30T08:00:00</dc:date><description><![CDATA[<p>Hi &amp; there</p>]]></description></item></channel></rss>');
    expect(parseFeed(doc, { id: 's', url: 'https://example.org/feed/' })).toEqual([
      { id: 'rss:ca7f4a53750cbcded780d368', kind: 'rss', source: 's', author: 'Blog & spol.', title: 'Ťažký deň', text: 'Hi & there', url: 'https://example.org/a', at: 1796022000000, short: false, media: [] },
    ]);
  });

  test('Atom: the alternate link, not self', () => {
    const doc = Buffer.from('<feed xmlns="http://www.w3.org/2005/Atom"><title>A</title><entry><title>E</title><link rel="self" href="https://x.org/self"/><link href="https://x.org/e"/><id>tag:1</id><updated>Mon, 30 Nov 2026 08:00:00 +0100</updated></entry></feed>');
    expect(parseFeed(doc, { id: 's', url: 'https://example.org/feed/' })).toEqual([
      { id: 'rss:5743e0022a51dc7404bb7bcd', kind: 'rss', source: 's', author: 'A', title: 'E', text: '', url: 'https://x.org/e', at: 1796022000000, short: false, media: [] },
    ]);
  });

  test('what is no feed is refused; a one-byte encoding is read', () => {
    const refusal = (s: string) => {
      try {
        parseFeed(Buffer.from(s), { id: 's', url: 'https://e.org/' });
        return null;
      } catch (e) {
        return [(e as Error).name, (e as Error).message];
      }
    };
    expect(refusal('<!DOCTYPE x><rss/>')).toEqual(['ValueError', 'RSS s externými entitami nie je podporované.']);
    expect(refusal('<html/>')).toEqual(['ValueError', 'Adresa neobsahuje RSS alebo Atom.']);
    expect(refusal('<rss><channel></channel></rss> x')?.[0]).toBe('ParseError');
    expect(refusal('<rss><channel><title>x</title>&nbsp;</channel></rss>')?.[1]).toContain('undefined entity');
    const latin2 = Buffer.from('<?xml version="1.0" encoding="iso-8859-2"?><rss><channel><title>\xe8</title><item><title>\xb9</title><link>https://e.org/1</link></item></channel></rss>', 'latin1');
    expect(parseFeed(latin2, { id: 's', url: 'https://e.org/' })).toMatchObject([{ author: 'č', title: 'š' }]);
  });

  test('dates, text and addresses', () => {
    expect(timestamp('2026-03-29T02:30:00')).toBe(1774747800000); // in the spring gap
    expect(timestamp('Sun, 25 Oct 2026 02:30:00 +0000')).toBe(1792895400000);
    expect(timestamp('nope')).toBe(0);
    for (const loose of ['Thu, 24 Dec 2026 10:00:00 CET', 'Thu, 24  Dec\n2026 10:00:00 +0100', 'Thu 24 Dec 2026 10:00:00 +0100', 'Št, 24 Dec 2026 10:00:00 +0100', '2026-12-24 10:00:00 +0100', '2026-12-24T10:00:00 +01:00']) {
      expect(timestamp(loose)).toBe(1798102800000);
    }
    expect(timestamp('Fri, 24 Jul 2026 10:00:00 CEST')).toBe(1784880000000);
    expect(clean('<p>a&nbsp;&amp;b</p>\n\n\n\n  c &copy d &notit;')).toBe('a &b\n\nc © d ¬it;');
    expect(xHandle('https://mobile.twitter.com/Some_1/status/5')).toBe('Some_1');
    expect(xHandle('https://x.com/home')).toBeNull();
    expect(youtubeAddress('https://www.youtube.com/channel/UCaaaaaaaaaaaaaaaaaaaaaa/videos')).toEqual({ id: 'UCaaaaaaaaaaaaaaaaaaaaaa' });
    expect(youtubeAddress('https://m.youtube.com/@name')).toEqual({ page: true });
    expect(youtubeAddress('https://example.org/')).toBeNull();
  });
});

test("YouTube's bell: a live stream, a premiere and a shorts upload in its runs; the rest is not a video of a channel", () => {
  const n = (message: unknown, videoId: string, ago = '3 days ago') => ({ notificationRenderer: { shortMessage: message, sentTimeText: { simpleText: ago }, navigationEndpoint: { watchEndpoint: { videoId } } } });
  expect(youtubeNotices({ deep: [{ x: n({ runs: [{ text: 'Theo - t3.gg' }, { text: ' is live now: ' }, { text: 'Building T3' }] }, 'abcdefghijk', '12 minutes ago') }],
    more: [n({ simpleText: 'Chan premiering now: Film' }, 'premiere123'), n({ simpleText: 'Chan uploaded: a #shorts' }, 'shorts12345', '1 week ago'),
      n({ simpleText: 'Chan uploaded: again' }, 'abcdefghijk'), { notificationRenderer: { shortMessage: { simpleText: 'Chan uploaded: a short' }, navigationEndpoint: { commandMetadata: { webCommandMetadata: { url: '/shorts/reelShort01' } }, reelWatchEndpoint: { videoId: 'reelShort01' } } } }, n({ simpleText: 'Your video got 100 views' }, 'myvideo1234'), n({ simpleText: 'Chan uploaded: bad id' }, 'short')] })).toEqual([
    { videoId: 'abcdefghijk', channel: 'Theo - t3.gg', title: 'Building T3', live: true, ago: 12 * 60000 },
    { videoId: 'premiere123', channel: 'Chan', title: 'Film', live: true, ago: 3 * 86400000 },
    { videoId: 'shorts12345', channel: 'Chan', title: 'a #shorts', live: false, ago: 7 * 86400000 },
    { videoId: 'reelShort01', channel: 'Chan', title: 'a short', live: false, ago: null },
  ]);
  expect(channelKey('Theo - t3․gg')).toBe(channelKey(' theo -  T3.gg'));
});
