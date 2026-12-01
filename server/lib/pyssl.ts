// TLS as Python 3.13's ssl module does it for `ssl.create_default_context().wrap_socket(sock, server_hostname=host)`:
// the same system libssl (Debian's python3.13 links /lib/x86_64-linux-gnu/libssl.so.3) over bun:ffi, set up as
// _ssl.c sets up its context and socket, so a server's certificate, alerts and bytes give the same results and the
// same error texts („[SSL: CERTIFICATE_VERIFY_FAILED] certificate verify failed: … (_ssl.c:1029)“).
//
//   const tls = await PySslSocket.wrap(tcp, 'imap.gmail.com', 30_000)   // tcp: a connected node:net Socket
//   tls.sendall(bytes)   const chunk = await tls.recv(8192, 30_000)      // '' at the end, as SSLSocket.recv
//
// The socket's bytes go through memory BIOs, as in Python's SSLObject; libssl is called only when Python would call
// it (a read only when imaplib reads), so an alert or a close shows up at the same call.

import { dlopen, FFIType, type Pointer } from 'bun:ffi';
import type { Socket } from 'node:net';
import { LIBS, REASONS } from './ssl-names.ts';

const { ptr: P, i32, i64, u64, u32, void: V, cstring } = FFIType;
const openLibssl = () => dlopen('libssl.so.3', {
  TLS_client_method: { args: [], returns: P },
  SSL_CTX_new: { args: [P], returns: P },
  SSL_CTX_free: { args: [P], returns: V },
  SSL_CTX_clear_options: { args: [P, u64], returns: u64 },
  SSL_CTX_set_options: { args: [P, u64], returns: u64 },
  SSL_CTX_get_options: { args: [P], returns: u64 },
  SSL_CTX_get_ciphers: { args: [P], returns: P },
  SSL_CTX_set_verify: { args: [P, i32, P], returns: V },
  SSL_CTX_set_default_verify_paths: { args: [P], returns: i32 },
  SSL_CTX_set_post_handshake_auth: { args: [P, i32], returns: V },
  SSL_CTX_get0_param: { args: [P], returns: P },
  SSL_new: { args: [P], returns: P },
  SSL_free: { args: [P], returns: V },
  SSL_ctrl: { args: [P, i32, i64, P], returns: i64 },
  SSL_get0_param: { args: [P], returns: P },
  SSL_set_bio: { args: [P, P, P], returns: V },
  SSL_set_connect_state: { args: [P], returns: V },
  SSL_do_handshake: { args: [P], returns: i32 },
  SSL_read_ex: { args: [P, P, u64, P], returns: i32 },
  SSL_write_ex: { args: [P, P, u64, P], returns: i32 },
  SSL_get_error: { args: [P, i32], returns: i32 },
  SSL_get_verify_result: { args: [P], returns: i64 },
  SSL_get_shutdown: { args: [P], returns: i32 },
});
const openLibcrypto = () => dlopen('libcrypto.so.3', {
  BIO_s_mem: { args: [], returns: P },
  BIO_new: { args: [P], returns: P },
  BIO_write: { args: [P, P, i32], returns: i32 },
  BIO_read: { args: [P, P, i32], returns: i32 },
  BIO_ctrl: { args: [P, i32, i64, P], returns: i64 },
  ERR_peek_last_error: { args: [], returns: u64 },
  OPENSSL_sk_num: { args: [P], returns: i32 },
  ERR_reason_error_string: { args: [u64], returns: cstring },
  ERR_clear_error: { args: [], returns: V },
  X509_VERIFY_PARAM_set_flags: { args: [P, u64], returns: i32 },
  X509_VERIFY_PARAM_get_flags: { args: [P], returns: u64 },
  X509_VERIFY_PARAM_set_hostflags: { args: [P, u32], returns: V },
  X509_VERIFY_PARAM_set1_host: { args: [P, P, u64], returns: i32 },
  X509_VERIFY_PARAM_set1_ip_asc: { args: [P, P], returns: i32 },
  X509_verify_cert_error_string: { args: [i64], returns: cstring },
  a2i_IPADDRESS: { args: [P], returns: P },
  ASN1_OCTET_STRING_free: { args: [P], returns: V },
});

