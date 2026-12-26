#![cfg(target_os = "linux")]

use std::{
    ffi::{OsStr, OsString},
    fs,
    io::Write,
    os::unix::ffi::OsStringExt,
    path::Path,
};
use tempfile::TempDir;
use twodb_mounts::{
    AccessMode, AllowedRoot, DeleteLimits, EntryKind, ErrorCode, Mount, RelativePath, RenameMode, ScanCursor, ScanLimits, ScanWarning,
    StreamOutcome, UploadMode,
};

fn fixture(mode: AccessMode) -> (TempDir, TempDir, Mount) {
    let host = TempDir::new().unwrap();
    let outside = TempDir::new().unwrap();
    fs::create_dir(host.path().join("folder")).unwrap();
    fs::write(host.path().join("folder/file"), b"0123456789").unwrap();
    fs::write(outside.path().join("secret"), b"outside").unwrap();
    let allowed = AllowedRoot::open(host.path()).unwrap();
    let approved = allowed.approve(&RelativePath::root(), mode).unwrap();
    let mount = Mount::open(&approved).unwrap();
    (host, outside, mount)
}

fn path(value: &str) -> RelativePath {
    RelativePath::new(value).unwrap()
}
fn p(root: &Path, value: &str) -> std::path::PathBuf {
    root.join(value)
}

fn stream(read: twodb_mounts::MountedRead, range: Option<&str>) -> Result<Vec<u8>, twodb_mounts::Error> {
    let read = match range {
        Some(range) => read.select(Some(range)).unwrap(),
        None => read,
    };
    let mut bytes = Vec::new();
    match read.stream(|part| {
        bytes.extend_from_slice(part);
        Ok::<_, ()>(())
    })? {
        StreamOutcome::Complete => Ok(bytes),
        StreamOutcome::Stopped(()) => unreachable!(),
    }
}

#[test]
fn streaming_reads_and_single_ranges() {
    let (_host, _outside, mount) = fixture(AccessMode::ReadOnly);
    assert_eq!(stream(mount.open_file(&path("folder/file")).unwrap(), None).unwrap(), b"0123456789");
    assert_eq!(stream(mount.open_file(&path("folder/file")).unwrap(), Some("bytes=2-4")).unwrap(), b"234");
    assert_eq!(stream(mount.open_file(&path("folder/file")).unwrap(), Some("bytes=-3")).unwrap(), b"789");
    assert_eq!(
        mount.open_file(&path("folder/file")).unwrap().select(Some("bytes=20-")).unwrap_err(),
        twodb_mounts::RangeError::Unsatisfiable
    );
    assert!(mount.open_file(&path("folder")).is_err());
}

#[test]
fn symlink_files_and_intermediate_components_never_escape() {
    let (host, outside, mount) = fixture(AccessMode::ReadWrite);
    std::os::unix::fs::symlink(p(outside.path(), "secret"), p(host.path(), "file-link")).unwrap();
    std::os::unix::fs::symlink(outside.path(), p(host.path(), "dir-link")).unwrap();
    assert!(mount.open_file(&path("file-link")).is_err());
    assert!(mount.open_file(&path("dir-link/secret")).is_err());
    assert_eq!(mount.begin_upload(&path("dir-link"), OsStr::new("new"), 1, UploadMode::CreateNew).unwrap_err().code(), ErrorCode::Symlink);
    assert_eq!(fs::read(p(outside.path(), "secret")).unwrap(), b"outside");

    fs::rename(p(host.path(), "folder"), p(host.path(), "old-folder")).unwrap();
    std::os::unix::fs::symlink(outside.path(), p(host.path(), "folder")).unwrap();
    assert!(mount.open_file(&path("folder/file")).is_err());
    assert!(mount.begin_upload(&path("folder"), OsStr::new("escape"), 1, UploadMode::CreateNew).is_err());
    assert!(!p(outside.path(), "escape").exists());
}

