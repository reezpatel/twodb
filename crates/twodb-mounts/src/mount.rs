use crate::{ByteRange, Error, ErrorCode, RangeError, RangeHeader, RelativePath, Result, linux};
use std::{
    ffi::{CString, OsStr},
    fmt,
    fs::File,
    io::{Read, Seek, SeekFrom, Write},
    os::fd::{AsRawFd, OwnedFd, RawFd},
    path::Path,
};

const READ_CHUNK: usize = 64 * 1024;
const TEMP_PREFIX: &str = ".twodb-upload-";

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum AccessMode {
    ReadOnly,
    ReadWrite,
}

/// A server-configured allowlist entry. Opening resolves an admin-approved root symlink once and
/// rejects the filesystem root. No plugin method can construct this from an ordinary request path.
pub struct AllowedRoot {
    root: OwnedFd,
    fingerprint: Fingerprint,
}

impl AllowedRoot {
    pub fn open(path: impl AsRef<Path>) -> Result<Self> {
        let root = linux::open_root(path.as_ref())?;
        let stat = linux::fstat(root.as_raw_fd())?;
        let fingerprint = linux::metadata(&stat);
        let filesystem_root = linux::open_root(Path::new("/"))?;
        let root_stat = linux::fstat(filesystem_root.as_raw_fd())?;
        if (fingerprint.device, fingerprint.inode) == (root_stat.st_dev, root_stat.st_ino) {
            return Err(Error::new(ErrorCode::InvalidPath, "The filesystem root cannot be an allowed mount root."));
        }
        Ok(Self { root, fingerprint })
    }

    /// Approves this allowed root or a no-follow descendant. The returned value owns an open
    /// descriptor, so a later pathname/symlink replacement cannot redirect mount registration.
    pub fn approve(&self, relative: &RelativePath, mode: AccessMode) -> Result<ApprovedRoot> {
        let mut current = linux::dup_fd(self.root.as_raw_fd())?;
        let current_stat = linux::fstat(current.as_raw_fd())?;
        if linux::metadata(&current_stat).identity() != self.fingerprint.identity() || current_stat.st_nlink == 0 {
            return Err(changed_root());
        }
        for component in relative.components() {
            current = linux::open_dir(current.as_raw_fd(), &linux::cstring(component)?)?;
        }
        let fingerprint = linux::metadata(&linux::fstat(current.as_raw_fd())?);
        Ok(ApprovedRoot { root: current, fingerprint, mode })
    }
}

impl fmt::Debug for AllowedRoot {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("AllowedRoot").field("fingerprint", &self.fingerprint).finish_non_exhaustive()
    }
}

/// A pinned descendant of a configured allowed root, created only by [`AllowedRoot::approve`].
pub struct ApprovedRoot {
    root: OwnedFd,
    fingerprint: Fingerprint,
    mode: AccessMode,
}

impl ApprovedRoot {
    pub fn mode(&self) -> AccessMode {
        self.mode
    }
}

impl fmt::Debug for ApprovedRoot {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("ApprovedRoot").field("fingerprint", &self.fingerprint).field("mode", &self.mode).finish_non_exhaustive()
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
#[non_exhaustive]
pub enum EntryKind {
    File,
    Directory,
    Symlink,
    Special,
    /// The directory API could not provide a type; `fstatat` is required before use.
    Unknown,
}

/// Race detector only, not a permanent node id or proof of content equality.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub struct Fingerprint {
    pub device: u64,
    pub inode: u64,
    pub size: u64,
    pub modified_ns: i128,
    pub changed_ns: i128,
    pub links: u64,
}

impl Fingerprint {
    /// Device+inode+link survival identifies the same open entry; directory timestamps change when
    /// children are created and therefore are not part of root identity.
    pub fn identity(self) -> (u64, u64, bool) {
        (self.device, self.inode, self.links != 0)
    }
}

/// An opened approved root. Operations never resolve an absolute child path.
pub struct Mount {
    root: OwnedFd,
    root_fingerprint: Fingerprint,
    mode: AccessMode,
}

impl fmt::Debug for Mount {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("Mount").field("root_fingerprint", &self.root_fingerprint).field("mode", &self.mode).finish_non_exhaustive()
    }
}

#[derive(Debug)]
struct OpenDirectory {
    fd: OwnedFd,
}

