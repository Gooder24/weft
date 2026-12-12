//! The board (Weft's LocalSend v2 peer) against itself, against a fake LocalSend 1.19 device and against senders
//! written by hand. Everything listens on 127.0.0.x; nothing leaves the machine.
//!   cargo test -p weft-board
mod common;

use std::future::Future;
use std::sync::atomic::{AtomicBool, AtomicU16, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::task::Poll;
use std::time::{Duration, Instant};

use common::*;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpListener;
use weft_board::tls::{self, Identity};
use weft_board::{safe_parts, tailnet_ip, Hooks, Tailnet, API, STOP};

type T = Arc<dyn Fn(&str, Option<&str>) -> bool + Send + Sync>;
fn only(ip: &'static str) -> Option<T> {
    Some(Arc::new(move |from: &str, _: Option<&str>| from == ip))
}
fn nobody() -> Option<T> {
    Some(Arc::new(|_: &str, _: Option<&str>| false))
}

/// Polls a future once, so what it does before its first wait is done (stop() then refuses new work at once).
async fn poll_once<F: Future + Unpin>(f: &mut F) {
    std::future::poll_fn(|cx| {
        let _ = std::pin::Pin::new(&mut *f).poll(cx);
        Poll::Ready(())
    })
    .await
}

/// A board off the local network at `at` (a test moves it), whose senders are all its own, with a disk to hold.
async fn lone(tmp: &std::path::Path, name: &str, at: &str) -> (Peer, Live, Arc<Disk>) {
    let live = Live::new(Some(at), vec![]);
    let disk = Arc::new(Disk::default());
    let mut s = Spec::new().await;
    s.tailnet = live.f();
    s.hooks = Some(disk.clone() as Arc<dyn Hooks>);
    (started(board(tmp, name, s)).await, live, disk)
}
fn inbound(k: &Peer, first: &str) -> Option<Value> {
    k.items().into_iter().find(|x| x["files"][0]["name"] == first)
}
fn http_ok(code: u16) -> Reply {
    Reply::Now(code, None)
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn names_never_leave_the_folder() {
    assert_eq!(safe_parts("../../etc/passwd"), ["etc", "passwd"]);
    assert_eq!(safe_parts("/abs/x"), ["abs", "x"]);
    assert_eq!(safe_parts(".."), ["subor"]);
    assert_eq!(safe_parts(".bashrc"), ["_bashrc"]);
    assert_eq!(safe_parts("a\\b/c.txt"), ["a", "b", "c.txt"]);
    assert!(tailnet_ip("100.101.102.103"));
    assert!(!tailnet_ip("100.128.0.1"));
    assert!(!tailnet_ip("192.168.1.5"));
}

/// A scan finds another Weft's board on any port a board may hold (here g's, as if the ones before it were taken).
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn finds_another_board_on_any_port_a_board_may_hold() {
    let tmp = tmpdir("next");
    let g = started(board(&tmp, "g", Spec::new().await)).await;
    let mut s = Spec::new().await;
    s.tailnet = tailnet(Some("127.0.0.250"), vec![("127.0.0.1", true)]);
    s.board_ports = Some(vec![g.port().wrapping_sub(1), g.port()]);
    let h = started(board(&tmp, "h", s)).await;
    let found = h.devices().into_iter().find(|d| d["alias"] == "Weft g");
    assert_eq!(found.map(|d| d["port"].clone()), Some(serde_json::json!(g.port())));
    h.stop().await;
    g.stop().await;
}

/// Two boards on 127.0.0.1, b's tailnet showing a, through the checks that build on what came before.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn two_boards() {
    let tmp = tmpdir("two");
    let a = started(board(&tmp, "a", Spec::new().await)).await;
    let mut s = Spec::new().await;
    s.tailnet = tailnet(Some("127.0.0.250"), vec![("127.0.0.1", true)]);
    s.probe_port = a.port();
    let b = started(board(&tmp, "b", s)).await;
    let afp = a.fp();

    // its fingerprint is its certificate's SHA-256, as LocalSend's
    let r = weft_board::net::request(&weft_board::net::Dev { ip: "127.0.0.1".into(), port: a.port(), https: true }, "GET", &format!("{API}/info"), weft_board::net::Opts { tls: Some(tls::client_config_anon()), ..Default::default() }).await.unwrap();
    assert_eq!(r.status, 200);
    assert_eq!(r.proven.as_deref(), Some(afp.as_str()));
    assert_eq!(a.info()["fingerprint"], afp);
    assert_eq!(a.info()["protocol"], "https");

    // finds a LocalSend device of the tailnet over HTTPS and makes it a default
    b.scan().await;
    let devs = b.devices();
    assert_eq!(devs.len(), 1);
    assert_eq!(devs[0]["alias"], "Weft a");
    assert_eq!(devs[0]["protocol"], "https");
    assert_eq!(devs[0]["fingerprint"], afp);
    assert_eq!(devs[0]["default"], true);
    assert_eq!(devs[0]["online"], true);
    assert_eq!(a.devices()[0]["alias"], "Weft b", "a heard of b through its register call");

    // files reach the default device, in folders, without climbing out
    let big: Vec<u8> = (0..1 << 20).map(|_| rand::random::<u8>()).collect();
    let r = b.send(Some(vec![send_file(&tmp, "notes.txt", b"ahoj"), send_file(&tmp, "../../evil.txt", b"x"), send_file(&tmp, "sub/dir/big.bin", &big)]), None, None);
    let id = r["id"].as_str().unwrap().to_string();
    let out = b.settled(&id).await;
    assert_eq!(out["status"], "done", "{}", out["targets"]);
    assert_eq!(out["got"], 4 + 1 + big.len());
    let got = until(5000, || a.items().into_iter().find(|x| x["dir"] == "in" && x["status"] == "done" && x["files"].as_array().is_some_and(|f| f.len() == 3))).await;
    let dir = &a.inbox;
    assert_eq!(std::fs::read_to_string(dir.join("notes.txt")).unwrap(), "ahoj");
    assert_eq!(std::fs::read_to_string(dir.join("evil.txt")).unwrap(), "x");
    assert_eq!(std::fs::read(dir.join("sub").join("dir").join("big.bin")).unwrap(), big);
    assert!(!tmp.join("evil.txt").exists());
    let sub = std::path::Path::new("sub").join("dir").join("big.bin").to_string_lossy().to_string();
    assert_eq!(got["files"].as_array().unwrap().iter().map(|f| f["name"].as_str().unwrap().to_string()).collect::<Vec<_>>(), ["notes.txt", "evil.txt", sub.as_str()]);
    assert_eq!(got["device"]["alias"], "Weft b");
    let gid = got["id"].as_str().unwrap();
    assert_eq!(std::fs::read(a.file_of(gid, 2).unwrap()).unwrap(), big);
    assert!(a.events().iter().any(|e| e["type"] == "arrived" && e["item"]["id"] == gid), "the window hears of it");
    assert!(std::fs::read_dir(dir).unwrap().all(|e| !e.unwrap().file_name().to_string_lossy().ends_with(".part")));

    // a folder that is a link out of the downloads gets nothing; a file named like a staging one stays
    #[cfg(unix)]
    {
        let outside = tmp.join("outside");
        std::fs::create_dir_all(&outside).unwrap();
        std::os::unix::fs::symlink(&outside, dir.join("odkaz")).unwrap();
        let r = b.send(Some(vec![send_file(&tmp, "odkaz/hlbšie/von.txt", b"von")]), None, None);
        assert_ne!(b.settled(r["id"].as_str().unwrap()).await["status"], "done");
        assert_eq!(std::fs::read_dir(&outside).unwrap().count(), 0, "nothing made behind the link");
    }
    std::fs::write(dir.join("drz.txt.part"), "moje").unwrap();
    let k = b.send(Some(vec![send_file(&tmp, "drz.txt", "nové".as_bytes())]), None, None);
    assert_eq!(b.settled(k["id"].as_str().unwrap()).await["status"], "done");
    assert_eq!(std::fs::read_to_string(dir.join("drz.txt.part")).unwrap(), "moje");
    assert_eq!(std::fs::read_to_string(dir.join("drz.txt")).unwrap(), "nové");
    let parts: Vec<String> = std::fs::read_dir(dir).unwrap().map(|e| e.unwrap().file_name().to_string_lossy().to_string()).filter(|n| n.ends_with(".part") && n != "drz.txt.part").collect();
    assert!(parts.is_empty(), "{parts:?}");

    // the same name again gets „ (1)“
    let r = b.send(Some(vec![send_file(&tmp, "notes.txt", b"druhy")]), None, None);
    assert_eq!(b.settled(r["id"].as_str().unwrap()).await["status"], "done");
    assert_eq!(std::fs::read_to_string(dir.join("notes (1).txt")).unwrap(), "druhy");

    // a text arrives as text, nothing is uploaded
    let r = b.send(None, Some("kód 1234 a odkaz https://example.com".into()), None);
    assert_eq!(b.settled(r["id"].as_str().unwrap()).await["status"], "done");
    let got = a.items().into_iter().find(|x| x["dir"] == "in" && x["text"].is_string()).unwrap();
    assert_eq!(got["text"], "kód 1234 a odkaz https://example.com");
    assert_eq!(got["status"], "done");

    // a device outside the tailnet waits for Prijať: no means 403, yes receives
    {
        let mut s = Spec::new().await;
        s.trusted = nobody();
        let c = started(board(&tmp, "c", s)).await;
        b.hear(&c, "127.0.0.1"); // c is on the local network only
        let cfp = c.fp();
        let no = b.send(Some(vec![send_file(&tmp, "ask.txt", b"1")]), None, Some(vec![cfp.clone()]));
        let ask = until(5000, || Some(c.state()["ask"].clone()).filter(|x| !x.is_null())).await;
        assert_eq!(ask["count"], 1);
        assert_eq!(ask["names"], json!(["ask.txt"]));
        c.respond(ask["id"].as_str().unwrap(), false);
        assert_eq!(b.settled(no["id"].as_str().unwrap()).await["status"], "declined");
        let yes = b.send(Some(vec![send_file(&tmp, "ask.txt", b"2")]), None, Some(vec![cfp.clone()]));
        let ask = until(5000, || Some(c.state()["ask"].clone()).filter(|x| !x.is_null())).await;
        c.respond(ask["id"].as_str().unwrap(), true);
        assert_eq!(b.settled(yes["id"].as_str().unwrap()).await["status"], "done");
        assert_eq!(std::fs::read_to_string(c.inbox.join("ask.txt")).unwrap(), "2");
        c.stop().await;
    }

    // one session at a time; cancel frees it and drops the half file
    {
        let body = |n: u32| json!({ "info": { "alias": "raw", "fingerprint": "raw-fp", "port": 1, "protocol": "http" }, "files": { "f1": { "id": "f1", "fileName": format!("half{n}.bin"), "size": 10, "fileType": "application/octet-stream" } } });
        let p = a.port();
        let d = Raw::default;
        let (st, p1) = raw(p, "POST", &format!("{API}/prepare-upload"), Some(body(1)), d()).await;
        assert_eq!(st, 200);
        let sid = p1["sessionId"].as_str().unwrap().to_string();
        assert!(p1["files"]["f1"].is_string());
        assert_eq!(raw(p, "POST", &format!("{API}/prepare-upload"), Some(body(2)), d()).await.0, 409);
        assert_eq!(raw_bytes(p, "POST", &format!("{API}/upload?sessionId={sid}&fileId=f1&token=wrong"), Some(b"x".to_vec()), d()).await.0, 403);
        assert_eq!(raw_bytes(p, "POST", &format!("{API}/upload?sessionId={sid}"), Some(b"x".to_vec()), d()).await.0, 400);
        assert_eq!(raw(p, "POST", &format!("{API}/cancel?sessionId={sid}"), None, d()).await.0, 200);
        let (st, p3) = raw(p, "POST", &format!("{API}/prepare-upload"), Some(body(3)), d()).await;
        assert_eq!(st, 200);
        // a wrong checksum is refused and leaves nothing
        let sum = |sha: String| json!({ "info": { "alias": "raw", "fingerprint": "raw-fp" }, "files": { "s": { "id": "s", "fileName": "sum.bin", "size": 3, "fileType": "x", "sha256": sha } } });
        raw(p, "POST", &format!("{API}/cancel?sessionId={}", p3["sessionId"].as_str().unwrap()), None, d()).await;
        let (_, p4) = raw(p, "POST", &format!("{API}/prepare-upload"), Some(sum("00".repeat(32))), d()).await;
        assert_eq!(upload_to(p, &p4, "s", b"abc", "127.0.0.1").await.0, 422);
        assert!(!dir.join("sum.bin").exists());
        raw(p, "POST", &format!("{API}/cancel?sessionId={}", p4["sessionId"].as_str().unwrap()), None, d()).await;
        let right = hex::encode_upper(Sha256::digest(b"abc"));
        let (_, p5) = raw(p, "POST", &format!("{API}/prepare-upload"), Some(sum(right)), d()).await;
        assert_eq!(upload_to(p, &p5, "s", b"abc", "127.0.0.1").await.0, 200);
        assert_eq!(std::fs::read_to_string(dir.join("sum.bin")).unwrap(), "abc");
        assert_eq!(raw(p, "POST", &format!("{API}/prepare-upload"), Some(json!({ "nope": 1 })), d()).await.0, 400);
        assert!(std::fs::read_dir(dir).unwrap().all(|e| !e.unwrap().file_name().to_string_lossy().starts_with("half")));
    }

    // a sender showing a certificate must claim its fingerprint
    {
        let id = tls::make_identity();
        let with = || Raw { id: Some(id.clone()), ..Default::default() };
        let body = json!({ "info": { "alias": "liar", "fingerprint": afp }, "files": { "f": { "id": "f", "fileName": "x.txt", "size": 1, "fileType": "x" } } });
        assert_eq!(raw(a.port(), "POST", &format!("{API}/prepare-upload"), Some(body.clone()), with()).await.0, 403);
        let mut honest = body.clone();
        honest["info"] = json!({ "alias": "honest", "fingerprint": id.fingerprint });
        let (st, ok) = raw(a.port(), "POST", &format!("{API}/prepare-upload"), Some(honest), with()).await;
        assert_eq!(st, 200);
        raw(a.port(), "POST", &format!("{API}/cancel?sessionId={}", ok["sessionId"].as_str().unwrap()), None, with()).await;
        let before = a.devices().len();
        raw(a.port(), "POST", &format!("{API}/register"), Some(json!({ "alias": "liar2", "fingerprint": "AB".repeat(32) })), with()).await;
        assert!(!a.devices().iter().any(|x| x["alias"] == "liar2"));
        assert!(a.devices().len() >= before);
    }

    // a device known by its certificate moves only when that certificate proves it
    {
        let known = || b.device(&afp).unwrap();
        assert_eq!(known()["protocol"], "https");
        let trap = fake(None, "127.0.0.1", 0, Arc::new(|_| Reply::Now(200, Some(json!({}))))).await;
        let claim = json!({ "alias": "Weft a", "fingerprint": afp, "port": trap.port, "protocol": "http" });
        // its fingerprint claimed without its certificate: by register and by a multicast announcement
        assert_eq!(raw(b.port(), "POST", &format!("{API}/register"), Some(claim.clone()), Raw::default()).await.0, 200);
        let mut ann = claim.clone();
        ann["announce"] = json!(true);
        b.on_multicast(ann.to_string().as_bytes(), "127.0.0.1".parse().unwrap());
        tokio::time::sleep(Duration::from_millis(300)).await;
        assert_eq!(known()["port"], a.port());
        assert_eq!(known()["protocol"], "https");
        let t = b.send(None, Some("len pre a".into()), Some(vec![afp.clone()]));
        assert_eq!(b.settled(t["id"].as_str().unwrap()).await["status"], "done");
        assert!(a.items().iter().any(|x| x["text"] == "len pre a"));
        assert!(trap.hits().is_empty(), "{:?}", trap.hits());
        // the same board again on another port (its certificate kept): an announcement from there is checked and moves it
        let e = started(board(&tmp, "g", Spec::new().await)).await;
        let efp = e.fp();
        b.hear(&e, "127.0.0.1");
        e.stop().await;
        let e2 = started(board(&tmp, "g", Spec::new().await)).await;
        assert_eq!(e2.fp(), efp);
        b.hear(&e2, "127.0.0.1");
        let port = e2.port();
        until(5000, || b.device(&efp).filter(|d| d["port"] == port)).await;
        e2.stop().await;
    }

    // a fingerprint written in small letters is the same device, still pinned
    {
        let before = b.devices().len();
        assert_eq!(raw(b.port(), "POST", &format!("{API}/register"), Some(json!({ "alias": "iný", "fingerprint": afp.to_lowercase(), "port": 9, "protocol": "http" })), Raw::default()).await.0, 200);
        tokio::time::sleep(Duration::from_millis(200)).await;
        assert_eq!(b.devices().len(), before);
        let known = b.device(&afp).unwrap();
        assert_eq!(known["protocol"], "https");
        assert_eq!(known["port"], a.port());
    }

    // a device first heard on the local network becomes a default once the tailnet shows it
    {
        let live = Live::new(Some("127.0.0.250"), vec![]);
        let mut s = Spec::new().await;
        s.trusted = only("127.0.0.1");
        s.tailnet = live.f();
        s.probe_port = a.port();
        let h = started(board(&tmp, "h", s)).await;
        h.hear(&a.b, "127.0.0.2");
        let lan = h.device(&afp).unwrap();
        assert_eq!(lan["via"], "lan");
        assert_eq!(lan["default"], false);
        live.set_peers(vec![("127.0.0.1", true)]);
        h.scan().await;
        let now = h.device(&afp).unwrap();
        assert_eq!((now["via"].clone(), now["ip"].clone(), now["default"].clone()), (json!("tailnet"), json!("127.0.0.1"), json!(true)));
        // taken off by hand, it stays off
        h.set_default(&afp, false);
        h.scan().await;
        assert_eq!(h.device(&afp).unwrap()["default"], false);
        h.stop().await;
    }

    // a question to Karchi does not hold back his own devices
    {
        let mut s = Spec::new().await;
        s.trusted = only("127.0.0.1");
        let h = started(board(&tmp, "h2", s)).await;
        let port = h.port();
        let stranger = tokio::spawn(raw(port, "POST", &format!("{API}/prepare-upload"), Some(json!({ "info": { "alias": "Cudzí", "fingerprint": "cudzi" }, "files": { "f": { "id": "f", "fileName": "x.txt", "size": 1, "fileType": "text/x" } } })), Raw { from: Some("127.0.0.2".parse().unwrap()), ..Default::default() }));
        let ask = until(5000, || Some(h.state()["ask"].clone()).filter(|x| !x.is_null())).await;
        assert_eq!(ask["device"]["alias"], "Cudzí");
        b.hear(&h, "127.0.0.1");
        let t = b.send(None, Some("aj tak prejde".into()), Some(vec![h.fp()]));
        assert_eq!(b.settled(t["id"].as_str().unwrap()).await["status"], "done");
        let f = b.send(Some(vec![send_file(&tmp, "aj.txt", b"aj")]), None, Some(vec![h.fp()]));
        assert_eq!(b.settled(f["id"].as_str().unwrap()).await["status"], "done");
        h.respond(ask["id"].as_str().unwrap(), false);
        assert_eq!(stranger.await.unwrap().0, 403);
        h.stop().await;
    }

    // a file gone before it is sent fails that item and nothing else
    {
        let gone = send_file(&tmp, "zmizne.txt", b"x");
        std::fs::remove_file(gone.path.as_ref().unwrap()).unwrap();
        let r = b.send(Some(vec![gone]), None, Some(vec![afp.clone()]));
        assert_eq!(b.settled(r["id"].as_str().unwrap()).await["status"], "failed");
        let t = b.send(None, Some("stále žije".into()), Some(vec![afp.clone()]));
        assert_eq!(b.settled(t["id"].as_str().unwrap()).await["status"], "done");
    }

    // a text from outside the tailnet waits for Prijať too
    {
        let mut s = Spec::new().await;
        s.trusted = nobody();
        let c = started(board(&tmp, "c2", s)).await;
        b.hear(&c, "127.0.0.1");
        let cfp = c.fp();
        let no = b.send(None, Some("cudzí text".into()), Some(vec![cfp.clone()]));
        let ask = until(5000, || Some(c.state()["ask"].clone()).filter(|x| !x.is_null())).await;
        assert_eq!(ask["text"], "cudzí text");
        assert!(c.items().is_empty());
        c.respond(ask["id"].as_str().unwrap(), false);
        assert_eq!(b.settled(no["id"].as_str().unwrap()).await["status"], "declined");
        assert!(c.items().is_empty());
        let yes = b.send(None, Some("prijatý text".into()), Some(vec![cfp.clone()]));
        let ask = until(5000, || Some(c.state()["ask"].clone()).filter(|x| !x.is_null())).await;
        c.respond(ask["id"].as_str().unwrap(), true);
        assert_eq!(b.settled(yes["id"].as_str().unwrap()).await["status"], "done");
        assert_eq!(c.items()[0]["text"], "prijatý text");
        c.stop().await;
    }

    // an announcement on the local network is answered by HTTP register
    {
        let registered: Arc<Mutex<Option<(String, Value)>>> = Arc::default();
        let r2 = registered.clone();
        let srv = fake(None, "127.0.0.1", 0, Arc::new(move |q: FakeReq| {
            *r2.lock().unwrap() = Some((q.path.clone(), q.json()));
            Reply::Now(200, Some(json!({})))
        }))
        .await;
        let ann = json!({ "alias": "Android", "version": "2.0", "fingerprint": "fp-android", "port": srv.port, "protocol": "http", "announce": true });
        a.on_multicast(ann.to_string().as_bytes(), "::ffff:127.0.0.1".parse().unwrap());
        let (path, body) = until(5000, || registered.lock().unwrap().clone()).await;
        assert_eq!(path, format!("{API}/register"));
        assert_eq!(body["fingerprint"], afp);
        assert!(a.devices().iter().any(|d| d["alias"] == "Android" && d["ip"] == "127.0.0.1"));
        let mut me = a.info();
        me["announce"] = json!(true);
        a.on_multicast(me.to_string().as_bytes(), "127.0.0.1".parse().unwrap()); // itself: ignored
        assert!(a.device(&afp).is_none());
    }

    // a nobody-there default device is „offline“ and Retry reaches it once it is back
    {
        let e = started(board(&tmp, "e", Spec::new().await)).await;
        let port = e.port();
        let efp = e.fp();
        raw(port, "POST", &format!("{API}/register"), Some(b.info()), Raw::default()).await;
        b.hear(&e, "127.0.0.1");
        b.set_default(&efp, true);
        e.stop().await;
        let r = b.send(Some(vec![send_file(&tmp, "later.txt", b"later")]), None, Some(vec![efp.clone()]));
        let id = r["id"].as_str().unwrap();
        assert_eq!(b.settled(id).await["status"], "offline");
        let mut s = Spec::new().await;
        s.port = port;
        let e2 = started(board(&tmp, "e", s)).await;
        assert!(b.retry(id));
        assert_eq!(b.settled(id).await["status"], "done");
        assert_eq!(std::fs::read_to_string(e2.inbox.join("later.txt")).unwrap(), "later");
        e2.stop().await;
    }

    // a retry of a half-delivered item reaches only the missing device, and the item ends „done“
    {
        let e = started(board(&tmp, "e3", Spec::new().await)).await;
        let port = e.port();
        let efp = e.fp();
        b.hear(&e, "127.0.0.1");
        e.stop().await;
        let r = b.send(None, Some("čiastočne".into()), Some(vec![efp.clone(), afp.clone()])); // the missing one first
        let id = r["id"].as_str().unwrap();
        assert_eq!(b.settled(id).await["status"], "partial");
        let mut s = Spec::new().await;
        s.port = port;
        let e2 = started(board(&tmp, "e3", s)).await;
        assert!(b.retry(id));
        assert_eq!(b.item(id).unwrap()["total"], "čiastočne".len(), "its bar fills for the one device it goes to");
        let out = b.settled(id).await;
        assert_eq!(out["status"], "done");
        assert_eq!(out["targets"].as_array().unwrap().iter().map(|t| t["status"].clone()).collect::<Vec<_>>(), [json!("done"), json!("done")]);
        assert_eq!(a.items().iter().filter(|x| x["text"] == "čiastočne").count(), 1);
        assert_eq!(e2.items().iter().filter(|x| x["text"] == "čiastočne").count(), 1);
        assert!(!b.retry(id));
        e2.stop().await;
    }

    // the board survives a restart; an unfinished send says „stopped“
    {
        let before = a.items().len();
        a.stop().await;
        let mut saved = a.saved();
        saved["items"][0]["status"] = json!("sending");
        std::fs::write(&a.state_path, saved.to_string()).unwrap();
        let a2 = started(board(&tmp, "a", Spec::new().await)).await;
        assert_eq!(a2.items().len(), before);
        assert_eq!(a2.items()[0]["status"], "stopped");
        let first = a2.items()[0]["id"].as_str().unwrap().to_string();
        assert_eq!(a2.remove(&first).map(|x| x.status), Some("stopped".to_string()));
        assert_eq!(a2.items().len(), before - 1);
        a2.stop().await;
    }
    b.stop().await;
    let _ = std::fs::remove_dir_all(&tmp);
}

/// A LocalSend 1.19 device as the app answers (mutual TLS): a client without a certificate, or claiming another
/// fingerprint, gets nothing.
#[derive(Default)]
struct Phone {
    got: Mutex<std::collections::HashMap<String, Vec<u8>>>,
    prepared: Mutex<Option<Value>>,
}
fn phone_handler(p: Arc<Phone>) -> Handler {
    Arc::new(move |q: FakeReq| {
        let Some(client) = q.client.clone() else { return http_ok(401) };
        if q.path.ends_with("/register") || q.path.ends_with("/prepare-upload") {
            let b = q.json();
            let claimed = b["info"]["fingerprint"].as_str().or(b["fingerprint"].as_str()).unwrap_or("").to_string();
            if claimed != client {
                return http_ok(403);
            }
        }
        if q.path == format!("{API}/register") {
            return Reply::Now(200, Some(json!({ "alias": "iPhone", "version": "2.0", "deviceModel": "iPhone", "deviceType": "mobile", "fingerprint": "CERTHASH", "download": false })));
        }
        if q.path == format!("{API}/prepare-upload") {
            let b = q.json();
            *p.prepared.lock().unwrap() = Some(b.clone());
            let files: Vec<Value> = b["files"].as_object().unwrap().values().cloned().collect();
            if files.len() == 1 && files[0]["fileType"] == "text/plain" {
                p.got.lock().unwrap().insert("text".into(), files[0]["preview"].as_str().unwrap_or("").as_bytes().to_vec());
                return http_ok(204);
            }
            let tokens: serde_json::Map<String, Value> = files.iter().map(|f| (f["id"].as_str().unwrap().to_string(), json!(format!("t-{}", f["id"].as_str().unwrap())))).collect();
            return Reply::Now(200, Some(json!({ "sessionId": "S", "files": tokens })));
        }
        if q.path == format!("{API}/upload") {
            let prepared = p.prepared.lock().unwrap().clone().unwrap();
            let f = &prepared["files"][q.query["fileId"].as_str()];
            if q.query.get("token").map(String::as_str) != Some(&format!("t-{}", f["id"].as_str().unwrap())) {
                return http_ok(403);
            }
            p.got.lock().unwrap().insert(f["fileName"].as_str().unwrap().to_string(), q.body.clone());
            return http_ok(200);
        }
        http_ok(404)
    })
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn sends_to_a_localsend_1_19_device_showing_its_certificate_and_pinning_the_devices() {
    let tmp = tmpdir("ls119");
    let phone_id = tls::make_identity();
    let p = Arc::new(Phone::default());
    let srv = fake(Some(&phone_id), "127.0.0.1", 0, phone_handler(p.clone())).await;
    let port = srv.port;
    let mut s = Spec::new().await;
    s.tailnet = tailnet(Some("127.0.0.250"), vec![("127.0.0.1", true)]);
    s.probe_port = port;
    let d = started(board(&tmp, "d", s)).await;
    d.scan().await;
    let phone = d.devices().into_iter().find(|x| x["alias"] == "iPhone").expect("found");
    assert_eq!(phone["protocol"], "https");
    assert_eq!(phone["deviceType"], "mobile");
    assert_eq!(phone["fingerprint"], phone_id.fingerprint, "known by its certificate, not by what it says");
    let data: Vec<u8> = (0..200_000).map(|_| rand::random::<u8>()).collect();
    let r = d.send(Some(vec![send_file(&tmp, "foto.jpg", &data)]), None, None);
    assert_eq!(d.settled(r["id"].as_str().unwrap()).await["status"], "done");
    assert_eq!(p.got.lock().unwrap()["foto.jpg"], data);
    let prepared = p.prepared.lock().unwrap().clone().unwrap();
    assert_eq!(prepared["info"]["protocol"], "https");
    assert_eq!(prepared["info"]["fingerprint"], d.fp());
    let t = d.send(None, Some("ahoj mobil".into()), None);
    assert_eq!(d.settled(t["id"].as_str().unwrap()).await["status"], "done");
    assert_eq!(p.got.lock().unwrap()["text"], b"ahoj mobil");
    srv.stop();
    drop(srv);
    // Someone else at its address (another certificate): not even the file names go there.
    let other = fake(Some(&tls::make_identity()), "127.0.0.1", port, phone_handler(p.clone())).await;
    let x = d.send(None, Some("tajné".into()), None);
    let out = d.settled(x["id"].as_str().unwrap()).await;
    assert_eq!(out["status"], "failed");
    assert_eq!(out["targets"][0]["note"], "another certificate");
    assert!(other.hits().is_empty());
    assert_ne!(p.got.lock().unwrap()["text"], "tajné".as_bytes());
    d.stop().await;
}

/// prepare-upload requests a device holds: its user has not decided yet (or not closed the text).
struct HeldReq {
    body: Value,
    answer: Option<tokio::sync::oneshot::Sender<(u16, Option<Value>)>>,
    closed: tokio_util::sync::CancellationToken,
    upload: bool,
}
type HeldList = Arc<Mutex<Vec<HeldReq>>>;
fn answer(held: &HeldList, n: usize, code: u16, body: Option<Value>) {
    let tx = held.lock().unwrap()[n].answer.take().unwrap();
    let _ = tx.send((code, body));
}
fn accept_files(held: &HeldList, n: usize, session: &str) {
    let first = held.lock().unwrap()[n].body["files"].as_object().unwrap().keys().next().unwrap().clone();
    answer(held, n, 200, Some(json!({ "sessionId": session, "files": { first: "tok" } })));
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_device_that_asks_its_user_is_waited_for_and_delete_or_quitting_stops_the_wait() {
    let tmp = tmpdir("slow");
    let held: HeldList = Arc::default();
    let h2 = held.clone();
    let srv = fake(Some(&tls::make_identity()), "127.0.0.1", 0, Arc::new(move |q: FakeReq| {
        if q.path.ends_with("/register") {
            return Reply::Now(200, Some(json!({ "alias": "Pomalý", "version": "2.1", "deviceModel": "iPhone", "deviceType": "mobile", "fingerprint": "x", "download": false })));
        }
        if q.path.ends_with("/prepare-upload") {
            let (tx, rx) = tokio::sync::oneshot::channel();
            h2.lock().unwrap().push(HeldReq { body: q.json(), answer: Some(tx), closed: q.closed.clone(), upload: false });
            return Reply::Later(rx);
        }
        if q.path.ends_with("/upload") {
            return http_ok(200);
        }
        http_ok(404)
    }))
    .await;
    let mk = |tailed: bool| {
        let tmp = tmp.clone();
        let port = srv.port;
        async move {
            let mut s = Spec::new().await;
            if tailed {
                s.tailnet = tailnet(Some("127.0.0.250"), vec![("127.0.0.1", true)]);
                s.probe_port = port;
            }
            started(board(&tmp, "slow", s)).await
        }
    };
    let s = mk(true).await;
    s.scan().await;
    let n = || held.lock().unwrap().len();
    let target = |s: &Peer, id: &str| s.item(id).unwrap()["targets"][0]["status"].clone();
    // A text: the device shows it at once and answers once it is closed there.
    let t = s.send(None, Some("ahoj".into()), None);
    let tid = t["id"].as_str().unwrap().to_string();
    until(5000, || (n() == 1 && target(&s, &tid) == "waiting").then_some(())).await;
    assert_eq!(s.item(&tid).unwrap()["status"], "sending");
    answer(&held, 0, 204, None);
    assert_eq!(s.settled(&tid).await["status"], "done");
    // Files: they wait for Accept, then flow.
    let f = s.send(Some(vec![send_file(&tmp, "a.bin", b"abc")]), None, None);
    let fid = f["id"].as_str().unwrap().to_string();
    until(5000, || (n() == 2 && target(&s, &fid) == "waiting").then_some(())).await;
    accept_files(&held, 1, "S");
    assert_eq!(s.settled(&fid).await["status"], "done");
    // Delete while it waits: the item goes and the device's request is dropped; the page hears no outcome of it.
    let g = s.send(None, Some("zabudnuté".into()), None);
    let gid = g["id"].as_str().unwrap().to_string();
    until(5000, || (n() == 3 && target(&s, &gid) == "waiting").then_some(())).await;
    let from = s.events().len();
    assert!(s.remove(&gid).is_some());
    assert!(s.item(&gid).is_none());
    until(5000, || held.lock().unwrap()[2].closed.is_cancelled().then_some(())).await;
    let h = s.send(None, Some("ďalší".into()), None); // its outcome comes after the deleted one's would have
    let hid = h["id"].as_str().unwrap().to_string();
    until(5000, || (n() == 4).then_some(())).await;
    answer(&held, 3, 204, None);
    s.settled(&hid).await;
    let sent: Vec<Value> = s.events()[from..].iter().filter(|e| e["type"] == "sent").map(|e| e["item"]["id"].clone()).collect();
    assert_eq!(sent, [json!(hid)]);
    // Quitting the app drops a wait too, and the next start says the item and its device were cut off.
    let q = s.send(None, Some("pri zatvorení".into()), None);
    let qid = q["id"].as_str().unwrap().to_string();
    until(5000, || (n() == 5 && target(&s, &qid) == "waiting").then_some(())).await;
    s.stop().await;
    until(5000, || held.lock().unwrap()[4].closed.is_cancelled().then_some(())).await;
    let again = mk(false).await;
    assert_eq!(again.item(&qid).unwrap()["status"], "stopped");
    assert_eq!(again.item(&qid).unwrap()["targets"].as_array().unwrap().iter().map(|x| x["status"].clone()).collect::<Vec<_>>(), [json!("stopped")]);
    again.stop().await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn with_two_devices_the_page_hears_the_one_that_answered_and_quitting_mid_upload_tells_each() {
    let tmp = tmpdir("twoph");
    let port = free_port().await;
    struct Ph {
        held: HeldList,
        trickle: Arc<AtomicBool>,
        fake: Fake,
    }
    let mut phones = vec![];
    for (n, host) in ["127.0.0.1", "127.0.0.2"].into_iter().enumerate() {
        let held: HeldList = Arc::default();
        let trickle = Arc::new(AtomicBool::new(false));
        let (h2, t2) = (held.clone(), trickle.clone());
        let fake = fake(Some(&tls::make_identity()), host, port, Arc::new(move |q: FakeReq| {
            if q.path.ends_with("/upload") {
                h2.lock().unwrap().push(HeldReq { body: Value::Null, answer: None, closed: q.closed.clone(), upload: true });
                return Reply::Never; // takes the bytes, never says done
            }
            if q.path.ends_with("/cancel") && t2.load(Ordering::SeqCst) {
                return Reply::Trickle; // answers, never ends
            }
            if q.path.ends_with("/register") {
                return Reply::Now(200, Some(json!({ "alias": format!("Mobil {n}"), "version": "2.1", "deviceModel": "x", "deviceType": "mobile", "fingerprint": "x", "download": false })));
            }
            if q.path.ends_with("/prepare-upload") {
                let (tx, rx) = tokio::sync::oneshot::channel();
                h2.lock().unwrap().push(HeldReq { body: q.json(), answer: Some(tx), closed: q.closed.clone(), upload: false });
                return Reply::Later(rx);
            }
            http_ok(200)
        }))
        .await;
        phones.push(Ph { held, trickle, fake });
    }
    let mut s = Spec::new().await;
    s.tailnet = tailnet(Some("127.0.0.250"), vec![("127.0.0.1", true), ("127.0.0.2", true)]);
    s.probe_port = port;
    let w = started(board(&tmp, "two", s)).await;
    w.scan().await;
    assert_eq!(w.devices().iter().filter(|d| d["default"] == true).count(), 2);
    let t = w.send(None, Some("obom".into()), None);
    let tid = t["id"].as_str().unwrap().to_string();
    until(5000, || phones.iter().all(|x| x.held.lock().unwrap().len() == 1).then_some(())).await;
    answer(&phones[0].held, 0, 204, None);
    let told = until(5000, || {
        w.events().into_iter().find(|e| {
            e["type"] == "state"
                && e["state"]["items"].as_array().unwrap().iter().find(|i| i["id"] == tid.as_str()).is_some_and(|i| {
                    let mut st: Vec<String> = i["targets"].as_array().unwrap().iter().map(|x| x["status"].as_str().unwrap().to_string()).collect();
                    st.sort();
                    st == ["done", "waiting"]
                })
        })
    })
    .await;
    assert_eq!(told["state"]["items"].as_array().unwrap().iter().find(|i| i["id"] == tid.as_str()).unwrap()["status"], "sending");
    answer(&phones[1].held, 0, 204, None);
    assert_eq!(w.settled(&tid).await["status"], "done");
    // A file both accept; while its bytes go, the app quits: by the time stop() is done each device heard /cancel.
    let big: Vec<u8> = (0..300_000).map(|_| rand::random::<u8>()).collect();
    let f = w.send(Some(vec![send_file(&tmp, "velky.bin", &big)]), None, None);
    let fid = f["id"].as_str().unwrap().to_string();
    until(5000, || phones.iter().all(|x| x.held.lock().unwrap().len() == 2).then_some(())).await;
    for (n, x) in phones.iter().enumerate() {
        accept_files(&x.held, 1, &format!("S{n}"));
    }
    until(5000, || {
        (phones.iter().all(|x| x.held.lock().unwrap().iter().any(|h| h.upload)) && w.item(&fid).unwrap()["targets"].as_array().unwrap().iter().all(|x| x["status"] == "sending")).then_some(())
    })
    .await;
    // One answers /cancel a byte at a time and never ends it: quitting still ends within the time the shell waits.
    phones[0].trickle.store(true, Ordering::SeqCst);
    let started_at = Instant::now();
    tokio::time::timeout(STOP + Duration::from_secs(2), w.stop()).await.expect("stop() hung");
    assert!(started_at.elapsed() < STOP, "stop() took {:?}, the shell waits {:?}", started_at.elapsed(), STOP);
    let cancels: Vec<Vec<String>> = phones.iter().map(|x| x.fake.hits().into_iter().filter(|h| h.contains("/cancel")).collect()).collect();
    assert_eq!(cancels, [vec![format!("{API}/cancel?sessionId=S0")], vec![format!("{API}/cancel?sessionId=S1")]]);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_device_that_never_finishes_tls_is_unreachable_within_seconds() {
    let tmp = tmpdir("mute");
    let fast = fake(Some(&tls::make_identity()), "127.0.0.1", 0, Arc::new(|_| Reply::Now(200, Some(register_answer("Tichý"))))).await;
    let port = fast.port;
    let mk = |tailed: bool| {
        let tmp = tmp.clone();
        async move {
            let mut s = Spec::new().await;
            if tailed {
                s.tailnet = tailnet(Some("127.0.0.250"), vec![("127.0.0.1", true)]);
                s.probe_port = port;
            }
            started(board(&tmp, "mute", s)).await
        }
    };
    let m = mk(true).await;
    m.scan().await;
    fast.stop();
    drop(fast);
    tokio::time::sleep(Duration::from_millis(100)).await;
    // takes the connection, never answers the handshake
    let mute = TcpListener::bind(("127.0.0.1", port)).await.unwrap();
    let socks = Arc::new(Mutex::new(vec![]));
    let s2 = socks.clone();
    let acc = tokio::spawn(async move {
        while let Ok((c, _)) = mute.accept().await {
            s2.lock().unwrap().push(c);
        }
    });
    let started_at = Instant::now();
    let x = m.send(None, Some("haló".into()), None);
    let xid = x["id"].as_str().unwrap().to_string();
    until(5000, || (!socks.lock().unwrap().is_empty()).then_some(())).await;
    assert_eq!(m.item(&xid).unwrap()["targets"][0]["status"], "connecting", "not „posiela sa 0 %“ while nothing flows");
    let out = until(9000, || m.item(&xid).filter(|it| it["status"] != "sending")).await;
    assert_eq!(out["status"], "offline");
    assert!(started_at.elapsed() < Duration::from_secs(8), "{:?}", started_at.elapsed());
    // Quitting while it is still reaching the device: after a restart item and device say „stopped“.
    let y = m.send(None, Some("ešte raz".into()), None);
    let yid = y["id"].as_str().unwrap().to_string();
    until(5000, || (socks.lock().unwrap().len() == 2).then_some(())).await;
    assert_eq!(m.item(&yid).unwrap()["targets"][0]["status"], "connecting");
    m.stop().await;
    let m2 = mk(false).await;
    let it = m2.item(&yid).unwrap();
    assert_eq!((it["status"].clone(), it["targets"][0]["status"].clone()), (json!("stopped"), json!("stopped")));
    m2.stop().await;
    acc.abort();
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn an_earlier_state_with_one_certificate_under_two_spellings_loads_as_one_record() {
    let tmp = tmpdir("old");
    let up = "AB".repeat(32);
    let dev = |fp: &str, on: bool, seen: u64| json!({ "fingerprint": fp, "alias": "starý", "ip": "127.0.0.9", "port": 9, "protocol": "https", "via": "tailnet", "seen": seen, "default": on });
    let low = up.to_lowercase();
    std::fs::write(tmp.join("old.json"), json!({ "lan": false, "items": [], "devices": { low.clone(): dev(&low, false, 1), up.clone(): dev(&up, true, 2) } }).to_string()).unwrap();
    let o = started(board(&tmp, "old", Spec::new().await)).await;
    let all: Vec<_> = o.devices().into_iter().filter(|x| x["fingerprint"].as_str().unwrap().to_uppercase() == up).map(|x| (x["fingerprint"].clone(), x["default"].clone(), x["chosen"].clone())).collect();
    assert_eq!(all, [(json!(up), json!(false), json!(true))]);
    o.set_default(&low, true);
    assert_eq!(o.device(&up).unwrap()["default"], true);
    o.stop().await;
    // Of an HTTPS and a newer HTTP spelling, the HTTPS one stays: it keeps the certificate pinned.
    let mut http = dev(&up, true, 2);
    http["protocol"] = json!("http");
    http["port"] = json!(7);
    std::fs::write(tmp.join("old2.json"), json!({ "lan": false, "items": [], "devices": { low.clone(): dev(&low, true, 1), up.clone(): http } }).to_string()).unwrap();
    let o2 = started(board(&tmp, "old2", Spec::new().await)).await;
    let one: Vec<_> = o2.devices().into_iter().filter(|x| x["fingerprint"].as_str().unwrap().to_uppercase() == up).map(|x| (x["protocol"].clone(), x["port"].clone())).collect();
    assert_eq!(one, [(json!("https"), json!(9))]);
    o2.stop().await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn the_next_free_port_when_its_own_is_taken() {
    let tmp = tmpdir("port");
    let blocker = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let port = blocker.local_addr().unwrap().port();
    let mut s = Spec::new().await;
    s.port = port;
    let f = started(board(&tmp, "f", s)).await;
    assert_eq!(f.port(), port + 1);
    assert_eq!(f.info()["port"], port + 1);
    assert_eq!(f.state()["me"]["listening"], true);
    f.stop().await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn only_the_tailnet_over_the_tailscale_address_gets_in_without_asking() {
    // 127.0.0.1 stands in for this machine's Tailscale address and 127.0.0.3 for its local network's; tailnet() lists
    // 127.0.0.5. A local device may hold an address of Tailscale's range, like 127.0.0.5 coming in over 127.0.0.3.
    let tmp = tmpdir("z");
    let mut s = Spec::new().await;
    s.hosts = vec!["127.0.0.3".into()];
    s.trusted = None;
    s.tailnet = tailnet(Some("127.0.0.1"), vec![("127.0.0.5", false)]);
    let z = started(board(&tmp, "z", s)).await;
    let port = z.port();
    let text = |t: &str, fp: &str| json!({ "info": { "alias": fp, "fingerprint": fp }, "files": { "f": { "id": "f", "fileName": "t.txt", "size": t.len(), "fileType": "text/plain", "preview": t } } });
    let to = |host: &str, from: &str, p: &str, body: Value, id: Option<Identity>| {
        let r = Raw { host: Some(host.into()), from: Some(from.parse().unwrap()), id };
        let p = format!("{API}/{p}");
        async move { raw(port, "POST", &p, Some(body), r).await }
    };
    let waits = |host: &'static str, from: &'static str, body: Value, id: Option<Identity>| {
        let r = tokio::spawn(to(host, from, "prepare-upload", body, id));
        let z = &z;
        async move {
            let ask = until(5000, || Some(z.state()["ask"].clone()).filter(|x| !x.is_null())).await;
            z.respond(ask["id"].as_str().unwrap(), false);
            assert_eq!(r.await.unwrap().0, 403);
        }
    };
    assert_eq!(to("127.0.0.1", "127.0.0.5", "prepare-upload", text("môj", "fp-moj"), None).await.0, 204);
    assert_eq!(z.items()[0]["text"], "môj");
    waits("127.0.0.3", "127.0.0.5", text("zvonka", "fp-cez-lan"), None).await;
    waits("127.0.0.1", "127.0.0.6", text("zvonka", "fp-neznamy"), None).await;
    assert_eq!(z.items().len(), 1);
    to("127.0.0.3", "127.0.0.5", "register", json!({ "alias": "lan", "fingerprint": "fp-lan", "port": 1, "protocol": "http" }), None).await;
    z.on_multicast(json!({ "alias": "mc", "fingerprint": "fp-mc", "port": 1, "protocol": "http", "announce": false }).to_string().as_bytes(), "127.0.0.5".parse().unwrap());
    to("127.0.0.1", "127.0.0.5", "register", json!({ "alias": "ts", "fingerprint": "fp-ts", "port": 1, "protocol": "http" }), None).await;
    let by = |fp: &str| z.device(fp).map(|d| (d["via"].as_str().unwrap().to_string(), d["default"].as_bool().unwrap()));
    let l = |v: &str, d: bool| Some((v.to_string(), d));
    assert_eq!([by("fp-lan"), by("fp-mc"), by("fp-ts"), by("fp-moj")], [l("lan", false), l("lan", false), l("tailnet", true), l("tailnet", true)]);
    // fp-ts has no certificate (HTTP): a claim of its name from the local network does not move it there.
    to("127.0.0.3", "127.0.0.9", "register", json!({ "alias": "podvrh", "fingerprint": "fp-ts", "port": 2, "protocol": "http" }), None).await;
    z.on_multicast(json!({ "alias": "podvrh", "fingerprint": "fp-ts", "port": 2, "protocol": "http", "announce": false }).to_string().as_bytes(), "127.0.0.9".parse().unwrap());
    let ts = z.device("fp-ts").unwrap();
    assert_eq!((ts["ip"].clone(), ts["port"].clone(), ts["alias"].clone(), ts["default"].clone()), (json!("127.0.0.5"), json!(1), json!("ts"), json!(true)));
    // His phone, seen on the tailnet with its certificate, sends at home over the local network (its own address there).
    let phone = tls::make_identity();
    let pfp = phone.fingerprint.clone();
    to("127.0.0.1", "127.0.0.5", "register", json!({ "alias": "iPhone", "fingerprint": pfp, "port": 1, "protocol": "https" }), Some(phone.clone())).await;
    assert_eq!(to("127.0.0.3", "127.0.0.7", "prepare-upload", text("z domu", &pfp), Some(phone.clone())).await.0, 204);
    assert!(z.items().iter().any(|x| x["text"] == "z domu"));
    // Naming its fingerprint without its certificate is not enough; a stranger's own certificate is not either.
    waits("127.0.0.3", "127.0.0.7", text("podvrh", &pfp), None).await;
    let stranger = tls::make_identity();
    waits("127.0.0.3", "127.0.0.8", text("cudzí", &stranger.fingerprint.clone()), Some(stranger)).await;
    assert_eq!(z.items().iter().filter(|x| x["text"] == "podvrh" || x["text"] == "cudzí").count(), 0);
    z.stop().await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_tailnet_default_saved_by_an_earlier_build_waits_for_a_scan() {
    let tmp = tmpdir("legacy");
    std::fs::write(
        tmp.join("legacy.json"),
        json!({ "items": [], "devices": {
            "leg-a": { "fingerprint": "leg-a", "alias": "a", "ip": "100.90.0.5", "port": 1, "protocol": "http", "via": "tailnet", "default": true, "chosen": false },
            "leg-b": { "fingerprint": "leg-b", "alias": "b", "ip": "192.168.1.5", "port": 1, "protocol": "http", "via": "lan", "default": true, "chosen": true } } })
        .to_string(),
    )
    .unwrap();
    let l = board(&tmp, "legacy", Spec::new().await);
    let mut got: Vec<_> = l.devices().into_iter().map(|d| (d["fingerprint"].as_str().unwrap().to_string(), d["default"].as_bool().unwrap())).collect();
    got.sort();
    assert_eq!(got, [("leg-a".to_string(), false), ("leg-b".to_string(), true)]);
    l.stop().await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn without_tailscale_its_peers_are_not_probed() {
    let tmp = tmpdir("probe");
    let hits = Arc::new(AtomicUsize::new(0));
    let own = Arc::new(AtomicU16::new(0));
    let (h2, o2) = (hits.clone(), own.clone());
    let phone = fake(None, "127.0.0.5", 0, Arc::new(move |_| {
        h2.fetch_add(1, Ordering::SeqCst);
        Reply::Now(200, Some(json!({ "alias": "mobil", "fingerprint": "fp-probe", "port": o2.load(Ordering::SeqCst), "protocol": "http" })))
    }))
    .await;
    own.store(phone.port, Ordering::SeqCst);
    for (name, me) in [("p-off", None), ("p-on", Some("127.0.0.1"))] {
        let mut s = Spec::new().await;
        s.probe_port = phone.port;
        s.tailnet = tailnet(me, vec![("127.0.0.5", true)]);
        let k = started(board(&tmp, name, s)).await;
        if me.is_none() {
            assert_eq!(hits.load(Ordering::SeqCst), 0);
            assert!(k.devices().is_empty());
        } else {
            assert!(hits.load(Ordering::SeqCst) > 0);
            let d: Vec<_> = k.devices().into_iter().map(|d| (d["fingerprint"].clone(), d["via"].clone(), d["default"].clone())).collect();
            assert_eq!(d, [(json!("fp-probe"), json!("tailnet"), json!(true))]);
        }
        k.stop().await;
    }
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_connection_kept_open_over_an_address_the_board_left_is_refused_not_asked_about() {
    let tmp = tmpdir("k");
    let live = Live::new(Some("127.0.0.20"), vec![]);
    let mut s = Spec::new().await;
    s.trusted = only("127.0.0.9");
    s.tailnet = live.f();
    let k = started(board(&tmp, "k", s)).await;
    let body = json!({ "info": { "alias": "Cudzí", "fingerprint": "cudzi-k" }, "files": { "f": { "id": "f", "fileName": "x.txt", "size": 1, "fileType": "text/x" } } }).to_string();
    let mut conn = tls_to("127.0.0.20", k.port()).await;
    let mut req = request_bytes("POST", &format!("{API}/prepare-upload"), "127.0.0.20", k.port(), body.len(), "");
    req.extend_from_slice(body.as_bytes());
    conn.write_all(&req).await.unwrap();
    let ask = until(5000, || Some(k.state()["ask"].clone()).filter(|x| !x.is_null())).await;
    live.set_self(Some("127.0.0.21"));
    k.scan().await; // its Tailscale address moved: the old listener closes, this connection stays open
    k.respond(ask["id"].as_str().unwrap(), false);
    assert_eq!(read_answer(&mut conn).await.0, 403);
    conn.write_all(&req).await.unwrap();
    let (st, data) = read_answer(&mut conn).await;
    assert_eq!((st, data["message"].clone(), k.state()["ask"].clone()), (403, json!("Not listening here"), Value::Null));
    k.stop().await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn every_certificate_it_makes_is_one_tls_takes() {
    for _ in 0..8 {
        let id = tls::make_identity();
        assert!(tls::usable(&id));
        assert_eq!(tls::identity_hash(&id).as_deref(), Some(id.fingerprint.as_str()));
    }
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_certificate_tls_refuses_saved_by_an_earlier_build_is_replaced() {
    let tmp = tmpdir("bad");
    let good = board(&tmp, "bad0", Spec::new().await);
    good.stop().await;
    let saved = good.saved();
    let pem = saved["tls"]["cert"].as_str().unwrap();
    let b64: String = pem.lines().filter(|l| !l.starts_with("-----")).collect();
    // a broken certificate: its DER cut short
    let cut = &b64[..b64.len() / 2];
    let bad = json!({ "cert": format!("-----BEGIN CERTIFICATE-----\n{cut}\n-----END CERTIFICATE-----\n"), "key": saved["tls"]["key"], "fingerprint": "OLD" });
    assert!(!tls::usable(&serde_json::from_value(bad.clone()).unwrap()));
    std::fs::write(tmp.join("bad.json"), json!({ "tls": bad, "fingerprint": "OLD", "items": [], "devices": {} }).to_string()).unwrap();
    let b2 = started(board(&tmp, "bad", Spec::new().await)).await;
    assert_ne!(b2.info()["fingerprint"], "OLD");
    assert_eq!(b2.state()["me"]["listening"], true);
    assert_eq!(raw(b2.port(), "GET", &format!("{API}/info"), None, Raw::default()).await.0, 200);
    b2.stop().await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_request_whose_body_comes_after_the_board_left_its_address_is_refused() {
    let tmp = tmpdir("k2");
    let live = Live::new(Some("127.0.0.30"), vec![]);
    let mut s = Spec::new().await;
    s.trusted = only("127.0.0.9");
    s.tailnet = live.f();
    let k = started(board(&tmp, "k2", s)).await;
    let body = json!({ "info": { "alias": "Cudzí", "fingerprint": "cudzi-k2" }, "files": { "f": { "id": "f", "fileName": "x.txt", "size": 1, "fileType": "text/x" } } }).to_string();
    let mut conn = tls_to("127.0.0.30", k.port()).await;
    conn.write_all(&request_bytes("POST", &format!("{API}/prepare-upload"), "127.0.0.30", k.port(), body.len(), "Expect: 100-continue\r\n")).await.unwrap();
    let head = read_head(&mut conn).await;
    assert!(head.starts_with("HTTP/1.1 100"), "{head}"); // the board took the headers: the request is in its hands
    live.set_self(Some("127.0.0.31"));
    k.scan().await;
    conn.write_all(body.as_bytes()).await.unwrap();
    let (st, data) = read_answer(&mut conn).await;
    assert_eq!((st, data["message"].clone(), k.state()["ask"].clone()), (403, json!("Not listening here"), Value::Null));
    k.stop().await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_transfer_over_an_address_the_board_left_ends() {
    let tmp = tmpdir("k3");
    let (k, live, _) = lone(&tmp, "k3", "127.0.0.40").await;
    let at = || Raw { host: Some("127.0.0.40".into()), ..Default::default() };
    let (st, prep) = raw(k.port(), "POST", &format!("{API}/prepare-upload"), Some(two_files("fp-k3")), at()).await;
    assert_eq!(st, 200);
    assert_eq!(upload_to(k.port(), &prep, "a", b"a", "127.0.0.40").await.0, 200);
    live.set_self(Some("127.0.0.41"));
    k.scan().await;
    assert_eq!(inbound(&k, "a.txt").unwrap()["status"], "partial");
    assert_eq!(raw(k.port(), "POST", &format!("{API}/prepare-upload"), Some(two_files("fp-k3b")), Raw::default()).await.0, 200);
    k.stop().await;
}

/// Starts an upload of `a` with Content-Length 2 over `host` and sends its first byte.
async fn half_upload(k: &Peer, prep: &Value, host: &str) -> Box<dyn Io> {
    let mut conn = tls_to(host, k.port()).await;
    let q = format!("{API}/upload?sessionId={}&fileId=a&token={}", prep["sessionId"].as_str().unwrap(), prep["files"]["a"].as_str().unwrap());
    let mut req = request_bytes("POST", &q, host, k.port(), 2, "");
    req.push(b'a');
    conn.write_all(&req).await.unwrap();
    conn.flush().await.unwrap();
    conn
}
fn sized(fp: &str) -> Value {
    let mut v = two_files(fp);
    v["files"]["a"]["size"] = json!(2);
    v
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_transfer_over_a_left_address_that_its_sender_breaks_off_ends_too() {
    let tmp = tmpdir("k4");
    let (k, live, _) = lone(&tmp, "k4", "127.0.0.44").await;
    let (st, prep) = raw(k.port(), "POST", &format!("{API}/prepare-upload"), Some(sized("fp-k4")), Raw { host: Some("127.0.0.44".into()), ..Default::default() }).await;
    assert_eq!(st, 200);
    let up = half_upload(&k, &prep, "127.0.0.44").await;
    until(5000, || inbound(&k, "a.txt").filter(|x| x["got"] == 1)).await;
    live.set_self(Some("127.0.0.45"));
    k.scan().await;
    assert_eq!(inbound(&k, "a.txt").unwrap()["status"], "receiving", "its byte came: it may still finish");
    drop(up); // the sender gives up, and can no longer reach the board to cancel
    let it = until(5000, || inbound(&k, "a.txt").filter(|x| x["status"] != "receiving")).await;
    assert_eq!(it["status"], "stopped");
    assert_eq!(raw(k.port(), "POST", &format!("{API}/prepare-upload"), Some(sized("fp-k4b")), Raw::default()).await.0, 200);
    k.stop().await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn an_upload_whose_sender_left_while_the_board_named_its_file_ends() {
    let tmp = tmpdir("k5");
    let (k, live, disk) = lone(&tmp, "k5", "127.0.0.46").await;
    let (st, prep) = raw(k.port(), "POST", &format!("{API}/prepare-upload"), Some(sized("fp-k5")), Raw { host: Some("127.0.0.46".into()), ..Default::default() }).await;
    assert_eq!(st, 200);
    // Hold the board while it makes a.txt, the way a slow disk would.
    let mut h = disk.hold("claim-close", "a.txt");
    let up = half_upload(&k, &prep, "127.0.0.46").await;
    (&mut h.inside).await.unwrap();
    drop(up);
    raw(k.port(), "GET", &format!("{API}/info"), None, Raw::default()).await; // a whole new TLS connection: the board has seen the first one close
    h.release();
    let id = until(5000, || inbound(&k, "a.txt")).await["id"].as_str().unwrap().to_string();
    live.set_self(Some("127.0.0.47"));
    k.scan().await;
    until(5000, || k.item(&id).filter(|x| x["status"] == "stopped")).await; // once its leftovers are gone
    assert_eq!(raw(k.port(), "POST", &format!("{API}/prepare-upload"), Some(sized("fp-k5b")), Raw::default()).await.0, 200);
    until(5000, || k.left().is_empty().then_some(())).await; // nothing half left behind
    k.stop().await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn an_upload_whose_sender_left_while_its_file_was_opening_leaves_nothing() {
    let tmp = tmpdir("k6");
    let (k, _, disk) = lone(&tmp, "k6", "127.0.0.250").await;
    let one = json!({ "info": { "alias": "mobil", "fingerprint": "fp-k6" }, "files": { "a": { "id": "a", "fileName": "a.txt", "size": 2, "fileType": "text/x" } } });
    let (st, prep) = raw(k.port(), "POST", &format!("{API}/prepare-upload"), Some(one), Raw::default()).await;
    assert_eq!(st, 200);
    let mut h = disk.hold("part-open", "a.txt");
    let up = half_upload(&k, &prep, "127.0.0.1").await;
    (&mut h.inside).await.unwrap();
    drop(up);
    raw(k.port(), "GET", &format!("{API}/info"), None, Raw::default()).await;
    h.release();
    until(5000, || k.left().is_empty().then_some(())).await;
    k.stop().await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn while_a_whole_file_gets_its_name_its_session_goes_on() {
    let tmp = tmpdir("k7");
    let (k, live, disk) = lone(&tmp, "k7", "127.0.0.48").await;
    let one = json!({ "info": { "alias": "mobil", "fingerprint": "fp-k7" }, "files": { "a": { "id": "a", "fileName": "a.txt", "size": 1, "fileType": "text/x" } } });
    let (st, prep) = raw(k.port(), "POST", &format!("{API}/prepare-upload"), Some(one), Raw { host: Some("127.0.0.48".into()), ..Default::default() }).await;
    assert_eq!(st, 200);
    let other = json!({ "info": { "alias": "mobil", "fingerprint": "fp-k7b" }, "files": { "c": { "id": "c", "fileName": "c.txt", "size": 1, "fileType": "text/x" } } });
    let mut h = disk.hold("rename", "a.txt");
    let port = k.port();
    let up = tokio::spawn(async move { upload_to(port, &prep, "a", b"a", "127.0.0.48").await });
    (&mut h.inside).await.unwrap();
    live.set_self(Some("127.0.0.49"));
    k.scan().await; // the address it came over is gone
    assert_eq!(raw(port, "POST", &format!("{API}/prepare-upload"), Some(other.clone()), Raw::default()).await.0, 409);
    h.release();
    assert_eq!(up.await.unwrap().0, 200);
    assert_eq!(inbound(&k, "a.txt").unwrap()["status"], "done");
    let (st, next) = raw(port, "POST", &format!("{API}/prepare-upload"), Some(other), Raw::default()).await;
    assert_eq!(st, 200);
    assert_eq!(upload_to(port, &next, "c", b"c", "127.0.0.1").await.0, 200);
    k.stop().await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_file_that_cannot_get_its_name_is_removed_and_its_session_can_still_end() {
    let tmp = tmpdir("k8");
    let (k, live, disk) = lone(&tmp, "k8", "127.0.0.50").await;
    let (_, prep) = raw(k.port(), "POST", &format!("{API}/prepare-upload"), Some(two_files("fp-k8")), Raw { host: Some("127.0.0.50".into()), ..Default::default() }).await;
    disk.fail("rename", "a.txt");
    assert_eq!(upload_to(k.port(), &prep, "a", b"a", "127.0.0.50").await.0, 500);
    disk.clear();
    assert!(k.left().is_empty(), "{:?}", k.left());
    assert_eq!(inbound(&k, "a.txt").unwrap()["got"], 0);
    live.set_self(Some("127.0.0.51"));
    k.scan().await;
    assert_eq!(inbound(&k, "a.txt").unwrap()["status"], "stopped");
    assert_eq!(raw(k.port(), "POST", &format!("{API}/prepare-upload"), Some(two_files("fp-k8b")), Raw::default()).await.0, 200);
    k.stop().await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_file_whose_closing_fails_is_not_taken() {
    let tmp = tmpdir("k9");
    let (k, _, disk) = lone(&tmp, "k9", "127.0.0.250").await;
    let (_, prep) = raw(k.port(), "POST", &format!("{API}/prepare-upload"), Some(two_files("fp-k9")), Raw::default()).await;
    disk.fail("part-close", "a.txt");
    assert_eq!(upload_to(k.port(), &prep, "a", b"a", "127.0.0.1").await.0, 500);
    disk.clear();
    assert!(k.left().is_empty(), "{:?}", k.left());
    assert_eq!(upload_to(k.port(), &prep, "a", b"a", "127.0.0.1").await.0, 200, "tried again, it lands");
    k.stop().await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_file_that_arrived_whole_stays_when_its_sender_cancels_while_it_gets_its_name() {
    let tmp = tmpdir("k10");
    let (k, _, disk) = lone(&tmp, "k10", "127.0.0.250").await;
    let (_, prep) = raw(k.port(), "POST", &format!("{API}/prepare-upload"), Some(two_files("fp-k10")), Raw::default()).await;
    let mut h = disk.hold("rename", "a.txt");
    let port = k.port();
    let p2 = prep.clone();
    let up = tokio::spawn(async move { upload_to(port, &p2, "a", b"a", "127.0.0.1").await });
    (&mut h.inside).await.unwrap();
    assert_eq!(raw(port, "POST", &format!("{API}/cancel?sessionId={}", prep["sessionId"].as_str().unwrap()), None, Raw::default()).await.0, 200);
    h.release();
    assert_eq!(up.await.unwrap().0, 200);
    assert_eq!(inbound(&k, "a.txt").unwrap()["status"], "partial");
    assert_eq!(k.left(), ["a.txt"]);
    let last = k.events().into_iter().rfind(|e| e["type"] == "arrived").unwrap();
    assert_eq!(last["item"]["files"].as_array().unwrap().iter().map(|x| x["name"].clone()).collect::<Vec<_>>(), [json!("a.txt")], "the corner window says what came");
    k.stop().await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn while_a_file_gets_its_name_a_left_address_or_a_cancel_cuts_it_off_cleanly() {
    let tmp = tmpdir("k11");
    let (k, live, disk) = lone(&tmp, "k11", "127.0.0.52").await;
    let port = k.port();
    let (_, prep) = raw(port, "POST", &format!("{API}/prepare-upload"), Some(two_files("fp-k11")), Raw { host: Some("127.0.0.52".into()), ..Default::default() }).await;
    let mut h = disk.hold("claim", "a.txt");
    let up = tokio::spawn(async move { upload_to(port, &prep, "a", b"a", "127.0.0.52").await });
    (&mut h.inside).await.unwrap();
    live.set_self(Some("127.0.0.53"));
    k.scan().await; // the address it came over is gone, but the file is on its way
    assert_eq!(raw(port, "POST", &format!("{API}/prepare-upload"), Some(two_files("fp-k11b")), Raw::default()).await.0, 409);
    h.release();
    assert_eq!(up.await.unwrap().0, 200);
    assert_eq!(inbound(&k, "a.txt").unwrap()["status"], "partial", "b can no longer come");
    let (st, prep) = raw(port, "POST", &format!("{API}/prepare-upload"), Some(two_files("fp-k11c")), Raw::default()).await;
    assert_eq!(st, 200);
    let mut h = disk.hold("claim", "a (1).txt");
    let p2 = prep.clone();
    let up = tokio::spawn(async move { upload_to(port, &p2, "a", b"a", "127.0.0.1").await });
    (&mut h.inside).await.unwrap();
    assert_eq!(raw(port, "POST", &format!("{API}/cancel?sessionId={}", prep["sessionId"].as_str().unwrap()), None, Raw::default()).await.0, 200);
    h.release();
    let _ = up.await; // cancelling cut the connection
    until(5000, || (!std::fs::read_dir(&k.inbox).unwrap().any(|e| e.unwrap().file_name().to_string_lossy().contains("a (1).txt"))).then_some(())).await;
    k.stop().await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn quitting_while_a_file_comes_leaves_no_half_file_and_keeps_one_being_named() {
    let tmp = tmpdir("k12");
    let (k, _, _) = lone(&tmp, "k12", "127.0.0.250").await;
    let (_, prep) = raw(k.port(), "POST", &format!("{API}/prepare-upload"), Some(sized("fp-k12")), Raw::default()).await;
    let _up = half_upload(&k, &prep, "127.0.0.1").await;
    until(5000, || inbound(&k, "a.txt").filter(|x| x["got"] == 1)).await;
    k.stop().await;
    assert!(k.left().is_empty(), "gone by the time stop() is done: {:?}", k.left());
    let (k2, _, disk) = lone(&tmp, "k13", "127.0.0.250").await;
    let port = k2.port();
    let (_, prep2) = raw(port, "POST", &format!("{API}/prepare-upload"), Some(two_files("fp-k13")), Raw::default()).await;
    let mut h = disk.hold("rename", "a.txt");
    let _late = tokio::spawn(async move { upload_to(port, &prep2, "a", b"a", "127.0.0.1").await });
    (&mut h.inside).await.unwrap();
    let mut stopping = Box::pin(k2.b.stop());
    poll_once(&mut stopping).await;
    h.release();
    stopping.await;
    assert_eq!(k2.left(), ["a.txt"]);
    let saved = k2.saved()["items"].as_array().unwrap().iter().find(|x| x["files"][0]["name"] == "a.txt").cloned().unwrap();
    assert_eq!((saved["status"].clone(), saved["files"][0]["done"].clone()), (json!("partial"), json!(true)));
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn one_upload_of_a_file_at_a_time() {
    let tmp = tmpdir("k14");
    let (k, _, disk) = lone(&tmp, "k14", "127.0.0.250").await;
    let port = k.port();
    let (_, prep) = raw(port, "POST", &format!("{API}/prepare-upload"), Some(two_files("fp-k14")), Raw::default()).await;
    let mut h = disk.hold("rename", "a.txt");
    let p2 = prep.clone();
    let first = tokio::spawn(async move { upload_to(port, &p2, "a", b"a", "127.0.0.1").await });
    (&mut h.inside).await.unwrap();
    assert_eq!(upload_to(port, &prep, "a", b"a", "127.0.0.1").await.0, 409);
    h.release();
    assert_eq!(first.await.unwrap().0, 200);
    assert_eq!(k.left(), ["a.txt"]);
    assert_eq!(inbound(&k, "a.txt").unwrap()["got"], 1);
    k.stop().await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_name_whose_reservation_cannot_be_closed_is_not_left_behind() {
    let tmp = tmpdir("k15");
    let (k, _, disk) = lone(&tmp, "k15", "127.0.0.250").await;
    let (_, prep) = raw(k.port(), "POST", &format!("{API}/prepare-upload"), Some(two_files("fp-k15")), Raw::default()).await;
    disk.fail("claim-close", "a.txt");
    assert_eq!(upload_to(k.port(), &prep, "a", b"a", "127.0.0.1").await.0, 500);
    assert!(k.left().is_empty(), "{:?}", k.left());
    k.stop().await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn what_came_of_a_cancelled_batch_is_announced_and_bytes_that_did_not_stay_are_not_saved() {
    let tmp = tmpdir("k16");
    let (k, _, disk) = lone(&tmp, "k16", "127.0.0.250").await;
    let port = k.port();
    let (_, prep) = raw(port, "POST", &format!("{API}/prepare-upload"), Some(two_files("fp-k16")), Raw::default()).await;
    assert_eq!(upload_to(port, &prep, "a", b"a", "127.0.0.1").await.0, 200);
    assert_eq!(raw(port, "POST", &format!("{API}/cancel?sessionId={}", prep["sessionId"].as_str().unwrap()), None, Raw::default()).await.0, 200);
    let last = k.events().into_iter().rfind(|e| e["type"] == "arrived").unwrap();
    assert_eq!(last["item"]["files"].as_array().unwrap().iter().map(|x| x["name"].clone()).collect::<Vec<_>>(), [json!("a.txt")]);
    // Cancelled while its file gets a name, which then fails: the byte counted for it goes from board.json too.
    let (_, prep) = raw(port, "POST", &format!("{API}/prepare-upload"), Some(two_files("fp-k16b")), Raw::default()).await;
    let mut h = disk.fail_held("rename", "a (1).txt");
    let p2 = prep.clone();
    let up = tokio::spawn(async move { upload_to(port, &p2, "a", b"a", "127.0.0.1").await });
    (&mut h.inside).await.unwrap();
    raw(port, "POST", &format!("{API}/cancel?sessionId={}", prep["sessionId"].as_str().unwrap()), None, Raw::default()).await;
    let cancelled = |k: &Peer| k.saved()["items"].as_array().unwrap().iter().find(|x| x["status"] == "cancelled").map(|x| x["got"].clone());
    until(5000, || cancelled(&k).filter(|g| *g == 1)).await; // written with its byte
    h.release();
    let _ = up.await;
    until(5000, || cancelled(&k).filter(|g| *g == 0)).await;
    k.stop().await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn while_it_stops_the_board_takes_nothing_new() {
    let tmp = tmpdir("k17");
    let (k, _, disk) = lone(&tmp, "k17", "127.0.0.250").await;
    let port = k.port();
    let (_, prep) = raw(port, "POST", &format!("{API}/prepare-upload"), Some(two_files("fp-k17")), Raw::default()).await;
    let mut h = disk.hold("rename", "a.txt");
    let _up = tokio::spawn(async move { upload_to(port, &prep, "a", b"a", "127.0.0.1").await });
    (&mut h.inside).await.unwrap();
    // A register already in the board's hands, whose body (not even JSON) comes only once it stops.
    let mut reg = tls_to("127.0.0.1", port).await;
    reg.write_all(&request_bytes("POST", &format!("{API}/register"), "127.0.0.1", port, 4, "Expect: 100-continue\r\n")).await.unwrap();
    let head = read_head(&mut reg).await;
    assert!(head.starts_with("HTTP/1.1 100"), "{head}");
    let mut stopping = Box::pin(k.b.stop()); // waits for a.txt to get its name
    poll_once(&mut stopping).await;
    reg.write_all(b"{bad").await.unwrap();
    let late = raw(port, "POST", &format!("{API}/prepare-upload"), Some(two_files("fp-k17-late")), Raw::default()).await.0;
    let bad = read_answer(&mut reg).await.0;
    h.release();
    stopping.await;
    assert_eq!((late, bad), (403, 403));
    assert_eq!(k.saved()["items"].as_array().unwrap().iter().filter(|x| x["dir"] == "in").count(), 1);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn where_it_listens_is_told_at_once_before_its_first_probes_end() {
    let tmp = tmpdir("s3");
    let phone = TcpListener::bind("127.0.0.7:0").await.unwrap();
    let pport = phone.local_addr().unwrap().port();
    let held = Arc::new(Mutex::new(None));
    let h2 = held.clone();
    let acc = tokio::spawn(async move {
        while let Ok((c, _)) = phone.accept().await {
            *h2.lock().unwrap() = Some(c);
        }
    });
    let mut s = Spec::new().await;
    s.probe_port = pport;
    s.tailnet = tailnet(Some("127.0.0.250"), vec![("127.0.0.7", true)]);
    let p = board(&tmp, "s3", s);
    let mut starting = Box::pin(p.b.start());
    let told = tokio::select! {
        _ = &mut starting => panic!("start ended before its probe hung"),
        t = until(5000, || held.lock().unwrap().is_some().then(|| p.events().iter().any(|e| e["state"]["me"]["listening"] == true))) => t,
    };
    held.lock().unwrap().take(); // its first probe hangs, as a sleeping phone's does; now it ends
    starting.await;
    p.stop().await;
    acc.abort();
    assert!(told, "the page heard nothing while the probe hung");
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn while_it_moves_to_another_address_the_page_hears_it_is_not_listening_then_where_it_is() {
    let tmp = tmpdir("k18");
    let (k, live, _) = lone(&tmp, "k18", "127.0.0.60").await;
    let from = k.events().len();
    live.set_self(Some("127.0.0.61"));
    k.scan().await;
    let seen: Vec<Value> = k.events()[from..].iter().map(|e| e["state"]["me"]["listening"].clone()).collect();
    assert_eq!((seen.first().cloned(), seen.last().cloned()), (Some(json!(false)), Some(json!(true))), "{seen:?}");
    k.stop().await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_scan_that_changes_nothing_tells_the_page_nothing() {
    // Without Tailscale (nowhere to listen), and with Tailscale and an online device without LocalSend (probed in vain).
    let tmp = tmpdir("k19");
    let closed = free_port().await;
    for (name, hosts, net, want) in [
        ("k19", vec![], tailnet(None, vec![]), "\"error\":\"no-tailnet\""),
        ("k20", vec!["127.0.0.1".to_string()], tailnet(Some("127.0.0.250"), vec![("127.0.0.8", true)]), "\"listening\":true"),
    ] {
        let mut s = Spec::new().await;
        s.hosts = hosts;
        s.tailnet = net;
        s.probe_port = closed;
        let k = started(board(&tmp, name, s)).await;
        let from = k.events().len();
        k.scan().await;
        k.scan().await;
        let seen: Vec<String> = k.events()[from..].iter().filter(|e| e["type"] == "state").map(|e| e["state"]["me"].to_string()).collect();
        let me = k.state()["me"].to_string();
        k.stop().await;
        assert!(from > 0, "{name}: start told nothing");
        assert!(seen.is_empty(), "{name}: {seen:?}");
        assert!(me.contains(want), "{me}");
    }
}

/// A tailnet() that answers by the call's number; `gate` holds call `held`.
fn counted(f: impl Fn(usize) -> Result<Tailnet, String> + Send + Sync + 'static, held: usize) -> (weft_board::TailnetFn, Arc<AtomicUsize>, Arc<tokio::sync::Notify>) {
    let calls = Arc::new(AtomicUsize::new(0));
    let gate = Arc::new(tokio::sync::Notify::new());
    let (c2, g2) = (calls.clone(), gate.clone());
    let f = Arc::new(f);
    let tf: weft_board::TailnetFn = Arc::new(move || {
        let n = c2.fetch_add(1, Ordering::SeqCst) + 1;
        let (g, f) = (g2.clone(), f.clone());
        Box::pin(async move {
            if n == held {
                g.notified().await;
            }
            f(n)
        })
    });
    (tf, calls, gate)
}
fn at(ip: &str) -> Result<Tailnet, String> {
    Ok(Tailnet { self_ip: Some(ip.into()), peers: vec![] })
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_scan_that_took_longer_than_a_newer_one_does_not_undo_where_the_newer_one_listens() {
    let tmp = tmpdir("k21");
    let (tf, calls, gate) = counted(|n| at(if n <= 2 { "127.0.0.70" } else { "127.0.0.71" }), 2);
    let mut s = Spec::new().await;
    s.hosts = vec![];
    s.tailnet = tf;
    let k = started(board(&tmp, "k21", s)).await; // Tailscale at .70
    let b2 = k.b.clone();
    let slow = tokio::spawn(async move { b2.scan().await }); // asked before the address moved, answers after
    until(5000, || (calls.load(Ordering::SeqCst) == 2).then_some(())).await;
    k.scan().await; // Tailscale now at .71
    gate.notify_one();
    slow.await.unwrap();
    let got = (knock("127.0.0.71", k.port()).await, knock("127.0.0.70", k.port()).await);
    k.stop().await;
    assert_eq!(got, (true, false));
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn an_older_scan_answering_after_a_newer_one_failed_does_not_undo_where_it_listens() {
    let tmp = tmpdir("k22");
    let (tf, calls, gate) = counted(
        |n| match n {
            2 => at("127.0.0.72"),
            3 => Err("tailscale status failed".into()),
            _ => at("127.0.0.73"),
        },
        2,
    );
    let mut s = Spec::new().await;
    s.hosts = vec![];
    s.tailnet = tf;
    let k = started(board(&tmp, "k22", s)).await; // Tailscale at .73
    let b2 = k.b.clone();
    let slow = tokio::spawn(async move { b2.scan().await }); // asked first, answers last
    until(5000, || (calls.load(Ordering::SeqCst) == 2).then_some(())).await;
    k.scan().await; // fails
    gate.notify_one();
    slow.await.unwrap();
    let got = (knock("127.0.0.73", k.port()).await, knock("127.0.0.72", k.port()).await);
    k.stop().await;
    assert_eq!(got, (true, false));
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn an_older_scan_whose_bind_waited_probes_nothing_once_a_newer_scan_says_tailscale_is_gone() {
    let tmp = tmpdir("k23");
    let asked = Arc::new(AtomicUsize::new(0));
    let a2 = asked.clone();
    let phone = fake(None, "127.0.0.9", 0, Arc::new(move |q: FakeReq| {
        if q.path.ends_with("/register") {
            a2.fetch_add(1, Ordering::SeqCst);
        }
        Reply::Now(200, Some(json!({ "alias": "Telefón", "fingerprint": "fp-k23", "deviceType": "mobile", "protocol": "http" })))
    }))
    .await;
    let (tf, calls, _) = counted(
        |n| match n {
            1 => at("127.0.0.74"),
            2 => Ok(Tailnet { self_ip: Some("127.0.0.75".into()), peers: vec![weft_board::TailPeer { ip: Some("127.0.0.9".into()), online: true, name: String::new() }] }),
            _ => Ok(Tailnet::default()),
        },
        0,
    );
    let disk = Arc::new(Disk::default());
    let mut s = Spec::new().await;
    s.hosts = vec![];
    s.tailnet = tf;
    s.probe_port = phone.port;
    s.hooks = Some(disk.clone() as Arc<dyn Hooks>);
    let k = started(board(&tmp, "k23", s)).await; // Tailscale at .74, no devices
    let mut h = disk.hold("listen", "127.0.0.75");
    let b2 = k.b.clone();
    let older = tokio::spawn(async move { b2.scan().await }); // Tailscale moved to .75 with the phone online; its bind waits
    (&mut h.inside).await.unwrap();
    let b3 = k.b.clone();
    let newer = tokio::spawn(async move { b3.scan().await }); // Tailscale is gone
    until(5000, || (calls.load(Ordering::SeqCst) == 3).then_some(())).await;
    h.release();
    older.await.unwrap();
    newer.await.unwrap();
    let devices: Vec<Value> = k.devices().into_iter().map(|d| d["alias"].clone()).collect();
    let me = k.state()["me"].clone();
    k.stop().await;
    assert_eq!((asked.load(Ordering::SeqCst), devices, me["error"].clone()), (0, vec![], json!("no-tailnet")));
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_newer_scan_that_fails_lets_an_older_one_whose_bind_waited_tell_where_it_listens() {
    let tmp = tmpdir("k24");
    let (tf, calls, _) = counted(
        |n| match n {
            1 => at("127.0.0.76"),
            3 => Err("tailscale status failed".into()),
            _ => at("127.0.0.77"),
        },
        0,
    );
    let disk = Arc::new(Disk::default());
    let mut s = Spec::new().await;
    s.hosts = vec![];
    s.tailnet = tf;
    s.hooks = Some(disk.clone() as Arc<dyn Hooks>);
    let k = started(board(&tmp, "k24", s)).await; // Tailscale at .76
    let mut h = disk.hold("listen", "127.0.0.77");
    let b2 = k.b.clone();
    let older = tokio::spawn(async move { b2.scan().await }); // Tailscale moved to .77; its bind waits
    (&mut h.inside).await.unwrap();
    k.scan().await; // fails
    assert_eq!(calls.load(Ordering::SeqCst), 3);
    h.release();
    older.await.unwrap();
    let told = k.events().into_iter().rfind(|e| e["type"] == "state").unwrap()["state"]["me"]["listening"].clone();
    let me = k.state()["me"]["listening"].clone();
    k.stop().await;
    assert_eq!((me, told), (json!(true), json!(true)));
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_probe_that_stop_caught_midway_asks_nothing_more() {
    let tmp = tmpdir("s2");
    let phone = TcpListener::bind("127.0.0.6:0").await.unwrap();
    let pport = phone.local_addr().unwrap().port();
    let held = Arc::new(Mutex::new(None));
    let done = Arc::new(AtomicBool::new(false));
    let after = Arc::new(AtomicUsize::new(0));
    let (h2, d2, a2) = (held.clone(), done.clone(), after.clone());
    let acc = tokio::spawn(async move {
        while let Ok((c, _)) = phone.accept().await {
            if d2.load(Ordering::SeqCst) {
                a2.fetch_add(1, Ordering::SeqCst);
            } else {
                *h2.lock().unwrap() = Some(c);
            }
        }
    });
    let live = Live::new(Some("127.0.0.250"), vec![]);
    let mut s = Spec::new().await;
    s.probe_port = pport;
    s.tailnet = live.f();
    let k = started(board(&tmp, "s2", s)).await;
    live.set_peers(vec![("127.0.0.6", true)]);
    let b2 = k.b.clone();
    let scanning = tokio::spawn(async move { b2.scan().await });
    until(5000, || held.lock().unwrap().is_some().then_some(())).await; // its HTTPS ask is open
    k.stop().await;
    done.store(true, Ordering::SeqCst);
    held.lock().unwrap().take(); // HTTPS fails only now: it must not try HTTP after the board stopped
    scanning.await.unwrap();
    tokio::time::sleep(Duration::from_millis(200)).await;
    assert_eq!(after.load(Ordering::SeqCst), 0);
    acc.abort();
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn stop_ends_at_once_also_with_a_connection_still_in_tls_and_a_scan_it_caught_probes_nothing() {
    let tmp = tmpdir("s");
    let hits = Arc::new(AtomicUsize::new(0));
    let h2 = hits.clone();
    let phone = fake(None, "127.0.0.5", 0, Arc::new(move |_| {
        h2.fetch_add(1, Ordering::SeqCst);
        Reply::Now(200, Some(json!({})))
    }))
    .await;
    let gated = Arc::new(AtomicBool::new(false));
    let gate = Arc::new(tokio::sync::Notify::new());
    let (g2, n2) = (gated.clone(), gate.clone());
    let mut s = Spec::new().await;
    s.probe_port = phone.port;
    s.tailnet = Arc::new(move || {
        let (g, n) = (g2.load(Ordering::SeqCst), n2.clone());
        Box::pin(async move {
            if g {
                n.notified().await;
            }
            Ok(Tailnet { self_ip: Some("127.0.0.250".into()), peers: vec![weft_board::TailPeer { ip: Some("127.0.0.5".into()), online: true, name: String::new() }] })
        })
    });
    let k = started(board(&tmp, "s", s)).await;
    hits.store(0, Ordering::SeqCst);
    let mut open = tokio::net::TcpStream::connect(("127.0.0.1", k.port())).await.unwrap();
    open.write_all(&[0x16, 0x03, 0x01, 0x02, 0x00, 0x01]).await.unwrap(); // a ClientHello that never finishes
    gated.store(true, Ordering::SeqCst);
    let b2 = k.b.clone();
    let scanning = tokio::spawn(async move { b2.scan().await });
    let started_at = Instant::now();
    k.stop().await;
    let mut buf = [0u8; 64];
    let closed = tokio::time::timeout(Duration::from_secs(3), async { loop { match open.read(&mut buf).await { Ok(0) | Err(_) => break, Ok(_) => {} } } }).await;
    assert!(closed.is_ok(), "the board did not end it; it waited for TLS to time out");
    assert!(started_at.elapsed() < STOP);
    gate.notify_one();
    scanning.await.unwrap();
    assert_eq!(hits.load(Ordering::SeqCst), 0);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn turning_the_local_network_off_answers_a_question_asked_over_it_at_once() {
    let tmp = tmpdir("h3");
    let mut s = Spec::new().await;
    s.trusted = only("127.0.0.1");
    let h = started(board(&tmp, "h3", s)).await;
    let port = h.port();
    let stranger = tokio::spawn(raw(port, "POST", &format!("{API}/prepare-upload"), Some(json!({ "info": { "alias": "Cudzí", "fingerprint": "cudzi3" }, "files": { "f": { "id": "f", "fileName": "x.txt", "size": 1, "fileType": "text/x" } } })), Raw { from: Some("127.0.0.2".parse().unwrap()), ..Default::default() }));
    until(5000, || Some(h.state()["ask"].clone()).filter(|x| !x.is_null())).await;
    h.set_lan(false).await;
    assert_eq!(h.state()["ask"], Value::Null);
    assert_eq!(stranger.await.unwrap().0, 403);
    h.stop().await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_first_start_is_in_the_local_network_and_turned_off_it_stays_off() {
    // Never started and never switched on, so it listens nowhere: only the setting is looked at.
    let tmp = tmpdir("n");
    let mk = |lan: Option<bool>| {
        let tmp = tmp.clone();
        async move {
            let mut s = Spec::new().await;
            s.lan = lan;
            board(&tmp, "n", s)
        }
    };
    let n = mk(None).await;
    assert_eq!(n.state()["me"]["lan"], true);
    n.stop().await;
    let mut saved = n.saved();
    saved["lan"] = json!(false);
    saved.as_object_mut().unwrap().remove("lanChosen"); // as the earlier build wrote it
    std::fs::write(&n.state_path, saved.to_string()).unwrap();
    let old = mk(None).await;
    assert_eq!(old.state()["me"]["lan"], true);
    old.set_lan(false).await;
    old.stop().await;
    let n2 = mk(None).await;
    assert_eq!(n2.state()["me"]["lan"], false);
    n2.stop().await;
    let mut off = n2.saved();
    assert_eq!(off["lanChosen"], true);
    off["lan"] = json!(true); // he switched it on (set_lan(true) would listen)
    std::fs::write(&n2.state_path, off.to_string()).unwrap();
    let n3 = mk(Some(false)).await;
    assert_eq!(n3.state()["me"]["lan"], true, "his choice beats a caller's default");
    n3.stop().await;
}
