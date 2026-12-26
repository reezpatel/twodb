//! Owner-private ZIP archives built by durable jobs.
//!
//! Source streams are copied into a bounded local temporary ZIP in 1 MiB chunks. No source
//! file is read wholesale. The completed ZIP is uploaded with `Files::save_stream`, also
//! without a whole-file buffer.
use crate::{
    Cx, TwoDrive, Tx,
    access::{self, Role},
    idempotency,
    tables::NodeRow,
    tables_ops::{ArchiveEntryRow, ArchiveRow},
    util::*,
    zip::ZipWriter,
};
use std::{
    collections::BTreeSet,
    io::Write,
    path::{Path, PathBuf},
};
use twodb_sdk::prelude::*;
use twodrive_api::*;

const MAX_ARCHIVE_FILES: usize = 10_000;
const MAX_ARCHIVE_PATH_BYTES: usize = 8 << 20;
const MAX_ZIP32_BYTES: u64 = u32::MAX as u64 - 1;
const CHUNK: usize = 1 << 20;
const ARCHIVE_LIFETIME: i64 = 24 * 60 * 60 * 1000;

pub fn register(r: &mut Registrar<TwoDrive>) {
    r.method(create_archive);
    r.method(get_archive);
    r.method(cancel_archive);
    r.method(download_archive);
    r.method(resolve_drive_file);
    r.job(run_archive);
}

fn info(row: &ArchiveRow) -> Result<ArchiveInfo> {
    Ok(ArchiveInfo {
        id: row.id,
        name: row.name.clone(),
        state: match row.state.as_str() {
            "queued" => ArchiveState::Queued,
            "running" => ArchiveState::Running,
            "ready" => ArchiveState::Ready,
            "failed" => ArchiveState::Failed,
            "cancelled" => ArchiveState::Cancelled,
            _ => ArchiveState::Expired,
        },
        files_done: size(row.files_done)?,
        files_total: size(row.files_total)?,
        bytes_done: size(row.bytes_done)?,
        bytes_total: size(row.bytes_total)?,
        created_at: row.created_at,
        error: row.error.clone(),
    })
}

fn owned(tx: &Tx, id: Id<Archive>, me: UserId) -> Result<ArchiveRow> {
    tx.get::<ArchiveRow>(&id)?.filter(|a| a.user_id == me).ok_or_else(not_found)
}

fn archive_info(tx: &Tx, id: Id<Archive>, me: UserId) -> Result<ArchiveInfo> {
    let mut row = owned(tx, id, me)?;
    if row.state == "ready" && row.expires_at.is_some_and(|at| at <= tx.now()) {
        tx.edit::<ArchiveRow>(&row.id, |a| {
            a.state = "expired".into();
            a.updated_at = tx.now();
            a.error = Some("This archive download has expired. Create a new archive.".into());
        })?;
        row = owned(tx, id, me)?;
    }
    info(&row)
}

fn archive_name(raw: &str) -> Result<String> {
    let raw = raw.trim().strip_suffix(".zip").unwrap_or(raw.trim());
    let (name, _) = normalize_name(raw)?;
    Ok(format!("{name}.zip"))
}

fn add_path(paths: &mut BTreeSet<String>, path_bytes: &mut usize, path: String) -> Result<()> {
    *path_bytes = path_bytes.checked_add(path.len()).ok_or_else(|| invalid("The archive manifest is too large."))?;
    if *path_bytes > MAX_ARCHIVE_PATH_BYTES {
        return Err(invalid("The archive manifest is too large."));
    }
    if !paths.insert(path) {
        return Err(invalid("The archive contains a duplicate path."));
    }
    Ok(())
}

fn file_path(path: &str, name: &str, used: &BTreeSet<String>) -> String {
    if !used.contains(path) {
        return path.into();
    }
    let (stem, extension) = name.rsplit_once('.').filter(|(a, _)| !a.is_empty()).unwrap_or((name, ""));
    let parent = path.strip_suffix(name).unwrap_or("");
    for n in 2..=100_000 {
        let candidate = if extension.is_empty() { format!("{parent}{stem} ({n})") } else { format!("{parent}{stem} ({n}).{extension}") };
        if !used.contains(&candidate) {
            return candidate;
        }
    }
    // The manifest limit makes this unreachable, but do not silently overwrite if it changes.
    format!("{parent}{stem}-{}", Id::<()>::new())
}

