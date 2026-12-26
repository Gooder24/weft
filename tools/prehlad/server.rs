// weft.dvoriste.xyz/prehlad/ on hp: serves dist/ and data/stav.json with ~2 MB RAM instead of Node 24's ~55 MB.
// Compiled on asus for baseline x86-64 (no SSE4.2, so it runs on both hp and e540):
//   rustc -O -C target-cpu=x86-64 -C strip=symbols -C lto=yes -C codegen-units=1 -C panic=abort server.rs -o weft-prehlad-server
// Env: PORT (default 8100), HOSTS (comma-separated, default 127.0.0.1).
use std::env;
use std::fs;
use std::io::{BufRead, BufReader, Read, Write};
use std::net::{TcpListener, TcpStream};
use std::path::{Component, Path, PathBuf};
use std::sync::{Arc, Condvar, Mutex};
use std::thread;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

const MAX_CONNS: usize = 32;
const IO_TIMEOUT: Duration = Duration::from_secs(5);
const MAX_REQ_LINE: usize = 8192;

struct Gate {
    active: Mutex<usize>,
    cvar: Condvar,
}

impl Gate {
    fn new() -> Self {
        Self { active: Mutex::new(0), cvar: Condvar::new() }
    }
    fn acquire(self: &Arc<Self>) -> Guard {
        let mut n = self.active.lock().unwrap();
        while *n >= MAX_CONNS {
            n = self.cvar.wait(n).unwrap();
        }
        *n += 1;
        Guard(Arc::clone(self))
    }
}

struct Guard(Arc<Gate>);
impl Drop for Guard {
    fn drop(&mut self) {
        let mut n = self.0.active.lock().unwrap();
        *n -= 1;
        self.0.cvar.notify_one();
    }
}

fn content_type(path: &Path) -> &'static str {
    match path.extension().and_then(|e| e.to_str()) {
        Some("html") => "text/html; charset=utf-8",
        Some("js") => "text/javascript; charset=utf-8",
        Some("css") => "text/css; charset=utf-8",
        Some("json") => "application/json; charset=utf-8",
        Some("svg") => "image/svg+xml",
        Some("png") => "image/png",
        Some("ico") => "image/x-icon",
        Some("woff2") => "font/woff2",
        Some("webp") => "image/webp",
        _ => "application/octet-stream",
    }
}

fn cache_control(path: &Path) -> &'static str {
    match path.extension().and_then(|e| e.to_str()) {
        Some("html") | Some("json") => "no-cache",
        _ => "public, max-age=300",
    }
}

// Howard Hinnant's civil_from_days algorithm: exact UTC RFC 7231 HTTP-date with zero external crates.
fn http_date(t: SystemTime) -> String {
    let secs = t.duration_since(UNIX_EPOCH).unwrap_or_default().as_secs() as i64;
    let days = secs.div_euclid(86_400);
    let rem = secs.rem_euclid(86_400);
    let hour = rem / 3600;
    let min = (rem % 3600) / 60;
    let sec = rem % 60;
    let wday = (days + 4).rem_euclid(7) as usize; // 1970-01-01 was Thursday (4)
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = (z - era * 146_097) as u64;
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146096) / 365;
    let y = (yoe as i64) + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let year = if m <= 2 { y + 1 } else { y };
    const DAYS: [&str; 7] = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
    const MONTHS: [&str; 12] = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
    format!("{}, {:02} {} {:04} {:02}:{:02}:{:02} GMT", DAYS[wday], d, MONTHS[(m - 1) as usize], year, hour, min, sec)
}

fn percent_decode(s: &str) -> Option<String> {
    let bytes = s.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' {
            if i + 2 >= bytes.len() { return None; }
            let hi = (bytes[i + 1] as char).to_digit(16)?;
            let lo = (bytes[i + 2] as char).to_digit(16)?;
            out.push(((hi << 4) | lo) as u8);
            i += 3;
        } else {
            out.push(bytes[i]);
            i += 1;
        }
    }
    String::from_utf8(out).ok()
}