impl Mount {
    /// Opens another handle to the already pinned, allowlisted root. No pathname is resolved here.
    pub fn open(approved: &ApprovedRoot) -> Result<Self> {
        let root = linux::dup_fd(approved.root.as_raw_fd())?;
        let stat = linux::fstat(root.as_raw_fd())?;
        let fingerprint = linux::metadata(&stat);
        if fingerprint.identity() != approved.fingerprint.identity() {
            return Err(changed_root());
        }
        Ok(Self { root, root_fingerprint: fingerprint, mode: approved.mode })
    }

    pub fn mode(&self) -> AccessMode {
        self.mode
    }
    pub fn root_fingerprint(&self) -> Fingerprint {
        self.root_fingerprint
    }

    fn writable(&self) -> Result<()> {
        if self.mode == AccessMode::ReadOnly { Err(Error::new(ErrorCode::ReadOnly, "This mount is read-only.")) } else { Ok(()) }
    }

    /// Walks from the pinned root with `O_NOFOLLOW` for every component.
    fn open_dir(&self, path: &RelativePath) -> Result<OpenDirectory> {
        let mut current = linux::dup_fd(self.root.as_raw_fd())?;
        let mut stat = linux::fstat(current.as_raw_fd())?;
        if linux::metadata(&stat).identity() != self.root_fingerprint.identity() || stat.st_nlink == 0 {
            return Err(changed_root());
        }
        for component in path.components() {
            let name = linux::cstring(component)?;
            current = linux::open_dir(current.as_raw_fd(), &name)?;
            stat = linux::fstat(current.as_raw_fd())?;
            if linux::kind(&stat) != EntryKind::Directory {
                return Err(Error::new(ErrorCode::NotDirectory, "A mount parent is not a directory."));
            }
        }
        Ok(OpenDirectory { fd: current })
    }

    pub fn stat(&self, path: &RelativePath) -> Result<(EntryKind, Fingerprint)> {
        let (parent, name) = self.parent_and_name(path)?;
        linux::fstat_name(parent.fd.as_raw_fd(), &name).map(|stat| (linux::kind(&stat), linux::metadata(&stat)))
    }

    /// Opens only a regular file; hard-linked files remain readable but cannot be written.
    pub fn open_file(&self, path: &RelativePath) -> Result<MountedRead> {
        let (parent, name) = self.parent_and_name(path)?;
        let fd = linux::openat(parent.fd.as_raw_fd(), &name, libc::O_RDONLY | libc::O_NONBLOCK | linux::NOFOLLOW, 0)?;
        let stat = linux::fstat(fd.as_raw_fd())?;
        match linux::kind(&stat) {
            EntryKind::File => {}
            EntryKind::Symlink => return Err(Error::new(ErrorCode::Symlink, "Symbolic links are not followed by a mount.")),
            _ => return Err(Error::new(ErrorCode::NotRegularFile, "Only regular files can be read.")),
        }
        // O_NONBLOCK avoids FIFO open/read hangs. Regular files ignore it, but restore conventional
        // status flags before exposing the descriptor to blocking stream adapters.
        linux::clear_nonblocking(fd.as_raw_fd())?;
        Ok(MountedRead { file: linux::file_from_fd(fd), fingerprint: linux::metadata(&stat), selected: None })
    }

    pub fn metadata(&self, path: &RelativePath) -> Result<Fingerprint> {
        self.open_file(path).map(|read| read.fingerprint())
    }

    pub fn mkdir(&self, path: &RelativePath) -> Result<Fingerprint> {
        self.writable()?;
        let (parent, name) = self.parent_and_name(path)?;
        linux::mkdir(parent.fd.as_raw_fd(), &name)?;
        let fd = linux::open_dir(parent.fd.as_raw_fd(), &name)?;
        let stat = linux::fstat(fd.as_raw_fd())?;
        linux::fsync_parent(parent.fd.as_raw_fd())?;
        Ok(linux::metadata(&stat))
    }

