// A TCP socket as Python 3.13's socket module drives it with a timeout (socketmodule.c): the same libc calls on a
// non-blocking descriptor over bun:ffi, each wait a poll() for the same event, so connects, resets, ends and their
// errors come out where and as Python's do ("[Errno 104] Connection reset by peer", then EOF, then EPIPE).
//
//   const sock = await PySocket.createConnection('imap.gmail.com', 993, 30_000)   // socket.create_connection
//   await sock.sendall(bytes)   const chunk = await sock.recv(8192)               // '' at the end
//   sock.shutdown()             // imaplib's shutdown(): SHUT_RDWR, then close
//
// A wait polls without blocking and sleeps a millisecond between polls, so the process's other work (a test's
// server) goes on meanwhile.

import { dlopen, FFIType, read, toArrayBuffer, type Pointer } from 'bun:ffi';

const { ptr: P, i32, u32, i64, cstring } = FFIType;
const openLibc = () => dlopen('libc.so.6', {
  socket: { args: [i32, i32, i32], returns: i32 },
  connect: { args: [i32, P, u32], returns: i32 },
  getsockopt: { args: [i32, i32, i32, P, P], returns: i32 },
  poll: { args: [P, u32, i32], returns: i32 },
  recv: { args: [i32, P, u32, i32], returns: i64 },
  send: { args: [i32, P, u32, i32], returns: i64 },
  shutdown: { args: [i32, i32], returns: i32 },
  close: { args: [i32], returns: i32 },
  getaddrinfo: { args: [P, P, P, P], returns: i32 },
  freeaddrinfo: { args: [P], returns: FFIType.void },
  gai_strerror: { args: [i32], returns: cstring },
  strerror: { args: [i32], returns: cstring },
  __errno_location: { args: [], returns: P },
});
let libc_: ReturnType<typeof openLibc> | null = null;
let errnoAt: Pointer | null = null;
export const libc = () => (libc_ ??= openLibc()).symbols;
/** errno, read right after the call that failed. */
export const errno = () => read.i32((errnoAt ??= libc().__errno_location()!), 0);

const SOCK_STREAM = 1;
const SOCK_NONBLOCK = 0o4000;
const SOCK_CLOEXEC = 0o2000000;
const SOL_SOCKET = 1;
const SO_ERROR = 4;
const POLLIN = 1;
const POLLOUT = 4;
const POLLERR = 8;
const MSG_NOSIGNAL = 0x4000; // Python ignores SIGPIPE; the error is EPIPE either way
const SHUT_RDWR = 2;
const EINTR = 4;
const EAGAIN = 11;
const EINPROGRESS = 115;
const EISCONN = 106;
const ENOTCONN = 107;
const EAI_SYSTEM = -11;

/** An exception as Python names it (its class in `name`). */
export class PyError extends Error {
  constructor(name: string, message: string) {
    super(message);
    this.name = name;
  }
}
export class TimeoutError extends PyError {
  constructor(message: string) {
    super('TimeoutError', message);
  }
}
// PyErr_SetFromErrno: the OSError subclass Python raises for an errno (Objects/exceptions.c), strerror's text
const ERRNO_CLASS: Record<number, string> = {
  11: 'BlockingIOError', 114: 'BlockingIOError', 115: 'BlockingIOError', 10: 'ChildProcessError',
  32: 'BrokenPipeError', 108: 'BrokenPipeError', 103: 'ConnectionAbortedError', 111: 'ConnectionRefusedError',
  104: 'ConnectionResetError', 17: 'FileExistsError', 2: 'FileNotFoundError', 21: 'IsADirectoryError',
  20: 'NotADirectoryError', 4: 'InterruptedError', 13: 'PermissionError', 1: 'PermissionError',
  3: 'ProcessLookupError', 110: 'TimeoutError',
};
export function osError(code: number): PyError {
  return new PyError(ERRNO_CLASS[code] ?? 'OSError', `[Errno ${code}] ${libc().strerror(code)}`);
}

/** Until `fd` is ready for `events` (true) or `ms` pass (false): internal_select / PySSL_select. */
export async function waitFd(fd: number, events: number, ms: number): Promise<boolean> {
  const { poll } = libc();
  const pfd = new Int32Array(2);
  pfd[0] = fd;
  pfd[1] = events; // short events, short revents
  const deadline = performance.now() + ms;
  for (;;) {
    pfd[1] = events;
    const rc = poll(pfd, 1, 0);
    if (rc > 0) return true;
    if (rc < 0 && errno() !== EINTR) throw osError(errno());
    if (performance.now() >= deadline) return false;
    await Bun.sleep(1);
  }
}
export const POLL = { IN: POLLIN, OUT: POLLOUT } as const;

export class PySocket {
  private closed = false;
  private constructor(readonly fd: number, readonly timeoutMs: number) {}

  /** socket.create_connection((host, port), timeout): each address getaddrinfo(host, port, 0, SOCK_STREAM) gives,
   *  in its order, with the whole timeout; the last error if none connects. `host` must be what the idna codec made
   *  of the name (ASCII); null is Python's None (imaplib's ''). */
  static async createConnection(host: string | null, port: number, timeoutMs: number): Promise<PySocket> {
    const addresses = getaddrinfo(host, port);
    if (!addresses.length) throw new PyError('OSError', 'getaddrinfo returns an empty list');
    let last: unknown;
    for (const a of addresses) {
      const fd = libc().socket(a.family, a.socktype | SOCK_NONBLOCK | SOCK_CLOEXEC, a.protocol);
      if (fd < 0) {
        last = osError(errno());
        continue;
      }
      const sock = new PySocket(fd, timeoutMs);
      try {
        settimeout(timeoutMs);
      } catch (e) {
        sock.close();
        throw e; // not an OSError: create_connection lets it through
      }
      try {
        await sock.connect(a.addr);
        return sock;
      } catch (e) {
        last = e;
        sock.close();
      }
    }
    throw last;
  }