// Normalizes a URL path (starting with '/') without touching the filesystem, resolving '.' and '..' cleanly.
// Matches Node's normalize(path).replace(/^(\.\.[/\\])+/, "") and additionally rejects NUL bytes or escape attempts.
fn safe_join(base: &Path, url_path: &str) -> Option<PathBuf> {
    if url_path.as_bytes().contains(&0) { return None; }
    let mut rel = PathBuf::new();
    for comp in Path::new(url_path).components() {
        match comp {
            Component::Normal(p) => rel.push(p),
            Component::ParentDir => { if !rel.pop() { return None; } }
            Component::RootDir | Component::CurDir => {}
            Component::Prefix(_) => return None,
        }
    }
    let full = base.join(rel);
    if !full.starts_with(base) { return None; }
    Some(full)
}

fn write_status(s: &mut TcpStream, status: &str, headers: &str, body_len: usize, body: &[u8], head_only: bool) {
    let date = http_date(SystemTime::now());
    let resp = format!("HTTP/1.1 {status}\r\nDate: {date}\r\n{headers}Content-Length: {body_len}\r\nConnection: close\r\n\r\n");
    let _ = s.write_all(resp.as_bytes());
    if !head_only && !body.is_empty() {
        let _ = s.write_all(body);
    }
}

struct DeadlineReader<'a>(&'a TcpStream, Instant);
impl<'a> Read for DeadlineReader<'a> {
    fn read(&mut self, buf: &mut [u8]) -> std::io::Result<usize> {
        let rem = self.1.checked_duration_since(Instant::now()).filter(|d| !d.is_zero())
            .ok_or_else(|| std::io::Error::new(std::io::ErrorKind::TimedOut, "request deadline"))?;
        self.0.set_read_timeout(Some(rem))?;
        (&*self.0).read(buf)
    }
}

enum ReqErr { Close, BadRequest, Version }

fn read_request(stream: &TcpStream) -> Result<(String, String), ReqErr> {
    let deadline = Instant::now() + IO_TIMEOUT;
    let mut reader = BufReader::new(DeadlineReader(stream, deadline).take(65_536));
    let mut req_line = String::new();
    let n = reader.read_line(&mut req_line).map_err(|_| ReqErr::Close)?;
    if n == 0 { return Err(ReqErr::Close); }
    if req_line.len() > MAX_REQ_LINE || !req_line.ends_with('\n') { return Err(ReqErr::BadRequest); }

    let line = req_line.trim_end_matches(&['\r', '\n'][..]);
    let mut parts = line.split(' ');
    let method = parts.next().filter(|s| !s.is_empty()).ok_or(ReqErr::BadRequest)?;
    let target = parts.next().filter(|s| !s.is_empty()).ok_or(ReqErr::BadRequest)?;
    let version = parts.next().filter(|s| !s.is_empty()).ok_or(ReqErr::BadRequest)?;
    if parts.next().is_some() { return Err(ReqErr::BadRequest); }
    if version != "HTTP/1.1" && version != "HTTP/1.0" {
        return Err(if version.starts_with("HTTP/") { ReqErr::Version } else { ReqErr::BadRequest });
    }

    let mut has_host = false;
    let mut ended = false;
    let mut hdr = String::new();
    for _ in 0..128 {
        hdr.clear();
        match reader.read_line(&mut hdr) {
            Ok(0) | Err(_) => return Err(ReqErr::Close),
            Ok(_) if hdr == "\r\n" || hdr == "\n" => { ended = true; break; }
            Ok(_) => {
                if !hdr.ends_with('\n') { return Err(ReqErr::BadRequest); }
                if let Some((name, _)) = hdr.split_once(':') {
                    if name.trim().eq_ignore_ascii_case("host") { has_host = true; }
                } else {
                    return Err(ReqErr::BadRequest);
                }
            }
        }
    }
    if !ended { return Err(ReqErr::BadRequest); }
    if version == "HTTP/1.1" && !has_host { return Err(ReqErr::BadRequest); }
    Ok((method.to_string(), target.to_string()))
}

