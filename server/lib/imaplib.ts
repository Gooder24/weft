// Python 3.13's imaplib.IMAP4 / IMAP4_SSL, ported for the commands the Gmail estimate sends (CAPABILITY, LOGIN,
// AUTHENTICATE, LIST, EXAMINE/SELECT, UID FETCH, LOGOUT), so a server's bytes give the same rows and the same errors
// as estimate.py saw them: lines read with its 1,000,000-byte limit, literals, response codes, BYE, tags.
//
//   const conn = await IMAP4.open(host, port, { tls: true });   await conn.login(user, password)
//   const [typ, rows] = await conn.uid('FETCH', '1:*', '(RFC822.SIZE INTERNALDATE)')   await conn.logout()
//
// Bytes are latin1 strings (one character per byte). A row is a line, or [line, literal] when the line ended in one.

import { lookup } from 'node:dns/promises';
import net, { type Socket } from 'node:net';
import { pyBytesRepr, pyIntDigits } from './py.ts';
import { PySslSocket, TcpReset, TimeoutError } from './pyssl.ts';

export class ImapError extends Error {
  override name = 'error';
}
export class ImapAbort extends ImapError {
  override name = 'abort';
}
export class ImapReadonly extends ImapAbort {
  override name = 'readonly';
}
export class PyNamed extends Error {
  constructor(name: string, message: string) {
    super(message);
    this.name = name;
  }
}

export type Row = string | [string, string];
export type Reply = [string, (Row | null)[]];

const MAXLINE = 1_000_000;
const COMMANDS: Record<string, string[]> = {
  AUTHENTICATE: ['NONAUTH'],
  CAPABILITY: ['NONAUTH', 'AUTH', 'SELECTED', 'LOGOUT'],
  EXAMINE: ['AUTH', 'SELECTED'],
  FETCH: ['SELECTED'],
  LIST: ['AUTH', 'SELECTED'],
  LOGIN: ['NONAUTH'],
  LOGOUT: ['NONAUTH', 'AUTH', 'SELECTED', 'LOGOUT'],
  SEARCH: ['SELECTED'],
  SELECT: ['AUTH', 'SELECTED'],
  UID: ['SELECTED'],
};
// imaplib's patterns, re.match (from the start; `.` is "not \n", which a line never holds)
const CONTINUATION = /^\+(?: ([^\n]*))?/;
const LITERAL = /^[^\n]*\{([0-9]+)\}$/;
const RESPONSE_CODE = /^\[([A-Z-]+)(?: ([^\n]*))?\]/;
const UNTAGGED_RESPONSE = /^\* ([A-Z-]+)(?: ([^\n]*))?/;
const UNTAGGED_STATUS = /^\* ([0-9]+) ([A-Z-]+)(?: ([^\n]*))?/;

/** Int2AP: a number as letters A–P, imaplib's tag prefix. */
const int2ap = (n: number) => {
  let out = '';
  for (let v = Math.abs(n); v; v = Math.floor(v / 16)) out = 'ABCDEFGHIJKLMNOP'[v % 16] + out;
  return out;
};

/** bytes(s, 'ascii'), or Python's UnicodeEncodeError. */
function ascii(s: string): string {
  const bad = [...s].findIndex((c) => c.codePointAt(0)! > 0x7f);
  if (bad < 0) return s;
  const chars = [...s];
  let end = bad;
  while (end + 1 < chars.length && chars[end + 1]!.codePointAt(0)! > 0x7f) end++;
  const esc = (c: string) => {
    const p = c.codePointAt(0)!;
    return p < 0x100 ? `\\x${p.toString(16).padStart(2, '0')}` : p < 0x10000 ? `\\u${p.toString(16).padStart(4, '0')}` : `\\U${p.toString(16).padStart(8, '0')}`;
  };
  throw new PyNamed('UnicodeEncodeError', end === bad
    ? `'ascii' codec can't encode character '${esc(chars[bad]!)}' in position ${bad}: ordinal not in range(128)`
    : `'ascii' codec can't encode characters in position ${bad}-${end}: ordinal not in range(128)`);
}
/** str(b, 'ascii'), or Python's UnicodeDecodeError. */
export function asciiDecode(b: string): string {
  const bad = [...b].findIndex((c) => c.charCodeAt(0) > 0x7f);
  if (bad >= 0) throw new PyNamed('UnicodeDecodeError', `'ascii' codec can't decode byte 0x${b.charCodeAt(bad).toString(16)} in position ${bad}: ordinal not in range(128)`);
  return b;
}
const utf8Replace = (b: string) => Buffer.from(b, 'latin1').toString('utf8');
const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
/** binascii.a2b_base64 (not strict, as in 3.13.5): other bytes are skipped, and so is padding, which only completes
 *  a last quad of two or three characters. */
