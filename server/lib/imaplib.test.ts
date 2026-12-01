// imaplib.ts's own parts against what Python 3.13 does (the IMAP conversation itself: server/archive/estimate.test.ts).
import { afterAll, describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { a2bBase64, IMAP4, Reader } from './imaplib.ts';
import { TimeoutError } from './pyssl.ts';

const dir = mkdtempSync(join(tmpdir(), 'imaplib-test-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const bytes = (s: string) => Buffer.from(s, 'latin1');
const outcome = (p: Promise<unknown>) => p.then((v) => ['ok', v], (e: Error) => [e.name, e.message]);

describe('imaplib', () => {
  test('a line already read in comes out while a chunk without a newline waits behind it', async () => {
    const r = new Reader(5_000);
    r.push(bytes('A\r\nB\r\n'));
    expect(await r.readline(100)).toBe('A\r\n');
    r.push(bytes('par'));
    expect(await r.readline(100)).toBe('B\r\n');
    r.push(bytes('tial\r\n'));
    expect(await r.readline(100)).toBe('partial\r\n');
    r.push(bytes('x'.repeat(8)));
    expect(await r.readline(5)).toBe('xxxxx'); // readline(limit): at most limit bytes
    r.end();
    expect(await r.readline(5)).toBe('xxx');
    expect(await r.readline(5)).toBe('');
  });

  test('a read that times out loses what it gathered, and the socket reads no more (SocketIO)', async () => {
    const r = new Reader(30);
    r.push(bytes('hello\r\n'));
    expect(await outcome(r.read(50))).toEqual(['TimeoutError', 'timed out']);
    r.push(bytes('more\r\n'));
    r.end(); // the peer's FIN changes nothing
    expect(await outcome(r.readline(100))).toEqual(['OSError', 'cannot read from timed out object']);
    // a TLS socket is asked for each raw read: its errors drop the gathered bytes too, only a timeout ends reading
    const answers: (string | Error)[] = ['par', new Error('boom'), 'tial\r\n', 'x', new TimeoutError('The read operation timed out')];
    const tls = new Reader(30, async () => {
      const a = answers.shift() ?? '';
      if (a instanceof Error) throw a;
      return a;
    });
    expect(await outcome(tls.readline(100))).toEqual(['Error', 'boom']);
    expect(await tls.readline(100)).toBe('tial\r\n');
    expect(await outcome(tls.readline(100))).toEqual(['TimeoutError', 'The read operation timed out']);
    expect(await outcome(tls.readline(100))).toEqual(['OSError', 'cannot read from timed out object']);
    const eof = new Reader(30, async () => '');
    expect(await eof.readline(100)).toBe('');
  });

  test("binascii.a2b_base64 as Python 3.13.5 decodes it, padding in the middle too", () => {
    // python3: binascii.a2b_base64(s)
    const cases: [string, string][] = [
      ['QUJD', 'ABC'], ['QUJDRA==', 'ABCD'], ['QUJDRA===', 'ABCD'], ['AAA=X', '\x00\x00\x17'], ['AB=CD', '\x00\x10\x83'],
      ['QQ==QQ==', 'A\x04\x10'], ['=QUJD', 'ABC'], ['Q=UJD', 'ABC'], ['QU JD\n', 'ABC'], ['', ''],
      ['AA==garbage', 'Error: Invalid base64-encoded string: number of data characters (9) cannot be 1 more than a multiple of 4'],
      ['AA==AAAA', 'Error: Incorrect padding'], ['AA=A', 'Error: Incorrect padding'], ['AA=', 'Error: Incorrect padding'],
      ['A===', 'Error: Invalid base64-encoded string: number of data characters (1) cannot be 1 more than a multiple of 4'],
      ['QUI=QQ==', 'Error: Invalid base64-encoded string: number of data characters (5) cannot be 1 more than a multiple of 4'],
    ];
    for (const [s, want] of cases) {
      let got: string;
      try {
        got = a2bBase64(s);
      } catch (e) {
        got = `${(e as Error).name}: ${(e as Error).message}`;
      }
      expect([s, got]).toEqual([s, want]);
    }
  });

  test.skipIf(!Bun.which('openssl'))("IMAP4_SSL's errors: a self-signed certificate, a server without TLS, a closed and a silent one", async () => {
    const key = join(dir, 'k.pem'), cert = join(dir, 'c.pem');
    const made = Bun.spawnSync(['openssl', 'req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', key, '-out', cert, '-days', '1',
      '-subj', '/CN=localhost', '-addext', 'subjectAltName=DNS:localhost'], { stderr: 'ignore' });
    expect(made.exitCode).toBe(0);
    const servers = (['tls', 'plain', 'close', 'silent'] as const).map((mode) => Bun.listen({
      hostname: '127.0.0.1', port: 0, tls: mode === 'tls' ? { cert: Bun.file(cert), key: Bun.file(key) } : undefined,
      socket: { open(s) { if (mode === 'close') s.end(); else if (mode !== 'silent') s.write('* OK hi\r\n'); }, data() {} },
    }));
    try {
      const got = await Promise.all(servers.map((s) => outcome(IMAP4.open('localhost', s.port, { tls: true, timeoutMs: 300 }))));
      // python3: imaplib.IMAP4_SSL('localhost', port, ssl_context=ssl.create_default_context(), timeout=…)
      expect(got).toEqual([
        ['SSLCertVerificationError', '[SSL: CERTIFICATE_VERIFY_FAILED] certificate verify failed: self-signed certificate (_ssl.c:1029)'],
        ['SSLError', '[SSL: WRONG_VERSION_NUMBER] wrong version number (_ssl.c:1029)'],
        ['SSLEOFError', '[SSL: UNEXPECTED_EOF_WHILE_READING] EOF occurred in violation of protocol (_ssl.c:1029)'],
        ['TimeoutError', '_ssl.c:1012: The handshake operation timed out'],
      ]);
      const closed = Bun.listen({ hostname: '127.0.0.1', port: 0, socket: { data() {} } });
      const port = closed.port;
      closed.stop(true);
      expect(await outcome(IMAP4.open('127.0.0.1', port, { tls: true }))).toEqual(['ConnectionRefusedError', '[Errno 111] Connection refused']);
    } finally {
      for (const s of servers) s.stop(true);
    }
  });
});