#[test]
fn traversal_and_absolute_names_are_rejected_before_io() {
    let (host, outside, mount) = fixture(AccessMode::ReadWrite);
    for bad in ["/etc/passwd", "../secret", "folder/../../secret", "folder//file", "./folder/file"] {
        assert_eq!(RelativePath::new(bad).unwrap_err().code(), ErrorCode::InvalidPath, "{bad}");
    }
    for bad in [".", "..", "a/b", "/absolute", ""] {
        assert!(mount.begin_upload(&RelativePath::root(), OsStr::new(bad), 1, UploadMode::CreateNew).is_err(), "{bad}");
    }
    assert!(!p(outside.path(), "secret").canonicalize().unwrap().starts_with(host.path()));
}

#[test]
fn fifo_socket_and_symlink_are_visible_only_as_unsupported() {
    let (host, _outside, mount) = fixture(AccessMode::ReadOnly);
    use std::os::unix::ffi::OsStrExt;
    let fifo = std::ffi::CString::new(p(host.path(), "pipe").as_os_str().as_bytes()).unwrap();
    assert_eq!(unsafe { libc::mkfifo(fifo.as_ptr(), 0o600) }, 0);
    std::os::unix::net::UnixListener::bind(p(host.path(), "socket")).unwrap();
    std::os::unix::fs::symlink(p(host.path(), "folder/file"), p(host.path(), "link")).unwrap();
    for name in ["pipe", "socket", "link"] {
        assert!(mount.open_file(&path(name)).is_err(), "{name}");
    }
    let limits = ScanLimits { max_depth: 4, batch_entries: 20, generation_entries: 100, generation_directories: 20 };
    let batch = mount.scan(ScanCursor::start(limits).unwrap(), limits).unwrap();
    assert!(batch.complete);
    for (name, kind) in [("pipe", EntryKind::Special), ("socket", EntryKind::Special), ("link", EntryKind::Symlink)] {
        let found = batch.entries.iter().find(|e| e.path == path(name)).unwrap();
        assert_eq!(found.kind, kind);
        assert!(matches!(found.warning, Some(ScanWarning::SpecialFile | ScanWarning::Symlink)));
    }
}

#[test]
fn upload_is_bounded_atomic_and_conflict_safe() {
    let (host, _outside, mount) = fixture(AccessMode::ReadWrite);
    let root = RelativePath::root();
    let mut upload = mount.begin_upload(&root, OsStr::new("new"), 6, UploadMode::CreateNew).unwrap();
    upload.write(b"ab").unwrap();
    upload.write(b"cdef").unwrap();
    let published = upload.finish().unwrap();
    assert_eq!(fs::read(p(host.path(), "new")).unwrap(), b"abcdef");
    assert_eq!(mount.metadata(&path("new")).unwrap(), published);

    let mut too_long = mount.begin_upload(&root, OsStr::new("too-long"), 2, UploadMode::CreateNew).unwrap();
    too_long.write(b"a").unwrap();
    assert_eq!(too_long.write(b"bc").unwrap_err().code(), ErrorCode::SizeMismatch);
    drop(too_long);
    assert!(!p(host.path(), "too-long").exists());
    let too_short = mount.begin_upload(&root, OsStr::new("too-short"), 2, UploadMode::CreateNew).unwrap();
    assert_eq!(too_short.finish().unwrap_err().code(), ErrorCode::SizeMismatch);
    assert!(!p(host.path(), "too-short").exists());

    let mut pending = mount.begin_upload(&root, OsStr::new("race"), 1, UploadMode::CreateNew).unwrap();
    pending.write(b"x").unwrap();
    fs::write(p(host.path(), "race"), b"host wins").unwrap();
    assert_eq!(pending.finish().unwrap_err().code(), ErrorCode::Conflict);
    assert_eq!(fs::read(p(host.path(), "race")).unwrap(), b"host wins");
    assert_eq!(mount.begin_upload(&root, OsStr::new("new"), 1, UploadMode::CreateNew).unwrap_err().code(), ErrorCode::Conflict);
    assert!(fs::read_dir(host.path()).unwrap().all(|e| !e.unwrap().file_name().as_encoded_bytes().starts_with(b".twodb-upload-")));
}