export function a2bBase64(s: string): string {
  let out = '', acc = 0, bits = 0, quad = 0, pads = 0, chars = 0;
  for (const c of s) {
    if (c === '=') {
      pads++;
      continue;
    }
    const v = B64.indexOf(c);
    if (v < 0) continue;
    pads = 0;
    chars++;
    acc = ((acc << 6) | v) & 0xffff;
    bits += 6;
    quad = (quad + 1) % 4;
    if (bits >= 8) {
      bits -= 8;
      out += String.fromCharCode((acc >> bits) & 0xff);
    }
  }
  if (quad === 0 || (quad >= 2 && quad + pads >= 4)) return out;
  if (quad === 1) throw new PyNamed('Error', `Invalid base64-encoded string: number of data characters (${chars}) cannot be 1 more than a multiple of 4`);
  throw new PyNamed('Error', 'Incorrect padding');
}

/** The socket's bytes as imaplib's buffered file reads them: readline(limit) and read(size), each raw read waiting
 *  up to the socket's timeout. A plain socket pushes its bytes in; a TLS one is asked (`pull`, SSLSocket.recv) only
 *  when the buffer needs more, as BufferedReader asks its raw socket. */
export class Reader {
  private head = ''; // the bytes not read yet start at `at`; later chunks wait in `parts` until a line may be in them
  private at = 0;
  private scanned = 0; // head holds no "\n" before this
  private parts: string[] = [];
  private partsLen = 0;
  private newline = false; // a part holds "\n"
  private ended = false;
  private wake: (() => void) | null = null;
  private timedOut = false; // a timed-out socket file reads no more (Python's SocketIO)
  constructor(
    private timeoutMs: number,
    private pull?: (timeoutMs: number) => Promise<string>,
    private takeError?: () => Error | null, // a plain socket's reset, raised by the next raw read
  ) {}
  push(chunk: Uint8Array | string) {
    if (this.timedOut) return;
    const text = typeof chunk === 'string' ? chunk : Buffer.from(chunk).toString('latin1');
    this.parts.push(text);
    this.partsLen += text.length;
    this.newline ||= text.includes('\n');
    this.wake?.();
  }
  end() {
    this.ended = true;
    this.wake?.();
  }
  private have() {
    return this.head.length - this.at + this.partsLen;
  }
  private flatten() {
    if (!this.parts.length) return;
    this.scanned = Math.max(0, this.scanned - this.at);
    this.head = this.head.slice(this.at) + this.parts.join('');
    this.at = 0;
    this.parts = [];
    this.partsLen = 0;
    this.newline = false;
  }
  private take(end: number) {
    const got = this.head.slice(this.at, end);
    this.at = end;
    return got;
  }
  /** BufferedReader loses what it gathered for a read that fails; a timeout also ends the socket file's reading. */
  private fail(e: unknown): never {
    if (e instanceof TimeoutError) this.timedOut = true;
    this.head = '';
    this.at = this.scanned = 0;
    this.parts = [];
    this.partsLen = 0;
    this.newline = false;
    throw e;
  }
  /** One raw read: false when it found the end (a TLS socket's b''). */
  private async more(): Promise<boolean> {
    if (this.timedOut) throw new PyNamed('OSError', 'cannot read from timed out object');
    if (this.pull) {
      let chunk: string;
      try {
        chunk = await this.pull(this.timeoutMs);
      } catch (e) {
        this.fail(e);
      }
      if (!chunk) return false;
      this.push(chunk);
      return true;
    }
    const error = this.takeError?.();
    if (error) this.fail(error);
    if (this.ended) return false;
    try {
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => {
          this.wake = null;
          reject(new TimeoutError('timed out'));
        }, this.timeoutMs);
        this.wake = () => {
          clearTimeout(timer);
          this.wake = null;
          resolve();
        };
      });
    } catch (e) {
      this.fail(e);
    }
    return true;
  }
  /** At most `limit` bytes, up to and with the first "\n" (BufferedReader.readline(limit)). */
  async readline(limit: number): Promise<string> {
    for (;;) {
      const nl = this.head.indexOf('\n', Math.max(this.at, this.scanned));
      if (nl >= 0 && nl - this.at < limit) return this.take(nl + 1);
      if (nl < 0) this.scanned = this.head.length;
      if (this.head.length - this.at >= limit) return this.take(this.at + limit);
      if (this.parts.length && (this.newline || this.have() >= limit || this.ended)) {
        this.flatten();
        continue;
      }
      if (!(await this.more())) {
        this.flatten();
        return this.take(Math.min(this.head.length, this.at + limit));
      }
    }
  }
  /** `size` bytes, fewer only at the end of the stream. */
  async read(size: number): Promise<string> {
    while (this.have() < size && (await this.more()));
    this.flatten();
    return this.take(Math.min(this.head.length, this.at + size));
  }
}

