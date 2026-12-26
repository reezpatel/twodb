//! Replaces a file at once, and never one that somebody changed meanwhile.
use crate::place::{Spot, open_file, open_folder, says};
use rustix::{
    fd::OwnedFd,
    fs::{Access, AtFlags, FlockOperation, Gid, Mode, OFlags, RenameFlags, Uid, XattrFlags, accessat, fchmod, fchown, fgetxattr, flistxattr, flock, fsetxattr, fstat, openat,
         renameat, renameat_with, statat, unlinkat},
    io::Errno,
};
use std::{
    ffi::OsStr,
    fs::File,
    hash::{BuildHasher, RandomState},
    io::{self, Read, Write},
    time::{Duration, Instant},
};

/// Bigger files are not changed, only read.
pub const MAX_FILE: u64 = 50_000_000;
/// A save takes some milliseconds, on a slow and busy disk perhaps a second.
const PATIENCE: Duration = Duration::from_secs(30);

/// The whole file, for changing it.
pub fn load(spot: &Spot, shown: &str) -> Result<(File, Vec<u8>), String> {
    let f = spot.open(shown)?;
    let mut data = vec![];
    (&f).take(MAX_FILE + 1).read_to_end(&mut data).map_err(|e| says(shown, e))?;
    if data.len() as u64 > MAX_FILE {
        return Err(format!("{shown} is larger than {} MB. This tool cannot change it.", MAX_FILE / 1_000_000));
    }
    Ok((f, data))
}

/// `old` is what was there, or `None` for a new file. If there is something else now, nothing is changed.
pub fn save(spot: &Spot, shown: &str, old: Option<(&File, &[u8])>, new: &[u8]) -> Result<(), String> {
    save_with(spot, shown, old, new, true)
}
/// `swaps`: the disk can exchange two files. Not all can.
fn save_with(spot: &Spot, shown: &str, old: Option<(&File, &[u8])>, new: &[u8], swaps: bool) -> Result<(), String> {
    let name = spot.name.as_deref().ok_or_else(|| format!("{shown} is a folder."))?;
    let failed = |e: io::Error| format!("{} Nothing was changed.", says(shown, e));
    let changed = || format!("{shown} was changed by somebody else just now. Nothing was changed. Read it again first.");
    if old.is_some() && accessat(&spot.dir, name, Access::WRITE_OK, AtFlags::empty()).is_err() {
        return Err(format!("{shown} is read-only. Nothing was changed."));
    }
    // One after the other. Otherwise somebody could build on a version that is just being taken back.
    let _turn = turn(&spot.dir, PATIENCE).map_err(|()| format!("Others are saving files in the folder of {shown} all the time. Nothing was changed. Try it again."))?;
    let mut temp = Temp::new(&spot.dir, if old.is_some() { 0o600 } else { 0o666 })
        .map_err(|e| format!("No file can be made in the folder of {shown}, which is needed to save it safely: {e}. Nothing was changed."))?;
    temp.file.write_all(new).map_err(failed)?;
    if let Some((f, _)) = old {
        keep_rights(f, &temp.file).map_err(failed)?;
    }
    temp.file.sync_all().map_err(failed)?;

    let Some((_, old)) = old else {
        return match temp.rename(name, RenameFlags::NOREPLACE, swaps) {
            Ok(()) => Ok(()),
            Err(Errno::EXIST) => Err(changed()),
            Err(e) if cannot(e) => match statat(&spot.dir, name, AtFlags::SYMLINK_NOFOLLOW) {
                Err(Errno::NOENT) => temp.replace(name).map_err(failed),
                _ => Err(changed()),
            },
            Err(e) => Err(failed(e.into())),
        };
    };
    match temp.rename(name, RenameFlags::EXCHANGE, swaps) {
        Ok(()) => {}
        Err(e) if cannot(e) => {
            // Looks as late as possible.
            return if same(&spot.dir, name, old) { temp.replace(name).map_err(failed) } else { Err(changed()) };
        }
        Err(Errno::NOENT) => return Err(changed()),
        Err(e) => return Err(failed(e.into())),
    }
    // What was there is now in our file. If that is not what we know, it goes back.
    if same(&spot.dir, OsStr::new(&temp.name), old) {
        return Ok(());
    }
    let back = temp.rename(name, RenameFlags::EXCHANGE, true);
    if back.is_ok() && same(&spot.dir, OsStr::new(&temp.name), new) {
        return Err(changed());
    }
    temp.stays = true;
    if back.is_ok() {
        // Meanwhile somebody saved once more, over ours. The newest version belongs there.
        let _ = temp.rename(name, RenameFlags::EXCHANGE, true);
    }
    Err(format!("{shown} was changed by somebody else at the same time. Another version of it is in the file {} beside it. Look at both.", temp.name))
}
/// Holds a lock on the folder, which other programs with these tools respect too. An error if others have it for too long: without it,
/// one of the changes could be lost. `None` if there are no locks on this disk.
fn turn(dir: &OwnedFd, patience: Duration) -> Result<Option<OwnedFd>, ()> {
    let Ok(dir) = open_folder(dir, OsStr::new(".")) else { return Ok(None) };
    let end = Instant::now() + patience;
    loop {
        match flock(&dir, FlockOperation::NonBlockingLockExclusive) {
            Ok(()) => return Ok(Some(dir)),
            Err(Errno::WOULDBLOCK | Errno::INTR) if Instant::now() < end => std::thread::sleep(Duration::from_millis(5)),
            Err(Errno::WOULDBLOCK | Errno::INTR) => return Err(()),
            Err(_) => return Ok(None),
        }
    }
}
fn cannot(e: Errno) -> bool {
    [Errno::INVAL, Errno::NOSYS, Errno::NOTSUP, Errno::OPNOTSUPP, Errno::PERM].contains(&e)
}
fn same(dir: &OwnedFd, name: &OsStr, expected: &[u8]) -> bool {
    let mut now = vec![];
    let read = open_file(dir, name).and_then(|f| f.take(expected.len() as u64 + 1).read_to_end(&mut now));
    read.is_ok() && now == expected
}

