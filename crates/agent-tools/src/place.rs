//! Finds files. Every path is followed here step by step, from one open folder to the next, and links are read instead of followed
//! by the system. So a link that is made or changed meanwhile cannot lead out of the folder, on every system.
use rustix::{
    fd::OwnedFd,
    fs::{AtFlags, CWD, FileType, Mode, OFlags, Stat, fstat, mkdirat, openat, readlinkat, statat},
    io::Errno,
};
use std::{
    collections::VecDeque,
    ffi::{OsStr, OsString},
    fs::File,
    io,
    os::unix::ffi::OsStringExt,
    path::{Component, Path, PathBuf},
};

const MAX_LINKS: usize = 40;
#[cfg(any(target_os = "linux", target_os = "android"))]
const STEP: OFlags = OFlags::PATH;
#[cfg(not(any(target_os = "linux", target_os = "android")))]
const STEP: OFlags = OFlags::RDONLY;

/// Where paths start, and whether they may leave.
pub struct Places {
    /// As it was given, and without links.
    given: PathBuf,
    pub root: PathBuf,
    inside_only: bool,
    outputs: PathBuf,
}

/// A file or folder that was found, or the place where a new one can be made.
pub struct Spot {
    /// Open. If `name` is `None`, it is the folder itself.
    pub dir: OwnedFd,
    pub name: Option<OsString>,
    /// Without links.
    pub path: PathBuf,
    /// `None`: there is nothing yet. Never a link.
    pub stat: Option<Stat>,
}

#[derive(Clone, Copy, PartialEq)]
pub enum For {
    Reading,
    /// Folders on the way are made.
    Writing,
}

impl Places {
    pub fn new(folder: &Path, outputs: PathBuf, inside_only: bool) -> io::Result<Self> {
        let given = std::path::absolute(folder)?;
        let root = given.canonicalize()?;
        if !root.is_dir() {
            return Err(io::Error::from(io::ErrorKind::NotADirectory));
        }
        Ok(Places { given, root, inside_only, outputs: std::path::absolute(outputs)? })
    }

    /// Where long outputs of this session are.
    pub fn outputs(&self, session: &str) -> PathBuf {
        self.outputs.join(file_name(session))
    }

    pub fn find(&self, path: &str, session: &str, why: For) -> Result<Spot, String> {
        let out = || format!("{path} is outside of the folder {}. Only files inside of it can be used here.", self.root.display());
        let full = self.full(path)?;
        if !self.inside_only {
            return walk(Path::new("/"), &full, false, why).map_err(|e| says(path, e));
        }
        let mut found = [&self.given, &self.root].into_iter().find_map(|r| Some((self.root.clone(), full.strip_prefix(r).ok()?.to_owned())));
        if found.is_none() && why == For::Reading {
            let own = self.outputs(session);
            found = full.strip_prefix(&own).ok().map(|p| (own.clone(), p.to_owned()));
        }
        let (root, rest) = found.ok_or_else(out)?;
        walk(&root, &rest, true, why).map_err(|e| if e.raw_os_error() == Some(Errno::XDEV.raw_os_error()) {
            format!("{path} leads out of the folder {}, with `..` or a link. Only files inside of it can be used here.", self.root.display())
        } else {
            says(path, e)
        })
    }
    fn full(&self, path: &str) -> Result<PathBuf, String> {
        if path.is_empty() {
            return Err("The path is empty.".into());
        }
        let p = Path::new(path);
        match p.strip_prefix("~") {
            Ok(rest) => Ok(std::env::home_dir().ok_or("The home folder is not known.")?.join(rest)),
            Err(_) => Ok(self.given.join(p)),
        }
    }

    /// Short for files in the folder.
    pub fn show(&self, path: &Path) -> String {
        match path.strip_prefix(&self.root) {
            Ok(p) if p.as_os_str().is_empty() => ".".into(),
            Ok(p) => p.display().to_string(),
            Err(_) => path.display().to_string(),
        }
    }
    /// The folder and those above, down from that of the repository or project. Their ignore rules count too.
    pub fn above(&self, path: &Path) -> Vec<PathBuf> {
        // With `inside_only`, nothing above the folder may be looked at.
        let repository = path.ancestors().find(|p| !self.inside_only && p.join(".git").symlink_metadata().is_ok());
        let top = repository.unwrap_or(if path.starts_with(&self.root) { &self.root } else { path });
        let mut all: Vec<_> = path.ancestors().take_while(|p| p.starts_with(top)).map(Path::to_owned).collect();
        all.reverse();
        all
    }
    /// A folder that `above` gave.
    pub fn open_above(&self, path: &Path) -> Option<OwnedFd> {
        let spot = match path.strip_prefix(&self.root) {
            Ok(rest) => walk(&self.root, rest, true, For::Reading),
            Err(_) if self.inside_only => return None,
            Err(_) => walk(Path::new("/"), path, false, For::Reading),
        };
        spot.ok()?.folder().ok()
    }
}

