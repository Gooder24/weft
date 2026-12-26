//! Call windows (`window.desktop.call`) and follow windows (`window.desktop.follow`).
//!
//! Weft cannot carry a call itself: the bridges only write that one happened (HOVORY-PLAN.md). A call window is the
//! network's own web in a window of this shell, locked to one chat and its call, with its own login (never the
//! bridge's: Meta ends a session used from two places). Karchi signs in there himself once; the profile stays until
//! Settings → Účty → „Odhlásiť okno hovorov“ (forgetCalls). It goes out through asus like the login windows and never
//! directly: without the tunnel it shows why. Messenger and Instagram; Discord in beta (the app sends it here only when
//! Karchi switched it on), where the window also presses the call button for him.
//!
//! A follow window shows a profile on Instagram or Facebook with only the person's name and the follow / add-friend
//! button; it never leaves the profile (signing in excepted) and shares the call window's profile and tunnel.
use std::collections::{HashMap, HashSet};
use std::sync::{Arc, LazyLock, Mutex};
use std::time::{Duration, Instant};

use regex::Regex;
use serde::Deserialize;
use serde_json::{json, Value};
use tauri::webview::{NewWindowResponse, PageLoadEvent, PermissionKind, PermissionResponse};
use tauri::{AppHandle, Manager, WebviewUrl, WebviewWindow, WebviewWindowBuilder, WindowEvent};
use url::Url;

use crate::route::{Route, Tunnel};
use crate::web::{self, log_login, where_};
use crate::{cdp, from_app, Shell};

fn origin(u: &Url) -> String {
    u.origin().ascii_serialization()
}
fn re(s: &str) -> Regex {
    Regex::new(s).unwrap()
}
static META_AUTH_RE: LazyLock<Regex> = LazyLock::new(|| re(r"^/(login|checkpoint|two_step_verification|two_factor|auth_platform|recover)(/|\.php|$)"));
fn meta_auth(u: &Url) -> bool {
    origin(u) == "https://www.facebook.com" && META_AUTH_RE.is_match(u.path())
}

/// One network of the call window: exact origins for camera and microphone (never a pattern), the chat's address,
/// `chat_id` (the chat a page shows), `allows` (other pages the window may stay on: the call, signing in), `passes`
/// (pages signing in may go through but the window never stays on: the list of every chat, a feed) and `popup` (what
/// a page may open in a new window: only the call). `auto_call` (Discord) names the call button the window presses.
pub struct CallNet {
    pub name: &'static str,
    beta: bool,
    width: f64,
    media: &'static [&'static str],
    chat: fn(&str) -> String,
    chat_id: fn(&Url) -> Option<String>,
    allows: fn(&Url) -> bool,
    passes: fn(&Url) -> bool,
    popup: fn(&Url) -> bool,
    popups: bool,
    aliases: bool,
    auto_call: Option<(&'static [&'static str], u64)>,
}

fn caps(r: &Regex, s: &str) -> Option<String> {
    r.captures(s).and_then(|c| c.get(1)).map(|m| m.as_str().to_string())
}
static MS_CHAT: LazyLock<Regex> = LazyLock::new(|| re(r"^/(?:e2ee/)?t/(\d+)/?$"));
static MS_ALLOWS: LazyLock<Regex> = LazyLock::new(|| re(r"^/(groupcall|login|checkpoint|two_step_verification|two_factor)(/|\.php|$)"));
static MS_POPUP: LazyLock<Regex> = LazyLock::new(|| re(r"^/groupcall(/|$)"));
static IG_CHAT: LazyLock<Regex> = LazyLock::new(|| re(r"^/direct/t/(\d+)/?$"));
static IG_ALLOWS: LazyLock<Regex> = LazyLock::new(|| re(r"^/(call|accounts/(login|onetap|two_factor)|challenge|two_factor|auth_platform)(/|$)"));
static IG_PASSES: LazyLock<Regex> = LazyLock::new(|| re(r"^/(direct/inbox/?)?$"));
static IG_POPUP: LazyLock<Regex> = LazyLock::new(|| re(r"^/call(/|$)"));
static DC_CHAT: LazyLock<Regex> = LazyLock::new(|| re(r"^/channels/@me/(\d{1,20})(?:/\d{1,20})?/?$"));
static DC_ALLOWS: LazyLock<Regex> = LazyLock::new(|| re(r"^/login/?$"));
static DC_PASSES: LazyLock<Regex> = LazyLock::new(|| re(r"^/(app|channels/@me)?/?$"));
const MS: &str = "https://www.messenger.com";
const IG: &str = "https://www.instagram.com";
const DC: &str = "https://discord.com";

pub static CALL_NETS: [(&str, CallNet); 3] = [
    (
        "messenger",
        CallNet {
            name: "Messenger",
            beta: false,
            width: 420.0,
            media: &[MS],
            chat: |id| format!("{MS}/t/{id}"),
            chat_id: |u| (origin(u) == MS).then(|| caps(&MS_CHAT, u.path())).flatten(),
            allows: |u| meta_auth(u) || (origin(u) == MS && MS_ALLOWS.is_match(u.path())),
            passes: |u| origin(u) == MS && u.path() == "/",
            popup: |u| origin(u) == MS && MS_POPUP.is_match(u.path()),
            popups: true,
            aliases: true,
            auto_call: None,
        },
    ),
    (
        "instagram",
        CallNet {
            name: "Instagram",
            beta: false,
            width: 420.0,
            media: &[IG],
            chat: |id| format!("{IG}/direct/t/{id}/"),
            chat_id: |u| (origin(u) == IG).then(|| caps(&IG_CHAT, u.path())).flatten(),
            // The call's own page (/call/) is a guess until the first real call; a refused one shows in login.log.
            allows: |u| meta_auth(u) || (origin(u) == IG && IG_ALLOWS.is_match(u.path())),
            passes: |u| origin(u) == IG && IG_PASSES.is_match(u.path()),
            popup: |u| origin(u) == IG && IG_POPUP.is_match(u.path()),
            popups: true,
            aliases: true,
            auto_call: None,
        },
    ),
    (
        // A DM or group DM; its call runs in the page. A message link in the same DM (/<channel>/<message>) is the chat.
        "discord",
        CallNet {
            name: "Discord",
            beta: true,
            width: 940.0, // narrower, Discord folds the call buttons away
            media: &[DC],
            chat: |id| format!("{DC}/channels/@me/{id}"),
            chat_id: |u| (origin(u) == DC).then(|| caps(&DC_CHAT, u.path())).flatten(),
            allows: |u| origin(u) == DC && DC_ALLOWS.is_match(u.path()),
            passes: |u| origin(u) == DC && DC_PASSES.is_match(u.path()),
            popup: |_| false,
            popups: false, // not even an empty one
            aliases: false, // a DM keeps its id: a redirect to another DM is another person
            // Its label in the languages Discord's web may speak to Karchi; `wait` from the click.
            auto_call: Some((&["Start Voice Call", "Zahájit hlasový hovor", "Sprachanruf starten"], 30_000)),
        },
    ),
];
fn call_net(n: &str) -> Option<&'static CallNet> {
    CALL_NETS.iter().find(|(k, _)| *k == n).map(|(_, v)| v)
}

