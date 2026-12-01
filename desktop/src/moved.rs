//! The first start after the Electron shell (docs/navrhy/2026-12-prepis, R4): its last version writes
//! `<config>/Správy/weft-export.json` when it quits, the main window's localStorage and the cookies of each login and
//! call profile. This shell puts the localStorage back into the main window (only keys it does not have yet: what it
//! wrote itself since wins) and keeps each profile's cookies until that profile's first window opens, then deletes the
//! export once the page has loaded with it. The board's board.json moves in board.rs.
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
use tauri::webview::cookie::{time::OffsetDateTime, Cookie, Expiration, SameSite};
use tauri::{AppHandle, Manager, WebviewWindow};

#[derive(Deserialize)]
struct Export {
    #[serde(default)]
    origin: String,
    #[serde(default, rename = "localStorage")]
    local_storage: Map<String, Value>,
    #[serde(default)]
    cookies: HashMap<String, Vec<OldCookie>>,
}

/// A cookie as Electron's `cookies.get` gives it.
#[derive(Deserialize, Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct OldCookie {
    name: String,
    value: String,
    #[serde(default)]
    domain: Option<String>,
    #[serde(default)]
    path: Option<String>,
    #[serde(default)]
    secure: bool,
    #[serde(default)]
    http_only: bool,
    #[serde(default)]
    expiration_date: Option<f64>,
    #[serde(default)]
    same_site: Option<String>,
}

#[derive(Default)]
pub struct Moved {
    export: Mutex<Option<PathBuf>>,
}

fn export_path(app: &AppHandle) -> Option<PathBuf> {
    Some(app.path().config_dir().ok()?.join("Správy").join("weft-export.json"))
}

/// Reads the export, if there is one: each profile's cookies go to its folder (`import-cookies.json`) and the
/// localStorage comes back as a script for the main window. The export stays until `loaded`.
pub fn take(app: &AppHandle, origin: &str) -> Option<String> {
    let path = export_path(app)?;
    let text = std::fs::read_to_string(&path).ok()?;
    let Ok(ex) = serde_json::from_str::<Export>(&text) else {
        crate::log_line("weft-export.json unreadable");
        return None;
    };
    for (profile, cookies) in &ex.cookies {
        if cookies.is_empty() || !(profile.starts_with("login-") || profile.starts_with("call-")) {
            continue;
        }
        let dir = crate::web::profile_dir(app, profile);
        let _ = std::fs::create_dir_all(&dir);
        let _ = write_private(&dir.join("import-cookies.json"), &serde_json::to_vec(cookies).unwrap_or_default());
    }
    *app.state::<crate::Shell>().moved.export.lock().unwrap() = Some(path);
    if ex.local_storage.is_empty() || ex.origin != origin {
        return None;
    }
    Some(format!(
        "(() => {{ if (window.top !== window || location.origin !== {o}) return; const d = {d}; for (const k of Object.keys(d)) if (localStorage.getItem(k) === null && typeof d[k] === 'string') localStorage.setItem(k, d[k]); }})();",
        o = serde_json::to_string(origin).unwrap(),
        d = Value::Object(ex.local_storage)
    ))
}

/// The main window's page loaded (with the localStorage put back): the export goes.
pub fn loaded(app: &AppHandle) {
    if let Some(p) = app.state::<crate::Shell>().moved.export.lock().unwrap().take() {
        let _ = std::fs::remove_file(p);
    }
}

/// A profile's first window: the cookies Electron's profile had (once).
pub fn apply_cookies(win: &WebviewWindow, profile_dir: &Path) {
    let file = profile_dir.join("import-cookies.json");
    let Ok(text) = std::fs::read(&file) else { return };
    let cookies: Vec<OldCookie> = serde_json::from_slice(&text).unwrap_or_default();
    for c in cookies {
        let mut b = Cookie::build((c.name, c.value)).path(c.path.unwrap_or_else(|| "/".into())).secure(c.secure).http_only(c.http_only);
        if let Some(d) = c.domain.filter(|d| !d.is_empty()) {
            b = b.domain(d);
        }
        if let Some(t) = c.expiration_date.and_then(|s| OffsetDateTime::from_unix_timestamp(s as i64).ok()) {
            b = b.expires(Expiration::DateTime(t));
        }
        b = match c.same_site.as_deref() {
            Some("strict") => b.same_site(SameSite::Strict),
            Some("lax") => b.same_site(SameSite::Lax),
            Some("no_restriction") => b.same_site(SameSite::None),
            _ => b,
        };
        let _ = win.set_cookie(b.build());
    }
    let _ = std::fs::remove_file(file);
}

fn write_private(path: &Path, bytes: &[u8]) -> std::io::Result<()> {
    let mut o = std::fs::OpenOptions::new();
    o.create(true).write(true).truncate(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        o.mode(0o600);
    }
    std::io::Write::write_all(&mut o.open(path)?, bytes)
}
