//! The board against the official LocalSend CLI, both ways: the board finds the CLI and sends it a file and a text; the
//! CLI finds the board by multicast and sends it a file and a text. Then the local network switch and multicast
//! against real interfaces. Run by tests/localsend/cli.sh inside its own network namespace (dummy interfaces only,
//! nothing reaches a real network): d0 is the local network, d1 a local network that hands out addresses of
//! Tailscale's range, d2 stands in for Tailscale itself. Without LOCALSEND_CLI_DIR (its folder) it does nothing.
mod common;

use std::collections::HashMap;
use std::io;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use common::*;
use futures_util::future::BoxFuture;
use serde_json::{json, Value};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::UdpSocket;
use weft_board::{Hooks, Tailnet, API};

fn sh(cmd: &str) {
    let ok = std::process::Command::new("sh").args(["-c", cmd]).status().unwrap().success();
    assert!(ok, "{cmd}");
}
/// The multicast groups of each interface, from /proc/net/igmp (224.0.0.167 is A70000E0 there).
fn joined() -> HashMap<String, Vec<String>> {
    let mut by: HashMap<String, Vec<String>> = HashMap::new();
    let mut dev: Option<String> = None;
    for l in std::fs::read_to_string("/proc/net/igmp").unwrap().lines() {
        let first = l.split_whitespace().next().unwrap_or("");
        if !l.starts_with(char::is_whitespace) && first.chars().all(|c| c.is_ascii_digit()) && l.contains(':') {
            let name = l.split_whitespace().nth(1).unwrap_or("").trim_end_matches(':').to_string();
            by.insert(name.clone(), vec![]);
            dev = Some(name);
        } else if let Some(d) = &dev {
            if !l.trim().is_empty() {
                by.get_mut(d).unwrap().push(first.to_string());
            }
        }
    }
    by
}
fn has(g: &HashMap<String, Vec<String>>, d: &str) -> bool {
    g.get(d).is_some_and(|x| x.iter().any(|y| y == "A70000E0"))
}
async fn wait<T>(ms: u64, mut f: impl FnMut() -> Option<T>) -> Option<T> {
    let end = std::time::Instant::now() + Duration::from_millis(ms);
    loop {
        if let Some(v) = f() {
            return Some(v);
        }
        if std::time::Instant::now() > end {
            return None;
        }
        tokio::time::sleep(Duration::from_millis(100)).await;
    }
}
fn ansi(s: &str) -> String {
    let mut out = String::new();
    let mut it = s.chars().peekable();
    while let Some(c) = it.next() {
        if c == '\x1b' && it.peek() == Some(&'[') {
            it.next();
            for d in it.by_ref() {
                if d.is_ascii_alphabetic() {
                    break;
                }
            }
        } else {
            out.push(c);
        }
    }
    out
}
fn net(me: Option<&str>) -> weft_board::TailnetFn {
    tailnet(me, vec![])
}
/// A UDP socket on 53317 that hears LocalSend's group on `on`.
fn listener(on: &[&str]) -> UdpSocket {
    let s = socket2::Socket::new(socket2::Domain::IPV4, socket2::Type::DGRAM, None).unwrap();
    s.set_reuse_address(true).unwrap();
    s.set_nonblocking(true).unwrap();
    s.bind(&"0.0.0.0:53317".parse::<std::net::SocketAddr>().unwrap().into()).unwrap();
    for a in on {
        s.join_multicast_v4(&weft_board::GROUP, &a.parse().unwrap()).unwrap();
    }
    UdpSocket::from_std(s.into()).unwrap()
}
fn hear(sock: UdpSocket) -> (Arc<Mutex<Vec<(Value, String)>>>, tokio::task::JoinHandle<()>) {
    let heard = Arc::new(Mutex::new(vec![]));
    let h2 = heard.clone();
    let task = tokio::spawn(async move {
        let mut b = vec![0u8; 65536];
        while let Ok((n, from)) = sock.recv_from(&mut b).await {
            if let Ok(v) = serde_json::from_slice::<Value>(&b[..n]) {
                h2.lock().unwrap().push((v, from.ip().to_string()));
            }
        }
    });
    (heard, task)
}

