// Weft's desktop shell: the Weft server's page in one window, with what a browser tab cannot do (login, call and
// follow windows, the board, moving over from Beeper) behind `window.desktop`, which only that page may call.
// Windows (WebView2) and macOS 14 or newer (WebKit; no call and follow windows there, calls.rs networks) are released.
// What it must keep from the Electron shell (main.js, preload.js) is listed in docs/navrhy/2026-12-prepis (R4).
//
//   SPRAVY_URL=https://… weft          the server; else ~/.config/weft/url's first line, else the one built in
//                                      (WEFT_SERVER at build time, the repository variable in CI)
//   SPRAVY_SELFTEST=1 SPRAVY_SELFTEST_OUT=<file> weft
//                                      opens SPRAVY_URL or example.com (never the built-in server), lets the page call the shell once
//                                      and writes "selftest ok" or "selftest failed: …" to the file, then quits;
//                                      SPRAVY_SELFTEST=page: the page calls selftestDone() when it is done (tests/shell.ts)
//   SPRAVY_DEVTOOLS_PORT=<port> weft  (Windows) the main window answers the DevTools protocol on 127.0.0.1 (tests/bench)
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod board;
mod calls;
mod cdp;
mod login;
mod moved;
mod route;
mod web;

use std::{fs, path::PathBuf, sync::Mutex, time::Duration};
use tauri::{
    ipc::CapabilityBuilder,
    utils::config::BackgroundThrottlingPolicy,
    webview::{NewWindowResponse, PageLoadEvent},
    AppHandle, Manager, WebviewUrl, WebviewWindow, WebviewWindowBuilder, WindowEvent,
};
use tauri_plugin_dialog::{DialogExt, MessageDialogKind};
use tauri_plugin_opener::OpenerExt;
use url::Url;

/// The Weft server: SPRAVY_URL, else the first line of ~/.config/weft/url, else the server this build was made for.
fn app_url() -> Option<Url> {
    let saved = || {
        let home = std::env::var_os("HOME").or_else(|| std::env::var_os("USERPROFILE"))?;
        let text = fs::read_to_string(PathBuf::from(home).join(".config/weft/url")).ok()?;
        Some(text.lines().next()?.trim().to_string()).filter(|s| !s.is_empty())
    };
    let raw = std::env::var("SPRAVY_URL")
        .ok()
        .filter(|s| !s.is_empty())
        .or_else(saved)
        .or_else(|| option_env!("WEFT_SERVER").map(str::to_string))?;
    Url::parse(&raw).ok().filter(|u| matches!(u.scheme(), "http" | "https"))
}

struct Shell {
    origin: String,
    selftest: Option<PathBuf>,
    done: Mutex<bool>,
    beeper: std::sync::Arc<Mutex<weft_beeper::Beeper>>,
    board: board::BoardShell,
    logins: login::Logins,
    calls: calls::Calls,
    moved: moved::Moved,
    routes: web::Routes,
}

/// 16 hex digits nobody can guess ahead (labels, copies, probe paths).
fn rand_hex() -> String {
    use std::hash::{BuildHasher, Hasher};
    let mut h = std::collections::hash_map::RandomState::new().build_hasher();
    h.write_u128(std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_nanos()).unwrap_or(0));
    format!("{:016x}", h.finish())
}