// opened on first use, so importing this costs nothing where TLS is never used
let ssl_: ReturnType<typeof openLibssl> | null = null;
let crypto_: ReturnType<typeof openLibcrypto> | null = null;
const libs = () => {
  ssl_ ??= openLibssl();
  crypto_ ??= openLibcrypto();
  return { libssl: ssl_.symbols, libcrypto: crypto_.symbols };
};

// What SSLContext(PROTOCOL_TLS_CLIENT) of Debian's python3.13 (3.13.5) and create_default_context() do to the context
// OpenSSL made (with the system's openssl.cnf): options set (SSL_OP_ALL without DONT_INSERT_EMPTY_FRAGMENTS,
// NO_SSLv3, NO_COMPRESSION, CIPHER_SERVER_PREFERENCE) and cleared (LEGACY_SERVER_CONNECT), verify flags added
// (TRUSTED_FIRST, then PARTIAL_CHAIN and X509_STRICT). Ciphers and the minimum version stay OpenSSL's (Debian builds
// Python with --with-ssl-default-suites=openssl), and post_handshake_auth is off. Without openssl.cnf changes this
// gives ctx.options 0x82520050 and ctx.verify_flags 0x88020.
const PY_SET_OPTIONS = 0x82420054n;
const PY_CLEAR_OPTIONS = 0x4n;
const X509_V_FLAG_TRUSTED_FIRST = 0x8000n;
const X509_V_FLAG_PARTIAL_CHAIN_STRICT = 0x80020n;
const X509_CHECK_FLAG_NO_PARTIAL_WILDCARDS = 0x4;
const SSL_VERIFY_PEER = 1;
const SSL_CTRL_MODE = 33;
const SSL_CTRL_SET_TLSEXT_HOSTNAME = 55;
const SSL_MODE_ACCEPT_MOVING_WRITE_BUFFER = 0x2;
const SSL_MODE_AUTO_RETRY = 0x4;
const BIO_CTRL_PENDING = 10;
const BIO_C_SET_BUF_MEM_EOF_RETURN = 130;
const SSL_RECEIVED_SHUTDOWN = 2;
const E = { NONE: 0, SSL: 1, WANT_READ: 2, WANT_WRITE: 3, SYSCALL: 5, ZERO_RETURN: 6 } as const;
const ERR_LIB_SSL = 20;
const ERR_LIB_SYS = 2;
const SSL_R_CERTIFICATE_VERIFY_FAILED = 134;
const SSL_R_UNEXPECTED_EOF_WHILE_READING = 294;
const X509_V_ERR_HOSTNAME_MISMATCH = 62;
const X509_V_ERR_IP_ADDRESS_MISMATCH = 64;
// the lines of Debian's _ssl.c (3.13.5) that raise, as its messages carry them
const LINE = { handshake: 1029, write: 2495, read: 2650 };

const cstr = (s: string) => Buffer.from(`${s}\0`, 'latin1');
const errLib = (e: bigint) => (e & 0x80000000n ? ERR_LIB_SYS : Number((e >> 23n) & 0xffn));
const errReason = (e: bigint) => Number(e & 0x80000000n ? e & 0x7fffffffn : e & 0x7fffffn);
const reasonNames = new Map<number, Map<number, string>>();
function reasonName(lib: number, reason: number): string | undefined {
  let names = reasonNames.get(lib);
  if (!names) {
    const words = (REASONS[lib] ?? '').split(' ');
    names = new Map();
    for (let i = 0; i + 1 < words.length; i += 2) names.set(Number(words[i]), words[i + 1]!);
    reasonNames.set(lib, names);
  }
  return names.get(reason);
}

/** An exception of Python's ssl module: `name` is its class (SSLError, SSLCertVerificationError, SSLEOFError,
 *  SSLZeroReturnError), `eof` is `args[0] == SSL_ERROR_EOF`, which SSLSocket.recv turns into b''. */
export class SslError extends Error {
  constructor(name: string, message: string, readonly eof = false) {
    super(message);
    this.name = name;
  }
}
export class TimeoutError extends Error {
  override name = 'TimeoutError';
}

