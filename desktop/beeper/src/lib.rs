//! „Prejsť z Beeperu“ (`app/src/main/46-moving-over-from-beeper.ts`): Beeper Desktop's data folder on this computer. Its `index.db` (with the
//! `-wal` beside it) is copied while Beeper is closed, and the page sends the copy to the archive piece by piece, then
//! the photos and files of Beeper's media cache the archive asks for, read in place. Nothing in Beeper's folder is
//! changed; the copy is deleted when the page is done with it, at the next find, when Weft quits, and (after a crash)
//! at the next start.
//!
//! ```no_run
//! let mut b = weft_beeper::Beeper::new(std::env::temp_dir());
//! b.sweep();
//! if let weft_beeper::Found::Copied(files) = b.find(&weft_beeper::beeper_dir()).unwrap() { /* sizes by name */ }
//! ```

use std::{
    collections::BTreeMap,
    fs::{self, File},
    io::{self, Read, Seek, SeekFrom},
    path::{Path, PathBuf},
};

/// Where Beeper Desktop keeps its data on this system.
pub fn beeper_dir() -> PathBuf {
    let home = || PathBuf::from(std::env::var_os("HOME").or_else(|| std::env::var_os("USERPROFILE")).unwrap_or_default());
    if cfg!(windows) {
        PathBuf::from(std::env::var_os("APPDATA").unwrap_or_default()).join("BeeperTexts")
    } else if cfg!(target_os = "macos") {
        home().join("Library/Application Support/BeeperTexts")
    } else {
        home().join(".config/BeeperTexts")
    }
}

#[derive(Debug, PartialEq)]
pub enum Found {
    /// No `index.db` here.
    None,
    /// Beeper holds its single-instance lock: nothing was copied.
    Running,
    /// The copy, its files' sizes by name (`index.db`, and `index.db-wal` when it holds anything).
    Copied(BTreeMap<String, u64>),
}

/// What the page may read: one copy and one listing of Beeper's media cache at a time.
pub struct Beeper {
    tmp: PathBuf,
    copy: Option<(PathBuf, BTreeMap<String, u64>)>,
    cache: Option<Cache>,
}

struct Cache {
    source: PathBuf,
    /// The cache's real place (Beeper's folder may be a link, e.g. moved to another disk).
    real: Option<PathBuf>,
    /// Size and identity of each file listed, so a read gets that very file.
    media: BTreeMap<String, (u64, FileId)>,
}

/// Device and inode (Unix), volume and file index (Windows).
type FileId = (u64, u64);

/// A media id as the archive accepts it.
fn media_id_ok(id: &str) -> bool {
    let b = id.as_bytes();
    let ok = |c: u8, first: bool| c.is_ascii_alphanumeric() || c == b'_' || c == b'-' || (!first && c == b'.');
    !b.is_empty() && b.len() <= 200 && ok(b[0], true) && b[1..].iter().all(|&c| ok(c, false))
}

/// The most the page may read at once.
pub const PIECE_MAX: u64 = 64 << 20;

impl Default for Beeper {
    /// Copies in the system's temporary folder.
    fn default() -> Self {
        Self::new(std::env::temp_dir())
    }
}

impl Beeper {
    /// `tmp`: where copies go (the system's temporary folder).
    pub fn new(tmp: PathBuf) -> Self {
        Self { tmp, copy: None, cache: None }
    }

    /// Deletes copies an earlier run left behind (it crashed or was killed): they hold decrypted chats. One Weft runs
    /// at a time.
    pub fn sweep(&self) {
        let Ok(dir) = fs::read_dir(&self.tmp) else { return };
        for e in dir.flatten() {
            let path = e.path();
            if e.file_name().to_string_lossy().starts_with("weft-beeper-") && Some(&path) != self.copy.as_ref().map(|c| &c.0) {
                let _ = fs::remove_dir_all(&path);
            }
        }
    }

    /// Deletes the copy (beeper-done, quit).
    pub fn forget(&mut self) {
        if let Some((dir, _)) = self.copy.take() {
            let _ = fs::remove_dir_all(dir);
        }
    }

    /// Copies Beeper's index.db (and -wal) out of `dir` while Beeper is closed; forgets everything listed before.
    pub fn find(&mut self, dir: &Path) -> io::Result<Found> {
        self.forget();
        self.cache = None;
        self.sweep();
        if !dir.join("index.db").exists() {
            return Ok(Found::None);
        }
        if running(dir) {
            return Ok(Found::Running);
        }
        let copy = tempfile::Builder::new().prefix("weft-beeper-").tempdir_in(&self.tmp)?.keep();
        let mut files = BTreeMap::new();
        let copied = (|| -> io::Result<()> {
            for name in ["index.db", "index.db-wal"] {
                let from = dir.join(name);
                if !from.exists() {
                    continue;
                }
                fs::copy(&from, copy.join(name))?;
                let size = fs::metadata(copy.join(name))?.len();
                if size > 0 || name == "index.db" {
                    files.insert(name.to_string(), size); // an empty -wal holds nothing
                }
            }
            Ok(())
        })();
        if let Err(e) = copied {
            let _ = fs::remove_dir_all(&copy);
            return Err(e);
        }
        self.copy = Some((copy, files.clone()));
        self.cache = Some(Cache { source: dir.to_path_buf(), real: None, media: BTreeMap::new() });
        Ok(Found::Copied(files))
    }