/// Builds a bounded manifest and revalidates every selected source. Nested selections collapse;
/// duplicate file basenames receive deterministic suffixes rather than overwriting ZIP entries.
fn prepare_manifest(tx: &Tx, archive: &ArchiveRow, ids: &[Id<Node>], me: UserId) -> Result<(i64, i64)> {
    let selected: BTreeSet<_> = ids.iter().copied().collect();
    let mut paths = BTreeSet::new();
    let mut path_bytes = 0usize;
    let mut files = 0usize;
    let mut bytes = 0i64;
    let mut ordinal = 0i64;
    let mut stack: Vec<(Id<Node>, String)> = vec![];
    for id in ids.iter().rev() {
        let (node, _, _) = access::live_node(tx, *id, me, Role::View)?;
        if node.kind == "root" || node.pending_file_id.is_some() {
            return Err(invalid("Choose live files or folders, not a drive root or pending upload."));
        }
        let mut current = node.parent_id;
        let mut nested = false;
        for _ in 0..=MAX_DEPTH {
            let Some(id) = current else { break };
            if selected.contains(&id) {
                nested = true;
                break;
            }
            current = tx.get::<NodeRow>(&id)?.and_then(|n| n.parent_id);
        }
        if !nested {
            stack.push((node.id, node.name.clone()));
        }
    }
    while let Some((id, prefix)) = stack.pop() {
        let (node, _, _) = access::live_node(tx, id, me, Role::View)?;
        if node.pending_file_id.is_some() {
            return Err(Error::new("twodrive.upload_pending", "Finish pending uploads before archiving this folder."));
        }
        match node.kind.as_str() {
            "file" => {
                if files >= MAX_ARCHIVE_FILES {
                    return Err(invalid("An archive can contain at most 10,000 files."));
                }
                let path = file_path(&prefix, &node.name, &paths);
                add_path(&mut paths, &mut path_bytes, path.clone())?;
                bytes = bytes.checked_add(node.size).ok_or_else(|| invalid("The archive is too large."))?;
                if node.size < 0 || bytes as u64 > MAX_ZIP32_BYTES {
                    return Err(invalid("The archive exceeds the ZIP32 size limit."));
                }
                tx.insert(&ArchiveEntryRow {
                    id: Id::new(),
                    archive_id: archive.id,
                    ordinal,
                    source_id: id,
                    path,
                    size: node.size,
                    state: "pending".into(),
                })?;
                ordinal += 1;
                files += 1;
            }
            "folder" => {
                add_path(&mut paths, &mut path_bytes, format!("{prefix}/"))?;
                tx.insert(&ArchiveEntryRow {
                    id: Id::new(),
                    archive_id: archive.id,
                    ordinal,
                    source_id: id,
                    path: prefix.clone(),
                    size: 0,
                    state: "skipped".into(),
                })?;
                ordinal += 1;
                let mut children = tx.all(
                    NodeRow::query().filter(NodeRow::PARENT_ID.eq(id)).filter(NodeRow::TRASHED_WITH.is_null()).order(NodeRow::ID.desc()),
                )?;
                children.sort_by(|a, b| b.name_key.cmp(&a.name_key).then(b.id.cmp(&a.id)));
                for child in children {
                    access::live_node(tx, child.id, me, Role::View)?;
                    if child.pending_file_id.is_some() {
                        return Err(Error::new("twodrive.upload_pending", "Finish pending uploads before archiving this folder."));
                    }
                    stack.push((child.id, format!("{prefix}/{}", child.name)));
                }
            }
            _ => return Err(invalid("A drive root cannot be archived.")),
        }
        if ordinal as usize > MAX_ARCHIVE_FILES * 4 || stack.len() + files > MAX_ARCHIVE_FILES * 4 {
            return Err(invalid("The archive manifest is too large."));
        }
    }
    Ok((files as i64, bytes))
}

async fn create_archive(cx: Cx, r: CreateArchive) -> Result<ArchiveInfo> {
    let me = cx.user()?;
    if r.ids.is_empty() || r.ids.len() > MAX_IDS {
        return Err(invalid("Choose 1 to 100 files or folders."));
    }
    let unique: BTreeSet<_> = r.ids.iter().collect();
    if unique.len() != r.ids.len() {
        return Err(invalid("Choose each item only once."));
    }
    let archive_name = archive_name(&r.name)?;
    let id = Id::derived("twodrive.archive.operation", &format!("{me}\n{}", r.operation_key));
    let request_hash = idempotency::hash(<CreateArchive as twodb_contract::Request>::NAME, &r)?;
    run(&cx, move |tx| {
        idempotency::validate(&r.operation_key)?;
        if let Some(old) = tx.get::<ArchiveRow>(&id)?.filter(|a| a.user_id == me) {
            if old.request_hash != request_hash {
                return Err(Error::new("twodrive.operation_conflict", "This operation key was used for a different archive."));
            }
            return info(&old);
        }
        let at = tx.now();
        let row = ArchiveRow {
            id,
            user_id: me,
            name: archive_name,
            state: "queued".into(),
            files_done: 0,
            files_total: 0,
            bytes_done: 0,
            bytes_total: 0,
            created_at: at,
            updated_at: at,
            error: None,
            operation_key: r.operation_key.clone(),
            request_hash,
            file_id: None,
            output_size: 0,
            expires_at: None,
        };
        let (files, bytes) = prepare_manifest(tx, &row, &r.ids, me)?;
        tx.insert(&ArchiveRow { files_total: files, bytes_total: bytes, ..row })?;
        tx.enqueue(RunArchive { archive_id: id }.key(format!("twodrive-archive:{id}")))?;
        archive_info(tx, id, me)
    })
    .await
}