/// Holds the bind of one address and marks among the board's events when every interface is bound.
#[derive(Default)]
struct Binds {
    disk: Disk,
    events: Mutex<Option<Arc<Mutex<Vec<Value>>>>>,
}
impl Hooks for Binds {
    fn before(&self, op: &'static str, path: &Path) -> BoxFuture<'static, io::Result<()>> {
        if op == "listened" && path == Path::new("0.0.0.0") {
            if let Some(ev) = &*self.events.lock().unwrap() {
                ev.lock().unwrap().push(json!({ "type": "bound-everywhere" }));
            }
        }
        self.disk.before(op, path)
    }
}

struct Run {
    failed: usize,
}
impl Run {
    fn check(&mut self, n: &str, ok: bool, info: impl std::fmt::Display) {
        if !ok {
            self.failed += 1;
        }
        let info = info.to_string();
        println!("{} {n}{}", if ok { "PASS" } else { "FAIL" }, if info.is_empty() { String::new() } else { format!(" · {info}") });
    }
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn localsend_cli_both_ways() {
    let Ok(d) = std::env::var("LOCALSEND_CLI_DIR") else {
        println!("LOCALSEND_CLI_DIR is not set: run tests/localsend/cli.sh");
        return;
    };
    let d = PathBuf::from(d);
    let cli = d.join("x").join("localsend-cli");
    let mut run = Run { failed: 0 };
    for x in ["cfg", "home", "recv", "src"] {
        std::fs::create_dir_all(d.join(x)).unwrap();
    }
    let env = |c: &mut tokio::process::Command| {
        c.env("XDG_CONFIG_HOME", d.join("cfg")).env("HOME", d.join("home")).env("TERM", "xterm").env("COLUMNS", "120").env("LINES", "40");
    };

    // 1. The board runs first on its own port (as Weft starts before the LocalSend app on the same computer); the CLI
    // then still gets 53317 and receives (in a pty, so its keys work); the board finds it and sends.
    let say: Arc<dyn Fn(String) + Send + Sync> = Arc::new(|l| println!("  board: {l}"));
    let mut s = Spec::new().await;
    s.port = weft_board::Options::new(d.join("x"), d.join("x.json"), String::new()).port; // its own default
    s.hosts = vec!["10.77.0.1".into()];
    s.tailnet = tailnet(Some("127.0.0.1"), vec![("10.77.0.1", true)]);
    s.log = Some(say.clone());
    let peer = started(board(&d, "mine", s)).await;
    let mut rx = tokio::process::Command::new("script");
    rx.args(["-qfec", &format!("{} --alias ls-cli --port 53317 --destination {}", cli.display(), d.join("recv").display()), "/dev/null"]).stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped());
    env(&mut rx);
    let mut rx = rx.spawn().unwrap();
    let log = Arc::new(Mutex::new(String::new()));
    let accepted = Arc::new(Mutex::new(0usize));
    let mut stdin = rx.stdin.take().unwrap();
    let mut out = rx.stdout.take().unwrap();
    let (l2, a2) = (log.clone(), accepted.clone());
    let reader = tokio::spawn(async move {
        let mut b = vec![0u8; 8192];
        while let Ok(n) = out.read(&mut b).await {
            if n == 0 {
                break;
            }
            let t = String::from_utf8_lossy(&b[..n]).to_string();
            l2.lock().unwrap().push_str(&t);
            if t.contains("Accept?") {
                *a2.lock().unwrap() += 1;
                let _ = stdin.write_all(b"y").await;
            }
        }
    });
    wait(30000, || log.lock().unwrap().contains("Ready to accept").then_some(())).await;
    run.check(
        "the board leaves 53317 to LocalSend: it listens on 53318 and the CLI started after it receives on 53317",
        peer.port() == 53318 && peer.info()["port"] == 53318 && log.lock().unwrap().contains("Ready to accept"),
        peer.port(),
    );
    peer.scan().await;
    let dev = peer.devices().into_iter().find(|x| x["alias"] == "ls-cli");
    run.check("board finds the LocalSend CLI on 53317", dev.is_some(), Value::from(peer.devices()));
    let bytes: Vec<u8> = (0..500_000).map(|_| rand::random::<u8>()).collect();
    std::fs::write(d.join("src").join("fotka.jpg"), &bytes).unwrap();
    let file = weft_board::FileRec { path: Some(d.join("src").join("fotka.jpg").to_string_lossy().to_string()), name: "fotka.jpg".into(), size: bytes.len() as u64, kind: "image/jpeg".into(), done: None };
    let sent = peer.send(Some(vec![file]), None, None);
    let sid = sent["id"].as_str().unwrap_or("").to_string();
    // The CLI asks; Y accepts.
    let asked = wait(10000, || (*accepted.lock().unwrap() > 0).then_some(())).await.is_some();
    let item = wait(20000, || peer.item(&sid).filter(|it| it["status"] != "sending")).await;
    let recv = || walk(&d.join("recv"));
    let files = wait(5000, || Some(recv()).filter(|f| !f.is_empty())).await.unwrap_or_default();
    run.check(
        "the CLI asked and, after Y, has the file whole",
        asked && item.as_ref().is_some_and(|i| i["status"] == "done") && files.len() == 1 && std::fs::read(&files[0]).unwrap() == bytes,
        format!("{:?} {files:?}", item.map(|i| (i["status"].clone(), i["targets"].clone()))),
    );
    let text = peer.send(None, Some("ahoj z nástenky https://example.com".into()), None);
    let tid = text["id"].as_str().unwrap_or("").to_string();
    tokio::time::sleep(Duration::from_millis(1500)).await;
    let titem = wait(20000, || peer.item(&tid).filter(|it| it["status"] != "sending")).await;
    run.check("a text reaches the CLI", titem.as_ref().is_some_and(|i| i["status"] == "done") && log.lock().unwrap().contains("ahoj z nástenky"), format!("{titem:?}"));
    peer.stop().await;
    let _ = rx.start_kill();
    let _ = rx.wait().await;
    reader.abort();
    let tail: Vec<String> = ansi(&log.lock().unwrap()).lines().filter(|l| !l.trim().is_empty()).map(str::to_string).collect();
    println!("--- CLI receiver log (tail) ---\n{}", tail[tail.len().saturating_sub(25)..].join("\n"));