/// `beneath`: neither `..` nor a link may leave `root`. This is an error `XDEV`, as from the system.
fn walk(root: &Path, path: &Path, beneath: bool, why: For) -> io::Result<Spot> {
    let first = openat(CWD, root, STEP | OFlags::DIRECTORY | OFlags::CLOEXEC, Mode::empty())?;
    // Going up means going back to a folder that is already open.
    let mut way = vec![(first, root.to_owned())];
    let mut todo = VecDeque::new();
    add(&mut todo, path);
    let mut links = 0;
    while let Some(part) = todo.pop_front() {
        if part == ".." {
            match way.len() {
                1 if beneath => return Err(Errno::XDEV.into()),
                1 => {}
                _ => drop(way.pop()),
            }
            continue;
        }
        let (here, at) = way.last().expect("the first one stays");
        let stat = match statat(here, &part, AtFlags::SYMLINK_NOFOLLOW) {
            Ok(s) => Some(s),
            Err(Errno::NOENT) => None,
            Err(e) => return Err(e.into()),
        };
        let kind = stat.as_ref().map(kind);
        if kind == Some(FileType::Symlink) {
            links += 1;
            if links > MAX_LINKS {
                return Err(Errno::LOOP.into());
            }
            let to = PathBuf::from(OsString::from_vec(readlinkat(here, &part, vec![])?.into_bytes()));
            if to.is_absolute() {
                if beneath {
                    return Err(Errno::XDEV.into());
                }
                way.truncate(1);
            }
            add(&mut todo, &to);
            continue;
        }
        let path = at.join(&part);
        if todo.is_empty() {
            let dir = way.pop().expect("the first one stays").0;
            return Ok(Spot { dir, name: Some(part), path, stat });
        }
        if kind.is_none() {
            if why == For::Reading {
                return Err(Errno::NOENT.into());
            }
            match mkdirat(here, &part, Mode::from_raw_mode(0o777)) {
                Ok(()) | Err(Errno::EXIST) => {}
                Err(e) => return Err(e.into()),
            }
        }
        // Fails if it became a link meanwhile.
        let next = openat(here, &part, STEP | OFlags::DIRECTORY | OFlags::NOFOLLOW | OFlags::CLOEXEC, Mode::empty())?;
        way.push((next, path));
    }
    let (dir, path) = way.pop().expect("the first one stays");
    let stat = Some(fstat(&dir)?);
    Ok(Spot { dir, name: None, path, stat })
}
/// Puts the steps of `path` before those that are left.
fn add(todo: &mut VecDeque<OsString>, path: &Path) {
    for c in path.components().rev() {
        match c {
            Component::Normal(n) => todo.push_front(n.to_owned()),
            Component::ParentDir => todo.push_front("..".into()),
            _ => {}
        }
    }
}

pub fn kind(s: &Stat) -> FileType {
    FileType::from_raw_mode(s.st_mode)
}

impl Spot {
    pub fn kind(&self) -> Option<FileType> {
        self.stat.as_ref().map(kind)
    }
    /// Only ordinary files. `shown` is the path for messages.
    pub fn open(&self, shown: &str) -> Result<File, String> {
        match self.kind() {
            None => Err(says(shown, Errno::NOENT.into())),
            Some(FileType::Directory) => Err(format!("{shown} is a folder. Use `list` to see what is in it.")),
            Some(FileType::RegularFile) => open_file(&self.dir, self.name.as_deref().unwrap_or(OsStr::new("."))).map_err(|e| says(shown, e)),
            Some(_) => Err(special(shown)),
        }
    }
    /// For reading its entries.
    pub fn folder(&self) -> io::Result<OwnedFd> {
        open_folder(&self.dir, self.name.as_deref().unwrap_or(OsStr::new(".")))
    }
}
pub fn open_folder(dir: &OwnedFd, name: &OsStr) -> io::Result<OwnedFd> {
    Ok(openat(dir, name, OFlags::RDONLY | OFlags::DIRECTORY | OFlags::NOFOLLOW | OFlags::CLOEXEC, Mode::empty())?)
}
/// Look at its kind before: opening a device can already do something. It never waits, whatever it is.
pub fn open_file(dir: &OwnedFd, name: &OsStr) -> io::Result<File> {
    let f = openat(dir, name, OFlags::RDONLY | OFlags::NOFOLLOW | OFlags::NONBLOCK | OFlags::CLOEXEC | OFlags::NOCTTY, Mode::empty())?;
    if kind(&fstat(&f)?) != FileType::RegularFile {
        return Err(io::Error::other("it is not an ordinary file any more"));
    }
    Ok(f.into())
}

pub fn special(shown: &str) -> String {
    format!("{shown} is not an ordinary file, but a device, pipe or socket. It was not opened.")
}
pub fn says(shown: &str, e: io::Error) -> String {
    match e.kind() {
        io::ErrorKind::NotFound => format!("{shown} does not exist."),
        io::ErrorKind::PermissionDenied => format!("{shown}: no permission."),
        io::ErrorKind::NotADirectory => format!("{shown}: a part of this path is not a folder."),
        _ if e.raw_os_error() == Some(Errno::LOOP.raw_os_error()) => format!("{shown}: too many links, or they go in a circle."),
        _ => format!("{shown}: {e}."),
    }
}

/// An id as the name of a file. Different ids give different names.
pub fn file_name(id: &str) -> String {
    let ok = |c: char| c.is_ascii_alphanumeric() || c == '-' || c == '_';
    if !id.is_empty() && id.len() <= 100 && id.chars().all(ok) {
        return id.into();
    }
    use std::hash::{DefaultHasher, Hash, Hasher};
    let mut h = DefaultHasher::new();
    id.hash(&mut h);
    let plain: String = id.chars().take(60).map(|c| if ok(c) { c } else { '_' }).collect();
    format!("{plain}.{:016x}", h.finish())
}
