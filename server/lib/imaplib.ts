// Python 3.13's imaplib.IMAP4 / IMAP4_SSL, ported for the commands the Gmail estimate sends (CAPABILITY, LOGIN,
// AUTHENTICATE, LIST, EXAMINE/SELECT, UID FETCH, LOGOUT), so a server's bytes give the same rows and the same errors
// as estimate.py saw them: lines read with its 1,000,000-byte limit, literals, response codes, BYE, tags.
//
//   const conn = await IMAP4.open(host, port, { tls: true });   await conn.login(user, password)
//   const [typ, rows] = await conn.uid('FETCH', '1:*', '(RFC822.SIZE INTERNALDATE)')   await conn.logout()
//
// Bytes are latin1 strings (one character per byte). A row is a line, or [line, literal] when the line ended in one.

import { pyBytesRepr, pyIntDigits } from './py.ts';

export class ImapError extends Error {
  override name = 'error';
}
export class ImapAbort extends ImapError {
  override name = 'abort';
}
export class ImapReadonly extends ImapAbort {
  override name = 'readonly';
}
class TimeoutError extends Error {
  override name = 'TimeoutError';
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

/** The socket's bytes as imaplib's buffered file reads them: readline(limit) and read(size), each waiting up to
 *  the socket's timeout. */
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
  constructor(private timeoutMs: number, private tls: boolean) {}
  push(chunk: Uint8Array) {
    if (this.timedOut) return;
    const text = Buffer.from(chunk).toString('latin1');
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
  private more(): Promise<void> {
    if (this.timedOut) return Promise.reject(new PyNamed('OSError', 'cannot read from timed out object'));
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.wake = null;
        // BufferedReader loses what it had gathered for the read that timed out, and the socket reads no more
        this.timedOut = true;
        this.head = '';
        this.at = this.scanned = 0;
        this.parts = [];
        this.partsLen = 0;
        reject(new TimeoutError(this.tls ? 'The read operation timed out' : 'timed out'));
      }, this.timeoutMs);
      this.wake = () => {
        clearTimeout(timer);
        this.wake = null;
        resolve();
      };
    });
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
      if (this.ended) return this.take(this.head.length);
      await this.more();
    }
  }
  /** `size` bytes, fewer only at the end of the stream. */
  async read(size: number): Promise<string> {
    while (this.have() < size && !this.ended) await this.more();
    this.flatten();
    return this.take(Math.min(this.head.length, this.at + size));
  }
}

type Socket = { write(data: string | Uint8Array): number; end(): void };