/// One network of the follow window: `session` (the call window whose profile it shares), the profile's address and
/// own pages, sign-in pages, where the button and the name are (CSS) and the button's labels.
pub struct FollowNet {
    name: &'static str,
    title: &'static str,
    session: &'static str,
    aliases: bool,
    valid: fn(&str) -> bool,
    url: fn(&str) -> String,
    home: fn(&Url, &str) -> bool,
    allows: fn(&Url) -> bool,
    scope: &'static str,
    name_at: &'static str,
    labels: &'static [&'static str],
}
static IG_FOLLOW_ALLOWS: LazyLock<Regex> = LazyLock::new(|| re(r"^/(accounts/(login|onetap|two_factor)|challenge|two_factor|auth_platform)(/|$)"));
pub static FOLLOW_NETS: [(&str, FollowNet); 2] = [
    (
        "instagram",
        FollowNet {
            name: "Instagram",
            title: "Sledovať",
            session: "instagram",
            aliases: false,
            valid: |w| (1..=30).contains(&w.len()) && w.chars().all(|c| c.is_ascii_alphanumeric() || c == '.' || c == '_'),
            url: |w| format!("{IG}/{w}/"),
            home: |u, w| origin(u) == IG && u.path().trim_end_matches('/').to_lowercase() == format!("/{}", w.to_lowercase()),
            allows: |u| meta_auth(u) || (origin(u) == IG && IG_FOLLOW_ALLOWS.is_match(u.path())),
            scope: "header",
            name_at: "header h2",
            labels: &["Follow", "Follow Back", "Following", "Requested", "Sledovať", "Sledovať tiež", "Sledovať späť", "Sledované", "Sledujete", "Sleduješ", "Požiadané", "Žiadosť odoslaná", "Sledovat", "Sledovat zpět", "Sledováno", "Požádáno"],
        },
    ),
    (
        "facebook",
        FollowNet {
            name: "Facebook",
            title: "Pridať priateľa",
            session: "messenger",
            aliases: true, // profile.php?id= goes on to the person's name
            valid: |w| (1..=20).contains(&w.len()) && w.chars().all(|c| c.is_ascii_digit()),
            url: |w| format!("https://www.facebook.com/profile.php?id={w}"),
            home: |u, w| origin(u) == "https://www.facebook.com" && u.path() == "/profile.php" && u.query_pairs().find(|(k, _)| k == "id").is_some_and(|(_, v)| v == w),
            allows: meta_auth,
            scope: "[role=main]",
            name_at: "[role=main] h1",
            labels: &[
                "Add friend", "Add Friend", "Cancel request", "Cancel Request", "Friends", "Respond", "Confirm request", "Follow", "Following", "Pridať priateľa", "Pridať medzi priateľov", "Zrušiť žiadosť", "Priatelia",
                "Odpovedať", "Potvrdiť žiadosť", "Sledovať", "Sledujete", "Přidat přítele", "Přidat do přátel", "Zrušit žádost", "Přátelé", "Odpovědět", "Sledovat",
            ],
        },
    ),
];
fn follow_net(n: &str) -> Option<&'static FollowNet> {
    FOLLOW_NETS.iter().find(|(k, _)| *k == n).map(|(_, v)| v)
}

/// The click a call window still has to answer with a call (auto_call networks): the chat clicked, and when.
#[derive(Clone, PartialEq)]
struct Token {
    id: String,
    at: Instant,
}

/// A call window's state, shared by its handlers and its popups'.
struct Entry {
    network: &'static str,
    label: String,
    id: String,
    /// Other ids the network itself redirected the window's own load of the chat to.
    aliases: HashSet<String>,
    shown_chat: Option<String>,
    shown_aliases: HashSet<String>,
    call_wanted: Option<Token>,
    /// The window loads the chat itself (until that load commits).
    own_load: bool,
    /// A main-frame load under way: its first address and the last step (redirects), and whether it is the own load.
    loading: bool,
    hop: String,
    own_nav: bool,
    pending: Option<String>,
    bounces: u32,
    bounce_at: Instant,
    ready: bool,
    dead: bool,
    /// Presses this window sent itself that the page has not reported yet (the rest are Karchi's).
    own_presses: u32,
}

struct FollowEntry {
    network: &'static str,
    label: String,
    who: String,
    aliases: HashSet<String>,
    touched: bool,
    bounces: u32,
    bounce_at: Instant,
    ready: bool,
    dead: bool,
    stripped: bool,
    wait: u64,
}

/// A network's way out: its route (a SOCKS port for the shell's run) and the tunnel behind it while one is up.
struct Net {
    route: Route,
    tunnel: Option<Tunnel>,
    lost: bool,
}

#[derive(Default)]
pub struct Calls {
    entries: Mutex<HashMap<&'static str, Arc<Mutex<Entry>>>>,
    follows: Mutex<HashMap<&'static str, Arc<Mutex<FollowEntry>>>>,
    nets: tokio::sync::Mutex<HashMap<&'static str, Net>>,
    /// Popups of each network's call (window labels).
    popups: Mutex<HashMap<&'static str, Vec<String>>>,
}

#[derive(Deserialize)]
pub struct CallSpec {
    network: Option<String>,
    id: Option<String>,
    #[serde(default)]
    beta: Option<bool>,
}
#[derive(Deserialize)]
pub struct FollowSpec {
    network: Option<String>,
    who: Option<String>,
}

fn sorry() -> String {
    "Tento chat sa v okne hovoru otvoriť nedá.".into()
}

#[tauri::command]
pub async fn call(app: AppHandle, window: WebviewWindow, shell: tauri::State<'_, Shell>, spec: CallSpec) -> Result<(), String> {
    from_app(&window, &shell)?;
    let network = spec.network.unwrap_or_default();
    let (key, net) = CALL_NETS.iter().find(|(k, _)| *k == network).map(|(k, v)| (*k, v)).ok_or_else(sorry)?;
    // A beta network only for an app that knows it is one (its switch is on): an older app never calls by itself.
    if net.beta && spec.beta != Some(true) {
        return Err(sorry());
    }
    let id = spec.id.unwrap_or_default();
    if id.is_empty() || id.len() > 64 || !id.chars().all(|c| c.is_ascii_digit()) {
        return Err(sorry());
    }
    open_call(&app, key, net, id).await
}

#[tauri::command]
pub async fn forget_calls(app: AppHandle, window: WebviewWindow, shell: tauri::State<'_, Shell>) -> Result<(), String> {
    from_app(&window, &shell)?;
    let c = &shell.calls;
    c.entries.lock().unwrap().clear();
    c.follows.lock().unwrap().clear();
    for (name, _) in CALL_NETS.iter() {
        for w in windows_of(&app, name) {
            let _ = w.destroy();
        }
    }
    // The profiles' processes end with their last window: then their folders go (a few seconds at most).
    for (name, _) in CALL_NETS.iter() {
        let dir = web::profile_dir(&app, &format!("call-{name}"));
        for _ in 0..40 {
            if !dir.exists() || std::fs::remove_dir_all(&dir).is_ok() {
                break;
            }
            tokio::time::sleep(Duration::from_millis(250)).await;
        }
    }
    Ok(())
}

#[tauri::command]
pub async fn follow(app: AppHandle, window: WebviewWindow, shell: tauri::State<'_, Shell>, spec: FollowSpec) -> Result<(), String> {
    from_app(&window, &shell)?;
    let network = spec.network.unwrap_or_default();
    let who = spec.who.unwrap_or_default();
    let (key, net) = FOLLOW_NETS.iter().find(|(k, _)| *k == network).map(|(k, v)| (*k, v)).ok_or("Tento profil sa v okne Weftu otvoriť nedá.")?;
    if !(net.valid)(&who) {
        return Err("Tento profil sa v okne Weftu otvoriť nedá.".into());
    }
    open_follow(&app, key, net, who).await
}

/// Every window on a call network's profile: its chat window, the call's popups and the follow window sharing it.
fn windows_of(app: &AppHandle, network: &str) -> Vec<WebviewWindow> {
    let follow: Vec<String> = FOLLOW_NETS.iter().filter(|(_, f)| f.session == network).map(|(k, _)| format!("follow-{k}")).collect();
    app.webview_windows()
        .into_iter()
        .filter(|(label, _)| label == &format!("call-{network}") || label.starts_with(&format!("call-{network}-popup-")) || follow.contains(label))
        .map(|(_, w)| w)
        .collect()
}