type Transport = { send(bytes: Uint8Array): void; close(): void };

/** The idna codec's ASCII fast path, which socket.getaddrinfo and ssl apply to a host name. Non-ASCII names
 *  (nameprep, punycode) are not ported: the estimate's host is always imap.gmail.com. */
function idnaAscii(host: string): string {
  if (/[^\x00-\x7f]/.test(host)) throw new Error(`non-ASCII host names are not supported: ${host}`);
  const labels = host.split('.');
  let offset = 0;
  for (const [i, label] of labels.entries()) {
    if (i < labels.length - 1 && !label.length) {
      throw new PyNamed('UnicodeEncodeError', `'idna' codec can't encode character '\\x2e' in position ${offset}: label empty`);
    }
    if (label.length >= 64) {
      throw new PyNamed('UnicodeEncodeError', `'idna' codec can't encode characters in position ${offset}-${offset + label.length - 1}: label too long`);
    }
    offset += label.length + 1;
  }
  return host;
}
/** socket.create_connection((host, port), timeout) through node:net: each address getaddrinfo gives, in its order,
 *  with the whole timeout; the last error if none connects. A connect still pending at its timeout is dropped, as
 *  Python closes its socket. */
async function tcpConnect(host: string, port: number, timeoutMs: number): Promise<Socket> {
  let addresses: { address: string }[];
  try {
    addresses = await lookup(idnaAscii(host), { all: true, order: 'verbatim' });
  } catch (e) {
    throw connectError(e);
  }
  if (!addresses.length) throw new PyNamed('OSError', 'getaddrinfo returns an empty list');
  let last: unknown;
  for (const { address } of addresses) {
    try {
      return await connectTo(address, port, timeoutMs);
    } catch (e) {
      last = e;
    }
  }
  throw last;
}
function connectTo(address: string, port: number, timeoutMs: number): Promise<Socket> {
  return new Promise((resolve, reject) => {
    const sock = net.connect({ host: address, port });
    const timer = setTimeout(() => {
      sock.destroy();
      reject(new TimeoutError('timed out'));
    }, timeoutMs);
    sock.once('connect', () => {
      clearTimeout(timer);
      sock.removeAllListeners('error');
      sock.on('error', () => {}); // a reset is TcpReset's
      resolve(sock);
    });
    sock.once('error', (e) => {
      clearTimeout(timer);
      sock.destroy();
      reject(connectError(e));
    });
  });
}
/** What socket.create_connection raises for a connect error. */
function connectError(e: unknown): unknown {
  const said: Record<string, [string, string]> = {
    ENOTFOUND: ['gaierror', '[Errno -2] Name or service not known'],
    EAI_AGAIN: ['gaierror', '[Errno -3] Temporary failure in name resolution'],
    ECONNREFUSED: ['ConnectionRefusedError', '[Errno 111] Connection refused'],
    ECONNRESET: ['ConnectionResetError', '[Errno 104] Connection reset by peer'],
    ENETUNREACH: ['OSError', '[Errno 101] Network is unreachable'],
    EHOSTUNREACH: ['OSError', '[Errno 113] No route to host'],
    ETIMEDOUT: ['TimeoutError', 'timed out'],
  };
  const hit = said[(e as { code?: string }).code ?? ''];
  return hit ? new PyNamed(...hit) : e;
}

