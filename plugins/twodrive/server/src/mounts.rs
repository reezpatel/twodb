//! Approved mount registration, bounded reconciliation, and server-private host paths.
use crate::{
    Cx, TwoDrive, Tx,
    access::{Role, live_node, subtree_contains},
    tables::{DriveRow, NodeRow, OperationRow, UploadRow},
    tree::depth,
    util::*,
};
use futures_util::{StreamExt, stream};
use std::{
    collections::BTreeSet,
    ffi::{OsStr, OsString},
};
use tokio::sync::mpsc;
use twodb_mounts::{AccessMode, EntryKind, Fingerprint, MountHandle, MountedRead, RangeHeader, RelativePath, ScanCursor};
use twodb_sdk::{Request, prelude::*, runtime::StoredStream};
use twodrive_api::*;

#[table(visible = "server")]
pub struct MountRow {
    pub id: Id<Mount>,
    #[index]
    pub drive_id: Id<Drive>,
    pub root: String,
    pub descendant: String,
    pub mode: String,
    pub scan_seconds: i64,
    pub generation: i64,
    pub last_scan_at: Option<i64>,
    #[index]
    pub state: String,
    pub error: Option<String>,
    pub handle: Option<i64>,
    pub created_by: UserId,
    pub created_at: i64,
}
#[table(visible = "server", index = "mount_id,generation", index = "mount_id,node_id")]
pub struct MountSeenRow {
    #[id]
    pub mount_id: Id<Mount>,
    #[id]
    pub generation: String,
    #[id]
    pub node_id: Id<Node>,
}
#[table(visible = "server", index = "mount_id,path_key")]
pub struct MountPathRow {
    pub id: Id<Node>,
    pub mount_id: Id<Mount>,
    /// Server-only normalized host path; it is never emitted in an ordinary DTO.
    pub path_key: String,
}

pub fn register(r: &mut Registrar<TwoDrive>) {
    r.table::<MountRow>();
    r.table::<MountSeenRow>();
    r.table::<MountPathRow>();
    r.method(list_mounts);
    r.method(create_mount);
    r.method(update_mount);
    r.method(rescan_mount);
    r.method(remove_mount);
    r.job(scan_mount);
    r.every("twodrive.mounts.schedule", std::time::Duration::from_secs(60), schedule_scans);
}

fn mount_mode(mode: &MountMode) -> (&'static str, AccessMode) {
    match mode {
        MountMode::Ro => ("ro", AccessMode::ReadOnly),
        MountMode::Rw => ("rw", AccessMode::ReadWrite),
    }
}
fn info(tx: &Tx, row: MountRow, me: UserId, admin: bool) -> Result<MountInfo> {
    let drive = tx.get::<DriveRow>(&row.drive_id)?.ok_or_else(not_found)?;
    let role = crate::access::drive_role(tx, &drive, me, tx.is_member(me)?);
    let drive = crate::drives::drive_info(tx, drive, role)?;
    Ok(MountInfo {
        id: row.id,
        drive,
        mode: if row.mode == "rw" { MountMode::Rw } else { MountMode::Ro },
        scan_seconds: row.scan_seconds.max(60) as u32,
        root: admin.then_some(row.root),
        descendant: admin.then_some(row.descendant),
        last_scan_at: row.last_scan_at,
        can_admin: admin,
        error: row.error,
    })
}
fn admin(cx: &Cx) -> Result<bool> {
    Ok(cx.caller_origin() == Origin::SuperAdmin)
}

async fn list_mounts(cx: Cx, _: ListMounts) -> Result<Vec<MountInfo>> {
    let me = cx.user()?;
    let admin = admin(&cx)?;
    run(&cx, move |tx| {
        let mut rows = tx.all(MountRow::query().filter(MountRow::STATE.ne("removed")))?;
        rows.sort_by_key(|row| row.id);
        rows.into_iter().map(|row| info(tx, row, me, admin)).collect()
    })
    .await
}

fn relative(value: Option<&str>) -> Result<RelativePath> {
    RelativePath::new(value.unwrap_or_default()).map_err(|e| Error::new("twodrive.invalid_mount_path", e.to_string()))
}
pub fn host_error(error: twodb_mounts::Error) -> Error {
    let code = match error.code() {
        twodb_mounts::ErrorCode::ReadOnly => "twodrive.mount_read_only",
        twodb_mounts::ErrorCode::Conflict => "twodrive.name_conflict",
        twodb_mounts::ErrorCode::Changed => "twodrive.mount_changed",
        twodb_mounts::ErrorCode::NotFound => "twodrive.mount_unavailable",
        _ => "twodrive.mount_unavailable",
    };
    Error::new(code, error.to_string())
}
pub fn fingerprint(value: Fingerprint) -> String {
    format!("{:x}:{:x}:{:x}:{:x}:{:x}:{:x}", value.device, value.inode, value.size, value.modified_ns, value.changed_ns, value.links)
}
pub fn parse_fingerprint(value: &str) -> Result<Fingerprint> {
    let parts: Vec<_> = value.split(':').collect();
    if parts.len() != 6 {
        return Err(Error::internal("invalid mount fingerprint"));
    }
    Ok(Fingerprint {
        device: u64::from_str_radix(parts[0], 16).map_err(Error::internal)?,
        inode: u64::from_str_radix(parts[1], 16).map_err(Error::internal)?,
        size: u64::from_str_radix(parts[2], 16).map_err(Error::internal)?,
        modified_ns: i128::from_str_radix(parts[3], 16).map_err(Error::internal)?,
        changed_ns: i128::from_str_radix(parts[4], 16).map_err(Error::internal)?,
        links: u64::from_str_radix(parts[5], 16).map_err(Error::internal)?,
    })
}
fn display_name(bytes: &[u8]) -> (String, String) {
    let name = String::from_utf8_lossy(bytes).into_owned();
    let safe = name.chars().map(|c| if c.is_control() || c == '/' || c == '\\' { '\u{fffd}' } else { c }).collect::<String>();
    let key = safe.chars().flat_map(char::to_lowercase).collect::<String>();
    (if safe.is_empty() { "Unnamed item".into() } else { safe }, key)
}
fn path_key(path: &RelativePath) -> String {
    base64(path.display_escaped().as_bytes())
}

