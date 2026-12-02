//! Where the login, call and follow windows go out: through asus (an `ssh -D` SOCKS tunnel), so Meta sees them where
//! the bridges are, or directly when the shell has no way there (SPRAVY_LOGIN_VIA empty, as in Weft.exe).
//!
//! Each window profile („route“: login-<host>, call-<network>) gets its own SOCKS port in this process, a switch
//! (`Route`), which its windows have as their proxy for the shell's whole run: it passes their connections to the
//! route's tunnel while there is one and refuses them otherwise (never directly), so a tunnel that falls or comes
//! again never means a new proxy for the browser (WebView2 takes one only when its profile's process starts).
//! It refuses every loopback address too (127.0.0.0/8, ::1, localhost): a page never reaches this machine's own
//! services, nor asus's through the tunnel. A name is resolved here and goes to the tunnel as its address, and an
//! address inside a network (private, link-local, the tailnet's 100.64.0.0/10 and fd7a:115c:a1e0::/48, unique local)
//! is refused, so neither a name that points there (localtest.me) nor asus's resolver can lead a page to asus's or the
//! tailnet's services. Only in a self-test (SPRAVY_SELFTEST) names go on unresolved, to the stand-in tunnel's sites. And it answers `probe.weft.invalid` itself: a window loads that before
//! the network's page, so the shell knows its proxy is in place (`Route::probe`).
use std::net::{IpAddr, Ipv4Addr, Ipv6Addr, SocketAddr};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream};
use tokio::sync::{oneshot, Notify};

/// The host a window loads to prove its proxy is the route (it never resolves anywhere else).
pub const PROBE_HOST: &str = "probe.weft.invalid";

#[derive(Default)]
struct State {
    /// The tunnel's SOCKS port while it is up.
    upstream: Option<u16>,
    /// Probe paths answered, newest last (at most 32).
    probed: Vec<String>,
    /// Loopback targets refused, newest last (at most 32), "host:port".
    refused: Vec<String>,
}

/// One route's switch: a SOCKS5 port on 127.0.0.1 for the shell's lifetime.
#[derive(Clone)]
pub struct Route {
    pub port: u16,
    /// Names resolved here (always, except for a self-test's stand-in tunnel).
    resolve: bool,
    state: Arc<Mutex<State>>,
    heard: Arc<Notify>,
}

impl Route {
    pub async fn new() -> std::io::Result<Route> {
        Route::with(std::env::var_os("SPRAVY_SELFTEST").is_none()).await
    }

