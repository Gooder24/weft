//! The board („Nástenka“, crate weft-board) in the shell: LocalSend, so files and text go to Karchi's own devices with
//! the LocalSend app and theirs land in Downloads/Weft. The page sees its state and asks through `window.desktop.board`
//! (main.rs): `board_call` for everything but sending; a file goes as its bytes, in pieces, into a copy in
//! <app data>/board-out that the board then sends and that goes with its item, so the page never names a path.
//!
//! SPRAVY_BOARD_TEST (self-test only, tests/shell.ts): JSON `{ self, peers: [{ ip, online }], hosts, port, probePort,
//! downloads }`: its own tailnet, addresses, ports and Downloads, off the local network.
use std::collections::HashMap;
use std::io::{Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::Duration;

use serde::Deserialize;
use serde_json::{json, Value};
use tauri::{AppHandle, Manager, WebviewWindow};
use tauri_plugin_opener::OpenerExt;
use weft_board::{Board, FileRec, Options, TailPeer, Tailnet};

use crate::{from_app, log_line, Shell};

const SCAN_EVERY: Duration = Duration::from_secs(2 * 60);
/// Pieces of a file the page hands over; a bigger one is refused (the page sends 4 MiB).
const PIECE_MAX: usize = 16 << 20;

/// A copy the page is filling: board-out/<id>/<name>.
struct Copy {
    path: PathBuf,
    name: String,
    kind: String,
    size: u64,
    written: u64,
}

#[derive(Default)]
pub struct BoardShell {
    board: OnceLock<Board>,
    copies: Mutex<HashMap<String, Copy>>,
    stopped: AtomicBool,
    out: OnceLock<PathBuf>,
}

#[derive(Deserialize, Default)]
#[serde(rename_all = "camelCase")]
struct Test {
    #[serde(rename = "self")]
    me: Option<String>,
    #[serde(default)]
    peers: Vec<TestPeer>,
    #[serde(default)]
    hosts: Vec<String>,
    port: Option<u16>,
    probe_port: Option<u16>,
    downloads: Option<PathBuf>,
}
#[derive(Deserialize, Clone)]
struct TestPeer {
    ip: String,
    online: bool,
}

fn hostname() -> String {
    std::env::var("COMPUTERNAME")
        .ok()
        .or_else(|| std::fs::read_to_string("/proc/sys/kernel/hostname").ok())
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| "počítač".into())
}

/// A name for a copy: the file's own, without folders or control characters.
fn clean_name(name: &str) -> String {
    let base = name.rsplit(['/', '\\']).next().unwrap_or("");
    let s: String = base.chars().filter(|c| !c.is_control()).take(180).collect();
    let s = s.trim().to_string();
    if s.is_empty() || s == "." || s == ".." { "subor".into() } else { s }
}

