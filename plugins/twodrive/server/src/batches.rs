//! Durable upload batches and strictly batch-scoped folder reuse.
use crate::{
    Cx, TwoDrive, Tx,
    access::{self, Role},
    browse::node_info,
    idempotency,
    tables::{DriveRow, NodeRow, UploadRow},
    tables_ops::{BatchEntryRow, BatchFolderRow, BatchRow, BatchUploadRow},
    tree::check_sibling,
    util::*,
};
use twodb_sdk::prelude::*;
use twodrive_api::*;

const MAX_BATCH_ITEMS: i64 = 1000;

pub fn register(r: &mut Registrar<TwoDrive>) {
    r.method(create_batch);
    r.method(list_batches);
    r.method(get_batch);
    r.method(ensure_folder);
}

fn nonnegative(value: u64, what: &str) -> Result<i64> {
    i64::try_from(value).map_err(|_| invalid(format!("{what} is too large.")))
}

fn batch_state(batch: &BatchRow, entries: &[BatchEntryRow]) -> OperationState {
    let files = || entries.iter().filter(|e| e.kind == "file");
    let active = files().filter(|e| matches!(e.state.as_str(), "pending" | "uploading" | "finishing")).count() as i64;
    let folders_active =
        entries.iter().filter(|e| e.kind == "folder" && matches!(e.state.as_str(), "pending" | "uploading" | "finishing")).count() as i64;
    let ready = files().filter(|e| e.state == "ready").count() as i64;
    let failed = files().filter(|e| e.state == "failed").count() as i64;
    let cancelled = files().filter(|e| e.state == "cancelled").count() as i64;
    if active + folders_active > 0 || ready + failed + cancelled < batch.expected_files {
        OperationState::Running
    } else if failed > 0 {
        OperationState::Failed
    } else if cancelled > 0 {
        OperationState::Cancelled
    } else {
        OperationState::Complete
    }
}

fn info(batch: &BatchRow, entries: Vec<BatchEntryRow>) -> Result<BatchInfo> {
    let mut entries = entries;
    entries.sort_by(|a, b| a.relative_path.cmp(&b.relative_path));
    let files = entries.iter().filter(|e| e.kind == "file");
    let ready = files.clone().filter(|e| e.state == "ready").count() as u64;
    let failed = files.clone().filter(|e| e.state == "failed").count() as u64;
    let cancelled = files.clone().filter(|e| e.state == "cancelled").count() as u64;
    let known_pending = files.clone().filter(|e| matches!(e.state.as_str(), "pending" | "uploading" | "finishing")).count() as u64;
    let missing = (batch.expected_files as u64).saturating_sub(ready + failed + cancelled + known_pending);
    let state = batch_state(batch, &entries);
    let bytes_done = entries
        .iter()
        .filter(|e| e.kind == "file")
        .try_fold(0u64, |sum, e| sum.checked_add(size(e.bytes_done)?).ok_or_else(|| Error::internal("batch bytes overflow")))?;
    Ok(BatchInfo {
        id: batch.id,
        state,
        ready,
        failed,
        pending: known_pending + missing,
        cancelled,
        bytes_done,
        bytes_total: size(batch.expected_bytes)?,
        entries: entries
            .into_iter()
            .map(|e| {
                Ok(BatchEntry {
                    relative_path: e.relative_path,
                    state: match e.state.as_str() {
                        "pending" => BatchEntryState::Pending,
                        "uploading" => BatchEntryState::Uploading,
                        "finishing" => BatchEntryState::Finishing,
                        "ready" => BatchEntryState::Ready,
                        "failed" => BatchEntryState::Failed,
                        _ => BatchEntryState::Cancelled,
                    },
                    bytes_done: size(e.bytes_done)?,
                    bytes_total: size(e.bytes_total)?,
                    error: e.error,
                })
            })
            .collect::<Result<_>>()?,
    })
}

