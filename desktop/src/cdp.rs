//! The Chrome DevTools Protocol of a window's own webview: what the Electron shell did through `webContents` and its
//! debugger (one browser identity also in frames of other sites, the history, looking at a page from a world of its
//! own, the hand's clicks for Discord). WebView2 (Windows) speaks it through `CallDevToolsProtocolMethod[ForSession]`;
//! WebKitGTK (Linux, a developer's build) has none, so there every call fails and the windows do without.
use serde_json::{json, Value};
use std::sync::Arc;
use std::time::Duration;
use tauri::WebviewWindow;

pub type Handler = Arc<dyn Fn(Value, Option<String>) + Send + Sync>;

/// One method, on the page (session None) or on a target attached to it (a frame of another site, a worker).
pub async fn call(win: &WebviewWindow, method: &str, params: Value, session: Option<&str>) -> Result<Value, String> {
    let rx = imp::call(win, method, params, session)?;
    match tokio::time::timeout(Duration::from_secs(10), rx).await {
        Ok(Ok(r)) => r,
        Ok(Err(_)) => Err(format!("{method}: no answer")),
        Err(_) => Err(format!("{method}: timed out")),
    }
}

/// Runs `f` with each event's parameters and its session (None: the page itself).
pub fn on(win: &WebviewWindow, event: &str, f: Handler) {
    imp::on(win, event, f)
}

#[cfg(windows)]
mod imp {
    use super::*;
    use tokio::sync::oneshot;
    use webview2_com::Microsoft::Web::WebView2::Win32::{
        ICoreWebView2DevToolsProtocolEventReceivedEventArgs2, ICoreWebView2_11,
    };
    use webview2_com::{take_pwstr, CallDevToolsProtocolMethodCompletedHandler, DevToolsProtocolEventReceivedEventHandler};
    use windows::core::{Interface, HSTRING, PWSTR};

    pub type Answer = oneshot::Receiver<Result<Value, String>>;

    pub fn call(win: &WebviewWindow, method: &str, params: Value, session: Option<&str>) -> Result<Answer, String> {
        let (tx, rx) = oneshot::channel();
        let (m, p, s) = (method.to_string(), params.to_string(), session.map(str::to_string));
        win.with_webview(move |pw| unsafe {
            let handler = CallDevToolsProtocolMethodCompletedHandler::create(Box::new(move |hr, json| {
                let _ = tx.send(hr.map_err(|e| e.message()).and_then(|_| serde_json::from_str(&json).map_err(|e| e.to_string())));
                Ok(())
            }));
            let Ok(core) = pw.controller().CoreWebView2() else { return };
            let _ = match s {
                None => core.CallDevToolsProtocolMethod(&HSTRING::from(m), &HSTRING::from(p), &handler),
                Some(s) => match core.cast::<ICoreWebView2_11>() {
                    Ok(c) => c.CallDevToolsProtocolMethodForSession(&HSTRING::from(s), &HSTRING::from(m), &HSTRING::from(p), &handler),
                    Err(e) => Err(e),
                },
            };
        })
        .map_err(|e| e.to_string())?;
        Ok(rx)
    }

    pub fn on(win: &WebviewWindow, event: &str, f: Handler) {
        let event = event.to_string();
        let _ = win.with_webview(move |pw| unsafe {
            let Ok(core) = pw.controller().CoreWebView2() else { return };
            let Ok(receiver) = core.GetDevToolsProtocolEventReceiver(&HSTRING::from(event)) else { return };
            let mut token = 0i64;
            let _ = receiver.add_DevToolsProtocolEventReceived(
                &DevToolsProtocolEventReceivedEventHandler::create(Box::new(move |_, args| {
                    let Some(args) = args else { return Ok(()) };
                    let mut json = PWSTR::null();
                    args.ParameterObjectAsJson(&mut json)?;
                    let params = serde_json::from_str(&take_pwstr(json)).unwrap_or(Value::Null);
                    let session = args
                        .cast::<ICoreWebView2DevToolsProtocolEventReceivedEventArgs2>()
                        .ok()
                        .and_then(|a| {
                            let mut s = PWSTR::null();
                            a.SessionId(&mut s).ok()?;
                            Some(take_pwstr(s))
                        })
                        .filter(|s| !s.is_empty());
                    f(params, session);
                    Ok(())
                })),
                &mut token,
            );
        });
    }
}