    // 2. The CLI sends to the board on the board's own port (53318). A first start is in the local network, so the CLI
    // finds it, and its port, by multicast.
    let p2disk = Arc::new(Binds::default());
    let mut s = Spec::new().await;
    s.port = weft_board::LISTEN_PORT;
    s.hosts = vec!["10.77.0.1".into()];
    s.tailnet = net(Some("100.101.0.1"));
    s.lan = None;
    s.log = Some(say.clone());
    s.hooks = Some(p2disk.clone() as Arc<dyn Hooks>);
    let p2 = started(board(&d, "mine2", s)).await;
    let p2events = p2.events.clone();
    *p2disk.events.lock().unwrap() = Some(p2events.clone());
    let me = p2.state()["me"].clone();
    run.check("a first start listens in the local network", me["lan"] == true && me["listening"] == true, &me);
    let groups = wait(5000, || Some(joined()).filter(|g| has(g, "d0"))).await;
    run.check(
        "multicast on every local network, one with addresses of Tailscale's range too, but not on Tailscale",
        groups.as_ref().is_some_and(|g| has(g, "d1") && !has(g, "d2")),
        format!("{groups:?}"),
    );
    let b2: Vec<u8> = (0..200_000).map(|_| rand::random::<u8>()).collect();
    std::fs::write(d.join("src").join("z-cli.bin"), &b2).unwrap();
    let send = |args: String| {
        let mut c = tokio::process::Command::new("script");
        c.args(["-qfec", &format!("{} --alias ls-cli --port 53399 send --to 10.77.0.1 {args}", cli.display()), "/dev/null"]).stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::null());
        env(&mut c);
        async move {
            let child = c.spawn().unwrap();
            match tokio::time::timeout(Duration::from_secs(30), child.wait_with_output()).await {
                Ok(Ok(o)) => format!("exit {:?} {}", o.status.code(), ansi(&String::from_utf8_lossy(&o.stdout)).lines().rev().take(6).collect::<Vec<_>>().join(" | ")),
                _ => "timed out".into(),
            }
        }
    };
    let r1 = send(d.join("src").join("z-cli.bin").display().to_string()).await;
    let got = p2.inbox.join("z-cli.bin");
    run.check("the CLI sends a file to the board, it lands whole", std::fs::read(&got).ok() == Some(b2.clone()) && p2.events().iter().any(|e| e["type"] == "arrived"), r1);
    let r2 = send("--text 'správa z CLI'".into()).await;
    let tin = p2.items().into_iter().find(|x| x["text"].is_string());
    run.check("the CLI sends a text, the board has it", tin.as_ref().is_some_and(|t| t["text"] == "správa z CLI"), r2);
    run.check("the board learnt the CLI as a device", p2.devices().iter().any(|x| x["alias"] == "ls-cli"), Value::from(p2.devices()));