fn owned_batch(tx: &Tx, id: Id<Batch>, me: UserId) -> Result<BatchRow> {
    tx.get::<BatchRow>(&id)?.filter(|b| b.user_id == me).ok_or_else(not_found)
}

fn batch_info(tx: &Tx, batch: &BatchRow) -> Result<BatchInfo> {
    info(batch, tx.all(BatchEntryRow::query().filter(BatchEntryRow::BATCH_ID.eq(batch.id)))?)
}

fn destination(tx: &Tx, drive_id: Id<Drive>, parent_id: Option<Id<Node>>, me: UserId) -> Result<NodeRow> {
    let (drive, root, _) = access::editable_drive(tx, drive_id, me)?;
    match parent_id {
        None => Ok(root),
        Some(id) => {
            let (parent, found, _) = access::live_node(tx, id, me, Role::Edit)?;
            if found.id != drive.id || !matches!(parent.kind.as_str(), "root" | "folder") {
                return Err(invalid("The batch destination must be a folder in the selected drive."));
            }
            Ok(parent)
        }
    }
}

async fn create_batch(cx: Cx, r: CreateBatch) -> Result<BatchInfo> {
    let me = cx.user()?;
    let expected_files = nonnegative(r.expected_files, "The file count")?;
    let expected_folders = nonnegative(r.expected_folders, "The folder count")?;
    let expected_bytes = nonnegative(r.expected_bytes, "The byte count")?;
    if expected_files > MAX_BATCH_ITEMS || expected_folders > MAX_BATCH_ITEMS || expected_files + expected_folders > 2 * MAX_BATCH_ITEMS {
        return Err(invalid("One upload batch can contain at most 1,000 files and 1,000 folders."));
    }
    run(&cx, move |tx| {
        let parent = destination(tx, r.drive_id, r.destination_parent_id, me)?;
        let at = tx.now();
        let batch = BatchRow {
            id: Id::new(),
            user_id: me,
            drive_id: r.drive_id,
            destination_parent_id: parent.id,
            expected_files,
            expected_folders,
            expected_bytes,
            created_at: at,
            updated_at: at,
        };
        tx.insert(&batch)?;
        batch_info(tx, &batch)
    })
    .await
}

async fn get_batch(cx: Cx, r: GetBatch) -> Result<BatchInfo> {
    let me = cx.user()?;
    run(&cx, move |tx| {
        let batch = owned_batch(tx, r.batch_id, me)?;
        batch_info(tx, &batch)
    })
    .await
}

async fn list_batches(cx: Cx, r: ListBatches) -> Result<BatchPage> {
    let me = cx.user()?;
    let count = page_size(r.limit)?;
    run(&cx, move |tx| {
        let cursor = match r.cursor.as_deref() {
            None => None,
            Some(c) => Some(
                unbase64(c)
                    .and_then(|v| String::from_utf8(v).ok())
                    .and_then(|v| v.parse::<Id<Batch>>().ok())
                    .ok_or_else(|| Error::new("twodrive.invalid_cursor", "This list cursor is no longer valid."))?,
            ),
        };
        let mut batches = tx.all(BatchRow::query().filter(BatchRow::USER_ID.eq(me)))?;
        batches.sort_by(|a, b| b.created_at.cmp(&a.created_at).then(b.id.cmp(&a.id)));
        if let Some(anchor) = cursor {
            let position = batches
                .iter()
                .position(|b| b.id == anchor)
                .ok_or_else(|| Error::new("twodrive.invalid_cursor", "This list cursor is no longer valid."))?;
            batches = batches.split_off(position + 1);
        }
        let more = batches.len() > count;
        batches.truncate(count);
        let next = more.then(|| batches.last().map(|b| base64(b.id.to_string().as_bytes()))).flatten();
        let items = batches.iter().map(|b| batch_info(tx, b)).collect::<Result<_>>()?;
        Ok(Page { items, next })
    })
    .await
}

