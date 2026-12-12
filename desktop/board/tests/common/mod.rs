//! What the board's tests share: boards on 127.0.0.x, a LocalSend sender, a fake LocalSend 1.19 device and a disk
//! that can be held or made to fail.
#![allow(dead_code)]
use std::collections::HashMap;
use std::io;
use std::net::IpAddr;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use futures_util::future::BoxFuture;
use serde_json::{json, Value};
use tokio::io::{AsyncRead, AsyncReadExt, AsyncWrite, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream};
use tokio_util::sync::CancellationToken;
use weft_board::net::{self, Dev, Opts, Payload};
use weft_board::tls::{self, Identity};
use weft_board::{Board, FileRec, Hooks, Options, TailPeer, Tailnet, API};

pub fn tmpdir(name: &str) -> PathBuf {
    let d = std::env::temp_dir().join(format!("weft-board-{name}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&d);
    std::fs::create_dir_all(&d).unwrap();
    d
}

pub async fn free_port() -> u16 {
    TcpListener::bind("127.0.0.1:0").await.unwrap().local_addr().unwrap().port()
}

pub async fn until<T>(ms: u64, mut f: impl FnMut() -> Option<T>) -> T {
    let end = Instant::now() + Duration::from_millis(ms);
    loop {
        if let Some(v) = f() {
            return v;
        }
        if Instant::now() > end {
            panic!("timed out waiting");
        }
        tokio::time::sleep(Duration::from_millis(5)).await;
    }
}

/// A board and what it told the page.
pub struct Peer {
    pub b: Board,
    pub events: Arc<Mutex<Vec<Value>>>,
    pub inbox: PathBuf,
    pub state_path: PathBuf,
}
impl std::ops::Deref for Peer {
    type Target = Board;
    fn deref(&self) -> &Board {
        &self.b
    }
}
impl Peer {
    pub fn events(&self) -> Vec<Value> {
        self.events.lock().unwrap().clone()
    }
    pub fn item(&self, id: &str) -> Option<Value> {
        self.b.state()["items"].as_array().unwrap().iter().find(|x| x["id"] == id).cloned()
    }
    pub async fn settled(&self, id: &str) -> Value {
        until(15000, || self.item(id).filter(|it| it["status"] != "sending" && it["status"] != "receiving")).await
    }
    pub fn devices(&self) -> Vec<Value> {
        self.b.state()["devices"].as_array().unwrap().clone()
    }
    pub fn device(&self, fp: &str) -> Option<Value> {
        self.devices().into_iter().find(|d| d["fingerprint"] == fp)
    }
    pub fn items(&self) -> Vec<Value> {
        self.b.state()["items"].as_array().unwrap().clone()
    }
    pub fn fp(&self) -> String {
        self.b.fingerprint()
    }
    pub fn saved(&self) -> Value {
        std::fs::read(&self.state_path).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or(json!({ "items": [] }))
    }
    /// Names in its downloads with „a.txt“ in them.
    pub fn left(&self) -> Vec<String> {
        let mut v: Vec<String> = std::fs::read_dir(&self.inbox).map(|d| d.filter_map(|e| e.ok()).map(|e| e.file_name().to_string_lossy().to_string()).filter(|n| n.contains("a.txt")).collect()).unwrap_or_default();
        v.sort();
        v
    }
    /// A multicast announcement of `other` as `from` would send it.
    pub fn hear(&self, other: &Board, from: &str) {
        let mut info = other.info();
        info["announce"] = json!(false);
        self.b.on_multicast(info.to_string().as_bytes(), from.parse().unwrap());
    }
}

pub struct Spec {
    pub trusted: Option<weft_board::TrustedFn>,
    pub tailnet: weft_board::TailnetFn,
    pub hosts: Vec<String>,
    pub port: u16,
    pub probe_port: u16,
    /// None: the board's own default.
    pub board_ports: Option<Vec<u16>>,
    pub lan: Option<bool>,
    pub hooks: Option<Arc<dyn Hooks>>,
    pub log: Option<Arc<dyn Fn(String) + Send + Sync>>,
}
impl Spec {
    pub async fn new() -> Spec {
        Spec { trusted: Some(Arc::new(|_, _| true)), tailnet: tailnet(Some("127.0.0.250"), vec![]), hosts: vec!["127.0.0.1".into()], port: free_port().await, probe_port: weft_board::PORT, board_ports: None, lan: Some(false), hooks: None, log: None }
    }
}
pub fn tailnet(me: Option<&str>, peers: Vec<(&str, bool)>) -> weft_board::TailnetFn {
    let t = Tailnet { self_ip: me.map(str::to_string), peers: peers.into_iter().map(|(ip, online)| TailPeer { ip: Some(ip.into()), online, name: String::new() }).collect() };
    Arc::new(move || {
        let t = t.clone();
        Box::pin(async move { Ok(t) })
    })
}
/// A tailnet a test changes as it goes.
#[derive(Clone, Default)]
pub struct Live(pub Arc<Mutex<Tailnet>>);
impl Live {
    pub fn new(me: Option<&str>, peers: Vec<(&str, bool)>) -> Live {
        Live(Arc::new(Mutex::new(Tailnet { self_ip: me.map(str::to_string), peers: peers.into_iter().map(|(ip, online)| TailPeer { ip: Some(ip.into()), online, name: String::new() }).collect() })))
    }
    pub fn set_self(&self, me: Option<&str>) {
        self.0.lock().unwrap().self_ip = me.map(str::to_string);
    }
    pub fn set_peers(&self, peers: Vec<(&str, bool)>) {
        self.0.lock().unwrap().peers = peers.into_iter().map(|(ip, online)| TailPeer { ip: Some(ip.into()), online, name: String::new() }).collect();
    }
    pub fn f(&self) -> weft_board::TailnetFn {
        let me = self.clone();
        Arc::new(move || {
            let t = me.0.lock().unwrap().clone();
            Box::pin(async move { Ok(t) })
        })
    }
}

pub fn board(tmp: &Path, name: &str, s: Spec) -> Peer {
    let events = Arc::new(Mutex::new(vec![]));
    let ev = events.clone();
    let inbox = tmp.join(name).join("in");
    let state_path = tmp.join(format!("{name}.json"));
    let mut o = Options::new(inbox.clone(), state_path.clone(), format!("Weft {name}"));
    o.on_event = Arc::new(move |e| ev.lock().unwrap().push(e));
    o.tailnet = s.tailnet;
    o.trusted = s.trusted;
    o.hosts = s.hosts;
    o.port = s.port;
    o.probe_port = s.probe_port;
    if let Some(p) = s.board_ports {
        o.board_ports = p;
    }
    o.lan = s.lan;
    o.hooks = s.hooks;
    if let Some(l) = s.log {
        o.log = l;
    }
    Peer { b: Board::new(o), events, inbox, state_path }
}
pub async fn started(p: Peer) -> Peer {
    p.b.start().await;
    p
}

pub fn send_file(tmp: &Path, name: &str, data: &[u8]) -> FileRec {
    let file = tmp.join("src").join(hex::encode(rand::random::<[u8; 4]>()));
    std::fs::create_dir_all(file.parent().unwrap()).unwrap();
    std::fs::write(&file, data).unwrap();
    FileRec { path: Some(file.to_string_lossy().to_string()), name: name.into(), size: data.len() as u64, kind: "application/octet-stream".into(), done: None }
}

/// A request to a board as a LocalSend sender: without a certificate, or with `id`'s; from `from`.
#[derive(Default, Clone)]
pub struct Raw {
    pub host: Option<String>,
    pub from: Option<IpAddr>,
    pub id: Option<Identity>,
}
pub fn raw(port: u16, method: &str, path: &str, body: Option<Value>, r: Raw) -> impl std::future::Future<Output = (u16, Value)> + Send + 'static {
    raw_bytes(port, method, path, body.map(|b| b.to_string().into_bytes()), r)
}
pub fn raw_bytes(port: u16, method: &str, path: &str, body: Option<Vec<u8>>, r: Raw) -> impl std::future::Future<Output = (u16, Value)> + Send + 'static {
    let (method, path) = (method.to_string(), path.to_string());
    async move {
        let cfg = match &r.id {
            Some(id) => tls::client_config(id).unwrap(),
            None => tls::client_config_anon(),
        };
        let o = Opts { payload: body.map(|b| Payload::Bytes(b.into())).unwrap_or(Payload::None), tls: Some(cfg), from: r.from, idle: Some(Duration::from_secs(70)), ..Default::default() };
        let host = r.host.unwrap_or_else(|| "127.0.0.1".into());
        match net::request(&Dev { ip: host, port, https: true }, &method, &path, o).await {
            Ok(x) => (x.status, x.data),
            Err(e) => (0, json!({ "error": e.code })),
        }
    }
}
pub fn prep_body(fp: &str, files: &[(&str, &str, u64, &str)]) -> Value {
    let mut m = serde_json::Map::new();
    for (id, name, size, kind) in files {
        m.insert((*id).into(), json!({ "id": id, "fileName": name, "size": size, "fileType": kind }));
    }
    json!({ "info": { "alias": "mobil", "fingerprint": fp }, "files": m })
}
pub fn two_files(fp: &str) -> Value {
    prep_body(fp, &[("a", "a.txt", 1, "text/x"), ("b", "b.txt", 1, "text/x")])
}
pub async fn upload_to(port: u16, prep: &Value, id: &str, body: &[u8], host: &str) -> (u16, Value) {
    let q = format!("{API}/upload?sessionId={}&fileId={id}&token={}", prep["sessionId"].as_str().unwrap(), prep["files"][id].as_str().unwrap());
    raw_bytes(port, "POST", &q, Some(body.to_vec()), Raw { host: Some(host.into()), ..Default::default() }).await
}