export class IMAP4 {
  state = 'LOGOUT';
  private literal: string | ((cont: string) => string) | null = null;
  private tagged = new Map<string, [string, (Row | null)[]] | null>();
  untagged = new Map<string, (Row | null)[]>();
  private continuation = '';
  private readonly = false;
  private tagnum = 0;
  private tagpre = int2ap(4096 + Math.floor(Math.random() * (65535 - 4096 + 1)));
  capabilities: string[] = [];
  welcome = '';

  private constructor(private sock: Transport, private reader: Reader) {}

  /** imaplib.IMAP4(host, port, timeout) or IMAP4_SSL (tls, ssl.create_default_context()): the welcome and
   *  CAPABILITY read, as imaplib does. */
  static async open(host: string, port: number, opts: { tls: boolean; timeoutMs?: number }): Promise<IMAP4> {
    const timeoutMs = opts.timeoutMs ?? 30_000;
    const sock = await tcpConnect(host, port, timeoutMs);
    let reader: Reader, transport: Transport;
    if (opts.tls) {
      const tls = await PySslSocket.wrap(sock, host, timeoutMs); // closes the socket when it fails
      reader = new Reader(timeoutMs, (ms) => tls.recv(8192, ms));
      transport = { send: (b) => tls.sendall(b), close: () => tls.close() };
    } else {
      const plain = new Reader(timeoutMs, undefined, () => reset.take(false));
      const reset = new TcpReset(sock, () => plain.end());
      sock.on('data', (chunk: Buffer) => plain.push(chunk));
      sock.on('end', () => plain.end());
      sock.on('close', () => plain.end());
      reader = plain;
      transport = {
        send: (b) => {
          const e = reset.take(true);
          if (e) throw e;
          if (!sock.destroyed) sock.write(b);
        },
        close: () => sock.end(() => sock.destroy()),
      };
    }
    const conn = new IMAP4(transport, reader);
    try {
      await conn.connect();
    } catch (e) {
      conn.shutdown();
      throw e;
    }
    return conn;
  }

  private async connect() {
    const welcome = await this.getResponse();
    this.welcome = welcome ?? '';
    if (this.untagged.has('PREAUTH')) this.state = 'AUTH';
    else if (this.untagged.has('OK')) this.state = 'NONAUTH';
    else throw new ImapError(welcome === null ? 'None' : pyBytesRepr(welcome));
    const [, dat] = await this.capability();
    if (dat.length === 1 && dat[0] === null) throw new ImapError('no CAPABILITY response from server');
    const last = dat[dat.length - 1]!;
    if (typeof last !== 'string') throw new PyNamed('TypeError', 'decoding to str: need a bytes-like object, tuple found');
    this.capabilities = asciiDecode(last).toUpperCase().split(/[ \t\n\r\x0b\x0c\x1c-\x1f\x85\xa0]+/).filter(Boolean);
    if (!['IMAP4REV1', 'IMAP4'].some((v) => this.capabilities.includes(v))) throw new ImapError('server not IMAP4 compliant');
  }

  shutdown() {
    this.sock.close();
  }