let context: Pointer | null = null;
/** SSLContext(PROTOCOL_TLS_CLIENT) as create_default_context() leaves it, once per process. */
function defaultContext(): Pointer {
  if (context) return context;
  const { libssl, libcrypto } = libs();
  const ctx = libssl.SSL_CTX_new(libssl.TLS_client_method());
  if (!ctx) throw new Error('libssl: SSL_CTX_new failed');
  libssl.SSL_CTX_set_verify(ctx, SSL_VERIFY_PEER, null);
  libssl.SSL_CTX_set_options(ctx, PY_SET_OPTIONS);
  libssl.SSL_CTX_clear_options(ctx, PY_CLEAR_OPTIONS);
  libssl.SSL_CTX_set_post_handshake_auth(ctx, 0);
  const param = libssl.SSL_CTX_get0_param(ctx);
  libcrypto.X509_VERIFY_PARAM_set_flags(param, X509_V_FLAG_TRUSTED_FIRST);
  libcrypto.X509_VERIFY_PARAM_set_hostflags(param, X509_CHECK_FLAG_NO_PARTIAL_WILDCARDS);
  libcrypto.X509_VERIFY_PARAM_set_flags(param, X509_V_FLAG_PARTIAL_CHAIN_STRICT);
  libssl.SSL_CTX_set_default_verify_paths(ctx); // load_default_certs: SSL_CERT_FILE / SSL_CERT_DIR or the system store
  libcrypto.ERR_clear_error();
  context = ctx;
  return ctx;
}
/** The context's settings (ctx.options, ctx.verify_flags, len(ctx.get_ciphers())), to compare with Python's. */
export function contextSettings() {
  const { libssl, libcrypto } = libs();
  const ctx = defaultContext();
  return {
    options: BigInt(libssl.SSL_CTX_get_options(ctx)),
    verifyFlags: BigInt(libcrypto.X509_VERIFY_PARAM_get_flags(libssl.SSL_CTX_get0_param(ctx))),
    ciphers: libcrypto.OPENSSL_sk_num(libssl.SSL_CTX_get_ciphers(ctx)),
  };
}

/** A TCP reset as a Linux socket reports it: the next read or write raises ECONNRESET once, then reads find the
 *  end and writes EPIPE. */
export class TcpReset {
  private state: 0 | 1 | 2 = 0;
  constructor(sock: Socket, onReset: () => void) {
    sock.on('error', (e: Error & { code?: string }) => {
      if (e.code !== 'ECONNRESET' || this.state) return;
      this.state = 1;
      onReset();
    });
  }
  get pending() {
    return this.state === 1;
  }
  take(write: boolean): Error | null {
    if (this.state === 1) {
      this.state = 2;
      return osError(104);
    }
    return this.state === 2 && write ? osError(32) : null;
  }
}

export class PySslSocket {
  private ssl: Pointer;
  private rbio: Pointer;
  private wbio: Pointer;
  private wake: (() => void) | null = null;
  private eof = false;
  private freed = false;
  private out = new Uint8Array(16384);
  private count = new BigUint64Array(1);
  private reset: TcpReset;

  private constructor(private sock: Socket, private host: string) {
    const { libssl, libcrypto } = libs();
    const ssl = libssl.SSL_new(defaultContext());
    const rbio = libcrypto.BIO_new(libcrypto.BIO_s_mem());
    const wbio = libcrypto.BIO_new(libcrypto.BIO_s_mem());
    if (!ssl || !rbio || !wbio) throw new Error('libssl: SSL_new failed');
    [this.ssl, this.rbio, this.wbio] = [ssl, rbio, wbio];
    libssl.SSL_set_bio(ssl, rbio, wbio);
    libssl.SSL_ctrl(ssl, SSL_CTRL_MODE, SSL_MODE_ACCEPT_MOVING_WRITE_BUFFER | SSL_MODE_AUTO_RETRY, null);
    // _ssl_configure_hostname: SNI for a name, and the name or address the certificate must carry
    const name = cstr(host);
    const ip = libcrypto.a2i_IPADDRESS(name);
    if (ip) libcrypto.ASN1_OCTET_STRING_free(ip);
    else libcrypto.ERR_clear_error();
    if (!ip) libssl.SSL_ctrl(ssl, SSL_CTRL_SET_TLSEXT_HOSTNAME, 0, name);
    const param = libssl.SSL_get0_param(ssl);
    if (ip) libcrypto.X509_VERIFY_PARAM_set1_ip_asc(param, name);
    else libcrypto.X509_VERIFY_PARAM_set1_host(param, name, BigInt(name.length - 1));
    libssl.SSL_set_connect_state(ssl);
    // the reset first: its 'close' must not end the stream before the reset is reported
    this.reset = new TcpReset(sock, () => this.wake?.());
    sock.on('data', (chunk: Buffer) => {
      if (this.freed) return;
      libcrypto.BIO_write(this.rbio, chunk, chunk.length);
      this.wake?.();
    });
    const ended = () => {
      if (!this.reset.pending) this.markEof();
    };
    sock.on('end', ended);
    sock.on('close', ended);
    sock.on('error', ended);
  }

