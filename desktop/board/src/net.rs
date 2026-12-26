//! One HTTP(S) request to a LocalSend device, as the board's sender makes it.
use std::io;
use std::net::{IpAddr, SocketAddr};
use std::path::PathBuf;
use std::pin::Pin;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;
use std::task::{Context, Poll};
use std::time::{Duration, Instant};

use bytes::Bytes;
use http_body::{Body, Frame, SizeHint};
use http_body_util::BodyExt;
use hyper_util::rt::TokioIo;
use rustls::pki_types::ServerName;
use serde_json::Value;
use tokio::io::{AsyncRead, AsyncReadExt, AsyncWrite, ReadBuf};
use tokio::net::TcpStream;
use tokio_util::sync::CancellationToken;

use crate::tls::cert_hash;

/// Where a device answers.
#[derive(Clone, Debug)]
pub struct Dev {
    pub ip: String,
    pub port: u16,
    pub https: bool,
}

pub struct Resp {
    pub status: u16,
    pub data: Value,
    /// The fingerprint of the certificate the device showed (HTTPS).
    pub proven: Option<String>,
}

/// Why a request failed: `code` as Node names it (ECONNREFUSED, ETIMEDOUT, ECERT for a device showing another
/// certificate than the pinned one, ABORT when cancelled).
#[derive(Debug, Clone)]
pub struct ReqErr {
    pub code: String,
}
impl ReqErr {
    fn new(code: &str) -> Self {
        ReqErr { code: code.into() }
    }
}
pub(crate) fn io_code(e: &io::Error) -> String {
    use io::ErrorKind::*;
    match e.kind() {
        ConnectionRefused => "ECONNREFUSED".into(),
        ConnectionReset => "ECONNRESET".into(),
        ConnectionAborted => "ECONNABORTED".into(),
        TimedOut => "ETIMEDOUT".into(),
        NotFound => "ENOENT".into(),
        PermissionDenied => "EACCES".into(),
        HostUnreachable => "EHOSTUNREACH".into(),
        NetworkUnreachable => "ENETUNREACH".into(),
        AddrNotAvailable => "EADDRNOTAVAIL".into(),
        BrokenPipe => "EPIPE".into(),
        UnexpectedEof => "ECONNRESET".into(),
        _ => e.to_string(),
    }
}

pub enum Payload {
    None,
    Json(Value),
    /// A file of this many bytes; `on_bytes` hears each piece read.
    File { path: PathBuf, length: u64 },
    Bytes(Bytes),
}

pub struct Opts {
    pub payload: Payload,
    /// How long the connection may stay silent (None: no limit).
    pub idle: Option<Duration>,
    /// Bounds reaching the device (TCP and TLS); after it the kernel's keepalive watches it.
    pub connect: Option<Duration>,
    /// Bounds the whole request.
    pub total: Option<Duration>,
    pub cancel: Option<CancellationToken>,
    pub on_sent: Option<Box<dyn FnOnce() + Send>>,
    pub on_bytes: Option<Arc<dyn Fn(u64) + Send + Sync>>,
    pub tls: Option<Arc<rustls::ClientConfig>>,
    /// Send nothing unless the device's certificate is this one.
    pub expect: Option<String>,
    /// The address to connect from (tests stand in for other machines by 127.0.0.x).
    pub from: Option<IpAddr>,
}
impl Default for Opts {
    fn default() -> Self {
        Opts { payload: Payload::None, idle: Some(Duration::from_secs(10)), connect: None, total: None, cancel: None, on_sent: None, on_bytes: None, tls: None, expect: None, from: None }
    }
}

pub(crate) const KEEPALIVE: Duration = Duration::from_secs(15);