async fn create_mount(cx: Cx, r: CreateMount) -> Result<MountInfo> {
    let me = cx.user()?;
    let (name, key) = normalize_name(&r.name)?;
    if !(60..=86_400).contains(&r.scan_seconds) {
        return Err(invalid("Scan every 60 seconds to 24 hours."));
    }
    let relative = relative(r.descendant.as_deref())?;
    let (_, access) = mount_mode(&r.mode);
    let handle = cx.mounts()?.register(&r.root, &relative, access).map_err(host_error)?;
    let handle_id = handle.id();
    let result = run(&cx, move |tx| {
        if !tx.is_member(me)? {
            return Err(not_found());
        }
        for drive in tx.all(DriveRow::query().filter(DriveRow::KIND.eq("mount")).filter(DriveRow::STATE.ne("removed")))? {
            if drive.name_key == key {
                return Err(conflict("A mount with this name already exists."));
            }
        }
        let id: Id<Mount> = Id::new();
        let at = tx.now();
        let drive_id: Id<Drive> = Id::new();
        let drive = DriveRow {
            id: drive_id,
            name_key: key,
            kind: "mount".into(),
            owner_id: me,
            name,
            state: "indexing".into(),
            created_by: me,
            created_at: at,
            updated_at: at,
        };
        tx.insert(&drive)?;
        let root = crate::drives::root_for(&drive, me, at);
        tx.insert(&root)?;
        let row = MountRow {
            id,
            drive_id,
            root: r.root,
            descendant: r.descendant.unwrap_or_default(),
            mode: mount_mode(&r.mode).0.into(),
            scan_seconds: r.scan_seconds as i64,
            generation: 1,
            last_scan_at: None,
            state: "indexing".into(),
            error: None,
            handle: Some(handle_id as i64),
            created_by: me,
            created_at: at,
        };
        tx.insert(&row)?;
        tx.enqueue(ScanMount { mount_id: id, generation: 1 }.key(format!("twodrive-mount-scan:{id}")))?;
        info(tx, row, me, true)
    })
    .await;
    if result.is_err() {
        cx.mounts()?.unregister(handle_id);
    }
    result
}

async fn update_mount(cx: Cx, r: UpdateMount) -> Result<MountInfo> {
    let me = cx.user()?;
    let (name, key) = normalize_name(&r.name)?;
    if !(60..=86_400).contains(&r.scan_seconds) {
        return Err(invalid("Scan every 60 seconds to 24 hours."));
    }
    run(&cx, move |tx| {
        let row = tx.get::<MountRow>(&r.mount_id)?.filter(|row| row.state != "removed").ok_or_else(not_found)?;
        if !tx.is_member(me)? {
            return Err(not_found());
        }
        tx.edit::<DriveRow>(&row.drive_id, |drive| {
            drive.name = name;
            drive.name_key = key;
            drive.updated_at = tx.now();
        })?;
        let generation = row.generation + 1;
        let row = tx.edit::<MountRow>(&row.id, |mount| {
            mount.mode = mount_mode(&r.mode).0.into();
            mount.scan_seconds = r.scan_seconds as i64;
            mount.generation = generation;
            mount.error = None;
        })?;
        tx.enqueue(ScanMount { mount_id: row.id, generation: generation as u64 }.key(format!("twodrive-mount-scan:{}", row.id)))?;
        info(tx, row, me, true)
    })
    .await
}

async fn rescan_mount(cx: Cx, r: RescanMount) -> Result<OperationInfo> {
    let me = cx.user()?;
    let id = run(&cx, move |tx| {
        let row = tx.get::<MountRow>(&r.mount_id)?.filter(|row| row.state != "removed").ok_or_else(not_found)?;
        if !tx.is_member(me)? {
            return Err(not_found());
        }
        let generation = row.generation + 1;
        tx.edit::<MountRow>(&row.id, |mount| {
            mount.generation = generation;
            mount.state = "indexing".into();
            mount.error = None;
        })?;
        tx.edit::<DriveRow>(&row.drive_id, |drive| {
            drive.state = "indexing".into();
            drive.updated_at = tx.now();
        })?;
        tx.enqueue(ScanMount { mount_id: row.id, generation: generation as u64 }.key(format!("twodrive-mount-scan:{}", row.id)))?;
        let operation = scan_operation(tx, me, row.id, generation as u64)?;
        Ok(operation)
    })
    .await?;
    Ok(id)
}

async fn remove_mount(cx: Cx, r: RemoveMount) -> Result<()> {
    if r.confirmation != "REMOVE MOUNT" {
        return Err(invalid("Type REMOVE MOUNT to confirm."));
    }
    let me = cx.user()?;
    let id = run(&cx, move |tx| {
        let row = tx.get::<MountRow>(&r.mount_id)?.filter(|row| row.state != "removed").ok_or_else(not_found)?;
        if !tx.is_member(me)? {
            return Err(not_found());
        }
        tx.edit::<MountRow>(&row.id, |mount| {
            mount.state = "removed".into();
            mount.handle = None;
        })?;
        tx.edit::<DriveRow>(&row.drive_id, |drive| {
            drive.state = "removed".into();
            drive.updated_at = tx.now();
        })?;
        for link in tx.all(crate::tables::PublicLinkRow::query().filter(crate::tables::PublicLinkRow::DRIVE_ID.eq(row.drive_id)))? {
            tx.edit::<crate::tables::PublicLinkRow>(&link.id, |link| link.revoked_at = Some(tx.now()))?;
        }
        Ok(row.handle)
    })
    .await?;
    if let Some(handle) = id {
        cx.mounts()?.unregister(handle as u64);
    }
    Ok(())
}

fn scan_operation(tx: &Tx, me: UserId, mount: Id<Mount>, generation: u64) -> Result<OperationInfo> {
    let id = Id::derived(
        "twodrive.mount.scan.operation",
        &format!(
            "{mount}
{generation}"
        ),
    );
    let row = crate::tables_ops::NodeOperationRow {
        id,
        user_id: me,
        kind: "mount_scan".into(),
        state: "queued".into(),
        done: 0,
        total: 0,
        bytes_done: 0,
        bytes_total: 0,
        error: None,
        operation_key: format!("mount:{mount}:{generation}"),
        request_hash: format!("{mount}:{generation}"),
        created_at: tx.now(),
        updated_at: tx.now(),
    };
    if tx.get::<crate::tables_ops::NodeOperationRow>(&id)?.is_none() {
        tx.insert(&row)?;
    }
    Ok(OperationInfo {
        id,
        kind: OperationKind::MountScan,
        state: OperationState::Queued,
        done: 0,
        total: 0,
        bytes_done: 0,
        bytes_total: 0,
        error: None,
    })
}