    /// Which of these media ids Beeper's cache holds as plain files directly in it, with their sizes; only those can be
    /// read afterwards (at most 200 000 ids are looked at).
    pub fn media(&mut self, ids: &[String]) -> Result<BTreeMap<String, u64>, &'static str> {
        let cache = self.cache.as_mut().ok_or("No Beeper found")?;
        cache.real = fs::canonicalize(cache.source.join("media").join("local.beeper.com")).ok();
        cache.media.clear();
        let mut found = BTreeMap::new();
        if let Some(real) = &cache.real {
            for id in ids.iter().take(200_000).filter(|id| media_id_ok(id)) {
                if let Ok((_, size, fid)) = open_plain(&real.join(id)) {
                    if size > 0 {
                        found.insert(id.clone(), size);
                        cache.media.insert(id.clone(), (size, fid));
                    }
                }
            }
        }
        Ok(found)
    }

    /// `length` bytes from `offset` of `index.db`/`index.db-wal` (the copy) or `media/<id>` (in place, only the very
    /// file listed: one swapped for a link or another file since, or a folder above it replaced, is refused).
    pub fn piece(&self, name: &str, offset: u64, length: u64) -> Result<Vec<u8>, &'static str> {
        const NO: &str = "No such piece";
        if length == 0 || length > PIECE_MAX {
            return Err(NO);
        }
        let (mut file, size) = if let Some(id) = name.strip_prefix("media/") {
            let cache = self.cache.as_ref().ok_or(NO)?;
            let &(size, fid) = cache.media.get(id).ok_or(NO)?;
            let (file, _, now) = open_plain(&cache.real.as_ref().ok_or(NO)?.join(id)).map_err(|_| NO)?;
            if now != fid {
                return Err(NO);
            }
            (file, size)
        } else {
            let (dir, files) = self.copy.as_ref().ok_or(NO)?;
            let &size = files.get(name).ok_or(NO)?;
            (File::open(dir.join(name)).map_err(|_| NO)?, size)
        };
        let want = length.min(size.saturating_sub(offset));
        let mut buf = vec![0; want as usize];
        file.seek(SeekFrom::Start(offset)).map_err(|_| NO)?;
        file.read_exact(&mut buf).map_err(|_| NO)?;
        Ok(buf)
    }
}

impl Drop for Beeper {
    fn drop(&mut self) {
        self.forget();
    }
}

/// Opens a plain file for reading without following a link at its last step; its size and identity.
#[cfg(unix)]
fn open_plain(path: &Path) -> io::Result<(File, u64, FileId)> {
    use std::os::unix::fs::{MetadataExt, OpenOptionsExt};
    let file = fs::OpenOptions::new().read(true).custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK).open(path)?;
    let m = file.metadata()?;
    if !m.is_file() {
        return Err(io::Error::other("not a file"));
    }
    Ok((file, m.len(), (m.dev(), m.ino())))
}

#[cfg(windows)]
fn open_plain(path: &Path) -> io::Result<(File, u64, FileId)> {
    use std::os::windows::fs::OpenOptionsExt;
    const FILE_FLAG_OPEN_REPARSE_POINT: u32 = 0x0020_0000;
    let file = fs::OpenOptions::new().read(true).custom_flags(FILE_FLAG_OPEN_REPARSE_POINT).open(path)?;
    let m = file.metadata()?;
    if !m.is_file() || m.file_type().is_symlink() {
        return Err(io::Error::other("not a file"));
    }
    let info = winapi_util::file::information(&file)?;
    Ok((file, m.len(), (info.volume_serial_number(), info.file_index())))
}

/// Whether Beeper holds its single-instance lock: on Linux and macOS a link "<host>-<pid>" to a live process, on
/// Windows a lockfile it keeps open without sharing.
fn running(dir: &Path) -> bool {
    if let Ok(target) = fs::read_link(dir.join("SingletonLock")) {
        let target = target.to_string_lossy().into_owned();
        let Some((host, pid)) = target.rsplit_once('-') else { return true };
        let Ok(pid) = pid.parse::<i32>() else { return true };
        if host != hostname() {
            return true;
        }
        return alive(pid);
    }
    if !cfg!(windows) {
        return false;
    }
    match fs::OpenOptions::new().read(true).write(true).open(dir.join("lockfile")) {
        Ok(_) => false,
        // a sharing violation (32) or access denied (5): Beeper holds it
        Err(e) => matches!(e.raw_os_error(), Some(32) | Some(5)),
    }
}

#[cfg(unix)]
fn alive(pid: i32) -> bool {
    // SAFETY: kill with signal 0 only asks whether the process exists.
    unsafe { libc::kill(pid, 0) == 0 || io::Error::last_os_error().raw_os_error() == Some(libc::EPERM) }
}
#[cfg(not(unix))]
fn alive(_pid: i32) -> bool {
    true
}

#[cfg(unix)]
fn hostname() -> String {
    let mut buf = [0u8; 256];
    // SAFETY: the buffer is as long as said; gethostname NUL-terminates within it.
    if unsafe { libc::gethostname(buf.as_mut_ptr().cast(), buf.len()) } != 0 {
        return String::new();
    }
    let end = buf.iter().position(|&b| b == 0).unwrap_or(buf.len());
    String::from_utf8_lossy(&buf[..end]).into_owned()
}
#[cfg(not(unix))]
fn hostname() -> String {
    std::env::var("COMPUTERNAME").unwrap_or_default()
}

#[cfg(test)]
mod tests {
    #[test]
    fn media_ids() {
        for ok in ["u_photo1", "a", "A-b_c.d", "0.x"] {
            assert!(super::media_id_ok(ok), "{ok}");
        }
        for bad in ["", ".hidden", "../secret.txt", "..\\secret.txt", "a/b", "é", &"x".repeat(201)] {
            assert!(!super::media_id_ok(bad), "{bad}");
        }
    }
}