  /** sock.connect(sa) with a timeout (internal_connect, sock_connect_impl). */
  private async connect(addr: Uint8Array) {
    const c = libc();
    if (c.connect(this.fd, addr, addr.length) === 0) return;
    const err = errno();
    if (err !== EINPROGRESS && err !== EINTR) throw osError(err);
    for (;;) {
      if (!(await waitFd(this.fd, POLLOUT | POLLERR, this.timeoutMs))) throw new TimeoutError('timed out');
      const value = new Int32Array(1);
      const size = new Uint32Array([4]);
      if (c.getsockopt(this.fd, SOL_SOCKET, SO_ERROR, value, size) !== 0) throw osError(errno());
      const code = value[0]!;
      if (code === 0 || code === EISCONN) return;
      if (code === EAGAIN) continue;
      throw osError(code);
    }
  }

  /** sock.recv(n): poll for reading within the timeout, then recv; '' at the end. */
  async recv(n: number): Promise<string> {
    const c = libc();
    const buf = new Uint8Array(n);
    const deadline = performance.now() + this.timeoutMs;
    for (;;) {
      this.checkOpen();
      const left = deadline - performance.now();
      if (left < 0 || !(await waitFd(this.fd, POLLIN, left))) throw new TimeoutError('timed out');
      const got = Number(c.recv(this.fd, buf, n, 0));
      if (got >= 0) return Buffer.from(buf.buffer, 0, got).toString('latin1');
      const err = errno();
      if (err !== EAGAIN && err !== EINTR) throw osError(err);
    }
  }

  /** sock.sendall(data) (sock_sendall): send() until all went, each wait within what is left of the timeout. */
  async sendall(data: Uint8Array) {
    const c = libc();
    const deadline = performance.now() + this.timeoutMs;
    let at = 0;
    do {
      this.checkOpen();
      const left = deadline - performance.now();
      if (left <= 0 || !(await waitFd(this.fd, POLLOUT, left))) throw new TimeoutError('timed out');
      const sent = Number(c.send(this.fd, data.subarray(at), data.length - at, MSG_NOSIGNAL));
      if (sent >= 0) {
        at += sent;
        continue;
      }
      const err = errno();
      if (err !== EAGAIN && err !== EINTR) throw osError(err);
    } while (at < data.length);
  }

  /** imaplib.shutdown(): shutdown(SHUT_RDWR), its ENOTCONN ignored (the server may have closed), then close. */
  shutdown() {
    if (this.closed) return;
    try {
      if (libc().shutdown(this.fd, SHUT_RDWR) !== 0 && errno() !== ENOTCONN) throw osError(errno());
    } finally {
      this.close();
    }
  }
  close() {
    if (this.closed) return;
    this.closed = true;
    libc().close(this.fd);
  }
  get isClosed() {
    return this.closed;
  }
  private checkOpen() {
    if (this.closed) throw osError(9); // a closed socket's fd is -1: EBADF
  }
}

/** sock.settimeout(ms / 1000)'s refusals (socket_parse_timeout, pytime_from_double: nanoseconds rounded away from
 *  zero must fit PyTime_t). */
function settimeout(ms: number) {
  if (Number.isNaN(ms)) throw new PyError('ValueError', 'Invalid value NaN (not a number)');
  const x = (ms / 1000) * 1e9;
  const ns = x >= 0 ? Math.ceil(x) : Math.floor(x);
  if (!(-9223372036854775808 <= ns && ns < 9223372036854775808)) {
    throw new PyError('OverflowError', 'timestamp out of range for platform time_t');
  }
  if (ns < 0) throw new PyError('ValueError', 'Timeout value out of range');
}

type Address = { family: number; socktype: number; protocol: number; addr: Uint8Array };
/** socket.getaddrinfo(host, port, 0, SOCK_STREAM): the addresses in libc's order, or Python's gaierror. */
function getaddrinfo(host: string | null, port: number): Address[] {
  const c = libc();
  const hints = new Uint8Array(48); // struct addrinfo: flags, family, socktype, protocol, addrlen, addr, canonname, next
  new DataView(hints.buffer).setInt32(8, SOCK_STREAM, true);
  const out = new BigUint64Array(1);
  const node = host === null ? null : Buffer.from(`${host}\0`, 'latin1');
  const rc = c.getaddrinfo(node, Buffer.from(`${port}\0`, 'latin1'), hints, out);
  if (rc !== 0) {
    if (rc === EAI_SYSTEM) throw osError(errno());
    throw new PyError('gaierror', `[Errno ${rc}] ${c.gai_strerror(rc)}`);
  }
  const list: Address[] = [];
  const first = Number(out[0]) as Pointer;
  for (let ai = first; ai; ai = read.ptr(ai, 40) as Pointer) {
    const len = read.u32(ai, 16);
    const sa = read.ptr(ai, 24) as Pointer;
    list.push({
      family: read.i32(ai, 4),
      socktype: read.i32(ai, 8),
      protocol: read.i32(ai, 12),
      addr: new Uint8Array(toArrayBuffer(sa, 0, len).slice(0)),
    });
  }
  c.freeaddrinfo(first);
  return list;
}