    async fn with(resolve: bool) -> std::io::Result<Route> {
        let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).await?;
        let port = listener.local_addr()?.port();
        let route = Route { port, resolve, state: Default::default(), heard: Default::default() };
        let r = route.clone();
        tokio::spawn(async move {
            while let Ok((conn, _)) = listener.accept().await {
                let r = r.clone();
                tokio::spawn(async move {
                    let _ = r.serve(conn).await;
                });
            }
        });
        Ok(route)
    }

    /// The proxy a window of this route is built with.
    pub fn proxy(&self) -> String {
        format!("socks5://127.0.0.1:{}", self.port)
    }

    /// From now on connections go to this tunnel's SOCKS port; None: nowhere.
    pub fn set_upstream(&self, port: Option<u16>) {
        self.state.lock().unwrap().upstream = port;
    }

    /// Waits (at most `wait`) until the probe with this path was answered.
    pub async fn probed(&self, path: &str, wait: Duration) -> bool {
        self.until(wait, |s| s.probed.iter().any(|p| p == path)).await
    }

    /// Waits (at most `wait`) until a connection to 127.0.0.1:`port` was refused here.
    pub async fn refused_loopback(&self, port: u16, wait: Duration) -> bool {
        let want = format!("127.0.0.1:{port}");
        self.until(wait, |s| s.refused.contains(&want)).await
    }

    async fn until(&self, wait: Duration, test: impl Fn(&State) -> bool) -> bool {
        let end = tokio::time::Instant::now() + wait;
        loop {
            let heard = self.heard.notified();
            if test(&self.state.lock().unwrap()) {
                return true;
            }
            if tokio::time::timeout_at(end, heard).await.is_err() {
                return test(&self.state.lock().unwrap());
            }
        }
    }

    fn note(&self, f: impl FnOnce(&mut State)) {
        f(&mut self.state.lock().unwrap());
        self.heard.notify_waiters();
    }

    async fn serve(&self, mut conn: TcpStream) -> std::io::Result<()> {
        // greeting: version 5, the methods; „no authentication“ is the only one
        let mut head = [0u8; 2];
        conn.read_exact(&mut head).await?;
        let mut methods = vec![0u8; head[1] as usize];
        conn.read_exact(&mut methods).await?;
        if head[0] != 5 || !methods.contains(&0) {
            conn.write_all(&[5, 0xff]).await?;
            return Ok(());
        }
        conn.write_all(&[5, 0]).await?;
        // request: 5, command, 0, address type, address, port
        let mut req = vec![0u8; 4];
        conn.read_exact(&mut req).await?;
        let host = match req[3] {
            1 => {
                let mut a = [0u8; 4];
                conn.read_exact(&mut a).await?;
                req.extend_from_slice(&a);
                IpAddr::from(a).to_string()
            }
            3 => {
                let mut n = [0u8; 1];
                conn.read_exact(&mut n).await?;
                let mut name = vec![0u8; n[0] as usize];
                conn.read_exact(&mut name).await?;
                req.push(n[0]);
                req.extend_from_slice(&name);
                String::from_utf8_lossy(&name).to_ascii_lowercase()
            }
            4 => {
                let mut a = [0u8; 16];
                conn.read_exact(&mut a).await?;
                req.extend_from_slice(&a);
                IpAddr::from(a).to_string()
            }
            _ => return reply(&mut conn, 8).await,
        };
        let mut p = [0u8; 2];
        conn.read_exact(&mut p).await?;
        req.extend_from_slice(&p);
        let port = u16::from_be_bytes(p);
        if req[0] != 5 || req[1] != 1 {
            return reply(&mut conn, 7).await; // only CONNECT
        }
        if host == PROBE_HOST {
            reply(&mut conn, 0).await?;
            return self.answer_probe(conn).await;
        }
        if is_loopback(&host) {
            self.note(|s| push(&mut s.refused, format!("{host}:{port}")));
            return reply(&mut conn, 2).await; // not allowed by the rules
        }
        let req = if self.resolve {
            match outside(&host, port).await {
                Some(to) => connect_request(to),
                None => {
                    self.note(|s| push(&mut s.refused, format!("{host}:{port}")));
                    return reply(&mut conn, 2).await;
                }
            }
        } else {
            req
        };
        let Some(up) = self.state.lock().unwrap().upstream else {
            return reply(&mut conn, 1).await; // no tunnel: nowhere
        };
        let Ok(mut tunnel) = TcpStream::connect((Ipv4Addr::LOCALHOST, up)).await else {
            return reply(&mut conn, 1).await;
        };
        // ssh's SOCKS: the same greeting, then the page's own request, whose answer goes back to the page
        tunnel.write_all(&[5, 1, 0]).await?;
        let mut ok = [0u8; 2];
        tunnel.read_exact(&mut ok).await?;
        if ok != [5, 0] {
            return reply(&mut conn, 1).await;
        }
        tunnel.write_all(&req).await?;
        tokio::io::copy_bidirectional(&mut conn, &mut tunnel).await?;
        Ok(())
    }

    async fn answer_probe(&self, mut conn: TcpStream) -> std::io::Result<()> {
        let mut buf = vec![0u8; 4096];
        let mut have = 0;
        while have < buf.len() {
            let n = conn.read(&mut buf[have..]).await?;
            if n == 0 {
                break;
            }
            have += n;
            if buf[..have].windows(4).any(|w| w == b"\r\n\r\n") {
                break;
            }
        }
        let text = String::from_utf8_lossy(&buf[..have]);
        let path = text.lines().next().and_then(|l| l.split(' ').nth(1)).unwrap_or("").to_string();
        let body = "<!doctype html><title>Weft</title>";
        let answer = format!("HTTP/1.1 200 OK\r\nContent-Type: text/html\r\nContent-Length: {}\r\nCache-Control: no-store\r\nConnection: close\r\n\r\n{body}", body.len());
        conn.write_all(answer.as_bytes()).await?;
        let _ = conn.shutdown().await;
        self.note(|s| push(&mut s.probed, path));
        Ok(())
    }
}