/// The page a window shows instead of its network: why (the tunnel did not come up, it fell, the page keeps leaving).
fn show_error(win: &WebviewWindow, text: &str) {
    let esc = text.replace('&', "&amp;").replace('<', "&lt;");
    let page = format!(r#"<!doctype html><meta charset="utf-8"><title>Okno hovoru</title><body style="font:14px sans-serif;padding:24px;background:#000a07;color:#f0f0eb">{esc}</body>"#);
    let enc: String = page.bytes().map(|b| if b.is_ascii_alphanumeric() || b"-_.~ ".contains(&b) { (b as char).to_string().replace(' ', "%20") } else { format!("%{b:02X}") }).collect();
    if let Ok(u) = Url::parse(&format!("data:text/html;charset=utf-8,{enc}")) {
        let _ = win.navigate(u);
    }
}

/// The network's tunnel, shared by its windows; false when it cannot come up (its windows then reach nothing).
async fn call_tunnel(app: &AppHandle, network: &'static str) -> Result<(Route, bool), String> {
    let shell = app.state::<Shell>();
    let mut nets = shell.calls.nets.lock().await;
    if !nets.contains_key(network) {
        let route = shell.routes.get(&format!("call-{network}")).await?;
        nets.insert(network, Net { route, tunnel: None, lost: true });
    }
    let n = nets.get_mut(network).unwrap();
    if n.tunnel.is_some() && !n.lost {
        return Ok((n.route.clone(), true));
    }
    let via = web::via();
    let lost_app = app.clone();
    let t = if via.is_empty() {
        None
    } else {
        Tunnel::open(&via, web::selftest(), move || {
            let app = lost_app.clone();
            tauri::async_runtime::spawn(async move { call_lost(&app, network).await });
        })
        .await
    };
    n.route.set_upstream(t.as_ref().map(|t| t.port));
    n.lost = t.is_none();
    log_login(&format!("call {network} {}", if t.is_some() { "via tunnel" } else if via.is_empty() { "has no tunnel (SPRAVY_LOGIN_VIA is empty)" } else { "tunnel failed" }));
    let up = t.is_some();
    n.tunnel = t;
    Ok((n.route.clone(), up))
}

/// A tunnel that falls mid-call leaves the pages without their network: the windows say so, the popups close, and
/// the next click builds the window again.
async fn call_lost(app: &AppHandle, network: &'static str) {
    let shell = app.state::<Shell>();
    {
        let mut nets = shell.calls.nets.lock().await;
        if let Some(n) = nets.get_mut(network) {
            n.lost = true;
            n.route.set_upstream(None);
            n.tunnel = None;
        }
    }
    log_login(&format!("call {network} tunnel fell"));
    for label in shell.calls.popups.lock().unwrap().remove(network).unwrap_or_default() {
        if let Some(w) = app.get_webview_window(&label) {
            let _ = w.destroy();
        }
    }
    let follows: Vec<_> = shell.calls.follows.lock().unwrap().values().cloned().collect();
    // each window is looked up after its entry's lock is let go: no manager lookup while an entry is held
    for f in follows {
        let label = {
            let mut f = f.lock().unwrap();
            let ours = follow_net(f.network).is_some_and(|n| n.session == network);
            if ours {
                f.dead = true;
            }
            ours.then(|| f.label.clone())
        };
        if let Some(w) = label.and_then(|l| app.get_webview_window(&l)) {
            show_error(&w, "Spojenie cez asus spadlo, okno prestalo fungovať. Klikni na odkaz vo Wefte znova.");
        }
    }
    let entry = shell.calls.entries.lock().unwrap().get(network).cloned();
    if let Some(e) = entry {
        let label = {
            let mut e = e.lock().unwrap();
            e.dead = true;
            e.label.clone()
        };
        if let Some(w) = app.get_webview_window(&label) {
            show_error(&w, &format!("Spojenie cez asus spadlo, {} v okne prestal fungovať. Klikni na hovor vo Wefte znova.", call_net(network).map(|n| n.name).unwrap_or("")));
        }
    }
}

/// The tunnel stays while any window of the network lives: closing the small chat window keeps a running call.
fn on_closed(app: &AppHandle, network: &'static str) {
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(Duration::from_millis(50)).await;
        if !windows_of(&app, network).is_empty() {
            return;
        }
        let shell = app.state::<Shell>();
        let mut nets = shell.calls.nets.lock().await;
        if let Some(n) = nets.get_mut(network) {
            n.lost = true;
            n.route.set_upstream(None);
            if let Some(t) = n.tunnel.take() {
                t.close();
            }
        }
    });
}

/// A window of a call network's profile (`profile`: messenger, instagram, discord) or a popup of one: camera and
/// microphone only for the network's own pages, and its title kept (a window rule on the desktop finds it).
fn guarded<'a>(b: WebviewWindowBuilder<'a, tauri::Wry, AppHandle>, profile: &str, title: &str) -> WebviewWindowBuilder<'a, tauri::Wry, AppHandle> {
    let media: Vec<String> = CALL_NETS.iter().find(|(k, _)| *k == profile).map(|(_, n)| n.media.iter().map(|s| s.to_string()).collect()).unwrap_or_default();
    let network = profile.to_string();
    let t = title.to_string();
    b.title(title)
        .on_permission_request(move |w, kind| {
            let at = w.url().ok().map(|u| origin(&u)).unwrap_or_default();
            let ok = matches!(kind, PermissionKind::Camera | PermissionKind::Microphone) && media.contains(&at);
            if !ok {
                log_login(&format!("call {network} refused a permission for {at}"));
            }
            if ok { PermissionResponse::Allow } else { PermissionResponse::Deny }
        })
        .on_document_title_changed(move |w, _| {
            let _ = w.set_title(&t);
        })
}

/// A new window of the profile: its own folder, and the route as its proxy.
fn window_builder<'a>(app: &'a AppHandle, label: &str, profile: &str, route: &Route, title: &str, width: f64, height: f64) -> WebviewWindowBuilder<'a, tauri::Wry, AppHandle> {
    let b = WebviewWindowBuilder::new(app, label, WebviewUrl::External(Url::parse("about:blank").unwrap())).inner_size(width, height).data_directory(web::profile_dir(app, &format!("call-{profile}")));
    #[cfg(windows)]
    let b = b.additional_browser_args(&web::browser_args(Some(route), true));
    #[cfg(not(windows))]
    let b = b.proxy_url(Url::parse(&route.proxy()).unwrap());
    guarded(b, profile, title)
}

// ------------------------------------------------------------------ the lock

struct Lock {
    app: AppHandle,
    net: &'static CallNet,
    entry: Arc<Mutex<Entry>>,
    popup: bool,
    label: String,
}

/// The window's own proof of its route (login::prove_route), before its network's page: the route's probe, then an
/// address on this machine the route refuses.
fn proving(ready: bool, url: &str) -> bool {
    !ready && (url.starts_with(&format!("http://{}/", crate::route::PROBE_HOST)) || url.starts_with("http://127.0.0.1:"))
}

fn test(url: &str, rule: fn(&Url) -> bool) -> bool {
    Url::parse(url).is_ok_and(|u| rule(&u))
}

impl Lock {
    fn win(&self) -> Option<WebviewWindow> {
        self.app.get_webview_window(&self.label)
    }
    fn chat_of(&self, url: &str) -> Option<String> {
        Url::parse(url).ok().and_then(|u| (self.net.chat_id)(&u))
    }
    fn ours(&self, e: &Entry, url: &str) -> bool {
        self.chat_of(url).is_some_and(|id| id == e.id || e.aliases.contains(&id))
    }
    fn here(&self) -> String {
        self.win().and_then(|w| w.url().ok()).map(|u| u.to_string()).unwrap_or_default()
    }
    /// A popup is only the call: it never stays on a chat or a login, and never passes a start page.
    fn stays(&self, e: &Entry, url: &str) -> bool {
        url == "about:blank" || url.starts_with("data:") || proving(e.ready, url) || if self.popup { test(url, self.net.popup) } else { self.ours(e, url) || test(url, self.net.allows) }
    }
    /// Only on the way in (the window's own load of its chat, or from a login page) may a page pass the start page;
    /// `at` is the window's address before this load.
    fn passes(&self, url: &str, own: bool, at: &str) -> bool {
        if self.popup || !test(url, self.net.passes) {
            return false;
        }
        own || at.is_empty() || at == "about:blank" || (test(at, self.net.allows) && !test(at, self.net.popup))
    }
    /// Signing in (Discord's page moves to /login in the page): the click's call waits for no login.
    fn signing_in(&self, e: &mut Entry, url: &str) {
        if self.popup || e.call_wanted.is_none() || self.ours(e, url) || !test(url, self.net.allows) || test(url, self.net.popup) {
            return;
        }
        e.call_wanted = None;
        log_login(&format!("call {} signing in: no call for this click", e.network));
    }