/** `p`, or `fail()` once `ms` pass first. */
function within<T>(p: Promise<T>, ms: number, fail: () => Error): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([p, new Promise<never>((_, reject) => { timer = setTimeout(() => reject(fail()), ms); })]).finally(() => clearTimeout(timer));
}
/** What socket.create_connection raises for Bun's connect error. Bun reports an unreachable network as ECONNREFUSED. */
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
// OpenSSL's X509_verify_cert_error_string for the verify errors Bun names
const VERIFY: Record<string, string> = {
  DEPTH_ZERO_SELF_SIGNED_CERT: 'self-signed certificate',
  SELF_SIGNED_CERT_IN_CHAIN: 'self-signed certificate in certificate chain',
  UNABLE_TO_GET_ISSUER_CERT: 'unable to get issuer certificate',
  UNABLE_TO_GET_ISSUER_CERT_LOCALLY: 'unable to get local issuer certificate',
  UNABLE_TO_VERIFY_LEAF_SIGNATURE: 'unable to verify the first certificate',
  CERT_HAS_EXPIRED: 'certificate has expired',
  CERT_NOT_YET_VALID: 'certificate is not yet valid',
  CERT_REVOKED: 'certificate revoked',
  CERT_UNTRUSTED: 'certificate not trusted',
  CERT_REJECTED: 'certificate rejected',
  CERT_SIGNATURE_FAILURE: 'certificate signature failure',
};
/** What IMAP4_SSL's handshake raises (ssl.create_default_context, Python 3.13 on Debian: `_ssl.c:1029`). */
function tlsError(e: unknown, host: string): unknown {
  if (e instanceof TimeoutError) return e;
  const { code = '', message = '' } = e as { code?: string; message?: string };
  const failed = (why: string) => new PyNamed('SSLCertVerificationError', `[SSL: CERTIFICATE_VERIFY_FAILED] certificate verify failed: ${why} (_ssl.c:1029)`);
  if (code in VERIFY) return failed(VERIFY[code]!);
  if (code === 'ERR_TLS_CERT_ALTNAME_INVALID') {
    return failed(/^[0-9.]+$|:/.test(host) ? `IP address mismatch, certificate is not valid for '${host}'.` : `Hostname mismatch, certificate is not valid for '${host}'.`);
  }
  const reason = /SSL routines:[^:]*:([A-Z0-9_]+)/.exec(message)?.[1];
  if (reason) return new PyNamed('SSLError', `[SSL: ${reason}] ${reason.toLowerCase().replaceAll('_', ' ')} (_ssl.c:1029)`);
  if (code === 'ECONNRESET') return new PyNamed('SSLEOFError', '[SSL: UNEXPECTED_EOF_WHILE_READING] EOF occurred in violation of protocol (_ssl.c:1029)');
  return e;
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

  private constructor(private sock: Socket, private reader: Reader) {}

  /** imaplib.IMAP4(host, port, timeout) or IMAP4_SSL (tls): the welcome and CAPABILITY read, as imaplib does. */
  static async open(host: string, port: number, opts: { tls: boolean; timeoutMs?: number }): Promise<IMAP4> {
    const timeoutMs = opts.timeoutMs ?? 30_000;
    const reader = new Reader(timeoutMs, opts.tls);
    const shake = Promise.withResolvers<void>();
    let conn: IMAP4 | null = null;
    // socket.create_connection(timeout), then for IMAP4_SSL the handshake with the same timeout
    const connecting = Bun.connect({
      hostname: host, port, tls: opts.tls ? { serverName: host } : false,
      socket: {
        data: (_s, chunk) => reader.push(chunk),
        drain: () => conn?.drain(),
        handshake: (_s, ok, err) => (ok ? shake.resolve() : shake.reject(err)),
        close: () => {
          reader.end();
          shake.reject(Object.assign(new Error('closed'), { code: 'ECONNRESET' }));
        },
        end: () => reader.end(),
        error: () => reader.end(),
      },
    });
    shake.promise.catch(() => {});
    let sock: Socket;
    try {
      sock = await within(connecting, timeoutMs, () => new TimeoutError('timed out'));
    } catch (e) {
      connecting.then((s) => s.end(), () => {});
      throw connectError(e);
    }
    if (opts.tls) {
      try {
        await within(shake.promise, timeoutMs, () => new TimeoutError('_ssl.c:1012: The handshake operation timed out'));
      } catch (e) {
        sock.end();
        throw tlsError(e, host);
      }
    }
    conn = new IMAP4(sock, reader);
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
    this.sock.end();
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
  private unsent: Buffer | null = null;
  /** sendall: what the socket did not take goes out when it drains, in order. */
  private send(data: string) {
    const bytes = Buffer.from(data, 'latin1');
    if (this.unsent) this.unsent = Buffer.concat([this.unsent, bytes]);
    else this.write(bytes);
  }
  drain() {
    const rest = this.unsent;
    this.unsent = null;
    if (rest) this.write(rest);
  }
  private write(bytes: Buffer) {
    const n = this.sock.write(bytes);
    if (n >= 0 && n < bytes.length) this.unsent = bytes.subarray(n); // a closed socket (-1) answers EOF to the next read
  }

}

const quote = (arg: string) => `"${arg.replaceAll('\\', '\\\\').replaceAll('"', '\\"')}"`;
/** repr() of a row: b'…', or the tuple (b'…', b'…'). */
export const rowRepr = (r: Row | null): string => (r === null ? 'None' : typeof r === 'string' ? pyBytesRepr(r) : `(${pyBytesRepr(r[0])}, ${pyBytesRepr(r[1])})`);