async fn schedule_scans(cx: Cx) -> Result<()> {
    let at = cx.now();
    run(&cx, move |tx| {
        for row in tx.all(MountRow::query().filter(MountRow::STATE.ne("removed")))? {
            if row.last_scan_at.is_none_or(|last| at - last >= row.scan_seconds * 1000) {
                tx.enqueue(
                    ScanMount { mount_id: row.id, generation: row.generation as u64 }.once(format!("twodrive-mount-scan:{}", row.id)),
                )?;
            }
        }
        Ok(())
    })
    .await
}

async fn scan_mount(cx: Cx, job: ScanMount) -> Result<()> {
    let (row, handle) = run(&cx, move |tx| {
        let row = tx
            .get::<MountRow>(&job.mount_id)?
            .filter(|row| row.state != "removed" && row.generation == job.generation as i64)
            .ok_or_else(not_found)?;
        let handle = row.handle.ok_or_else(|| Error::new("twodrive.mount_unavailable", "This mount is no longer registered."))?;
        tx.edit::<DriveRow>(&row.drive_id, |drive| {
            drive.state = "indexing".into();
            drive.updated_at = tx.now();
        })?;
        Ok((row, handle))
    })
    .await?;
    let handle = match open_handle(&cx, &row, handle as u64).await {
        Ok(handle) => handle,
        Err(error) => {
            fail_scan(&cx, row, error).await?;
            return Ok(());
        }
    };
    let limits = twodb_mounts::scan_limits();
    let mut cursor = ScanCursor::start(limits).map_err(host_error)?;
    loop {
        let batch = match handle.scan(cursor, limits).await {
            Ok(batch) => batch,
            Err(error) => {
                fail_scan(&cx, row, host_error(error)).await?;
                return Ok(());
            }
        };
        cursor = batch.next_cursor;
        let generation = job.generation as i64;
        let entries = batch.entries;
        let staged = row.clone();
        if let Err(error) = run(&cx, move |tx| stage_entries(tx, &staged, generation, entries)).await {
            fail_scan(&cx, row, error).await?;
            return Ok(());
        }
        if batch.complete {
            break;
        }
        tokio::task::yield_now().await;
    }
    run(&cx, move |tx| complete_scan(tx, &row, job.generation as i64)).await?;
    Ok(())
}

pub async fn open_handle(cx: &Cx, row: &MountRow, handle: u64) -> Result<MountHandle> {
    // A process restart invalidates in-memory handles. Recreate only from the configured root label
    // and immutable registration descendant, never from a browser-provided path.
    let mounts = cx.mounts()?;
    let mode = if row.mode == "rw" { AccessMode::ReadWrite } else { AccessMode::ReadOnly };
    let registered = mounts.register(&row.root, &relative(Some(&row.descendant))?, mode).map_err(host_error)?;
    if registered.id() != handle { /* handles are opaque; persisted ids are diagnostic only */ }
    Ok(registered)
}

fn stage_entries(tx: &Tx, row: &MountRow, generation: i64, entries: Vec<twodb_mounts::ScanEntry>) -> Result<()> {
    let mut paths = BTreeSet::new();
    for entry in entries {
        if entry.kind == EntryKind::Symlink || entry.kind == EntryKind::Special || entry.kind == EntryKind::Unknown {
            continue;
        }
        let key = path_key(&entry.path);
        if !paths.insert(key.clone()) {
            continue;
        }
        let name_bytes = entry.path.file_name().map(OsStr::as_encoded_bytes).unwrap_or_default();
        let (name, name_key) = display_name(name_bytes);
        let parent_path = entry.path.parent().unwrap_or_else(RelativePath::root);
        let parent = if parent_path.depth() == 0 {
            tx.first(NodeRow::query().filter(NodeRow::DRIVE_ID.eq(row.drive_id)).filter(NodeRow::PARENT_ID.is_null()))?
                .ok_or_else(not_found)?
                .id
        } else {
            tx.first(
                MountPathRow::query().filter(MountPathRow::MOUNT_ID.eq(row.id)).filter(MountPathRow::PATH_KEY.eq(path_key(&parent_path))),
            )?
            .map(|path| path.id)
            .ok_or_else(|| Error::new("twodrive.mount_scan_incomplete", "A parent has not been indexed yet."))?
        };
        let existing =
            tx.first(MountPathRow::query().filter(MountPathRow::MOUNT_ID.eq(row.id)).filter(MountPathRow::PATH_KEY.eq(key.clone())))?;
        let id = existing.as_ref().map(|row| row.id).unwrap_or_else(Id::new);
        let (kind, mime, bytes) = if entry.kind == EntryKind::Directory {
            ("folder", String::new(), 0)
        } else {
            ("file", mime_for(&name), entry.fingerprint.size as i64)
        };
        let path_string = String::from_utf8_lossy(entry.path.display_escaped().as_bytes()).into_owned();
        let node = NodeRow {
            id,
            drive_id: row.drive_id,
            parent_id: Some(parent),
            kind: kind.into(),
            name,
            name_key,
            name_scoped: true,
            file_id: None,
            pending_file_id: None,
            size: bytes,
            mime,
            created_by: row.created_by,
            created_at: tx.now(),
            updated_by: row.created_by,
            updated_at: entry.fingerprint.modified_ns.div_euclid(1_000_000) as i64,
            trashed_with: None,
            trashed_at: None,
            trash_parent: None,
            state: "ready".into(),
            mount_path: Some(path_string),
            mount_fingerprint: Some(fingerprint(entry.fingerprint)),
        };
        if existing.is_some() {
            tx.edit::<NodeRow>(&id, |old| *old = node)?;
        } else {
            tx.insert(&node)?;
            tx.insert(&MountPathRow { id, mount_id: row.id, path_key: key })?;
        }
        tx.insert(&MountSeenRow { mount_id: row.id, generation: generation.to_string(), node_id: id })?;
    }
    Ok(())
}