    /// Whether a main-frame load (a page's link, a redirect step, back or forward, the window's own load) may go on.
    fn navigating(self: &Arc<Self>, url: &str) -> bool {
        // Read before the lock: a window getter waits for the window's thread, and a task holding the lock may be
        // waiting there too (auto_call's at_chat did, which hung the Discord window on CI).
        let at = self.here();
        let mut e = self.entry.lock().unwrap();
        let from = if e.loading { e.hop.clone() } else { String::new() };
        if !e.loading {
            e.loading = true;
            if !self.popup {
                e.own_nav = e.own_load && self.chat_of(url).as_deref() == Some(e.id.as_str());
                e.pending = Some(url.to_string());
            }
        }
        e.hop = url.to_string();
        self.signing_in(&mut e, url);
        // The network's own server sending the window's load of its chat straight on to another address of a chat is
        // the same chat under another id (a click is never a redirect).
        if !self.popup && self.net.aliases && e.own_nav && !from.is_empty() {
            if let Some(id) = self.chat_of(url) {
                if !self.ours(&e, url) && self.ours(&e, &from) {
                    log_login(&format!("call {} chat also {id}", e.network));
                    e.aliases.insert(id);
                    return true;
                }
            }
        }
        let own = e.own_nav;
        if self.stays(&e, url) || self.passes(url, own, &at) {
            return true;
        }
        e.hop = from;
        drop(e);
        self.refuse(url, false);
        false
    }

    fn refuse(self: &Arc<Self>, url: &str, in_page: bool) {
        let me = self.clone();
        let url = url.to_string();
        tauri::async_runtime::spawn(async move { me.refuse_now(&url, in_page).await });
    }

    async fn refuse_now(self: &Arc<Self>, url: &str, in_page: bool) {
        let network = self.entry.lock().unwrap().network;
        if let Ok(u) = Url::parse(url) {
            log_login(&format!("call {network} refused {}", where_(&u)));
        }
        {
            let mut e = self.entry.lock().unwrap();
            if !self.popup && e.call_wanted.take().is_some() {
                log_login(&format!("call {network} the page left the chat: no call for this click"));
            }
        }
        let Some(win) = self.win() else { return };
        if self.popup {
            let _ = win.destroy();
            return;
        }
        // the window's address before the lock: reading it waits for the window's thread, which may be waiting for it
        let here = self.here();
        let back = {
            let mut e = self.entry.lock().unwrap();
            // A link refused before it left keeps the page as it was (a draft, a call in the page).
            if !in_page && (self.ours(&e, &here) || test(&here, self.net.popup)) {
                return;
            }
            // A page that keeps going elsewhere (a redirect loop) gets an explanation instead of an endless reload.
            e.bounces = if e.bounce_at.elapsed() < Duration::from_secs(10) { e.bounces + 1 } else { 1 };
            e.bounce_at = Instant::now();
            if e.bounces > 10 {
                drop(e);
                show_error(&win, &format!("{} stále odchádza z chatu. Zavri okno hovoru a skús znova.", self.net.name));
                return;
            }
            in_page
        };
        // A move inside the page (another chat clicked in its list) goes back without a reload, which would end a call
        // running in the page.
        if back {
            if let Some((entry_id, prev)) = cdp::previous_entry(&win).await {
                let home = { let e = self.entry.lock().unwrap(); self.ours(&e, &prev) } || test(&prev, self.net.popup);
                if home {
                    cdp::go_to_entry(&win, entry_id).await;
                    return;
                }
            }
        }
        self.load_chat(&win);
    }

    /// The window loads its chat itself: a redirect of this load to another address of a chat is the same chat.
    fn load_chat(&self, win: &WebviewWindow) {
        let url = {
            let mut e = self.entry.lock().unwrap();
            e.own_load = true;
            e.loading = false;
            (self.net.chat)(&e.id)
        };
        let _ = win.navigate(Url::parse(&url).unwrap());
    }

    /// A main-frame load committed (also back and forward).
    fn committed(self: &Arc<Self>, url: &str) {
        let win = self.win(); // looked up before the entry's lock, never under it
        let mut e = self.entry.lock().unwrap();
        e.loading = false;
        if !self.popup {
            e.own_load = false;
            e.pending = None;
        }
        let ours = self.ours(&e, url);
        if !self.popup && ours {
            // Once the chat is there, the history before it goes: back never shows an earlier chat or the start page.
            e.shown_chat = Some(e.id.clone());
            e.shown_aliases = e.aliases.clone();
            if let Some(w) = win {
                tauri::async_runtime::spawn(async move { cdp::reset_history(&w).await });
            }
        }
        self.signing_in(&mut e, url);
        // The empty page is only the window's own start: once a chat was shown, the page blanking itself goes back.
        if !self.popup && url == "about:blank" && e.shown_chat.is_some() {
            drop(e);
            self.refuse(url, false);
            return;
        }
        if url.starts_with("data:") || self.stays(&e, url) {
            return;
        }
        drop(e);
        if !self.popup && test(url, self.net.passes) {
            // a page the window passes through is left for the chat as soon as it is there
            if let Some(w) = self.win() {
                self.load_chat(&w);
            }
        } else {
            self.refuse(url, false);
        }
    }

    fn finished(&self) {
        let mut e = self.entry.lock().unwrap();
        e.loading = false;
        if !self.popup {
            e.pending = None;
            e.own_load = false;
        }
    }

    fn in_page(self: &Arc<Self>, url: &str) {
        let mut e = self.entry.lock().unwrap();
        self.signing_in(&mut e, url);
        if !self.stays(&e, url) {
            drop(e);
            self.refuse(url, true);
        }
    }

    /// Karchi pressing anything in the window himself (mouse, a key, touch) ends the click's call: he is calling, or
    /// doing something else, himself. The window's own presses are counted out.
    fn input(&self, kind: &str) {
        let mut e = self.entry.lock().unwrap();
        if kind == "mouse" && e.own_presses > 0 {
            e.own_presses -= 1;
            return;
        }
        if e.call_wanted.take().is_some() {
            log_login(&format!("call {} pressed in the window by hand: no call for this click", e.network));
        }
    }
}

/// Builds a call window (popup None) or one of its popups, locked; `arm` then listens to its page.
fn build_locked(app: &AppHandle, network: &'static str, net: &'static CallNet, entry: Arc<Mutex<Entry>>, popup: Option<(Url, tauri::webview::NewWindowFeatures)>, route: &Route) -> Result<(WebviewWindow, Arc<Lock>), String> {
    let label = match &popup {
        Some(_) => format!("call-{network}-popup-{}", crate::rand_hex()),
        None => format!("call-{network}"),
    };
    let lock = Arc::new(Lock { app: app.clone(), net, entry: entry.clone(), popup: popup.is_some(), label: label.clone() });
    let title = format!("Hovor · {}{}", net.name, if net.beta { " (beta)" } else { "" });
    let b = match popup {
        // the popup shares its opener's profile (and so its proxy)
        Some((url, features)) => guarded(WebviewWindowBuilder::new(app, &label, WebviewUrl::External(url)).window_features(features), network, &title),
        None => window_builder(app, &label, network, route, &title, net.width, 760.0),
    };
    let (l1, l2) = (lock.clone(), lock.clone());
    let popup_app = app.clone();
    let popup_entry = entry.clone();
    let popup_route = route.clone();
    let win = b
        .on_navigation(move |u| l1.navigating(u.as_str()))
        .on_page_load(move |_, p| match p.event() {
            PageLoadEvent::Started => l2.committed(p.url().as_str()),
            PageLoadEvent::Finished => l2.finished(),
        })
        .on_new_window(move |url, features| {
            let may = net.popups && (url.as_str() == "about:blank" || (net.popup)(&url));
            if !may {
                log_login(&format!("call {network} refused popup {}", where_(&url)));
                return NewWindowResponse::Deny;
            }
            // the call's popup outlives the small chat window: closing that must not end a running call
            match build_locked(&popup_app, network, net, popup_entry.clone(), Some((url, features)), &popup_route) {
                Ok((w, lock)) => {
                    popup_app.state::<Shell>().calls.popups.lock().unwrap().entry(network).or_default().push(w.label().to_string());
                    let p = w.clone();
                    tauri::async_runtime::spawn(async move {
                        arm(&p, lock).await;
                        let ua = cdp::chrome_ua(&p).await;
                        cdp::present_as(&p, &ua).await;
                    });
                    NewWindowResponse::Create { window: w }
                }
                Err(_) => NewWindowResponse::Deny,
            }
        })
        .build()
        .map_err(|e| format!("Okno hovoru sa neotvorilo: {e}"))?;
    let closed = app.clone();
    win.on_window_event(move |ev| {
        if let WindowEvent::Destroyed = ev {
            on_closed(&closed, network);
        }
    });
    Ok((win, lock))
}