    /// Starts an exact-size upload into an owned same-directory temp file. Dropping an unfinished
    /// upload unlinks only that generated entry; the file contents are never recursively addressed.
    pub fn begin_upload(&self, parent_path: &RelativePath, name: &OsStr, size: u64, mode: UploadMode) -> Result<PendingUpload> {
        self.writable()?;
        // Validate the supplied destination as one component before creating anything.
        RelativePath::root().child(name)?;
        let parent = self.open_dir(parent_path)?;
        let destination = linux::cstring(name)?;
        let existing = linux::fstat_name(parent.fd.as_raw_fd(), &destination);
        let replace_fingerprint = match (&mode, existing) {
            (UploadMode::CreateNew, Ok(_)) => return Err(Error::new(ErrorCode::Conflict, "The destination already exists.")),
            (UploadMode::CreateNew, Err(e)) if e.code() == ErrorCode::NotFound => None,
            (UploadMode::CreateNew, Err(e)) => return Err(e),
            (UploadMode::Replace { expected }, Ok(stat)) => {
                linux::ensure_regular(&stat)?;
                let fingerprint = linux::metadata(&stat);
                if fingerprint != *expected {
                    return Err(Error::new(ErrorCode::Changed, "The destination changed before replacement."));
                }
                Some(fingerprint)
            }
            (UploadMode::Replace { .. }, Err(e)) => return Err(e),
        };
        let (temp_name, fd) = create_temp(parent.fd.as_raw_fd())?;
        let file = linux::file_from_fd(fd);
        Ok(PendingUpload { parent, destination, temp_name, file: Some(file), size, written: 0, replace_fingerprint, armed: true })
    }

    /// Renames one entry within this pinned mount. Parent components are reopened no-follow and the
    /// kernel's no-replace rename prevents a destination conflict from being overwritten.
    pub fn rename(
        &self,
        source: &RelativePath,
        destination: &RelativePath,
        expected: Fingerprint,
        mode: RenameMode,
    ) -> Result<Fingerprint> {
        self.writable()?;
        if source == destination {
            return Err(Error::new(ErrorCode::Conflict, "Source and destination are the same entry."));
        }
        if source.file_name().is_none() || destination.file_name().is_none() {
            return Err(Error::new(ErrorCode::InvalidPath, "The mount root cannot be renamed."));
        }
        let (source_parent, source_name) = self.parent_and_name(source)?;
        let (dest_parent, dest_name) = self.parent_and_name(destination)?;
        let stat = linux::fstat_name(source_parent.fd.as_raw_fd(), &source_name)?;
        let kind = linux::kind(&stat);
        if !matches!(kind, EntryKind::File | EntryKind::Directory) {
            return Err(Error::new(ErrorCode::Unsupported, "Only a regular file or directory can be renamed."));
        }
        if kind == EntryKind::File {
            linux::ensure_regular(&stat)?;
        }
        let actual = linux::metadata(&stat);
        // Directory timestamps change whenever a child is created or replaced. Identity is the
        // stable check for directory rename; regular files retain the full fingerprint check.
        if (kind == EntryKind::Directory && actual.identity() != expected.identity())
            || (kind != EntryKind::Directory && actual != expected)
        {
            return Err(changed());
        }
        if matches!(mode, RenameMode::Replace { .. }) && kind == EntryKind::Directory {
            return Err(Error::new(ErrorCode::Unsupported, "Directory replacement is not supported."));
        }
        match mode {
            RenameMode::CreateNew => {
                linux::rename_no_replace(source_parent.fd.as_raw_fd(), &source_name, dest_parent.fd.as_raw_fd(), &dest_name)?
            }
            RenameMode::Replace { expected } => {
                let old = linux::fstat_name(dest_parent.fd.as_raw_fd(), &dest_name)?;
                linux::ensure_regular(&old)?;
                if linux::metadata(&old) != expected {
                    return Err(changed());
                }
                // POSIX has no compare-and-swap renameat primitive. See INTEGRATION.md: after this
                // check, a host writer can still change either name before renameat.
                linux::rename_replace(source_parent.fd.as_raw_fd(), &source_name, dest_parent.fd.as_raw_fd(), &dest_name)?;
            }
        }
        linux::fsync_parent(source_parent.fd.as_raw_fd())?;
        if source_parent.fd.as_raw_fd() != dest_parent.fd.as_raw_fd() {
            linux::fsync_parent(dest_parent.fd.as_raw_fd())?;
        }
        let stat = linux::fstat_name(dest_parent.fd.as_raw_fd(), &dest_name)?;
        Ok(linux::metadata(&stat))
    }

    /// Deletes exactly one file or empty directory. There is intentionally no broad recursive rm.
    pub fn delete(&self, path: &RelativePath, expected: Fingerprint) -> Result<()> {
        self.writable()?;
        let (parent, name) = self.parent_and_name(path)?;
        let stat = linux::fstat_name(parent.fd.as_raw_fd(), &name)?;
        let kind = linux::kind(&stat);
        if !matches!(kind, EntryKind::File | EntryKind::Directory) {
            return Err(Error::new(ErrorCode::Unsupported, "Only a regular file or empty directory can be deleted."));
        }
        if kind == EntryKind::File {
            linux::ensure_regular(&stat)?;
        }
        let actual = linux::metadata(&stat);
        if (kind == EntryKind::Directory && actual.identity() != expected.identity())
            || (kind != EntryKind::Directory && actual != expected)
        {
            return Err(changed());
        }
        linux::unlink(parent.fd.as_raw_fd(), &name, kind == EntryKind::Directory)?;
        linux::fsync_parent(parent.fd.as_raw_fd())
    }

