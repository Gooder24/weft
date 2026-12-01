// „Prejsť z Beeperu“ on this computer's own system with a made-up Beeper folder (the checks of the Electron shell's
// tests/beeper/desktop.cjs): a running Beeper is seen (Linux and macOS: its SingletonLock link to a live process;
// Windows: the lockfile it holds open), a closed one is copied, only the media files asked for are read from its
// cache, and Beeper's folder stays as it was. CI: .github/workflows/beeper-desktop.yml on Windows, macOS and Linux.
use std::{
    fs,
    path::{Path, PathBuf},
};
use weft_beeper::{Beeper, Found};

/// Beeper's files without its lock: name and size, `link` or `dir`.
fn tree(d: &Path) -> String {
    let mut out = vec![];
    fn walk(root: &Path, d: &Path, out: &mut Vec<String>) {
        for e in fs::read_dir(d).unwrap().flatten() {
            let p = e.path();
            let name = p.strip_prefix(root).unwrap().to_string_lossy().into_owned();
            if name == "SingletonLock" || name == "lockfile" {
                continue;
            }
            let m = fs::symlink_metadata(&p).unwrap();
            if m.file_type().is_symlink() {
                out.push(format!("{name}:link"));
            } else if m.is_dir() {
                out.push(format!("{name}:dir"));
                walk(root, &p, out);
            } else {
                out.push(format!("{name}:{}", m.len()));
            }
        }
    }
    walk(d, d, &mut out);
    out.sort();
    out.join("|")
}

fn copies(tmp: &Path) -> usize {
    fs::read_dir(tmp).unwrap().flatten().filter(|e| e.file_name().to_string_lossy().starts_with("weft-beeper-")).count()
}

fn link(to: &Path, at: &Path) -> bool {
    #[cfg(unix)]
    return std::os::unix::fs::symlink(to, at).is_ok();
    #[cfg(windows)]
    return std::os::windows::fs::symlink_file(to, at).is_ok(); // needs the right (developer mode or admin)
}