fn handle(mut stream: TcpStream, root: &Path) {
    let _ = stream.set_write_timeout(Some(IO_TIMEOUT));
    let _ = stream.set_nodelay(true);

    let (method, target) = match read_request(&stream) {
        Ok(r) => r,
        Err(ReqErr::Close) => return,
        Err(ReqErr::BadRequest) => {
            write_status(&mut stream, "400 Bad Request", "Content-Type: text/plain; charset=utf-8\r\n", 11, b"Bad Request", false);
            return;
        }
        Err(ReqErr::Version) => {
            write_status(&mut stream, "505 HTTP Version Not Supported", "", 0, b"", false);
            return;
        }
    };

    if method != "GET" && method != "HEAD" {
        write_status(&mut stream, "405 Method Not Allowed", "Allow: GET, HEAD\r\n", 0, b"", false);
        return;
    }
    let head_only = method == "HEAD";
    let raw_path = target.split('?').next().unwrap_or("/");
    let Some(path) = percent_decode(raw_path) else {
        write_status(&mut stream, "400 Bad Request", "Content-Type: text/plain; charset=utf-8\r\n", 11, b"Bad Request", head_only);
        return;
    };

    let (base, candidate) = if path == "/stav.json" {
        let data_dir = root.join("data");
        (data_dir.clone(), Some(data_dir.join("stav.json")))
    } else {
        let dist_dir = root.join("dist");
        let p = if path == "/" { "/index.html" } else { path.as_str() };
        (dist_dir.clone(), safe_join(&dist_dir, p))
    };

    let Some(file_path) = candidate else {
        write_status(&mut stream, "403 Forbidden", "", 0, b"", head_only);
        return;
    };

    // Guard against symlinks escaping base directory.
    let (Ok(canon_base), Ok(canon_file)) = (fs::canonicalize(&base), fs::canonicalize(&file_path)) else {
        let msg = "Nenájdené".as_bytes();
        write_status(&mut stream, "404 Not Found", "Content-Type: text/plain; charset=utf-8\r\n", msg.len(), msg, head_only);
        return;
    };
    if !canon_file.starts_with(&canon_base) {
        write_status(&mut stream, "403 Forbidden", "", 0, b"", head_only);
        return;
    }

    let Ok(meta) = fs::metadata(&canon_file) else {
        let msg = "Nenájdené".as_bytes();
        write_status(&mut stream, "404 Not Found", "Content-Type: text/plain; charset=utf-8\r\n", msg.len(), msg, head_only);
        return;
    };
    if !meta.is_file() {
        let msg = "Nenájdené".as_bytes();
        write_status(&mut stream, "404 Not Found", "Content-Type: text/plain; charset=utf-8\r\n", msg.len(), msg, head_only);
        return;
    }

    let mtime = meta.modified().unwrap_or(UNIX_EPOCH);
    let headers = format!(
        "Content-Type: {}\r\nCache-Control: {}\r\nX-Content-Type-Options: nosniff\r\nReferrer-Policy: no-referrer\r\nLast-Modified: {}\r\n",
        content_type(&canon_file),
        cache_control(&canon_file),
        http_date(mtime),
    );
    if head_only {
        write_status(&mut stream, "200 OK", &headers, meta.len() as usize, b"", true);
        return;
    }
    let Ok(body) = fs::read(&canon_file) else {
        let msg = "Nenájdené".as_bytes();
        write_status(&mut stream, "404 Not Found", "Content-Type: text/plain; charset=utf-8\r\n", msg.len(), msg, false);
        return;
    };
    write_status(&mut stream, "200 OK", &headers, body.len(), &body, false);
}

fn main() {
    let root = env::current_exe()
        .ok()
        .and_then(|p| p.parent().map(|d| d.to_path_buf()))
        .unwrap_or_else(|| env::current_dir().expect("cwd"));
    let port: u16 = env::var("PORT").ok().and_then(|v| v.parse().ok()).unwrap_or(8100);
    let hosts: Vec<String> = env::var("HOSTS")
        .unwrap_or_else(|_| "127.0.0.1".into())
        .split(',')
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .collect();

    let gate = Arc::new(Gate::new());
    let root = Arc::new(root);
    let mut handles = Vec::new();
    for host in hosts {
        let addr = format!("{host}:{port}");
        let listener = TcpListener::bind(&addr).unwrap_or_else(|e| panic!("bind {addr}: {e}"));
        println!("weft-prehlad na http://{addr}");
        let gate = Arc::clone(&gate);
        let root = Arc::clone(&root);
        handles.push(thread::spawn(move || {
            for stream in listener.incoming().flatten() {
                let guard = gate.acquire();
                let root = Arc::clone(&root);
                thread::spawn(move || {
                    let _g = guard;
                    handle(stream, &root);
                });
            }
        }));
    }
    for h in handles {
        let _ = h.join();
    }
}