    /// Safely deletes a complete subtree with an explicit file/directory/depth budget. Every entry
    /// is discovered and then acted upon immediately, depth-first; failures are partial and never
    /// fall back to path-based recursive removal.
    pub fn delete_tree(&self, path: &RelativePath, expected: Fingerprint, limits: DeleteLimits) -> Result<DeleteOutcome> {
        self.writable()?;
        if path.file_name().is_none() {
            return Err(Error::new(ErrorCode::InvalidPath, "A mount root cannot be deleted."));
        }
        if limits.entries == 0 || limits.directories == 0 {
            return Err(Error::new(ErrorCode::LimitExceeded, "The deletion budget is empty."));
        }
        let (parent, name) = self.parent_and_name(path)?;
        let root_stat = linux::fstat_name(parent.fd.as_raw_fd(), &name)?;
        if linux::kind(&root_stat) != EntryKind::Directory {
            self.delete(path, expected)?;
            return Ok(DeleteOutcome { files: 1, directories: 0 });
        }
        let actual = linux::metadata(&root_stat);
        if actual.identity() != expected.identity() {
            return Err(changed());
        }
        let root = linux::open_dir(parent.fd.as_raw_fd(), &name)?;
        let root_fp = linux::metadata(&linux::fstat(root.as_raw_fd())?);
        if root_fp.identity() != expected.identity() {
            return Err(changed());
        }
        let mut outcome = DeleteOutcome { files: 0, directories: 0 };
        let expected_before = linux::metadata(&linux::fstat(root.as_raw_fd())?);
        delete_directory_contents(&root, limits, &mut outcome)?;
        // The recursive helper must not return success for a different/unlinked root descriptor.
        if linux::metadata(&linux::fstat(root.as_raw_fd())?).identity() != expected_before.identity() {
            return Err(changed());
        }
        // Parent-relative unlink refuses a replacement directory that no longer matches the opened
        // root, including one made non-empty during traversal.
        let current = linux::fstat_name(parent.fd.as_raw_fd(), &name)?;
        if linux::kind(&current) != EntryKind::Directory || linux::metadata(&current).identity() != expected.identity() {
            return Err(changed());
        }
        linux::unlink(parent.fd.as_raw_fd(), &name, true)?;
        outcome.directories += 1;
        linux::fsync_parent(parent.fd.as_raw_fd())?;
        Ok(outcome)
    }