/// Returns the path relative to the batch destination only if `parent` is the destination or
/// a current folder created by this same batch. This check is repeated for uploads.
pub fn batch_path(tx: &Tx, batch: &BatchRow, parent: Id<Node>, name: &str) -> Result<String> {
    if parent == batch.destination_parent_id {
        return Ok(name.into());
    }
    let parent_entry = tx
        .first(BatchEntryRow::query().filter(BatchEntryRow::BATCH_ID.eq(batch.id)).filter(BatchEntryRow::NODE_ID.eq(parent)))?
        .filter(|e| e.kind == "folder" && e.state == "ready")
        .ok_or_else(|| invalid("A batch upload must stay inside folders created by that batch."))?;
    let association = tx.get::<BatchFolderRow>(&(batch.id, parent))?.ok_or_else(|| Error::internal("batch folder has no association"))?;
    let current = tx.get::<NodeRow>(&parent)?.ok_or_else(not_found)?;
    if association.parent_id != current.parent_id.ok_or_else(not_found)?
        || association.name_key != current.name_key
        || current.trashed_with.is_some()
    {
        return Err(invalid("A batch folder was moved or renamed. Start a new upload batch."));
    }
    Ok(format!("{}/{name}", parent_entry.relative_path))
}

fn folder_node(parent: &NodeRow, name: String, key: String, me: UserId, at: i64) -> NodeRow {
    NodeRow {
        id: Id::new(),
        drive_id: parent.drive_id,
        parent_id: Some(parent.id),
        kind: "folder".into(),
        name,
        name_key: key,
        name_scoped: true,
        file_id: None,
        pending_file_id: None,
        size: 0,
        mime: String::new(),
        created_by: me,
        created_at: at,
        updated_by: me,
        updated_at: at,
        trashed_with: None,
        trashed_at: None,
        trash_parent: None,
        state: "ready".into(),
        mount_path: None,
        mount_fingerprint: None,
    }
}