/// Listens to what the page does in itself (moves inside the page, presses by hand).
async fn arm(win: &WebviewWindow, lock: Arc<Lock>) {
    let (l3, l4) = (lock.clone(), lock.clone());
    cdp::watch_page(win, Arc::new(|_, _| {}), Arc::new(move |u, _| l3.in_page(u.as_str().unwrap_or("")))).await;
    if !lock.popup {
        cdp::watch_input(win, Arc::new(move |k, _| l4.input(k.as_str().unwrap_or("")))).await;
    }
}

/// Waits (5 s at most) until a destroyed window is gone, so one of the same label can be built.
async fn gone(app: &AppHandle, label: &str) {
    for _ in 0..50 {
        if app.get_webview_window(label).is_none() {
            return;
        }
        tokio::time::sleep(Duration::from_millis(100)).await;
    }
}

/// Opens (or turns) the network's call window to one chat. `id` is the chat's id on the network, digits only.
async fn open_call(app: &AppHandle, network: &'static str, net: &'static CallNet, id: String) -> Result<(), String> {
    let shell = app.state::<Shell>();
    let open = shell.calls.entries.lock().unwrap().get(network).cloned();
    if let Some(entry) = open.clone() {
        let win = app.get_webview_window(&format!("call-{network}"));
        let alive = win.is_some() && !entry.lock().unwrap().dead;
        if let (true, Some(win)) = (alive, win.clone()) {
            turn(app, network, net, &entry, &win, id).await;
            let _ = win.show();
            let _ = win.set_focus();
            return Ok(());
        }
        if let Some(w) = win {
            let _ = w.destroy(); // its tunnel failed or fell: built again
            gone(app, &format!("call-{network}")).await;
        }
    }
    let entry = Arc::new(Mutex::new(Entry {
        network,
        label: format!("call-{network}"),
        id: id.clone(),
        aliases: HashSet::new(),
        shown_chat: None,
        shown_aliases: HashSet::new(),
        call_wanted: net.auto_call.map(|_| Token { id: id.clone(), at: Instant::now() }),
        own_load: false,
        loading: false,
        hop: String::new(),
        own_nav: false,
        pending: None,
        bounces: 0,
        bounce_at: Instant::now(),
        ready: false,
        dead: false,
        own_presses: 0,
    }));
    shell.calls.entries.lock().unwrap().insert(network, entry.clone());
    let (route, up) = call_tunnel(app, network).await?;
    let (win, lock) = build_locked(app, network, net, entry.clone(), None, &route)?;
    log_login(&format!("call {network} window built"));
    crate::moved::apply_cookies(&win, &web::profile_dir(app, &format!("call-{network}")));
    arm(&win, lock).await;
    if !up {
        entry.lock().unwrap().dead = true;
        show_error(&win, &format!("Okno hovoru ide cez asus a tunel na asus sa nepodaril. {} sa preto neotvoril; skús to znova, keď asus beží.", net.name));
        return Ok(());
    }
    if !crate::login::prove_route(&win, &route).await {
        entry.lock().unwrap().dead = true;
        log_login(&format!("call {network} route not in place"));
        show_error(&win, &format!("Okno hovoru nejde cez asus, preto sa {} neotvoril.", net.name));
        return Ok(());
    }
    if entry.lock().unwrap().dead {
        return Ok(()); // the tunnel fell meanwhile: its explanation stays
    }
    let ua = cdp::chrome_ua(&win).await;
    cdp::present_as(&win, &ua).await;
    let token = {
        let mut e = entry.lock().unwrap();
        e.ready = true;
        e.call_wanted.clone()
    };
    log_login(&format!("call {network} loads the chat"));
    Lock { app: app.clone(), net, entry: entry.clone(), popup: false, label: win.label().to_string() }.load_chat(&win);
    auto_call(app.clone(), network, net, entry, token);
    Ok(())
}

/// The call window already open: the same chat is only brought forward (a reload would end a call running in the
/// page); another chat loads, and on auto_call networks its click calls there.
async fn turn(app: &AppHandle, network: &'static str, net: &'static CallNet, entry: &Arc<Mutex<Entry>>, win: &WebviewWindow, id: String) {
    let lock = Lock { app: app.clone(), net, entry: entry.clone(), popup: false, label: win.label().to_string() };
    let at = win.url().map(|u| u.to_string()).unwrap_or_default();
    let (load, token) = {
        let mut e = entry.lock().unwrap();
        let same = id == e.id;
        if !same {
            e.aliases = if Some(&id) == e.shown_chat.as_ref() { e.shown_aliases.clone() } else { HashSet::new() };
            e.id = id.clone();
        }
        e.bounces = 0; // a click is Karchi trying again
        let at_id = lock.chat_of(&at);
        // A call running in the window itself counts as the chat it was started from being shown, and signing in on
        // the way to this chat as this chat (a reload would clear the form).
        let shown = at_id.as_ref().is_some_and(|a| *a == id || e.aliases.contains(a)) || (test(&at, net.popup) && Some(&id) == e.shown_chat.as_ref()) || (same && at_id.is_none() && test(&at, net.allows));
        let pending_chat = e.pending.as_deref().and_then(|p| lock.chat_of(p));
        let pending_ours = pending_chat.as_ref().is_some_and(|p| *p == id || e.aliases.contains(p));
        let loading = e.loading;
        if shown && pending_chat.is_some() && !pending_ours && loading {
            let w = win.clone();
            tauri::async_runtime::spawn(async move { cdp::stop_loading(&w).await });
        }
        let loading_ours = pending_ours && loading;
        if !shown && !loading_ours && net.auto_call.is_some() {
            e.call_wanted = Some(Token { id: id.clone(), at: Instant::now() });
        }
        if shown && e.call_wanted.as_ref().is_some_and(|t| t.id != id) {
            e.call_wanted = None;
        }
        (e.ready && !shown && !loading_ours, e.call_wanted.clone())
    };
    if load {
        cdp::reset_history(win).await; // back while the other chat loads never shows the one before
        lock.load_chat(win);
        auto_call(app.clone(), network, net, entry.clone(), token);
    }
}

// ------------------------------------------------------------------ Discord's call button

/// Every button with one of `labels`, enabled and to be seen; the first whole on screen and not covered: its box.
fn find_button(labels: &[&str]) -> String {
    format!(
        r#"(() => {{
  {}
  for (const b of bs) {{
    const r = b.getBoundingClientRect();
    if (r.width < 4 || r.height < 4 || r.left < 0 || r.top < 0 || r.right > innerWidth || r.bottom > innerHeight) continue;
    const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    if (hit && (hit === b || b.contains(hit))) return {{ x: r.left, y: r.top, w: r.width, h: r.height, vw: innerWidth, vh: innerHeight }};
  }}
  return null;
}})()"#,
        buttons(labels)
    )
}
fn on_button(labels: &[&str], x: f64, y: f64) -> String {
    format!("(() => {{ {} const hit = document.elementFromPoint({x}, {y}); return !!hit && bs.some((b) => hit === b || b.contains(hit)); }})()", buttons(labels))
}
fn buttons(labels: &[&str]) -> String {
    format!(
        r#"const labels = {};
  const seen = (e) => {{
    let o = 1;
    for (let x = e; x; x = x.parentElement) {{
      const st = getComputedStyle(x);
      o *= Number(st.opacity);
      for (const m of st.filter.matchAll(/opacity\(([\d.]+)(%?)\)/g)) o *= Number(m[1]) / (m[2] ? 100 : 1);
    }}
    return o >= 0.5 && getComputedStyle(e).visibility === 'visible';
  }};
  const usable = (e) => !e.matches(':disabled') && !e.closest('[inert], [aria-disabled="true"]');
  const bs = [...document.querySelectorAll('[aria-label]')].filter((e) => labels.includes(e.getAttribute('aria-label')) && usable(e) && seen(e));"#,
        serde_json::to_string(labels).unwrap()
    )
}