// ---------------------------------------------------------------- a TLS stream the test writes by hand

pub trait Io: AsyncRead + AsyncWrite + Unpin + Send {}
impl<T: AsyncRead + AsyncWrite + Unpin + Send> Io for T {}

pub async fn tls_to(host: &str, port: u16) -> Box<dyn Io> {
    let tcp = TcpStream::connect((host, port)).await.unwrap();
    let name = rustls::pki_types::ServerName::IpAddress(host.parse::<IpAddr>().unwrap().into());
    Box::new(tokio_rustls::TlsConnector::from(tls::client_config_anon()).connect(name, tcp).await.unwrap())
}
/// Reads an HTTP answer's head (and what came with it).
pub async fn read_head(s: &mut Box<dyn Io>) -> String {
    let mut got = Vec::new();
    let mut b = [0u8; 4096];
    while !String::from_utf8_lossy(&got).contains("\r\n\r\n") {
        let n = s.read(&mut b).await.unwrap_or(0);
        if n == 0 {
            break;
        }
        got.extend_from_slice(&b[..n]);
    }
    String::from_utf8_lossy(&got).into_owned()
}
/// Reads a whole answer with Content-Length: (status, body as JSON).
pub async fn read_answer(s: &mut Box<dyn Io>) -> (u16, Value) {
    let mut got = Vec::new();
    let mut b = [0u8; 4096];
    loop {
        let text = String::from_utf8_lossy(&got).into_owned();
        if let Some(i) = text.find("\r\n\r\n") {
            let head = &text[..i];
            let len: usize = head.lines().find_map(|l| l.to_ascii_lowercase().strip_prefix("content-length:").map(|v| v.trim().parse().unwrap_or(0))).unwrap_or(0);
            if got.len() >= i + 4 + len {
                let status = head.split_whitespace().nth(1).and_then(|c| c.parse().ok()).unwrap_or(0);
                let body = &got[i + 4..i + 4 + len];
                return (status, serde_json::from_slice(body).unwrap_or(Value::Null));
            }
        }
        let n = s.read(&mut b).await.unwrap_or(0);
        if n == 0 {
            return (0, Value::Null);
        }
        got.extend_from_slice(&b[..n]);
    }
}

