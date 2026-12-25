//! Opens files step by step, and never through a link that somebody put on the way.
use super::{Inner, Result, path_wrong};
use rustix::{
    fd::OwnedFd,
    fs::{CWD, FileType, Mode, OFlags, fstat, mkdirat, openat},
    io::Errno,
};
use std::{
    ffi::OsStr,
    fs::File,
    io::{self, Read},
    os::unix::ffi::OsStrExt,
    path::Path,
};
use worker_api::WorkerError;

/// Folders on the way need not be readable.
#[cfg(any(target_os = "linux", target_os = "android"))]
const STEP: OFlags = OFlags::PATH;
#[cfg(not(any(target_os = "linux", target_os = "android")))]
const STEP: OFlags = OFlags::RDONLY;
const FOLDER: OFlags = STEP.union(OFlags::DIRECTORY).union(OFlags::NOFOLLOW).union(OFlags::CLOEXEC);

/// Goes through the folders below one, and keeps those open that lead to the last file.
pub struct Steps(Vec<(Vec<u8>, OwnedFd)>);
impl Steps {
    pub fn new(top: &Path) -> io::Result<Self> {
        Ok(Steps(vec![(vec![], openat(CWD, top, FOLDER, Mode::empty())?)]))
    }
    /// The open folder of `path`, and its name in there. `make`: folders on the way are made.
    pub fn at<'a>(&mut self, path: &'a [u8], make: bool) -> io::Result<(&OwnedFd, &'a OsStr)> {
        let mut parts: Vec<&[u8]> = path.split(|b| *b == b'/').collect();
        let name = parts.pop().unwrap_or_default();
        let same = parts.iter().zip(&self.0[1..]).take_while(|(a, b)| **a == b.0).count();
        self.0.truncate(same + 1);
        for part in &parts[same..] {
            let here = &self.0.last().expect("the first one stays").1;
            let part_name = OsStr::from_bytes(part);
            if make {
                match mkdirat(here, part_name, Mode::from_raw_mode(0o777)) {
                    Ok(()) | Err(Errno::EXIST) => {}
                    Err(e) => return Err(e.into()),
                }
            }
            let next = openat(here, part_name, FOLDER, Mode::empty())?;
            self.0.push((part.to_vec(), next));
        }
        Ok((&self.0.last().expect("the first one stays").1, OsStr::from_bytes(name)))
    }
    /// After folders were removed.
    pub fn forget(&mut self) {
        self.0.truncate(1);
    }
}

/// Only an ordinary file. It never waits, whatever it is.
pub fn open_in(dir: &OwnedFd, name: &OsStr) -> io::Result<File> {
    let f = openat(dir, name, OFlags::RDONLY | OFlags::NOFOLLOW | OFlags::NONBLOCK | OFlags::NOCTTY | OFlags::CLOEXEC, Mode::empty())?;
    if FileType::from_raw_mode(fstat(&f)?.st_mode) != FileType::RegularFile {
        return Err(io::Error::other("it is not an ordinary file"));
    }
    Ok(f.into())
}
/// There is nothing: also if a part of the way is a file or a link.
pub fn gone(e: &io::Error) -> bool {
    [Errno::NOENT, Errno::NOTDIR, Errno::LOOP].iter().any(|n| e.raw_os_error() == Some(n.raw_os_error()))
}
pub fn says(shown: &str, e: &io::Error) -> WorkerError {
    match e.kind() {
        io::ErrorKind::NotFound => path_wrong(shown, "It does not exist."),
        io::ErrorKind::PermissionDenied => path_wrong(shown, "No permission."),
        _ => path_wrong(shown, &format!("{e}.")),
    }
}

impl Inner {
    /// A file, also through links as long as they stay where files may be used.
    pub fn open(&self, folder: &Path, path: &str) -> Result<File> {
        let full = self.full(path, Some(folder))?.canonicalize().map_err(|e| says(path, &e))?;
        self.allowed(path, &full)?;
        if full.is_dir() {
            return Err(path_wrong(path, "It is a folder."));
        }
        // There are no links in it now. One that is made meanwhile is not followed.
        let top = self.s.root.as_deref().unwrap_or(Path::new("/"));
        let rest = full.strip_prefix(top).map_err(|_| path_wrong(path, "It cannot be used."))?;
        let open = || {
            let mut steps = Steps::new(top)?;
            let (dir, name) = steps.at(rest.as_os_str().as_bytes(), false)?;
            open_in(dir, name)
        };
        open().map_err(|e| says(path, &e))
    }
}
/// At most `most`, and whether there is more.
pub fn read(file: impl Read, most: u64) -> io::Result<(Vec<u8>, bool)> {
    let mut data = vec![];
    file.take(most.saturating_add(1)).read_to_end(&mut data)?;
    let more = data.len() as u64 > most;
    data.truncate(most as usize);
    Ok((data, more))
}