/// Starts the board: once, at the shell's start.
pub fn start(app: &AppHandle) {
    let shell = app.state::<Shell>();
    let bs = &shell.board;
    let test: Option<Test> = shell.selftest.as_ref().and_then(|_| std::env::var("SPRAVY_BOARD_TEST").ok()).and_then(|t| serde_json::from_str(&t).ok());
    let paths = app.path();
    let data = paths.app_data_dir().unwrap_or_else(|_| std::env::temp_dir().join("weft"));
    let _ = std::fs::create_dir_all(&data);
    let state = data.join("board.json");
    migrate(paths.config_dir().ok().map(|c| c.join("Správy").join("board.json")), &state);
    let out = data.join("board-out");
    let _ = bs.out.set(out.clone());
    let downloads = test
        .as_ref()
        .and_then(|t| t.downloads.clone())
        .or_else(|| paths.download_dir().ok())
        .or_else(|| paths.home_dir().ok().map(|h| h.join("Downloads")))
        .unwrap_or_else(|| data.join("Downloads"));
    let mut o = Options::new(downloads.join("Weft"), state, format!("Weft {}", hostname()));
    let events = app.clone();
    o.on_event = Arc::new(move |ev: Value| {
        if let Some(w) = events.get_webview_window("main") {
            let _ = w.eval(format!("window.__weftBoard && window.__weftBoard({ev})"));
        }
    });
    o.log = Arc::new(|l| log_line(&l));
    match &test {
        Some(t) => {
            let net = Tailnet { self_ip: t.me.clone(), peers: t.peers.iter().map(|p| TailPeer { ip: Some(p.ip.clone()), online: p.online, name: String::new() }).collect() };
            o.tailnet = Arc::new(move || {
                let net = net.clone();
                Box::pin(async move { Ok(net) })
            });
            o.hosts = t.hosts.clone();
            if let Some(p) = t.port {
                o.port = p;
            }
            if let Some(p) = t.probe_port {
                o.probe_port = p;
            }
            o.trusted = Some(Arc::new(|_, _| true));
            o.lan = Some(false);
        }
        None => o.tailnet = Arc::new(|| Box::pin(async { Ok(weft_board::tailscale_status().await) })),
    }
    let board = Board::new(o);
    sweep(&board, &out);
    let _ = bs.board.set(board.clone());
    tauri::async_runtime::spawn(async move {
        board.start().await;
        loop {
            tokio::time::sleep(SCAN_EVERY).await;
            board.scan().await; // after stop() it does nothing
        }
    });
}

/// The first start after the Electron shell takes its board (devices, items, its certificate: the devices know it).
fn migrate(old: Option<PathBuf>, new: &Path) {
    let Some(old) = old else { return };
    if new.exists() || !old.is_file() {
        return;
    }
    match std::fs::copy(&old, new) {
        Ok(_) => log_line(&format!("board taken over from {}", old.display())),
        Err(e) => log_line(&format!("board takeover {e}")),
    }
}

/// Copies no item names any more (the app quit while the page was handing one over) are deleted.
fn sweep(board: &Board, out: &Path) {
    let Ok(dirs) = std::fs::read_dir(out) else { return };
    let kept: Vec<PathBuf> = board.state()["items"]
        .as_array()
        .into_iter()
        .flatten()
        .flat_map(|it| it["files"].as_array().cloned().unwrap_or_default())
        .filter_map(|f| f["path"].as_str().map(PathBuf::from))
        .filter_map(|p| p.parent().map(Path::to_path_buf))
        .collect();
    for d in dirs.flatten() {
        if !kept.contains(&d.path()) {
            let _ = std::fs::remove_dir_all(d.path());
        }
    }
}

/// Quitting waits until the board has written its state, told the devices it was sending to and closed (at most
/// STOP). Returns true when the exit must wait for it.
pub fn stop_then(app: &AppHandle, code: i32) -> bool {
    let shell = app.state::<Shell>();
    let Some(board) = shell.board.board.get().cloned() else { return false };
    if shell.board.stopped.swap(true, Ordering::SeqCst) {
        return false;
    }
    let h = app.clone();
    tauri::async_runtime::spawn(async move {
        let _ = tokio::time::timeout(weft_board::STOP, board.stop()).await;
        h.exit(code);
    });
    true
}

fn board(shell: &Shell) -> Result<Board, String> {
    shell.board.board.get().cloned().ok_or_else(|| "The board is not running".into())
}