/// A small random number generator (xorshift) for the hand's path: no crate for it.
struct Rand(u64);
impl Rand {
    fn new() -> Rand {
        Rand(u64::from_str_radix(&crate::rand_hex(), 16).unwrap_or(0x9E37_79B9) | 1)
    }
    fn next(&mut self) -> f64 {
        self.0 ^= self.0 << 13;
        self.0 ^= self.0 >> 7;
        self.0 ^= self.0 << 17;
        (self.0 >> 11) as f64 / (1u64 << 53) as f64
    }
}

/// A cursor's way from `from` to `to`: a bent path (a cubic Bézier with random control points), slow at both ends,
/// 14–30 points inside the w×h page, the last exactly on `to`, each with its own pause in ms.
fn cursor_path(from: (f64, f64), to: (f64, f64), w: f64, h: f64, r: &mut Rand) -> Vec<(f64, f64, u64)> {
    let steps = 14 + (r.next() * 17.0) as usize;
    let (dx, dy) = (to.0 - from.0, to.1 - from.1);
    let mut bend = || (r.next() - 0.5) * 0.6;
    let (b1, b2, b3, b4) = (bend(), bend(), bend(), bend());
    let c1 = (from.0 + dx * 0.3 + dy * b1, from.1 + dy * 0.3 - dx * b2);
    let c2 = (from.0 + dx * 0.7 + dy * b3, from.1 + dy * 0.7 - dx * b4);
    let clamp = |v: f64, max: f64| v.round().clamp(0.0, (max - 1.0).max(0.0));
    let mut points: Vec<(f64, f64, u64)> = (1..=steps)
        .map(|i| {
            let s = i as f64 / steps as f64;
            let t = if s < 0.5 { 2.0 * s * s } else { 1.0 - (-2.0 * s + 2.0).powi(2) / 2.0 };
            let u = 1.0 - t;
            let at = |a: f64, b: f64, c: f64, d: f64| u.powi(3) * a + 3.0 * u * u * t * b + 3.0 * u * t * t * c + t.powi(3) * d;
            (clamp(at(from.0, c1.0, c2.0, to.0), w), clamp(at(from.1, c1.1, c2.1, to.1), h), 0)
        })
        .collect();
    for p in points.iter_mut() {
        p.2 = 6 + (r.next() * 14.0) as u64;
    }
    if let Some(last) = points.last_mut() {
        last.0 = to.0;
        last.1 = to.1;
    }
    points
}

/// Presses the network's call button once its chat is in the window, for the click `token` stands for. A newer click,
/// another chat, signing in, a closed window or the time running out end it without pressing anything.
fn auto_call(app: AppHandle, network: &'static str, net: &'static CallNet, entry: Arc<Mutex<Entry>>, token: Option<Token>) {
    let (Some((labels, wait)), Some(token)) = (net.auto_call, token) else { return };
    tauri::async_runtime::spawn(async move {
        let label = format!("call-{network}");
        let until = token.at + Duration::from_millis(wait);
        let wanted = || entry.lock().unwrap().call_wanted.as_ref() == Some(&token);
        // the address before the lock: the window's thread may be waiting for the lock (Lock::navigating)
        let at_chat = |w: &WebviewWindow| {
            let shown = w.url().ok().and_then(|u| (net.chat_id)(&u));
            let e = entry.lock().unwrap();
            !e.dead && e.id == token.id && shown.as_deref() == Some(token.id.as_str())
        };
        let mut r = Rand::new();
        while Instant::now() < until {
            tokio::time::sleep(Duration::from_millis(400)).await;
            let Some(win) = app.get_webview_window(&label) else { return };
            if entry.lock().unwrap().dead || !wanted() {
                return;
            }
            if !at_chat(&win) {
                continue;
            }
            let Some(b) = cdp::look(&win, &find_button(labels)).await.filter(|v| v.is_object()) else { continue };
            if !wanted() || !at_chat(&win) {
                continue;
            }
            let f = |k: &str| b[k].as_f64().unwrap_or(0.0);
            let (w, h) = (f("vw"), f("vh"));
            let to = ((f("x") + f("w") * (0.3 + 0.4 * r.next())).round(), (f("y") + f("h") * (0.3 + 0.4 * r.next())).round());
            let from = ((w * (0.2 + 0.6 * r.next())).round(), (h * (0.55 + 0.4 * r.next())).round());
            for (x, y, pause) in cursor_path(from, to, w, h, &mut r) {
                if app.get_webview_window(&label).is_none() {
                    return;
                }
                cdp::mouse(&win, "mouseMoved", x, y, false).await;
                tokio::time::sleep(Duration::from_millis(pause)).await;
            }
            tokio::time::sleep(Duration::from_millis(60 + (r.next() * 140.0) as u64)).await;
            // Right before the press and before the release: still this click, this chat, the button under the cursor,
            // and the click's time not over.
            let still = |release: bool| {
                let (win, labels) = (win.clone(), labels);
                let ok_now = wanted() && at_chat(&win) && Instant::now() + Duration::from_millis(if release { 0 } else { 250 }) < until;
                async move { ok_now && cdp::look(&win, &on_button(labels, to.0, to.1)).await == Some(json!(true)) }
            };
            if !still(false).await {
                if !wanted() || !at_chat(&win) {
                    log_login(&format!("call {network} left before the call button"));
                    return;
                }
                continue;
            }
            entry.lock().unwrap().own_presses += 1;
            cdp::mouse(&win, "mousePressed", to.0, to.1, true).await;
            tokio::time::sleep(Duration::from_millis(45 + (r.next() * 90.0) as u64)).await;
            if !still(true).await {
                // a press no longer wanted is released outside the page, which makes no click
                cdp::mouse(&win, "mouseMoved", -20.0, -20.0, true).await;
                cdp::mouse(&win, "mouseReleased", -20.0, -20.0, true).await;
                if !wanted() || !at_chat(&win) {
                    log_login(&format!("call {network} left before the call button"));
                    return;
                }
                continue;
            }
            cdp::mouse(&win, "mouseReleased", to.0, to.1, true).await;
            let mut e = entry.lock().unwrap();
            if e.call_wanted.as_ref() == Some(&token) {
                e.call_wanted = None;
            }
            log_login(&format!("call {network} pressed the call button"));
            return;
        }
        let mut e = entry.lock().unwrap();
        if e.call_wanted.as_ref() == Some(&token) {
            e.call_wanted = None;
            log_login(&format!("call {network} found no call button"));
        }
    });
}

// ------------------------------------------------------------------ the follow window

/// Hides everything but the kept name, the button and Meta's own dialogs; marks the name and the button (again after
/// the page redraws them), brings the button into sight, and after `wait` ms without one shows the window's note.
/// Runs in a world of its own: the page never sees the script.
fn follow_script(net: &FollowNet, note: &str, wait: u64) -> String {
    let css = "body * { visibility: hidden !important; }\n[data-weft-keep], [data-weft-keep] *, [role=dialog], [role=dialog] *, [role=menu], [role=menu] * { visibility: visible !important; }\nhtml, body { overflow: hidden !important; }";
    format!(
        r#"(() => {{
  if (document.documentElement.hasAttribute('data-weft-follow')) return true;
  document.documentElement.setAttribute('data-weft-follow', '');
  const style = document.createElement('style');
  style.textContent = {css};
  const keepStyle = () => {{ if (style.parentNode !== document.documentElement || style.nextSibling) document.documentElement.append(style); }};
  keepStyle();
  const norm = (s) => (s || '').replace(/\s+/g, ' ').trim().toLowerCase();
  const labels = new Set({labels}.map(norm));
  let shown = false;
  const mark = () => {{
    keepStyle();
    for (const n of document.querySelectorAll({name_at})) {{ n.setAttribute('data-weft-keep', ''); break; }}
    let button = null;
    for (const root of document.querySelectorAll({scope})) {{
      for (const b of root.querySelectorAll('button, [role=button]')) {{
        if (!labels.has(norm(b.getAttribute('aria-label'))) && !labels.has(norm(b.textContent))) continue;
        const r = b.getBoundingClientRect();
        if (r.width < 4 || r.height < 4) continue;
        button = b; break;
      }}
      if (button) break;
    }}
    for (const old of document.querySelectorAll('[data-weft-button]')) if (old !== button) {{ old.removeAttribute('data-weft-button'); old.removeAttribute('data-weft-keep'); }}
    if (!button) return;
    document.getElementById('weft-follow-note')?.remove();
    button.setAttribute('data-weft-keep', ''); button.setAttribute('data-weft-button', '');
    if (!shown) {{ shown = true; button.scrollIntoView({{ block: 'center', inline: 'center' }}); }}
  }};
  let queued = false;
  new MutationObserver(() => {{ if (!queued) {{ queued = true; setTimeout(() => {{ queued = false; mark(); }}, 150); }} }})
    .observe(document.documentElement, {{ childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['aria-label'] }});
  mark();
  setTimeout(() => {{
    if (shown || document.getElementById('weft-follow-note')) return;
    const d = document.createElement('div');
    d.id = 'weft-follow-note'; d.setAttribute('data-weft-keep', '');
    d.style.cssText = 'position:fixed;z-index:2147483647;left:16px;right:16px;top:16px;padding:12px;font:14px sans-serif;background:#000a07;color:#f0f0eb;border-radius:8px';
    d.textContent = {note};
    document.body.append(d);
  }}, {wait});
  return true;
}})()"#,
        css = serde_json::to_string(css).unwrap(),
        labels = serde_json::to_string(net.labels).unwrap(),
        name_at = serde_json::to_string(net.name_at).unwrap(),
        scope = serde_json::to_string(net.scope).unwrap(),
        note = serde_json::to_string(note).unwrap(),
    )
}