    // 3. „Aj v miestnej sieti“ off, on and off again at once ends off: only its own addresses answer.
    let p2port = p2.port();
    let everywhere = knock("127.0.0.1", p2port).await;
    // A transfer halfway through (over the local network) does not hold the switch back, and still lands whole.
    let big: Vec<u8> = (0..2000).map(|_| rand::random::<u8>()).collect();
    let (_, prep) = raw(p2port, "POST", &format!("{API}/prepare-upload"), Some(json!({ "info": { "alias": "mobil", "fingerprint": "fp-up" }, "files": { "f": { "id": "f", "fileName": "napoly.bin", "size": big.len(), "fileType": "application/octet-stream" } } })), Raw::default()).await;
    let mut up = tls_to("127.0.0.1", p2port).await;
    let q = format!("{API}/upload?sessionId={}&fileId=f&token={}", prep["sessionId"].as_str().unwrap_or(""), prep["files"]["f"].as_str().unwrap_or(""));
    let mut head = request_bytes("POST", &q, "127.0.0.1", p2port, big.len(), "");
    head.extend_from_slice(&big[..1000]);
    up.write_all(&head).await.unwrap();
    up.flush().await.unwrap();
    let half = wait(5000, || p2.items().into_iter().find(|x| x["files"][0]["name"] == "napoly.bin" && x["got"].as_i64().unwrap_or(0) >= 1000)).await;
    tokio::join!(p2.set_lan(false), p2.set_lan(true), p2.set_lan(false));
    let after = [knock("127.0.0.1", p2port).await, knock("10.77.0.1", p2port).await, knock("100.101.0.1", p2port).await, p2.state()["me"]["lan"] == true];
    run.check(
        "a quick off/on/off of the local network ends listening only on its own addresses, with a transfer halfway",
        everywhere && half.is_some() && after == [false, true, true, false],
        format!("everywhere {everywhere} half {} after {after:?}", half.is_some()),
    );
    up.write_all(&big[1000..]).await.unwrap();
    let (status, _) = read_answer(&mut up).await;
    let landed = p2.inbox.join("napoly.bin");
    run.check("the transfer halfway then still lands whole", status == 200 && std::fs::read(&landed).ok() == Some(big.clone()), status);

    // Off, and on again while off still binds its Tailscale address: until every interface listens, no state says it
    // listens in the local network or multicasts (an announcement would name a port that refuses), then both do.
    p2.set_lan(true).await;
    let mut held = p2disk.disk.hold("listen", "100.101.0.1");
    let from = p2events.lock().unwrap().len();
    let mut toggled = Box::pin(p2.set_lan(false));
    let entered = tokio::select! {
        _ = &mut toggled => false,
        r = &mut held.inside => r.is_ok(),
    };
    let back = p2.set_lan(true);
    held.release();
    if entered {
        tokio::join!(toggled, back);
    } else {
        back.await;
    }
    let seen: Vec<Value> = p2events.lock().unwrap()[from..].to_vec();
    let bound = seen.iter().position(|e| e["type"] == "bound-everywhere");
    let early: Vec<Value> = seen[..bound.unwrap_or(seen.len())].iter().map(|e| e["state"]["me"].clone()).filter(|m| m["lan"] == true && (m["multicast"] == true || m["listening"] == true)).collect();
    wait(5000, || (p2.state()["me"]["multicast"] == true).then_some(())).await; // its UDP bind ends a moment later
    let end = p2.state()["me"].clone();
    let open = knock("127.0.0.1", p2port).await;
    run.check(
        "off and at once on again: nothing says local network or multicasts before every interface listens, then both",
        entered && bound.is_some() && early.is_empty() && end["lan"] == true && end["listening"] == true && end["multicast"] == true && open,
        format!("entered {entered} bound {bound:?} early {early:?} end {end}"),
    );
    p2.stop().await;