#[tauri::command]
pub async fn board_call(app: AppHandle, window: WebviewWindow, shell: tauri::State<'_, Shell>, op: String, args: Vec<Value>) -> Result<Value, String> {
    from_app(&window, &shell)?;
    let b = board(&shell)?;
    let s = |n: usize| args.get(n).and_then(Value::as_str).unwrap_or("").to_string();
    let yes = |n: usize| args.get(n).is_some_and(|v| v.as_bool().unwrap_or(false));
    let index = args.get(1).and_then(Value::as_u64).unwrap_or(0) as usize;
    Ok(match op.as_str() {
        "state" => b.state(),
        "scan" => {
            b.scan().await;
            b.state()
        }
        "retry" => json!(b.retry(&s(0))),
        "default" => {
            b.set_default(&s(0), yes(1));
            Value::Null
        }
        "lan" => {
            b.set_lan(yes(0)).await;
            Value::Null
        }
        "forget" => {
            b.forget(&s(0));
            Value::Null
        }
        "respond" => {
            b.respond(&s(0), yes(1));
            Value::Null
        }
        "remove" => {
            let gone = b.remove(&s(0));
            // A sent file's copy goes with its item; received files stay in Downloads/Weft.
            if let (Some(it), Some(out)) = (&gone, shell.board.out.get()) {
                if it.dir == "out" {
                    for f in it.files.iter().flatten() {
                        let dir = f.path.as_ref().and_then(|p| Path::new(p).parent().map(Path::to_path_buf));
                        if let Some(dir) = dir.filter(|d| d.parent() == Some(out.as_path())) {
                            let _ = std::fs::remove_dir_all(dir);
                        }
                    }
                }
            }
            json!(gone.is_some())
        }
        "open" => match b.file_of(&s(0), index) {
            Some(f) => json!(app.opener().open_path(f.to_string_lossy(), None::<&str>).is_ok()),
            None => json!(false),
        },
        // An address for the page's <img>, <video>, <audio> or fetch (an MP3's cover): served by `serve` below.
        // Null for a file moved or deleted since: the page shows its name only.
        "media" => match b.file_of(&s(0), index) {
            Some(f) if f.is_file() => json!(media_url(&s(0), index)),
            _ => Value::Null,
        },
        "show" => {
            match b.file_of(&s(0), index) {
                Some(f) => {
                    let _ = app.opener().reveal_item_in_dir(f);
                }
                None => {
                    let _ = app.opener().open_path(b.dir().to_string_lossy(), None::<&str>);
                }
            }
            json!(true)
        }
        _ => return Err(format!("Unknown board op {op}")),
    })
}

/// A new copy for a file the page sends: its token.
#[tauri::command]
pub async fn board_file(window: WebviewWindow, shell: tauri::State<'_, Shell>, name: String, kind: String, size: u64) -> Result<String, String> {
    from_app(&window, &shell)?;
    let out = shell.board.out.get().ok_or("The board is not running")?;
    let id = format!("{:016x}", rand_u64());
    let dir = out.join(&id);
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let name = clean_name(&name);
    let path = dir.join(&name);
    std::fs::File::create(&path).map_err(|e| e.to_string())?;
    let kind = if kind.is_empty() { weft_board::file_type(&name).to_string() } else { kind.chars().take(100).collect() };
    shell.board.copies.lock().unwrap().insert(id.clone(), Copy { path, name, kind, size, written: 0 });
    Ok(id)
}

/// One piece of a copy, in order: the body is its bytes, headers x-token and x-offset.
#[tauri::command]
pub async fn board_put(window: WebviewWindow, shell: tauri::State<'_, Shell>, request: tauri::ipc::Request<'_>) -> Result<(), String> {
    from_app(&window, &shell)?;
    let tauri::ipc::InvokeBody::Raw(bytes) = request.body() else { return Err("bytes expected".into()) };
    if bytes.len() > PIECE_MAX {
        return Err("piece too big".into());
    }
    let header = |k: &str| request.headers().get(k).and_then(|v| v.to_str().ok()).map(str::to_string);
    let token = header("x-token").ok_or("no token")?;
    let offset: u64 = header("x-offset").and_then(|v| v.parse().ok()).ok_or("no offset")?;
    let (path, at) = {
        let copies = shell.board.copies.lock().unwrap();
        let c = copies.get(&token).ok_or("unknown copy")?;
        if offset != c.written || c.written + bytes.len() as u64 > c.size {
            return Err("piece out of order".into());
        }
        (c.path.clone(), c.written)
    };
    let data = bytes.clone();
    tauri::async_runtime::spawn_blocking(move || -> std::io::Result<()> {
        let mut f = std::fs::OpenOptions::new().write(true).open(&path)?;
        f.seek(SeekFrom::Start(at))?;
        f.write_all(&data)
    })
    .await
    .map_err(|e| e.to_string())?
    .map_err(|e| e.to_string())?;
    if let Some(c) = shell.board.copies.lock().unwrap().get_mut(&token) {
        c.written += bytes.len() as u64;
    }
    Ok(())
}

