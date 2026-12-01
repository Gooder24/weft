// TLS as Python 3.13's ssl module does it for `ssl.create_default_context().wrap_socket(sock, server_hostname=host)`:
// the same system libssl (Debian's python3.13 links /lib/x86_64-linux-gnu/libssl.so.3) over bun:ffi, set up as
// _ssl.c sets up its context and socket, so a server's certificate, alerts and bytes give the same results and the
// same error texts („[SSL: CERTIFICATE_VERIFY_FAILED] certificate verify failed: … (_ssl.c:1029)“).
//
//   const tls = await PySslSocket.wrap(await PySocket.createConnection(host, 993, 30_000), host)
//   await tls.sendall(bytes)   const chunk = await tls.recv(8192)   // '' at the end, as SSLSocket.recv
//
// libssl reads and writes the socket's descriptor itself (SSL_set_fd), and each call and wait is _ssl.c's, so a
// reset, an alert or a close shows up at the same call with the same error.

import { dlopen, FFIType, type Pointer } from 'bun:ffi';
import { errno, osError, POLL, PyError, TimeoutError, waitFd, type PySocket } from './pysocket.ts';
import { LIBS, REASONS } from './ssl-names.ts';

export { osError, TimeoutError };

const { ptr: P, i32, i64, u64, u32, void: V, cstring } = FFIType;
const openLibssl = () => dlopen('libssl.so.3', {
  TLS_client_method: { args: [], returns: P },
  SSL_CTX_new: { args: [P], returns: P },
  SSL_CTX_free: { args: [P], returns: V },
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
  SSL_set_fd: { args: [P, i32], returns: i32 },
  SSL_get_rbio: { args: [P], returns: P },
  SSL_get_wbio: { args: [P], returns: P },
  SSL_set_connect_state: { args: [P], returns: V },
  SSL_do_handshake: { args: [P], returns: i32 },
  SSL_read_ex: { args: [P, P, u64, P], returns: i32 },
  SSL_write_ex: { args: [P, P, u64, P], returns: i32 },
  SSL_get_error: { args: [P, i32], returns: i32 },
  SSL_get_verify_result: { args: [P], returns: i64 },
  SSL_get_shutdown: { args: [P], returns: i32 },
});
const openLibcrypto = () => dlopen('libcrypto.so.3', {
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
// OpenSSL made (with the system's openssl.cnf): options set (OpenSSL 3's SSL_OP_ALL without
// DONT_INSERT_EMPTY_FRAGMENTS, NO_SSLv3, NO_COMPRESSION, CIPHER_SERVER_PREFERENCE), verify flags added
// (TRUSTED_FIRST, then PARTIAL_CHAIN and X509_STRICT). Ciphers and the minimum version stay OpenSSL's (Debian builds
// Python with --with-ssl-default-suites=openssl), and post_handshake_auth is off. Without openssl.cnf changes this
// gives ctx.options 0x82520050 and ctx.verify_flags 0x88020.
const PY_SET_OPTIONS = 0x82420050n;
const X509_V_FLAG_TRUSTED_FIRST = 0x8000n;
const X509_V_FLAG_PARTIAL_CHAIN_STRICT = 0x80020n;
const X509_CHECK_FLAG_NO_PARTIAL_WILDCARDS = 0x4;
const SSL_VERIFY_PEER = 1;
const SSL_CTRL_MODE = 33;
const SSL_CTRL_SET_TLSEXT_HOSTNAME = 55;
const SSL_MODE_ACCEPT_MOVING_WRITE_BUFFER = 0x2;
const SSL_MODE_AUTO_RETRY = 0x4;
const BIO_C_SET_NBIO = 102;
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
export class SslError extends PyError {
  constructor(name: string, message: string, readonly eof = false) {
    super(name, message);
  }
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

export class PySslSocket {
  private ssl: Pointer;
  private closed = false;
  private out = new Uint8Array(16384);
  private count = new BigUint64Array(1);
  private err = { ssl: 0, c: 0 }; // _PySSLError of the last call

  private constructor(private sock: PySocket, private host: string) {
    const { libssl, libcrypto } = libs();
    libcrypto.ERR_clear_error();
    const ssl = libssl.SSL_new(defaultContext());
    if (!ssl) throw new Error('libssl: SSL_new failed');
    this.ssl = ssl;
    libssl.SSL_set_fd(ssl, sock.fd);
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
    this.nonblocking();
    libssl.SSL_set_connect_state(ssl);
  }

  /** The socket BIO in non-blocking mode, as _ssl.c sets it before each call on a socket with a timeout. */
  private nonblocking() {
    const { libssl, libcrypto } = libs();
    libcrypto.BIO_ctrl(libssl.SSL_get_rbio(this.ssl), BIO_C_SET_NBIO, 1, null);
    libcrypto.BIO_ctrl(libssl.SSL_get_wbio(this.ssl), BIO_C_SET_NBIO, 1, null);
  }
  /** _PySSL_errno: errno right after the call, then SSL_get_error. */
  private note(failed: boolean, ret: number) {
    this.err = failed ? { c: errno(), ssl: libs().libssl.SSL_get_error(this.ssl, ret) } : { ssl: 0, c: 0 };
  }
  /** PySSL_select for the call's WANT_READ / WANT_WRITE: false when the time is up. Called only when the call
   *  wants one: any other result is handled before anything else runs, as libssl's error queue is shared. */
  private select(deadline: number): Promise<boolean> {
    return this.ready(this.err.ssl === E.WANT_WRITE, deadline);
  }
  private async ready(writing: boolean, deadline: number): Promise<boolean> {
    const left = deadline - performance.now();
    if (left < 0) return false;
    return waitFd(this.sock.fd, writing ? POLL.OUT : POLL.IN, Math.ceil(left));
  }
  private get wants() {
    return this.err.ssl === E.WANT_READ || this.err.ssl === E.WANT_WRITE;
  }

  /** ctx.wrap_socket(sock, server_hostname=host) with do_handshake_on_connect, within the socket's timeout; the
   *  socket is closed when it fails, as SSLSocket._create closes it. */
  static async wrap(sock: PySocket, host: string): Promise<PySslSocket> {
    const { libssl } = libs();
    const tls = new PySslSocket(sock, host);
    try {
      const deadline = performance.now() + sock.timeoutMs;
      let ret: number;
      for (;;) {
        ret = libssl.SSL_do_handshake(tls.ssl);
        tls.note(ret < 1, ret);
        if (!tls.wants) break;
        if (!(await tls.select(deadline))) throw new TimeoutError('_ssl.c:1012: The handshake operation timed out');
      }
      if (ret < 1) throw tls.error(LINE.handshake);
      return tls;
    } catch (e) {
      tls.close();
      throw e;
    }
  }

  /** SSLSocket.recv(n): up to `n` bytes, '' at the end (a ragged EOF too), within the socket's timeout. */
  async recv(n: number): Promise<string> {
    const { libssl } = libs();
    if (this.closed) throw new SslError('ValueError', 'Read on closed or unwrapped SSL socket.');
    if (this.out.length < n) this.out = new Uint8Array(n);
    this.nonblocking();
    const deadline = performance.now() + this.sock.timeoutMs;
    let ret: number;
    for (;;) {
      ret = libssl.SSL_read_ex(this.ssl, this.out, BigInt(n), this.count);
      this.note(ret === 0, ret);
      if (this.err.ssl === E.ZERO_RETURN && libssl.SSL_get_shutdown(this.ssl) === SSL_RECEIVED_SHUTDOWN) return '';
      if (!this.wants) break;
      if (!(await this.select(deadline))) throw new TimeoutError('The read operation timed out');
    }
    if (ret === 0) {
      const e = this.error(LINE.read);
      if (e instanceof SslError && e.eof) return ''; // suppress_ragged_eofs
      throw e;
    }
    return Buffer.from(this.out.subarray(0, Number(this.count[0]))).toString('latin1');
  }

  /** SSLSocket.sendall: SSLSocket.send (_ssl write) until all went; libssl keeps what the socket refused, as in
   *  Python, so the next write after a reset meets the same state. */
  async sendall(data: Uint8Array) {
    let at = 0;
    while (at < data.length) at += await this.write(data.subarray(at));
  }
  private async write(data: Uint8Array): Promise<number> {
    const { libssl } = libs();
    if (this.closed) throw osError(9);
    this.nonblocking();
    const deadline = performance.now() + this.sock.timeoutMs;
    if (!(await this.ready(true, deadline))) throw new TimeoutError('The write operation timed out');
    let ret: number;
    for (;;) {
      ret = libssl.SSL_write_ex(this.ssl, data, BigInt(data.length), this.count);
      this.note(ret === 0, ret);
      if (!this.wants) break;
      if (!(await this.select(deadline))) throw new TimeoutError('The write operation timed out');
    }
    if (ret === 0) throw this.error(LINE.write);
    return Number(this.count[0]);
  }

  /** imaplib.shutdown(): SSLSocket.shutdown drops the TLS object without close_notify, then the socket's
   *  shutdown and close. */
  shutdown() {
    this.free();
    this.sock.shutdown();
  }
  close() {
    this.free();
    this.sock.close();
  }
  private free() {
    if (this.closed) return;
    this.closed = true;
    libs().libssl.SSL_free(this.ssl); // the socket BIO leaves the descriptor open
  }

  /** PySSL_SetError and fill_and_set_sslerror of _ssl.c. */
  private error(line: number): Error {
    const { libssl, libcrypto } = libs();
    const { ssl: err, c } = this.err;
    const e = BigInt(libcrypto.ERR_peek_last_error());
    let type = 'SSLError';
    let errstr: string | null = null;
    let eof = false;
    const verifyFailed = errLib(e) === ERR_LIB_SSL && errReason(e) === SSL_R_CERTIFICATE_VERIFY_FAILED;
    if (err === E.ZERO_RETURN) {
      [type, errstr] = ['SSLZeroReturnError', 'TLS/SSL connection has been closed (EOF)'];
    } else if (err === E.WANT_READ) {
      [type, errstr] = ['SSLWantReadError', 'The operation did not complete (read)'];
    } else if (err === E.WANT_WRITE) {
      [type, errstr] = ['SSLWantWriteError', 'The operation did not complete (write)'];
    } else if (err === E.SYSCALL) {
      if (e === 0n) {
        libcrypto.ERR_clear_error();
        if (c) return osError(c);
        [type, errstr, eof] = ['SSLEOFError', 'EOF occurred in violation of protocol', true];
      } else {
        if (verifyFailed) type = 'SSLCertVerificationError';
        if (errLib(e) === ERR_LIB_SYS) {
          libcrypto.ERR_clear_error();
          return osError(errReason(e));
        }
      }
    } else if (err === E.SSL) {
      if (e === 0n) errstr = 'A failure in the SSL library occurred';
      if (verifyFailed) type = 'SSLCertVerificationError';
      if (errLib(e) === ERR_LIB_SSL && errReason(e) === SSL_R_UNEXPECTED_EOF_WHILE_READING) {
        [type, errstr, eof] = ['SSLEOFError', 'EOF occurred in violation of protocol', true];
      }
      if (errLib(e) === ERR_LIB_SYS) {
        libcrypto.ERR_clear_error();
        return osError(errReason(e));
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