  /** Reading past the bytes that came is the end (recv() gives 0). */
  private markEof() {
    if (this.eof || this.freed) return;
    this.eof = true;
    libs().libcrypto.BIO_ctrl(this.rbio, BIO_C_SET_BUF_MEM_EOF_RETURN, 0, null);
    this.wake?.();
  }
  /** recv() or send() meeting a reset: ECONNRESET once (after it, recv() gives 0), then EPIPE for send(). */
  private takeReset(write: boolean): Error | null {
    const e = this.reset.take(write);
    if (e) this.markEof();
    return e;
  }

  /** wrap_socket with do_handshake_on_connect: the handshake within `timeoutMs`. */
  static async wrap(sock: Socket, host: string, timeoutMs: number): Promise<PySslSocket> {
    const { libssl } = libs();
    const tls = new PySslSocket(sock, host);
    const deadline = Date.now() + timeoutMs;
    try {
      for (;;) {
        const ret = libssl.SSL_do_handshake(tls.ssl);
        tls.flush();
        const err = ret < 1 ? libssl.SSL_get_error(tls.ssl, ret) : E.NONE;
        if (err === E.WANT_READ) {
          const reset = tls.takeReset(false);
          if (reset) throw reset;
          if (!(await tls.waitData(deadline))) throw new TimeoutError('_ssl.c:1012: The handshake operation timed out');
          continue;
        }
        if (ret < 1) throw tls.error(err, LINE.handshake);
        return tls;
      }
    } catch (e) {
      tls.free(); // SSLSocket._create closes the socket when the handshake fails
      throw e;
    }
  }

  /** SSLSocket.recv(n): up to `n` bytes, '' at the end (a ragged EOF too); within `timeoutMs`. */
  async recv(n: number, timeoutMs: number): Promise<string> {
    const { libssl } = libs();
    if (this.freed) throw new SslError('ValueError', 'Read on closed or unwrapped SSL socket.');
    const deadline = Date.now() + timeoutMs;
    if (this.out.length < n) this.out = new Uint8Array(n);
    for (;;) {
      const ret = libssl.SSL_read_ex(this.ssl, this.out, BigInt(n), this.count);
      this.flush();
      if (ret === 1) return Buffer.from(this.out.subarray(0, Number(this.count[0]))).toString('latin1');
      const err = libssl.SSL_get_error(this.ssl, ret);
      if (err === E.WANT_READ) {
        const reset = this.takeReset(false);
        if (reset) throw reset;
        if (!(await this.waitData(deadline))) throw new TimeoutError('The read operation timed out');
        continue;
      }
      if (err === E.ZERO_RETURN && libssl.SSL_get_shutdown(this.ssl) === SSL_RECEIVED_SHUTDOWN) return '';
      const e = this.error(err, LINE.read);
      if (e instanceof SslError && e.eof) return ''; // suppress_ragged_eofs
      throw e;
    }
  }

  /** SSLSocket.sendall: libssl takes it all at once into its memory BIO, the socket sends it. */
  sendall(data: Uint8Array) {
    const { libssl } = libs();
    if (this.freed) throw new SslError('OSError', '[Errno 9] Bad file descriptor');
    if (!data.length) return;
    const reset = this.takeReset(true);
    if (reset) throw reset;
    const ret = libssl.SSL_write_ex(this.ssl, data, BigInt(data.length), this.count);
    this.flush();
    if (ret !== 1) throw this.error(libssl.SSL_get_error(this.ssl, ret), LINE.write);
  }

  /** SSLSocket.shutdown + close: no close_notify, the TCP connection ends. */
  close() {
    this.sock.end(() => this.free());
  }