fn complete_scan(tx: &Tx, row: &MountRow, generation: i64) -> Result<()> {
    if row.generation != generation {
        return Ok(());
    }
    let nodes = tx.all(NodeRow::query().filter(NodeRow::DRIVE_ID.eq(row.drive_id)).filter(NodeRow::PARENT_ID.is_not_null()))?;
    let mut stale = BTreeSet::new();
    for node in nodes {
        if tx
            .first(
                MountSeenRow::query()
                    .filter(MountSeenRow::MOUNT_ID.eq(row.id))
                    .filter(MountSeenRow::GENERATION.eq(generation.to_string()))
                    .filter(MountSeenRow::NODE_ID.eq(node.id)),
            )?
            .is_none()
        {
            stale.insert(node.id);
        }
    }
    for id in stale {
        if let Some(node) = tx.get::<NodeRow>(&id)? {
            crate::tree::remove_dependents(tx, &node)?;
        }
    }
    for seen in
        tx.all(MountSeenRow::query().filter(MountSeenRow::MOUNT_ID.eq(row.id)).filter(MountSeenRow::GENERATION.ne(generation.to_string())))?
    {
        tx.delete::<MountSeenRow>(&(seen.mount_id, seen.generation, seen.node_id))?;
    }
    tx.edit::<MountRow>(&row.id, |mount| {
        mount.last_scan_at = Some(tx.now());
        mount.state = "active".into();
        mount.error = None;
    })?;
    tx.edit::<DriveRow>(&row.drive_id, |drive| {
        drive.state = "active".into();
        drive.updated_at = tx.now();
    })?;
    Ok(())
}
async fn fail_scan(cx: &Cx, row: MountRow, error: Error) -> Result<()> {
    run(cx, move |tx| {
        tx.edit::<MountRow>(&row.id, |mount| {
            mount.state = "unavailable".into();
            mount.error = Some(error.message.to_string());
        })?;
        tx.edit::<DriveRow>(&row.drive_id, |drive| {
            drive.state = "unavailable".into();
            drive.updated_at = tx.now();
        })?;
        Ok(())
    })
    .await
}

fn mount_for_node(tx: &Tx, node: &NodeRow) -> Result<MountRow> {
    let drive = tx.get::<DriveRow>(&node.drive_id)?.ok_or_else(not_found)?;
    if drive.kind != "mount" {
        return Err(invalid("This item is managed by TwoDrive storage."));
    }
    tx.first(MountRow::query().filter(MountRow::DRIVE_ID.eq(node.drive_id)))?
        .filter(|row| row.state == "active" && row.handle.is_some())
        .ok_or_else(unavailable)
}
pub fn path_of(node: &NodeRow) -> Result<RelativePath> {
    RelativePath::new(node.mount_path.as_deref().ok_or_else(not_found)?).map_err(host_error)
}
pub fn expected_of(node: &NodeRow) -> Result<Fingerprint> {
    parse_fingerprint(node.mount_fingerprint.as_deref().ok_or_else(not_found)?)
}
pub fn path_for_parent(parent: &NodeRow, name: &str) -> Result<RelativePath> {
    let path = if parent.kind == "root" { RelativePath::root() } else { path_of(parent)? };
    path.child(name).map_err(host_error)
}
async fn tx_read_only(cx: &Cx, node: &NodeRow) -> Result<bool> {
    Ok(mount_row(cx, node).await?.mode != "rw")
}

pub async fn handle_for(cx: &Cx, node: &NodeRow) -> Result<(MountRow, MountHandle)> {
    let row = mount_row(cx, node).await?;
    let handle = open_handle(cx, &row, row.handle.unwrap_or_default() as u64).await?;
    if handle.mode().map_err(host_error)? == AccessMode::ReadOnly {
        return Err(Error::new("twodrive.mount_read_only", "This mount is read-only."));
    }
    Ok((row, handle))
}
async fn mount_row(cx: &Cx, node: &NodeRow) -> Result<MountRow> {
    let node = node.clone();
    run(cx, move |tx| mount_for_node(tx, &node)).await
}

/// Reconcile one safely created/renamed host entry. No browser-supplied host path is stored.
pub fn index_entry(
    tx: &Tx,
    mount: &MountRow,
    path: &RelativePath,
    fingerprint: Fingerprint,
    existing: Option<Id<Node>>,
    me: UserId,
) -> Result<NodeRow> {
    let name_bytes = path.file_name().map(OsStr::as_encoded_bytes).ok_or_else(|| invalid("A mount root is not a file entry."))?;
    let (name, key) = display_name(name_bytes);
    let parent_path = path.parent().ok_or_else(|| invalid("A mount root is not a file entry."))?;
    let parent = if parent_path.depth() == 0 {
        tx.first(NodeRow::query().filter(NodeRow::DRIVE_ID.eq(mount.drive_id)).filter(NodeRow::PARENT_ID.is_null()))?
            .ok_or_else(not_found)?
    } else {
        let path_key = path_key(&parent_path);
        let id = tx
            .first(MountPathRow::query().filter(MountPathRow::MOUNT_ID.eq(mount.id)).filter(MountPathRow::PATH_KEY.eq(path_key)))?
            .ok_or_else(|| Error::new("twodrive.mount_scan_incomplete", "The parent folder needs a fresh scan."))?
            .id;
        tx.get::<NodeRow>(&id)?.ok_or_else(not_found)?
    };
    let old = existing.and_then(|id| tx.get::<NodeRow>(&id).ok().flatten()).or_else(|| {
        tx.first(MountPathRow::query().filter(MountPathRow::MOUNT_ID.eq(mount.id)).filter(MountPathRow::PATH_KEY.eq(path_key(path))))
            .ok()
            .flatten()
            .and_then(|row| tx.get::<NodeRow>(&row.id).ok().flatten())
    });
    let id = old.as_ref().map(|n| n.id).unwrap_or_else(Id::new);
    if let Some(old) = &old {
        if old.name_key != key {
            crate::tree::check_sibling(tx, old.drive_id, old.parent_id, &key, Some(old.id))?;
        }
    } else {
        crate::tree::check_sibling(tx, parent.drive_id, Some(parent.id), &key, None)?;
    }
    let mime = old.as_ref().map(|n| n.mime.clone()).unwrap_or_else(|| mime_for(&name));
    let node = NodeRow {
        id,
        drive_id: mount.drive_id,
        parent_id: Some(parent.id),
        kind: old.as_ref().map(|n| n.kind.clone()).unwrap_or_else(|| "file".into()),
        name,
        name_key: key,
        name_scoped: true,
        file_id: None,
        pending_file_id: None,
        size: fingerprint.size as i64,
        mime,
        created_by: old.as_ref().map(|n| n.created_by).unwrap_or(me),
        created_at: old.as_ref().map(|n| n.created_at).unwrap_or_else(|| tx.now()),
        updated_by: me,
        updated_at: fingerprint.modified_ns.div_euclid(1_000_000) as i64,
        trashed_with: None,
        trashed_at: None,
        trash_parent: None,
        state: "ready".into(),
        mount_path: Some(path.display_escaped()),
        mount_fingerprint: Some(self::fingerprint(fingerprint)),
    };
    if old.is_some() {
        tx.edit::<NodeRow>(&id, |n| *n = node.clone())?;
    } else {
        tx.insert(&node)?;
    }
    let key = path_key(path);
    if tx.get::<MountPathRow>(&id)?.is_none() {
        tx.insert(&MountPathRow { id, mount_id: mount.id, path_key: key })?;
    } else {
        tx.edit::<MountPathRow>(&id, |row| row.path_key = key)?;
    }
    Ok(node)
}