    /// One bounded scan batch. `ScanCursor` owns at most `max_depth` open directory readers. It is
    /// live and not serializable: restart a generation after process/host interruption.
    /// Only `complete == true` permits deletion of unseen rows in the adapter's index.
    pub fn scan(&self, mut cursor: ScanCursor, limits: ScanLimits) -> Result<ScanBatch> {
        limits.validate(&cursor.limits)?;
        if cursor.stack.is_empty() {
            if !cursor.started {
                let root = self.open_dir(&RelativePath::root())?;
                let reader = linux::ReadDir::new(root.fd.as_raw_fd())?;
                cursor.stack.push(ScanFrame { path: RelativePath::root(), dir: reader, _keep_root_alive: root.fd });
                cursor.started = true;
            } else {
                return Ok(ScanBatch { entries: Vec::new(), next_cursor: cursor, complete: true, scanned_entries: 0 });
            }
        }
        let mut entries = Vec::new();
        let mut scanned = 0_u64;
        while scanned < limits.batch_entries as u64 {
            let raw = {
                let Some(frame) = cursor.stack.last_mut() else { break };
                frame.dir.next(1)?
            };
            if raw.is_empty() {
                cursor.stack.pop();
                cursor.directories = cursor.directories.checked_add(1).ok_or_else(limit_scan)?;
                if cursor.directories > limits.generation_directories {
                    return Err(limit_scan());
                }
                continue;
            }
            let (name, hint) = raw.into_iter().next().expect("nonempty directory read");
            scanned += 1;
            cursor.entries = cursor.entries.checked_add(1).ok_or_else(limit_scan)?;
            if cursor.entries > limits.generation_entries {
                return Err(limit_scan());
            }
            if name.as_bytes().starts_with(TEMP_PREFIX.as_bytes()) {
                continue;
            }
            let path = {
                let Some(frame) = cursor.stack.last() else {
                    return Err(changed());
                };
                frame.path(&name, limits.max_depth)?
            };
            let cname = linux::cstring(&name)?;
            let (actual, stat) = {
                let Some(frame) = cursor.stack.last() else {
                    return Err(changed());
                };
                let stat = linux::fstat_name(frame.dir.as_raw_fd(), &cname)?;
                (linux::kind(&stat), stat)
            };
            let kind = if hint == EntryKind::Unknown { actual } else { hint };
            if kind != actual {
                return Err(changed());
            }
            let fingerprint = linux::metadata(&stat);
            let warning = match actual {
                EntryKind::File if stat.st_nlink > 1 => Some(ScanWarning::MultiplyLinked),
                EntryKind::Symlink => Some(ScanWarning::Symlink),
                EntryKind::Special => Some(ScanWarning::SpecialFile),
                EntryKind::Unknown => Some(ScanWarning::UnknownType),
                _ => None,
            };
            if actual == EntryKind::Directory {
                // The root is an extra frame. A directory exactly at max_depth is opened so an
                // empty directory is valid; `ScanFrame::path` rejects any child below it.
                if cursor.stack.len() > limits.max_depth {
                    return Err(Error::new(ErrorCode::TooDeep, "The scan encountered a directory deeper than its limit."));
                }
                let (fd, opened) = {
                    let Some(frame) = cursor.stack.last() else {
                        return Err(changed());
                    };
                    let fd = linux::open_dir(frame.dir.as_raw_fd(), &cname)?;
                    let opened = linux::metadata(&linux::fstat(fd.as_raw_fd())?);
                    (fd, opened)
                };
                if opened.identity() != fingerprint.identity() {
                    return Err(changed());
                }
                let child_reader = linux::ReadDir::new(fd.as_raw_fd())?;
                entries.push(ScanEntry { path: path.clone(), kind: actual, fingerprint, warning });
                cursor.stack.push(ScanFrame { path, dir: child_reader, _keep_root_alive: fd });
            } else {
                entries.push(ScanEntry { path, kind: actual, fingerprint, warning });
            }
        }
        let complete = cursor.stack.is_empty();
        Ok(ScanBatch { entries, next_cursor: cursor, complete, scanned_entries: scanned })
    }