fn push(v: &mut Vec<String>, s: String) {
    if v.len() >= 32 {
        v.remove(0);
    }
    v.push(s);
}

fn is_loopback(host: &str) -> bool {
    let h = host.trim_end_matches('.');
    h == "localhost" || h.ends_with(".localhost") || h.parse::<IpAddr>().is_ok_and(|ip| ip.is_loopback() || ip.is_unspecified() || mapped_loopback(ip))
}
/// Where a connection may go: the host's address, when it has one and none of its addresses is inside a network.
async fn outside(host: &str, port: u16) -> Option<SocketAddr> {
    let addrs: Vec<SocketAddr> = match host.parse::<IpAddr>() {
        Ok(ip) => vec![SocketAddr::new(ip, port)],
        Err(_) => tokio::time::timeout(Duration::from_secs(10), tokio::net::lookup_host((host, port))).await.ok()?.ok()?.collect(),
    };
    if addrs.iter().any(|a| inside(a.ip())) {
        return None;
    }
    // IPv4 first: asus, where ssh connects, may have no IPv6 route while the machine asking has one
    addrs.iter().find(|a| a.is_ipv4()).or(addrs.first()).copied()
}

/// An address of this machine, of a local network, of the tailnet or of Yggdrasil (Weft Priamo's network, 200::/7),
/// or none at all.
fn inside(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(v4) => {
            let [a, b, ..] = v4.octets();
            v4.is_loopback() || v4.is_unspecified() || v4.is_private() || v4.is_link_local() || v4.is_broadcast() || v4.is_multicast() || a == 0 || (a == 100 && (64..128).contains(&b))
        }
        IpAddr::V6(v6) => {
            if let Some(v4) = v6.to_ipv4_mapped() {
                return inside(IpAddr::V4(v4));
            }
            let s = v6.segments();
            // NAT64's well-known prefix carries an IPv4 address in its last 32 bits
            if s[..6] == [0x64, 0xff9b, 0, 0, 0, 0] {
                let [.., a, b, c, d] = v6.octets();
                return inside(IpAddr::V4(Ipv4Addr::new(a, b, c, d)));
            }
            // NAT64's local-use prefix (RFC 8215) exists only inside a network that runs it: always inside
            if s[..3] == [0x64, 0xff9b, 1] {
                return true;
            }
            v6.is_loopback() || v6.is_unspecified() || v6.is_multicast() || (s[0] & 0xfe00) == 0xfc00 || (s[0] & 0xffc0) == 0xfe80 || (s[0] & 0xfe00) == 0x0200
        }
    }
}

/// ssh's SOCKS request for an address: CONNECT, then IPv4 or IPv6 and the port.
fn connect_request(to: SocketAddr) -> Vec<u8> {
    let mut r = vec![5, 1, 0];
    match to.ip() {
        IpAddr::V4(v4) => {
            r.push(1);
            r.extend_from_slice(&v4.octets());
        }
        IpAddr::V6(v6) => {
            r.push(4);
            r.extend_from_slice(&v6.octets());
        }
    }
    r.extend_from_slice(&to.port().to_be_bytes());
    r
}

fn mapped_loopback(ip: IpAddr) -> bool {
    matches!(ip, IpAddr::V6(v6) if v6.to_ipv4_mapped().is_some_and(|v4| v4.is_loopback()) || v6 == Ipv6Addr::UNSPECIFIED)
}

async fn reply(conn: &mut TcpStream, code: u8) -> std::io::Result<()> {
    conn.write_all(&[5, code, 0, 1, 0, 0, 0, 0, 0, 0]).await
}

/// The ssh program: SPRAVY_SSH in a self-test (a stand-in), else `ssh` from PATH.
fn ssh_program(selftest: bool) -> String {
    selftest.then(|| std::env::var("SPRAVY_SSH").ok()).flatten().filter(|s| !s.is_empty()).unwrap_or_else(|| "ssh".into())
}

