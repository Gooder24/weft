//! Login windows (`window.desktop.collect`): a bridge's sign-in page (Meta, Discord) in a window of its own, from
//! which the shell takes the fields the bridge asked for (cookies, localStorage, a request header) once the login is
//! done, then forgets everything but the device's ids. One window at a time; each service keeps a profile of its own,
//! as a browser would (a brand-new device on every try makes Instagram and Facebook distrust the login even more).
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use serde::Deserialize;
use serde_json::{json, Map, Value};
use tauri::{webview::NewWindowResponse, AppHandle, Manager, WebviewUrl, WebviewWindow, WebviewWindowBuilder, WindowEvent};
use url::Url;

use crate::web::{self, log_login, where_};
use crate::{cdp, from_app, route::Tunnel, Shell};

/// Cookies that only say "this device was here before"; they cannot sign anybody in.
const DEVICE_COOKIES: [&str; 4] = ["datr", "sb", "mid", "ig_did"];

#[derive(Deserialize, Default, Clone)]
pub struct Spec {
    url: String,
    #[serde(default)]
    title: Option<String>,
    #[serde(default)]
    hidden: bool,
    #[serde(default)]
    user_agent: Option<String>,
    #[serde(default)]
    fields: Vec<Field>,
    #[serde(default)]
    wait_for_url_pattern: Option<String>,
    #[serde(default)]
    initial_cookies: Vec<InitialCookie>,
}
#[derive(Deserialize, Default, Clone)]
struct Field {
    id: String,
    #[serde(default)]
    required: bool,
    #[serde(default)]
    sources: Vec<Source>,
}
#[derive(Deserialize, Default, Clone)]
struct Source {
    #[serde(rename = "type")]
    kind: String,
    #[serde(default)]
    name: String,
    #[serde(default)]
    cookie_domain: Option<String>,
    #[serde(default)]
    request_url_regex: Option<String>,
}
#[derive(Deserialize, Default, Clone)]
struct InitialCookie {
    name: String,
    value: String,
    domain: String,
    #[serde(default)]
    path: Option<String>,
    #[serde(default)]
    secure: bool,
    #[serde(default)]
    http_only: bool,
}

/// The one login window that may be open.
#[derive(Default)]
pub struct Logins {
    open: Mutex<Option<Open>>,
}
struct Open {
    label: String,
    /// Asks the window to end as closed by hand (cancelCollect, ✕).
    close: Arc<tokio::sync::Notify>,
}

/// Pages that come before the login is complete: never take cookies there. Instagram asks for its checks under
/// /accounts/; only the "save your login info" page there (onetap) comes after them.
fn not_yet(path: &str) -> bool {
    static CHECKS: &[&str] = &["checkpoint", "two_step_verification", "two_factor", "challenge", "captcha", "recover", "suspended", "auth_platform", "confirmemail"];
    let checking = path.split('/').any(|seg| CHECKS.iter().any(|c| seg.starts_with(c)));
    let login = matches!(path.trim_end_matches('/'), "/login" | "/login.php" | "/accounts/login");
    let accounts = path.starts_with("/accounts/") && !(path == "/accounts/onetap" || path.starts_with("/accounts/onetap/"));
    checking || login || accounts
}