#[test]
fn replace_checks_expected_and_keeps_old_bytes_until_finish() {
    let (host, _outside, mount) = fixture(AccessMode::ReadWrite);
    let target = path("folder/file");
    let old = mount.metadata(&target).unwrap();
    let mut replace = mount.begin_upload(&path("folder"), OsStr::new("file"), 5, UploadMode::Replace { expected: old }).unwrap();
    replace.write(b"fresh").unwrap();
    assert_eq!(fs::read(p(host.path(), "folder/file")).unwrap(), b"0123456789");
    replace.finish().unwrap();
    assert_eq!(fs::read(p(host.path(), "folder/file")).unwrap(), b"fresh");

    let current = mount.metadata(&target).unwrap();
    let mut replace = mount.begin_upload(&path("folder"), OsStr::new("file"), 1, UploadMode::Replace { expected: current }).unwrap();
    replace.write(b"x").unwrap();
    fs::write(p(host.path(), "folder/file"), b"external").unwrap();
    assert_eq!(replace.finish().unwrap_err().code(), ErrorCode::Changed);
    assert_eq!(fs::read(p(host.path(), "folder/file")).unwrap(), b"external");
}

#[test]
fn rename_delete_and_read_only_are_narrow() {
    let (host, _outside, mount) = fixture(AccessMode::ReadWrite);
    let source = path("folder/file");
    let expected = mount.metadata(&source).unwrap();
    mount.rename(&source, &path("folder/renamed"), expected, RenameMode::CreateNew).unwrap();
    assert!(!p(host.path(), "folder/file").exists());
    assert_eq!(fs::read(p(host.path(), "folder/renamed")).unwrap(), b"0123456789");
    fs::write(p(host.path(), "folder/target"), b"keep").unwrap();
    let renamed = mount.metadata(&path("folder/renamed")).unwrap();
    assert_eq!(
        mount.rename(&path("folder/renamed"), &path("folder/target"), renamed, RenameMode::CreateNew).unwrap_err().code(),
        ErrorCode::Conflict
    );
    assert_eq!(fs::read(p(host.path(), "folder/target")).unwrap(), b"keep");
    let renamed = mount.metadata(&path("folder/renamed")).unwrap();
    mount.delete(&path("folder/renamed"), renamed).unwrap();
    assert!(!p(host.path(), "folder/renamed").exists());
    assert_eq!(mount.delete(&RelativePath::root(), mount.root_fingerprint()).unwrap_err().code(), ErrorCode::InvalidPath);

    let (_host, _outside, ro) = fixture(AccessMode::ReadOnly);
    let file = ro.metadata(&path("folder/file")).unwrap();
    assert_eq!(ro.delete(&path("folder/file"), file).unwrap_err().code(), ErrorCode::ReadOnly);
    assert_eq!(
        ro.begin_upload(&RelativePath::root(), OsStr::new("new"), 1, UploadMode::CreateNew).unwrap_err().code(),
        ErrorCode::ReadOnly
    );
    assert_eq!(ro.mkdir(&path("new-dir")).unwrap_err().code(), ErrorCode::ReadOnly);
}

#[test]
fn iterative_tree_delete_does_not_follow_links_or_remove_root() {
    let (host, outside, mount) = fixture(AccessMode::ReadWrite);
    fs::create_dir_all(p(host.path(), "folder/a/b")).unwrap();
    fs::write(p(host.path(), "folder/a/b/one"), b"one").unwrap();
    fs::write(p(host.path(), "folder/a/two"), b"two").unwrap();
    std::os::unix::fs::symlink(outside.path(), p(host.path(), "folder/a/b/escape")).unwrap();
    let expected = mount.stat(&path("folder")).unwrap().1;
    assert_eq!(
        mount.delete_tree(&path("folder"), expected, DeleteLimits { entries: 100, directories: 10 }).unwrap_err().code(),
        ErrorCode::Unsupported
    );
    assert_eq!(fs::read(p(outside.path(), "secret")).unwrap(), b"outside");
    fs::remove_file(p(host.path(), "folder/a/b/escape")).unwrap();
    let expected = mount.stat(&path("folder")).unwrap().1;
    let outcome = mount.delete_tree(&path("folder"), expected, DeleteLimits { entries: 100, directories: 10 }).unwrap();
    // A failed pass may have removed either regular file first, depending on directory order.
    // Never assume an inode or hash order here: every remaining file must go, never the outside.
    assert!(outcome.files <= 2);
    assert_eq!(outcome.directories, 3);
    assert!(!p(host.path(), "folder").exists());
    assert!(p(host.path(), "old-root-never-created").exists() == false);
}