    // 4. Turned on where its port is taken on the local network, it announces the port it got instead.
    let (heard, cap) = hear(listener(&["10.77.0.1"]));
    let blocker = tokio::net::TcpListener::bind("10.77.0.1:53500").await.unwrap();
    let mut s = Spec::new().await;
    s.port = 53500;
    s.hosts = vec![];
    s.tailnet = net(Some("100.101.0.1"));
    let p3 = started(board(&d, "mine3", s)).await;
    let before = p3.port();
    p3.set_lan(true).await;
    let said = wait(5000, || heard.lock().unwrap().iter().find(|(m, _)| m["alias"] == "Weft mine3").map(|(m, _)| m["port"].clone())).await;
    run.check("turned on where its port is taken, it announces the port it got", before == 53500 && p3.port() == 53501 && said == Some(json!(53501)), format!("before {before} now {} said {said:?}", p3.port()));
    p3.stop().await;
    drop(blocker);
    cap.abort();

    // 5. Turned on where every port it tries is taken on the local network, it announces nothing: no port answers.
    let mut blockers = vec![];
    for port in [53520, 53521, 53522, 53523] {
        blockers.push(tokio::net::TcpListener::bind(("10.77.0.1", port)).await.unwrap());
    }
    let mut s = Spec::new().await;
    s.port = 53520;
    s.hosts = vec![];
    s.tailnet = net(Some("100.101.0.1"));
    let p5 = started(board(&d, "mine5", s)).await;
    p5.set_lan(true).await;
    let me = p5.state()["me"].clone();
    run.check("turned on where every port is taken, it announces nothing", me["listening"] == false && me["multicast"] == false, &me);
    // Its next scans try the ports again; the page keeps hearing „ports taken“, never „starting“ in between.
    let from = p5.events().len();
    p5.scan().await;
    p5.scan().await;
    let p5said: Vec<Value> = p5.events()[from..].iter().map(|e| e["state"]["me"]["error"].clone()).collect();
    run.check("while every port stays taken, a scan never says it is starting", p5said.iter().all(|x| x == "port") && p5.state()["me"]["error"] == "port", Value::from(p5said));
    p5.stop().await;
    drop(blockers);

    // 6. Stopped while it starts (the app quit at once), it opens no multicast afterwards.
    let gate = Arc::new(tokio::sync::Notify::new());
    let asked = Arc::new(std::sync::atomic::AtomicBool::new(false));
    let (g2, k2) = (gate.clone(), asked.clone());
    let mut s = Spec::new().await;
    s.port = 53510;
    s.hosts = vec![];
    s.lan = None;
    s.tailnet = Arc::new(move || {
        let g = g2.clone();
        k2.store(true, std::sync::atomic::Ordering::SeqCst);
        Box::pin(async move {
            g.notified().await;
            Ok(Tailnet { self_ip: Some("100.101.0.1".into()), peers: vec![] })
        })
    });
    let p4 = board(&d, "mine4", s);
    let b4 = p4.b.clone();
    let starting = tokio::spawn(async move { b4.start().await });
    wait(5000, || asked.load(std::sync::atomic::Ordering::SeqCst).then_some(())).await; // it asks tailnet() and waits there
    p4.stop().await;
    gate.notify_one();
    starting.await.unwrap();
    let me = p4.state()["me"].clone();
    run.check("stopped while it starts, it opens no multicast afterwards", me["multicast"] == false && me["lan"] == true, &me);