/// A stream that notes when it last moved a byte.
struct Idle<S> {
    inner: S,
    start: Instant,
    last: Arc<AtomicU64>,
}
impl<S> Idle<S> {
    fn touch(&self) {
        self.last.store(self.start.elapsed().as_millis() as u64, Ordering::Relaxed);
    }
}
impl<S: AsyncRead + Unpin> AsyncRead for Idle<S> {
    fn poll_read(mut self: Pin<&mut Self>, cx: &mut Context<'_>, buf: &mut ReadBuf<'_>) -> Poll<io::Result<()>> {
        let before = buf.filled().len();
        let r = Pin::new(&mut self.inner).poll_read(cx, buf);
        if matches!(r, Poll::Ready(Ok(()))) && buf.filled().len() > before {
            self.touch();
        }
        r
    }
}
impl<S: AsyncWrite + Unpin> AsyncWrite for Idle<S> {
    fn poll_write(mut self: Pin<&mut Self>, cx: &mut Context<'_>, b: &[u8]) -> Poll<io::Result<usize>> {
        let r = Pin::new(&mut self.inner).poll_write(cx, b);
        if matches!(r, Poll::Ready(Ok(n)) if n > 0) {
            self.touch();
        }
        r
    }
    fn poll_flush(mut self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<io::Result<()>> {
        Pin::new(&mut self.inner).poll_flush(cx)
    }
    fn poll_shutdown(mut self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<io::Result<()>> {
        Pin::new(&mut self.inner).poll_shutdown(cx)
    }
}

/// A request body that says when it was all handed over.
struct SendBody {
    rx: tokio::sync::mpsc::Receiver<Result<Bytes, io::Error>>,
    on_end: Option<Box<dyn FnOnce() + Send>>,
    length: u64,
    sent: u64,
}
impl SendBody {
    fn ended(&mut self) {
        if let Some(f) = self.on_end.take() {
            f();
        }
    }
}
impl Body for SendBody {
    type Data = Bytes;
    type Error = io::Error;
    fn poll_frame(mut self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<Option<Result<Frame<Bytes>, io::Error>>> {
        match self.rx.poll_recv(cx) {
            Poll::Ready(Some(Ok(b))) => {
                self.sent += b.len() as u64;
                if self.sent >= self.length {
                    self.ended(); // the last bytes go to the connection now
                }
                Poll::Ready(Some(Ok(Frame::data(b))))
            }
            Poll::Ready(Some(Err(e))) => Poll::Ready(Some(Err(e))),
            Poll::Ready(None) => {
                self.ended();
                Poll::Ready(None)
            }
            Poll::Pending => Poll::Pending,
        }
    }
    fn is_end_stream(&self) -> bool {
        false
    }
    fn size_hint(&self) -> SizeHint {
        SizeHint::with_exact(self.length)
    }
}

trait Io: AsyncRead + AsyncWrite + Unpin + Send {}
impl<T: AsyncRead + AsyncWrite + Unpin + Send> Io for T {}

async fn connect(dev: &Dev, tls: &Option<Arc<rustls::ClientConfig>>, from: Option<IpAddr>) -> Result<(Box<dyn Io>, Option<String>), ReqErr> {
    let addr: SocketAddr = match dev.ip.parse::<IpAddr>() {
        Ok(ip) => SocketAddr::new(ip, dev.port),
        Err(_) => tokio::net::lookup_host((dev.ip.as_str(), dev.port))
            .await
            .map_err(|e| ReqErr { code: io_code(&e) })?
            .next()
            .ok_or_else(|| ReqErr::new("ENOTFOUND"))?,
    };
    let tcp = match from {
        None => TcpStream::connect(addr).await,
        Some(ip) => async {
            let s = if addr.is_ipv4() { tokio::net::TcpSocket::new_v4()? } else { tokio::net::TcpSocket::new_v6()? };
            s.bind(SocketAddr::new(ip, 0))?;
            s.connect(addr).await
        }
        .await,
    }
    .map_err(|e| ReqErr { code: io_code(&e) })?;
    let _ = tcp.set_nodelay(true);
    // A device gone while its answer is awaited (no idle limit then) is noticed by the kernel's keepalive.
    keepalive(&tcp);
    if !dev.https {
        return Ok((Box::new(tcp), None));
    }
    let cfg = tls.clone().ok_or_else(|| ReqErr::new("no TLS identity"))?;
    let name = ServerName::IpAddress(addr.ip().into());
    let s = tokio_rustls::TlsConnector::from(cfg).connect(name, tcp).await.map_err(|e| ReqErr { code: io_code(&e) })?;
    let proven = s.get_ref().1.peer_certificates().and_then(|c| c.first()).map(|c| cert_hash(c));
    Ok((Box::new(s), proven))
}

/// One request to a device; resolves its status, its answer as JSON (null if none) and the certificate it showed.
pub async fn request(dev: &Dev, method: &str, pathq: &str, mut o: Opts) -> Result<Resp, ReqErr> {
    let cancel = o.cancel.clone().unwrap_or_default();
    let total = o.total;
    let work = async move {
        let reach = o.connect.or(o.idle);
        let (io, proven) = match reach {
            Some(t) => tokio::time::timeout(t, connect(dev, &o.tls, o.from)).await.map_err(|_| ReqErr::new("ETIMEDOUT"))??,
            None => connect(dev, &o.tls, o.from).await?,
        };
        // Nothing (not even the headers) goes before the handshake shows who answers.
        if let Some(fp) = &o.expect {
            if !proven.as_deref().is_some_and(|p| p.eq_ignore_ascii_case(fp)) {
                return Err(ReqErr::new("ECERT"));
            }
        }
        let last = Arc::new(AtomicU64::new(0));
        let start = Instant::now();
        let io = Idle { inner: io, start, last: last.clone() };
        let (mut sender, conn) = hyper::client::conn::http1::handshake(TokioIo::new(io)).await.map_err(|e| ReqErr { code: e.to_string() })?;
        let conn = tokio::spawn(conn);
        let (tx, rx) = tokio::sync::mpsc::channel(4);
        let (length, ctype, feeder): (u64, Option<&str>, Option<tokio::task::JoinHandle<()>>) = match std::mem::replace(&mut o.payload, Payload::None) {
            Payload::None => {
                drop(tx);
                (0, None, None)
            }
            Payload::Json(v) => {
                let b = Bytes::from(serde_json::to_vec(&v).unwrap_or_default());
                let n = b.len() as u64;
                let _ = tx.try_send(Ok(b));
                drop(tx);
                (n, Some("application/json"), None)
            }
            Payload::Bytes(b) => {
                let n = b.len() as u64;
                if let Some(f) = &o.on_bytes {
                    f(n);
                }
                let _ = tx.try_send(Ok(b));
                drop(tx);
                (n, Some("application/octet-stream"), None)
            }
            Payload::File { path, length } => {
                // A file that is gone or unreadable fails the request, also before anything flows.
                let mut f = tokio::fs::File::open(&path).await.map_err(|e| ReqErr { code: io_code(&e) })?;
                let on_bytes = o.on_bytes.clone();
                let h = tokio::spawn(async move {
                    let mut buf = vec![0u8; 64 * 1024];
                    loop {
                        match f.read(&mut buf).await {
                            Ok(0) => break,
                            Ok(n) => {
                                if let Some(cb) = &on_bytes {
                                    cb(n as u64);
                                }
                                if tx.send(Ok(Bytes::copy_from_slice(&buf[..n]))).await.is_err() {
                                    break;
                                }
                            }
                            Err(e) => {
                                let _ = tx.send(Err(e)).await;
                                break;
                            }
                        }
                    }
                });
                (length, Some("application/octet-stream"), Some(h))
            }
        };
        let body = SendBody { rx, on_end: o.on_sent.take(), length, sent: 0 };
        let mut req = hyper::Request::builder().method(method).uri(pathq).header("host", format!("{}:{}", dev.ip, dev.port)).header("content-length", length);
        if let Some(t) = ctype {
            req = req.header("content-type", t);
        }
        let req = req.body(body).map_err(|e| ReqErr { code: e.to_string() })?;
        let idle = o.idle;
        let watch = async {
            match idle {
                None => std::future::pending::<()>().await,
                Some(t) => loop {
                    let since = start.elapsed().saturating_sub(Duration::from_millis(last.load(Ordering::Relaxed)));
                    if since >= t {
                        return;
                    }
                    tokio::time::sleep(t - since).await;
                },
            }
        };
        let exchange = async {
            let res = sender.send_request(req).await.map_err(|e| ReqErr { code: hyper_code(&e) })?;
            let status = res.status().as_u16();
            let mut body = res.into_body();
            let mut got = Vec::new();
            while let Some(fr) = body.frame().await {
                let fr = fr.map_err(|e| ReqErr { code: hyper_code(&e) })?;
                if let Ok(d) = fr.into_data() {
                    if got.len() < 256 * 1024 {
                        got.extend_from_slice(&d);
                    }
                }
            }
            let data = if got.is_empty() { Value::Null } else { serde_json::from_slice(&got).unwrap_or(Value::Null) };
            Ok::<_, ReqErr>(Resp { status, data, proven: proven.clone() })
        };
        let r = tokio::select! {
            r = exchange => r,
            _ = watch => Err(ReqErr::new("ETIMEDOUT")),
        };
        if let Some(h) = feeder {
            h.abort();
        }
        conn.abort();
        r
    };
    let bounded = async {
        match total {
            Some(t) => tokio::time::timeout(t, work).await.unwrap_or_else(|_| Err(ReqErr::new("ETIMEDOUT"))),
            None => work.await,
        }
    };
    tokio::select! {
        r = bounded => r,
        _ = cancel.cancelled() => Err(ReqErr::new("ABORT")),
    }
}

fn hyper_code(e: &hyper::Error) -> String {
    let mut src: Option<&(dyn std::error::Error + 'static)> = std::error::Error::source(e);
    while let Some(s) = src {
        if let Some(io) = s.downcast_ref::<io::Error>() {
            return io_code(io);
        }
        src = s.source();
    }
    if e.is_incomplete_message() {
        return "ECONNRESET".into();
    }
    e.to_string()
}

/// Keepalive on a freshly connected socket (done before TLS wraps it).
pub(crate) fn keepalive(tcp: &TcpStream) {
    let ka = socket2::TcpKeepalive::new().with_time(KEEPALIVE).with_interval(Duration::from_secs(5));
    let _ = socket2::SockRef::from(tcp).set_tcp_keepalive(&ka);
}