pub fn remove_indexed(tx: &Tx, node: &NodeRow) -> Result<()> {
    for child in tx.all(NodeRow::query().filter(NodeRow::PARENT_ID.eq(node.id)))? {
        remove_indexed(tx, &child)?;
    }
    if tx.get::<MountPathRow>(&node.id)?.is_some() {
        tx.delete::<MountPathRow>(&node.id)?;
    }
    crate::tree::remove_dependents(tx, node)
}

fn mime_for(name: &str) -> String {
    let extension = name.rsplit('.').next().unwrap_or_default().to_ascii_lowercase();
    match extension.as_str() {
        "txt" | "md" | "log" => "text/plain",
        "csv" => "text/csv",
        "json" => "application/json",
        "pdf" => "application/pdf",
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "gif" => "image/gif",
        "webp" => "image/webp",
        "mp3" => "audio/mpeg",
        "mp4" => "video/mp4",
        "webm" => "video/webm",
        "wav" => "audio/wav",
        _ => "application/octet-stream",
    }
    .into()
}

pub async fn create_folder(cx: Cx, parent: NodeRow, name: String, key: String, me: UserId, operation_key: String) -> Result<NodeInfo> {
    let request = CreateFolder { parent_id: parent.id, name: name.clone(), operation_key: operation_key.clone() };
    let prior_parent = parent.clone();
    if tx_read_only(&cx, &parent).await? {
        return Err(Error::new("twodrive.mount_read_only", "This mount is read-only."));
    }
    let existing = run(&cx, {
        let request = request.clone();
        let operation_key = operation_key.clone();
        move |tx| {
            if let Some(old) = tx.get::<OperationRow>(&operation_id(me, CreateFolder::NAME, &operation_key))? {
                if old.request_hash != crate::idempotency::hash(CreateFolder::NAME, &request)? {
                    return Err(Error::new("twodrive.operation_conflict", "This operation key was used for another request."));
                }
                let id: Id<Node> = serde_json::from_str(&old.reply).map_err(Error::internal)?;
                return Ok(Some(tx.get::<NodeRow>(&id)?.ok_or_else(not_found)?));
            }
            if depth(tx, &prior_parent)? >= MAX_DEPTH {
                return Err(invalid("A drive can have at most 32 folder levels."));
            }
            crate::tree::check_sibling(tx, parent.drive_id, Some(parent.id), &key, None)?;
            Ok(None)
        }
    })
    .await?;
    if let Some(node) = existing {
        return run(&cx, move |tx| crate::browse::node_info(tx, &node, Role::Edit, me)).await;
    }
    let path = path_for_parent(&parent, &name)?;
    let (mount, handle) = handle_for(&cx, &parent).await?;
    let fingerprint = handle
        .run({
            let path = path.clone();
            move |host| host.mkdir(&path)
        })
        .await
        .map_err(host_error)?;
    run(&cx, move |tx| {
        let node = index_entry(tx, &mount, &path, fingerprint, None, me)?;
        tx.edit::<NodeRow>(&node.id, |n| {
            n.kind = "folder".into();
            n.size = 0;
            n.mime.clear();
        })?;
        let node = tx.get::<NodeRow>(&node.id)?.ok_or_else(not_found)?;
        let id = operation_id(me, CreateFolder::NAME, &operation_key);
        tx.insert(&OperationRow {
            id,
            user_id: me,
            method: CreateFolder::NAME.into(),
            operation_key,
            request_hash: crate::idempotency::hash(CreateFolder::NAME, &request)?,
            reply: serde_json::to_string(&node.id).map_err(Error::internal)?,
            created_at: tx.now(),
        })?;
        crate::browse::node_info(tx, &node, Role::Edit, me)
    })
    .await
}

