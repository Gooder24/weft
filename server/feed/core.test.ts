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

  test('what Python refused is refused the same way', () => {
    const refusal = (s: string) => {
      try {
        parseFeed(Buffer.from(s), { id: 's', url: 'https://e.org/' });
        return null;
      } catch (e) {
        return [(e as Error).name, (e as Error).message];
      }
    };
    // Whether XML 2.0 is refused depends on the system's libexpat (2.9 on asus refuses it, Ubuntu 24.04's 2.6 does not),
    // the library Python's pyexpat links too, so Python on the same machine says what the answer must be.
    const py = Bun.spawnSync(['python3', '-I', '-c', 'import xml.etree.ElementTree as E\ntry: E.fromstring(b\'<?xml version="2.0"?><rss/>\'); print("ValueError")\nexcept E.ParseError: print("ParseError")']);
    expect(refusal('<?xml version="2.0"?><rss/>')?.[0]).toBe(py.stdout.toString().trim());
    expect(refusal('<!DOCTYPE x><rss/>')).toEqual(['ValueError', 'RSS s externými entitami nie je podporované.']);
    expect(refusal('<?xml version="1.0" encoding="shift_jis"?><rss/>')).toEqual(['ValueError', 'multi-byte encodings are not supported']);
    expect(refusal('<html/>')).toEqual(['ValueError', 'Adresa neobsahuje RSS alebo Atom.']);
    expect(refusal('<rss><channel></channel></rss> x')?.[0]).toBe('ParseError');
    // Python's codec lookup: a dot is "_" only for an alias, never for a module; no name is an object's property.
    expect(refusal('<?xml version="1.0" encoding="latin.1"?><rss/>')).toEqual(['LookupError', 'unknown encoding: latin.1']);
    expect(refusal('<?xml version="1.0" encoding="constructor"?><rss/>')).toEqual(['LookupError', 'unknown encoding: constructor']);
    expect(refusal('<?xml version="1.0" encoding="iso.8859.2"?><rss/>')).toEqual(['ValueError', 'Adresa neobsahuje RSS alebo Atom.']);
  });

  test('dates, text and addresses', () => {
    expect(timestamp('2026-03-29T02:30:00')).toBe(1774747800000); // in the spring gap: Python's local time
    expect(timestamp('Sun, 25 Oct 2026 02:30:00 +0000')).toBe(1792895400000);
    expect(timestamp('2026-11-30Z')).toBe(1795993200000);
    expect(timestamp('nope')).toBe(0);
    expect(clean('<p>a&nbsp;&amp;b</p>\n\n\n\n  c &copy d &notit;')).toBe('a &b\n\nc © d ¬it;');
    expect(xHandle('https://mobile.twitter.com/Some_1/status/5')).toBe('Some_1');
    expect(xHandle('https://x.com/home')).toBeNull();
    expect(youtubeAddress('https://www.youtube.com/channel/UCaaaaaaaaaaaaaaaaaaaaaa/videos')).toEqual({ id: 'UCaaaaaaaaaaaaaaaaaaaaaa' });
    expect(youtubeAddress('https://m.youtube.com/@name')).toEqual({ page: true });
    expect(youtubeAddress('https://example.org/')).toBeNull();
  });
});

// Namespace declarations expat (ElementTree, Python 3.13) refuses, and the message it gave.
test.each([
  ['<rss xmlns:xmlns="urn:x"/>', 'reserved prefix (xmlns) must not be declared or undeclared'],
  ['<rss xmlns:xml="http://e.com"/>', 'reserved prefix (xml) must not be undeclared or bound to another namespace name'],
  ['<rss xmlns:a="http://www.w3.org/XML/1998/namespace"/>', 'prefix must not be bound to one of the reserved namespace names'],
  ['<rss xmlns="http://www.w3.org/2000/xmlns/"/>', 'prefix must not be bound to one of the reserved namespace names'],
  ['<rss xmlns:a="u"><s xmlns:a=""/></rss>', 'must not undeclare prefix'],
  ['<rss xmlns:a="u" xmlns:xmlns="v" xmlns:b=""/>', 'reserved prefix (xmlns) must not be declared or undeclared'],
  ['<rss xmlns:a="urn:x" xmlns:b="urn:x"><s a:k="1" b:k="2"/></rss>', 'duplicate attribute'],
  ['<rss xmlns:a="u" xmlns:b="u" a:k="1" c:z="1" b:k="2"/>', 'unbound prefix'],
  ['<rss xmlns:xmlns="u}x"/>', 'reserved prefix (xmlns) must not be declared or undeclared'],
  ['<rss xmlns:a="u}x"/>', 'syntax error'],
  ['<rss k="1" k="2"/>', 'duplicate attribute'],
  ['<rss xmlns:="urn:x"><channel/></rss>', 'not well-formed (invalid token)'],
  ['<rss xmlns:a="urn:x" a:b:c="1"/>', 'not well-formed (invalid token)'],
  ['<:rss xmlns="urn:x"/>', 'not well-formed (invalid token)'],
  // Text after a child is dropped, yet expat reads its references.
  ['<rss><channel><title>x</title>&nbsp;</channel></rss>', 'undefined entity'],
  ['<rss><a/>&#xD800;</rss>', 'reference to invalid character number'],
  ['<rss><a/>x]]>y</rss>', 'not well-formed (invalid token)'],
])('%s is refused: %s', (doc, message) => {
  expect(() => parseFeed(new TextEncoder().encode(doc), { url: 'https://example.org/', name: 'x' })).toThrow(message);
});

test('the default namespace may be undeclared, and xml may be bound to its own name', () => {
  const doc = '<rss xmlns="" xmlns:xml="http://www.w3.org/XML/1998/namespace" xmlns:a="urn:x" a:k="1" k="2"><channel/></rss>';
  expect(parseFeed(new TextEncoder().encode(doc), { url: 'https://example.org/', name: 'x' })).toEqual([]);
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