#[cfg(not(windows))]
mod imp {
    use super::*;
    pub type Answer = tokio::sync::oneshot::Receiver<Result<Value, String>>;
    pub fn call(_: &WebviewWindow, method: &str, _: Value, _: Option<&str>) -> Result<Answer, String> {
        Err(format!("{method}: this webview has no DevTools protocol"))
    }
    pub fn on(_: &WebviewWindow, _: &str, _: Handler) {}
}

/// Safari's own user agent on macOS: the webview there is Safari's WebKit but leaves „Safari“ out of its agent, and a
/// WebKit that says Chrome looks like a bot to the sites (no client hints, another engine).
#[cfg(target_os = "macos")]
pub fn safari_ua() -> String {
    static UA: std::sync::OnceLock<String> = std::sync::OnceLock::new();
    UA.get_or_init(|| {
        let version = std::process::Command::new("/usr/bin/defaults")
            .args(["read", "/Applications/Safari.app/Contents/Info", "CFBundleShortVersionString"])
            .output()
            .ok()
            .and_then(|o| String::from_utf8(o.stdout).ok())
            .map(|v| v.trim().to_string())
            .filter(|v| v.starts_with(|c: char| c.is_ascii_digit()) && v.chars().all(|c| c.is_ascii_digit() || c == '.'))
            .unwrap_or_else(|| "26.0".into());
        format!("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/{version} Safari/605.1.15")
    })
    .clone()
}

/// A Chrome user agent of the webview's own Chromium (WebView2 says Edg/ in it; sites get plain Chrome).
pub async fn chrome_ua(win: &WebviewWindow) -> String {
    let full = call(win, "Browser.getVersion", json!({}), None)
        .await
        .ok()
        .and_then(|v| v["userAgent"].as_str().and_then(chrome_version))
        .unwrap_or_else(|| "142.0.0.0".into());
    let os = if cfg!(windows) { "Windows NT 10.0; Win64; x64" } else if cfg!(target_os = "macos") { "Macintosh; Intel Mac OS X 10_15_7" } else { "X11; Linux x86_64" };
    format!("Mozilla/5.0 ({os}) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/{full} Safari/537.36")
}

fn chrome_version(ua: &str) -> Option<String> {
    let at = ua.find("Chrome/")? + 7;
    let v: String = ua[at..].chars().take_while(|c| c.is_ascii_digit() || *c == '.').collect();
    (!v.is_empty()).then_some(v)
}

/// The override a page and every frame of another site get: the user agent and client hints (Sec-CH-UA,
/// navigator.userAgentData) of the same Chrome on the system the agent names. Sites that see one Chrome in the agent
/// and another browser in its hints take it for a bot (Meta: endless captchas).
pub fn identity(ua: &str) -> Value {
    let full = chrome_version(ua).unwrap_or_else(|| "142.0.0.0".into());
    let major = full.split('.').next().unwrap_or("142").to_string();
    let (platform, nav, version) = if ua.contains("Windows") {
        ("Windows", "Win32", "10.0.0".to_string())
    } else if ua.contains("Mac OS X") {
        ("macOS", "MacIntel", "10.15.7".to_string())
    } else {
        let kernel = std::fs::read_to_string("/proc/sys/kernel/osrelease").unwrap_or_default();
        ("Linux", "Linux x86_64", kernel.trim().split(|c: char| !(c.is_ascii_digit() || c == '.')).next().unwrap_or("").to_string())
    };
    json!({
        "userAgent": ua,
        "platform": nav,
        "userAgentMetadata": {
            "brands": [{ "brand": "Google Chrome", "version": major }, { "brand": "Not?A_Brand", "version": "8" }, { "brand": "Chromium", "version": major }],
            "fullVersionList": [{ "brand": "Google Chrome", "version": full }, { "brand": "Not?A_Brand", "version": "8.0.0.0" }, { "brand": "Chromium", "version": full }],
            "fullVersion": full, "platform": platform, "platformVersion": version, "architecture": "x86", "model": "",
            "mobile": false, "bitness": "64", "wow64": false,
        },
    })
}