pub async fn rename(cx: Cx, node: NodeRow, name: String, key: String, me: UserId, operation_key: String) -> Result<NodeInfo> {
    if node.kind == "root" {
        return Err(invalid("Rename the mount from Mount administration instead."));
    }
    let request = RenameNode { node_id: node.id, name: name.clone(), operation_key: operation_key.clone() };
    let prior_request = request.clone();
    let same_parent = run(&cx, {
        let operation_key = operation_key.clone();
        move |tx| {
            if let Some(old) = tx.get::<OperationRow>(&operation_id(me, RenameNode::NAME, &operation_key))? {
                if old.request_hash != crate::idempotency::hash(RenameNode::NAME, &prior_request)? {
                    return Err(Error::new("twodrive.operation_conflict", "This operation key was used for another request."));
                }
                let id: Id<Node> = serde_json::from_str(&old.reply).map_err(Error::internal)?;
                return Ok(Some(tx.get::<NodeRow>(&id)?.ok_or_else(not_found)?));
            }
            crate::tree::check_sibling(tx, node.drive_id, node.parent_id, &key, Some(node.id))?;
            Ok(None)
        }
    })
    .await?;
    if let Some(node) = same_parent {
        return run(&cx, move |tx| crate::browse::node_info(tx, &node, Role::Edit, me)).await;
    }
    let source = path_of(&node)?;
    let destination = source.parent().ok_or_else(|| invalid("The mount root cannot be renamed."))?.child(&name).map_err(host_error)?;
    let expected = expected_of(&node)?;
    let (mount, handle) = handle_for(&cx, &node).await?;
    let fingerprint = handle
        .run({
            let (source, destination) = (source.clone(), destination.clone());
            move |host| host.rename(&source, &destination, expected, twodb_mounts::RenameMode::CreateNew)
        })
        .await
        .map_err(host_error)?;
    run(&cx, move |tx| {
        let updated = index_entry(tx, &mount, &destination, fingerprint, Some(node.id), me)?;
        if node.kind == "folder" {
            rewrite_descendant_paths(tx, node.id, &source, &destination)?;
        }
        let id = operation_id(me, RenameNode::NAME, &operation_key);
        tx.insert(&OperationRow {
            id,
            user_id: me,
            method: RenameNode::NAME.into(),
            operation_key,
            request_hash: crate::idempotency::hash(RenameNode::NAME, &request)?,
            reply: serde_json::to_string(&updated.id).map_err(Error::internal)?,
            created_at: tx.now(),
        })?;
        crate::browse::node_info(tx, &updated, Role::Edit, me)
    })
    .await
}

fn rewrite_descendant_paths(tx: &Tx, root: Id<Node>, _old: &RelativePath, new: &RelativePath) -> Result<()> {
    for mut node in tx.all(NodeRow::query().filter(NodeRow::PARENT_ID.eq(root)))? {
        let Some(raw) = node.mount_path.clone() else { continue };
        let path = RelativePath::new(&raw).map_err(host_error)?;
        let name = path.file_name().ok_or_else(not_found)?;
        let changed = new.child(name).map_err(host_error)?;
        let key = path_key(&changed);
        if tx.get::<MountPathRow>(&node.id)?.is_some() {
            tx.edit::<MountPathRow>(&node.id, |row| row.path_key = key)?;
        } else {
            tx.insert(&MountPathRow { id: node.id, mount_id: mount_for_node(tx, &node)?.id, path_key: key })?;
        }
        tx.edit::<NodeRow>(&node.id, |n| n.mount_path = Some(changed.display_escaped()))?;
        node.mount_path = Some(changed.display_escaped());
        if node.kind == "folder" {
            rewrite_descendant_paths(tx, node.id, &path, &changed)?;
        }
    }
    Ok(())
}

pub async fn delete_permanent(cx: Cx, ids: Vec<Id<Node>>, operation_key: String, me: UserId) -> Result<u64> {
    let mut roots = Vec::new();
    for id in ids {
        let (node, drive, _) = run(&cx, move |tx| live_node(tx, id, me, Role::View)).await?;
        if drive.kind != "mount" || node.kind == "root" {
            return Err(invalid("Choose live files or folders on one writable mount."));
        }
        if roots.iter().any(|old: &NodeRow| old.id == node.id) {
            continue;
        }
        roots.push(node);
    }
    let mut deleted = 0u64;
    for node in roots {
        let (mount, handle) = handle_for(&cx, &node).await?;
        let path = path_of(&node)?;
        let expected = expected_of(&node)?;
        let outcome = handle
            .run({
                let path = path.clone();
                move |host| host.delete_tree(&path, expected, twodb_mounts::delete_limits())
            })
            .await
            .map_err(host_error)?;
        deleted = deleted.saturating_add(outcome.files + outcome.directories);
        run(&cx, move |tx| {
            remove_indexed(tx, &node)?;
            tx.enqueue(
                ScanMount { mount_id: mount.id, generation: mount.generation as u64 }.once(format!("twodrive-mount-scan:{}", mount.id)),
            )
        })
        .await?;
    }
    let _ = operation_key;
    Ok(deleted)
}

pub async fn is_pending_upload(cx: &Cx, id: Id<Upload>, me: UserId) -> Result<bool> {
    run(cx, move |tx| {
        Ok(tx
            .get::<UploadRow>(&id)?
            .filter(|u| u.user_id == me)
            .is_some_and(|upload| tx.get::<NodeRow>(&upload.node_id).ok().flatten().is_some_and(|node| node.mount_path.is_some())))
    })
    .await
}

async fn authorized_host_file(
    cx: &Cx,
    node: NodeRow,
    authorize: impl FnOnce(&Tx, &NodeRow) -> Result<()> + Send + 'static,
) -> Result<(MountRow, RelativePath, Fingerprint)> {
    run(cx, move |tx| {
        authorize(tx, &node)?;
        if node.kind != "file" || node.state != "ready" {
            return Err(not_found());
        }
        let mount = mount_for_node(tx, &node)?;
        Ok((mount, path_of(&node)?, expected_of(&node)?))
    })
    .await
}

async fn open_host_file(
    cx: &Cx,
    mount: MountRow,
    path: RelativePath,
    expected: Fingerprint,
    range: Option<String>,
) -> Result<(MountedRead, RangeHeader)> {
    let handle = open_handle(cx, &mount, mount.handle.unwrap_or_default() as u64).await?;
    let read = handle
        .run(move |host| {
            let read = host.open_file(&path)?;
            if read.fingerprint() != expected {
                return Err(twodb_mounts::Error::new(
                    twodb_mounts::ErrorCode::Changed,
                    "This host file changed. Refresh before opening it.",
                ));
            }
            read.select(range.as_deref())
                .map_err(|_| twodb_mounts::Error::new(twodb_mounts::ErrorCode::InvalidPath, "Only one valid byte range is supported."))
        })
        .await
        .map_err(host_error)?;
    let selection = read.selection();
    Ok((read, selection))
}

fn host_stream(read: MountedRead) -> StoredStream {
    let (send, mut receive) = mpsc::channel::<Result<twodb_sdk::bytes::Bytes>>(2);
    tokio::task::spawn_blocking(move || {
        let result = read.stream(|piece| send.blocking_send(Ok(twodb_sdk::bytes::Bytes::copy_from_slice(piece))).map_err(|_| ()));
        match result {
            Ok(twodb_mounts::StreamOutcome::Complete) | Ok(twodb_mounts::StreamOutcome::Stopped(())) => {}
            Err(error) => {
                let _ = send.blocking_send(Err(host_error(error)));
            }
        }
    });
    stream::poll_fn(move |cx| receive.poll_recv(cx)).boxed()
}