/// One `ssh -N -D` to `via`; dropping it does not stop it, `close` does.
pub struct Tunnel {
    pub port: u16,
    stop: Mutex<Option<oneshot::Sender<()>>>,
}

impl Tunnel {
    /// Starts it and waits until its port takes connections (at most 10 s); None when it cannot come up. `lost` runs
    /// when it ends by itself after it was up (ssh died, asus gone), never after `close`.
    pub async fn open(via: &str, selftest: bool, lost: impl FnOnce() + Send + 'static) -> Option<Tunnel> {
        let port = {
            let l = std::net::TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).ok()?;
            l.local_addr().ok()?.port()
        };
        let mut cmd = tokio::process::Command::new(ssh_program(selftest));
        cmd.args(["-N", "-D", &format!("127.0.0.1:{port}"), "-o", "ExitOnForwardFailure=yes", "-o", "BatchMode=yes", "-o", "ConnectTimeout=8", "-o", "ServerAliveInterval=15", via])
            .stdin(std::process::Stdio::null())
            .stdout(std::process::Stdio::null())
            .stderr(std::process::Stdio::null())
            .kill_on_drop(true);
        #[cfg(windows)]
        cmd.creation_flags(0x0800_0000); // CREATE_NO_WINDOW: no console flashes up
        let mut child = cmd.spawn().ok()?;
        let mut up = false;
        for _ in 0..40 {
            if child.try_wait().ok().flatten().is_some() {
                return None;
            }
            if TcpStream::connect(SocketAddr::from((Ipv4Addr::LOCALHOST, port))).await.is_ok() {
                up = true;
                break;
            }
            tokio::time::sleep(Duration::from_millis(250)).await;
        }
        if !up {
            let _ = child.kill().await;
            return None;
        }
        let (tx, rx) = oneshot::channel();
        tokio::spawn(async move {
            tokio::select! {
                _ = child.wait() => lost(),
                _ = rx => { let _ = child.kill().await; }
            }
        });
        Some(Tunnel { port, stop: Mutex::new(Some(tx)) })
    }

    pub fn close(&self) {
        if let Some(tx) = self.stop.lock().unwrap().take() {
            let _ = tx.send(());
        }
    }
}

impl Drop for Tunnel {
    fn drop(&mut self) {
        self.close();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A stand-in for ssh's SOCKS port: answers CONNECT to anything by connecting to `to`.
    async fn fake_socks(to: u16) -> u16 {
        let l = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).await.unwrap();
        let port = l.local_addr().unwrap().port();
        tokio::spawn(async move {
            while let Ok((mut c, _)) = l.accept().await {
                tokio::spawn(async move {
                    let mut g = [0u8; 3];
                    c.read_exact(&mut g).await.unwrap();
                    c.write_all(&[5, 0]).await.unwrap();
                    let mut h = [0u8; 4];
                    c.read_exact(&mut h).await.unwrap();
                    let len = match h[3] {
                        1 => 4,
                        4 => 16,
                        _ => {
                            let mut n = [0u8; 1];
                            c.read_exact(&mut n).await.unwrap();
                            n[0] as usize
                        }
                    };
                    let mut rest = vec![0u8; len + 2];
                    c.read_exact(&mut rest).await.unwrap();
                    let mut t = TcpStream::connect((Ipv4Addr::LOCALHOST, to)).await.unwrap();
                    c.write_all(&[5, 0, 0, 1, 0, 0, 0, 0, 0, 0]).await.unwrap();
                    let _ = tokio::io::copy_bidirectional(&mut c, &mut t).await;
                });
            }
        });
        port
    }