/// The page's side of a request_header field: fetch and XMLHttpRequest of the login page tell the shell the header
/// (only those of addresses its regex takes), kept in the page for the shell's checks to read.
fn header_script(fields: &[Field], key: &str) -> String {
    let wanted: Vec<Value> = fields
        .iter()
        .flat_map(|f| f.sources.iter().filter(|s| s.kind == "request_header").map(move |s| json!({ "id": f.id, "name": s.name.to_lowercase(), "re": s.request_url_regex })))
        .collect();
    if wanted.is_empty() {
        return String::new();
    }
    format!(
        r#"(() => {{
  const wanted = {wanted};
  // what was seen is kept in the tab's sessionStorage too, so a navigation before the shell's next look loses nothing
  const saved = 'weft-login:' + {key};
  let got = {{}};
  try {{ got = JSON.parse(sessionStorage.getItem(saved) || '{{}}') || {{}}; }} catch {{}}
  Object.defineProperty(window, {key}, {{ value: () => got }});
  const note = (url, name, value) => {{
    if (!value) return;
    let href = ''; try {{ href = new URL(url, location.href).href; }} catch {{ return; }}
    for (const w of wanted) if (w.name === String(name).toLowerCase() && (!w.re || new RegExp(w.re).test(href))) {{
      got[w.id] = String(value);
      try {{ sessionStorage.setItem(saved, JSON.stringify(got)); }} catch {{}}
    }}
  }};
  const each = (headers, fn) => {{
    if (!headers) return;
    if (headers instanceof Headers) headers.forEach((v, k) => fn(k, v));
    else if (Array.isArray(headers)) headers.forEach(([k, v]) => fn(k, v));
    else Object.entries(headers).forEach(([k, v]) => fn(k, v));
  }};
  const fetch0 = window.fetch;
  window.fetch = function (input, init) {{
    try {{
      const url = input instanceof Request ? input.url : String(input);
      if (input instanceof Request) each(input.headers, (k, v) => note(url, k, v));
      each(init && init.headers, (k, v) => note(url, k, v));
    }} catch {{}}
    return fetch0.apply(this, arguments);
  }};
  const open0 = XMLHttpRequest.prototype.open, set0 = XMLHttpRequest.prototype.setRequestHeader;
  XMLHttpRequest.prototype.open = function (m, url) {{ this.__weftUrl = url; return open0.apply(this, arguments); }};
  XMLHttpRequest.prototype.setRequestHeader = function (k, v) {{ try {{ note(this.__weftUrl, k, v); }} catch {{}} return set0.apply(this, arguments); }};
}})();"#,
        wanted = Value::Array(wanted),
        key = serde_json::to_string(key).unwrap()
    )
}

#[tauri::command]
pub async fn collect(app: AppHandle, window: WebviewWindow, shell: tauri::State<'_, Shell>, spec: Spec) -> Result<Map<String, Value>, String> {
    from_app(&window, &shell)?;
    let start = Url::parse(&spec.url).ok().filter(|u| matches!(u.scheme(), "https" | "http")).ok_or("Prihlasovacia adresa je zlá.")?;
    let home = start.host_str().unwrap_or("").to_string();
    let close = Arc::new(tokio::sync::Notify::new());
    let label = format!("login-{}", crate::rand_hex());
    {
        let mut open = shell.logins.open.lock().unwrap();
        if let Some(o) = open.as_ref() {
            if let Some(w) = app.get_webview_window(&o.label) {
                let _ = w.set_focus();
            }
            return Err("Jedno prihlasovacie okno už je otvorené.".into());
        }
        *open = Some(Open { label: label.clone(), close: close.clone() });
    }
    let result = run(&app, &shell, &spec, &start, &home, &label, close).await;
    *shell.logins.open.lock().unwrap() = None;
    result
}

#[tauri::command]
pub fn cancel_collect(window: WebviewWindow, shell: tauri::State<'_, Shell>) -> Result<(), String> {
    from_app(&window, &shell)?;
    if let Some(o) = shell.logins.open.lock().unwrap().as_ref() {
        o.close.notify_one();
    }
    Ok(())
}