/// Sends the copies the page filled, or a text, to the default devices or `to` (fingerprints).
#[tauri::command]
pub async fn board_send(window: WebviewWindow, shell: tauri::State<'_, Shell>, files: Vec<String>, text: Option<String>, to: Option<Vec<String>>) -> Result<Value, String> {
    from_app(&window, &shell)?;
    let b = board(&shell)?;
    let mut recs = vec![];
    {
        let mut copies = shell.board.copies.lock().unwrap();
        for t in &files {
            let c = copies.remove(t).ok_or("unknown copy")?;
            if c.written != c.size {
                let _ = std::fs::remove_dir_all(c.path.parent().unwrap());
                return Err("the copy is not whole".into());
            }
            recs.push(FileRec { path: Some(c.path.to_string_lossy().to_string()), name: c.name, size: c.size, kind: c.kind, done: None });
        }
    }
    let text = text.filter(|t| !t.trim().is_empty()).map(|t| t.chars().take(100_000).collect::<String>());
    if recs.is_empty() && text.is_none() {
        return Ok(json!({ "error": "empty" }));
    }
    if text.is_some() {
        // a text goes alone, as in the Electron shell; copies made for it are not needed
        for r in &recs {
            if let Some(dir) = r.path.as_ref().and_then(|p| Path::new(p).parent()) {
                let _ = std::fs::remove_dir_all(dir);
            }
        }
        return Ok(b.send(None, text, to));
    }
    Ok(b.send(Some(recs), None, to))
}

fn rand_u64() -> u64 {
    use std::hash::{BuildHasher, Hasher};
    let mut h = std::collections::hash_map::RandomState::new().build_hasher();
    h.write_u128(std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_nanos()).unwrap_or(0));
    h.finish()
}

/// The scheme of the board's files for the page (`serve`). Windows (WebView2) reaches a custom scheme as
/// http://<scheme>.localhost, which Chromium counts as secure, so an https page may load it.
pub const MEDIA_SCHEME: &str = "weft-board";
/// A bigger answer to a Range goes in parts: a video asks for the rest, as from a web server.
const MEDIA_PART: u64 = 8 << 20;
/// Without a Range (a picture) the whole file, up to this; a bigger one answers its first part.
const MEDIA_WHOLE: u64 = 64 << 20;

fn media_url(id: &str, index: usize) -> String {
    let id: String = url::form_urlencoded::byte_serialize(id.as_bytes()).collect();
    if cfg!(windows) {
        format!("http://{MEDIA_SCHEME}.localhost/file/{id}/{index}")
    } else {
        format!("{MEDIA_SCHEME}://localhost/file/{id}/{index}")
    }
}

/// The answer to a window other than the main one.
pub fn refused() -> tauri::http::Response<Vec<u8>> {
    tauri::http::Response::builder().status(tauri::http::StatusCode::FORBIDDEN).body(Vec::new()).unwrap()
}