    // 7. In the local network each scan follows the interfaces: a new local network joins the group, and when Tailscale
    //    moves to another address, that one leaves and the one it left joins.
    let live = Live::new(Some("100.101.0.1"), vec![]);
    let mut s = Spec::new().await;
    s.port = 53540;
    s.hosts = vec![];
    s.lan = None;
    s.tailnet = live.f();
    let p6 = started(board(&d, "mine6", s)).await;
    wait(5000, || (p6.state()["me"]["multicast"] == true).then_some(())).await;
    let before = joined();
    sh("ip link add d3 type dummy && ip addr add 10.78.0.1/24 dev d3 && ip link set d3 multicast on && ip link set d3 up");
    live.set_self(Some("100.110.0.1"));
    p6.scan().await;
    let g6 = joined();
    run.check(
        "a scan follows the interfaces: a new local network joins, the new Tailscale address leaves, the old one joins",
        has(&before, "d1") && !has(&before, "d2") && has(&g6, "d3") && !has(&g6, "d1") && has(&g6, "d2") && has(&g6, "d0"),
        format!("{before:?} {g6:?}"),
    );
    // An address taken away and given back on the same interface (the kernel kept its membership) still counts as
    // joined: when it then becomes Tailscale's, that interface leaves.
    sh("ip addr del 10.78.0.1/24 dev d3");
    p6.scan().await;
    sh("ip addr add 10.78.0.1/24 dev d3");
    p6.scan().await;
    live.set_self(Some("10.78.0.1"));
    p6.scan().await;
    let moved = joined();
    run.check("an address given back on the same interface, then Tailscale's, leaves the group there", !has(&moved, "d3") && has(&moved, "d1") && has(&moved, "d0"), format!("{moved:?}"));
    // An interface given a new address that is Tailscale's leaves the group, at once or after a while without one.
    live.set_self(Some("100.110.0.1"));
    p6.scan().await; // d3 joins again
    sh("ip addr del 10.78.0.1/24 dev d3 && ip addr add 10.78.0.2/24 dev d3");
    live.set_self(Some("10.78.0.2"));
    p6.scan().await;
    let renum = joined();
    live.set_self(Some("100.110.0.1"));
    p6.scan().await; // d3 joins again by 10.78.0.2
    sh("ip addr del 10.78.0.2/24 dev d3");
    p6.scan().await; // no address: it waits
    sh("ip addr add 10.78.0.3/24 dev d3");
    live.set_self(Some("10.78.0.3"));
    p6.scan().await;
    let later = joined();
    run.check("an interface renumbered to Tailscale's address leaves the group, also after a while without one", !has(&renum, "d3") && !has(&later, "d3") && has(&later, "d1"), format!("{renum:?} {later:?}"));
    p6.stop().await;
    sh("ip link del d3");

    // 7b. Where the system's multicast route leads to Tailscale, announcements still go out on each local network, and
    //     none from Tailscale's address.
    sh("ip route replace 224.0.0.0/4 dev d2");
    let (from8, cap8) = hear(listener(&["10.77.0.1", "100.110.0.1", "100.101.0.1"]));
    let mut s = Spec::new().await;
    s.port = 53560;
    s.hosts = vec![];
    s.lan = None;
    s.tailnet = net(Some("100.101.0.1"));
    let p8 = started(board(&d, "mine8", s)).await;
    let mine = |a: &str| from8.lock().unwrap().iter().filter(|(m, f)| m["alias"] == "Weft mine8" && f == a).count();
    wait(5000, || (mine("10.77.0.1") > 0 && mine("100.110.0.1") > 0).then_some(())).await;
    p8.scan().await; // announces again
    wait(5000, || (mine("10.77.0.1") >= 2).then_some(())).await;
    run.check(
        "announcements go out on each local network even where the multicast route leads to Tailscale",
        mine("10.77.0.1") > 0 && mine("100.110.0.1") > 0 && mine("100.101.0.1") == 0,
        format!("{:?}", from8.lock().unwrap().iter().filter(|(m, _)| m["alias"] == "Weft mine8").map(|(_, f)| f.clone()).collect::<Vec<_>>()),
    );
    p8.stop().await;
    cap8.abort();
    sh("ip route replace 224.0.0.0/4 dev d0");