async fn run(app: &AppHandle, shell: &Shell, spec: &Spec, start: &Url, home: &str, label: &str, close: Arc<tokio::sync::Notify>) -> Result<Map<String, Value>, String> {
    log_login(&format!("start {home}"));
    let profile = format!("login-{home}");
    // The way out first: a tunnel through asus when the shell has one, else directly.
    let via = web::via();
    let route = if via.is_empty() { None } else { Some(shell.routes.get(&profile).await?) };
    let mut tunnel: Option<Tunnel> = None;
    if let Some(r) = &route {
        tunnel = Tunnel::open(&via, web::selftest(), || log_login("login tunnel ended")).await;
        r.set_upstream(tunnel.as_ref().map(|t| t.port));
        log_login(if tunnel.is_some() { "via tunnel" } else { "tunnel failed" });
        if tunnel.is_none() {
            return Err("Prihlásenie ide cez asus a tunel na asus sa nepodaril. Skús to znova, keď asus beží.".into());
        }
    } else {
        log_login("direct");
    }
    let key = format!("__weft{}", crate::rand_hex());
    let title = spec.title.clone().unwrap_or_else(|| "Prihlásenie".into());
    let closed_by_hand = Arc::new(AtomicBool::new(false));
    let dir = web::profile_dir(app, &profile);
    let popups: Popups = Default::default();
    let mut b = WebviewWindowBuilder::new(app, label, WebviewUrl::External(Url::parse("about:blank").unwrap()))
        .title(&title)
        .inner_size(560.0, 780.0)
        .visible(!spec.hidden)
        .data_directory(dir.clone())
        .on_document_title_changed({
            let title = title.clone();
            move |w, _| {
                if let Ok(u) = w.url() {
                    if u.scheme() != "about" {
                        let _ = w.set_title(&format!("{title} · {}", where_(&u)));
                    }
                }
            }
        })
        .on_new_window({
            // Login pages open their own popups (log in with Google): kept in this profile.
            let app = app.clone();
            let popups = popups.clone();
            let ua = spec.user_agent.clone();
            move |url, features| {
                log_login(&format!("popup {}", where_(&url)));
                let b = WebviewWindowBuilder::new(&app, format!("login-popup-{}", crate::rand_hex()), WebviewUrl::External(url)).window_features(features).title("Prihlásenie");
                #[cfg(target_os = "macos")]
                let b = b.user_agent(&cdp::safari_ua());
                match b.build() {
                    Ok(w) => {
                        popups.lock().unwrap().push(w.clone());
                        let (p, ua) = (w.clone(), ua.clone());
                        tauri::async_runtime::spawn(async move {
                            let ua = match ua {
                                Some(ua) => ua,
                                None => cdp::chrome_ua(&p).await,
                            };
                            cdp::present_as(&p, &ua).await;
                        });
                        NewWindowResponse::Create { window: w }
                    }
                    Err(_) => NewWindowResponse::Deny,
                }
            }
        });
    let script = header_script(&spec.fields, &key);
    if !script.is_empty() {
        b = b.initialization_script(&script);
    }
    #[cfg(not(target_os = "macos"))]
    if let Some(ua) = &spec.user_agent {
        b = b.user_agent(ua);
    }
    // The bridge's agent is a Chrome's; on macOS the window says what it is (cdp.rs) and keeps a store of its own.
    #[cfg(target_os = "macos")]
    {
        b = b.user_agent(&cdp::safari_ua()).profile_identifier(web::store_id(&profile));
    }
    #[cfg(windows)]
    {
        b = b.additional_browser_args(&web::browser_args(route.as_ref(), false));
    }
    #[cfg(not(windows))]
    if let Some(r) = &route {
        b = b.proxy_url(Url::parse(&r.proxy()).unwrap());
    }
    let win = b.build().map_err(|e| format!("Prihlasovacie okno sa neotvorilo: {e}"))?;
    log_login("window built");
    crate::moved::apply_cookies(&win, &dir);
    {
        let close = close.clone();
        let by_hand = closed_by_hand.clone();
        win.on_window_event(move |e| {
            if let WindowEvent::CloseRequested { api, .. } = e {
                api.prevent_close();
                by_hand.store(true, Ordering::SeqCst);
                close.notify_one();
            }
        });
    }
    // The way out is the route, proved before the service's page loads (a proxy WebView2 could not take is only a
    // warning in its log, and the page would go directly).
    if let Some(r) = &route {
        if !prove_route(&win, r).await {
            log_login("login route not in place");
            finish(&win, &popups, route.as_ref(), tunnel).await;
            return Err("Prihlasovacie okno nejde cez asus, preto sa neotvorilo.".into());
        }
        log_login("route proved");
    }
    for c in &spec.initial_cookies {
        let domain = c.domain.trim_start_matches('.');
        let mut ck = tauri::webview::Cookie::build((c.name.clone(), c.value.clone())).domain(c.domain.clone()).path(c.path.clone().unwrap_or_else(|| "/".into())).secure(c.secure).http_only(c.http_only).build();
        if domain.is_empty() {
            ck.unset_domain();
        }
        let _ = win.set_cookie(ck);
    }
    let ua = match &spec.user_agent {
        Some(ua) => ua.clone(),
        None => cdp::chrome_ua(&win).await,
    };
    cdp::present_as(&win, &ua).await;
    log_login("identity set");
    let _ = win.navigate(start.clone());

    let wait_for = spec.wait_for_url_pattern.as_deref().and_then(|p| regex::Regex::new(p).ok());
    let mut settled = 0;
    let mut last_log = String::new();
    // what was read stays read: a header seen on one page is gone from the next page's script
    let mut values = Map::new();
    let mut ticker = tokio::time::interval(Duration::from_millis(1500));
    loop {
        let closing = tokio::select! {
            _ = ticker.tick() => false,
            _ = close.notified() => true,
        };
        let url = win.url().ok();
        values.extend(read_fields(&win, &spec.fields, &key).await);
        let missing = spec.fields.iter().any(|f| f.required && !values.contains_key(&f.id));
        let where_now = url.as_ref().map(where_).unwrap_or_default();
        let note = format!("{where_now} {}", spec.fields.iter().map(|f| format!("{}={}", f.id, values.contains_key(&f.id) as u8)).collect::<Vec<_>>().join(" "));
        if note != last_log {
            log_login(&note);
            last_log = note;
        }
        let at_home = url.as_ref().is_some_and(|u| u.host_str() == Some(home));
        let checking = at_home && url.as_ref().is_some_and(|u| not_yet(u.path()));
        let at_target = wait_for.as_ref().is_none_or(|re| url.as_ref().is_some_and(|u| re.is_match(u.as_str())));
        let after_login = !missing && at_home && !checking;
        settled = if after_login { settled + 1 } else { 0 };
        if !missing && !checking && (at_target || closing || settled >= 2) {
            log_login(&format!("done {where_now}"));
            finish(&win, &popups, route.as_ref(), tunnel).await;
            return Ok(values);
        }
        if closing {
            let by_hand = closed_by_hand.load(Ordering::SeqCst);
            log_login(if by_hand { "closed by hand" } else { "cancelled" });
            finish(&win, &popups, route.as_ref(), tunnel).await;
            return Err(if checking && !missing {
                "Okno sa zavrelo počas overenia. Skús znova a overenie v okne dokonči, okno sa potom zavrie samo.".into()
            } else {
                "Okno sa zavrelo skôr, než bolo prihlásenie hotové.".into()
            });
        }
    }
}