async fn get_archive(cx: Cx, r: GetArchive) -> Result<ArchiveInfo> {
    let me = cx.user()?;
    run(&cx, move |tx| archive_info(tx, r.archive_id, me)).await
}

async fn cancel_archive(cx: Cx, r: CancelArchive) -> Result<ArchiveInfo> {
    let me = cx.user()?;
    let id = r.archive_id;
    run(&cx, move |tx| {
        let row = owned(tx, id, me)?;
        if matches!(row.state.as_str(), "queued" | "running") {
            tx.edit::<ArchiveRow>(&id, |a| {
                a.state = "cancelled".into();
                a.error = Some("Archive creation was cancelled. No partial download is available.".into());
                a.updated_at = tx.now();
                a.file_id = None;
                a.output_size = 0;
            })?;
        }
        archive_info(tx, id, me)
    })
    .await
}

async fn download_archive(cx: Cx, r: DownloadArchive) -> Result<FileLink> {
    let me = cx.user()?;
    let row = run(&cx, move |tx| {
        let row = owned(tx, r.archive_id, me)?;
        if row.state != "ready" || row.expires_at.is_some_and(|at| at <= tx.now()) {
            return Err(Error::new("twodrive.archive_unavailable", "This archive is not ready or has expired."));
        }
        Ok(row)
    })
    .await?;
    let file = row.file_id.ok_or_else(|| Error::internal("ready archive has no file"))?;
    let url = cx.files().unfiltered("archive owner and ready state checked before download").download_link(&row, file, &row.name).await?;
    Ok(FileLink {
        node_id: Id::derived("twodrive.archive.node", &row.id.to_string()),
        url,
        name: row.name,
        size: size(row.output_size)?,
        mime: "application/zip".into(),
        expires_at: cx.now() + LINK_LIFETIME,
    })
}

async fn resolve_drive_file(cx: Cx, r: ResolveDriveFile) -> Result<DriveFile> {
    let me = cx.user()?;
    run(&cx, move |tx| {
        let (node, drive, _) = access::live_node(tx, r.node_id, me, Role::View)?;
        if drive.kind == "mount" || node.kind != "file" || node.state != "ready" {
            return Err(not_found());
        }
        Ok(DriveFile {
            node_id: node.id,
            drive_id: drive.id,
            file_id: node.file_id.ok_or_else(not_found)?,
            name: node.name,
            size: size(node.size)?,
            mime: node.mime,
        })
    })
    .await
}

fn temporary_path(id: Id<Archive>) -> PathBuf {
    std::env::temp_dir().join(format!("twodrive-{id}.zip"))
}

fn remove_temporary(path: &Path) {
    if let Err(e) = std::fs::remove_file(path)
        && e.kind() != std::io::ErrorKind::NotFound
    {
        warn!(path = %path.display(), error = %e, "could not remove archive temporary file");
    }
}

fn io_error(e: std::io::Error) -> Error {
    Error::new("twodrive.archive_io", format!("The ZIP could not be written: {e}"))
}

async fn next_entry(cx: &Cx, id: Id<Archive>, me: UserId) -> Result<Option<(ArchiveEntryRow, NodeRow)>> {
    run(cx, move |tx| {
        let archive = owned(tx, id, me)?;
        if archive.state == "cancelled" {
            return Ok::<Option<(ArchiveEntryRow, NodeRow)>, Error>(None);
        }
        let entry = tx.first(
            ArchiveEntryRow::query()
                .filter(ArchiveEntryRow::ARCHIVE_ID.eq(id))
                .filter(ArchiveEntryRow::STATE.eq("pending"))
                .order(ArchiveEntryRow::ORDINAL.asc()),
        )?;
        let Some(entry) = entry else { return Ok::<Option<(ArchiveEntryRow, NodeRow)>, Error>(None) };
        let (node, _, _) = access::live_node(tx, entry.source_id, me, Role::View)?;
        if node.kind != "file" || node.state != "ready" || (node.mount_path.is_some() && node.mount_fingerprint.is_none()) {
            return Err(not_found());
        }
        if node.size != entry.size {
            return Err(Error::new(
                "twodrive.archive_changed",
                "A source file changed while the archive was being created. Create a new archive.",
            ));
        }
        Ok(Some((entry, node)))
    })
    .await
}

