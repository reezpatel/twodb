use crate::{Error, ErrorCode, Result};
use std::{
    ffi::{CStr, CString, OsStr, OsString},
    fs::File,
    mem::MaybeUninit,
    os::{
        fd::{AsRawFd, FromRawFd, OwnedFd, RawFd},
        unix::ffi::{OsStrExt, OsStringExt},
    },
};

pub(crate) const NOFOLLOW: i32 = libc::O_NOFOLLOW | libc::O_CLOEXEC;

pub(crate) fn cstring(name: &OsStr) -> Result<CString> {
    CString::new(name.as_bytes()).map_err(|_| Error::new(ErrorCode::InvalidPath, "A host name contains a NUL byte."))
}

pub(crate) fn openat(parent: RawFd, name: &CStr, flags: i32, mode: libc::mode_t) -> Result<OwnedFd> {
    // SAFETY: `parent` is an owned/live descriptor, `name` is NUL terminated and remains alive for
    // the call. The returned descriptor is uniquely owned or -1 is checked before constructing it.
    let fd = unsafe { libc::openat(parent, name.as_ptr(), flags, mode) };
    if fd < 0 {
        return Err(last_error());
    }
    // SAFETY: a successful openat returned a new descriptor owned by this process.
    Ok(unsafe { OwnedFd::from_raw_fd(fd) })
}

pub(crate) fn open_dir(parent: RawFd, name: &CStr) -> Result<OwnedFd> {
    match openat(parent, name, libc::O_RDONLY | libc::O_DIRECTORY | NOFOLLOW, 0) {
        Err(e) if e.code() == ErrorCode::NotDirectory => {
            // Linux commonly uses ENOTDIR for O_DIRECTORY|O_NOFOLLOW on a symlink. Classify without
            // following it; the actual open above remains the security boundary.
            let stat = fstat_name(parent, name)?;
            if kind(&stat) == crate::EntryKind::Symlink {
                Err(Error::new(ErrorCode::Symlink, "Symbolic links are not followed by a mount."))
            } else {
                Err(e)
            }
        }
        result => result,
    }
}

pub(crate) fn open_root(path: &std::path::Path) -> Result<OwnedFd> {
    let path = CString::new(path.as_os_str().as_bytes())
        .map_err(|_| Error::new(ErrorCode::InvalidPath, "The approved root contains a NUL byte."))?;
    // Registration intentionally resolves an admin-approved symlink. It is the sole path-based
    // resolution; all subsequent mount operations are relative to this pinned descriptor.
    openat(libc::AT_FDCWD, &path, libc::O_RDONLY | libc::O_DIRECTORY | libc::O_CLOEXEC, 0)
}

pub(crate) fn fstat(fd: RawFd) -> Result<libc::stat> {
    let mut stat = MaybeUninit::uninit();
    // SAFETY: fstat writes one stat to valid writable memory and reads only the supplied live fd.
    if unsafe { libc::fstat(fd, stat.as_mut_ptr()) } < 0 {
        return Err(last_error());
    }
    // SAFETY: successful fstat initialized the entire returned stat.
    Ok(unsafe { stat.assume_init() })
}

pub(crate) fn fstat_name(parent: RawFd, name: &CStr) -> Result<libc::stat> {
    let mut stat = MaybeUninit::uninit();
    // SAFETY: pointers refer to live values for the syscall and no links are followed.
    if unsafe { libc::fstatat(parent, name.as_ptr(), stat.as_mut_ptr(), libc::AT_SYMLINK_NOFOLLOW) } < 0 {
        return Err(last_error());
    }
    // SAFETY: successful fstatat initialized the entire returned stat.
    Ok(unsafe { stat.assume_init() })
}

pub(crate) fn metadata(stat: &libc::stat) -> crate::Fingerprint {
    crate::Fingerprint {
        device: stat.st_dev,
        inode: stat.st_ino,
        size: stat.st_size.max(0) as u64,
        modified_ns: stat.st_mtime as i128 * 1_000_000_000 + stat.st_mtime_nsec as i128,
        changed_ns: stat.st_ctime as i128 * 1_000_000_000 + stat.st_ctime_nsec as i128,
        links: stat.st_nlink as u64,
    }
}