async fn ensure_folder(cx: Cx, r: EnsureFolder) -> Result<NodeInfo> {
    let me = cx.user()?;
    let (name, key) = normalize_name(&r.name)?;
    let lookup_key = key.clone();
    let mounted = run(&cx, move |tx| {
        let batch = owned_batch(tx, r.batch_id, me)?;
        let parent = destination(tx, batch.drive_id, Some(r.parent_id.unwrap_or(batch.destination_parent_id)), me)?;
        let existing = tx.first(
            BatchFolderRow::query()
                .filter(BatchFolderRow::BATCH_ID.eq(batch.id))
                .filter(BatchFolderRow::PARENT_ID.eq(parent.id))
                .filter(BatchFolderRow::NAME_KEY.eq(lookup_key.clone())),
        )?;
        Ok((parent, existing))
    })
    .await?;
    if let Some(association) = mounted.1 {
        let id = association.node_id;
        return run(&cx, move |tx| {
            let node = tx.get::<NodeRow>(&id)?.ok_or_else(not_found)?;
            access::live_node(tx, id, me, Role::Edit)?;
            node_info(tx, &node, Role::Edit, me)
        })
        .await;
    }
    let parent = mounted.0;
    if run(&cx, move |tx| Ok(tx.get::<DriveRow>(&parent.drive_id)?.is_some_and(|d| d.kind == "mount"))).await? {
        return crate::mounts::ensure_batch_folder(cx, r, parent, name, key, me).await;
    }
    run(&cx, move |tx| {
        idempotency::run(tx, me, <EnsureFolder as twodb_contract::Request>::NAME, r.operation_key.clone(), &r, || {
            let batch = owned_batch(tx, r.batch_id, me)?;
            let parent = destination(tx, batch.drive_id, Some(r.parent_id.unwrap_or(batch.destination_parent_id)), me)?;
            if parent.drive_id != r.drive_id || batch.drive_id != r.drive_id {
                return Err(invalid("The folder, batch and drive must belong to the same drive."));
            }
            let path = batch_path(tx, &batch, parent.id, &name)?;
            if let Some(association) = tx.first(
                BatchFolderRow::query()
                    .filter(BatchFolderRow::BATCH_ID.eq(batch.id))
                    .filter(BatchFolderRow::PARENT_ID.eq(parent.id))
                    .filter(BatchFolderRow::NAME_KEY.eq(key.clone())),
            )? {
                let node = tx.get::<NodeRow>(&association.node_id)?.ok_or_else(not_found)?;
                access::live_node(tx, node.id, me, Role::Edit)?;
                if node.parent_id != Some(parent.id) || node.name_key != key || node.kind != "folder" {
                    return Err(conflict("The batch folder is no longer at its original path."));
                }
                let entry = tx
                    .first(BatchEntryRow::query().filter(BatchEntryRow::BATCH_ID.eq(batch.id)).filter(BatchEntryRow::NODE_ID.eq(node.id)))?
                    .filter(|e| e.kind == "folder")
                    .ok_or_else(|| Error::internal("batch folder entry is missing"))?;
                let expected = batch_path(tx, &batch, parent.id, &node.name)?;
                if entry.relative_path != expected {
                    return Err(Error::internal("batch folder path mismatch"));
                }
                return node_info(tx, &node, Role::Edit, me);
            }
            // Never adopt a same-name folder from another batch or an ordinary folder.
            check_sibling(tx, parent.drive_id, Some(parent.id), &key, None)?;
            if crate::tree::depth(tx, &parent)? >= MAX_DEPTH {
                return Err(invalid("A drive can have at most 32 folder levels."));
            }
            let folders = tx.count(BatchEntryRow::query().filter(BatchEntryRow::BATCH_ID.eq(batch.id)))? as i64
                - tx.all(BatchEntryRow::query().filter(BatchEntryRow::BATCH_ID.eq(batch.id)))?.iter().filter(|e| e.kind == "file").count()
                    as i64;
            if folders >= batch.expected_folders {
                return Err(invalid("This batch has reached its declared folder count."));
            }
            let node = folder_node(&parent, name, key.clone(), me, tx.now());
            let at = tx.now();
            tx.insert(&node)?;
            tx.insert(&BatchFolderRow { batch_id: batch.id, node_id: node.id, parent_id: parent.id, name_key: key, created_at: at })?;
            tx.insert(&BatchEntryRow {
                batch_id: batch.id,
                relative_path: path,
                node_id: node.id,
                kind: "folder".into(),
                state: "ready".into(),
                bytes_done: 0,
                bytes_total: 0,
                error: None,
                created_at: at,
                updated_at: at,
            })?;
            tx.edit::<BatchRow>(&batch.id, |b| b.updated_at = at)?;
            node_info(tx, &node, Role::Edit, me)
        })
    })
    .await
}

/// Called by `upload.start`, after its ordinary destination ACL checks and in the same transaction.
/// The relative path is derived from durable folder associations, never accepted from the browser.
pub fn attach_upload(tx: &Tx, me: UserId, batch_id: Id<Batch>, upload_id: Id<Upload>, node: &NodeRow) -> Result<()> {
    let batch = owned_batch(tx, batch_id, me)?;
    if node.drive_id != batch.drive_id || node.created_by != me {
        return Err(invalid("This upload does not belong to the selected batch."));
    }
    let parent = node.parent_id.ok_or_else(not_found)?;
    // Recheck the parent now; attachment is not authorization by possession of a batch id.
    access::live_node(tx, parent, me, Role::Edit)?;
    let relative_path = batch_path(tx, &batch, parent, &node.name)?;
    if tx.get::<BatchEntryRow>(&(batch.id, relative_path.clone()))?.is_some() {
        return Err(conflict("This path already has an entry in the upload batch."));
    }
    let files =
        tx.all(BatchEntryRow::query().filter(BatchEntryRow::BATCH_ID.eq(batch.id)))?.into_iter().filter(|e| e.kind == "file").count()
            as i64;
    if files >= batch.expected_files {
        return Err(invalid("This batch has reached its declared file count."));
    }
    let at = tx.now();
    tx.insert(&BatchEntryRow {
        batch_id: batch.id,
        relative_path: relative_path.clone(),
        node_id: node.id,
        kind: "file".into(),
        state: "uploading".into(),
        bytes_done: 0,
        bytes_total: node.size,
        error: None,
        created_at: at,
        updated_at: at,
    })?;
    tx.insert(&BatchUploadRow { id: upload_id, batch_id, relative_path })?;
    tx.edit::<BatchRow>(&batch.id, |b| b.updated_at = at)?;
    Ok(())
}