/// Loads the route's probe through the window, then an address on this machine: the first must reach the route,
/// the second must be refused there (never reach this machine).
pub async fn prove_route(win: &WebviewWindow, route: &crate::route::Route) -> bool {
    let nonce = format!("/{}", crate::rand_hex());
    // A window just built may drop its first navigation while its WebView2 starts (seen on a CI runner): each step
    // asks up to three times, 5 s each, and still only the route's own answer counts.
    let probe = Url::parse(&format!("http://{}{nonce}", crate::route::PROBE_HOST)).unwrap();
    let mut seen = 0;
    for n in 1..=3 {
        let _ = win.navigate(probe.clone());
        if route.probed(&nonce, Duration::from_secs(5)).await {
            seen = n;
            break;
        }
    }
    if seen == 0 {
        log_login("route proof: the probe never reached the route (3 tries)");
        return false;
    }
    let Ok(local) = tokio::net::TcpListener::bind("127.0.0.1:0").await else { return false };
    let port = local.local_addr().map(|a| a.port()).unwrap_or(0);
    let here = Url::parse(&format!("http://127.0.0.1:{port}{nonce}")).unwrap();
    // only the route's refusal proves it; a connection here (the page went past the route) or silence do not
    let refused = tokio::select! {
        _ = local.accept() => {
            log_login("route proof: the page reached this machine past the route");
            0
        }
        n = async {
            for n in 1..=3 {
                let _ = win.navigate(here.clone());
                if route.refused_loopback(port, Duration::from_secs(5)).await {
                    return n;
                }
            }
            log_login("route proof: the route never refused this machine (3 tries)");
            0
        } => n,
    };
    let ok = refused > 0;
    if ok && (seen > 1 || refused > 1) {
        log_login(&format!("route proof: probe on try {seen}, refusal on try {refused}"));
    }
    let _ = win.navigate(Url::parse("about:blank").unwrap());
    ok
}