/// Owner, permissions and further attributes, e.g. access lists.
fn keep_rights(from: &File, to: &File) -> io::Result<()> {
    let (old, new) = (fstat(from)?, fstat(to)?);
    if (old.st_uid, old.st_gid) != (new.st_uid, new.st_gid) {
        let (user, group) = (Uid::from_raw(old.st_uid), Gid::from_raw(old.st_gid));
        // Only root may give a file away. At least the group should stay.
        if fchown(to, Some(user), Some(group)).is_err() {
            let _ = fchown(to, None, Some(group));
        }
    }
    let mut names = Vec::with_capacity(64 * 1024);
    if flistxattr(from, rustix::buffer::spare_capacity(&mut names)).is_ok() {
        for name in names.split(|b| *b == 0).filter(|n| !n.is_empty()) {
            let mut value = Vec::with_capacity(64 * 1024);
            if fgetxattr(from, name, rustix::buffer::spare_capacity(&mut value)).is_ok() {
                let _ = fsetxattr(to, name, &value, XattrFlags::empty());
            }
        }
    }
    let now = fstat(to)?;
    let kept = (old.st_uid, old.st_gid) == (now.st_uid, now.st_gid);
    // Last, as a new owner takes some of them away.
    Ok(fchmod(to, Mode::from_raw_mode(rights(old.st_mode as u32, kept) as _))?)
}
/// A program that runs as its owner must not become one that runs as somebody else.
fn rights(mode: u32, same_owner: bool) -> u32 {
    if same_owner { mode & 0o7777 } else { mode & 0o1777 }
}