/// One file the board holds (`file_of`: an arrival once whole, a sent one), by parts when asked.
pub fn serve(app: &AppHandle, req: &tauri::http::Request<Vec<u8>>) -> tauri::http::Response<Vec<u8>> {
    use tauri::http::{header, Response, StatusCode};
    let shell = app.state::<Shell>();
    let origin = if shell.origin.is_empty() { "*".to_string() } else { shell.origin.clone() };
    let base = || {
        Response::builder()
            .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, origin.as_str())
            .header(header::ACCESS_CONTROL_EXPOSE_HEADERS, "Content-Range, Content-Length")
            .header(header::ACCESS_CONTROL_ALLOW_HEADERS, "Range")
    };
    let empty = |status: StatusCode| base().status(status).body(Vec::new()).unwrap();
    if req.method() == tauri::http::Method::OPTIONS {
        return empty(StatusCode::NO_CONTENT);
    }
    let mut parts = req.uri().path().trim_start_matches('/').split('/');
    let (Some("file"), Some(id), Some(n), None) = (parts.next(), parts.next(), parts.next(), parts.next()) else { return empty(StatusCode::NOT_FOUND) };
    let id: String = url::form_urlencoded::parse(format!("i={id}").as_bytes()).next().map(|(_, v)| v.into_owned()).unwrap_or_default();
    let (Ok(b), Ok(n)) = (board(&shell), n.parse::<usize>()) else { return empty(StatusCode::NOT_FOUND) };
    let Some(path) = b.file_of(&id, n) else { return empty(StatusCode::NOT_FOUND) };
    let Ok(mut file) = std::fs::File::open(&path) else { return empty(StatusCode::NOT_FOUND) };
    let size = file.metadata().map(|m| m.len()).unwrap_or(0);
    let range = req.headers().get(header::RANGE).and_then(|v| v.to_str().ok()).and_then(|v| v.strip_prefix("bytes=")).and_then(|v| v.split_once('-'));
    let (start, end, partial) = match range {
        Some((a, z)) if !a.is_empty() || !z.is_empty() => {
            let start = if a.is_empty() { size.saturating_sub(z.parse().unwrap_or(0)) } else { a.parse().unwrap_or(u64::MAX) };
            let end = if a.is_empty() || z.is_empty() { size.saturating_sub(1) } else { z.parse::<u64>().unwrap_or(0).min(size.saturating_sub(1)) };
            if start >= size || start > end {
                return base().status(StatusCode::RANGE_NOT_SATISFIABLE).header(header::CONTENT_RANGE, format!("bytes */{size}")).body(Vec::new()).unwrap();
            }
            (start, end.min(start + MEDIA_PART - 1), true)
        }
        // A whole file only while it is small; a big one answers its first part, and the player asks on.
        _ if size > MEDIA_WHOLE => (0, MEDIA_PART - 1, true),
        _ => (0, size.saturating_sub(1), false),
    };
    let mut body = vec![0u8; if size == 0 { 0 } else { (end - start + 1) as usize }];
    if file.seek(SeekFrom::Start(start)).and_then(|_| std::io::Read::read_exact(&mut file, &mut body)).is_err() {
        return empty(StatusCode::INTERNAL_SERVER_ERROR);
    }
    let r = base()
        .status(if partial { StatusCode::PARTIAL_CONTENT } else { StatusCode::OK })
        .header(header::CONTENT_TYPE, media_type(&path))
        .header(header::ACCEPT_RANGES, "bytes")
        .header(header::CONTENT_LENGTH, body.len().to_string());
    let r = if partial { r.header(header::CONTENT_RANGE, format!("bytes {start}-{end}/{size}", end = start + body.len() as u64 - 1)) } else { r };
    r.body(if req.method() == tauri::http::Method::HEAD { Vec::new() } else { body }).unwrap()
}

fn media_type(path: &Path) -> &'static str {
    match path.extension().and_then(|e| e.to_str()).map(str::to_ascii_lowercase).as_deref() {
        Some("jpg" | "jpeg") => "image/jpeg",
        Some("png") => "image/png",
        Some("gif") => "image/gif",
        Some("webp") => "image/webp",
        Some("avif") => "image/avif",
        Some("bmp") => "image/bmp",
        Some("mp4" | "m4v") => "video/mp4",
        Some("mov") => "video/quicktime",
        Some("webm") => "video/webm",
        Some("mkv") => "video/x-matroska",
        Some("mp3") => "audio/mpeg",
        Some("m4a") => "audio/mp4",
        Some("aac") => "audio/aac",
        Some("ogg" | "oga" | "opus") => "audio/ogg",
        Some("wav") => "audio/wav",
        Some("flac") => "audio/flac",
        _ => "application/octet-stream",
    }
}