  // ---- commands
  capability(): Promise<Reply> {
    return this.simpleCommand('CAPABILITY').then(([typ, dat]) => this.untaggedResponse(typ, dat, 'CAPABILITY'));
  }
  async login(user: string, password: string): Promise<Reply> {
    const [typ, dat] = await this.simpleCommand('LOGIN', user, quote(password));
    if (typ !== 'OK') throw new ImapError(rowRepr(dat[dat.length - 1]!));
    this.state = 'AUTH';
    return [typ, dat];
  }
  /** authenticate(mechanism, authobject): authobject gets each challenge decoded and returns the answer (bytes). */
  async authenticate(mechanism: string, authobject: (challenge: string) => string | null): Promise<Reply> {
    this.literal = (cont: string) => {
      const answer = authobject(cont ? a2bBase64(cont) : '');
      return answer === null ? '*' : Buffer.from(answer, 'latin1').toString('base64');
    };
    const [typ, dat] = await this.simpleCommand('AUTHENTICATE', mechanism.toUpperCase());
    if (typ !== 'OK') {
      const last = dat[dat.length - 1];
      if (typeof last !== 'string') throw new PyNamed('AttributeError', `'${last === null ? 'NoneType' : 'tuple'}' object has no attribute 'decode'`);
      throw new ImapError(utf8Replace(last));
    }
    this.state = 'AUTH';
    return [typ, dat];
  }
  list(directory = '""', pattern = '*'): Promise<Reply> {
    return this.simpleCommand('LIST', directory, pattern).then(([typ, dat]) => this.untaggedResponse(typ, dat, 'LIST'));
  }
  async select(mailbox = 'INBOX', readonly = false): Promise<Reply> {
    this.untagged = new Map();
    this.readonly = readonly;
    const [typ, dat] = await this.simpleCommand(readonly ? 'EXAMINE' : 'SELECT', mailbox);
    if (typ !== 'OK') {
      this.state = 'AUTH';
      return [typ, dat];
    }
    this.state = 'SELECTED';
    if (this.untagged.has('READ-ONLY') && !readonly) throw new ImapReadonly(`${mailbox} is not writable`);
    return [typ, this.untagged.get('EXISTS') ?? [null]];
  }
  async uid(command: string, ...args: string[]): Promise<Reply> {
    command = command.toUpperCase();
    if (!(command in COMMANDS)) throw new ImapError(`Unknown IMAP4 UID command: ${command}`);
    if (!COMMANDS[command]!.includes(this.state)) {
      throw new ImapError(`command ${command} illegal in state ${this.state}, only allowed in states ${COMMANDS[command]!.join(', ')}`);
    }
    const [typ, dat] = await this.simpleCommand('UID', command, ...args);
    return this.untaggedResponse(typ, dat, ['SEARCH', 'SORT', 'THREAD'].includes(command) ? command : 'FETCH');
  }
  async logout(): Promise<Reply> {
    this.state = 'LOGOUT';
    try {
      return await this.simpleCommand('LOGOUT');
    } finally {
      this.shutdown(); // imaplib leaves the socket to the exiting process when LOGOUT fails
    }
  }

