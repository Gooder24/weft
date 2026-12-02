// Odd Gmail replies to `UID FETCH` and what estimate.py made of each with Python 3.13's imaplib against the fake server
// of estimate.test.ts (python3 -I overenie/prepis-faza3/gmail-bytes.py prints the right column from the left one).
// A reply "TAG: …" replaces the text after the tagged line's tag (bytes after it, too, then go out before LOGOUT's).
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pyDumps } from '../lib/py.ts';
import { fromGmail, gmailConnect, type Item } from './estimate.ts';

const D = ' INTERNALDATE "05-Mar-2026 10:00:00 +0000"';
const ONES4300 = '1'.repeat(4300), ONES4301 = '1'.repeat(4301);
const ones = (10n ** 4300n - 1n) / 9n;
const BIG = pyDumps([[Date.UTC(2026, 2, 5, 10), 6900n, [((ones - 6900n - 4000n) * 3n) / 4n]]], null);
const OK1 = '* 1 FETCH (UID 1 RFC822.SIZE 60000' + D + ')';
const PAD = '* 1 FETCH (UID 1 X-PAD '; // + n letters + ")\r\n": 26 + n bytes
export const GMAIL_BYTES: [string[], string][] = [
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
  // round 12: bytes after the tagged line, imaplib's 1,000,000-byte lines, response codes, a literal on a tagged line
  [[OK1, "TAG: OK done\r\ngarbage"], "estimate.py: abort: command: LOGOUT => unexpected response: b'garbage'"],
  [["* 1 fetch (UID 1 RFC822.SIZE 60000"+D+")", "TAG: OK done\r\ngarbage"], "estimate.py: abort: command: LOGOUT => unexpected response: b'garbage'"],
  [[OK1, "TAG: OK done\r\n* BYE bye now"], "[[1772704800000, 6900, []]]"],
  [[OK1, "TAG: OK done\r\n* 2 FETCH (UID 2 RFC822.SIZE 70000"+D+")"], "[[1772704800000, 6900, []]]"],
  [["* 1 FETCH (UID 1 X-PAD "+"a".repeat(1_000_100)+" RFC822.SIZE 60000"+D+")"], "estimate.py: abort: command: LOGOUT => unexpected response: b'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa RFC822.SIZE 60000"+D+")'"],
  [[PAD+"a".repeat(999_974)+")", OK1], "[[1772704800000, 6900, []]]"],
  [[PAD+"a".repeat(999_975)+")", OK1], "estimate.py: error: command: UID => got more than 1000000 bytes"],
  [["* OK [FETCH RFC822.SIZE 60000"+D+"] hi"], "[[1772704800000, 6900, []]]"],
  [[OK1, "TAG: OK [FETCH RFC822.SIZE 70000"+D+"] done"], "[[1772704800000, 6900, []], [1772704800000, 6900, [44325]]]"],
  [[OK1, "TAG: NO [ALERT] x {3}"], "estimate.py: RuntimeError: IMAP command refused"],
  [["* NO [FETCH] x", OK1], "[[1772704800000, 6900, []]]"],
  [["* BAD [FETCH RFC822.SIZE 60000"+D+"] {3}\r\nabc"], "[]"],
  [["* bye [FETCH RFC822.SIZE 60000"+D+"]"], "estimate.py: abort: command: UID => unexpected response: b'* bye [FETCH RFC822.SIZE 60000"+D+"]'"],
  [[OK1, "* 2 FETCH {50}"], "estimate.py: OSError: cannot read from timed out object"],
  [["+ go ahead", OK1], "[[1772704800000, 6900, []]]"],
  [["+", OK1], "[[1772704800000, 6900, []]]"],
  [["* 1 FETCH (UID 1 RFC822.SIZE 60000"+D+" X {3}"], "estimate.py: OSError: cannot read from timed out object"],
  // LIST and EXAMINE: the Gmail cleanup's mailbox() and int(EXISTS)
  [["LIST:* LIST (\\HasNoChildren) \"/\" \"INBOX\"", OK1], "estimate.py: RuntimeError: Required special-use mailbox missing"],
  [["LIST:* LIST (\\All) NIL \"[Gmail]/Vé\"", OK1], "estimate.py: UnicodeDecodeError: 'ascii' codec can't decode byte 0xe9 in position 10: ordinal not in range(128)"],
  [["LIST:* LIST (\\All) \"/\" {5}\r\nAll M", OK1], "estimate.py: TypeError: expected string or bytes-like object, got 'tuple'"],
  [["LIST:* LIST (\\Marked \\All) \"\\\\\" All", OK1], "[[1772704800000, 6900, []]]"],
  [["LIST:* LIST (\\all) \"/\" \"All\"", OK1], "estimate.py: RuntimeError: Required special-use mailbox missing"],
  [["LIST:* LIST (\\All) \"/\" \"All\" ", OK1], "[[1772704800000, 6900, []]]"],
  [["LIST:* LIST (\\All) \"/\"  \"All\"", OK1], "[[1772704800000, 6900, []]]"],
  [["LIST:* LIST (\\All)\t\"/\" \"All\"", OK1], "estimate.py: RuntimeError: Required special-use mailbox missing"],
  [["EXAMINE:* 0 EXISTS", OK1], "[]"],
  [["EXAMINE:* 1_0 EXISTS", OK1], "estimate.py: abort: command: EXAMINE => unexpected response: b'* 1_0 EXISTS'"],
  [["EXAMINE:* 3 EXISTS more", OK1], "estimate.py: ValueError: invalid literal for int() with base 10: b'3 more'"],
  [["EXAMINE:* OK no exists", OK1], "[]"],
  [["EXAMINE:* -1 EXISTS", OK1], "[]"],
  [["EXAMINE:* 2 EXISTS {1}\r\nx", OK1], "estimate.py: TypeError: int() argument must be a string, a bytes-like object or a real number, not 'tuple'"],
  [["EXAMINE:* 0 EXISTS", "EXAMINE:* 1 EXISTS", OK1], "[]"],
  [["EXAMINE:* 00 EXISTS", OK1], "[]"],
  [["EXAMINE:* 1 EXISTS", "EXAMINE:* 0 EXISTS", OK1], "[[1772704800000, 6900, []]]"],
  [["EXAMINE:* "+"1".repeat(4301)+" EXISTS", OK1], "estimate.py: ValueError: Exceeds the limit (4300 digits) for integer string conversion: value has 4301 digits; use sys.set_int_max_str_digits() to increase the limit"],
  [["EXAMINE:* OK [READ-ONLY] fine", OK1], "[]"],
  [["EXAMINE:* BYE closing", OK1], "estimate.py: abort: command: EXAMINE => closing"],
];