/// Read an indexed mount file through its no-follow descriptor, after a fresh member ACL check.
pub async fn member_stream(cx: &Cx, node: NodeRow, me: UserId, range: Option<String>) -> Result<(StoredStream, RangeHeader)> {
    let (mount, path, fingerprint) = authorized_host_file(cx, node.clone(), move |tx, current| {
        live_node(tx, current.id, me, Role::View)?;
        Ok(())
    })
    .await?;
    let (read, selection) = open_host_file(cx, mount, path, fingerprint, range).await?;
    Ok((host_stream(read), selection))
}

/// The token itself has already been checked by the fixed public route. Recheck its live root and
/// ancestry before opening the host file; public access never inherits the link creator's member role.
pub async fn public_stream(
    cx: &Cx,
    link_id: Id<twodrive_api::PublicLink>,
    node: NodeRow,
    range: Option<String>,
) -> Result<(StoredStream, RangeHeader)> {
    let (mount, path, fingerprint) = authorized_host_file(cx, node.clone(), move |tx, current| {
        let (link, root) = crate::public::live_link(tx, link_id)?;
        if current.drive_id != link.drive_id || !subtree_contains(tx, root.id, current)? {
            return Err(not_found());
        }
        Ok(())
    })
    .await?;
    let (read, selection) = open_host_file(cx, mount, path, fingerprint, range).await?;
    Ok((host_stream(read), selection))
}

/// Mount -> storage, without the former 64 MiB whole-file bridge.
pub async fn copy_to_storage(cx: &Cx, source: NodeRow, dest: NodeRow, file: FileId, me: UserId) -> Result<()> {
    let (stream, selection) = member_stream(cx, source.clone(), me, None).await?;
    if selection.len() != size(source.size)? {
        return Err(Error::new("twodrive.mount_changed", "The host file changed before it could be copied."));
    }
    cx.files()
        .unfiltered("source mount ACL and independent destination reservation checked")
        .save_stream(&dest, file, &source.mime, selection.len(), stream)
        .await
}

/// Storage -> a newly reserved mount index entry. The host temp file is published atomically only
/// after the exact announced byte count has arrived.
pub async fn copy_from_storage(cx: &Cx, source: NodeRow, dest: NodeRow, me: UserId) -> Result<()> {
    let file = source.file_id.ok_or_else(not_found)?;
    let stream = cx.files().unfiltered("source storage ACL checked before mounted copy").stream(&source, file, None).await?;
    let dest_id = dest.id;
    let (mount, handle) = handle_for(cx, &dest).await?;
    let path = path_of(&dest)?;
    let parent = path.parent().ok_or_else(|| invalid("A mounted copy needs a parent."))?;
    let name: OsString = path.file_name().ok_or_else(not_found)?.to_owned();
    let length = size(source.size)?;
    let mut writer =
        handle.run(move |host| host.begin_upload(&parent, &name, length, twodb_mounts::UploadMode::CreateNew)).await.map_err(host_error)?;
    let mut stream = stream;
    let mut received = 0u64;
    while let Some(piece) = stream.next().await {
        let piece = piece?;
        received =
            received.checked_add(piece.len() as u64).ok_or_else(|| Error::new("twodrive.upload_size", "The copied file is too large."))?;
        if received > length {
            return Err(Error::new("twodrive.upload_size", "The source changed during this copy."));
        }
        writer = handle
            .run(move |host| {
                let _ = host;
                let mut writer = writer;
                writer.write(&piece)?;
                Ok(writer)
            })
            .await
            .map_err(host_error)?;
    }
    if received != length {
        return Err(Error::new("twodrive.upload_size", "The source ended before its recorded size."));
    }
    let fingerprint = handle
        .run(move |host| {
            let _ = host;
            writer.finish()
        })
        .await
        .map_err(host_error)?;
    run(cx, move |tx| {
        index_entry(tx, &mount, &path, fingerprint, Some(dest_id), me)?;
        Ok(())
    })
    .await
}