/// A file beside the real one. It is removed in the end, if it is still there.
struct Temp<'a> {
    dir: &'a OwnedFd,
    name: String,
    file: File,
    stays: bool,
}
impl<'a> Temp<'a> {
    fn new(dir: &'a OwnedFd, mode: u32) -> io::Result<Self> {
        let name = format!(".saving-{:016x}.tmp", RandomState::new().hash_one(0));
        let flags = OFlags::WRONLY | OFlags::CREATE | OFlags::EXCL | OFlags::NOFOLLOW | OFlags::CLOEXEC;
        let file = openat(dir, &name, flags, Mode::from_raw_mode(mode as _))?.into();
        Ok(Temp { dir, name, file, stays: false })
    }
    fn rename(&self, to: &OsStr, how: RenameFlags, swaps: bool) -> Result<(), Errno> {
        if swaps { renameat_with(self.dir, &self.name, self.dir, to, how) } else { Err(Errno::NOSYS) }
    }
    fn replace(&self, to: &OsStr) -> io::Result<()> {
        Ok(renameat(self.dir, &self.name, self.dir, to)?)
    }
}
impl Drop for Temp<'_> {
    fn drop(&mut self) {
        if !self.stays {
            let _ = unlinkat(self.dir, &self.name, AtFlags::empty());
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::place::{For, Places};
    use std::fs;

    #[test]
    fn rights_of_another_owner() {
        assert_eq!((rights(0o104755, true), rights(0o106755, false)), (0o4755, 0o755));
    }
    /// Nobody goes on without the lock.
    #[test]
    fn waits_for_its_turn() {
        let t = tempfile::tempdir().unwrap();
        let places = Places::new(t.path(), t.path().join("out"), false).unwrap();
        let spot = places.find("a", "s", For::Writing).unwrap();
        let first = turn(&spot.dir, Duration::ZERO).unwrap();
        assert!(first.is_some());
        assert!(turn(&spot.dir, Duration::from_millis(20)).is_err());
        drop(first);
        assert!(turn(&spot.dir, Duration::ZERO).unwrap().is_some());
    }
    /// Somebody saves between our look and our save.
    #[test]
    fn changed_in_the_last_moment() {
        for swaps in [true, false] {
            let t = tempfile::tempdir().unwrap();
            let places = Places::new(t.path(), t.path().join("out"), false).unwrap();
            let find = |n: &str| places.find(n, "s", For::Writing).unwrap();
            fs::write(t.path().join("a"), "mine").unwrap();
            let (f, old) = load(&find("a"), "a").unwrap();
            fs::write(t.path().join("a"), "theirs").unwrap();
            let e = save_with(&find("a"), "a", Some((&f, &old)), b"new", swaps).unwrap_err();
            assert!(e.contains("changed by somebody else"), "{e}");
            assert_eq!(fs::read(t.path().join("a")).unwrap(), b"theirs");

            // The same for a file that should be new.
            let spot = find("b");
            fs::write(t.path().join("b"), "theirs").unwrap();
            assert!(save_with(&spot, "b", None, b"new", swaps).is_err());
            assert_eq!(fs::read(t.path().join("b")).unwrap(), b"theirs");

            // And one that is gone, or a link by now.
            let (f, old) = load(&find("a"), "a").unwrap();
            fs::remove_file(t.path().join("a")).unwrap();
            assert!(save_with(&find("a"), "a", Some((&f, &old)), b"new", swaps).is_err());
            let spot = find("a");
            std::os::unix::fs::symlink("b", t.path().join("a")).unwrap();
            assert!(save_with(&spot, "a", Some((&f, &old)), b"new", swaps).is_err());
            assert_eq!(fs::read_link(t.path().join("a")).unwrap().to_str(), Some("b"));
            assert_eq!(fs::read(t.path().join("b")).unwrap(), b"theirs");

            let (f, old) = load(&find("b"), "b").unwrap();
            save_with(&find("b"), "b", Some((&f, &old)), b"new", swaps).unwrap();
            assert_eq!(fs::read(t.path().join("b")).unwrap(), b"new");
            save_with(&find("c"), "c", None, b"c", swaps).unwrap();
            assert_eq!(fs::read(t.path().join("c")).unwrap(), b"c");
            assert_eq!(fs::read_dir(t.path()).unwrap().count(), 3, "no temporary files are left");
        }
    }
}