  private flush() {
    const { libcrypto } = libs();
    for (;;) {
      const pending = Number(libcrypto.BIO_ctrl(this.wbio, BIO_CTRL_PENDING, 0, null));
      if (pending <= 0) return;
      const buf = Buffer.alloc(pending);
      const got = libcrypto.BIO_read(this.wbio, buf, pending);
      if (got <= 0) return;
      if (!this.sock.destroyed) this.sock.write(buf.subarray(0, got));
    }
  }
  /** Until bytes or the end arrive (true), or the deadline passes (false). */
  private waitData(deadline: number): Promise<boolean> {
    if (this.eof || this.reset.pending) return Promise.resolve(true);
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.wake = null;
        resolve(false);
      }, Math.max(0, deadline - Date.now()));
      this.wake = () => {
        clearTimeout(timer);
        this.wake = null;
        resolve(true);
      };
    });
  }
  private free() {
    const { libssl } = libs();
    if (this.freed) return;
    this.freed = true;
    libssl.SSL_free(this.ssl); // frees both BIOs
    this.sock.destroy();
  }

  /** PySSL_SetError and fill_and_set_sslerror of _ssl.c. */
  private error(err: number, line: number): Error {
    const { libssl, libcrypto } = libs();
    const e = err === E.NONE ? 0n : BigInt(libcrypto.ERR_peek_last_error());
    let type = 'SSLError';
    let errstr: string | null = null;
    let eof = false;
    if (err === E.ZERO_RETURN) {
      type = 'SSLZeroReturnError';
      errstr = 'TLS/SSL connection has been closed (EOF)';
    } else if (err === E.SYSCALL) {
      if (e === 0n) [type, errstr, eof] = ['SSLEOFError', 'EOF occurred in violation of protocol', true];
      else if (errLib(e) === ERR_LIB_SYS) return osError(errReason(e));
    } else if (err === E.SSL) {
      if (e === 0n) errstr = 'A failure in the SSL library occurred';
      if (errLib(e) === ERR_LIB_SSL && errReason(e) === SSL_R_CERTIFICATE_VERIFY_FAILED) type = 'SSLCertVerificationError';
      if (errLib(e) === ERR_LIB_SSL && errReason(e) === SSL_R_UNEXPECTED_EOF_WHILE_READING) {
        [type, errstr, eof] = ['SSLEOFError', 'EOF occurred in violation of protocol', true];
      }
    } else {
      errstr = 'Invalid error code';
    }
    let reason: string | undefined;
    let lib: string | undefined;
    if (e !== 0n) {
      reason = reasonName(errLib(e), errReason(e));
      lib = LIBS[errLib(e)];
      errstr ??= String(libcrypto.ERR_reason_error_string(e) ?? '') || null;
    }
    errstr ??= 'unknown error';
    let verify: string | null = null;
    if (type === 'SSLCertVerificationError') {
      const code = Number(libssl.SSL_get_verify_result(this.ssl));
      if (code === X509_V_ERR_HOSTNAME_MISMATCH) verify = `Hostname mismatch, certificate is not valid for '${this.host}'.`;
      else if (code === X509_V_ERR_IP_ADDRESS_MISMATCH) verify = `IP address mismatch, certificate is not valid for '${this.host}'.`;
      else verify = String(libcrypto.X509_verify_cert_error_string(code));
    }
    libcrypto.ERR_clear_error();
    const at = `(_ssl.c:${line})`;
    const message =
      verify && reason && lib ? `[${lib}: ${reason}] ${errstr}: ${verify} ${at}`
      : reason && lib ? `[${lib}: ${reason}] ${errstr} ${at}`
      : lib ? `[${lib}] ${errstr} ${at}`
      : `${errstr} ${at}`;
    return new SslError(type, message, eof);
  }
}

// PyErr_SetFromErrno for the errors a socket gives
const ERRNO: Record<number, [string, string]> = {
  32: ['BrokenPipeError', 'Broken pipe'],
  104: ['ConnectionResetError', 'Connection reset by peer'],
  110: ['TimeoutError', 'Connection timed out'],
  111: ['ConnectionRefusedError', 'Connection refused'],
};
export function osError(errno: number): Error {
  const [name, text] = ERRNO[errno] ?? ['OSError', `Unknown error ${errno}`];
  return new SslError(name, `[Errno ${errno}] ${text}`);
}
