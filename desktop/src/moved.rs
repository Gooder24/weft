//! The first start after the Electron shell (docs/navrhy/2026-12-prepis, R4): its last version writes
//! `<config>/Správy/weft-export.json` when it quits, the main window's localStorage and the cookies of each login and
//! call profile. This shell puts the localStorage back into the main window (only keys it does not have yet: what it
//! wrote itself since wins) and keeps each profile's cookies until that profile's first window opens. The export goes
//! only once all of it is in: every profile's cookies staged and the page on the export's own origin saying it wrote
//! every key (`moved_done`); an error page, another server or a failed write keep it for the next start. The board's
//! board.json moves in board.rs.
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
/// localStorage comes back as a script for the main window, which calls `moved_done` once it wrote every key. The
/// script runs on every load of this first run, so it writes only once per tab (sessionStorage `weft:moved`): a key the
/// app removed afterwards (a sent draft) never comes back from the export on a reload.
pub fn take(app: &AppHandle, origin: &str) -> Option<String> {
    let path = export_path(app)?;
    let text = std::fs::read_to_string(&path).ok()?;
    let Ok(ex) = serde_json::from_str::<Export>(&text) else {
        crate::log_line("weft-export.json unreadable");
        return None;
    };
    let mut staged = true;
    for (profile, cookies) in &ex.cookies {
        if cookies.is_empty() || !(profile.starts_with("login-") || profile.starts_with("call-")) {
            continue;
        }
        let dir = crate::web::profile_dir(app, profile);
        let file = dir.join("import-cookies.json");
        // a profile that already took them in never gets them again (newer cookies of its own would be overwritten),
        // and a staged file left beside its mark (the shell stopped before removing it) goes now
        if dir.join(APPLIED).exists() {
            let _ = std::fs::remove_file(&file);
            continue;
        }
        // cookies a profile already staged stay as they are (a whole file, as staging renames it into place); a file
        // that does not read as cookies is staged again
        if staged_cookies(&file).is_some() {
            continue;
        }
        if std::fs::create_dir_all(&dir).and_then(|_| write_private(&file, &serde_json::to_vec(cookies).unwrap_or_default())).is_err() {
            crate::log_line("weft-export.json: a profile's cookies could not be staged, the export stays");
            staged = false;
        }
    }
    if ex.origin != origin {
        crate::log_line("weft-export.json is of another server, it stays");
        return None;
    }
    if !staged {
        return None;
    }
    if ex.local_storage.is_empty() {
        let _ = std::fs::remove_file(&path);
        return None;
    }
    *app.state::<crate::Shell>().moved.export.lock().unwrap() = Some(path);
    // JSON.parse, not an object literal: a key named __proto__ is a key like any other. All keys or none: a write that
    // throws (quota) takes back those of this pass and acknowledges nothing, so the next load tries the whole export
    // again and nothing the app deleted meanwhile comes back half.
    let data = serde_json::to_string(&Value::Object(ex.local_storage)).unwrap();
    Some(format!(
        "(() => {{ if (window.top !== window || location.origin !== {o}) return; if (sessionStorage.getItem('weft:moved') === null) {{ const d = JSON.parse({d}); const wrote = []; try {{ for (const k of Object.keys(d)) if (typeof d[k] === 'string' && localStorage.getItem(k) === null) {{ localStorage.setItem(k, d[k]); wrote.push(k); }} sessionStorage.setItem('weft:moved', '1'); }} catch (e) {{ for (const k of wrote) localStorage.removeItem(k); throw e; }} }} setTimeout(() => window.__TAURI_INTERNALS__.invoke('moved_done'), 0); }})();",
        o = serde_json::to_string(origin).unwrap(),
        d = serde_json::to_string(&data).unwrap()
    ))
}

/// The main window's page wrote every key of the export (a write that threw never calls it): the export goes.
#[tauri::command]
pub fn moved_done(window: WebviewWindow, shell: tauri::State<crate::Shell>) -> Result<(), String> {
    crate::from_app(&window, &shell)?;
    if let Some(p) = shell.moved.export.lock().unwrap().take() {
        let _ = std::fs::remove_file(p);
    }
    Ok(())
}

/// A profile's first window: the cookies Electron's profile had (once).
pub fn apply_cookies(win: &WebviewWindow, profile_dir: &Path) {
    let file = profile_dir.join("import-cookies.json");
    if !file.exists() {
        return;
    }
    // taken in before: a file left beside the mark is never applied over the profile's newer cookies
    if profile_dir.join(APPLIED).exists() {
        let _ = std::fs::remove_file(&file);
        return;
    }
    // staging renames a whole file into place, so one that does not read is damaged: it stays for take() to stage again
    let Some(cookies) = staged_cookies(&file) else {
        crate::log_line("import-cookies.json unreadable, kept");
        return;
    };
    let mut all = true;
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
        all &= win.set_cookie(b.build()).is_ok();
    }
    // a cookie the window refused is tried again with the profile's next window
    if all {
        // the mark first: without it a kept export would stage these cookies again over newer ones
        if file.parent().is_some_and(|d| write_private(&d.join(APPLIED), b"").is_ok()) {
            let _ = std::fs::remove_file(file);
        } else {
            crate::log_line("import-cookies.json: taken in, but the mark could not be written, kept");
        }
    } else {
        crate::log_line("import-cookies.json: a cookie was refused, kept for the next window");
    }
}

/// In a profile folder: Electron's cookies were taken in there (the export may stay longer for other reasons).
const APPLIED: &str = "import-cookies.applied";

fn staged_cookies(file: &Path) -> Option<Vec<OldCookie>> {
    serde_json::from_slice(&std::fs::read(file).ok()?).ok()
}

/// Writes a file of mode 600 beside the target and renames it into place: a reader sees all of it or nothing.
fn write_private(path: &Path, bytes: &[u8]) -> std::io::Result<()> {
    let tmp = path.with_file_name(format!("{}.part", path.file_name().and_then(|n| n.to_str()).unwrap_or("file")));
    let mut o = std::fs::OpenOptions::new();
    o.create(true).write(true).truncate(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        o.mode(0o600);
    }
    let mut f = o.open(&tmp)?;
    std::io::Write::write_all(&mut f, bytes)?;
    f.sync_all()?;
    drop(f);
    std::fs::rename(&tmp, path)
}