  // ---- imaplib's private methods
  private appendUntagged(typ: string, dat: Row | null) {
    const list = this.untagged.get(typ);
    if (list) list.push(dat ?? '');
    else this.untagged.set(typ, [dat ?? '']);
  }
  private checkBye() {
    const bye = this.untagged.get('BYE');
    if (bye?.length) {
      const last = bye[bye.length - 1]!;
      if (typeof last !== 'string') throw new PyNamed('AttributeError', "'tuple' object has no attribute 'decode'");
      throw new ImapAbort(last.replace(/[\x80-\xff]/g, '�'));
    }
  }
  private async command(name: string, ...args: string[]): Promise<string> {
    if (!COMMANDS[name]!.includes(this.state)) {
      this.literal = null;
      throw new ImapError(`command ${name} illegal in state ${this.state}, only allowed in states ${COMMANDS[name]!.join(', ')}`);
    }
    for (const typ of ['OK', 'NO', 'BAD']) this.untagged.delete(typ);
    if (this.untagged.has('READ-ONLY') && !this.readonly) throw new ImapReadonly('mailbox status changed to READ-ONLY');
    const tag = `${this.tagpre}${this.tagnum++}`;
    this.tagged.set(tag, null);
    let data = `${tag} ${name}`;
    for (const arg of args) data += ` ${ascii(arg)}`;
    const literal = this.literal;
    this.literal = null;
    if (typeof literal === 'string') data += ` {${literal.length}}`;
    this.send(`${data}\r\n`);
    if (literal === null) return tag;
    for (;;) {
      // the continuation, unless the command ends first (BAD/NO)
      while (await this.getResponse()) if (this.tagged.get(tag)) return tag;
      const out = typeof literal === 'function' ? literal(this.continuation) : literal;
      this.send(out);
      this.send('\r\n');
      if (typeof literal !== 'function') break;
    }
    return tag;
  }
  private async commandComplete(name: string, tag: string): Promise<[string, (Row | null)[]]> {
    const logout = name === 'LOGOUT';
    if (!logout) this.checkBye();
    let reply: [string, (Row | null)[]];
    try {
      reply = await this.getTaggedResponse(tag, logout);
    } catch (e) {
      if (e instanceof ImapAbort) throw new ImapAbort(`command: ${name} => ${e.message}`);
      if (e instanceof ImapError) throw new ImapError(`command: ${name} => ${e.message}`);
      throw e;
    }
    if (!logout) this.checkBye();
    if (reply[0] === 'BAD') throw new ImapError(`${name} command error: ${reply[0]} [${reply[1].map(rowRepr).join(', ')}]`);
    return reply;
  }
  /** One response line (with its literals) stored; null for a continuation. */
  private async getResponse(): Promise<string | null> {
    const resp = await this.getLine();
    let typ: string, dat: string;
    const tagged = new RegExp(`^(${this.tagpre}[0-9]+) ([A-Z]+) ([^\\n]*)`).exec(resp);
    if (tagged) {
      if (!this.tagged.has(tagged[1]!)) throw new ImapAbort(`unexpected tagged response: ${pyBytesRepr(resp)}`);
      [typ, dat] = [tagged[2]!, tagged[3]!];
      this.tagged.set(tagged[1]!, [typ, [dat]]);
    } else {
      const plain = UNTAGGED_RESPONSE.exec(resp);
      const status = plain ? null : UNTAGGED_STATUS.exec(resp);
      if (plain) [typ, dat] = [plain[1]!, plain[2] ?? ''];
      else if (status) [typ, dat] = [status[2]!, status[3] ? `${status[1]} ${status[3]}` : status[1]!];
      else {
        const cont = CONTINUATION.exec(resp);
        if (cont) {
          this.continuation = cont[1] ?? '';
          return null;
        }
        throw new ImapAbort(`unexpected response: ${pyBytesRepr(resp)}`);
      }
      for (let lit = LITERAL.exec(dat); lit; lit = LITERAL.exec(dat)) {
        const size = pyIntDigits(lit[1]!); // int(): ValueError past 4300 digits
        const data = await this.reader.read(size > BigInt(Number.MAX_SAFE_INTEGER) ? Number.MAX_SAFE_INTEGER : Number(size));
        this.appendUntagged(typ, [dat, data]);
        dat = await this.getLine();
      }
      this.appendUntagged(typ, dat);
    }
    const code = ['OK', 'NO', 'BAD'].includes(typ) ? RESPONSE_CODE.exec(dat) : null;
    if (code) this.appendUntagged(code[1]!, code[2] ?? null);
    return resp;
  }
  private async getTaggedResponse(tag: string, expectBye = false): Promise<[string, (Row | null)[]]> {
    for (;;) {
      const result = this.tagged.get(tag);
      if (result) {
        this.tagged.delete(tag);
        return result;
      }
      if (expectBye) {
        const bye = this.untagged.get('BYE');
        if (bye) {
          this.untagged.delete('BYE');
          return ['BYE', bye];
        }
      }
      this.checkBye();
      await this.getResponse();
    }
  }
  private async getLine(): Promise<string> {
    const line = await this.reader.readline(MAXLINE + 1);
    if (line.length > MAXLINE) throw new ImapError(`got more than ${MAXLINE} bytes`);
    if (!line) throw new ImapAbort('socket error: EOF');
    if (!line.endsWith('\r\n')) throw new ImapAbort(`socket error: unterminated line: ${pyBytesRepr(line)}`);
    return line.slice(0, -2);
  }
  private simpleCommand(name: string, ...args: string[]) {
    return this.command(name, ...args).then((tag) => this.commandComplete(name, tag));
  }
  private untaggedResponse(typ: string, dat: (Row | null)[], name: string): Reply {
    if (typ === 'NO') return [typ, dat];
    const data = this.untagged.get(name);
    if (!data) return [typ, [null]];
    this.untagged.delete(name);
    return [typ, data];
  }
  /** sendall; an error of the socket is imaplib's „socket error: …“. */
  private send(data: string) {
    try {
      this.sock.send(Buffer.from(data, 'latin1'));
    } catch (e) {
      throw new ImapAbort(`socket error: ${(e as Error).message}`);
    }
  }
}

const quote = (arg: string) => `"${arg.replaceAll('\\', '\\\\').replaceAll('"', '\\"')}"`;
/** repr() of a row: b'…', or the tuple (b'…', b'…'). */
export const rowRepr = (r: Row | null): string => (r === null ? 'None' : typeof r === 'string' ? pyBytesRepr(r) : `(${pyBytesRepr(r[0])}, ${pyBytesRepr(r[1])})`);