pub(crate) fn kind(stat: &libc::stat) -> crate::EntryKind {
    use crate::EntryKind::*;
    match stat.st_mode & libc::S_IFMT {
        libc::S_IFREG => File,
        libc::S_IFDIR => Directory,
        libc::S_IFLNK => Symlink,
        _ => Special,
    }
}

pub(crate) fn ensure_regular(stat: &libc::stat) -> Result<()> {
    match kind(stat) {
        crate::EntryKind::File if stat.st_nlink == 1 => Ok(()),
        crate::EntryKind::File => Err(Error::new(ErrorCode::Unsupported, "Writes to multiply-linked files are refused.")),
        crate::EntryKind::Symlink => Err(Error::new(ErrorCode::Symlink, "Symbolic links are not followed by a mount.")),
        _ => Err(Error::new(ErrorCode::NotRegularFile, "Only an unshared regular file can be used here.")),
    }
}

pub(crate) fn last_error() -> Error {
    let raw = std::io::Error::last_os_error();
    let code = match raw.raw_os_error() {
        Some(libc::ELOOP) => ErrorCode::Symlink,
        Some(libc::ENOENT) => ErrorCode::NotFound,
        Some(libc::ENOTDIR) => ErrorCode::NotDirectory,
        Some(libc::EEXIST) => ErrorCode::Conflict,
        Some(libc::ENAMETOOLONG) => ErrorCode::InvalidPath,
        Some(libc::EBUSY | libc::EXDEV) => ErrorCode::Conflict,
        _ => return Error::from_io(&raw),
    };
    Error::new(
        code,
        match code {
            ErrorCode::Symlink => "Symbolic links are not followed by a mount.",
            ErrorCode::NotFound => "The host entry does not exist.",
            ErrorCode::NotDirectory => "A mount parent is not a directory.",
            ErrorCode::Conflict => "The host operation conflicts with another entry.",
            ErrorCode::InvalidPath => "The host path is invalid.",
            _ => unreachable!(),
        },
    )
}

pub(crate) fn mkdir(parent: RawFd, name: &CStr) -> Result<()> {
    // SAFETY: parent is live and name is a terminated, valid string.
    if unsafe { libc::mkdirat(parent, name.as_ptr(), 0o700) } < 0 { Err(last_error()) } else { Ok(()) }
}

pub(crate) fn unlink(parent: RawFd, name: &CStr, directory: bool) -> Result<()> {
    let flags = if directory { libc::AT_REMOVEDIR } else { 0 };
    // SAFETY: pointers are valid for this one entry operation; there is no recursive host helper.
    if unsafe { libc::unlinkat(parent, name.as_ptr(), flags) } < 0 { Err(last_error()) } else { Ok(()) }
}

pub(crate) fn rename_no_replace(source_parent: RawFd, source: &CStr, dest_parent: RawFd, dest: &CStr) -> Result<()> {
    // SAFETY: all descriptors live for the call and strings are NUL terminated. Linux performs the
    // namespace operation atomically and RENAME_NOREPLACE prevents silent destination overwrite.
    if unsafe { libc::renameat2(source_parent, source.as_ptr(), dest_parent, dest.as_ptr(), libc::RENAME_NOREPLACE) } < 0 {
        Err(last_error())
    } else {
        Ok(())
    }
}

pub(crate) fn rename_replace(source_parent: RawFd, source: &CStr, dest_parent: RawFd, dest: &CStr) -> Result<()> {
    // SAFETY: all descriptors live for the call and strings are NUL terminated.
    if unsafe { libc::renameat(source_parent, source.as_ptr(), dest_parent, dest.as_ptr()) } < 0 { Err(last_error()) } else { Ok(()) }
}

pub(crate) struct ReadDir {
    fd: OwnedFd,
    buffer: Box<[u8]>,
    position: usize,
    available: usize,
    eof: bool,
}

