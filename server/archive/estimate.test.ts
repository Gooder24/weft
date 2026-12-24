// estimate.ts against made-up sources: a fake Gmail IMAP server, small exports, a fake archive and a Beeper
// folder.
import { Database } from 'bun:sqlite';
import { afterAll, describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { zip } from './zip-fixture.ts';
import { calibrate, estimate, fromArchive, fromBeeper, fromGmail, fromInstagram, fromMessenger, gmailConnect, OVERHEAD, PROFILES, summarize, text, type Item } from './estimate.ts';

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
function fakeImap(mails: readonly (readonly [number, number, number, string?])[] = [[11, 5_000, 10], [12, 2_000_000, 60], [13, 30_000, 500]]) {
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
          if (cmd === 'LIST') out.push('* LIST (\\HasNoChildren) "/" "INBOX"', '* LIST (\\All \\HasNoChildren) "/" "[Gmail]/All Mail"');
          else if (cmd === 'EXAMINE') out.push(`* ${mails.length} EXISTS`, '* OK [UIDVALIDITY 7] ok');
          else if (cmd === 'UID' && /^UID FETCH 1:\* \(/i.test(rest)) {
            mails.forEach(([uid, size, days, written], i) => {
              const d = new Date(NOW - days * DAY);
              const mon = d.toLocaleString('en-US', { month: 'short', timeZone: 'UTC' });
              const when = written ?? `${String(d.getUTCDate()).padStart(2, '0')}-${mon}-${d.getUTCFullYear()} ${d.toISOString().slice(11, 19)} +0000`;
              out.push(`* ${i + 1} FETCH (UID ${uid} RFC822.SIZE ${size} INTERNALDATE "${when}")`);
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
    expect(p['30'].total.media_exact).toBe(1);
    expect(p['30'].total.archive_bytes).toBe(OVERHEAD + 10);
    // A file of unknown size takes the network's measured size; a message that may have files, its share.
    expect(p['365'].total.media_bytes).toBe(1_000_000 + PROFILES.messenger!.fileBytes);
    const ig = PROFILES.instagram!;
    expect(p.all.networks.instagram.media_bytes).toBe(Math.round(ig.mediaShare * ig.files * ig.fileBytes));
    expect(p.all.networks.instagram.media_exact).toBe(0);
    expect(r.oldest.instagram).toBe(NOW - 400 * DAY);
    expect(text(r)).toContain('celá história: 3 správ');
  });

  test("Gmail: a mail of size 0 counts, a date's zone is subtracted", async () => {
    const { server } = fakeImap([[1, 100_000, 0, '05-Mar-2026 10:00:00 -0700'], [2, 0, 0, ' 5-Mar-2026 10:00:00 +0130']]);
    const spike = join(dir, 'spike-big');
    mkdirSync(join(spike, 'gmail', 'state'), { recursive: true });
    writeFileSync(join(spike, 'gmail', 'state', 'accounts.json'), JSON.stringify({ a: { email: 'someone@example.com', password: 'x' } }));
    const conn = await gmailConnect(spike, 'someone@example.com', '127.0.0.1', server.port, false);
    const items = await all(fromGmail(conn));
    conn.close();
    server.stop(true);
    expect(items.map((i) => [i.ts, i.body, i.media])).toEqual([
      [Date.UTC(2026, 2, 5, 17), 6900, [66_825]],
      [Date.UTC(2026, 2, 5, 8, 30), 0, []],
    ]);
  });

  test("Gmail: an OAuth account signs in with XOAUTH2 (the bridge's token answer, then an empty one); a refusal is an error", async () => {
    const tokens = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch: async (req) => {
      const form = new URLSearchParams(await req.text());
      return Response.json(form.get('grant_type') === 'refresh_token' && form.get('refresh_token') === 'r1' ? { access_token: 'at1' } : { error: 'invalid_grant' }, { status: form.get('refresh_token') === 'r1' ? 200 : 400 });
    } });
    process.env.GOOGLE_TOKEN_URL = `http://127.0.0.1:${tokens.port}/token`;
    const run = async (accept: boolean) => {
      const seen: string[] = [];
      const server = Bun.listen<{ buf: string; auth: string | null }>({
        hostname: '127.0.0.1', port: 0,
        socket: {
          open(s) {
            s.data = { buf: '', auth: null };
            s.write('* OK fake\r\n');
          },
          data(s, chunk) {
            s.data.buf += chunk.toString('latin1');
            let nl: number;
            while ((nl = s.data.buf.indexOf('\r\n')) >= 0) {
              const line = s.data.buf.slice(0, nl);
              s.data.buf = s.data.buf.slice(nl + 2);
              if (s.data.auth !== null) { // an answer to a challenge
                seen.push(`answer ${Buffer.from(line, 'base64').toString('latin1')}`);
                if (accept) s.write(`${s.data.auth} OK signed in\r\n`);
                else if (line) s.write('+ eyJzdGF0dXMiOiI0MDAifQ==\r\n');
                else s.write(`${s.data.auth} NO [AUTHENTICATIONFAILED] Invalid credentials (Failure)\r\n`);
                if (accept || !line) s.data.auth = null;
                continue;
              }
              const [tag, cmd, arg] = line.split(' ');
              seen.push(`${cmd}${arg ? ` ${arg}` : ''}`);
              if (cmd === 'AUTHENTICATE') {
                s.data.auth = tag!;
                s.write('+ \r\n');
              } else if (cmd === 'LOGOUT') {
                s.write(`* BYE\r\n${tag} OK bye\r\n`);
                s.end();
              } else s.write(`${tag} BAD not here\r\n`);
            }
          },
        },
      });
      const spike = join(dir, `spike-oauth-${accept}`);
      mkdirSync(join(spike, 'gmail', 'state'), { recursive: true });
      writeFileSync(join(spike, 'gmail', 'state', 'accounts.json'), JSON.stringify({ a: { email: 'someone@example.com', refresh_token: 'r1' } }));
      writeFileSync(join(spike, 'gmail', 'state', 'google-client.json'), JSON.stringify({ client_id: 'c', client_secret: 's' }));
      try {
        const conn = await gmailConnect(spike, 'someone@example.com', '127.0.0.1', server.port, false);
        conn.close();
        return seen;
      } catch (e) {
        return [...seen, `${(e as Error).name}: ${(e as Error).message}`];
      } finally {
        server.stop(true);
      }
    };
    try {
      expect(await run(true)).toEqual(['AUTHENTICATE XOAUTH2', 'answer user=someone@example.com\x01auth=Bearer at1\x01\x01']);
      expect(await run(false)).toEqual(['AUTHENTICATE XOAUTH2', 'answer user=someone@example.com\x01auth=Bearer at1\x01\x01', 'answer ',
        'Error: The mail server refused: NO [AUTHENTICATIONFAILED] Invalid credentials (Failure)']);
    } finally {
      delete process.env.GOOGLE_TOKEN_URL;
      tokens.stop(true);
    }
  });

  test('Gmail: sizes and dates only, read-only', async () => {
    const { server, seen } = fakeImap();
    const spike = join(dir, 'spike');
    mkdirSync(join(spike, 'gmail', 'state'), { recursive: true });
    writeFileSync(join(spike, 'gmail', 'state', 'accounts.json'), JSON.stringify({ a: { email: 'someone@example.com', password: 'x' } }));
    const conn = await gmailConnect(spike, 'Someone@example.com', '127.0.0.1', server.port, false);
    const items = await all(fromGmail(conn));
    conn.close();
    server.stop(true);
    expect(items.map((i) => Math.round((NOW - (i.ts as number)) / DAY)).sort((a, b) => a - b)).toEqual([10, 60, 500]);
    const big = items.filter((i) => i.media?.length);
    expect(big).toHaveLength(1);
    expect(big[0]!.media![0]).toBe(Math.floor(((2_000_000 - PROFILES.gmail!.body - 4_000) * 3) / 4));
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
    expect(r['30'].total.media_exact).toBe(1);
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
    const rows = [['TEXT', NOW - DAY, { text: 'ahoj' }], ['IMAGE', NOW - 2 * DAY, { text: '', attachments: [{ srcURL: 'mxc://local.beeper.com/abc?k=1' }, { srcURL: 'mxc://x/uncached', fileSize: 50 }, { srcURL: 'mxc://x/unknown' }] }],
      ['REACTION', NOW - DAY, { text: 'x' }]] as const;
    rows.forEach(([kind, ts, msg], i) => c.run("INSERT INTO mx_room_messages VALUES ('!r', ?, ?, ?, ?, ?, 0, 0, 'p')", [i, `$e${i}`, kind, ts, JSON.stringify(msg)]));
    c.close();
    expect([...fromBeeper(folder)].map((i) => [i.network, i.media])).toEqual([['whatsapp', []], ['whatsapp', [777, 50, null]]]);
  });

  test('the whole command: JSON by default, text on request', async () => {
    const z = join(dir, 'messages.zip');
    const out = await estimate({ source: 'messenger', paths: [z], db: join(dir, 'none.db'), calibrate: false, text: false, spike: dir });
    expect(JSON.parse(out).periods.all.total.messages).toBe(3);
    expect(await estimate({ source: 'messenger', paths: [z], db: join(dir, 'none.db'), calibrate: false, text: true, spike: dir })).toContain('správ');
  });
});
