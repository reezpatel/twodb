//! Reads the files of a folder that say how to work in it. They belong to others, so nothing in them may stop a session.
use rustix::fs::{Mode, OFlags};
use std::{
    fs::File,
    io::{self, Read},
    path::{Path, PathBuf},
};

/// Where files may be read.
#[derive(Clone, Default)]
pub struct Reach {
    /// Only below this folder, without links in its path. Everywhere, if not set.
    pub only: Option<PathBuf>,
}
impl Reach {
    /// `None`: there is no such file. At most `most` bytes of it, and whether that was all. Never waits for a pipe or a device.
    pub fn read(&self, path: &Path, most: usize) -> io::Result<Option<(String, bool)>> {
        let open = OFlags::RDONLY | OFlags::NONBLOCK | OFlags::CLOEXEC | OFlags::NOCTTY;
        let file = match rustix::fs::open(path, open, Mode::empty()).map_err(io::Error::from) {
            Err(e) if [io::ErrorKind::NotFound, io::ErrorKind::NotADirectory].contains(&e.kind()) => return Ok(None),
            f => File::from(f?),
        };
        if !file.metadata()?.is_file() {
            return Err(io::Error::other("it is not a file"));
        }
        // Looked up only now, so a link that changes meanwhile cannot lead out.
        if let Some(only) = &self.only
            && !real(&file)?.starts_with(only)
        {
            return Err(io::Error::other("it is outside of the folder"));
        }
        let mut data = vec![];
        file.take(most as u64 + 1).read_to_end(&mut data)?;
        let whole = data.len() <= most;
        data.truncate(most);
        if data.contains(&0) {
            return Err(io::Error::other("it is not a text"));
        }
        let mut text = String::from_utf8_lossy(&data).into_owned();
        if !whole {
            // The last character may be cut.
            text.truncate(text.trim_end_matches('\u{fffd}').len());
        }
        Ok(Some((text.trim_start_matches('\u{feff}').to_owned(), whole)))
    }
    pub fn covers(&self, path: &Path) -> bool {
        self.only.as_ref().is_none_or(|only| path.canonicalize().is_ok_and(|p| p.starts_with(only)))
    }
}

/// Where an open file really is.
#[cfg(target_os = "linux")]
fn real(f: &File) -> io::Result<PathBuf> {
    use std::os::fd::AsRawFd;
    std::fs::read_link(format!("/proc/self/fd/{}", f.as_raw_fd()))
}
#[cfg(target_os = "macos")]
fn real(f: &File) -> io::Result<PathBuf> {
    use std::os::unix::ffi::OsStringExt;
    Ok(std::ffi::OsString::from_vec(rustix::fs::getpath(f)?.into_bytes()).into())
}

/// From the folder up to the top of its repository. Only the folder, if it is in none.
pub fn levels(folder: &Path, reach: &Reach) -> Vec<PathBuf> {
    let up: Vec<_> = folder.ancestors().map(Path::to_path_buf).collect();
    let top = if reach.only.is_some() { None } else { up.iter().position(|p| p.join(".git").exists()) };
    up.into_iter().take(top.unwrap_or(0) + 1).collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{fs, os::unix::fs::symlink};

    #[test]
    fn only_inside() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().canonicalize().unwrap().join("in");
        fs::create_dir(&root).unwrap();
        fs::write(root.join("a"), "\u{feff}äb").unwrap();
        fs::write(dir.path().join("secret"), "x").unwrap();
        symlink("../secret", root.join("out")).unwrap();
        symlink("a", root.join("link")).unwrap();
        rustix::fs::mkfifoat(rustix::fs::CWD, root.join("pipe"), Mode::RUSR | Mode::WUSR).unwrap();
        let r = Reach { only: Some(root.clone()) };
        assert_eq!(r.read(&root.join("link"), 100).unwrap(), Some(("äb".into(), true)));
        // Cut in the middle of the character.
        assert_eq!(r.read(&root.join("a"), 4).unwrap(), Some((String::new(), false)));
        assert_eq!(r.read(&root.join("nothing"), 100).unwrap(), None);
        for bad in ["out", "../secret", "pipe", "."] {
            assert!(r.read(&root.join(bad), 100).is_err(), "{bad}");
        }
        assert!(Reach::default().read(&root.join("out"), 100).unwrap().is_some());
    }
}