    // 7c. With no local network up it does not say it multicasts; once one comes up, the next scan does.
    sh("for d in d0 d1 d2; do ip link set $d down; done");
    let mut s = Spec::new().await;
    s.port = 53570;
    s.hosts = vec![];
    s.lan = None;
    s.tailnet = net(None);
    let p9 = started(board(&d, "mine9", s)).await;
    let udp_bound = wait(5000, || std::fs::read_to_string("/proc/net/udp").unwrap().contains(":D045 ").then_some(())).await.is_some();
    let alone = p9.state()["me"].clone();
    sh("ip link set d0 up && ip route replace 224.0.0.0/4 dev d0");
    p9.scan().await;
    let up9 = wait(5000, || (p9.state()["me"]["multicast"] == true).then_some(())).await.is_some();
    run.check("with no local network up it does not say it multicasts, and once one is up a scan does", udp_bound && alone["listening"] == true && alone["multicast"] == false && up9, format!("{udp_bound} {alone} {up9}"));
    p9.stop().await;
    sh("ip link set d1 up && ip link set d2 up");

    // 8. Where another program holds UDP 53317 alone, it never says it multicasts; once the port is free, a scan does.
    let block = std::net::UdpSocket::bind("0.0.0.0:53317").unwrap();
    let p7log = Arc::new(Mutex::new(Vec::<String>::new()));
    let l7 = p7log.clone();
    let mut s = Spec::new().await;
    s.port = 53550;
    s.hosts = vec![];
    s.lan = None;
    s.tailnet = net(Some("100.101.0.1"));
    s.log = Some(Arc::new(move |l| l7.lock().unwrap().push(l)));
    let p7 = started(board(&d, "mine7", s)).await;
    let refused = wait(5000, || p7log.lock().unwrap().iter().any(|l| l.starts_with("board multicast")).then_some(())).await.is_some();
    let claimed = p7.events().iter().any(|e| e["state"]["me"]["multicast"] == true);
    let blocked = p7.state()["me"].clone();
    drop(block);
    p7.scan().await;
    let freed = wait(5000, || (p7.state()["me"]["multicast"] == true).then_some(())).await.is_some();
    run.check(
        "where UDP 53317 is taken it never says it multicasts, and once it is free a scan does",
        refused && !claimed && blocked["listening"] == true && blocked["multicast"] == false && freed,
        format!("refused {refused} claimed {claimed} blocked {blocked} freed {freed} log {:?}", p7log.lock().unwrap()),
    );
    p7.stop().await;

    // 9. Two Wefts on the tailnet only, by their own defaults: where something else holds 53318, a board takes 53319,
    // and the other still finds it there.
    let hold = std::net::TcpListener::bind("10.77.0.1:53318").unwrap();
    let defaults = weft_board::Options::new(d.join("x"), d.join("x.json"), String::new());
    let mut s = Spec::new().await;
    s.port = defaults.port;
    s.board_ports = Some(defaults.board_ports.clone());
    s.hosts = vec!["10.77.0.1".into()];
    s.tailnet = net(Some("100.110.0.1"));
    let x = started(board(&d, "minex", s)).await;
    let mut s = Spec::new().await;
    s.port = defaults.port;
    s.board_ports = Some(defaults.board_ports);
    s.hosts = vec![];
    s.tailnet = tailnet(Some("100.101.0.1"), vec![("10.77.0.1", true)]);
    let y = started(board(&d, "miney", s)).await;
    let xs = y.devices().into_iter().find(|v| v["alias"] == "Weft minex");
    run.check(
        "two boards on the tailnet only: one pushed to 53319 is still found there",
        x.port() == 53319 && xs.as_ref().is_some_and(|v| v["port"] == 53319),
        format!("x {} found {xs:?}", x.port()),
    );
    y.stop().await;
    x.stop().await;
    drop(hold);
    println!("{}", if run.failed > 0 { format!("{} failed", run.failed) } else { "all passed".into() });
    assert_eq!(run.failed, 0);
}

fn walk(dir: &Path) -> Vec<PathBuf> {
    let mut out = vec![];
    if let Ok(rd) = std::fs::read_dir(dir) {
        for e in rd.flatten() {
            let p = e.path();
            if p.is_dir() {
                out.extend(walk(&p));
            } else {
                out.push(p);
            }
        }
    }
    out
}