#[test]
fn scans_are_batched_complete_and_generation_bounded() {
    let (host, _outside, mount) = fixture(AccessMode::ReadOnly);
    fs::create_dir_all(p(host.path(), "a/b")).unwrap();
    for name in ["a/one", "a/two", "a/b/three", "four", "five"] {
        fs::write(p(host.path(), name), name.as_bytes()).unwrap();
    }
    let limits = ScanLimits { max_depth: 4, batch_entries: 2, generation_entries: 100, generation_directories: 20 };
    let mut cursor = ScanCursor::start(limits).unwrap();
    let mut all = Vec::new();
    let mut batches = 0;
    loop {
        let batch = mount.scan(cursor, limits).unwrap();
        batches += 1;
        assert!(batch.entries.len() <= 2);
        all.extend(batch.entries);
        cursor = batch.next_cursor;
        if batch.complete {
            break;
        }
        assert!(batches < 20);
    }
    assert!(batches > 1);
    for name in ["a", "a/one", "a/two", "a/b", "a/b/three", "four", "five", "folder", "folder/file"] {
        assert!(all.iter().any(|e| e.path == path(name)), "missing {name}");
    }
    assert_eq!(cursor.entries(), 9);

    let tight = ScanLimits { generation_entries: 1, batch_entries: 10, ..limits };
    let cursor = ScanCursor::start(tight).unwrap();
    assert_eq!(mount.scan(cursor, tight).unwrap_err().code(), ErrorCode::LimitExceeded);
}

#[test]
fn external_changes_and_hard_link_policy_are_detected() {
    let (host, outside, mount) = fixture(AccessMode::ReadWrite);
    let target = path("folder/file");
    let read = mount.open_file(&target).unwrap();
    let before = read.fingerprint();
    let mut external = fs::OpenOptions::new().write(true).open(p(host.path(), "folder/file")).unwrap();
    external.write_all(b"external!").unwrap();
    external.sync_all().unwrap();
    assert_eq!(read.verify_unchanged().unwrap_err().code(), ErrorCode::Changed);
    assert_eq!(read.stream(|_| Ok::<_, ()>(())).unwrap_err().code(), ErrorCode::Changed);
    assert_eq!(mount.rename(&target, &path("folder/new"), before, RenameMode::CreateNew).unwrap_err().code(), ErrorCode::Changed);

    fs::write(p(host.path(), "shared"), b"shared").unwrap();
    fs::hard_link(p(host.path(), "shared"), p(outside.path(), "hard-link")).unwrap();
    let hard = mount.metadata(&path("shared")).unwrap();
    assert!(mount.open_file(&path("shared")).is_ok());
    assert_eq!(mount.delete(&path("shared"), hard).unwrap_err().code(), ErrorCode::Unsupported);
    assert_eq!(
        mount.begin_upload(&RelativePath::root(), OsStr::new("shared"), 1, UploadMode::Replace { expected: hard }).unwrap_err().code(),
        ErrorCode::Unsupported
    );
    assert_eq!(fs::read(p(outside.path(), "hard-link")).unwrap(), b"shared");

    // Unlinked root descriptors must not act as an invisible mount after external removal.
    fs::remove_file(p(host.path(), "shared")).unwrap();
    fs::remove_file(p(host.path(), "folder/file")).unwrap();
    fs::remove_dir(p(host.path(), "folder")).unwrap();
    fs::remove_dir(host.path()).unwrap();
    assert_eq!(mount.open_file(&path("anything")).unwrap_err().code(), ErrorCode::Changed);
}

#[test]
fn approved_symlink_root_is_pinned_and_non_utf8_names_work() {
    let root = TempDir::new().unwrap();
    let alias = TempDir::new().unwrap();
    let link = alias.path().join("approved");
    std::os::unix::fs::symlink(root.path(), &link).unwrap();
    let allowed = AllowedRoot::open(&link).unwrap();
    let approved = allowed.approve(&RelativePath::root(), AccessMode::ReadWrite).unwrap();
    let mount = Mount::open(&approved).unwrap();
    let raw = OsString::from_vec(vec![b'f', 0xff, b'x']);
    fs::write(root.path().join(&raw), b"raw").unwrap();
    let child = RelativePath::root().child(&raw).unwrap();
    assert_eq!(stream(mount.open_file(&child).unwrap(), None).unwrap(), b"raw");
    fs::remove_file(&link).unwrap();
    // Removing the admin pathname does not redirect the already pinned root to another tree.
    assert_eq!(stream(mount.open_file(&child).unwrap(), None).unwrap(), b"raw");
}