    fn parent_and_name(&self, path: &RelativePath) -> Result<(OpenDirectory, CString)> {
        let name = path.file_name().ok_or_else(|| Error::new(ErrorCode::InvalidPath, "The mount root has no file name."))?;
        let parent = self.open_dir(&path.parent().expect("non-root has a parent"))?;
        Ok((parent, linux::cstring(name)?))
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum UploadMode {
    CreateNew,
    Replace { expected: Fingerprint },
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum RenameMode {
    CreateNew,
    Replace { expected: Fingerprint },
}

#[derive(Debug, Clone, Copy)]
pub struct DeleteLimits {
    pub entries: u64,
    pub directories: u64,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct DeleteOutcome {
    pub files: u64,
    pub directories: u64,
}

struct DeleteFrame {
    reader: linux::ReadDir,
    parent: Option<OwnedFd>,
    name: Option<CString>,
    expected: Fingerprint,
    // Every descendant discovered in this directory contributes to the parent's changing metadata.
    // Fingerprint checks therefore protect file identities and directory structure at unlink time.
}

fn delete_directory_contents(root: &OwnedFd, limits: DeleteLimits, outcome: &mut DeleteOutcome) -> Result<()> {
    let root_fp = linux::metadata(&linux::fstat(root.as_raw_fd())?);
    let mut stack = vec![DeleteFrame { reader: linux::ReadDir::new(root.as_raw_fd())?, parent: None, name: None, expected: root_fp }];
    let mut entries = 0_u64;
    loop {
        let raw = {
            let Some(frame) = stack.last_mut() else { return Ok(()) };
            frame.reader.next(1)?
        };
        if raw.is_empty() {
            let done = stack.pop().expect("last_mut proved a frame");
            if let (Some(parent), Some(name)) = (done.parent, done.name) {
                let current = linux::fstat_name(parent.as_raw_fd(), &name)?;
                // Child removal necessarily updates directory timestamps. Pin identity and rely on
                // rmdir's non-empty check for any concurrent addition.
                if linux::kind(&current) != EntryKind::Directory || linux::metadata(&current).identity() != done.expected.identity() {
                    return Err(changed());
                }
                linux::unlink(parent.as_raw_fd(), &name, true)?;
                outcome.directories += 1;
            }
            continue;
        }
        let (name, _) = raw.into_iter().next().expect("nonempty directory read");
        entries = entries.checked_add(1).ok_or_else(limit_delete)?;
        if entries > limits.entries {
            return Err(limit_delete());
        }
        let name = linux::cstring(&name)?;
        let kind = {
            let frame = stack.last().expect("reader frame exists");
            linux::kind(&linux::fstat_name(frame.reader.as_raw_fd(), &name)?)
        };
        if kind == EntryKind::Directory && stack.len() >= crate::MAX_DEPTH {
            return Err(Error::new(ErrorCode::TooDeep, "The deletion path exceeds the maximum depth."));
        }
        let stat = {
            let frame = stack.last().expect("reader frame exists");
            linux::fstat_name(frame.reader.as_raw_fd(), &name)?
        };
        if linux::kind(&stat) != kind {
            return Err(changed());
        }
        match kind {
            EntryKind::File => {
                linux::ensure_regular(&stat)?;
                let frame = stack.last().expect("reader frame exists");
                linux::unlink(frame.reader.as_raw_fd(), &name, false)?;
                outcome.files += 1;
            }
            EntryKind::Directory => {
                let expected = linux::metadata(&stat);
                let (fd, parent) = {
                    let frame = stack.last().expect("reader frame exists");
                    let fd = linux::open_dir(frame.reader.as_raw_fd(), &name)?;
                    let parent = linux::dup_fd(frame.reader.as_raw_fd())?;
                    (fd, parent)
                };
                let opened = linux::metadata(&linux::fstat(fd.as_raw_fd())?);
                if opened.identity() != expected.identity() {
                    return Err(changed());
                }
                let reader = linux::ReadDir::new(fd.as_raw_fd())?;
                if stack.len() + 1 > limits.directories as usize {
                    return Err(limit_delete());
                }
                stack.push(DeleteFrame { reader, parent: Some(parent), name: Some(name), expected });
            }
            EntryKind::Symlink | EntryKind::Special | EntryKind::Unknown => {
                return Err(Error::new(ErrorCode::Unsupported, "A symlink or special file blocks recursive deletion."));
            }
        }
    }
}

/// A bounded, backpressured source. Drop it to cancel; no whole-file buffering occurs.
pub struct MountedRead {
    file: File,
    fingerprint: Fingerprint,
    selected: Option<RangeHeader>,
}

impl fmt::Debug for MountedRead {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("MountedRead").field("fingerprint", &self.fingerprint).field("selected", &self.selected).finish_non_exhaustive()
    }
}

impl MountedRead {
    pub fn fingerprint(&self) -> Fingerprint {
        self.fingerprint
    }
    pub fn size(&self) -> u64 {
        self.fingerprint.size
    }

    pub fn select(mut self, header: Option<&str>) -> std::result::Result<Self, RangeError> {
        let selected = RangeHeader::parse(header, self.size())?;
        self.file.seek(SeekFrom::Start(selected.offset())).map_err(|_| RangeError::Invalid)?;
        self.selected = Some(selected);
        Ok(self)
    }

    pub fn selection(&self) -> RangeHeader {
        self.selected.unwrap_or(RangeHeader::All { size: self.size() })
    }

    pub fn range(&self) -> Option<ByteRange> {
        match self.selection() {
            RangeHeader::All { .. } => None,
            RangeHeader::Single { range, .. } => Some(range),
        }
    }

    /// Rechecks the opened descriptor's type and metadata. Rename/unlink after open cannot splice a
    /// different inode into the stream. In-place external writes are detected when metadata changes;
    /// this is a race detector, not a cryptographic snapshot guarantee on every filesystem.
    pub fn verify_unchanged(&self) -> Result<()> {
        let stat = linux::fstat(self.file.as_raw_fd())?;
        if linux::kind(&stat) != EntryKind::File || linux::metadata(&stat) != self.fingerprint {
            return Err(changed());
        }
        Ok(())
    }

    /// Calls `emit` sequentially and applies backpressure by waiting for it. The adapter should
    /// call this in a bounded blocking-I/O task and stop forwarding immediately on an error.
    pub fn stream<E>(mut self, mut emit: impl FnMut(&[u8]) -> std::result::Result<(), E>) -> Result<StreamOutcome<E>> {
        if self.selected.is_none() {
            self.file.seek(SeekFrom::Start(0)).map_err(|e| Error::from_io(&e))?;
        }
        self.verify_unchanged()?;
        let mut remaining = self.selection().len();
        let mut buffer = [0_u8; READ_CHUNK];
        while remaining > 0 {
            let wanted = usize::try_from(remaining.min(READ_CHUNK as u64)).expect("bounded by chunk size");
            match self.file.read(&mut buffer[..wanted]) {
                Ok(0) => return Err(changed()),
                Ok(n) => {
                    if let Err(error) = emit(&buffer[..n]) {
                        return Ok(StreamOutcome::Stopped(error));
                    }
                    remaining -= n as u64;
                    // Checking every chunk bounds exposure to a detectable in-place host mutation.
                    self.verify_unchanged()?;
                }
                Err(e) if e.kind() == std::io::ErrorKind::Interrupted => continue,
                Err(e) => return Err(Error::from_io(&e)),
            }
        }
        self.verify_unchanged()?;
        Ok(StreamOutcome::Complete)
    }
}

pub enum StreamOutcome<E> {
    Complete,
    Stopped(E),
}

impl<E: fmt::Debug> fmt::Debug for StreamOutcome<E> {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Complete => f.write_str("Complete"),
            Self::Stopped(e) => f.debug_tuple("Stopped").field(e).finish(),
        }
    }
}

/// Writer owns a single generated temp entry. Exclusive methods prevent overlapping writes and
/// `finish(self)` prevents publishing twice.
pub struct PendingUpload {
    parent: OpenDirectory,
    destination: CString,
    temp_name: CString,
    file: Option<File>,
    size: u64,
    written: u64,
    replace_fingerprint: Option<Fingerprint>,
    armed: bool,
}

impl fmt::Debug for PendingUpload {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("PendingUpload")
            .field("size", &self.size)
            .field("written", &self.written)
            .field("armed", &self.armed)
            .finish_non_exhaustive()
    }
}