#[test]
fn beeper_folder() {
    let root = tempfile::tempdir().unwrap();
    let tmp: PathBuf = root.path().join("tmp");
    let dir = root.path().join("BeeperTexts");
    fs::create_dir_all(&tmp).unwrap();
    let leftover = tmp.join("weft-beeper-old");
    fs::create_dir(&leftover).unwrap();
    fs::write(leftover.join("index.db"), "old").unwrap();

    let mut b = Beeper::new(tmp.clone());
    b.sweep();
    assert!(!leftover.exists(), "a copy left by an earlier run is swept at start");
    assert_eq!(b.find(&dir).unwrap(), Found::None, "no Beeper on this computer: said so");

    let cache = dir.join("media").join("local.beeper.com");
    fs::create_dir_all(&cache).unwrap();
    fs::write(dir.join("index.db"), format!("SQLite format 3\0{}", "x".repeat(100))).unwrap();
    fs::write(dir.join("index.db-wal"), [0x37, 0x7f, 0x06, 0x82, 0x77, 0x61, 0x6c]).unwrap();
    fs::write(cache.join("u_photo1"), "photo-bytes-0123456789").unwrap();
    fs::write(dir.join("secret.txt"), "not for the app").unwrap();
    let linked = link(&dir.join("secret.txt"), &cache.join("u_link"));

    // Beeper running: its lock as Beeper (Chromium) keeps it on this system.
    #[cfg(windows)]
    let holder = {
        use std::os::windows::fs::OpenOptionsExt;
        fs::write(dir.join("lockfile"), "").unwrap();
        Some(fs::OpenOptions::new().read(true).write(true).share_mode(0).open(dir.join("lockfile")).unwrap())
    };
    #[cfg(unix)]
    {
        let host = { let o = std::process::Command::new("hostname").output().unwrap(); String::from_utf8(o.stdout).unwrap().trim().to_string() };
        std::os::unix::fs::symlink(format!("{host}-{}", std::process::id()), dir.join("SingletonLock")).unwrap();
    }
    let before = tree(&dir);
    assert_eq!(b.find(&dir).unwrap(), Found::Running, "a running Beeper is seen");
    assert_eq!(copies(&tmp), 0, "and nothing is copied");
    #[cfg(windows)]
    drop(holder);
    #[cfg(unix)]
    {
        // A lock left by a Beeper that crashed: a process that no longer runs.
        fs::remove_file(dir.join("SingletonLock")).unwrap();
        let mut child = std::process::Command::new("true").spawn().unwrap();
        let dead = child.id();
        child.wait().unwrap();
        let host = { let o = std::process::Command::new("hostname").output().unwrap(); String::from_utf8(o.stdout).unwrap().trim().to_string() };
        std::os::unix::fs::symlink(format!("{host}-{dead}"), dir.join("SingletonLock")).unwrap();
    }

    let Found::Copied(files) = b.find(&dir).unwrap() else { panic!("a closed Beeper is copied") };
    assert_eq!(files.get("index.db"), Some(&116));
    assert_eq!(files.get("index.db-wal"), Some(&7));
    let ids: Vec<String> = ["u_photo1", "u_missing", "../secret.txt", "..\\secret.txt", "u_link", ".hidden"].map(String::from).to_vec();
    let media = b.media(&ids).unwrap();
    assert_eq!(media.into_iter().collect::<Vec<_>>(), vec![("u_photo1".to_string(), 22)], "only cached files by their plain id, no link");
    assert_eq!(b.piece("index.db", 0, 15).unwrap(), b"SQLite format 3", "index.db is read from the copy");
    b.forget();
    assert_eq!(b.piece("media/u_photo1", 6, 5).unwrap(), b"bytes", "a media file is read in place after the copy is gone");
    for name in ["media/../secret.txt", "media/..\\secret.txt", "media/u_missing", "media/u_link", "index.db", "../index.db", "media/__proto__"] {
        assert!(b.piece(name, 0, 10).is_err(), "nothing else is read: {name}");
    }
    assert!(b.piece("media/u_photo1", 0, 0).is_err() && b.piece("media/u_photo1", 0, weft_beeper::PIECE_MAX + 1).is_err(), "length bounds");
    let photo = cache.join("u_photo1");
    let moved = dir.join("u_photo1.moved");
    if linked {
        fs::rename(&photo, &moved).unwrap();
        assert!(link(&dir.join("secret.txt"), &photo));
        assert!(b.piece("media/u_photo1", 0, 10).is_err(), "a listed file swapped for a link is not read");
        fs::remove_file(&photo).unwrap();
        fs::rename(&moved, &photo).unwrap();
    }
    fs::rename(&photo, &moved).unwrap();
    fs::write(&photo, "other-bytes-0123456789").unwrap();
    assert!(b.piece("media/u_photo1", 0, 10).is_err(), "a listed file replaced by another is not read");
    fs::remove_file(&photo).unwrap();
    fs::rename(&moved, &photo).unwrap();
    let old = cache.with_extension("com.old");
    fs::rename(&cache, &old).unwrap();
    fs::create_dir(&cache).unwrap();
    fs::write(&photo, "other-bytes-0123456789").unwrap();
    assert!(b.piece("media/u_photo1", 0, 10).is_err(), "a file in a cache folder put in its place is not read");
    fs::remove_dir_all(&cache).unwrap();
    fs::rename(&old, &cache).unwrap();
    assert_eq!(b.piece("media/u_photo1", 0, 5).unwrap(), b"photo", "the listed file itself is still read");
    assert_eq!(copies(&tmp), 0, "the copy is deleted");
    assert_eq!(tree(&dir), before, "Beeper's folder is as it was");
    b.find(&dir).unwrap();
    assert!(b.piece("media/u_photo1", 0, 5).is_err(), "a new find forgets the files listed before");
    drop(b);
    assert_eq!(copies(&tmp), 0, "quitting deletes the copy");
    if !linked {
        eprintln!("no symlink right: the link checks ran without a link");
    }
}
