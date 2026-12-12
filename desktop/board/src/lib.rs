//! LocalSend (protocol v2, github.com/localsend/protocol) inside Weft's desktop shell: the board („Nástenka“) sends
//! files and text to Karchi's own devices that run the LocalSend app, and keeps what they send in Downloads/Weft.
//!
//! It takes what devices of the tailnet send without asking. „Aj v miestnej sieti“ (`lan`, on until Karchi switches
//! it: `lanChosen`; `Options::lan` until then, for tests) listens on every interface with LocalSend's multicast
//! discovery, like the LocalSend app itself, and files and text from a device outside the tailnet wait for Prijať on
//! the board; off, it listens only on this machine's Tailscale address.
//!
//! The shell (desktop/src/main.rs) wires it to the window; tests/ run it against itself and a fake LocalSend 1.19
//! device, and tests/localsend/cli.sh against the official LocalSend CLI.
pub mod net;
pub mod tls;

use std::collections::{HashMap, HashSet};
use std::convert::Infallible;
use std::io;
use std::net::{IpAddr, Ipv4Addr, SocketAddr};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use bytes::Bytes;
use futures_util::future::BoxFuture;
use http_body_util::{BodyExt, Full};
use hyper::body::Incoming;
use hyper::service::service_fn;
use hyper::{Request, Response};
use hyper_util::rt::TokioIo;
use indexmap::IndexMap;
use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};
use sha2::{Digest, Sha256};
use tokio::io::AsyncWriteExt;
use tokio::net::{TcpListener, UdpSocket};
use tokio_util::sync::CancellationToken;
use tokio_util::task::TaskTracker;

use net::{Dev, Opts, Payload};
pub use tls::Identity;

pub const API: &str = "/api/localsend/v2";
/// LocalSend's: where it multicasts and where other devices' LocalSend listens.
pub const PORT: u16 = 53317;
/// The board's own: 53317 stays free for the LocalSend app on this computer, which may start after Weft (Karchi,
/// 2026-12-12: it could send but no longer receive). Devices learn this port from its announcements and registers.
pub const LISTEN_PORT: u16 = PORT + 1;
/// Ports it tries from LISTEN_PORT on, when another app has one.
pub const TRIES: u16 = 4;
pub const GROUP: Ipv4Addr = Ipv4Addr::new(224, 0, 0, 167);
pub const VERSION: &str = "2.1";
/// The board keeps the newest; files stay on the disk.
pub const MAX_ITEMS: usize = 200;
/// Files and text from outside the tailnet wait this long for Prijať.
pub const ASK: Duration = Duration::from_secs(60);
/// A receive session nobody writes to ends.
pub const IDLE: Duration = Duration::from_secs(5 * 60);
/// A device seen this recently counts as there.
pub const ONLINE_MS: u64 = 3 * 60_000;
/// Reaching a device (TCP and TLS's handshake) takes at most this; its answer to a send then waits as long as its
/// user does (Accept, or Close on a text it shows at once), as LocalSend's own sender waits. Delete stops the wait.
pub const CONNECT: Duration = Duration::from_secs(5);
/// Telling a device a send ended takes at most this, also when it answers byte by byte.
pub const CANCEL: Duration = Duration::from_secs(3);
/// How long quitting may wait for stop(): it ends within CANCEL of being called, so the wait never cuts a /cancel.
pub const STOP: Duration = Duration::from_secs(4);

/// Tailscale's addresses: 100.64.0.0/10 and fd7a:115c:a1e0::/48.
/// The interfaces that are up and running (as Node's list of interfaces has them): a network that is down is no local
/// network to multicast on. None where the system does not say (every listed interface counts then).
#[cfg(unix)]
fn ifaces_up() -> Option<HashSet<String>> {
    // SAFETY: getifaddrs hands a list this walks once and frees with freeifaddrs.
    unsafe {
        let mut list: *mut libc::ifaddrs = std::ptr::null_mut();
        if libc::getifaddrs(&mut list) != 0 {
            return None;
        }
        let mut up = HashSet::new();
        let mut at = list;
        while !at.is_null() {
            let flags = (*at).ifa_flags as libc::c_int;
            if flags & libc::IFF_UP != 0 && flags & libc::IFF_RUNNING != 0 && !(*at).ifa_name.is_null() {
                up.insert(std::ffi::CStr::from_ptr((*at).ifa_name).to_string_lossy().into_owned());
            }
            at = (*at).ifa_next;
        }
        libc::freeifaddrs(list);
        Some(up)
    }
}
#[cfg(not(unix))]
fn ifaces_up() -> Option<HashSet<String>> {
    None
}

pub fn tailnet_ip(ip: &str) -> bool {
    match ip.parse::<IpAddr>() {
        Ok(IpAddr::V4(v)) => v.octets()[0] == 100 && (64..128).contains(&v.octets()[1]),
        Ok(IpAddr::V6(v)) => v.segments()[..3] == [0xfd7a, 0x115c, 0xa1e0],
        Err(_) => false,
    }
}

fn bare(ip: IpAddr) -> String {
    match ip {
        IpAddr::V6(v) => v.to_ipv4_mapped().map(|x| x.to_string()).unwrap_or_else(|| v.to_string()),
        IpAddr::V4(v) => v.to_string(),
    }
}

fn new_id() -> String {
    hex::encode(rand::random::<[u8; 12]>())
}

fn now_ms() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0)
}

/// A fingerprint that is a certificate's SHA-256, as LocalSend's.
fn cert_fp(s: &str) -> bool {
    s.len() == 64 && s.bytes().all(|b| b.is_ascii_hexdigit())
}
/// The key a device is kept under: a certificate's fingerprint in capitals, however it was written.
fn fp_key(s: &str) -> String {
    if cert_fp(s) {
        s.to_ascii_uppercase()
    } else {
        s.to_string()
    }
}
fn same_fp(a: Option<&str>, b: &str) -> bool {
    a.is_some_and(|a| a.eq_ignore_ascii_case(b))
}

/// A received name as a path under the downloads: LocalSend sends folders as „folder/file“; no part may climb out.
pub fn safe_parts(name: &str) -> Vec<String> {
    let parts: Vec<String> = name
        .split(['/', '\\'])
        .map(|p| p.chars().filter(|c| !(*c as u32 <= 0x1f || *c as u32 == 0x7f)).collect::<String>().trim().to_string())
        .filter(|p| !p.is_empty() && p != "." && p != "..")
        .map(|p| {
            let p = if p.starts_with('.') { format!("_{}", p.trim_start_matches('.')) } else { p };
            p.chars().take(180).collect()
        })
        .collect();
    if parts.is_empty() {
        vec!["subor".into()]
    } else {
        parts
    }
}

/// `name.ext` → (`name`, `.ext`), as Node's path.extname: a leading dot is no extension.
fn split_ext(name: &str) -> (&str, &str) {
    match name.rfind('.') {
        Some(i) if i > 0 => (&name[..i], &name[i..]),
        _ => (name, ""),
    }
}

/// A path as the system names it, without Windows' `\\?\` where it is not needed.
fn canon(p: &Path) -> io::Result<PathBuf> {
    let c = std::fs::canonicalize(p)?;
    #[cfg(windows)]
    {
        let s = c.to_string_lossy();
        if let Some(rest) = s.strip_prefix(r"\\?\") {
            if rest.as_bytes().get(1) == Some(&b':') {
                return Ok(PathBuf::from(rest));
            }
        }
    }
    Ok(c)
}

// ---------------------------------------------------------------- state

