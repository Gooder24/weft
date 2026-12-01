//! What the login, call and follow windows share: their profiles (one folder each, as Electron's
//! `persist:login-<host>` and `persist:call-<network>`), their way out (route.rs), the login log and reading a page.
use std::collections::HashMap;
use std::io::Write;
use std::path::PathBuf;
use std::sync::Arc;
use std::time::Duration;

use serde_json::Value;
use tauri::{AppHandle, Manager, WebviewWindow};
use tokio::sync::Mutex;

use crate::route::Route;

/// Where those windows go out: SPRAVY_LOGIN_VIA (an ssh host; empty: directly), else asus in a developer's build
/// and directly in an installed one (Weft.exe on someone else's PC has no way to asus).
pub fn via() -> String {
    std::env::var("SPRAVY_LOGIN_VIA").unwrap_or_else(|_| if cfg!(debug_assertions) { "asus".into() } else { String::new() })
}

/// A self-test: its stand-in ssh (SPRAVY_SSH) and certificates of its stand-in sites are taken.
pub fn selftest() -> bool {
    std::env::var_os("SPRAVY_SELFTEST").is_some_and(|v| !v.is_empty())
}

#[derive(Default)]
pub struct Routes(Mutex<HashMap<String, Route>>);

impl Routes {
    /// The route of a profile, made once for the shell's run.
    pub async fn get(&self, name: &str) -> Result<Route, String> {
        let mut m = self.0.lock().await;
        if let Some(r) = m.get(name) {
            return Ok(r.clone());
        }
        let r = Route::new().await.map_err(|e| e.to_string())?;
        m.insert(name.to_string(), r.clone());
        Ok(r)
    }
}

/// A profile's folder: <app data>/profiles/<name>.
pub fn profile_dir(app: &AppHandle, name: &str) -> PathBuf {
    let safe: String = name.chars().map(|c| if c.is_ascii_alphanumeric() || c == '-' || c == '.' { c } else { '_' }).collect();
    app.path().app_data_dir().unwrap_or_else(|_| std::env::temp_dir().join("weft")).join("profiles").join(safe)
}

/// The browser's arguments for a profile (WebView2 takes them when the profile's process starts): wry's own, and
/// the route as its proxy, loopback included (Chromium would send 127.0.0.1 and localhost past it otherwise).
#[cfg_attr(not(windows), allow(dead_code))]
pub fn browser_args(route: Option<&Route>, fake_camera: bool) -> String {
    let mut a = String::from("--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection --autoplay-policy=no-user-gesture-required");
    if let Some(r) = route {
        a.push_str(&format!(" --proxy-server={} --proxy-bypass-list=<-loopback>", r.proxy()));
    }
    if selftest() {
        // the self-test's stand-ins for the networks' sites have certificates of their own
        a.push_str(" --ignore-certificate-errors");
        if fake_camera {
            a.push_str(" --use-fake-device-for-media-stream --use-fake-ui-for-media-stream");
        }
    }
    a
}

/// Where each login, call and follow window went (host and path, no query) and what it refused, never values:
/// $XDG_CACHE_HOME/spravy/login.log or ~/.cache/spravy/login.log, readable by the user only.
pub fn log_login(line: &str) {
    let dir = std::env::var_os("XDG_CACHE_HOME").filter(|v| !v.is_empty()).map(PathBuf::from).or_else(|| {
        let home = std::env::var_os("HOME").or_else(|| std::env::var_os("USERPROFILE"))?;
        Some(PathBuf::from(home).join(".cache"))
    });
    let Some(dir) = dir.map(|d| d.join("spravy")) else { return };
    let _ = std::fs::create_dir_all(&dir);
    let mut o = std::fs::OpenOptions::new();
    o.create(true).append(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        o.mode(0o600);
    }
    if let Ok(mut f) = o.open(dir.join("login.log")) {
        let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0);
        let _ = writeln!(f, "{now} {line}");
    }
    crate::log_line(line);
}

/// Host and path of an address, for the log and titles.
pub fn where_(url: &url::Url) -> String {
    format!("{}{}", url.host_str().unwrap_or(""), url.path())
}

/// Runs `js` in the page's main frame; its value (None: no answer within 3 s, or the page threw).
pub async fn eval(win: &WebviewWindow, js: &str) -> Option<Value> {
    let (tx, rx) = tokio::sync::oneshot::channel();
    let tx = Arc::new(std::sync::Mutex::new(Some(tx)));
    let code = format!("(() => {{ try {{ return {js}; }} catch {{ return null; }} }})()");
    win.eval_with_callback(code, move |v| {
        if let Some(tx) = tx.lock().unwrap().take() {
            let _ = tx.send(v);
        }
    })
    .ok()?;
    let raw = tokio::time::timeout(Duration::from_secs(3), rx).await.ok()?.ok()?;
    serde_json::from_str(&raw).ok()
}