impl PendingUpload {
    pub fn size(&self) -> u64 {
        self.size
    }
    pub fn written(&self) -> u64 {
        self.written
    }

    pub fn write(&mut self, bytes: &[u8]) -> Result<()> {
        let new_total = self.written.checked_add(bytes.len() as u64).ok_or_else(size_mismatch)?;
        if new_total > self.size {
            return Err(size_mismatch());
        }
        let file = self.file.as_mut().ok_or_else(|| Error::new(ErrorCode::Internal, "The upload writer is closed."))?;
        file.write_all(bytes).map_err(|e| Error::from_io(&e))?;
        self.written = new_total;
        Ok(())
    }

    /// Flush+fsync and atomically publish. An error before rename leaves cleanup armed. CreateNew
    /// uses a true atomic no-replace rename; Replace is POSIX atomic substitution after a
    /// best-effort check. After rename, an fsync/stat error means the host change may have committed:
    /// the adapter must mark its operation uncertain and reconcile, never blindly retry create.
    pub fn finish(mut self) -> Result<Fingerprint> {
        if self.written != self.size {
            return Err(size_mismatch());
        }
        let mut file = self.file.take().expect("pending writer owns its file until finish");
        file.flush().map_err(|e| Error::from_io(&e))?;
        linux::sync_file(&file)?;
        let stat = linux::fstat(file.as_raw_fd())?;
        linux::ensure_regular(&stat)?;
        if stat.st_size < 0 || stat.st_size as u64 != self.size {
            return Err(size_mismatch());
        }
        drop(file);
        match self.replace_fingerprint {
            None => linux::rename_no_replace(self.parent.fd.as_raw_fd(), &self.temp_name, self.parent.fd.as_raw_fd(), &self.destination)?,
            Some(expected) => {
                let current = linux::fstat_name(self.parent.fd.as_raw_fd(), &self.destination)?;
                linux::ensure_regular(&current)?;
                if linux::metadata(&current) != expected {
                    return Err(changed());
                }
                linux::rename_replace(self.parent.fd.as_raw_fd(), &self.temp_name, self.parent.fd.as_raw_fd(), &self.destination)?;
            }
        }
        self.armed = false;
        linux::fsync_parent(self.parent.fd.as_raw_fd())?;
        let stat = linux::fstat_name(self.parent.fd.as_raw_fd(), &self.destination)?;
        Ok(linux::metadata(&stat))
    }
}