/// The page's API (preload.js in Electron). It is made only in the main window's top frame and only on the server's
/// origin; the shell checks both again on every call.
fn desktop_api(origin: &str) -> String {
    format!(
        r#"(() => {{
  if (window.top !== window || location.origin !== {origin}) return;
  const invoke = (cmd, args) => window.__TAURI_INTERNALS__.invoke(cmd, args);
  const PIECE = 4 << 20;
  const boardListeners = new Set();
  // the board's events come by the shell's eval (board.rs on_event)
  Object.defineProperty(window, '__weftBoard', {{ value: (ev) => {{ for (const fn of boardListeners) {{ try {{ fn(ev); }} catch (e) {{ console.error(e); }} }} }} }});
  window.desktop = Object.freeze({{
    focus: () => invoke('focus_main'),
    // Login windows (login.rs): a bridge's sign-in page; resolves with the fields it asked for.
    collect: (spec) => invoke('collect', {{ spec }}),
    cancelCollect: () => invoke('cancel_collect'),
    // Call and follow windows (calls.rs): one chat or profile each; forgetCalls signs them all out.
    callNetworks: {call_nets}, call: (spec) => invoke('call', {{ spec }}), forgetCalls: {forget_calls},
    followNetworks: {follow_nets}, follow: (spec) => invoke('follow', {{ spec }}),
    // „Prejsť z Beeperu“ (beeper/): a copy of Beeper Desktop's index.db and the cached files asked for, read in
    // pieces; beeperDone deletes the copy.
    beeperFind: () => invoke('beeper_find'),
    beeperMedia: (ids) => invoke('beeper_media', {{ ids }}),
    beeperPiece: (name, offset, length) => invoke('beeper_piece', {{ name, offset, length }}).then((b) => new Uint8Array(b)),
    beeperDone: () => invoke('beeper_done'),
    // The board (board.rs). A file goes as its bytes, in pieces, into a copy the shell sends: the page names no path.
    board: Object.freeze({{
      call: (op, ...args) => invoke('board_call', {{ op, args }}),
      send: async ({{ files = [], text, to }} = {{}}) => {{
        const tokens = [];
        for (const f of Array.from(files)) {{
          if (!(f instanceof Blob)) throw new Error('Not a file');
          const token = await invoke('board_file', {{ name: f.name || 'obrazok.png', kind: f.type || '', size: f.size }});
          for (let at = 0; at < f.size; at += PIECE) {{
            const bytes = new Uint8Array(await f.slice(at, at + PIECE).arrayBuffer());
            await window.__TAURI_INTERNALS__.invoke('board_put', bytes, {{ headers: {{ 'x-token': token, 'x-offset': String(at) }} }});
          }}
          tokens.push(token);
        }}
        return invoke('board_send', {{ files: tokens, text: typeof text === 'string' ? text : null, to: Array.isArray(to) ? to.map(String) : null }});
      }},
      on: (fn) => {{ boardListeners.add(fn); return () => boardListeners.delete(fn); }},
    }}),
  }});
  // Ctrl+Q quits Weft, as in the Electron shell.
  addEventListener('keydown', (e) => {{
    if (e.ctrlKey && !e.altKey && !e.shiftKey && !e.metaKey && e.key.toLowerCase() === 'q') {{ e.preventDefault(); invoke('quit_app'); }}
  }}, true);
  // A link to another site opens in the normal browser (on_new_window), also where the window cannot tell a link
  // from a frame loading (WebKit asks on_navigation for frames too).
  addEventListener('click', (e) => {{
    const a = e.target instanceof Element && e.target.closest('a[href]');
    if (!a || e.defaultPrevented || e.button !== 0) return;
    const to = new URL(a.href, location.href);
    if (to.origin === location.origin || !/^https?:$/.test(to.protocol)) return;
    e.preventDefault();
    window.open(to.href, '_blank', 'noopener');
  }});
}})();"#,
        origin = serde_json::to_string(origin).unwrap(),
        call_nets = calls::networks()["call"],
        follow_nets = calls::networks()["follow"],
        // without call windows there is nothing to sign out of (Settings → Účty leaves its row out)
        forget_calls = if cfg!(target_os = "macos") { "undefined" } else { "() => invoke('forget_calls')" },
    )
}

/// Only the main window's page on the server's origin may call the shell.
pub(crate) fn from_app(window: &WebviewWindow, shell: &Shell) -> Result<(), String> {
    let ok = window.label() == "main" && window.url().map(|u| u.origin().ascii_serialization() == shell.origin).unwrap_or(false);
    if ok { Ok(()) } else { Err("Not allowed".into()) }
}

#[tauri::command]
fn focus_main(window: WebviewWindow, shell: tauri::State<Shell>) -> Result<(), String> {
    from_app(&window, &shell)?;
    let _ = window.unminimize();
    let _ = window.show();
    let _ = window.set_focus();
    Ok(())
}