async fn record_entry(cx: &Cx, id: Id<Archive>, me: UserId, entry: ArchiveEntryRow) -> Result<bool> {
    run(cx, move |tx| {
        let archive = owned(tx, id, me)?;
        if archive.state == "cancelled" {
            return Ok(false);
        }
        // Recheck source access after its stream finished, before any progress is committed.
        access::live_node(tx, entry.source_id, me, Role::View)?;
        if entry.state != "pending" {
            return Err(Error::internal("archive entry was not pending"));
        }
        tx.edit::<ArchiveEntryRow>(&entry.id, |e| e.state = "done".into())?;
        tx.edit::<ArchiveRow>(&id, |a| {
            a.state = "running".into();
            a.files_done += 1;
            a.bytes_done += entry.size;
            a.updated_at = tx.now();
        })?;
        Ok(true)
    })
    .await
}

async fn reserve_output(cx: &Cx, id: Id<Archive>, me: UserId, output_size: u64) -> Result<ArchiveRow> {
    run(cx, move |tx| {
        let archive = owned(tx, id, me)?;
        if archive.state == "cancelled" {
            return Err(Error::new("twodrive.archive_cancelled", "Archive creation was cancelled."));
        }
        if archive.state == "ready" {
            return Ok(archive);
        }
        let pending =
            tx.count(ArchiveEntryRow::query().filter(ArchiveEntryRow::ARCHIVE_ID.eq(id)).filter(ArchiveEntryRow::STATE.eq("pending")))?;
        if pending != 0 || archive.files_done != archive.files_total {
            return Err(Error::internal("archive output was reserved before its manifest finished"));
        }
        let file = archive.file_id.unwrap_or_else(FileId::new);
        tx.edit::<ArchiveRow>(&id, |a| {
            a.state = "running".into();
            a.file_id = Some(file);
            a.output_size = output_size as i64;
            a.updated_at = tx.now();
        })?;
        owned(tx, id, me)
    })
    .await
}

/// Streams the completed private ZIP into its row-owned file reservation.
async fn store_output(cx: &Cx, row: &ArchiveRow, path: &Path) -> Result<()> {
    let file = row.file_id.ok_or_else(|| Error::internal("archive has no output reservation"))?;
    let upload = tokio::fs::File::open(path).await.map_err(Error::internal)?;
    let size_on_disk = upload.metadata().await.map_err(Error::internal)?.len();
    if size_on_disk != size(row.output_size)? {
        return Err(Error::internal("archive size changed before upload"));
    }
    use futures_util::StreamExt;
    let body = tokio_util::io::ReaderStream::new(upload).map(|piece| piece.map_err(Error::internal));
    match cx
        .files()
        .unfiltered("store only the signed-in owner's private archive")
        .save_stream(row, file, "application/zip", size_on_disk, Box::pin(body))
        .await
    {
        Err(e) if e.code == "file.already_uploaded" => {
            cx.files().unfiltered("verify a previously stored owner archive").finish(row, file).await
        }
        result => result,
    }
}

async fn finish_archive(cx: &Cx, id: Id<Archive>, me: UserId) -> Result<()> {
    run(cx, move |tx| {
        let row = owned(tx, id, me)?;
        if row.state == "cancelled" {
            return Ok(());
        }
        tx.edit::<ArchiveRow>(&id, |a| {
            a.state = "ready".into();
            a.error = None;
            a.expires_at = Some(tx.now() + ARCHIVE_LIFETIME);
            a.updated_at = tx.now();
        })?;
        Ok(())
    })
    .await
}

async fn fail_archive(cx: &Cx, id: Id<Archive>, me: UserId, error: &Error) -> Result<()> {
    let stored = format!("{}: {}", error.code, error.message);
    run(cx, move |tx| {
        let row = owned(tx, id, me)?;
        if row.state == "cancelled" {
            return Ok(());
        }
        tx.edit::<ArchiveRow>(&id, |a| {
            a.state = "failed".into();
            a.error = Some(stored.clone());
            a.updated_at = tx.now();
            a.file_id = None;
            a.output_size = 0;
        })?;
        Ok(())
    })
    .await
}