impl Drop for PendingUpload {
    fn drop(&mut self) {
        self.file.take();
        if self.armed {
            // Best effort, narrow and idempotent. An adapter must journal uncertainty if cleanup is
            // refused; this is never a wildcard or recursive unlink.
            let _ = linux::unlink(self.parent.fd.as_raw_fd(), &self.temp_name, false);
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct ScanLimits {
    /// Maximum physical directory depth. Index visibility may further restrict results at depth 32.
    pub max_depth: usize,
    pub batch_entries: usize,
    pub generation_entries: u64,
    pub generation_directories: u64,
}

impl ScanLimits {
    fn validate(&self, original: &Self) -> Result<()> {
        if self != original {
            return Err(Error::new(ErrorCode::InvalidPath, "Scan limits cannot change during a generation."));
        }
        if self.max_depth == 0
            || self.max_depth > crate::MAX_DEPTH
            || self.batch_entries == 0
            || self.batch_entries > 100_000
            || self.generation_entries == 0
            || self.generation_directories == 0
        {
            return Err(Error::new(ErrorCode::LimitExceeded, "Scan limits must be positive and within supported bounds."));
        }
        Ok(())
    }
}

/// Live generation cursor; at most one directory reader per physical depth is retained.
pub struct ScanCursor {
    stack: Vec<ScanFrame>,
    limits: ScanLimits,
    entries: u64,
    directories: u64,
    started: bool,
}

impl ScanCursor {
    pub fn start(limits: ScanLimits) -> Result<Self> {
        let cursor = Self { stack: Vec::new(), limits, entries: 0, directories: 0, started: false };
        limits.validate(&cursor.limits)?;
        Ok(cursor)
    }
    pub fn entries(&self) -> u64 {
        self.entries
    }
    pub fn directories(&self) -> u64 {
        self.directories
    }
}

impl fmt::Debug for ScanCursor {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("ScanCursor")
            .field("open_directories", &self.stack.len())
            .field("entries", &self.entries)
            .field("directories", &self.directories)
            .field("started", &self.started)
            .finish()
    }
}

struct ScanFrame {
    path: RelativePath,
    dir: linux::ReadDir,
    // Own the source descriptor for at least as long as the reader; prevents descriptor-number
    // reuse from aliasing an unrelated mount entry during construction/drop ordering.
    _keep_root_alive: OwnedFd,
}

impl ScanFrame {
    fn path(&self, name: &OsStr, max_depth: usize) -> Result<RelativePath> {
        if self.path.depth() >= max_depth {
            return Err(Error::new(ErrorCode::TooDeep, "The scan encountered an entry deeper than its limit."));
        }
        self.path.child(name)
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
#[non_exhaustive]
pub enum ScanWarning {
    Symlink,
    SpecialFile,
    MultiplyLinked,
    UnknownType,
}

#[derive(Debug, Clone)]
pub struct ScanEntry {
    pub path: RelativePath,
    pub kind: EntryKind,
    pub fingerprint: Fingerprint,
    pub warning: Option<ScanWarning>,
}

#[derive(Debug)]
pub struct ScanBatch {
    pub entries: Vec<ScanEntry>,
    pub next_cursor: ScanCursor,
    pub complete: bool,
    /// Entries consumed by this batch, including owned temp entries filtered from `entries`.
    pub scanned_entries: u64,
}

fn create_temp(parent: RawFd) -> Result<(CString, OwnedFd)> {
    for _ in 0..32 {
        let mut random = [0_u8; 16];
        getrandom::fill(&mut random).map_err(|_| Error::new(ErrorCode::Internal, "Secure randomness is unavailable."))?;
        let name: String = random.iter().map(|b| format!("{b:02x}")).collect();
        let name = linux::cstring(OsStr::new(&format!("{TEMP_PREFIX}{name}")))?;
        match linux::openat(parent, &name, libc::O_WRONLY | libc::O_CREAT | libc::O_EXCL | linux::NOFOLLOW, 0o600) {
            Ok(fd) => return Ok((name, fd)),
            Err(e) if e.code() == ErrorCode::Conflict => continue,
            Err(e) => return Err(e),
        }
    }
    Err(Error::new(ErrorCode::Conflict, "A unique upload temporary name could not be allocated."))
}

fn changed() -> Error {
    Error::new(ErrorCode::Changed, "The host entry changed during the operation.")
}
fn changed_root() -> Error {
    Error::new(ErrorCode::Changed, "The approved mount root changed or is unavailable.")
}
fn size_mismatch() -> Error {
    Error::new(ErrorCode::SizeMismatch, "The upload must contain exactly the announced number of bytes.")
}
fn limit_scan() -> Error {
    Error::new(ErrorCode::LimitExceeded, "The bounded mount scan limit was reached.")
}
fn limit_delete() -> Error {
    Error::new(ErrorCode::LimitExceeded, "The bounded mount deletion limit was reached.")
}

use std::os::unix::ffi::OsStrExt;