#[tauri::command]
async fn beeper_find(window: WebviewWindow, shell: tauri::State<'_, Shell>) -> Result<serde_json::Value, String> {
    from_app(&window, &shell)?;
    let beeper = shell.beeper.clone();
    // a big index.db must not stall the window
    tauri::async_runtime::spawn_blocking(move || {
        Ok(match beeper.lock().unwrap().find(&weft_beeper::beeper_dir()).map_err(|e| e.to_string())? {
            weft_beeper::Found::None => serde_json::json!({ "found": false }),
            weft_beeper::Found::Running => serde_json::json!({ "found": true, "running": true }),
            weft_beeper::Found::Copied(files) => serde_json::json!({ "found": true, "running": false, "files": files }),
        })
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn beeper_media(window: WebviewWindow, shell: tauri::State<'_, Shell>, ids: Vec<serde_json::Value>) -> Result<std::collections::BTreeMap<String, u64>, String> {
    from_app(&window, &shell)?;
    let ids: Vec<String> = ids.into_iter().filter_map(|v| v.as_str().map(str::to_string)).collect();
    let beeper = shell.beeper.clone();
    tauri::async_runtime::spawn_blocking(move || beeper.lock().unwrap().media(&ids).map_err(str::to_string)).await.map_err(|e| e.to_string())?
}

#[tauri::command]
async fn beeper_piece(window: WebviewWindow, shell: tauri::State<'_, Shell>, name: String, offset: u64, length: u64) -> Result<tauri::ipc::Response, String> {
    from_app(&window, &shell)?;
    let beeper = shell.beeper.clone();
    let bytes = tauri::async_runtime::spawn_blocking(move || beeper.lock().unwrap().piece(&name, offset, length).map_err(str::to_string))
        .await
        .map_err(|e| e.to_string())??;
    Ok(tauri::ipc::Response::new(bytes))
}

#[tauri::command]
fn beeper_done(window: WebviewWindow, shell: tauri::State<Shell>) -> Result<(), String> {
    from_app(&window, &shell)?;
    shell.beeper.lock().unwrap().forget();
    Ok(())
}

#[tauri::command]
fn quit_app(app: AppHandle, window: WebviewWindow, shell: tauri::State<Shell>) -> Result<(), String> {
    from_app(&window, &shell)?;
    app.exit(0);
    Ok(())
}

/// The self-test's call: proves the page got `window.desktop` and may call the shell.
#[tauri::command]
fn selftest_ping(app: AppHandle, window: WebviewWindow, shell: tauri::State<Shell>) -> Result<(), String> {
    from_app(&window, &shell)?;
    finish_selftest(&app, &shell, Ok(()));
    Ok(())
}

fn finish_selftest(app: &AppHandle, shell: &Shell, result: Result<(), String>) {
    let Some(out) = &shell.selftest else { return };
    let mut done = shell.done.lock().unwrap();
    if *done {
        return;
    }
    *done = true;
    let line = match result {
        Ok(()) => "selftest ok\n".to_string(),
        Err(e) => format!("selftest failed: {e}\n"),
    };
    let _ = fs::write(out, line);
    app.exit(0);
}

fn open_main(app: &AppHandle, url: Url) -> tauri::Result<WebviewWindow> {
    let origin = url.origin().ascii_serialization();
    let mut script = desktop_api(&origin);
    // what the Electron shell left (its localStorage), once
    if let Some(moved) = moved::take(app, &origin) {
        script.push('\n');
        script.push_str(&moved);
    }
    // SPRAVY_SELFTEST=1: the page's load ends the self-test; =page: the page ends it itself (selftestDone, tests/shell.ts)
    match std::env::var("SPRAVY_SELFTEST").as_deref() {
        Ok("page") => script.push_str("\nif (window.top === window && window.desktop) window.selftestDone = () => window.__TAURI_INTERNALS__.invoke('selftest_ping');"),
        Ok(_) => script.push_str("\nif (window.top === window) addEventListener('load', () => window.desktop && window.__TAURI_INTERNALS__.invoke('selftest_ping'));"),
        Err(_) => {}
    }
    let opener = app.clone();
    let links = app.clone();
    let own = origin.clone();
    let builder = WebviewWindowBuilder::new(app, "main", WebviewUrl::External(url));
    // SPRAVY_DEVTOOLS_PORT: the main window answers the DevTools protocol on 127.0.0.1:<port> (tests/bench measures
    // it the way it measures Electron's window); WebView2 only, WebKitGTK has no such protocol.
    #[cfg(windows)]
    let builder = match std::env::var("SPRAVY_DEVTOOLS_PORT").ok().and_then(|p| p.parse::<u16>().ok()) {
        Some(port) => builder.additional_browser_args(&format!("{} --remote-debugging-port={port}", web::browser_args(None, false))),
        None => builder,
    };
    let win = builder
        .title("Weft")
        .inner_size(1280.0, 820.0)
        // Behind other windows it still hears of codes at once.
        .background_throttling(BackgroundThrottlingPolicy::Disabled)
        .initialization_script(&script)
        // Files dropped on the page reach it (the board, a chat's attachments, an .ics on the calendar), not the shell.
        .disable_drag_drop_handler()
        // Links in messages open in the normal browser; the window only ever shows the app. WebView2 asks here for
        // the top frame alone; WebKit (macOS, and Linux in a developer's build) asks for every frame too, so there frames
        // of other sites load and the page's click handler (desktop_api) sends links out instead.
        .on_navigation(move |to| {
            if to.origin().ascii_serialization() == own {
                return true;
            }
            if cfg!(any(target_os = "linux", target_os = "macos")) {
                return matches!(to.scheme(), "http" | "https" | "about" | "blob" | "data");
            }
            if matches!(to.scheme(), "http" | "https") {
                let _ = opener.opener().open_url(to.as_str(), None::<&str>);
            }
            false
        })
        .on_new_window(move |to, _features| {
            if matches!(to.scheme(), "http" | "https") {
                let _ = links.opener().open_url(to.as_str(), None::<&str>);
            }
            NewWindowResponse::Deny
        })
        .on_page_load(move |_, payload| {
            if payload.event() == PageLoadEvent::Finished {
                log_line(&format!("page {}", payload.url().host_str().unwrap_or("")));
            }
        })
        .build()?;
    // Closing the window (Super+W, ✕) quits Weft with every other window, like Ctrl+Q.
    let quit = app.clone();
    win.on_window_event(move |event| {
        if let WindowEvent::Destroyed = event {
            quit.exit(0);
        }
    });
    Ok(win)
}

/// The menu bar of macOS, which also gives the page Cmd+C, Cmd+V and the rest. Quit goes through `exit`, as Ctrl+Q does,
/// so the board writes its state first (the system's own Quit ends the process at once).
#[cfg(target_os = "macos")]
fn mac_menu(app: &AppHandle) -> tauri::Result<tauri::menu::Menu<tauri::Wry>> {
    use tauri::menu::{MenuBuilder, MenuItemBuilder, SubmenuBuilder};
    let quit = MenuItemBuilder::with_id("quit", "Quit Weft").accelerator("Cmd+Q").build(app)?;
    let weft = SubmenuBuilder::new(app, "Weft").about(None).separator().hide().hide_others().show_all().separator().item(&quit).build()?;
    let edit = SubmenuBuilder::new(app, "Edit").undo().redo().separator().cut().copy().paste().select_all().build()?;
    let window = SubmenuBuilder::new(app, "Window").minimize().maximize().fullscreen().separator().close_window().build()?;
    MenuBuilder::new(app).items(&[&weft, &edit, &window]).build()
}

fn log_line(_line: &str) {
    #[cfg(debug_assertions)]
    eprintln!("{_line}");
}

fn main() {
    let selftest = std::env::var_os("SPRAVY_SELFTEST").filter(|v| !v.is_empty());
    let selftest_out = selftest.as_ref().map(|_| {
        std::env::var_os("SPRAVY_SELFTEST_OUT").map(PathBuf::from).unwrap_or_else(|| PathBuf::from("selftest.txt"))
    });
    // The self-test never opens the real server unless told to: SPRAVY_URL, else example.com.
    let url = if selftest.is_some() {
        Some(std::env::var("SPRAVY_URL").ok().and_then(|u| Url::parse(&u).ok()).unwrap_or_else(|| Url::parse("https://example.com/").unwrap()))
    } else {
        app_url()
    };
    let origin = url.as_ref().map(|u| u.origin().ascii_serialization()).unwrap_or_default();

    let mut builder = tauri::Builder::default();
    if selftest.is_none() {
        // A second start only brings the window to the front.
        builder = builder.plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            if let Some(w) = app.get_webview_window("main") {
                let _ = w.unminimize();
                let _ = w.show();
                let _ = w.set_focus();
            }
        }));
    }
    #[cfg(target_os = "macos")]
    {
        builder = builder.menu(mac_menu).on_menu_event(|app, e| {
            if e.id() == "quit" {
                app.exit(0);
            }
        });
    }
    builder
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        // The board's files for the page (board.rs `serve`), read off the main thread. Tauri gives a scheme to every
        // webview; only the main window's page gets an answer, login and call windows nothing.
        .register_asynchronous_uri_scheme_protocol(board::MEDIA_SCHEME, |ctx, req, responder| {
            let main = ctx.webview_label() == "main";
            let app = ctx.app_handle().clone();
            tauri::async_runtime::spawn_blocking(move || responder.respond(if main { board::serve(&app, &req) } else { board::refused() }));
        })
        .manage(Shell { origin: origin.clone(), selftest: selftest_out, done: Mutex::new(false), beeper: Default::default(), board: Default::default(), logins: Default::default(), calls: Default::default(), moved: Default::default(), routes: Default::default() })
        .invoke_handler(tauri::generate_handler![
            focus_main,
            quit_app,
            selftest_ping,
            moved::moved_done,
            beeper_find,
            beeper_media,
            beeper_piece,
            beeper_done,
            board::board_call,
            board::board_file,
            board::board_put,
            board::board_send,
            login::collect,
            login::cancel_collect,
            calls::call,
            calls::forget_calls,
            calls::follow
        ])
        .setup(move |app| {
            let handle = app.handle().clone();
            // copies an earlier run left behind (it crashed or was killed) hold decrypted chats
            app.state::<Shell>().beeper.lock().unwrap().sweep();
            let Some(url) = url.clone() else {
                handle
                    .dialog()
                    .message("Weft nevie, kde je server: nastav SPRAVY_URL alebo zapíš jeho celú adresu (https://…) do ~/.config/weft/url.")
                    .kind(MessageDialogKind::Error)
                    .title("Weft")
                    .blocking_show();
                handle.exit(1);
                return Ok(());
            };
            // The server's page (and nothing else) may call the shell's commands, in the main window only.
            app.add_capability(
                CapabilityBuilder::new("weft-page")
                    .remote(format!("{origin}/*"))
                    .window("main")
                    .permission("allow-focus-main")
                    .permission("allow-quit-app")
                    .permission("allow-selftest-ping")
                    .permission("allow-beeper-find")
                    .permission("allow-beeper-media")
                    .permission("allow-beeper-piece")
                    .permission("allow-beeper-done")
                    .permission("allow-board-call")
                    .permission("allow-board-file")
                    .permission("allow-board-put")
                    .permission("allow-board-send")
                    .permission("allow-collect")
                    .permission("allow-cancel-collect")
                    .permission("allow-moved-done")
                    .permission("allow-call")
                    .permission("allow-forget-calls")
                    .permission("allow-follow"),
            )?;
            open_main(&handle, url)?;
            board::start(&handle);
            if app.state::<Shell>().selftest.is_some() {
                let h = handle.clone();
                std::thread::spawn(move || {
                    // SPRAVY_SELFTEST_WAIT: seconds the page has (tests/windows.ts needs more)
                    let wait = std::env::var("SPRAVY_SELFTEST_WAIT").ok().and_then(|v| v.parse().ok()).unwrap_or(60);
                    std::thread::sleep(Duration::from_secs(wait));
                    let shell = h.state::<Shell>();
                    finish_selftest(&h, &shell, Err(format!("the page never called the shell ({wait} s)")));
                });
            }
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("Weft")
        .run(|app, event| match event {
            // the board first writes its state and tells the devices it was sending to (at most weft_board::STOP)
            tauri::RunEvent::ExitRequested { api, code, .. } => {
                if board::stop_then(app, code.unwrap_or(0)) {
                    api.prevent_exit();
                }
            }
            tauri::RunEvent::Exit => app.state::<Shell>().beeper.lock().unwrap().forget(),
            _ => {}
        });
}