/// Makes the window (and each frame of another site, before its scripts run) present `ua` with matching client
/// hints. Call it before the window loads the site (on about:blank).
pub async fn present_as(win: &WebviewWindow, ua: &str) {
    let over = identity(ua);
    let auto = json!({ "autoAttach": true, "waitForDebuggerOnStart": true, "flatten": true });
    let w = win.clone();
    let (o, a) = (over.clone(), auto.clone());
    on(
        win,
        "Target.attachedToTarget",
        Arc::new(move |p, _| {
            let Some(id) = p["sessionId"].as_str().map(str::to_string) else { return };
            let (w, o, a) = (w.clone(), o.clone(), a.clone());
            tauri::async_runtime::spawn(async move {
                let _ = call(&w, "Emulation.setUserAgentOverride", o, Some(&id)).await;
                let _ = call(&w, "Target.setAutoAttach", a, Some(&id)).await;
                let _ = call(&w, "Runtime.runIfWaitingForDebugger", json!({}), Some(&id)).await;
            });
        }),
    );
    let _ = call(win, "Target.setAutoAttach", auto, None).await;
    let _ = call(win, "Emulation.setUserAgentOverride", over, None).await;
}

/// The main frame's id.
pub async fn main_frame(win: &WebviewWindow) -> Option<String> {
    call(win, "Page.getFrameTree", json!({}), None).await.ok()?["frameTree"]["frame"]["id"].as_str().map(str::to_string)
}

/// Evaluates `expr` in a world of its own over the page's DOM (the page's scripts never see it); its value, or None
/// (no answer within 3 s, an error, a page without CDP).
pub async fn look(win: &WebviewWindow, expr: &str) -> Option<Value> {
    let run = async {
        let frame = main_frame(win).await?;
        let world = call(win, "Page.createIsolatedWorld", json!({ "frameId": frame, "worldName": "weft-look" }), None).await.ok()?;
        let ctx = world["executionContextId"].as_i64()?;
        let r = call(win, "Runtime.evaluate", json!({ "expression": expr, "contextId": ctx, "returnByValue": true }), None).await.ok()?;
        if r.get("exceptionDetails").is_some() {
            return None;
        }
        Some(r["result"]["value"].clone())
    };
    tokio::time::timeout(Duration::from_secs(3), run).await.ok().flatten()
}

/// A mouse event at (x, y) in the page's CSS pixels: "mouseMoved", "mousePressed" or "mouseReleased".
pub async fn mouse(win: &WebviewWindow, kind: &str, x: f64, y: f64, pressed: bool) -> bool {
    let button = if kind == "mouseMoved" && !pressed { "none" } else { "left" };
    let mut p = json!({ "type": kind, "x": x, "y": y, "button": button, "buttons": if pressed || kind == "mousePressed" { 1 } else { 0 } });
    if kind != "mouseMoved" {
        p["clickCount"] = json!(1);
    }
    call(win, "Input.dispatchMouseEvent", p, None).await.is_ok()
}

/// Forgets the back/forward history (back never shows an earlier chat).
pub async fn reset_history(win: &WebviewWindow) {
    let _ = call(win, "Page.resetNavigationHistory", json!({}), None).await;
}