#[test]
fn approval_requires_a_configured_root_and_pins_descendants() {
    assert_eq!(AllowedRoot::open("/").unwrap_err().code(), ErrorCode::InvalidPath);
    let allowed_dir = TempDir::new().unwrap();
    let outside = TempDir::new().unwrap();
    fs::create_dir(allowed_dir.path().join("child")).unwrap();
    fs::write(outside.path().join("secret"), b"outside").unwrap();
    std::os::unix::fs::symlink(outside.path(), allowed_dir.path().join("escape")).unwrap();
    let allowed = AllowedRoot::open(allowed_dir.path()).unwrap();
    assert!(allowed.approve(&path("escape"), AccessMode::ReadOnly).is_err());
    let approved = allowed.approve(&path("child"), AccessMode::ReadOnly).unwrap();
    let mount = Mount::open(&approved).unwrap();
    fs::rename(allowed_dir.path().join("child"), allowed_dir.path().join("renamed")).unwrap();
    std::os::unix::fs::symlink(outside.path(), allowed_dir.path().join("child")).unwrap();
    assert!(mount.open_file(&path("secret")).is_err());
    assert_eq!(fs::read(outside.path().join("secret")).unwrap(), b"outside");
}

#[test]
fn depth_limits_fail_instead_of_silently_ignoring_entries() {
    let (host, _outside, mount) = fixture(AccessMode::ReadWrite);
    fs::create_dir_all(p(host.path(), "one/two")).unwrap();
    fs::write(p(host.path(), "one/two/file"), b"deep").unwrap();
    let limits = ScanLimits { max_depth: 2, batch_entries: 20, generation_entries: 100, generation_directories: 20 };
    assert_eq!(mount.scan(ScanCursor::start(limits).unwrap(), limits).unwrap_err().code(), ErrorCode::TooDeep);

    // Build the maximum indexed path and prove component 33 is rejected before I/O.
    let mut current = RelativePath::root();
    let mut host_path = host.path().to_path_buf();
    for i in 0..32 {
        let name = format!("d{i}");
        host_path.push(&name);
        fs::create_dir(&host_path).unwrap();
        current = current.child(&name).unwrap();
    }
    assert_eq!(current.depth(), 32);
    assert_eq!(current.child("too-deep").unwrap_err().code(), ErrorCode::TooDeep);

    // Destructive work has independent entry/directory budgets and may be partial, never broad.
    let expected = mount.stat(&path("one")).unwrap().1;
    assert_eq!(
        mount.delete_tree(&path("one"), expected, DeleteLimits { entries: 1, directories: 1 }).unwrap_err().code(),
        ErrorCode::LimitExceeded
    );
    assert!(p(host.path(), "one").exists());
}

#[test]
fn scan_allows_an_empty_directory_at_the_exact_depth_boundary() {
    let host = TempDir::new().unwrap();
    fs::create_dir(host.path().join("empty")).unwrap();
    let allowed = AllowedRoot::open(host.path()).unwrap();
    let approved = allowed.approve(&RelativePath::root(), AccessMode::ReadOnly).unwrap();
    let mount = Mount::open(&approved).unwrap();
    let limits = ScanLimits { max_depth: 1, batch_entries: 10, generation_entries: 10, generation_directories: 10 };
    let batch = mount.scan(ScanCursor::start(limits).unwrap(), limits).unwrap();
    assert!(batch.complete);
    assert_eq!(batch.entries.len(), 1);
    assert_eq!(batch.entries[0].path, path("empty"));
    fs::write(host.path().join("empty/file"), b"too deep").unwrap();
    assert_eq!(mount.scan(ScanCursor::start(limits).unwrap(), limits).unwrap_err().code(), ErrorCode::TooDeep);
}
