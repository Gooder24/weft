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