fn upload_entry<'a>(tx: &Tx, upload: &UploadRow) -> Result<Option<(BatchRow, BatchEntryRow)>> {
    let Some(link) = tx.get::<BatchUploadRow>(&upload.id)? else { return Ok(None) };
    let batch = tx.get::<BatchRow>(&link.batch_id)?.ok_or_else(|| Error::internal("upload batch is missing"))?;
    let entry =
        tx.get::<BatchEntryRow>(&(link.batch_id, link.relative_path))?.ok_or_else(|| Error::internal("upload batch entry is missing"))?;
    if entry.node_id != upload.node_id {
        return Err(Error::internal("upload batch entry points at another node"));
    }
    Ok(Some((batch, entry)))
}

pub fn upload_finishing(tx: &Tx, upload: &UploadRow) -> Result<()> {
    if let Some((batch, entry)) = upload_entry(tx, upload)? {
        if entry.state != "ready" {
            tx.edit::<BatchEntryRow>(&(entry.batch_id, entry.relative_path), |e| {
                e.state = "finishing".into();
                e.error = None;
                e.updated_at = tx.now();
            })?;
            tx.edit::<BatchRow>(&batch.id, |b| b.updated_at = tx.now())?;
        }
    }
    Ok(())
}

pub fn upload_finished(tx: &Tx, upload: &UploadRow, node: &NodeRow) -> Result<()> {
    if let Some((batch, entry)) = upload_entry(tx, upload)? {
        tx.edit::<BatchEntryRow>(&(entry.batch_id, entry.relative_path), |e| {
            e.state = "ready".into();
            e.bytes_done = node.size;
            e.bytes_total = node.size;
            e.error = None;
            e.updated_at = tx.now();
        })?;
        tx.edit::<BatchRow>(&batch.id, |b| b.updated_at = tx.now())?;
    }
    Ok(())
}

pub fn upload_cancelled(tx: &Tx, upload: &UploadRow) -> Result<()> {
    if let Some((batch, entry)) = upload_entry(tx, upload)? {
        if entry.state != "ready" {
            tx.edit::<BatchEntryRow>(&(entry.batch_id, entry.relative_path), |e| {
                e.state = "cancelled".into();
                e.bytes_done = 0;
                e.error = Some("Upload cancelled before it was finished.".into());
                e.updated_at = tx.now();
            })?;
            tx.edit::<BatchRow>(&batch.id, |b| b.updated_at = tx.now())?;
        }
    }
    Ok(())
}

pub fn upload_failed(tx: &Tx, upload: &UploadRow, message: &str) -> Result<()> {
    if let Some((batch, entry)) = upload_entry(tx, upload)? {
        tx.edit::<BatchEntryRow>(&(entry.batch_id, entry.relative_path), |e| {
            e.state = "failed".into();
            e.bytes_done = 0;
            e.error = Some(message.into());
            e.updated_at = tx.now();
        })?;
        tx.edit::<BatchRow>(&batch.id, |b| b.updated_at = tx.now())?;
    }
    Ok(())
}