    async fn echo() -> u16 {
        let l = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).await.unwrap();
        let port = l.local_addr().unwrap().port();
        tokio::spawn(async move {
            while let Ok((mut c, _)) = l.accept().await {
                tokio::spawn(async move {
                    let mut b = [0u8; 5];
                    if c.read_exact(&mut b).await.is_ok() {
                        let _ = c.write_all(&b).await;
                    }
                });
            }
        });
        port
    }

    /// A SOCKS5 CONNECT through `proxy` to `host`:`port`: the reply code, and the stream when it is 0.
    async fn connect(proxy: u16, host: &str, port: u16) -> (u8, TcpStream) {
        let mut c = TcpStream::connect((Ipv4Addr::LOCALHOST, proxy)).await.unwrap();
        c.write_all(&[5, 1, 0]).await.unwrap();
        let mut g = [0u8; 2];
        c.read_exact(&mut g).await.unwrap();
        let mut req = vec![5, 1, 0, 3, host.len() as u8];
        req.extend_from_slice(host.as_bytes());
        req.extend_from_slice(&port.to_be_bytes());
        c.write_all(&req).await.unwrap();
        let mut r = [0u8; 10];
        c.read_exact(&mut r).await.unwrap();
        (r[1], c)
    }

    #[tokio::test]
    async fn passes_to_the_tunnel_only_while_there_is_one() {
        let route = Route::with(false).await.unwrap();
        let target = echo().await;
        assert_eq!(connect(route.port, "www.messenger.com", 443).await.0, 1, "no tunnel: nowhere");
        route.set_upstream(Some(fake_socks(target).await));
        let (code, mut c) = connect(route.port, "www.messenger.com", 443).await;
        assert_eq!(code, 0);
        c.write_all(b"hello").await.unwrap();
        let mut b = [0u8; 5];
        c.read_exact(&mut b).await.unwrap();
        assert_eq!(&b, b"hello");
        route.set_upstream(None);
        assert_eq!(connect(route.port, "www.messenger.com", 443).await.0, 1, "the tunnel fell: nowhere again");
    }

    #[tokio::test]
    async fn never_loopback() {
        let route = Route::with(false).await.unwrap();
        route.set_upstream(Some(fake_socks(echo().await).await));
        for h in ["127.0.0.1", "localhost", "LocalHost", "a.localhost", "127.1.2.3", "::1", "0.0.0.0", "::ffff:127.0.0.1"] {
            assert_eq!(connect(route.port, h, 8080).await.0, 2, "{h}");
        }
        assert!(route.refused_loopback(8080, Duration::from_millis(10)).await);
    }

    #[test]
    fn inside_networks() {
        for ip in ["10.1.2.3", "172.16.0.1", "192.168.1.10", "100.64.0.1", "100.127.255.254", "169.254.1.1", "0.1.2.3", "fd7a:115c:a1e0::1", "fe80::1", "::ffff:192.168.0.1", "224.0.0.251", "200:fce9::1", "301:1234::5", "64:ff9b::c0a8:1", "64:ff9b:1::c0a8:1", "64:ff9b:1::808:808"] {
            assert!(inside(ip.parse().unwrap()), "{ip}");
        }
        for ip in ["157.240.1.35", "100.128.0.1", "2a03:2880:f0ff::1", "8.8.8.8", "400::1", "64:ff9b::808:808"] {
            assert!(!inside(ip.parse().unwrap()), "{ip}");
        }
    }

    #[tokio::test]
    async fn resolving_never_inside_a_network() {
        let route = Route::with(true).await.unwrap();
        let target = echo().await;
        route.set_upstream(Some(fake_socks(target).await));
        for h in ["192.168.1.1", "100.86.0.1", "fd7a:115c:a1e0::1", "10.0.0.1", "200:fce9::1", "nowhere.invalid"] {
            assert_eq!(connect(route.port, h, 443).await.0, 2, "{h}");
        }
        // an outside address goes on to the tunnel as an address
        assert_eq!(connect(route.port, "157.240.1.35", 443).await.0, 0);
    }

    #[tokio::test]
    async fn answers_its_probe() {
        let route = Route::with(false).await.unwrap();
        let (code, mut c) = connect(route.port, PROBE_HOST, 80).await;
        assert_eq!(code, 0);
        c.write_all(b"GET /abc123 HTTP/1.1\r\nHost: probe.weft.invalid\r\n\r\n").await.unwrap();
        let mut answer = String::new();
        c.read_to_string(&mut answer).await.unwrap();
        assert!(answer.starts_with("HTTP/1.1 200"));
        assert!(route.probed("/abc123", Duration::from_secs(1)).await);
        assert!(!route.probed("/other", Duration::from_millis(50)).await);
    }
}