struct FollowLock {
    app: AppHandle,
    net: &'static FollowNet,
    entry: Arc<Mutex<FollowEntry>>,
}

impl FollowLock {
    fn win(&self) -> Option<WebviewWindow> {
        let label = self.entry.lock().unwrap().label.clone();
        self.app.get_webview_window(&label)
    }
    fn key(u: &Url) -> String {
        format!("{}{}", origin(u), u.path().trim_end_matches('/'))
    }
    fn home(&self, url: &str) -> bool {
        let e = self.entry.lock().unwrap();
        Url::parse(url).is_ok_and(|u| (self.net.home)(&u, &e.who) || e.aliases.contains(&Self::key(&u)))
    }
    fn sign_in(&self, url: &str) -> bool {
        Url::parse(url).is_ok_and(|u| (self.net.allows)(&u))
    }
    fn own(&self, url: &str) -> bool {
        url == "about:blank" || url.starts_with("data:") || proving(self.entry.lock().unwrap().ready, url)
    }
    /// The profile's own load, before Karchi touched anything, moving to one path of the same site: the same profile.
    fn alias(&self, url: &str) -> bool {
        let mut e = self.entry.lock().unwrap();
        let (Ok(u), Ok(at)) = (Url::parse(url), Url::parse(&(self.net.url)(&e.who))) else { return false };
        let one_path = u.path().trim_end_matches('/').matches('/').count() == 1 && u.path().len() > 1;
        if !self.net.aliases || e.touched || origin(&u) != origin(&at) || !one_path || (self.net.allows)(&u) {
            return false;
        }
        e.aliases.insert(Self::key(&u));
        log_login(&format!("follow {} profile also {}", e.network, u.path()));
        true
    }
    fn back(self: &Arc<Self>, url: &str) {
        let network = self.entry.lock().unwrap().network;
        if let Ok(u) = Url::parse(url) {
            log_login(&format!("follow {network} refused {}", where_(&u)));
        }
        let me = self.clone();
        tauri::async_runtime::spawn(async move {
            let Some(win) = me.win() else { return };
            let here = win.url().map(|u| u.to_string()).unwrap_or_default();
            // Refused before it left: the profile is still there as it was (a dialog open on it stays).
            if me.home(&here) {
                return;
            }
            let who = {
                let mut e = me.entry.lock().unwrap();
                e.bounces = if e.bounce_at.elapsed() < Duration::from_secs(10) { e.bounces + 1 } else { 1 };
                e.bounce_at = Instant::now();
                if e.bounces > 10 {
                    drop(e);
                    show_error(&win, &format!("{} stále odchádza z profilu. Zavri okno a skús znova.", me.net.name));
                    return;
                }
                e.who.clone()
            };
            let _ = win.navigate(Url::parse(&(me.net.url)(&who)).unwrap());
        });
    }
    fn navigating(self: &Arc<Self>, url: &str) -> bool {
        if self.own(url) || self.home(url) || self.sign_in(url) || self.alias(url) {
            self.entry.lock().unwrap().stripped = false;
            return true;
        }
        self.back(url);
        false
    }
    fn committed(self: &Arc<Self>, url: &str) {
        // Signed in, a network goes to its start page (the feed): the window goes back to the profile.
        if !self.own(url) && !self.home(url) && !self.sign_in(url) {
            self.back(url);
        }
    }
    fn in_page(self: &Arc<Self>, url: &str) {
        if self.home(url) {
            self.strip();
        } else if self.sign_in(url) {
            // a sign-in page the stripped page moves to is loaded afresh, whole
            if self.entry.lock().unwrap().stripped {
                if let (Some(w), Ok(u)) = (self.win(), Url::parse(url)) {
                    let _ = w.navigate(u);
                }
            }
        } else if self.alias(url) {
            self.strip();
        } else {
            self.back(url);
        }
    }
    /// Strips the profile once in each page that shows it.
    fn strip(self: &Arc<Self>) {
        let Some(win) = self.win() else { return };
        let here = win.url().map(|u| u.to_string()).unwrap_or_default();
        // home() takes the entry's lock itself: asked before this function takes it (std's Mutex is not reentrant)
        let home = self.home(&here);
        let (net, network, wait) = {
            let mut e = self.entry.lock().unwrap();
            if e.stripped || !home {
                return;
            }
            e.stripped = true;
            (self.net, e.network, e.wait)
        };
        let note = format!("Tlačidlo {} som na stránke nenašiel (nie si prihlásený, súkromný účet, iný jazyk alebo nový vzhľad {}u). Nič iné tu nie je; zavri okno.", net.title, net.name);
        tauri::async_runtime::spawn(async move {
            if cdp::look(&win, &follow_script(net, &note, wait)).await.is_none() {
                log_login(&format!("follow {network} could not strip the page"));
            }
        });
    }
}