impl ReadDir {
    pub(crate) fn new(fd: RawFd) -> Result<Self> {
        // A fresh openat(".") creates an independent open file description and directory offset;
        // dup/fcntl duplicates share offsets on Linux and are unsuitable for directory readers.
        let fd = open_dir(fd, cstring(OsStr::new("."))?.as_c_str())?;
        Ok(Self { fd, buffer: vec![0_u8; 32 * 1024].into_boxed_slice(), position: 0, available: 0, eof: false })
    }

    /// Reads at most `most` entries. Linux getdents64 supports native byte names without UTF-8.
    pub(crate) fn next(&mut self, most: usize) -> Result<Vec<(OsString, crate::EntryKind)>> {
        let mut result = Vec::with_capacity(most.min(1024));
        while result.len() < most && !self.eof {
            if self.position == self.available {
                // SAFETY: the buffer is valid and writable for its declared length; fd remains open.
                let count =
                    unsafe { libc::syscall(libc::SYS_getdents64, self.fd.as_raw_fd(), self.buffer.as_mut_ptr(), self.buffer.len()) };
                if count < 0 {
                    return Err(last_error());
                }
                if count == 0 {
                    self.eof = true;
                    break;
                }
                self.position = 0;
                self.available = count as usize;
            }
            let remaining = &self.buffer[self.position..self.available];
            // linux_dirent64: ino64, off64, unsigned short reclen, unsigned char type, char name[].
            if remaining.len() < 19 {
                return Err(Error::new(ErrorCode::Internal, "The host returned an invalid directory entry."));
            }
            let record_len = u16::from_ne_bytes([remaining[16], remaining[17]]) as usize;
            if record_len < 20 || record_len > remaining.len() {
                return Err(Error::new(ErrorCode::Internal, "The host returned an invalid directory entry."));
            }
            let dtype = remaining[18];
            let raw_name = &remaining[19..record_len];
            let name_len = raw_name.iter().position(|b| *b == 0).unwrap_or(raw_name.len());
            let name = &raw_name[..name_len];
            self.position += record_len;
            if name == b"." || name == b".." {
                continue;
            }
            let kind = match dtype {
                libc::DT_REG => crate::EntryKind::File,
                libc::DT_DIR => crate::EntryKind::Directory,
                libc::DT_LNK => crate::EntryKind::Symlink,
                libc::DT_UNKNOWN => crate::EntryKind::Unknown,
                _ => crate::EntryKind::Special,
            };
            result.push((OsString::from_vec(name.to_vec()), kind));
        }
        Ok(result)
    }

    pub(crate) fn as_raw_fd(&self) -> RawFd {
        self.fd.as_raw_fd()
    }
}

pub(crate) fn clear_nonblocking(fd: RawFd) -> Result<()> {
    // SAFETY: fcntl reads/updates descriptor status flags for this live fd, with no pointer arguments.
    let flags = unsafe { libc::fcntl(fd, libc::F_GETFL) };
    if flags < 0 {
        return Err(last_error());
    }
    // SAFETY: F_SETFL accepts the returned integer flags; O_NONBLOCK is the only changed bit.
    if unsafe { libc::fcntl(fd, libc::F_SETFL, flags & !libc::O_NONBLOCK) } < 0 { Err(last_error()) } else { Ok(()) }
}

pub(crate) fn sync_file(file: &File) -> Result<()> {
    file.sync_all().map_err(|e| Error::from_io(&e))
}

pub(crate) fn dup_fd(fd: RawFd) -> Result<OwnedFd> {
    // SAFETY: fcntl with F_DUPFD_CLOEXEC duplicates the descriptor or fails; no borrowed pointer.
    let copy = unsafe { libc::fcntl(fd, libc::F_DUPFD_CLOEXEC, 3) };
    if copy < 0 {
        Err(last_error())
    } else {
        // SAFETY: a successful F_DUPFD_CLOEXEC returns a newly owned descriptor.
        Ok(unsafe { OwnedFd::from_raw_fd(copy) })
    }
}

pub(crate) fn fsync_parent(fd: RawFd) -> Result<()> {
    // SAFETY: fd is a live directory descriptor; fsync reads no raw pointers.
    if unsafe { libc::fsync(fd) } < 0 { Err(last_error()) } else { Ok(()) }
}

pub(crate) fn file_from_fd(fd: OwnedFd) -> File {
    File::from(fd)
}