// ---------------------------------------------------------------- a disk that waits or fails

enum Rule {
    Hold { op: &'static str, name: String, inside: Option<tokio::sync::oneshot::Sender<()>>, gate: tokio::sync::watch::Receiver<bool> },
    Fail { op: &'static str, name: String, after_gate: Option<tokio::sync::watch::Receiver<bool>>, inside: Option<tokio::sync::oneshot::Sender<()>> },
}
#[derive(Default)]
pub struct Disk {
    rules: Mutex<Vec<Rule>>,
}
pub struct Held {
    pub inside: tokio::sync::oneshot::Receiver<()>,
    release: tokio::sync::watch::Sender<bool>,
}
impl Held {
    pub fn release(&self) {
        let _ = self.release.send(true);
    }
}
impl Disk {
    /// Holds the first `op` on a path named `name` until release().
    pub fn hold(&self, op: &'static str, name: &str) -> Held {
        let (tx, rx) = tokio::sync::oneshot::channel();
        let (rel, gate) = tokio::sync::watch::channel(false);
        self.rules.lock().unwrap().push(Rule::Hold { op, name: name.into(), inside: Some(tx), gate });
        Held { inside: rx, release: rel }
    }
    /// Fails every `op` on a path named `name` (after release(), when held).
    pub fn fail(&self, op: &'static str, name: &str) {
        self.rules.lock().unwrap().push(Rule::Fail { op, name: name.into(), after_gate: None, inside: None });
    }
    pub fn fail_held(&self, op: &'static str, name: &str) -> Held {
        let (tx, rx) = tokio::sync::oneshot::channel();
        let (rel, gate) = tokio::sync::watch::channel(false);
        self.rules.lock().unwrap().push(Rule::Fail { op, name: name.into(), after_gate: Some(gate), inside: Some(tx) });
        Held { inside: rx, release: rel }
    }
    pub fn clear(&self) {
        self.rules.lock().unwrap().clear();
    }
}
impl Hooks for Disk {
    fn before(&self, op: &'static str, path: &Path) -> BoxFuture<'static, io::Result<()>> {
        let name = path.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_else(|| path.to_string_lossy().to_string());
        let mut wait = None;
        let mut fail = false;
        {
            let mut rules = self.rules.lock().unwrap();
            for r in rules.iter_mut() {
                match r {
                    Rule::Hold { op: o, name: n, inside, gate } if *o == op && name.contains(n.as_str()) && inside.is_some() => {
                        let _ = inside.take().unwrap().send(());
                        wait = Some(gate.clone());
                        break;
                    }
                    Rule::Fail { op: o, name: n, after_gate, inside } if *o == op && name.contains(n.as_str()) => {
                        fail = true;
                        if let Some(tx) = inside.take() {
                            let _ = tx.send(());
                        }
                        wait = after_gate.clone();
                        break;
                    }
                    _ => {}
                }
            }
        }
        Box::pin(async move {
            if let Some(mut g) = wait {
                while !*g.borrow() {
                    if g.changed().await.is_err() {
                        break;
                    }
                }
            }
            if fail {
                Err(io::Error::new(io::ErrorKind::PermissionDenied, "EACCES"))
            } else {
                Ok(())
            }
        })
    }
}

// ---------------------------------------------------------------- a fake LocalSend device

pub struct FakeReq {
    pub path: String,
    pub query: HashMap<String, String>,
    pub body: Vec<u8>,
    /// The fingerprint of the certificate the client showed.
    pub client: Option<String>,
    /// Cancelled when the client closes its connection.
    pub closed: CancellationToken,
}
impl FakeReq {
    pub fn json(&self) -> Value {
        serde_json::from_slice(&self.body).unwrap_or(Value::Null)
    }
}
pub enum Reply {
    Now(u16, Option<Value>),
    Later(tokio::sync::oneshot::Receiver<(u16, Option<Value>)>),
    /// 200 and a byte now and then, never the end.
    Trickle,
    /// Never answers.
    Never,
}
pub type Handler = Arc<dyn Fn(FakeReq) -> Reply + Send + Sync>;
pub struct Fake {
    pub port: u16,
    pub hits: Arc<Mutex<Vec<String>>>,
    stop: CancellationToken,
}
impl Fake {
    pub fn hits(&self) -> Vec<String> {
        self.hits.lock().unwrap().clone()
    }
    pub fn stop(&self) {
        self.stop.cancel();
    }
}
impl Drop for Fake {
    fn drop(&mut self) {
        self.stop.cancel();
    }
}

/// A LocalSend device on host:port: HTTPS with `id` asking for the client's certificate (as LocalSend 1.19), or plain
/// HTTP without one. One request per connection.
pub async fn fake(id: Option<&Identity>, host: &str, port: u16, handler: Handler) -> Fake {
    // The port a stopped fake just left may take a moment to be free again.
    let mut tries = 0;
    let l = loop {
        match TcpListener::bind((host, port)).await {
            Ok(l) => break l,
            Err(e) if tries < 100 => {
                tries += 1;
                let _ = e;
                tokio::time::sleep(Duration::from_millis(20)).await;
            }
            Err(e) => panic!("bind {host}:{port}: {e}"),
        }
    };
    let port = l.local_addr().unwrap().port();
    let hits = Arc::new(Mutex::new(vec![]));
    let stop = CancellationToken::new();
    let acceptor = id.map(|id| tokio_rustls::TlsAcceptor::from(tls::server_config(id).unwrap()));
    let (h2, s2) = (hits.clone(), stop.clone());
    tokio::spawn(async move {
        loop {
            let tcp = tokio::select! {
                _ = s2.cancelled() => break,
                r = l.accept() => match r { Ok((t, _)) => t, Err(_) => continue },
            };
            let (acceptor, handler, hits, stop) = (acceptor.clone(), handler.clone(), h2.clone(), s2.clone());
            tokio::spawn(async move {
                let (io, client): (Box<dyn Io>, Option<String>) = match acceptor {
                    Some(a) => match a.accept(tcp).await {
                        Ok(t) => {
                            let c = t.get_ref().1.peer_certificates().and_then(|c| c.first()).map(|c| tls::cert_hash(c));
                            (Box::new(t), c)
                        }
                        Err(_) => return,
                    },
                    None => (Box::new(tcp), None),
                };
                tokio::select! {
                    _ = stop.cancelled() => {}
                    _ = one(io, client, handler, hits) => {}
                }
            });
        }
    });
    Fake { port, hits, stop }
}

async fn one(io: Box<dyn Io>, client: Option<String>, handler: Handler, hits: Arc<Mutex<Vec<String>>>) {
    let (mut rd, mut wr) = tokio::io::split(io);
    let mut got = Vec::new();
    let mut b = vec![0u8; 64 * 1024];
    let head_end = loop {
        if let Some(i) = got.windows(4).position(|w| w == b"\r\n\r\n") {
            break i;
        }
        let n = rd.read(&mut b).await.unwrap_or(0);
        if n == 0 {
            return;
        }
        got.extend_from_slice(&b[..n]);
        if got[0] == 0x16 {
            return; // a TLS hello at a plain HTTP device: it closes, as Node's server does
        }
    };
    let head = String::from_utf8_lossy(&got[..head_end]).into_owned();
    let target = head.split_whitespace().nth(1).unwrap_or("/").to_string();
    let len: usize = head.lines().find_map(|l| l.to_ascii_lowercase().strip_prefix("content-length:").map(|v| v.trim().parse().unwrap_or(0))).unwrap_or(0);
    let mut body = got[head_end + 4..].to_vec();
    while body.len() < len {
        let n = rd.read(&mut b).await.unwrap_or(0);
        if n == 0 {
            return;
        }
        body.extend_from_slice(&b[..n]);
    }
    let (path, q) = target.split_once('?').unwrap_or((&target, ""));
    let query: HashMap<String, String> = q.split('&').filter(|s| !s.is_empty()).map(|kv| { let (k, v) = kv.split_once('=').unwrap_or((kv, "")); (k.to_string(), v.to_string()) }).collect();
    hits.lock().unwrap().push(if path.ends_with("/cancel") { format!("{path}?{q}") } else { path.to_string() });
    let closed = CancellationToken::new();
    let c2 = closed.clone();
    let watcher = tokio::spawn(async move {
        let mut b = [0u8; 1024];
        loop {
            match rd.read(&mut b).await {
                Ok(0) | Err(_) => break,
                Ok(_) => {}
            }
        }
        c2.cancel();
    });
    let reply = handler(FakeReq { path: path.to_string(), query, body, client, closed: closed.clone() });
    let answer = match reply {
        Reply::Now(c, b) => Some((c, b)),
        Reply::Later(rx) => tokio::select! {
            r = rx => r.ok(),
            _ = closed.cancelled() => None,
        },
        Reply::Never => {
            closed.cancelled().await;
            None
        }
        Reply::Trickle => {
            let _ = wr.write_all(b"HTTP/1.1 200 OK\r\nContent-Length: 1000000\r\n\r\n").await;
            loop {
                tokio::select! {
                    _ = closed.cancelled() => break,
                    _ = tokio::time::sleep(Duration::from_millis(300)) => { if wr.write_all(b" ").await.is_err() { break } }
                }
            }
            None
        }
    };
    if let Some((code, body)) = answer {
        let body = body.map(|b| b.to_string()).unwrap_or_default();
        let ctype = if body.is_empty() { "" } else { "Content-Type: application/json\r\n" };
        let _ = wr.write_all(format!("HTTP/1.1 {code} X\r\n{ctype}Content-Length: {}\r\nConnection: close\r\n\r\n{body}", body.len()).as_bytes()).await;
        let _ = wr.shutdown().await;
    }
    watcher.abort();
}

pub fn register_answer(alias: &str) -> Value {
    json!({ "alias": alias, "version": "2.1", "deviceModel": "x", "deviceType": "mobile", "fingerprint": "x", "download": false })
}

/// A request as bytes, for a stream the test writes by hand.
pub fn request_bytes(method: &str, path: &str, host: &str, port: u16, length: usize, extra: &str) -> Vec<u8> {
    format!("{method} {path} HTTP/1.1\r\nHost: {host}:{port}\r\nContent-Length: {length}\r\n{extra}\r\n").into_bytes()
}

pub async fn knock(host: &str, port: u16) -> bool {
    TcpStream::connect((host, port)).await.is_ok()
}