#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq)]
pub struct Who {
    pub fingerprint: String,
    pub alias: String,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Device {
    pub fingerprint: String,
    pub alias: String,
    pub ip: String,
    pub port: u16,
    pub protocol: String,
    pub device_type: Option<String>,
    pub device_model: Option<String>,
    pub via: String,
    pub seen: u64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub tailnet: Option<bool>,
    pub default: bool,
    pub chosen: bool,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct FileRec {
    pub name: String,
    #[serde(default)]
    pub size: u64,
    #[serde(rename = "type", default)]
    pub kind: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub path: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub done: Option<bool>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Target {
    pub fingerprint: String,
    pub alias: String,
    pub status: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub note: Option<String>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Item {
    pub id: String,
    pub at: u64,
    pub dir: String,
    pub device: Who,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub text: Option<String>,
    pub status: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub got: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub total: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub files: Option<Vec<FileRec>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub targets: Option<Vec<Target>>,
    #[serde(flatten)]
    pub extra: Map<String, Value>,
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct St {
    fingerprint: String,
    lan: bool,
    lan_chosen: bool,
    devices: IndexMap<String, Device>,
    items: Vec<Item>,
    tls: Option<Identity>,
    #[serde(flatten)]
    extra: Map<String, Value>,
}

fn num(v: &Value) -> Option<f64> {
    match v {
        Value::Number(n) => n.as_f64(),
        Value::String(s) => s.trim().parse().ok(),
        _ => None,
    }
}
fn s_of(v: &Value) -> Option<String> {
    v.as_str().map(str::to_string)
}

/// The state file as an earlier build (also the Electron shell's localsend.js) wrote it; what cannot be read is left out.
fn load_state(path: &Path) -> St {
    let v: Value = std::fs::read(path).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or(Value::Null);
    let o = v.as_object().cloned().unwrap_or_default();
    let devices = o
        .get("devices")
        .and_then(Value::as_object)
        .map(|m| m.values().filter_map(|d| serde_json::from_value::<Device>(fix_device(d)).ok()).map(|d| (d.fingerprint.clone(), d)).collect())
        .unwrap_or_default();
    let items = o
        .get("items")
        .and_then(Value::as_array)
        .map(|a| a.iter().filter_map(|i| serde_json::from_value::<Item>(i.clone()).ok()).collect())
        .unwrap_or_default();
    let mut extra = o.clone();
    for k in ["fingerprint", "lan", "lanChosen", "devices", "items", "tls"] {
        extra.remove(k);
    }
    St {
        fingerprint: o.get("fingerprint").and_then(s_of).unwrap_or_else(new_id),
        lan: o.get("lan").and_then(Value::as_bool).unwrap_or(true),
        lan_chosen: o.get("lanChosen").and_then(Value::as_bool).unwrap_or(false),
        devices,
        items,
        tls: o.get("tls").and_then(|t| serde_json::from_value(t.clone()).ok()),
        extra,
    }
}
/// A device record with the fields serde wants, from one that may miss some (an older build's).
fn fix_device(d: &Value) -> Value {
    let mut d = d.as_object().cloned().unwrap_or_default();
    let port = d.get("port").and_then(num).unwrap_or(PORT as f64) as u16;
    d.insert("port".into(), json!(port));
    let seen = d.get("seen").and_then(num).unwrap_or(0.0) as u64;
    d.insert("seen".into(), json!(seen));
    for (k, def) in [("alias", ""), ("ip", ""), ("protocol", "https"), ("via", "lan")] {
        if !d.get(k).is_some_and(Value::is_string) {
            d.insert(k.into(), json!(def));
        }
    }
    for k in ["default", "chosen"] {
        let b = d.get(k).and_then(Value::as_bool).unwrap_or(false);
        d.insert(k.into(), json!(b));
    }
    Value::Object(d)
}

// ---------------------------------------------------------------- options

/// What `tailscale status` says: this machine's address (None when Tailscale is not running) and the other devices.
#[derive(Clone, Debug, Default)]
pub struct Tailnet {
    pub self_ip: Option<String>,
    pub peers: Vec<TailPeer>,
}
#[derive(Clone, Debug, Default)]
pub struct TailPeer {
    pub ip: Option<String>,
    pub online: bool,
    pub name: String,
}

pub type TailnetFn = Arc<dyn Fn() -> BoxFuture<'static, Result<Tailnet, String>> + Send + Sync>;
pub type TrustedFn = Arc<dyn Fn(&str, Option<&str>) -> bool + Send + Sync>;

/// Tests hold a file operation the way a slow disk would, or fail it: `op` is `claim` (making a name),
/// `claim-close` (closing it), `part-open` and `part-close` (a received file), `rename` (naming it), before it
/// happens; and `listen` before and `listened` after a bind (the path is the address).
pub trait Hooks: Send + Sync {
    fn before(&self, op: &'static str, path: &Path) -> BoxFuture<'static, io::Result<()>>;
}

pub struct Options {
    /// Where received files go.
    pub dir: PathBuf,
    /// The board's JSON.
    pub state_path: PathBuf,
    pub alias: String,
    pub device_model: String,
    pub tailnet: TailnetFn,
    pub on_event: Arc<dyn Fn(Value) + Send + Sync>,
    pub log: Arc<dyn Fn(String) + Send + Sync>,
    /// For tests: the port, extra addresses to listen on, who counts as the tailnet's (default: a device tailnet()
    /// lists, over this machine's Tailscale address), the port probes ask, the local network's default.
    pub port: u16,
    pub probe_port: u16,
    /// Where scans look for another Weft's board besides probe_port (a device may run both): every port a board may hold.
    pub board_ports: Vec<u16>,
    pub hosts: Vec<String>,
    pub trusted: Option<TrustedFn>,
    pub lan: Option<bool>,
    pub hooks: Option<Arc<dyn Hooks>>,
}
impl Options {
    pub fn new(dir: PathBuf, state_path: PathBuf, alias: String) -> Self {
        Options {
            dir,
            state_path,
            alias,
            device_model: "Weft".into(),
            tailnet: Arc::new(|| Box::pin(async { Ok(Tailnet::default()) })),
            on_event: Arc::new(|_| {}),
            log: Arc::new(|_| {}),
            port: LISTEN_PORT,
            probe_port: PORT,
            board_ports: (0..TRIES).map(|i| LISTEN_PORT + i).collect(),
            hosts: vec![],
            trusted: None,
            lan: None,
            hooks: None,
        }
    }
}

// ---------------------------------------------------------------- the board

struct SFile {
    token: String,
    index: usize,
    name: String,
    sha256: Option<String>,
    done: bool,
    busy: bool,
}
struct SessM {
    touched: Instant,
    streams: HashMap<u64, CancellationToken>,
    files: IndexMap<String, SFile>,
}
/// The one transfer being received.
struct Sess {
    id: String,
    ip: String,
    local: String,
    item: String,
    m: Mutex<SessM>,
}

struct Asking {
    id: String,
    device: Who,
    count: usize,
    size: u64,
    over_lan: bool,
    names: Vec<String>,
    text: Option<String>,
    tx: Option<tokio::sync::oneshot::Sender<bool>>,
}
impl Asking {
    fn resolve(&mut self, yes: bool) {
        if let Some(tx) = self.tx.take() {
            let _ = tx.send(yes);
        }
    }
}

struct Mc {
    sock: Arc<UdpSocket>,
    /// interface → the address it hears the group by
    joined: IndexMap<String, Ipv4Addr>,
    /// joined interfaces whose address went away: the kernel keeps them in the group
    away: IndexMap<String, Ipv4Addr>,
    out: tokio::sync::mpsc::UnboundedSender<Vec<u8>>,
    tasks: Vec<tokio::task::JoinHandle<()>>,
}
impl Drop for Mc {
    fn drop(&mut self) {
        for t in &self.tasks {
            t.abort();
        }
    }
}

struct Server {
    close: CancellationToken,
    task: tokio::task::JoinHandle<()>,
}

struct Core {
    st: St,
    self_ip: Option<String>,
    /// the tailnet's devices at the last scan
    peer_ips: HashSet<String>,
    listening_on: Vec<String>,
    port: u16,
    listen_error: String,
    servers: Vec<Server>,
    mc: Option<Mc>,
    /// scans started; the newest that answered or failed (an older answer is stale); the one whose answer is in use
    scans: u64,
    latest: u64,
    applied: u64,
    session: Option<Arc<Sess>>,
    asking: Option<Asking>,
    /// item id → its send, which Delete and stop() cancel
    running: HashMap<String, CancellationToken>,
    /// every upload being received, which stop() cuts off
    streams: HashMap<u64, CancellationToken>,
    confirming: HashSet<String>,
    stopped: bool,
    told: String,
    state_timer: bool,
    save_gen: u64,
}

struct Inner {
    o: Options,
    core: Mutex<Core>,
    /// Ends every connection and server at stop().
    stop: CancellationToken,
    jobs: TaskTracker,
    sends: TaskTracker,
    conns: TaskTracker,
    saving: tokio::sync::Mutex<()>,
    listening: tokio::sync::Mutex<()>,
    server_tls: Arc<rustls::ServerConfig>,
    client_tls: Arc<rustls::ClientConfig>,
    next: AtomicU64,
}

/// The board; cheap to clone.
#[derive(Clone)]
pub struct Board(Arc<Inner>);

struct HErr {
    status: u16,
    message: String,
}
fn herr(status: u16, message: &str) -> HErr {
    HErr { status, message: message.into() }
}

type Res = Response<Full<Bytes>>;
fn reply(code: u16, body: Option<Value>, close: bool) -> Res {
    let mut r = Response::builder().status(code);
    if close {
        r = r.header("connection", "close");
    }
    match body {
        Some(b) => r.header("content-type", "application/json").body(Full::new(Bytes::from(b.to_string()))),
        None => r.body(Full::new(Bytes::new())),
    }
    .unwrap()
}
fn msg(code: u16, m: &str) -> Res {
    reply(code, Some(json!({ "message": m })), false)
}

#[derive(Clone)]
struct ConnInfo {
    ip: String,
    local: String,
    proven: Option<String>,
}

impl Board {
    /// Loads the state (or starts one), with a certificate TLS takes.
    pub fn new(o: Options) -> Board {
        let mut st = load_state(&o.state_path);
        if !st.lan_chosen {
            st.lan = o.lan.unwrap_or(true); // an earlier build saved its default (off), not Karchi's choice
        }
        // An earlier build made about one certificate in 256 that TLS refuses: such a board never listened, so it
        // gets a new one.
        if !st.tls.as_ref().is_some_and(tls::usable) {
            let id = tls::make_identity();
            st.fingerprint = id.fingerprint.clone();
            st.tls = Some(id);
        }
        for it in &mut st.items {
            // the app quit midway: the item and every device it had not finished with
            if it.status != "sending" && it.status != "receiving" {
                continue;
            }
            it.status = "stopped".into();
            for t in it.targets.iter_mut().flatten() {
                if ["connecting", "sending", "waiting"].contains(&t.status.as_str()) {
                    t.status = "stopped".into();
                }
            }
        }
        // State of an earlier version may hold one certificate under two spellings: one record (the HTTPS one, which
        // pins the certificate, else the newer), a default only if both were.
        let mut devices: IndexMap<String, Device> = IndexMap::new();
        for d in std::mem::take(&mut st.devices).into_values() {
            let k = fp_key(&d.fingerprint);
            match devices.get(&k) {
                Some(had) => {
                    let better = if (had.protocol == "https") != (d.protocol == "https") {
                        if had.protocol == "https" { had.clone() } else { d.clone() }
                    } else if had.seen > d.seen {
                        had.clone()
                    } else {
                        d.clone()
                    };
                    let merged = Device { fingerprint: k.clone(), default: had.default && d.default, chosen: had.chosen || d.chosen || had.default != d.default, ..better };
                    devices.insert(k, merged);
                }
                None => {
                    devices.insert(k.clone(), Device { fingerprint: k, ..d });
                }
            }
        }
        // A record of an earlier build has no `tailnet`: that build took any address of Tailscale's range for the
        // tailnet, so its defaults wait until a scan shows them on the tailnet again; what Karchi clicked stays.
        for d in devices.values_mut() {
            if d.tailnet.is_none() {
                d.tailnet = Some(false);
                if !d.chosen {
                    d.default = false;
                }
            }
        }
        st.devices = devices;
        let id = st.tls.clone().unwrap();
        let server_tls = tls::server_config(&id).expect("a usable certificate");
        let client_tls = tls::client_config(&id).expect("a usable certificate");
        let port = o.port;
        Board(Arc::new(Inner {
            core: Mutex::new(Core {
                st,
                self_ip: None,
                peer_ips: HashSet::new(),
                listening_on: vec![],
                port,
                listen_error: String::new(),
                servers: vec![],
                mc: None,
                scans: 0,
                latest: 0,
                applied: 0,
                session: None,
                asking: None,
                running: HashMap::new(),
                streams: HashMap::new(),
                confirming: HashSet::new(),
                stopped: false,
                told: String::new(),
                state_timer: false,
                save_gen: 0,
            }),
            o,
            stop: CancellationToken::new(),
            jobs: TaskTracker::new(),
            sends: TaskTracker::new(),
            conns: TaskTracker::new(),
            saving: tokio::sync::Mutex::new(()),
            listening: tokio::sync::Mutex::new(()),
            server_tls,
            client_tls,
            next: AtomicU64::new(1),
        }))
    }

    pub async fn start(&self) {
        let _ = tokio::fs::create_dir_all(&self.0.o.dir).await;
        self.scan().await;
    }
    pub async fn scan(&self) {
        self.0.clone().scan().await
    }
    /// The page's view: where it listens, the devices, the items and a question waiting for Prijať.
    pub fn state(&self) -> Value {
        snapshot(&self.0, &self.0.lock())
    }
    pub fn info(&self) -> Value {
        self.0.info(&self.0.lock())
    }
    pub fn port(&self) -> u16 {
        self.0.lock().port
    }
    pub fn fingerprint(&self) -> String {
        self.0.lock().st.fingerprint.clone()
    }
    pub fn dir(&self) -> PathBuf {
        self.0.o.dir.clone()
    }
    /// One board item to every default device (or `to`, fingerprints): `{ id }`, or `{ error: "no-device" }`.
    pub fn send(&self, files: Option<Vec<FileRec>>, text: Option<String>, to: Option<Vec<String>>) -> Value {
        self.0.send(files, text, to)
    }
    /// Sends an item again to the devices it did not reach.
    pub fn retry(&self, id: &str) -> bool {
        self.0.retry(id)
    }
    pub async fn set_lan(&self, on: bool) {
        self.0.clone().set_lan(on).await
    }
    pub fn set_default(&self, fp: &str, on: bool) {
        let i = &self.0;
        {
            let mut c = i.lock();
            let Some(d) = c.st.devices.get_mut(&fp_key(fp)) else { return };
            d.default = on;
            d.chosen = true;
            i.save(&mut c);
        }
        i.emit("state", Map::new());
    }
    pub fn forget(&self, fp: &str) {
        let i = &self.0;
        {
            let mut c = i.lock();
            c.st.devices.shift_remove(&fp_key(fp));
            i.save(&mut c);
        }
        i.emit("state", Map::new());
    }
    /// Deletes an item from the board; one still going out (or waiting for the device's answer) is stopped with it.
    pub fn remove(&self, id: &str) -> Option<Item> {
        let i = &self.0;
        let gone = {
            let mut c = i.lock();
            let at = c.st.items.iter().position(|x| x.id == id)?;
            if c.st.items[at].status == "receiving" {
                return None;
            }
            if let Some(t) = c.running.get(id) {
                t.cancel();
            }
            let gone = c.st.items.remove(at);
            i.save(&mut c);
            gone
        };
        i.emit("state", Map::new());
        Some(gone)
    }
    /// Prijať (yes) or not for the question waiting.
    pub fn respond(&self, id: &str, yes: bool) {
        let mut c = self.0.lock();
        if c.asking.as_ref().is_some_and(|a| a.id == id) {
            c.asking.take().unwrap().resolve(yes);
        }
    }
    /// A received or sent file's path, for the shell to open; never a path the window names.
    pub fn file_of(&self, id: &str, index: usize) -> Option<PathBuf> {
        let c = self.0.lock();
        let it = c.st.items.iter().find(|x| x.id == id)?;
        let f = it.files.as_ref()?.get(index)?;
        let p = f.path.as_ref()?;
        (f.done == Some(true) || it.dir == "out").then(|| PathBuf::from(p))
    }
    /// A multicast announcement heard from `from` (tests call it directly).
    pub fn on_multicast(&self, buf: &[u8], from: IpAddr) {
        self.0.on_multicast(buf, from)
    }
    /// Ends everything: writes the state, tells the devices it was sending to, closes. Ends within CANCEL.
    pub async fn stop(&self) {
        self.0.clone().stop().await
    }
}

fn snapshot(i: &Inner, c: &Core) -> Value {
    let now = now_ms();
    let mut devices: Vec<&Device> = c.st.devices.values().collect();
    devices.sort_by_key(|d| std::cmp::Reverse(d.seen));
    let devices: Vec<Value> = devices
        .into_iter()
        .map(|d| {
            let mut v = serde_json::to_value(d).unwrap();
            v["online"] = json!(now.saturating_sub(d.seen) < ONLINE_MS);
            v
        })
        .collect();
    let wanted = i.wanted(c);
    json!({
        // Listening only where the setting wants it: while it moves (Tailscale only ↔ every interface), not yet.
        "me": {
            "alias": i.o.alias, "port": c.port, "lan": c.st.lan,
            "multicast": c.mc.as_ref().is_some_and(|m| !m.joined.is_empty()),
            "tailnet": c.self_ip.is_some(),
            "listening": !c.listening_on.is_empty() && c.listening_on == wanted,
            "error": c.listen_error, "dir": i.o.dir.to_string_lossy(),
        },
        "devices": devices,
        "items": c.st.items,
        "ask": c.asking.as_ref().map(|a| json!({ "id": a.id, "device": a.device, "count": a.count, "size": a.size, "names": a.names, "text": a.text })),
    })
}

impl Inner {
    fn lock(&self) -> MutexGuard<'_, Core> {
        self.core.lock().unwrap_or_else(|e| e.into_inner())
    }
    fn log(&self, s: String) {
        (self.o.log)(s)
    }
    fn info(&self, c: &Core) -> Value {
        json!({ "alias": self.o.alias, "version": VERSION, "deviceModel": self.o.device_model, "deviceType": "desktop",
            "fingerprint": c.st.fingerprint, "port": c.port, "protocol": "https", "download": false })
    }
    /// Where the board listens: in the local network on every interface, else on its Tailscale address (and hosts).
    fn wanted(&self, c: &Core) -> Vec<String> {
        if c.st.lan {
            return vec!["0.0.0.0".into()];
        }
        let mut v: Vec<String> = vec![];
        for h in c.self_ip.iter().chain(self.o.hosts.iter()) {
            if !v.contains(h) {
                v.push(h.clone());
            }
        }
        v
    }
    /// Whether the board listens where a request came in: off the local network only on its Tailscale address (and
    /// hosts); once stopping, nowhere (a request let in then would outlive stop()).
    fn heard(&self, c: &Core, local: &str) -> bool {
        !c.stopped && (c.st.lan || c.self_ip.as_deref() == Some(local) || self.o.hosts.iter().any(|h| h == local))
    }
    /// A device of the tailnet is one tailnet() lists, and what it sends comes in over this machine's Tailscale
    /// address (local; None when the board itself dialled it): in a local network a device may hold an address of
    /// Tailscale's range, and over the Tailscale address only a listed one gets an answer back.
    fn trusted(&self, c: &Core, ip: &str, local: Option<&str>) -> bool {
        match &self.o.trusted {
            Some(f) => f(ip, local),
            None => c.peer_ips.contains(ip) && local.is_none_or(|l| c.self_ip.as_deref() == Some(l)),
        }
    }

    fn save(self: &Arc<Self>, c: &mut Core) {
        if c.stopped {
            return; // stop() wrote the last state
        }
        c.save_gen += 1;
        let g = c.save_gen;
        let me = self.clone();
        tokio::spawn(async move {
            tokio::time::sleep(Duration::from_millis(300)).await;
            if me.lock().save_gen == g {
                me.flush().await;
            }
        });
    }
    /// One write at a time (two would race for the .tmp file).
    async fn flush(&self) {
        let _w = self.saving.lock().await;
        let data = {
            let c = self.lock();
            if c.stopped {
                return;
            }
            serde_json::to_vec(&c.st).unwrap_or_default()
        };
        let p = &self.o.state_path;
        let tmp = PathBuf::from(format!("{}.tmp", p.display()));
        let r = async {
            write_private(&tmp, &data).await?;
            tokio::fs::rename(&tmp, p).await
        }
        .await;
        if let Err(e) = r {
            self.log(format!("board save {e}"));
        }
    }

    /// The page hears each state once: a state event that would repeat the last one it heard is not sent.
    fn emit(&self, typ: &str, extra: Map<String, Value>) {
        let ev = {
            let mut c = self.lock();
            if c.stopped {
                return;
            }
            let state = snapshot(self, &c);
            let now = state.to_string();
            if typ == "state" && now == c.told {
                return;
            }
            c.told = now;
            let mut ev = Map::new();
            ev.insert("type".into(), json!(typ));
            ev.insert("state".into(), state);
            ev.extend(extra);
            Value::Object(ev)
        };
        (self.o.on_event)(ev);
    }
    /// Progress comes in many small pieces: the window hears of it at most four times a second.
    fn soon(self: &Arc<Self>, c: &mut Core) {
        if c.state_timer {
            return;
        }
        c.state_timer = true;
        let me = self.clone();
        tokio::spawn(async move {
            tokio::time::sleep(Duration::from_millis(250)).await;
            me.lock().state_timer = false;
            me.emit("state", Map::new());
        });
    }
    fn emit_soon(self: &Arc<Self>) {
        let mut c = self.lock();
        self.soon(&mut c);
    }

    fn call_opts(&self, c: &Core, fingerprint: &str, mut o: Opts) -> Opts {
        o.tls = Some(self.client_tls.clone());
        // A device known by a certificate's fingerprint (64 hex digits, as LocalSend's) must show that certificate again.
        o.expect = cert_fp(fingerprint).then(|| fingerprint.to_string());
        let _ = c;
        o
    }

    /// A device that announced itself, registered or answered a probe; keyed by its fingerprint. Devices of the
    /// tailnet are default targets from the start, ones of the local network only once Karchi says so. `proven` is the
    /// hash of the certificate the claim came with (the client certificate of its request, or the server's of our
    /// probe).
    fn remember(self: &Arc<Self>, c: &mut Core, body: &Value, ip: &str, how: &str, proven: Option<&str>, local: Option<&str>) -> Option<Device> {
        if c.stopped {
            return None;
        }
        let port_in_body = body.get("port").and_then(num).filter(|p| *p > 0.0 && *p < 65536.0).map(|p| p as u16);
        let named = body.get("fingerprint").and_then(|v| v.as_str().map(str::to_string)).filter(|s| !s.is_empty());
        let fp = fp_key(&named.unwrap_or_else(|| format!("{ip}:{}", port_in_body.unwrap_or(PORT))));
        if fp == c.st.fingerprint {
            return None;
        }
        let was = c.st.devices.get(&fp).cloned();
        let port = port_in_body.or(was.as_ref().map(|w| w.port)).unwrap_or(PORT);
        let protocol = match body.get("protocol").and_then(Value::as_str) {
            Some("https") => "https".to_string(),
            Some("http") => "http".to_string(),
            _ => was.as_ref().map(|w| w.protocol.clone()).unwrap_or_else(|| "https".into()),
        };
        // A device known by its certificate moves (address, port) or drops encryption only on a claim that certificate
        // proves. Anyone can name its fingerprint (LocalSend announces it), so another claim only makes us ask the
        // claimed address over HTTPS, pinned to that certificate, and changes nothing meanwhile.
        let via = if how != "multicast" && self.trusted(c, ip, local) { "tailnet" } else { "lan" }; // multicast never crosses Tailscale
        if let Some(w) = &was {
            if cert_fp(&fp) && w.protocol == "https" && !same_fp(proven, &fp) {
                if w.ip != ip || w.port != port || protocol != "https" {
                    self.confirm(c, &fp, ip, port);
                    return None;
                }
                let d = c.st.devices.get_mut(&fp).unwrap();
                d.seen = now_ms();
                let d = d.clone();
                self.save(c);
                return Some(d);
            }
            // One of his devices without a certificate (LocalSend over HTTP) has nothing to prove itself with: only
            // the tailnet moves or renames it; from outside, its name is someone else's claim.
            if w.tailnet == Some(true) && via != "tailnet" && !same_fp(proven, &fp) {
                return None;
            }
        }
        let field = |k: &str| body.get(k).and_then(Value::as_str).filter(|s| !s.is_empty()).map(str::to_string);
        let alias: String = field("alias").or(was.as_ref().map(|w| w.alias.clone()).filter(|a| !a.is_empty())).unwrap_or_else(|| ip.to_string()).chars().take(80).collect();
        let dev = Device {
            fingerprint: fp.clone(),
            alias,
            ip: ip.to_string(),
            port,
            protocol,
            device_type: field("deviceType").or(was.as_ref().and_then(|w| w.device_type.clone())),
            device_model: field("deviceModel").or(was.as_ref().and_then(|w| w.device_model.clone())),
            via: via.into(),
            seen: now_ms(),
            // once seen on the tailnet, Karchi's own
            tailnet: Some(was.as_ref().is_some_and(|w| w.tailnet == Some(true)) || via == "tailnet"),
            // Seen on the tailnet it becomes a default, unless Karchi took it off himself; never the other way by itself.
            default: match &was {
                Some(w) => w.default || (!w.chosen && via == "tailnet"),
                None => via == "tailnet",
            },
            chosen: was.as_ref().is_some_and(|w| w.chosen),
        };
        c.st.devices.insert(fp, dev.clone());
        self.save(c);
        if was.as_ref().is_none_or(|w| w.ip != ip || w.alias != dev.alias) {
            self.log(format!("board device {how} {} {ip}", dev.alias));
        }
        Some(dev)
    }

    /// Whether the device of a certificate now answers at another address: a register there that must show it.
    fn confirm(self: &Arc<Self>, c: &mut Core, fp: &str, ip: &str, port: u16) {
        let key = format!("{fp} {ip} {port}");
        if c.stopped || !c.confirming.insert(key.clone()) {
            return;
        }
        let me = self.clone();
        let (fp, ip) = (fp.to_string(), ip.to_string());
        let o = self.call_opts(c, &fp, Opts { payload: Payload::Json(self.info(c)), idle: Some(Duration::from_secs(3)), ..Default::default() });
        tokio::spawn(async move {
            let r = net::request(&Dev { ip: ip.clone(), port, https: true }, "POST", &format!("{API}/register"), o).await;
            if let Ok(r) = r {
                if r.status == 200 && r.data.is_object() {
                    let mut body = r.data.clone();
                    body["fingerprint"] = json!(fp);
                    body["port"] = json!(port);
                    body["protocol"] = json!("https");
                    let mut c = me.lock();
                    if me.remember(&mut c, &body, &ip, "confirm", r.proven.as_deref(), None).is_some() {
                        me.soon(&mut c);
                    }
                }
            }
            me.lock().confirming.remove(&key);
        });
    }

    fn add_item(self: &Arc<Self>, c: &mut Core, it: Item) -> Item {
        c.st.items.insert(0, it.clone());
        c.st.items.truncate(MAX_ITEMS);
        self.save(c);
        it
    }
    fn item<'a>(c: &'a mut Core, id: &str) -> Option<&'a mut Item> {
        c.st.items.iter_mut().find(|x| x.id == id)
    }

    // ---------------------------------------------------------------- receiving

    async fn handle(self: Arc<Self>, req: Request<Incoming>, ci: ConnInfo) -> Res {
        let not_here = || reply(403, Some(json!({ "message": "Not listening here" })), true);
        // Off the local network, what still comes over it (on a connection kept open from before) is refused.
        if !self.heard(&self.lock(), &ci.local) {
            return not_here();
        }
        let path = req.uri().path().to_string();
        let query: HashMap<String, String> = req.uri().query().map(url_query).unwrap_or_default();
        let route = format!("{} {}", req.method(), path);
        let r: Result<Res, HErr> = async {
            if route == format!("GET {API}/info") {
                return Ok(reply(200, Some(self.info(&self.lock())), false));
            }
            if route == format!("POST {API}/register") {
                let data = read_body(req.into_body(), 1 << 20).await?;
                let mut c = self.lock();
                if !self.heard(&c, &ci.local) {
                    return Ok(not_here()); // switched off meanwhile
                }
                let body: Value = parse_json(&data)?;
                let claimed = body.get("fingerprint").and_then(Value::as_str).unwrap_or("");
                if (ci.proven.is_none() || same_fp(ci.proven.as_deref(), claimed)) && self.remember(&mut c, &body, &ci.ip, "register", ci.proven.as_deref(), Some(&ci.local)).is_some() {
                    self.soon(&mut c);
                }
                return Ok(reply(200, Some(self.info(&c)), false));
            }
            if route == format!("POST {API}/prepare-upload") {
                return self.clone().prepare(req.into_body(), &ci).await;
            }
            if route == format!("POST {API}/upload") {
                return Ok(self.clone().upload(req.into_body(), &query, &ci).await);
            }
            if route == format!("POST {API}/cancel") {
                let s = self.lock().session.clone();
                if let Some(s) = s.filter(|s| Some(&s.id) == query.get("sessionId") && s.ip == ci.ip) {
                    self.end_session(&s, "cancelled");
                }
                return Ok(reply(200, None, false));
            }
            Ok(reply(404, None, false))
        }
        .await;
        r.unwrap_or_else(|e| {
            self.log(format!("board request {}", e.message));
            msg(e.status, &e.message)
        })
    }

    fn session_live(c: &Core) -> bool {
        c.session.as_ref().is_some_and(|s| s.m.lock().unwrap().touched.elapsed() < IDLE)
    }
    /// A transfer over an address the board stopped listening on cannot go on: its next file would be refused.
    fn drop_unheard(self: &Arc<Self>) {
        let s = {
            let c = self.lock();
            c.session.clone().filter(|s| !self.heard(&c, &s.local) && s.m.lock().unwrap().streams.is_empty())
        };
        if let Some(s) = s {
            self.end_session(&s, "stopped");
        }
    }

    async fn prepare(self: Arc<Self>, body: Incoming, ci: &ConnInfo) -> Result<Res, HErr> {
        let data = read_body(body, 1 << 20).await?;
        if !self.heard(&self.lock(), &ci.local) {
            return Ok(reply(403, Some(json!({ "message": "Not listening here" })), true)); // switched off meanwhile
        }
        let body: Value = parse_json(&data)?;
        let files: Vec<&Value> = body
            .get("files")
            .and_then(Value::as_object)
            .map(|m| m.values().filter(|f| f.get("id").is_some_and(Value::is_string) && f.get("fileName").is_some_and(Value::is_string)).collect())
            .unwrap_or_default();
        let info = body.get("info").filter(|i| !i.is_null() && *i != &Value::Bool(false));
        let Some(info) = info else { return Ok(msg(400, "Invalid body")) };
        if files.is_empty() {
            return Ok(msg(400, "Invalid body"));
        }
        let claimed = info.get("fingerprint").and_then(Value::as_str).unwrap_or("");
        if ci.proven.is_some() && !same_fp(ci.proven.as_deref(), claimed) {
            return Ok(msg(403, "Fingerprint does not match the client certificate"));
        }
        let text = (files.len() == 1 && files[0].get("fileType").and_then(Value::as_str).is_some_and(|t| t.starts_with("text/")))
            .then(|| files[0].get("preview").and_then(Value::as_str))
            .flatten()
            .map(|t| t.chars().take(100_000).collect::<String>());
        let size: u64 = files.iter().map(|f| f.get("size").and_then(num).unwrap_or(0.0).max(0.0) as u64).sum();
        let ask_rx = {
            let mut c = self.lock();
            // His own device may also come over the local network, proving the certificate it showed on the tailnet.
            let own = self.trusted(&c, &ci.ip, Some(&ci.local)) || ci.proven.as_ref().is_some_and(|p| c.st.devices.get(&fp_key(p)).is_some_and(|d| d.tailnet == Some(true)));
            let dev = self.remember(&mut c, info, &ci.ip, "upload", ci.proven.as_deref(), Some(&ci.local));
            let who = dev.map(|d| Who { fingerprint: d.fingerprint, alias: d.alias }).unwrap_or(Who { fingerprint: String::new(), alias: ci.ip.clone() });
            // A question to Karchi holds back only others from outside; his own devices go on.
            if (c.asking.is_some() && !own) || (text.is_none() && Self::session_live(&c)) {
                return Ok(msg(409, "Blocked by another session"));
            }
            // Files and text from outside the tailnet wait for Prijať.
            let rx = if !own {
                let (tx, rx) = tokio::sync::oneshot::channel();
                let qid = new_id();
                c.asking = Some(Asking {
                    id: qid.clone(),
                    device: who.clone(),
                    count: files.len(),
                    size,
                    over_lan: c.self_ip.as_deref() != Some(&ci.local),
                    names: if text.is_none() { files.iter().take(5).map(|f| f["fileName"].as_str().unwrap().to_string()).collect() } else { vec![] },
                    text: text.as_ref().map(|t| t.chars().take(300).collect()),
                    tx: Some(tx),
                });
                Some((rx, qid))
            } else {
                None
            };
            (rx, who)
        };
        let (rx, who) = ask_rx;
        if let Some((rx, qid)) = rx {
            self.emit("ask", Map::new());
            let ok = tokio::time::timeout(ASK, rx).await.ok().and_then(Result::ok).unwrap_or(false);
            {
                // answered, it is gone from the board at once (respond, set_lan, stop); after the time limit only now
                let mut c = self.lock();
                if c.asking.as_ref().is_some_and(|a| a.id == qid) {
                    c.asking = None;
                }
            }
            self.emit("state", Map::new());
            if !ok {
                return Ok(msg(403, "Rejected"));
            }
            if text.is_none() && Self::session_live(&self.lock()) {
                return Ok(msg(409, "Blocked by another session"));
            }
        }
        if let Some(text) = text {
            let item = {
                let mut c = self.lock();
                self.add_item(&mut c, Item { id: new_id(), at: now_ms(), dir: "in".into(), device: who, text: Some(text), status: "done".into(), got: None, total: None, files: None, targets: None, extra: Map::new() })
            };
            let mut ex = Map::new();
            ex.insert("item".into(), serde_json::to_value(&item).unwrap());
            self.emit("arrived", ex);
            return Ok(reply(204, None, false));
        }
        let old = self.lock().session.clone();
        if let Some(s) = old {
            self.end_session(&s, "stopped");
        }
        let id = new_id();
        let recs: Vec<FileRec> = files
            .iter()
            .map(|f| FileRec {
                name: safe_parts(f["fileName"].as_str().unwrap()).join("/"),
                size: f.get("size").and_then(num).unwrap_or(0.0).max(0.0) as u64,
                kind: f.get("fileType").map(|t| t.as_str().map(str::to_string).unwrap_or_else(|| if t.is_null() { String::new() } else { t.to_string() })).unwrap_or_default(),
                path: None,
                done: None,
            })
            .collect();
        let mut sfiles = IndexMap::new();
        for (i, f) in files.iter().enumerate() {
            sfiles.insert(
                f["id"].as_str().unwrap().to_string(),
                SFile { token: new_id(), index: i, name: f["fileName"].as_str().unwrap().to_string(), sha256: f.get("sha256").and_then(Value::as_str).map(str::to_lowercase), done: false, busy: false },
            );
        }
        let tokens: Map<String, Value> = sfiles.iter().map(|(k, f)| (k.clone(), json!(f.token))).collect();
        {
            let mut c = self.lock();
            let item = self.add_item(&mut c, Item { id: new_id(), at: now_ms(), dir: "in".into(), device: who, text: None, status: "receiving".into(), got: Some(0), total: Some(size), files: Some(recs), targets: None, extra: Map::new() });
            c.session = Some(Arc::new(Sess { id: id.clone(), ip: ci.ip.clone(), local: ci.local.clone(), item: item.id, m: Mutex::new(SessM { touched: Instant::now(), streams: HashMap::new(), files: sfiles }) }));
        }
        self.emit("state", Map::new());
        Ok(reply(200, Some(json!({ "sessionId": id, "files": tokens })), false))
    }

    async fn upload(self: Arc<Self>, body: Incoming, q: &HashMap<String, String>, ci: &ConnInfo) -> Res {
        let (Some(sid), Some(fid), Some(token)) = (q.get("sessionId"), q.get("fileId"), q.get("token")) else {
            return msg(400, "Missing parameters");
        };
        let s = {
            let c = self.lock();
            match c.session.clone().filter(|s| &s.id == sid) {
                Some(s) => s,
                None => return msg(if Self::session_live(&c) { 409 } else { 403 }, "Invalid session"),
            }
        };
        let n = self.next.fetch_add(1, Ordering::Relaxed);
        let cancel = CancellationToken::new();
        let done = {
            let mut m = s.m.lock().unwrap();
            let ok = m.files.get(fid).is_some_and(|f| &f.token == token) && s.ip == ci.ip;
            if !ok {
                return msg(403, "Invalid token or IP address");
            }
            let f = m.files.get_mut(fid).unwrap();
            if f.done {
                true
            } else if f.busy {
                // One upload of a file at a time (LocalSend sends each once): a second would land beside the first.
                return msg(409, "Already receiving this file");
            } else {
                f.busy = true;
                m.touched = Instant::now();
                // This session's transfer until it ends here: meanwhile nothing ends the session for it (end_session
                // still cuts it off) and no other starts. stop() waits for it, so a quit leaves no half file behind.
                m.streams.insert(n, cancel.clone());
                false
            }
        };
        if done {
            let _ = body.collect().await;
            return reply(200, None, false);
        }
        self.lock().streams.insert(n, cancel.clone());
        let job = self.jobs.track_future(self.clone().receive(s.clone(), fid.clone(), body, n, cancel));
        let (status, message) = job.await;
        if let Some(f) = s.m.lock().unwrap().files.get_mut(fid) {
            f.busy = false;
        }
        self.lock().streams.remove(&n);
        match message {
            Some(m) => msg(status, &m),
            None => reply(status, None, false),
        }
    }

    async fn hook(&self, op: &'static str, p: &Path) -> io::Result<()> {
        match &self.o.hooks {
            Some(h) => h.before(op, p).await,
            None => Ok(()),
        }
    }

    /// Claims a file name nobody has (adds „ (1)“ before the extension) by creating it empty. Folders are made one by
    /// one, and one that is a link (made by someone else) is refused before anything is made behind it.
    async fn claim(&self, parts: &[String]) -> Result<PathBuf, HErr> {
        let io = |e: io::Error| herr(500, &e.to_string());
        tokio::fs::create_dir_all(&self.o.dir).await.map_err(io)?;
        let root = canon(&self.o.dir).map_err(io)?;
        let mut folder = root.clone();
        for part in &parts[..parts.len() - 1] {
            folder.push(part);
            if let Err(e) = tokio::fs::create_dir(&folder).await {
                if e.kind() != io::ErrorKind::AlreadyExists {
                    return Err(io(e));
                }
            }
            if canon(&folder).map_err(io)? != folder {
                return Err(herr(400, "bad name"));
            }
        }
        let name = parts.last().unwrap();
        let (stem, ext) = split_ext(name);
        for i in 0..1000 {
            let file = folder.join(if i == 0 { name.clone() } else { format!("{stem} ({i}){ext}") });
            if !file.starts_with(&root) || file == root {
                return Err(herr(400, "bad name"));
            }
            self.hook("claim", &file).await.map_err(io)?;
            match std::fs::OpenOptions::new().write(true).create_new(true).open(&file) {
                Ok(h) => {
                    drop(h);
                    if let Err(e) = self.hook("claim-close", &file).await {
                        let _ = tokio::fs::remove_file(&file).await;
                        return Err(io(e));
                    }
                    return Ok(file);
                }
                Err(e) if e.kind() == io::ErrorKind::AlreadyExists => continue,
                Err(e) => return Err(io(e)),
            }
        }
        Err(herr(500, "no free name"))
    }

    /// Receives one file of session s: written beside its name under one of its own, renamed once whole and closed.
    async fn receive(self: Arc<Self>, s: Arc<Sess>, fid: String, mut body: Incoming, n: u64, cancel: CancellationToken) -> (u16, Option<String>) {
        let (name, sha, index) = {
            let m = s.m.lock().unwrap();
            let f = &m.files[&fid];
            (f.name.clone(), f.sha256.clone(), f.index)
        };
        let mut target: Option<PathBuf> = None;
        let mut part: Option<PathBuf> = None;
        let mut got: u64 = 0;
        let r: Result<(), HErr> = async {
            let t = self.claim(&safe_parts(&name)).await?;
            target = Some(t.clone());
            let base = t.file_name().unwrap().to_string_lossy().to_string();
            let p = t.with_file_name(format!(".{base}.{}.part", new_id()));
            part = Some(p.clone());
            // A sender gone while its file got a name sends nothing more.
            let current = self.lock().session.as_ref().is_some_and(|x| Arc::ptr_eq(x, &s));
            if cancel.is_cancelled() || !current {
                return Err(herr(500, "Upload failed"));
            }
            self.hook("part-open", &p).await.map_err(|_| herr(500, "Upload failed"))?;
            let mut out = open_part(&p).await.map_err(|_| herr(500, "Upload failed"))?;
            let mut hash = Sha256::new();
            loop {
                let fr = tokio::select! {
                    fr = body.frame() => fr,
                    _ = cancel.cancelled() => return Err(herr(500, "Upload failed")),
                };
                match fr {
                    None => break,
                    Some(Err(_)) => return Err(herr(500, "Upload failed")), // gone before all of it was read
                    Some(Ok(fr)) => {
                        if let Ok(d) = fr.into_data() {
                            hash.update(&d);
                            out.write_all(&d).await.map_err(|_| herr(500, "Upload failed"))?;
                            got += d.len() as u64;
                            {
                                let mut c = self.lock();
                                if let Some(it) = Self::item(&mut c, &s.item) {
                                    it.got = Some(it.got.unwrap_or(0) + d.len() as i64);
                                }
                                self.soon(&mut c);
                            }
                            s.m.lock().unwrap().touched = Instant::now();
                        }
                    }
                }
            }
            // It waits until its file is closed: a whole one is renamed only once closed (Windows refuses to rename an
            // open file) and only if closing went well.
            out.flush().await.map_err(|_| herr(500, "Upload failed"))?;
            out.sync_all().await.map_err(|_| herr(500, "Upload failed"))?;
            drop(out);
            self.hook("part-close", &p).await.map_err(|_| herr(500, "Upload failed"))?;
            if let Some(want) = &sha {
                if hex::encode(hash.finalize()) != *want {
                    return Err(herr(422, "Checksum mismatch"));
                }
            }
            self.hook("rename", &t).await.map_err(|e| herr(500, &e.to_string()))?;
            tokio::fs::rename(&p, &t).await.map_err(|e| herr(500, &e.to_string()))?;
            Ok(())
        }
        .await;
        if let Err(e) = r {
            if let Some(p) = &part {
                let _ = tokio::fs::remove_file(p).await;
            }
            if let Some(t) = &target {
                let _ = tokio::fs::remove_file(t).await;
            }
            {
                let mut c = self.lock();
                if let Some(it) = Self::item(&mut c, &s.item) {
                    it.got = Some(it.got.unwrap_or(0) - got as i64);
                }
                s.m.lock().unwrap().streams.remove(&n);
                self.save(&mut c);
            }
            self.drop_unheard(); // its sender may no longer reach the board to cancel
            let shown = e.status != 500 || e.message == "Upload failed";
            return (e.status, Some(if shown { e.message } else { "Upload failed".into() }));
        }
        let target = target.unwrap();
        s.m.lock().unwrap().streams.remove(&n);
        // It arrived whole, so it stays, also when the session ended meanwhile (cancelled, stopped).
        let root = canon(&self.o.dir).unwrap_or_else(|_| self.o.dir.clone());
        let shown = target.strip_prefix(&root).map(|p| p.to_string_lossy().to_string()).unwrap_or_else(|_| target.to_string_lossy().to_string());
        let (all, ended, item) = {
            let mut c = self.lock();
            let all = {
                let mut m = s.m.lock().unwrap();
                if let Some(f) = m.files.get_mut(&fid) {
                    f.done = true;
                }
                m.files.values().all(|x| x.done)
            };
            let ended = !c.session.as_ref().is_some_and(|x| Arc::ptr_eq(x, &s));
            if let Some(it) = Self::item(&mut c, &s.item) {
                if let Some(f) = it.files.as_mut().and_then(|fs| fs.get_mut(index)) {
                    f.path = Some(target.to_string_lossy().to_string());
                    f.name = shown;
                    f.done = Some(true);
                }
                if ended {
                    it.status = if all { "done" } else { "partial" }.into();
                } else if all {
                    it.status = "done".into();
                }
            }
            if !ended && all {
                c.session = None;
            }
            self.save(&mut c);
            let item = Self::item(&mut c, &s.item).cloned();
            (all, ended, item)
        };
        if all || ended {
            if let Some(it) = item {
                self.arrived(it);
            }
        } else {
            self.emit_soon();
            self.drop_unheard();
        }
        (200, None)
    }

    /// The sender cancelled or went quiet: what arrived whole stays, the rest goes.
    fn end_session(self: &Arc<Self>, s: &Arc<Sess>, status: &str) {
        let item = {
            let mut c = self.lock();
            if !c.session.as_ref().is_some_and(|x| Arc::ptr_eq(x, s)) {
                return;
            }
            c.session = None;
            for t in s.m.lock().unwrap().streams.values() {
                t.cancel();
            }
            let it = Self::item(&mut c, &s.item).map(|it| {
                it.status = if it.files.iter().flatten().any(|f| f.done == Some(true)) { "partial".into() } else { status.into() };
                it.clone()
            });
            self.save(&mut c);
            it
        };
        match item {
            Some(it) if it.status == "partial" => self.arrived(it),
            _ => self.emit("state", Map::new()),
        }
    }
    /// Tells the page what came, for its corner window and notification: of a partial item only the files that did.
    fn arrived(&self, mut it: Item) {
        if let Some(fs) = it.files.as_mut() {
            fs.retain(|f| f.done == Some(true));
        }
        let mut ex = Map::new();
        ex.insert("item".into(), serde_json::to_value(&it).unwrap());
        self.emit("arrived", ex);
    }

    // ---------------------------------------------------------------- sending

    /// Sends files or a text to one device (its target „connecting“ until then); resolves its status and a note.
    /// `stage` hears „waiting“ once the device has the request (it asks its user, or shows the text) and „sending“
    /// when files flow.
    async fn send_one(self: &Arc<Self>, dev: &Device, files: &Option<Vec<FileRec>>, text: &Option<String>, on_bytes: Arc<dyn Fn(u64) + Send + Sync>, cancel: CancellationToken, stage: Arc<dyn Fn(&str) + Send + Sync>) -> (String, Option<String>) {
        struct Out {
            id: String,
            meta: Value,
            path: Option<String>,
            size: u64,
        }
        let outs: Vec<Out> = match text {
            Some(t) => {
                let id = new_id();
                vec![Out { meta: json!({ "id": id, "fileName": format!("{}.txt", new_id()), "size": t.len(), "fileType": "text/plain", "sha256": null, "preview": t }), id, path: None, size: t.len() as u64 }]
            }
            None => files
                .iter()
                .flatten()
                .map(|f| {
                    let id = new_id();
                    let kind = if f.kind.is_empty() { "application/octet-stream" } else { &f.kind };
                    Out { meta: json!({ "id": id, "fileName": f.name, "size": f.size, "fileType": kind, "sha256": null, "preview": null }), id, path: f.path.clone(), size: f.size }
                })
                .collect(),
        };
        let meta: Map<String, Value> = outs.iter().map(|o| (o.id.clone(), o.meta.clone())).collect();
        let target = Dev { ip: dev.ip.clone(), port: dev.port, https: dev.protocol == "https" };
        let o = {
            let c = self.lock();
            let st2 = stage.clone();
            self.call_opts(&c, &dev.fingerprint, Opts {
                payload: Payload::Json(json!({ "info": self.info(&c), "files": meta })),
                idle: None,
                connect: Some(CONNECT),
                cancel: Some(cancel.clone()),
                on_sent: Some(Box::new(move || st2("waiting"))),
                ..Default::default()
            })
        };
        let r = match net::request(&target, "POST", &format!("{API}/prepare-upload"), o).await {
            Ok(r) => r,
            Err(e) => {
                if cancel.is_cancelled() {
                    return ("stopped".into(), None);
                }
                // Someone else answers at its address: nothing was sent to them.
                if e.code == "ECERT" {
                    return ("failed".into(), Some("another certificate".into()));
                }
                return ("offline".into(), Some(e.code));
            }
        };
        match r.status {
            204 => return ("done".into(), None),
            403 => return ("declined".into(), None),
            409 | 429 => return ("busy".into(), None),
            401 => return ("pin".into(), None),
            _ => {}
        }
        let sid = r.data.get("sessionId").and_then(Value::as_str).filter(|s| !s.is_empty()).map(str::to_string);
        let tokens = r.data.get("files").and_then(Value::as_object).cloned();
        let (Some(sid), Some(tokens), 200) = (sid, tokens, r.status) else {
            return ("failed".into(), Some(format!("HTTP {}", r.status)));
        };
        // A file that failed ends the session there too, so the device is not left „busy“ until it gives up.
        let cancel_there = || {
            let o = {
                let c = self.lock();
                self.call_opts(&c, &dev.fingerprint, Opts { idle: Some(CANCEL), total: Some(CANCEL), ..Default::default() })
            };
            let target = target.clone();
            let q = format!("{API}/cancel?sessionId={}", enc(&sid));
            async move {
                let _ = net::request(&target, "POST", &q, o).await;
            }
        };
        stage("sending");
        for f in &outs {
            let Some(token) = tokens.get(&f.id).and_then(Value::as_str) else { continue }; // the receiver took only some
            let q = format!("{API}/upload?sessionId={}&fileId={}&token={}", enc(&sid), enc(&f.id), enc(token));
            let payload = match (&f.path, text) {
                (Some(p), _) => Payload::File { path: PathBuf::from(p), length: f.size },
                (None, Some(t)) => Payload::Bytes(Bytes::from(t.clone().into_bytes())),
                (None, None) => Payload::Bytes(Bytes::new()),
            };
            let o = {
                let c = self.lock();
                self.call_opts(&c, &dev.fingerprint, Opts { payload, idle: Some(Duration::from_secs(60)), cancel: Some(cancel.clone()), on_bytes: Some(on_bytes.clone()), ..Default::default() })
            };
            match net::request(&target, "POST", &q, o).await {
                Err(e) => {
                    cancel_there().await;
                    return if cancel.is_cancelled() { ("stopped".into(), None) } else { ("failed".into(), Some(e.code)) };
                }
                Ok(up) if up.status != 200 && up.status != 204 => {
                    cancel_there().await;
                    return ("failed".into(), Some(format!("HTTP {}", up.status)));
                }
                Ok(_) => {}
            }
        }
        ("done".into(), None)
    }

    fn send(self: &Arc<Self>, files: Option<Vec<FileRec>>, text: Option<String>, to: Option<Vec<String>>) -> Value {
        let (item, targets) = {
            let mut c = self.lock();
            let targets: Vec<Device> = match to.filter(|t| !t.is_empty()) {
                Some(to) => to.iter().filter_map(|fp| c.st.devices.get(&fp_key(fp)).cloned()).collect(),
                None => c.st.devices.values().filter(|d| d.default).cloned().collect(),
            };
            if targets.is_empty() {
                return json!({ "error": "no-device" });
            }
            let one = match &text {
                Some(t) => t.len() as u64,
                None => files.iter().flatten().map(|f| f.size).sum(),
            };
            let it = Item {
                id: new_id(),
                at: now_ms(),
                dir: "out".into(),
                device: Who { fingerprint: targets[0].fingerprint.clone(), alias: targets[0].alias.clone() },
                text: text.clone(),
                status: "sending".into(),
                got: Some(0),
                total: Some(one * targets.len() as u64),
                files: if text.is_some() { None } else { files },
                targets: Some(targets.iter().map(|d| Target { fingerprint: d.fingerprint.clone(), alias: d.alias.clone(), status: "connecting".into(), note: None }).collect()),
                extra: Map::new(),
            };
            (self.add_item(&mut c, it), targets)
        };
        self.emit("state", Map::new());
        let id = item.id.clone();
        self.go(item.id, targets);
        json!({ "id": id })
    }
    fn go(self: &Arc<Self>, id: String, targets: Vec<Device>) {
        let me = self.clone();
        self.sends.spawn(async move { me.run(id, targets).await });
    }

    async fn run(self: Arc<Self>, id: String, targets: Vec<Device>) {
        let ctl = CancellationToken::new();
        let (files, text) = {
            let mut c = self.lock();
            c.running.insert(id.clone(), ctl.clone());
            match c.st.items.iter().find(|x| x.id == id) {
                Some(it) => (it.files.clone(), it.text.clone()),
                None => return,
            }
        };
        let jobs = targets.iter().map(|dev| {
            let me = self.clone();
            let ctl = ctl.clone();
            let id = id.clone();
            let (files, text) = (files.clone(), text.clone());
            async move {
                // By the device, not the position: a retry sends only to some of the item's targets.
                let fp = dev.fingerprint.clone();
                let set = {
                    let (id, fp) = (id.clone(), fp.clone());
                    move |c: &mut Core, status: &str, note: Option<String>| -> bool {
                        let Some(t) = Self::item(c, &id).and_then(|it| it.targets.as_mut()).and_then(|ts| ts.iter_mut().find(|t| fp_key(&t.fingerprint) == fp)) else { return false };
                        let changed = t.status != status;
                        t.status = status.into();
                        if note.is_some() {
                            t.note = note;
                        }
                        changed
                    }
                };
                let stage: Arc<dyn Fn(&str) + Send + Sync> = {
                    let (me, ctl, set) = (me.clone(), ctl.clone(), set.clone());
                    Arc::new(move |status: &str| {
                        if ctl.is_cancelled() {
                            return;
                        }
                        let changed = set(&mut me.lock(), status, None);
                        if changed {
                            me.emit("state", Map::new());
                        }
                    })
                };
                let on_bytes: Arc<dyn Fn(u64) + Send + Sync> = {
                    let (me, id) = (me.clone(), id.clone());
                    Arc::new(move |n: u64| {
                        let mut c = me.lock();
                        if let Some(it) = Self::item(&mut c, &id) {
                            it.got = Some(it.got.unwrap_or(0) + n as i64);
                        }
                        me.soon(&mut c);
                    })
                };
                let (status, note) = me.send_one(dev, &files, &text, on_bytes, ctl.clone(), stage).await;
                {
                    let mut c = me.lock();
                    set(&mut c, &status, note);
                    if status != "offline" && status != "stopped" {
                        if let Some(d) = c.st.devices.get_mut(&fp) {
                            d.seen = now_ms();
                        }
                    }
                }
                if !ctl.is_cancelled() {
                    me.emit("state", Map::new()); // the page hears each device's outcome while others still wait
                }
            }
        });
        futures_util::future::join_all(jobs).await;
        let item = {
            let mut c = self.lock();
            c.running.remove(&id);
            if c.stopped {
                return; // the app quits (it starts „stopped“)
            }
            let Some(it) = Self::item(&mut c, &id) else { return }; // deleted while it went
            let states: Vec<String> = it.targets.iter().flatten().map(|t| t.status.clone()).collect();
            it.status = if states.iter().all(|s| s == "done") {
                "done".into()
            } else if states.iter().any(|s| s == "done") {
                "partial".into()
            } else {
                ["busy", "declined", "pin", "offline", "failed"].iter().find(|s| states.iter().any(|x| x == *s)).copied().unwrap_or("failed").into()
            };
            let it = it.clone();
            self.save(&mut c);
            it
        };
        let mut ex = Map::new();
        ex.insert("item".into(), serde_json::to_value(&item).unwrap());
        self.emit("sent", ex);
    }

    fn retry(self: &Arc<Self>, id: &str) -> bool {
        let targets = {
            let mut c = self.lock();
            let devices = c.st.devices.clone();
            let Some(it) = c.st.items.iter_mut().find(|x| x.id == id && x.dir == "out") else { return false };
            if it.status == "sending" {
                return false;
            }
            let targets: Vec<Device> = it.targets.iter().flatten().filter(|t| t.status != "done").filter_map(|t| devices.get(&fp_key(&t.fingerprint)).cloned()).collect();
            if targets.is_empty() {
                return false;
            }
            if it.files.iter().flatten().any(|f| !f.path.as_ref().is_some_and(|p| Path::new(p).exists())) {
                return false;
            }
            let mut ts: Vec<Target> = it.targets.iter().flatten().filter(|t| t.status == "done").cloned().collect();
            ts.extend(targets.iter().map(|d| Target { fingerprint: d.fingerprint.clone(), alias: d.alias.clone(), status: "connecting".into(), note: None }));
            it.targets = Some(ts);
            it.status = "sending".into();
            it.got = Some(0);
            let one = match &it.text {
                Some(t) => t.len() as u64,
                None => it.files.iter().flatten().map(|f| f.size).sum(),
            };
            it.total = Some(one * targets.len() as u64);
            targets
        };
        self.emit("state", Map::new());
        self.go(id.to_string(), targets);
        true
    }

    // ---------------------------------------------------------------- finding devices

    /// Asks a device of the tailnet whether LocalSend runs there: on LocalSend's port and on every port of
    /// board_ports.
    async fn probe(self: &Arc<Self>, ip: String) {
        let mut ports = vec![self.o.probe_port];
        ports.extend(self.o.board_ports.iter().filter(|p| **p != self.o.probe_port));
        futures_util::future::join_all(ports.into_iter().map(|p| self.probe_at(ip.clone(), p))).await;
    }
    /// One port of a device of the tailnet (HTTPS first, LocalSend's default).
    async fn probe_at(self: &Arc<Self>, ip: String, port: u16) {
        for https in [true, false] {
            let o = {
                let c = self.lock();
                if c.stopped || !c.peer_ips.contains(&ip) {
                    return; // the address left the tailnet meanwhile
                }
                self.call_opts(&c, "", Opts { payload: Payload::Json(self.info(&c)), idle: Some(Duration::from_millis(2500)), cancel: Some(self.stop.clone()), ..Default::default() })
            };
            let r = net::request(&Dev { ip: ip.clone(), port, https }, "POST", &format!("{API}/register"), o).await;
            if let Ok(r) = r {
                let mut c = self.lock();
                if !c.peer_ips.contains(&ip) {
                    return;
                }
                if r.status == 200 && r.data.is_object() {
                    // Over HTTPS the device is who its certificate says, whatever its answer claims.
                    let mut body = r.data.clone();
                    if let Some(p) = &r.proven {
                        body["fingerprint"] = json!(p);
                    }
                    body["port"] = json!(port);
                    body["protocol"] = json!(if https { "https" } else { "http" });
                    self.remember(&mut c, &body, &ip, "probe", r.proven.as_deref(), None);
                    return;
                }
            }
        }
    }

    async fn scan(self: Arc<Self>) {
        let n = {
            let mut c = self.lock();
            c.scans += 1;
            c.scans
        };
        let t = (self.o.tailnet)().await;
        let probed = async {
            // The newest question decides: an older answer that comes after it (or after its failure) is dropped.
            let t = match t {
                Ok(t) => t,
                Err(e) => {
                    let mut c = self.lock();
                    c.latest = c.latest.max(n);
                    return Err(e);
                }
            };
            let peers = {
                let mut c = self.lock();
                if c.stopped || n < c.latest {
                    return Ok(false);
                }
                c.latest = n;
                c.applied = n;
                c.self_ip = t.self_ip.clone();
                // Without Tailscale running (no own address) its peers' addresses lead into the local network, if anywhere.
                let peers: Vec<TailPeer> = match &c.self_ip {
                    Some(me) => t.peers.iter().filter(|p| p.ip.as_ref().is_some_and(|ip| ip != me)).cloned().collect(),
                    None => vec![],
                };
                c.peer_ips = peers.iter().filter_map(|p| p.ip.clone()).collect();
                peers
            };
            self.listen().await;
            {
                let c = self.lock();
                if c.stopped || n != c.applied {
                    return Ok(false); // a newer answer has its own listen, multicast and probes
                }
            }
            self.sync_multicast();
            self.drop_unheard();
            let asked: Vec<String> = peers.iter().filter(|p| p.online).filter_map(|p| p.ip.clone()).collect();
            if !asked.is_empty() {
                self.emit("state", Map::new()); // where it listens now, before the probes take their time
            }
            futures_util::future::join_all(asked.into_iter().map(|ip| self.probe(ip))).await;
            Ok(true)
        }
        .await;
        match probed {
            Ok(false) => return,
            Err(e) => self.log(format!("board scan {e}")),
            Ok(true) => {}
        }
        let mc = {
            let c = self.lock();
            c.mc.is_some() && !c.stopped
        };
        if mc {
            self.announce(true);
        }
        self.emit("state", Map::new());
    }

    // ---------------------------------------------------------------- the local network (lan)

    /// Announces itself (`announce: false` answers an announcement) on every local network it joined, one interface at
    /// a time: the system's multicast route alone would pick one, maybe Tailscale's.
    fn announce(&self, flag: bool) {
        let c = self.lock();
        if let Some(m) = &c.mc {
            let mut info = self.info(&c);
            info["announce"] = json!(flag);
            let _ = m.out.send(info.to_string().into_bytes());
        }
    }
    fn on_multicast(self: &Arc<Self>, buf: &[u8], from: IpAddr) {
        let Ok(m) = serde_json::from_slice::<Value>(buf) else { return };
        let fp = m.get("fingerprint").and_then(Value::as_str).unwrap_or("");
        let dev = {
            let mut c = self.lock();
            if !m.is_object() || fp.is_empty() || fp == c.st.fingerprint {
                return;
            }
            let Some(dev) = self.remember(&mut c, &m, &bare(from), "multicast", None, None) else { return };
            self.soon(&mut c);
            dev
        };
        // An announcement wants an answer: by HTTP to it, else by multicast.
        if m.get("announce").and_then(Value::as_bool) == Some(true) {
            let me = self.clone();
            let o = {
                let c = self.lock();
                self.call_opts(&c, &dev.fingerprint, Opts { payload: Payload::Json(self.info(&c)), idle: Some(Duration::from_secs(3)), ..Default::default() })
            };
            tokio::spawn(async move {
                let r = net::request(&Dev { ip: dev.ip.clone(), port: dev.port, https: dev.protocol == "https" }, "POST", &format!("{API}/register"), o).await;
                if r.is_err() {
                    me.announce(false);
                }
            });
        }
    }
    /// Multicast while in the local network and listening (an announcement names a port that answers).
    fn sync_multicast(self: &Arc<Self>) {
        let on = {
            let c = self.lock();
            c.st.lan && c.listening_on.iter().any(|h| h == "0.0.0.0")
        };
        self.multicast(on);
    }
    fn multicast(self: &Arc<Self>, on: bool) {
        let mut c = self.lock();
        if !on {
            c.mc = None;
            return;
        }
        if c.mc.is_some() {
            self.join(&mut c); // already on: interfaces and the Tailscale address may have changed since
            return;
        }
        if c.stopped {
            return;
        }
        let sock = match bind_multicast() {
            Ok(s) => Arc::new(s),
            Err(e) => {
                drop(c);
                self.log(format!("board multicast {e}"));
                self.emit("state", Map::new()); // not multicasting (the next scan tries again)
                return;
            }
        };
        let (tx, mut rx) = tokio::sync::mpsc::unbounded_channel::<Vec<u8>>();
        let me = Arc::downgrade(self);
        let s2 = sock.clone();
        let hear = tokio::spawn(async move {
            let mut buf = vec![0u8; 64 * 1024];
            loop {
                let Ok((n, from)) = s2.recv_from(&mut buf).await else { break };
                let Some(me) = me.upgrade() else { break };
                me.on_multicast(&buf[..n], from.ip());
            }
        });
        let me = Arc::downgrade(self);
        let s3 = sock.clone();
        let say = tokio::spawn(async move {
            while let Some(m) = rx.recv().await {
                let Some(me) = me.upgrade() else { break };
                let via: Vec<Ipv4Addr> = me.lock().mc.as_ref().map(|m| m.joined.values().copied().collect()).unwrap_or_default();
                drop(me);
                for a in via {
                    if socket2::SockRef::from(&*s3).set_multicast_if_v4(&a).is_ok() {
                        let _ = s3.send_to(&m, SocketAddr::from((GROUP, PORT))).await;
                    }
                }
            }
        });
        c.mc = Some(Mc { sock, joined: IndexMap::new(), away: IndexMap::new(), out: tx, tasks: vec![hear, say] });
        self.join(&mut c);
        drop(c);
        self.announce(true);
        self.emit("state", Map::new());
    }
    /// Joins the group on every local network's interface (by its first IPv4 address) and leaves the ones gone. A
    /// local network may hand out addresses of Tailscale's range too: only the interface with Tailscale's own address
    /// is left out. Joining again where the kernel already has the interface counts as joined. Linux leaves by any
    /// address the interface has now; a leave by an address it no longer has is taken but keeps the interface in the
    /// group for good, so an interface without an address waits in `away` until it has one.
    fn join(&self, c: &mut Core) {
        let self_ip = c.self_ip.clone();
        let Some(m) = c.mc.as_mut() else { return };
        let mut addrs: IndexMap<String, Vec<Ipv4Addr>> = IndexMap::new();
        let up = ifaces_up();
        for i in if_addrs::get_if_addrs().unwrap_or_default() {
            if i.is_loopback() || up.as_ref().is_some_and(|u| !u.contains(&i.name)) {
                continue;
            }
            if let IpAddr::V4(a) = i.ip() {
                addrs.entry(i.name.clone()).or_default().push(a);
            }
        }
        let mut now: IndexMap<String, Ipv4Addr> = IndexMap::new();
        for (name, v4) in &addrs {
            if !v4.iter().any(|a| Some(a.to_string()) == self_ip) {
                now.insert(name.clone(), v4[0]);
            }
        }
        let mut left = IndexMap::new();
        let old: Vec<(String, Ipv4Addr)> = m.away.iter().chain(m.joined.iter()).map(|(k, v)| (k.clone(), *v)).collect();
        for (name, a) in old {
            if now.contains_key(&name) {
                continue; // joined again below
            }
            match addrs.get(&name) {
                None => {
                    left.insert(name, a);
                }
                Some(have) => {
                    for x in have {
                        if m.sock.leave_multicast_v4(GROUP, *x).is_ok() {
                            break;
                        }
                    }
                }
            }
        }
        let mut kept = IndexMap::new();
        for (name, a) in now {
            match m.sock.join_multicast_v4(GROUP, a) {
                Ok(()) => {
                    kept.insert(name, a);
                }
                Err(e) if e.kind() == io::ErrorKind::AddrInUse => {
                    kept.insert(name, a);
                }
                Err(_) => {} // tried again at the next scan
            }
        }
        m.joined = kept;
        m.away = left;
    }

    // ---------------------------------------------------------------- listening

    /// Listens where it should now; calls queue, so a quick on/off of „Aj v miestnej sieti“ ends as the last one says.
    async fn listen(self: &Arc<Self>) {
        let _l = self.listening.lock().await;
        self.rebind().await;
    }
    async fn rebind(self: &Arc<Self>) {
        let (want, old) = {
            let mut c = self.lock();
            if c.stopped {
                return;
            }
            let want = self.wanted(&c);
            if want == c.listening_on && !c.servers.is_empty() {
                return;
            }
            let old = std::mem::take(&mut c.servers);
            c.listening_on = vec![];
            c.listen_error = if want.is_empty() { "no-tailnet".into() } else { String::new() };
            (want, old)
        };
        let had = !old.is_empty();
        // Closing stops listening at once; what is still open on it (a transfer) ends on its own, or at stop().
        for s in old {
            s.close.cancel();
            let _ = s.task.await;
        }
        if had {
            self.emit("state", Map::new()); // not listening until the new bind is done
        }
        if want.is_empty() {
            return; // nowhere to listen: it stays „no-tailnet“
        }
        // When another app has its port, the next free one (the board says which).
        let base = self.o.port;
        let mut err = String::new();
        for candidate in (0..TRIES).map(|i| base.wrapping_add(i)) {
            let mut opened = vec![];
            let mut failed = None;
            for host in &want {
                let _ = self.hook("listen", Path::new(host)).await;
                match bind_tcp(host, candidate) {
                    Ok(l) => {
                        opened.push(self.serve(l));
                        let _ = self.hook("listened", Path::new(host)).await;
                    }
                    Err(e) => {
                        failed = Some(e);
                        break;
                    }
                }
            }
            match failed {
                None => {
                    let mut c = self.lock();
                    c.servers = opened;
                    c.listening_on = want.clone();
                    c.port = candidate;
                    c.listen_error = String::new();
                    return;
                }
                Some(e) => {
                    for s in opened {
                        s.close.cancel();
                        let _ = s.task.await;
                    }
                    let busy = e.kind() == io::ErrorKind::AddrInUse;
                    err = if busy { "port".into() } else { net::io_code(&e) };
                    self.lock().listen_error = err.clone();
                    if !busy {
                        break;
                    }
                }
            }
        }
        if !want.is_empty() {
            self.log(format!("board listen {err}"));
        }
    }
    /// HTTPS like the LocalSend app; a sender that shows a certificate must claim its fingerprint.
    fn serve(self: &Arc<Self>, l: TcpListener) -> Server {
        let close = CancellationToken::new();
        let me = self.clone();
        let c2 = close.clone();
        let acceptor = tokio_rustls::TlsAcceptor::from(self.server_tls.clone());
        let task = tokio::spawn(async move {
            loop {
                let (tcp, remote) = tokio::select! {
                    _ = c2.cancelled() => break,
                    _ = me.stop.cancelled() => break,
                    r = l.accept() => match r { Ok(x) => x, Err(_) => { tokio::time::sleep(Duration::from_millis(50)).await; continue } },
                };
                let local = tcp.local_addr().map(|a| bare(a.ip())).unwrap_or_default();
                let me2 = me.clone();
                let acceptor = acceptor.clone();
                me.conns.spawn(async move {
                    let stop = me2.stop.clone();
                    let tls = tokio::select! {
                        _ = stop.cancelled() => return,
                        r = acceptor.accept(tcp) => match r { Ok(t) => t, Err(_) => return },
                    };
                    let proven = tls.get_ref().1.peer_certificates().and_then(|c| c.first()).map(|c| tls::cert_hash(c));
                    let ci = ConnInfo { ip: bare(remote.ip()), local, proven };
                    let me3 = me2.clone();
                    let svc = service_fn(move |req: Request<Incoming>| {
                        let me = me3.clone();
                        let ci = ci.clone();
                        async move {
                            // Its own task: a sender that goes away mid-request must not cut the board's cleanup short.
                            let h = tokio::spawn(me.handle(req, ci));
                            Ok::<_, Infallible>(h.await.unwrap_or_else(|_| msg(500, "Internal error")))
                        }
                    });
                    let conn = hyper::server::conn::http1::Builder::new().serve_connection(TokioIo::new(tls), svc);
                    tokio::select! {
                        _ = conn => {}
                        _ = stop.cancelled() => {}
                    }
                });
            }
        });
        Server { close, task }
    }

    async fn set_lan(self: Arc<Self>, on: bool) {
        {
            let mut c = self.lock();
            c.st.lan = on;
            c.st.lan_chosen = true;
            self.save(&mut c);
            if !on {
                c.mc = None;
                // asked over the local network, which it no longer hears
                if c.asking.as_ref().is_some_and(|a| a.over_lan) {
                    c.asking.take().unwrap().resolve(false);
                }
            }
        }
        self.listen().await;
        self.sync_multicast(); // on: once listening, so its announcement names the port it got
        self.drop_unheard();
        self.emit("state", Map::new());
    }

    async fn stop(self: Arc<Self>) {
        let s = {
            let mut c = self.lock();
            if c.stopped {
                return;
            }
            c.mc = None;
            c.session.clone()
        };
        if let Some(s) = s {
            self.end_session(&s, "stopped");
        }
        {
            let mut c = self.lock();
            c.stopped = true;
            if let Some(mut a) = c.asking.take() {
                a.resolve(false);
            }
            for t in c.running.values() {
                t.cancel(); // a device that was taking files hears /cancel, so it is not left „receiving“
            }
            for t in c.streams.values() {
                t.cancel();
            }
        }
        self.jobs.close();
        self.jobs.wait().await; // cut off, they only clean up or name a file that arrived whole
        let data = {
            let _w = self.saving.lock().await; // a write in flight must not land after the last one
            serde_json::to_vec(&self.lock().st).unwrap_or_default()
        };
        let _ = write_private(&self.o.state_path, &data).await;
        self.sends.close();
        self.sends.wait().await;
        let _l = self.listening.lock().await;
        self.stop.cancel();
        let servers = std::mem::take(&mut self.lock().servers);
        for s in servers {
            s.close.cancel();
            let _ = s.task.await;
        }
        self.conns.close();
        self.conns.wait().await;
    }
}

// ---------------------------------------------------------------- helpers

fn enc(s: &str) -> String {
    let mut o = String::new();
    for b in s.bytes() {
        if b.is_ascii_alphanumeric() || b"-_.!~*'()".contains(&b) {
            o.push(b as char);
        } else {
            o.push_str(&format!("%{b:02X}"));
        }
    }
    o
}
fn url_query(q: &str) -> HashMap<String, String> {
    let dec = |s: &str| -> String {
        let s = s.replace('+', " ");
        let b = s.as_bytes();
        let mut out = Vec::with_capacity(b.len());
        let mut i = 0;
        while i < b.len() {
            if b[i] == b'%' && i + 2 < b.len() {
                if let Ok(v) = u8::from_str_radix(&s[i + 1..i + 3], 16) {
                    out.push(v);
                    i += 3;
                    continue;
                }
            }
            out.push(b[i]);
            i += 1;
        }
        String::from_utf8_lossy(&out).into_owned()
    };
    let mut m = HashMap::new();
    for kv in q.split('&').filter(|s| !s.is_empty()) {
        let (k, v) = kv.split_once('=').unwrap_or((kv, ""));
        m.entry(dec(k)).or_insert_with(|| dec(v));
    }
    m
}
async fn read_body(mut b: Incoming, limit: usize) -> Result<Vec<u8>, HErr> {
    let mut out = Vec::new();
    while let Some(fr) = b.frame().await {
        let fr = fr.map_err(|_| herr(400, "sender gone"))?;
        if let Ok(d) = fr.into_data() {
            out.extend_from_slice(&d);
            if out.len() > limit {
                return Err(herr(413, "too big"));
            }
        }
    }
    Ok(out)
}
fn parse_json(data: &[u8]) -> Result<Value, HErr> {
    if data.iter().all(|b| b.is_ascii_whitespace()) {
        return Ok(json!({}));
    }
    serde_json::from_slice(data).map_err(|e| herr(400, &e.to_string()))
}
async fn write_private(p: &Path, data: &[u8]) -> io::Result<()> {
    let mut o = tokio::fs::OpenOptions::new();
    o.write(true).create(true).truncate(true);
    #[cfg(unix)]
    o.mode(0o600);
    let mut f = o.open(p).await?;
    f.write_all(data).await?;
    f.flush().await
}
async fn open_part(p: &Path) -> io::Result<tokio::fs::File> {
    let mut o = tokio::fs::OpenOptions::new();
    o.write(true).create_new(true);
    #[cfg(unix)]
    o.mode(0o644);
    o.open(p).await
}
fn bind_tcp(host: &str, port: u16) -> io::Result<TcpListener> {
    let ip: IpAddr = host.parse().map_err(|_| io::Error::new(io::ErrorKind::InvalidInput, "bad address"))?;
    let addr = SocketAddr::new(ip, port);
    let s = socket2::Socket::new(socket2::Domain::for_address(addr), socket2::Type::STREAM, Some(socket2::Protocol::TCP))?;
    #[cfg(unix)]
    s.set_reuse_address(true)?;
    s.bind(&addr.into())?;
    s.listen(511)?;
    s.set_nonblocking(true)?;
    TcpListener::from_std(s.into())
}
fn bind_multicast() -> io::Result<UdpSocket> {
    let s = socket2::Socket::new(socket2::Domain::IPV4, socket2::Type::DGRAM, Some(socket2::Protocol::UDP))?;
    s.set_reuse_address(true)?;
    s.bind(&SocketAddr::from((Ipv4Addr::UNSPECIFIED, PORT)).into())?;
    s.set_nonblocking(true)?;
    UdpSocket::from_std(s.into())
}

/// What `tailscale status --json` says (at most 5 s, 4 MiB); nothing when Tailscale is not there.
pub async fn tailscale_status() -> Tailnet {
    let exe = if cfg!(windows) && !which_tailscale() { r"C:\Program Files\Tailscale\tailscale.exe".to_string() } else { "tailscale".to_string() };
    let mut cmd = tokio::process::Command::new(exe);
    cmd.args(["status", "--json"]).kill_on_drop(true).stdin(std::process::Stdio::null()).stderr(std::process::Stdio::null());
    #[cfg(windows)]
    cmd.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    let Ok(Ok(out)) = tokio::time::timeout(Duration::from_secs(5), cmd.output()).await else { return Tailnet::default() };
    if !out.status.success() || out.stdout.len() > 4 << 20 {
        return Tailnet::default();
    }
    let Ok(s) = serde_json::from_slice::<Value>(&out.stdout) else { return Tailnet::default() };
    let v4 = |ips: &Value| -> Option<String> { ips.as_array()?.iter().filter_map(Value::as_str).find(|ip| ip.parse::<Ipv4Addr>().is_ok()).map(str::to_string) };
    Tailnet {
        self_ip: if s["BackendState"] == "Running" { v4(&s["Self"]["TailscaleIPs"]) } else { None },
        peers: s["Peer"]
            .as_object()
            .map(|m| m.values().map(|p| TailPeer { ip: v4(&p["TailscaleIPs"]), online: p["Online"].as_bool().unwrap_or(false), name: p["HostName"].as_str().unwrap_or("").to_string() }).collect())
            .unwrap_or_default(),
    }
}
fn which_tailscale() -> bool {
    std::env::var_os("PATH").is_some_and(|p| std::env::split_paths(&p).any(|d| d.join("tailscale.exe").exists()))
}

/// MIME types of the files the board sends, by extension.
pub fn file_type(name: &str) -> &'static str {
    let ext = split_ext(name).1.trim_start_matches('.').to_ascii_lowercase();
    match ext.as_str() {
        "jpg" | "jpeg" => "image/jpeg",
        "png" => "image/png",
        "gif" => "image/gif",
        "webp" => "image/webp",
        "heic" => "image/heic",
        "mp4" => "video/mp4",
        "mov" => "video/quicktime",
        "webm" => "video/webm",
        "mp3" => "audio/mpeg",
        "m4a" => "audio/mp4",
        "ogg" => "audio/ogg",
        "pdf" => "application/pdf",
        "txt" => "text/plain",
        "zip" => "application/zip",
        "apk" => "application/vnd.android.package-archive",
        _ => "application/octet-stream",
    }
}

#[cfg(test)]
mod unit {
    use super::*;
    #[test]
    fn names_never_leave_the_folder() {
        assert_eq!(safe_parts("../../etc/passwd"), ["etc", "passwd"]);
        assert_eq!(safe_parts("/abs/x"), ["abs", "x"]);
        assert_eq!(safe_parts(".."), ["subor"]);
        assert_eq!(safe_parts(".bashrc"), ["_bashrc"]);
        assert_eq!(safe_parts("a\\b/c.txt"), ["a", "b", "c.txt"]);
        assert!(tailnet_ip("100.101.102.103"));
        assert!(!tailnet_ip("100.128.0.1"));
        assert!(!tailnet_ip("192.168.1.5"));
        assert_eq!(split_ext("a.tar.gz"), ("a.tar", ".gz"));
        assert_eq!(split_ext(".x"), (".x", ""));
    }
    #[test]
    fn queries_and_paths() {
        let q = url_query("sessionId=a%20b&fileId=x&token=t%2F1");
        assert_eq!(q["sessionId"], "a b");
        assert_eq!(q["token"], "t/1");
        assert_eq!(enc("a b/c"), "a%20b%2Fc");
    }
}