async fn run_archive(cx: Cx, job: RunArchive) -> Result<()> {
    let me = cx.user()?;
    let path = temporary_path(job.archive_id);
    remove_temporary(&path);
    let result = build_archive(&cx, job.archive_id, me, &path).await;
    remove_temporary(&path);
    match result {
        Ok(()) => Ok(()),
        Err(e) if e.code == "twodrive.archive_cancelled" => Ok(()),
        Err(e) => {
            fail_archive(&cx, job.archive_id, me, &e).await?;
            // The job itself is deliberately successful after a durable terminal failure. Its
            // state and error remain visible; retries must not rebuild a revoked source forever.
            Ok(())
        }
    }
}

async fn build_archive(cx: &Cx, id: Id<Archive>, me: UserId, path: &Path) -> Result<()> {
    let archive = run(cx, move |tx| {
        let row = owned(tx, id, me)?;
        if matches!(row.state.as_str(), "ready" | "failed" | "cancelled") {
            return Ok::<Option<ArchiveRow>, Error>(None);
        }
        tx.edit::<ArchiveRow>(&id, |a| {
            a.state = "running".into();
            a.updated_at = tx.now();
        })?;
        Ok(Some(row))
    })
    .await?;
    if archive.is_none() {
        return Ok(());
    }
    // One process-local archive path per id; keyed framework jobs serialize normal runs.
    let file = std::fs::File::create(path).map_err(io_error)?;
    let mut zip = ZipWriter::new(std::io::BufWriter::with_capacity(CHUNK, file));
    let mut directories = BTreeSet::new();
    let entries = run(cx, move |tx| {
        Ok::<Vec<ArchiveEntryRow>, Error>(
            tx.all(ArchiveEntryRow::query().filter(ArchiveEntryRow::ARCHIVE_ID.eq(id)).order(ArchiveEntryRow::ORDINAL.asc()))?,
        )
    })
    .await?;
    for entry in entries {
        if entry.state == "skipped" {
            if directories.insert(entry.path.clone()) {
                zip.directory(&entry.path).map_err(io_error)?;
            }
            continue;
        }
        let Some((current, source)) = next_entry(cx, id, me).await? else {
            return Err(Error::new("twodrive.archive_cancelled", "Archive creation was cancelled."));
        };
        if current.ordinal != entry.ordinal {
            return Err(Error::internal("archive manifest order changed"));
        }
        let parts: Vec<_> = entry.path.split('/').collect();
        for index in 1..parts.len() {
            let directory = parts[..index].join("/");
            if directories.insert(directory.clone()) {
                zip.directory(&directory).map_err(io_error)?;
            }
        }
        let file_id = source.file_id;
        let mut stream = if source.mount_path.is_some() {
            crate::mounts::member_stream(cx, source.clone(), me, None).await?.0
        } else {
            cx.files()
                .unfiltered("archive source view ACL checked before each stream")
                .stream(&source, file_id.ok_or_else(not_found)?, None)
                .await?
        };
        let mut output = zip.file(&entry.path).map_err(io_error)?;
        let mut total = 0u64;
        use futures_util::StreamExt;
        while let Some(piece) = stream.next().await {
            let piece = piece?;
            if piece.is_empty() {
                continue;
            }
            total = total.checked_add(piece.len() as u64).ok_or_else(|| Error::internal("archive entry size overflow"))?;
            if total > size(entry.size)? {
                return Err(Error::new("twodrive.archive_changed", "A source file grew while it was being archived."));
            }
            output.write_all(&piece).map_err(io_error)?;
        }
        output.finish().map_err(io_error)?;
        if total != size(entry.size)? {
            return Err(Error::new("twodrive.archive_changed", "A source file ended before its recorded size."));
        }
        if !record_entry(cx, id, me, current).await? {
            return Err(Error::new("twodrive.archive_cancelled", "Archive creation was cancelled."));
        }
        tokio::task::yield_now().await;
    }
    let output = zip.finish().map_err(io_error)?;
    let mut output = output.into_inner().map_err(|e| io_error(e.into_error()))?;
    output.flush().map_err(io_error)?;
    let output_size = output.metadata().map_err(io_error)?.len();
    if output_size > MAX_ZIP32_BYTES || output_size > i64::MAX as u64 {
        return Err(invalid("The archive exceeds the ZIP32 size limit."));
    }
    drop(output);
    let reserved = reserve_output(cx, id, me, output_size).await?;
    if reserved.state == "ready" {
        return Ok(());
    }
    store_output(cx, &reserved, path).await?;
    finish_archive(cx, id, me).await
}