async fn read_fields(win: &WebviewWindow, fields: &[Field], key: &str) -> Map<String, Value> {
    let mut out = Map::new();
    let cookies = win.cookies().unwrap_or_default();
    let headers = web::eval(win, &format!("window[{}] ? window[{}]() : {{}}", serde_json::to_string(key).unwrap(), serde_json::to_string(key).unwrap())).await.unwrap_or(Value::Null);
    for f in fields {
        for s in &f.sources {
            let v: Option<String> = match s.kind.as_str() {
                "cookie" => {
                    let domain = s.cookie_domain.as_deref().unwrap_or("").trim_start_matches('.');
                    cookies.iter().find(|c| c.name() == s.name && c.domain().unwrap_or("").trim_start_matches('.').ends_with(domain)).map(|c| c.value().to_string())
                }
                "local_storage" => web::eval(win, &format!("localStorage.getItem({})", serde_json::to_string(&s.name).unwrap())).await.and_then(|v| v.as_str().map(str::to_string)),
                "request_header" => headers[&f.id].as_str().map(str::to_string),
                _ => None,
            };
            if let Some(v) = v.filter(|v| !v.is_empty()) {
                out.insert(f.id.clone(), json!(v));
                break;
            }
        }
    }
    out
}

/// Closes the window, its popups and its tunnel; the profile keeps only the device's ids (the session belongs to the
/// bridge).
async fn finish(win: &WebviewWindow, popups: &Popups, route: Option<&crate::route::Route>, tunnel: Option<Tunnel>) {
    for p in popups.lock().unwrap().drain(..) {
        let _ = p.destroy();
    }
    let (keep, rest): (Vec<_>, Vec<_>) = win.cookies().unwrap_or_default().into_iter().partition(|c| DEVICE_COOKIES.contains(&c.name()));
    #[cfg(not(target_os = "macos"))]
    {
        drop(rest);
        let _ = win.clear_all_browsing_data();
        for c in keep {
            let _ = win.set_cookie(c);
        }
    }
    // WebKit on macOS clears in the background and takes along what was put back meanwhile: the ids stay where they are.
    #[cfg(target_os = "macos")]
    {
        for c in rest {
            let _ = win.delete_cookie(c);
        }
        clear_but_cookies(win).await;
        let left = win.cookies().unwrap_or_default();
        log_login(&format!("window forgotten: {} of {} device ids stay, {} cookies in all", left.iter().filter(|c| DEVICE_COOKIES.contains(&c.name())).count(), keep.len(), left.len()));
    }
    let _ = win.destroy();
    if let Some(r) = route {
        r.set_upstream(None);
    }
    if let Some(t) = tunnel {
        t.close();
    }
}

/// Everything the window's store holds except cookies, waited for (3 s at most).
#[cfg(target_os = "macos")]
async fn clear_but_cookies(win: &WebviewWindow) {
    use objc2::MainThreadMarker;
    use objc2_foundation::{NSDate, NSSet};
    use objc2_web_kit::{WKWebView, WKWebsiteDataStore, WKWebsiteDataTypeCookies};
    let (tx, rx) = tokio::sync::oneshot::channel::<()>();
    let _ = win.with_webview(move |w| {
        let Some(main) = MainThreadMarker::new() else { return };
        let tx = std::cell::Cell::new(Some(tx));
        let done = block2::RcBlock::new(move || {
            if let Some(tx) = tx.take() {
                let _ = tx.send(());
            }
        });
        // SAFETY: with_webview runs on the main thread and hands over its living WKWebView.
        unsafe {
            let view: &WKWebView = &*w.inner().cast();
            let types: Vec<_> = WKWebsiteDataStore::allWebsiteDataTypes(main).to_vec().into_iter().filter(|t| **t != *WKWebsiteDataTypeCookies).collect();
            view.configuration().websiteDataStore().removeDataOfTypes_modifiedSince_completionHandler(&NSSet::from_retained_slice(&types), &NSDate::dateWithTimeIntervalSince1970(0.0), &done);
        }
    });
    let _ = tokio::time::timeout(Duration::from_secs(3), rx).await;
}

type Popups = Arc<Mutex<Vec<WebviewWindow>>>;

#[cfg(test)]
mod tests {
    use super::not_yet;

    #[test]
    fn checks_before_the_login_is_done() {
        for p in ["/checkpoint/1", "/login", "/login/", "/login.php", "/accounts/login/", "/accounts/suspended/", "/challenge/x", "/two_factor", "/auth_platform/codesubmit/", "/accounts/emailsignup/"] {
            assert!(not_yet(p), "{p}");
        }
        for p in ["/", "/accounts/onetap/", "/accounts/onetap", "/direct/inbox/", "/home.php", "/channels/@me"] {
            assert!(!not_yet(p), "{p}");
        }
    }
}