/// The history entry before the current one: its id and address.
pub async fn previous_entry(win: &WebviewWindow) -> Option<(i64, String)> {
    let h = call(win, "Page.getNavigationHistory", json!({}), None).await.ok()?;
    let i = h["currentIndex"].as_i64()?;
    let e = h["entries"].get(usize::try_from(i - 1).ok()?)?;
    Some((e["id"].as_i64()?, e["url"].as_str()?.to_string()))
}

pub async fn go_to_entry(win: &WebviewWindow, id: i64) {
    let _ = call(win, "Page.navigateToHistoryEntry", json!({ "entryId": id }), None).await;
}

pub async fn stop_loading(win: &WebviewWindow) {
    let _ = call(win, "Page.stopLoading", json!({}), None).await;
}

/// What a page does that the window must hear of: a committed main-frame load (`navigated`), and an in-page move
/// of the main frame (`in_page`, history.pushState and the like).
pub async fn watch_page(win: &WebviewWindow, navigated: Handler, in_page: Handler) {
    let main = Arc::new(std::sync::Mutex::new(main_frame(win).await.unwrap_or_default()));
    let m = main.clone();
    on(
        win,
        "Page.frameNavigated",
        Arc::new(move |p, s| {
            let f = &p["frame"];
            if s.is_some() || f.get("parentId").is_some_and(|v| !v.is_null()) {
                return;
            }
            *m.lock().unwrap() = f["id"].as_str().unwrap_or("").to_string();
            let url = format!("{}{}", f["url"].as_str().unwrap_or(""), f["urlFragment"].as_str().unwrap_or(""));
            navigated(json!(url), None);
        }),
    );
    on(
        win,
        "Page.navigatedWithinDocument",
        Arc::new(move |p, s| {
            if s.is_none() && p["frameId"].as_str() == Some(main.lock().unwrap().as_str()) {
                in_page(p["url"].clone(), None);
            }
        }),
    );
    let _ = call(win, "Page.enable", json!({}), None).await;
}

/// Calls `f` with "mouse", "key" or "touch" whenever a person presses something in the window (events the page
/// cannot make up: `isTrusted`), from a world of its own the page does not see. Presses this shell sends through
/// `mouse` count too: the caller counts them out.
pub async fn watch_input(win: &WebviewWindow, f: Handler) {
    const WORLD: &str = "weft-input";
    let source = r#"(() => {
  const say = (kind) => (e) => { if (e.isTrusted) try { __weftInput(kind); } catch {} };
  addEventListener('mousedown', say('mouse'), true);
  addEventListener('keydown', say('key'), true);
  addEventListener('touchstart', say('touch'), true);
})();"#;
    on(
        win,
        "Runtime.bindingCalled",
        Arc::new(move |p, s| {
            if s.is_none() && p["name"] == "__weftInput" {
                f(p["payload"].clone(), None);
            }
        }),
    );
    let _ = call(win, "Runtime.enable", json!({}), None).await;
    let _ = call(win, "Runtime.addBinding", json!({ "name": "__weftInput", "executionContextName": WORLD }), None).await;
    let _ = call(win, "Page.addScriptToEvaluateOnNewDocument", json!({ "source": source, "worldName": WORLD, "runImmediately": true }), None).await;
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn identity_follows_the_agent() {
        let w = identity("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.7390.54 Safari/537.36");
        assert_eq!(w["platform"], "Win32");
        assert_eq!(w["userAgentMetadata"]["platform"], "Windows");
        assert_eq!(w["userAgentMetadata"]["brands"][0]["version"], "141");
        assert_eq!(w["userAgentMetadata"]["fullVersion"], "141.0.7390.54");
        let l = identity("Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36");
        assert_eq!(l["userAgentMetadata"]["platform"], "Linux");
        assert_eq!(l["platform"], "Linux x86_64");
        assert_eq!(chrome_version("Mozilla/5.0 … Chrome/131.0.6778.86 Safari/537.36 Edg/131.0.2903.70").as_deref(), Some("131.0.6778.86"));
    }
}
