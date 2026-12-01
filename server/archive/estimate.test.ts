// estimate.ts against made-up sources: a fake Gmail IMAP server (through imapflow, as `main.ts estimate gmail` reads
// it), small exports, a fake archive and a Beeper folder. tests/estimate/estimate_test.py before.
import { Database } from 'bun:sqlite';
import { afterAll, describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { zip } from './zip-fixture.ts';
import { pyDumps, PyFloat, PyOverflow, PyValueError } from '../lib/py.ts';
import { calibrate, estimate, fromArchive, fromBeeper, fromGmail, fromInstagram, fromMessenger, fromWhatsapp, gmailConnect, OVERHEAD, PROFILES, summarize, text, type Item, type Mailbox } from './estimate.ts';

const NOW = 1795521600000; // 2026-11-24 12:00 UTC
const DAY = 86_400_000;
const dir = mkdtempSync(join(tmpdir(), 'estimate-test-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));


const all = async <T>(it: AsyncIterable<T>) => {
  const out: T[] = [];
  for await (const x of it) out.push(x);
  return out;
};

/** Just enough of Gmail's IMAP: All Mail with three mails, each answered by size and date only. */
function fakeImap(mails: readonly (readonly [number, number | bigint, number, string?])[] = [[11, 5_000, 10], [12, 2_000_000, 60], [13, 30_000, 500]]) {
  // uid, size, days old, the INTERNALDATE as written (else that day in UTC)
  const seen: string[] = [];
  const server = Bun.listen<{ buf: string }>({
    hostname: '127.0.0.1', port: 0,
    socket: {
      open(s) {
        s.data = { buf: '' };
        s.write('* OK fake Gmail ready\r\n');
      },
      data(s, chunk) {
        s.data.buf += chunk.toString();
        let nl: number;
        while ((nl = s.data.buf.indexOf('\r\n')) >= 0) {
          const line = s.data.buf.slice(0, nl);
          s.data.buf = s.data.buf.slice(nl + 2);
          const sp = line.indexOf(' ');
          const tag = line.slice(0, sp), rest = line.slice(sp + 1);
          seen.push(rest);
          const cmd = rest.split(' ')[0]!.toUpperCase();
          const out: string[] = [];
          if (cmd === 'CAPABILITY') out.push('* CAPABILITY IMAP4rev1');
          else if (cmd === 'LIST') out.push('* LIST (\\HasNoChildren) "/" "INBOX"', '* LIST (\\All \\HasNoChildren) "/" "[Gmail]/All Mail"');
          else if (cmd === 'EXAMINE') out.push(`* ${mails.length} EXISTS`, '* OK [UIDVALIDITY 7] ok');
          else if (cmd === 'UID' && /^UID FETCH 1:\* \(/i.test(rest)) {
            mails.forEach(([uid, size, days, written], i) => {
              const d = new Date(NOW - days * DAY);
              const mon = d.toLocaleString('en-US', { month: 'short', timeZone: 'UTC' });
              const when = written ?? `${String(d.getUTCDate()).padStart(2, '0')}-${mon}-${d.getUTCFullYear()} ${d.toISOString().slice(11, 19)} +0000`;
              // a written value naming its own fields is the whole reply (a case imaplib's patterns refuse)
              out.push(/internaldate/i.test(when) ? `* ${i + 1} FETCH (UID ${uid} ${when})` : `* ${i + 1} FETCH (UID ${uid} RFC822.SIZE ${size} INTERNALDATE "${when}")`);
            });
          } else if (cmd === 'LOGOUT') {
            s.write(`* BYE\r\n${tag} OK bye\r\n`);
            s.end();
            return;
          } else if (cmd !== 'LOGIN') {
            s.write(`${tag} BAD not in this fake\r\n`);
            continue;
          }
          s.write([...out, `${tag} OK done`].map((o) => `${o}\r\n`).join(''));
        }
      },
    },
  });
  return { server, seen };
}

describe('estimate', () => {
  test('periods and exactness', () => {
    const items: Item[] = [{ network: 'messenger', ts: NOW - 5 * DAY, body: 10, raw: 0, media: [1_000_000] },
      { network: 'messenger', ts: NOW - 100 * DAY, body: 10, raw: 0, media: [null] },
      { network: 'instagram', ts: NOW - 400 * DAY, body: null, raw: null, media: null }];
    const r = summarize(items, NOW) as any;
    const p = r.periods;
    expect(['30', '90', '365', 'all'].map((k) => p[k].total.messages)).toEqual([1, 1, 2, 3]);
    expect(p['30'].total.media_bytes).toBe(1_000_000);
    expect(p['30'].total.media_exact.value).toBe(1);
    expect(p['30'].total.archive_bytes).toBe(OVERHEAD + 10);
    // A file of unknown size takes the network's measured size; a message that may have files, its share.
    expect(p['365'].total.media_bytes).toBe(1_000_000 + Number(PROFILES.messenger!.fileBytes));
    const ig = PROFILES.instagram!;
    expect(p.all.networks.instagram.media_bytes).toBe(Math.round(Number(ig.mediaShare) * Number(ig.files) * Number(ig.fileBytes)));
    expect(p.all.networks.instagram.media_exact.value).toBe(0);
    expect(r.oldest.instagram).toBe(NOW - 400 * DAY);
    expect(text(r)).toContain('celá história: 3 správ');
  });

  test("Gmail: RFC822.SIZE exactly past 2^63 as imaplib's digits, a size 0 counted, INTERNALDATE's zone subtracted", async () => {
    const { server } = fakeImap([[1, 2n ** 63n, 0, '05-Mar-2026 10:00:00 -0700'], [2, 0, 0, ' 5-Mar-2026 10:00:00 +0130']]);
    const spike = join(dir, 'spike-big');
    mkdirSync(join(spike, 'gmail', 'state'), { recursive: true });
    writeFileSync(join(spike, 'gmail', 'state', 'accounts.json'), JSON.stringify({ a: { email: 'someone@example.com', password: 'x' } }));
    const conn = await gmailConnect(spike, 'someone@example.com', '127.0.0.1', server.port, false);
    const items = await all(fromGmail(conn as unknown as Mailbox));
    await conn.logout();
    server.stop(true);
    // python3: (2**63 - 6900 - 4000) * 3 // 4; calendar.timegm((2026, 3, 5, 10, 0, 0)) + 7 * 3600
    expect(items.map((i) => [i.ts, i.body, i.media])).toEqual([
      [Date.UTC(2026, 2, 5, 17), 6900n, [6917529027641073681n]],
      [Date.UTC(2026, 2, 5, 8, 30), 0n, []],
    ]);
  });

  test("Gmail: replies imaplib's patterns do not match are skipped; a bad month or year 0 is Python's error", async () => {
    const run = async (mails: [number, number, number, string][]) => {
      const { server } = fakeImap(mails);
      const spike = join(dir, `spike-odd-${mails[0]![0]}`);
      mkdirSync(join(spike, 'gmail', 'state'), { recursive: true });
      writeFileSync(join(spike, 'gmail', 'state', 'accounts.json'), JSON.stringify({ a: { email: 'someone@example.com', password: 'x' } }));
      const conn = await gmailConnect(spike, 'someone@example.com', '127.0.0.1', server.port, false);
      try {
        return await all(fromGmail(conn as unknown as Mailbox)).then((items) => items.map((i) => i.body), (e: Error) => `${e.name}: ${e.message}`);
      } finally {
        await conn.logout();
        server.stop(true);
      }
    };
    expect(await run([
      [1, 0, 0, 'rfc822.size 60000 INTERNALDATE "05-Mar-2026 10:00:00 +0000"'],
      [2, 0, 0, 'RFC822.SIZE "60000" INTERNALDATE "05-Mar-2026 10:00:00 +0000"'],
      [3, 0, 0, 'RFC822.SIZE 60000 internaldate "05-Mar-2026 10:00:00 +0000"'],
      [4, 0, 0, 'RFC822.SIZE 60000 INTERNALDATE "05-Mar-2026 10:00:00 +0000 x"'],
      [5, 0, 0, 'RFC822.SIZE  60000 INTERNALDATE "05-Mar-2026 10:00:00 +0000"'],
      [6, 0, 0, 'RFC822.SIZE 60000 INTERNALDATE  "05-Mar-2026 10:00:00 +0000"'],
      [7, 0, 0, 'RFC822.SIZE 60000X INTERNALDATE "05-Mar-2026 10:00:00 +0000"'], // the digits before X, as FETCH_ROW
      [8, 0, 0, 'RFC822.SIZE 60000 INTERNALDATE "05-Mar-2026 10:00:00 +0000"'],
    ])).toEqual([6900n, 6900n]);
    expect(await run([[6, 0, 0, 'RFC822.SIZE 1 INTERNALDATE "05-Foo-2026 10:00:00 +0000"']])).toBe("KeyError: b'Foo'");
    expect(await run([[7, 0, 0, 'RFC822.SIZE 1 INTERNALDATE "05-Mar-0000 10:00:00 +0000"']])).toBe('ValueError: year 0 is out of range');
  });

  test('Gmail: the bytes of odd replies read as imaplib reads them (literals, bad lines, BYE, the tagged line)', async () => {
    // each case: the untagged replies (a "TAG:" one replaces the tagged line's text after its tag), and what
    // estimate.py gave for them with Python 3.13's imaplib against the same fake server
    const D = ' INTERNALDATE "05-Mar-2026 10:00:00 +0000"';
    const ONES4300 = '1'.repeat(4300), ONES4301 = '1'.repeat(4301);
    const ones = (10n ** 4300n - 1n) / 9n;
    const BIG = pyDumps([[Date.UTC(2026, 2, 5, 10), 6900n, [((ones - 6900n - 4000n) * 3n) / 4n]]], null);
    const cases: [string[], string][] = [
    [["* 1 FETCH (UID 1 X-A {3}\r\nabc RFC822.SIZE 60000"+D+")"], "[[1772704800000, 6900, []]]"],
    [["* 1 FETCH (UID 1"+D+" X-A {3}\r\nabc RFC822.SIZE 60000)"], "[]"],
    [["* 1 FETCH (UID 1 BODY[] {3}\r\nabc RFC822.SIZE 60000 X {2}\r\nxy"+D+")"], "[]"],
    [["* 1 FETCH (UID 1 RFC822.SIZE 60000"+D+" X {2}\r\nxy)"], "[[1772704800000, 6900, []]]"],
    [["* 1 fetch (UID 1 RFC822.SIZE 60000"+D+")"], "estimate.py: abort: command: UID => unexpected response: b'* 1 fetch (UID 1 RFC822.SIZE 60000"+D+")'"],
    [["* 1 FETCH (UID 1 RFC822.SIZE 60000"+D+")", "* 2 Fetch (UID 2 it's \"x\" \u00e9\t)"], "[[1772704800000, 6900, []]]"],
    [["* 1 FETCHx (UID 1 RFC822.SIZE 60000"+D+")"], "[]"],
    [["* 1 FETCH (UID 1 RFC822.SIZE "+ONES4301+D+")"], "estimate.py: ValueError: Exceeds the limit (4300 digits) for integer string conversion: value has 4301 digits; use sys.set_int_max_str_digits() to increase the limit"],
    [["* 1 FETCH (UID 1 RFC822.SIZE "+ONES4300+D+")"], BIG],
    [["* 1 FETCH (UID 1 RFC822.SIZE 60000"+D+")", "* 2 x it's \t\u00e9\u00ff\\ end"], "estimate.py: abort: command: UID => unexpected response: b\"* 2 x it's \\t\\xe9\\xff\\\\ end\""],
    [["* 1 FETCH (UID 1 RFC822.SIZE 60000"+D+")", "* 2 x it's \"q\""], "estimate.py: abort: command: UID => unexpected response: b'* 2 x it\\'s \"q\"'"],
    [["*x (UID 1 RFC822.SIZE 60000"+D+")"], "estimate.py: abort: command: UID => unexpected response: b'*x (UID 1 RFC822.SIZE 60000"+D+")'"],
    [["* 1 fetch (UID 1 X {3}\r\nabc RFC822.SIZE 60000"+D+")"], "estimate.py: abort: command: LOGOUT => unexpected response: b'abc RFC822.SIZE 60000"+D+")'"],
    [["* 1 EXISTS {3}\r\nabc RFC822.SIZE 60000"+D, "* 2 FETCH (UID 2 RFC822.SIZE 70000"+D+")"], "[[1772704800000, 6900, [44325]]]"],
    [["* 1 FETCH (UID 1 RFC822.SIZE 0000000000000000000000060000"+D+")"], "[[1772704800000, 6900, []]]"],
    [["* 1 FETCH (UID 1 X {0}\r\n RFC822.SIZE 60000"+D+")"], "[[1772704800000, 6900, []]]"],
    [["* 1 FETCH (UID 1 X {3}\r\nab\n RFC822.SIZE 60000"+D+")"], "[[1772704800000, 6900, []]]"],
    [["* 1 FETCH", "* 2 FETCH (UID 2 RFC822.SIZE 99999"+D+")", "* 3 FETCH (UID 3 RFC822.SIZE 123456"+D+" X {2}\r\nzz Y {1}\r\nq RFC822.SIZE 77777"+D+")"], "[[1772704800000, 6900, [66824]], [1772704800000, 6900, [84417]], [1772704800000, 6900, [50157]]]"],
    [["* 1 FETCH (UID 1 RFC822.SIZE 60000\n"+D+")"], "estimate.py: abort: command: LOGOUT => unexpected response: b'"+D+")'"],
    [["* 1 FETCH (UID 1 RFC822.SIZE 60000"+D+")", "garbage line"], "estimate.py: abort: command: UID => unexpected response: b'garbage line'"],
    [["* 1 FETCH (UID 1 RFC822.SIZE 60000"+D+")", "* BYE going \u00e9 away"], "estimate.py: abort: command: UID => going \ufffd away"],
    [["* 1 FETCH (UID 1 RFC822.SIZE 60000"+D+")", "* 2 FETCH (UID 2 X {"+ONES4301+"}\r\nabc)"], "estimate.py: abort: command: LOGOUT => unexpected response: b'abc)'"],
    [["* 1 FETCH (UID 1 RFC822.SIZE 60000"+D+")", "+ more"], "[[1772704800000, 6900, []]]"],
    [["* 1 FETCH (UID 1 RFC822.SIZE 60000"+D+" X {4}\r\na\r\nb)"], "[[1772704800000, 6900, []]]"],
    [["* 1 FETCH (UID 1 RFC822.SIZE 6\r0000"+D+")"], "[[1772704800000, 6, []]]"],
    [["* 1 FETCH (UID 1 RFC822.SIZE 60000"+D+")", "* 2 bad", "* 3 also bad"], "estimate.py: abort: command: LOGOUT => unexpected response: b'* 3 also bad'"],
    [["* 1 FETCH (UID 1 RFC822.SIZE 60000"+D+")", "* 2 bad {3}\r\nxyz", "* 3 FETCH (UID 3 RFC822.SIZE 70000"+D+")"], "estimate.py: abort: command: LOGOUT => unexpected response: b'xyz'"],
    [["* FETCH (UID 1 RFC822.SIZE 60000"+D+")"], "[[1772704800000, 6900, []]]"],
    [["* 1 FETCH "], "[]"],
    [["* 1 FETCH (UID 1 RFC822.SIZE 60000"+D+")", "TAG: NO nope"], "estimate.py: RuntimeError: IMAP command refused"],
    [["* 1 FETCH (UID 1 RFC822.SIZE 60000"+D+")", "TAG: BAD [x] it's"], "estimate.py: error: UID command error: BAD [b\"[x] it's\"]"],
    [["* 1 FETCH (UID 1 RFC822.SIZE 60000"+D+")", "TAG: FOO bar"], "estimate.py: RuntimeError: IMAP command refused"],
    ];
    const outcome = async (replies: string[]) => {
      const server = Bun.listen<{ buf: string }>({
        hostname: '127.0.0.1', port: 0,
        socket: {
          open(s) {
            s.data = { buf: '' };
            s.write('* OK fake\r\n');
          },
          data(s, chunk) {
            s.data.buf += chunk.toString('latin1');
            let nl: number;
            while ((nl = s.data.buf.indexOf('\r\n')) >= 0) {
              const [tag, cmd] = s.data.buf.slice(0, nl).split(' ');
              s.data.buf = s.data.buf.slice(nl + 2);
              const out: string[] = [];
              let done = 'OK done';
              if (cmd === 'CAPABILITY') out.push('* CAPABILITY IMAP4rev1');
              else if (cmd === 'LIST') out.push('* LIST (\\All) "/" "All"');
              else if (cmd === 'EXAMINE') out.push(`* ${replies.length} EXISTS`);
              else if (cmd === 'UID') {
                out.push(...replies.filter((r) => !r.startsWith('TAG:')));
                done = replies.find((r) => r.startsWith('TAG:'))?.slice(5) ?? done;
              } else if (cmd === 'LOGOUT') {
                s.write(`* BYE\r\n${tag} OK bye\r\n`);
                s.end();
                return;
              }
              s.write(Buffer.from([...out, `${tag} ${done}`].map((o) => `${o}\r\n`).join(''), 'latin1'));
            }
          },
        },
      });
      const spike = join(dir, 'spike-bytes');
      mkdirSync(join(spike, 'gmail', 'state'), { recursive: true });
      writeFileSync(join(spike, 'gmail', 'state', 'accounts.json'), JSON.stringify({ a: { email: 'someone@example.com', password: 'x' } }));
      const conn = await gmailConnect(spike, 'someone@example.com', '127.0.0.1', server.port, false);
      try {
        return await all(fromGmail(conn as unknown as Mailbox)).then(
          (items) => pyDumps(items.map((i) => [i.ts, i.body, i.media]), null),
          (e: Error) => `estimate.py: ${e.name}: ${e.message}`,
        );
      } finally {
        await conn.logout().catch(() => {});
        server.stop(true);
      }
    };
    for (const [replies, python] of cases) expect([replies, await outcome(replies)]).toEqual([replies, python]);
  });

  test("archive: infinite sizes are Python's errors (inf - inf is NaN: ValueError; one inf: OverflowError)", () => {
    const item = (media: unknown[]): Item => ({ network: 'x', ts: NOW, body: 1, raw: 0, media });
    expect(() => summarize([item([new PyFloat(Infinity), new PyFloat(-Infinity)])], NOW)).toThrow(new PyValueError('cannot convert float NaN to integer'));
    expect(() => summarize([item([new PyFloat(Infinity)])], NOW)).toThrow(new PyOverflow('cannot convert float infinity to integer'));
    expect(() => summarize([item([new PyFloat(1), 10n ** 400n])], NOW)).toThrow(new PyOverflow('int too large to convert to float'));
    // a known size past the largest float: int / int stays Python's exact division (media_exact 1.0)
    expect(pyDumps((summarize([item([10n ** 400n])], NOW) as any).periods.all.total.media_exact)).toBe('1.0');
  });

  test('Gmail: sizes and dates only, read-only, through imapflow', async () => {
    const { server, seen } = fakeImap();
    const spike = join(dir, 'spike');
    mkdirSync(join(spike, 'gmail', 'state'), { recursive: true });
    writeFileSync(join(spike, 'gmail', 'state', 'accounts.json'), JSON.stringify({ a: { email: 'someone@example.com', password: 'x' } }));
    const conn = await gmailConnect(spike, 'Someone@example.com', '127.0.0.1', server.port, false);
    const items = await all(fromGmail(conn as unknown as Mailbox));
    await conn.logout();
    server.stop(true);
    expect(items.map((i) => Math.round((NOW - (i.ts as number)) / DAY)).sort((a, b) => a - b)).toEqual([10, 60, 500]);
    const big = items.filter((i) => i.media?.length);
    expect(big).toHaveLength(1);
    expect(big[0]!.media![0]).toBe(BigInt(Math.floor(((2_000_000 - Number(PROFILES.gmail!.body) - 4_000) * 3) / 4)));
    const sent = seen.join(' ').toUpperCase();
    // Read-only (EXAMINE, never SELECT), and no mail body, flag or move is ever asked for.
    expect(sent).toContain('EXAMINE');
    for (const word of ['SELECT', 'BODY', 'STORE', 'COPY', 'MOVE', 'EXPUNGE', 'RFC822 ', 'RFC822)']) expect(sent).not.toContain(word);
    expect((summarize(items, NOW) as any).periods['90'].total.messages).toBe(2);
  });

  test("Messenger's export: file sizes from the ZIP", () => {
    const z = join(dir, 'messages.zip');
    const thread = { threadName: 'Skupina', participants: ['A', 'B'], messages: [
      { senderName: 'A', timestamp: NOW - DAY, text: 'ahoj', media: [{ uri: 'media/p.jpg' }] },
      { senderName: 'B', timestamp: NOW - 200 * DAY, text: '', isUnsent: true, media: [] },
      { senderName: 'B', timestamp: NOW - 2 * DAY, text: 'x', media: [{ uri: 'Failed to download media' }, { uri: 'media/gone.jpg' }] }] };
    zip(z, { '1.json': JSON.stringify(thread), 'media/p.jpg': new Uint8Array(12_345) });
    const items = [...fromMessenger([z])];
    expect(items).toHaveLength(3);
    const r = (summarize(items, NOW) as any).periods;
    expect(r['30'].total.media_files).toBe(1);
    expect(r['30'].total.media_bytes).toBe(12_345);
    expect(r['30'].total.media_exact.value).toBe(1);
    expect(r.all.total.messages).toBe(3);
  });

  test('bad input is one line, not a stack', async () => {
    const bad = join(dir, 'bad.zip'), empty = join(dir, 'empty.zip');
    writeFileSync(bad, 'not a zip');
    zip(empty, {});
    for (const args of [['messenger', bad], ['messenger'], ['instagram', empty], ['archive', '--db', join(dir, 'none.db')]]) {
      const p = Bun.spawnSync([process.execPath, join(import.meta.dir, 'main.ts'), 'estimate', ...args], { env: { ...process.env, ARCHIVE_HOME: dir } });
      expect(p.exitCode).not.toBe(0);
      const err = p.stderr.toString();
      expect(err.trim().split('\n')).toHaveLength(1);
      expect(err).not.toContain('    at ');
    }
  });

  test("Instagram's export: a reaction is no message", () => {
    const z = join(dir, 'ig.zip');
    const msgs = { title: 'Niekto', participants: [{ name: 'Niekto' }], messages: [
      { sender_name: 'Niekto', timestamp_ms: NOW - 3 * DAY, content: 'pozri', photos: [{ uri: 'your_instagram_activity/messages/inbox/niekto_1/photos/a.jpg' }] },
      { sender_name: 'Niekto', timestamp_ms: NOW - 3 * DAY + 1, content: 'Niekto liked a message' }] };
    zip(z, { 'your_instagram_activity/messages/inbox/niekto_1/message_1.json': JSON.stringify(msgs),
      'your_instagram_activity/messages/inbox/niekto_1/photos/a.jpg': new Uint8Array(4_000) });
    const items = [...fromInstagram([z])];
    expect(items).toHaveLength(1);
    expect(items[0]!.media).toEqual([4_000]);
  });

  test('the archive and calibration', () => {
    const db = join(dir, 'archive.db');
    const c = new Database(db, { create: true });
    c.exec(`
      CREATE TABLE chats (id TEXT PRIMARY KEY, network TEXT, title TEXT, room TEXT, source TEXT NOT NULL);
      CREATE TABLE messages (id TEXT PRIMARY KEY, chat TEXT NOT NULL, ts INTEGER NOT NULL, sender TEXT NOT NULL, me INTEGER NOT NULL, body TEXT NOT NULL);
      CREATE TABLE message_media (message TEXT NOT NULL, position INTEGER NOT NULL, path TEXT, kind TEXT NOT NULL, mime TEXT NOT NULL,
        bytes INTEGER, original_uri TEXT NOT NULL, w INTEGER, h INTEGER, duration INTEGER, thumb TEXT, PRIMARY KEY (message, position));
      CREATE TABLE history_data (message TEXT PRIMARY KEY, network TEXT NOT NULL, account TEXT NOT NULL, chat TEXT NOT NULL, remote_id TEXT NOT NULL, raw TEXT NOT NULL);
      INSERT INTO chats VALUES ('c', 'discord', 't', NULL, 'history');`);
    c.exec('BEGIN');
    for (let i = 0; i < 300; i++) {
      c.run("INSERT INTO messages VALUES (?, 'c', ?, 's', 0, ?)", [`m${i}`, NOW - i * DAY, 'x'.repeat(20)]);
      c.run("INSERT INTO history_data VALUES (?, 'discord', 'a', 'c', ?, ?)", [`m${i}`, String(i), 'r'.repeat(100)]);
    }
    for (let i = 0; i < 300; i += 5) { // every fifth has a photo; half of them not fetched yet
      c.run("INSERT INTO message_media VALUES (?, 0, ?, 'image', 'image/jpeg', 50000, 'u', NULL, NULL, NULL, NULL)", [`m${i}`, i % 10 ? null : `discord/${i}.jpg`]);
    }
    c.exec('COMMIT');
    c.close();
    const r = (summarize(fromArchive(db), NOW) as any).periods.all.total;
    expect([r.messages, r.media_files, r.media_bytes]).toEqual([300, 30, 30 * 50_000]);
    const [profiles, overhead] = calibrate(db);
    const d = profiles.discord!;
    expect([d.body, d.raw, d.mediaShare, d.fileBytes]).toEqual([20, 100, 0.2, 50_000]);
    expect(overhead).toBeGreaterThan(0);
  });

  test("Beeper: its chats' messages, cached files by size", () => {
    const folder = join(dir, 'BeeperTexts');
    mkdirSync(join(folder, 'media', 'local.beeper.com'), { recursive: true });
    writeFileSync(join(folder, 'media', 'local.beeper.com', 'abc'), new Uint8Array(777));
    const c = new Database(join(folder, 'index.db'), { create: true });
    c.exec(`CREATE TABLE threads (threadID TEXT, accountID TEXT, thread TEXT, room_type TEXT);
      CREATE TABLE mx_room_messages (roomID TEXT, id INTEGER, eventID TEXT, type TEXT, timestamp INTEGER, message TEXT,
        isDeleted INTEGER, isSentByMe INTEGER, senderContactID TEXT);`);
    c.run("INSERT INTO threads VALUES ('!r', 'wa', ?, NULL)", [JSON.stringify({ extra: { bridge: { protocol: { id: 'whatsapp' } } } })]);
    c.run("INSERT INTO threads VALUES ('!s', 'wa', '{}', 'm.space')"); // no chat, as the importer skips it
    c.run("INSERT INTO mx_room_messages VALUES ('!s', 9, '$s', 'TEXT', ?, '{}', 0, 0, 'p')", [NOW]);
    const rows = [['TEXT', NOW - DAY, { text: 'ahoj' }], ['IMAGE', NOW - 2 * DAY, { text: '', attachments: [{ srcURL: 'mxc://local.beeper.com/abc?k=1' }] }],
      ['REACTION', NOW - DAY, { text: 'x' }]] as const;
    rows.forEach(([kind, ts, msg], i) => c.run("INSERT INTO mx_room_messages VALUES ('!r', ?, ?, ?, ?, ?, 0, 0, 'p')", [i, `$e${i}`, kind, ts, JSON.stringify(msg)]));
    c.close();
    expect([...fromBeeper(folder)].map((i) => [i.network, i.media])).toEqual([['whatsapp', []], ['whatsapp', [777]]]);
  });

  test("Beeper: an uncached file's fileSize counts only when it is an int (5.0 is a guess), past 2^53 exactly", () => {
    const folder = join(dir, 'BeeperSizes');
    mkdirSync(folder, { recursive: true });
    const c = new Database(join(folder, 'index.db'), { create: true });
    c.exec(`CREATE TABLE threads (threadID TEXT, accountID TEXT, thread TEXT, room_type TEXT);
      CREATE TABLE mx_room_messages (roomID TEXT, id INTEGER, eventID TEXT, type TEXT, timestamp INTEGER, message TEXT,
        isDeleted INTEGER, isSentByMe INTEGER, senderContactID TEXT);`);
    c.run("INSERT INTO threads VALUES ('!r', 'wa', ?, NULL)", [JSON.stringify({ extra: { bridge: { protocol: { id: 'whatsapp' } } } })]);
    c.run("INSERT INTO mx_room_messages VALUES ('!r', 0, '$e0', 'IMAGE', ?, ?, 0, 0, 'p')",
      [NOW, '{"text": "", "attachments": [{"srcURL": "mxc://x/a", "fileSize": 5.0}, {"srcURL": "mxc://x/b", "fileSize": 9007199254740993}, {"srcURL": "mxc://x/c", "fileSize": true}]}']);
    c.close();
    const [item] = [...fromBeeper(folder)];
    expect(item!.media).toEqual([null, 9007199254740993n, 1]);
    const t = (summarize([item!], NOW) as any).periods.all.total;
    expect(pyDumps([t.media_bytes, t.media_exact], null)).toBe(`[${9007199254740993n + 1n + 1_825_000n}, 1.0]`);
  });

  test("each source's oldest is Python's exact int past 2^53 (a float stays one, a REAL too)", () => {
    const oldest = (items: Iterable<Item>) => pyDumps((summarize(items, NOW) as any).oldest, null);
    const m = join(dir, 'exact-m.zip');
    zip(m, { '1.json': '{"threadName":"A","participants":["A","B"],"messages":[{"senderName":"A","timestamp":9007199254740995,"text":"a"},{"senderName":"A","timestamp":9007199254740993,"text":"b"}]}' });
    expect(oldest(fromMessenger([m]))).toBe('{"messenger": 9007199254740993}');
    const ig = join(dir, 'exact-ig.zip');
    zip(ig, { 'your_instagram_activity/messages/inbox/a_1/message_1.json': '{"title":"A","participants":[{"name":"A"}],"messages":[{"sender_name":"A","timestamp_ms":9007199254740993,"content":"a"}]}' });
    expect(oldest(fromInstagram([ig]))).toBe('{"instagram": 9007199254740993}');
    const db = join(dir, 'exact.db');
    const c = new Database(db, { create: true });
    c.exec(`CREATE TABLE chats (id TEXT PRIMARY KEY, network TEXT, title TEXT, room TEXT, source TEXT NOT NULL);
      CREATE TABLE messages (id TEXT PRIMARY KEY, chat TEXT NOT NULL, ts INTEGER NOT NULL, sender TEXT NOT NULL, me INTEGER NOT NULL, body TEXT NOT NULL);
      CREATE TABLE whatsapp_history_sync_message (timestamp INTEGER, data BLOB);
      INSERT INTO chats VALUES ('a', 'discord', 't', NULL, 'history'), ('b', 'teams', 't', NULL, 'history');`);
    c.query("INSERT INTO messages VALUES ('1', 'a', ?, 's', 0, 'x')").run(9007199254740993n);
    c.query("INSERT INTO messages VALUES ('2', 'b', ?, 's', 0, 'x')").run(1e20); // stays REAL: no 64-bit int holds it
    c.query('INSERT INTO whatsapp_history_sync_message VALUES (?, ?)').run(9007199254740993n, new Uint8Array(3));
    c.close();
    expect(oldest(fromArchive(db))).toBe('{"discord": 9007199254740993, "teams": 1e+20}');
    expect(oldest(fromWhatsapp(db))).toBe('{"whatsapp": 9007199254740993000}');
    const folder = join(dir, 'BeeperExact');
    mkdirSync(folder, { recursive: true });
    const b = new Database(join(folder, 'index.db'), { create: true });
    b.exec(`CREATE TABLE threads (threadID TEXT, accountID TEXT, thread TEXT, room_type TEXT);
      CREATE TABLE mx_room_messages (roomID TEXT, id INTEGER, eventID TEXT, type TEXT, timestamp INTEGER, message TEXT,
        isDeleted INTEGER, isSentByMe INTEGER, senderContactID TEXT);`);
    b.run("INSERT INTO threads VALUES ('!r', 'wa', ?, NULL)", [JSON.stringify({ extra: { bridge: { protocol: { id: 'whatsapp' } } } })]);
    b.query("INSERT INTO mx_room_messages VALUES ('!r', 1, '$e', 'TEXT', ?, '{}', 0, 0, 'p')").run(9007199254740993n);
    b.close();
    expect(oldest(fromBeeper(folder))).toBe('{"whatsapp": 9007199254740993}');
    expect(() => summarize([{ network: 'x', ts: 'soon' }], NOW)).toThrow(TypeError); // now_ms - "soon"
  });

  test("archive: a file's size as sqlite3 reads it (an INTEGER exactly, text is sum()'s TypeError); WhatsApp NULL time is ts * 1000's", () => {
    const make = (name: string, size: unknown, extra = '') => {
      const db = join(dir, `${name}.db`);
      const c = new Database(db, { create: true });
      c.exec(`CREATE TABLE chats (id TEXT PRIMARY KEY, network TEXT, title TEXT, room TEXT, source TEXT NOT NULL);
        CREATE TABLE messages (id TEXT PRIMARY KEY, chat TEXT NOT NULL, ts INTEGER NOT NULL, sender TEXT NOT NULL, me INTEGER NOT NULL, body TEXT NOT NULL);
        CREATE TABLE message_media (message TEXT, idx INTEGER, path TEXT, bytes INTEGER);
        CREATE TABLE whatsapp_history_sync_message (timestamp INTEGER, data BLOB);
        INSERT INTO chats VALUES ('a', 'discord', 't', NULL, 'history');
        INSERT INTO messages VALUES ('1', 'a', ${NOW}, 's', 0, 'x');${extra}`);
      c.query("INSERT INTO message_media VALUES ('1', 0, 'p', ?)").run(size as bigint);
      c.close();
      return db;
    };
    const total = (db: string) => (summarize(fromArchive(db), NOW) as any).periods.all.total;
    expect(total(make('size-big', 2n ** 63n - 1n)).media_bytes).toBe(2n ** 63n - 1n);
    expect(() => total(make('size-text', '12 kB'))).toThrow("unsupported operand type(s) for +: 'int' and 'str'");
    const wa = make('wa-null', 1n, "INSERT INTO whatsapp_history_sync_message VALUES (NULL, x'00');");
    expect(() => [...fromWhatsapp(wa)]).toThrow("unsupported operand type(s) for *: 'NoneType' and 'int'");
  });

  test('the whole command: JSON by default, text on request', async () => {
    const z = join(dir, 'messages.zip');
    const out = await estimate({ source: 'messenger', paths: [z], db: join(dir, 'none.db'), calibrate: false, text: false, spike: dir });
    expect(JSON.parse(out).periods.all.total.messages).toBe(3);
    expect(out).toContain('"media_exact": 1.0'); // json.dumps' float
    expect(await estimate({ source: 'messenger', paths: [z], db: join(dir, 'none.db'), calibrate: false, text: true, spike: dir })).toContain('správ');
  });
});