pub async fn start_upload(cx: Cx, r: StartUpload, request_hash: String, device: bool) -> Result<TransferLink> {
    let me = cx.user()?;
    let expected = size(i64::try_from(r.size).map_err(|_| invalid("This file is too large."))?)?;
    if expected > cx.file_limits().one_file {
        return Err(Error::new("file.too_large", "This file is too large."));
    }
    let operation = if r.replace_node_id.is_some() { "replace" } else { "create" };
    let target = r.replace_node_id.unwrap_or(r.parent_id);
    let initial = run(&cx, move |tx| {
        let node = tx.get::<NodeRow>(&target)?.ok_or_else(not_found)?;
        let drive = tx.get::<DriveRow>(&node.drive_id)?.ok_or_else(not_found)?;
        let mount = tx.first(MountRow::query().filter(MountRow::DRIVE_ID.eq(drive.id)))?.ok_or_else(not_found)?;
        if mount.mode != "rw" {
            return Err(Error::new("twodrive.mount_read_only", "This mount is read-only."));
        }
        live_node(tx, node.id, me, Role::Edit)?;
        Ok(())
    })
    .await;
    initial?;
    let (node, upload) = run(&cx, move |tx| {
        crate::idempotency::validate(&r.operation_key)?;
        if let Some(old) =
            tx.first(UploadRow::query().filter(UploadRow::USER_ID.eq(me)).filter(UploadRow::OPERATION_KEY.eq(r.operation_key.clone())))?
        {
            if old.request_hash != request_hash {
                return Err(Error::new("twodrive.operation_conflict", "This operation key was used for another upload."));
            }
            if old.state != "created" {
                return Err(Error::new("twodrive.upload_not_pending", "This upload is no longer pending."));
            }
            let node = tx.get::<NodeRow>(&old.node_id)?.ok_or_else(not_found)?;
            return Ok((node, old));
        }
        let (node, drive, _) =
            if let Some(id) = r.replace_node_id { live_node(tx, id, me, Role::Edit)? } else { live_node(tx, r.parent_id, me, Role::Edit)? };
        if drive.kind != "mount" {
            return Err(invalid("Choose a mounted destination."));
        }
        if drive.state != "active" {
            return Err(unavailable());
        }
        if r.replace_node_id.is_some() != r.confirm_replace.is_some() || r.replace_node_id != r.confirm_replace {
            return Err(invalid("Replacing host content requires confirming the exact node id."));
        }
        let node = if let Some(_) = r.replace_node_id {
            if node.kind != "file" {
                return Err(invalid("Only a mounted file can be replaced."));
            }
            if node.parent_id != Some(r.parent_id) || node.name_key != normalize_name(&r.name)?.1 {
                return Err(invalid("Replacement keeps the file's current parent and name."));
            }
            node
        } else {
            if !matches!(node.kind.as_str(), "root" | "folder") {
                return Err(invalid("A mounted file must be uploaded into a folder."));
            }
            crate::tree::check_sibling(tx, node.drive_id, Some(node.id), &normalize_name(&r.name)?.1, None)?;
            let mut node =
                crate::tree::new_node(node.drive_id, node.id, normalize_name(&r.name)?.0, normalize_name(&r.name)?.1, "file", me, tx.now());
            node.mount_path = Some(path_for_parent(&node_parent(tx, node.parent_id)?, &node.name)?.display_escaped());
            node.mime = r.mime.clone();
            node.size = r.size as i64;
            node.state = "pending".into();
            tx.insert(&node)?;
            node
        };
        let at = tx.now();
        let upload = UploadRow {
            id: Id::new(),
            user_id: me,
            node_id: node.id,
            operation: operation.into(),
            expected_size: r.size as i64,
            expected_mime: r.mime.clone(),
            state: "created".into(),
            created_at: at,
            expires_at: at + UPLOAD_LIFETIME,
            updated_at: at,
            error: None,
            operation_key: r.operation_key.clone(),
            request_hash: request_hash.clone(),
        };
        tx.insert(&upload)?;
        if let Some(batch_id) = r.batch_id {
            crate::batches::attach_upload(tx, me, batch_id, upload.id, &node)?;
        }
        Ok((node, upload))
    })
    .await?;
    let ticket = crate::http::mount_ticket(&cx, upload.id, me)?;
    let url = if device {
        format!("/api/x/twodrive/mount-upload/{}?ticket={}", upload.id, ticket)
    } else {
        format!("/api/b/twodrive/mount-upload/{}?workspace={}&ticket={}", upload.id, cx.scope().workspace, ticket)
    };
    let _ = node;
    Ok(TransferLink {
        upload_id: upload.id,
        url,
        headers: vec![("content-type".into(), upload.expected_mime), ("content-length".into(), expected.to_string())],
        expires_at: upload.expires_at,
    })
}
fn node_parent(tx: &Tx, id: Option<Id<Node>>) -> Result<NodeRow> {
    tx.get::<NodeRow>(&id.ok_or_else(not_found)?)?.ok_or_else(not_found)
}

pub async fn finish_upload(cx: Cx, r: FinishUpload, me: UserId) -> Result<NodeInfo> {
    let (upload, node) = run(&cx, move |tx| {
        let upload = tx.get::<UploadRow>(&r.upload_id)?.filter(|u| u.user_id == me).ok_or_else(not_found)?;
        let node = tx.get::<NodeRow>(&upload.node_id)?.ok_or_else(not_found)?;
        if upload.state == "ready" {
            return Ok((upload, node));
        }
        if upload.state != "created" {
            return Err(Error::new("twodrive.upload_not_pending", "This upload is not pending."));
        }
        if upload.expires_at < tx.now() {
            return Err(Error::new("twodrive.upload_expired", "This upload has expired. Start it again."));
        }
        live_node(tx, node.id, me, Role::Edit)?;
        Ok((upload, node))
    })
    .await?;
    if upload.state == "created" {
        return Err(Error::new("file.not_uploaded", "The host upload has not finished."));
    }
    run(&cx, move |tx| crate::browse::node_info(tx, &node, Role::Edit, me)).await
}
pub async fn abort_upload(cx: Cx, r: AbortUpload, me: UserId) -> Result<UploadState> {
    run(&cx, move |tx| {
        let upload = tx.get::<UploadRow>(&r.upload_id)?.filter(|u| u.user_id == me).ok_or_else(not_found)?;
        if upload.state == "ready" {
            return Ok(UploadState::Ready);
        }
        crate::batches::upload_cancelled(tx, &upload)?;
        tx.edit::<UploadRow>(&upload.id, |u| u.state = "cancelled".into())?;
        let node = tx.get::<NodeRow>(&upload.node_id)?.ok_or_else(not_found)?;
        if upload.operation == "create" {
            remove_indexed(tx, &node)?;
        }
        Ok(UploadState::Cancelled)
    })
    .await
}

pub async fn ensure_batch_folder(cx: Cx, r: EnsureFolder, parent: NodeRow, name: String, key: String, me: UserId) -> Result<NodeInfo> {
    let batch_id = r.batch_id;
    let created = create_folder(cx.clone(), parent.clone(), name, key, me, r.operation_key).await?;
    run(&cx, move |tx| {
        let node = tx.get::<NodeRow>(&created.id)?.ok_or_else(not_found)?;
        if tx.get::<crate::tables_ops::BatchFolderRow>(&(batch_id, node.id))?.is_none() {
            tx.insert(&crate::tables_ops::BatchFolderRow {
                batch_id,
                node_id: node.id,
                parent_id: parent.id,
                name_key: node.name_key.clone(),
                created_at: tx.now(),
            })?;
            let at = tx.now();
            tx.insert(&crate::tables_ops::BatchEntryRow {
                batch_id,
                relative_path: crate::batches::batch_path(
                    tx,
                    &tx.get::<crate::tables_ops::BatchRow>(&batch_id)?.ok_or_else(not_found)?,
                    node.parent_id.ok_or_else(not_found)?,
                    &node.name,
                )?,
                node_id: node.id,
                kind: "folder".into(),
                state: "ready".into(),
                bytes_done: 0,
                bytes_total: 0,
                error: None,
                created_at: at,
                updated_at: at,
            })?;
        }
        crate::browse::node_info(tx, &node, Role::Edit, me)
    })
    .await
}