/** What `estimate gmail` prints for these replies (its run, then its logout, whose error replaces the run's), from a
 *  loopback fake that writes `chunk` bytes at a time (each in a turn of its own), as Python's harness serves them. */
export async function gmailOutcome(replies: string[], spike: string, opts: { chunk?: number; timeoutMs?: number } = {}) {
  const lines = (prefix: string) => replies.filter((r) => r.startsWith(prefix)).map((r) => r.slice(prefix.length));
  const fetch = replies.filter((r) => !/^(TAG|LIST|EXAMINE):/.test(r));
  const server = Bun.listen<{ buf: string; out: Buffer[] }>({
    hostname: '127.0.0.1', port: 0,
    socket: {
      open(s) {
        s.data = { buf: '', out: [] };
        send(s, '* OK fake\r\n');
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
          else if (cmd === 'LIST') out.push(...(lines('LIST:').length ? lines('LIST:') : ['* LIST (\\All) "/" "All"']));
          else if (cmd === 'EXAMINE') out.push(...(lines('EXAMINE:').length ? lines('EXAMINE:') : [`* ${replies.length} EXISTS`]));
          else if (cmd === 'UID') {
            out.push(...fetch);
            done = lines('TAG: ')[0] ?? done;
          } else if (cmd === 'LOGOUT') {
            send(s, `* BYE\r\n${tag} OK bye\r\n`, true);
            return;
          }
          send(s, [...out, `${tag} ${done}`].map((o) => `${o}\r\n`).join(''));
        }
      },
    },
  });
  // one write, or `chunk` bytes in each turn of the event loop, so the client reads them in pieces
  const pending: { s: { write(b: Buffer): number; end(): void }; b: Buffer; end: boolean }[] = [];
  let flushing = false;
  function send(s: { write(b: Buffer): number; end(): void }, text: string, end = false) {
    pending.push({ s, b: Buffer.from(text, 'latin1'), end });
    if (!flushing) flush();
  }
  function flush() {
    const head = pending[0];
    if (!head) {
      flushing = false;
      return;
    }
    flushing = true;
    const n = opts.chunk ?? head.b.length;
    const wrote = head.s.write(head.b.subarray(0, n));
    if (wrote < 0) pending.length = 0; // the client closed (imaplib stops reading at LOGOUT's BYE)
    else head.b = head.b.subarray(wrote);
    if (wrote >= 0 && !head.b.length) {
      pending.shift();
      if (head.end) head.s.end();
    }
    setImmediate(flush);
  }
  mkdirSync(join(spike, 'gmail', 'state'), { recursive: true });
  writeFileSync(join(spike, 'gmail', 'state', 'accounts.json'), JSON.stringify({ a: { email: 'someone@example.com', password: 'x' } }));
  try {
    const conn = await gmailConnect(spike, 'someone@example.com', '127.0.0.1', server.port, false, opts.timeoutMs);
    const run = async () => {
      try {
        const items: Item[] = [];
        for await (const it of fromGmail(conn)) items.push(it);
        return pyDumps(items.map((i) => [i.ts, i.body, i.media]), null);
      } finally {
        await conn.logout();
      }
    };
    return await run().catch((e: Error) => `estimate.py: ${e.name}: ${e.message}`);
  } finally {
    server.stop(true);
  }
}