/// Opens (or turns) the network's follow window to one person: an Instagram username or a Facebook profile id.
async fn open_follow(app: &AppHandle, network: &'static str, net: &'static FollowNet, who: String) -> Result<(), String> {
    let shell = app.state::<Shell>();
    let label = format!("follow-{network}");
    let open = shell.calls.follows.lock().unwrap().get(network).cloned();
    if let Some(entry) = open {
        let win = app.get_webview_window(&label);
        let dead = entry.lock().unwrap().dead;
        if let (false, Some(win)) = (dead, win.clone()) {
            let load = {
                let mut e = entry.lock().unwrap();
                if e.who != who {
                    e.who = who.clone();
                    e.aliases.clear();
                    e.touched = false;
                    e.bounces = 0;
                    e.ready
                } else {
                    false
                }
            };
            if load {
                let _ = win.navigate(Url::parse(&(net.url)(&who)).unwrap());
            }
            let _ = win.show();
            let _ = win.set_focus();
            return Ok(());
        }
        if let Some(w) = win {
            let _ = w.destroy();
            gone(app, &label).await;
        }
    }
    // `wait`: how long the page may take to draw the button before the note (the self-test shortens it).
    let wait = std::env::var("SPRAVY_FOLLOW_WAIT").ok().and_then(|v| v.parse().ok()).unwrap_or(12_000);
    let entry = Arc::new(Mutex::new(FollowEntry { network, label: label.clone(), who: who.clone(), aliases: HashSet::new(), touched: false, bounces: 0, bounce_at: Instant::now(), ready: false, dead: false, stripped: false, wait }));
    shell.calls.follows.lock().unwrap().insert(network, entry.clone());
    let (route, up) = call_tunnel(app, net.session).await?;
    let lock = Arc::new(FollowLock { app: app.clone(), net, entry: entry.clone() });
    let (l1, l2, l3) = (lock.clone(), lock.clone(), lock.clone());
    let win = window_builder(app, &label, net.session, &route, &format!("{} · {}", net.title, net.name), 420.0, 560.0)
        .on_navigation(move |u| l1.navigating(u.as_str()))
        .on_page_load(move |_, p| match p.event() {
            PageLoadEvent::Started => l2.committed(p.url().as_str()),
            PageLoadEvent::Finished => l2.strip(),
        })
        .on_new_window(move |url, _| {
            log_login(&format!("follow {network} refused popup {}", where_(&url)));
            NewWindowResponse::Deny
        })
        .build()
        .map_err(|e| format!("Okno sa neotvorilo: {e}"))?;
    log_login(&format!("follow {network} window built"));
    crate::moved::apply_cookies(&win, &web::profile_dir(app, &format!("call-{}", net.session)));
    let closed = app.clone();
    let session = net.session;
    win.on_window_event(move |ev| {
        if let WindowEvent::Destroyed = ev {
            on_closed(&closed, session);
        }
    });
    cdp::watch_page(&win, Arc::new(|_, _| {}), Arc::new(move |u, _| l3.in_page(u.as_str().unwrap_or("")))).await;
    let touched = entry.clone();
    cdp::watch_input(&win, Arc::new(move |_, _| touched.lock().unwrap().touched = true)).await;
    log_login(&format!("follow {network} armed"));
    if !up {
        entry.lock().unwrap().dead = true;
        show_error(&win, &format!("Okno ide cez asus a tunel na asus sa nepodaril. {} sa preto neotvoril; skús to znova, keď asus beží.", net.name));
        return Ok(());
    }
    if !crate::login::prove_route(&win, &route).await {
        entry.lock().unwrap().dead = true;
        log_login(&format!("follow {network} route not in place"));
        show_error(&win, &format!("Okno nejde cez asus, preto sa {} neotvoril.", net.name));
        return Ok(());
    }
    if entry.lock().unwrap().dead {
        return Ok(());
    }
    let ua = cdp::chrome_ua(&win).await;
    cdp::present_as(&win, &ua).await;
    let who = {
        let mut e = entry.lock().unwrap();
        e.ready = true;
        e.who.clone()
    };
    log_login(&format!("follow {network} loads the profile"));
    let _ = win.navigate(Url::parse(&(net.url)(&who)).unwrap());
    Ok(())
}

/// The networks the page offers a call or follow button for (read once, as soon as the page loads). None on macOS: these
/// windows are led through the DevTools protocol, which WebKit has not, so there the page opens the browser instead.
pub fn networks() -> Value {
    if cfg!(target_os = "macos") {
        return json!({ "call": [], "follow": [] });
    }
    json!({ "call": CALL_NETS.iter().map(|(k, _)| *k).collect::<Vec<_>>(), "follow": FOLLOW_NETS.iter().map(|(k, _)| *k).collect::<Vec<_>>() })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn allows(net: &CallNet, u: &str) -> bool {
        let u = Url::parse(u).unwrap();
        (net.chat_id)(&u).as_deref() == Some("123") || (net.allows)(&u)
    }

    #[test]
    fn messenger() {
        let n = call_net("messenger").unwrap();
        for u in ["https://www.messenger.com/t/123", "https://www.messenger.com/t/123/", "https://www.messenger.com/e2ee/t/123", "https://www.messenger.com/groupcall/ROOM:1/?x=1", "https://www.messenger.com/login/", "https://www.facebook.com/checkpoint/1", "https://www.facebook.com/login.php"] {
            assert!(allows(n, u), "{u}");
        }
        for u in ["https://www.messenger.com/t/124", "https://www.messenger.com/t/1234", "https://www.messenger.com/e2ee/t/9", "https://www.messenger.com/marketplace", "https://www.messenger.com.evil.net/t/123", "http://www.messenger.com/t/123", "https://messenger.com/t/123", "https://www.facebook.com/", "https://www.facebook.com/messages/t/123", "https://www.instagram.com/"] {
            assert!(!allows(n, u), "{u}");
        }
        assert!(test("https://www.messenger.com/", n.passes) && !test("https://www.messenger.com/marketplace", n.passes));
        assert!(test("https://www.messenger.com/groupcall/ROOM:1/", n.popup) && test("https://www.messenger.com/groupcall?x=1", n.popup) && !test("https://www.messenger.com/t/124", n.popup) && !test("https://evil.example/groupcall/", n.popup));
    }

    #[test]
    fn instagram() {
        let n = call_net("instagram").unwrap();
        for u in ["https://www.instagram.com/direct/t/123/", "https://www.instagram.com/direct/t/123", "https://www.instagram.com/accounts/login/", "https://www.instagram.com/challenge/x/", "https://www.facebook.com/login.php", "https://www.instagram.com/call/?thread=123", "https://www.instagram.com/call/x/y"] {
            assert!(allows(n, u), "{u}");
        }
        for u in ["https://www.instagram.com/direct/t/124/", "https://www.instagram.com/direct/t/1234/", "https://www.instagram.com/", "https://www.instagram.com/direct/inbox/", "https://www.instagram.com/reels/", "https://www.instagram.com/explore/", "https://www.instagram.com/someone/", "https://www.instagram.com.evil.net/direct/t/123/", "http://www.instagram.com/direct/t/123/", "https://instagram.com/direct/t/123/", "https://www.facebook.com/"] {
            assert!(!allows(n, u), "{u}");
        }
        assert!(test("https://www.instagram.com/", n.passes) && test("https://www.instagram.com/direct/inbox/", n.passes) && !test("https://www.instagram.com/reels/", n.passes));
        assert!(test("https://www.instagram.com/call/?x=1", n.popup) && test("https://www.instagram.com/call?thread=1", n.popup) && !test("https://www.instagram.com/caller/", n.popup));
    }

    #[test]
    fn discord() {
        let n = call_net("discord").unwrap();
        for u in ["https://discord.com/channels/@me/123", "https://discord.com/channels/@me/123/", "https://discord.com/channels/@me/123/456", "https://discord.com/login"] {
            assert!(allows(n, u), "{u}");
        }
        for u in ["https://discord.com/channels/@me/124", "https://discord.com/channels/@me/1234", "https://discord.com/channels/111/123", "https://discord.com/channels/@me", "https://discord.com/app", "https://discord.com/", "https://discord.com/store", "https://discord.com/channels/@me/123/456/7", "https://discord.com.evil.net/channels/@me/123", "http://discord.com/channels/@me/123", "https://www.discord.com/channels/@me/123"] {
            assert!(!allows(n, u), "{u}");
        }
        assert!(["https://discord.com/channels/@me", "https://discord.com/app", "https://discord.com/"].iter().all(|u| test(u, n.passes)) && !test("https://discord.com/store", n.passes));
        assert!(!n.popups && !n.aliases && n.media == ["https://discord.com"] && n.beta);
    }

    #[test]
    fn follow_profiles() {
        let ig = follow_net("instagram").unwrap();
        assert!((ig.valid)("some.one_1") && !(ig.valid)("a/b") && !(ig.valid)(""));
        assert!((ig.home)(&Url::parse("https://www.instagram.com/Some.One_1/").unwrap(), "some.one_1"));
        assert!(!(ig.home)(&Url::parse("https://www.instagram.com/other/").unwrap(), "some.one_1"));
        let fb = follow_net("facebook").unwrap();
        assert!((fb.valid)("100012345") && !(fb.valid)("abc"));
        assert!((fb.home)(&Url::parse("https://www.facebook.com/profile.php?id=100012345").unwrap(), "100012345"));
        assert!(!(fb.home)(&Url::parse("https://www.facebook.com/profile.php?id=1").unwrap(), "100012345"));
    }

    #[test]
    fn the_hand_ends_on_the_button() {
        let mut r = Rand(12345);
        for _ in 0..50 {
            let p = cursor_path((10.0, 400.0), (300.0, 40.0), 940.0, 760.0, &mut r);
            assert!((14..=30).contains(&p.len()));
            assert_eq!((p.last().unwrap().0, p.last().unwrap().1), (300.0, 40.0));
            assert!(p.iter().all(|&(x, y, w)| (0.0..940.0).contains(&x) && (0.0..760.0).contains(&y) && (6..20).contains(&w)));
        }
    }
}
