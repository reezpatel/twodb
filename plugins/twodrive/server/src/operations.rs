//! Atomic metadata moves and independently copied, durable background operations.
use crate::{
    Cx, TwoDrive, Tx,
    access::{self, Role},
    idempotency,
    tables::NodeRow,
    tables_ops::{CopyDiscoveryRow, CopyMapRow, CopyWork, CopyWorkRow, NodeOperationRootRow, NodeOperationRow},
    tree::{check_sibling, depth, selected_ancestor},
    util::*,
};
use std::{
    collections::BTreeSet,
    time::{Duration, Instant},
};
use twodb_sdk::prelude::*;
use twodrive_api::*;

const CHUNK: usize = 32;
const RUN_FOR: Duration = Duration::from_secs(20);
const MAX_COPY_NODES: usize = 10_000;

pub fn register(r: &mut Registrar<TwoDrive>) {
    r.method(move_nodes);
    r.method(copy_nodes);
    r.method(get_operation);
    r.method(list_operations);
    r.method(cancel_operation);
    r.job(run_operation);
}

fn info(row: &NodeOperationRow) -> Result<OperationInfo> {
    Ok(OperationInfo {
        id: row.id,
        kind: match row.kind.as_str() {
            "copy" => OperationKind::Copy,
            "move" => OperationKind::Move,
            "mount_scan" => OperationKind::MountScan,
            _ => OperationKind::Other,
        },
        state: match row.state.as_str() {
            "queued" => OperationState::Queued,
            "running" | "moving" => OperationState::Running,
            "complete" => OperationState::Complete,
            "failed" => OperationState::Failed,
            _ => OperationState::Cancelled,
        },
        done: size(row.done)?,
        total: size(row.total)?,
        bytes_done: size(row.bytes_done)?,
        bytes_total: size(row.bytes_total)?,
        error: row.error.clone(),
    })
}

fn owned(tx: &Tx, id: Id<NodeOperation>, me: UserId) -> Result<NodeOperationRow> {
    tx.get::<NodeOperationRow>(&id)?.filter(|o| o.user_id == me).ok_or_else(not_found)
}

fn operation_info(tx: &Tx, id: Id<NodeOperation>, me: UserId) -> Result<OperationInfo> {
    info(&owned(tx, id, me)?)
}

fn request_parts(r: &DestinationMutation) -> Result<(Id<Drive>, Option<Id<Node>>, String)> {
    if r.ids.is_empty() || r.ids.len() > MAX_IDS {
        return Err(invalid("Choose 1 to 100 items."));
    }
    let ids: BTreeSet<_> = r.ids.iter().collect();
    if ids.len() != r.ids.len() {
        return Err(invalid("Choose each item only once."));
    }
    Ok((r.destination_drive_id, r.destination_parent_id, r.operation_key.clone()))
}

/// A shared request shape matching the UI. Parent may use these names for the two methods.
#[derive(Clone, serde::Serialize, serde::Deserialize)]
pub struct DestinationMutation {
    pub ids: Vec<Id<Node>>,
    pub destination_drive_id: Id<Drive>,
    pub destination_parent_id: Option<Id<Node>>,
    pub operation_key: String,
}

impl From<MoveNodes> for DestinationMutation {
    fn from(r: MoveNodes) -> Self {
        Self {
            ids: r.ids,
            destination_drive_id: r.destination_drive_id,
            destination_parent_id: r.destination_parent_id,
            operation_key: r.operation_key,
        }
    }
}
impl From<CopyNodes> for DestinationMutation {
    fn from(r: CopyNodes) -> Self {
        Self {
            ids: r.ids,
            destination_drive_id: r.destination_drive_id,
            destination_parent_id: r.destination_parent_id,
            operation_key: r.operation_key,
        }
    }
}

fn selected_roots(tx: &Tx, ids: &[Id<Node>], me: UserId, minimum: Role) -> Result<Vec<NodeRow>> {
    let selected: BTreeSet<_> = ids.iter().copied().collect();
    let mut roots = vec![];
    for id in ids {
        let (node, _, _) = access::live_node(tx, *id, me, minimum)?;
        if node.kind == "root" {
            return Err(invalid("A drive root cannot be moved or copied."));
        }
        if node.mount_path.is_some() && node.mount_fingerprint.is_none() {
            return Err(unavailable());
        }
        if node.pending_file_id.is_some() {
            return Err(Error::new("twodrive.upload_pending", "Finish or abort the pending upload first."));
        }
        if !selected_ancestor(tx, &node, &selected)? {
            roots.push(node);
        }
    }
    Ok(roots)
}

fn destination(tx: &Tx, drive_id: Id<Drive>, parent_id: Option<Id<Node>>, me: UserId) -> Result<(NodeRow, bool)> {
    let (drive, root, _) = access::editable_drive(tx, drive_id, me)?;
    let mounted = drive.kind == "mount";
    let parent = match parent_id {
        None => root,
        Some(id) => {
            let (node, actual, _) = access::live_node(tx, id, me, Role::Edit)?;
            if actual.id != drive.id {
                return Err(invalid("The destination folder must be in the destination drive."));
            }
            node
        }
    };
    if !matches!(parent.kind.as_str(), "root" | "folder") {
        return Err(invalid("The destination must be a folder."));
    }
    if depth(tx, &parent)? >= MAX_DEPTH {
        return Err(invalid("A drive can have at most 32 folder levels."));
    }
    Ok((parent, mounted))
}

fn branch_for_move(tx: &Tx, root: &NodeRow, me: UserId) -> Result<Vec<NodeRow>> {
    let branch = access::descendants(tx, root.id, true)?;
    for node in &branch {
        if node.trashed_with.is_some() || node.state != "ready" || node.pending_file_id.is_some() {
            return Err(Error::new("twodrive.upload_pending", "Every item in a moved folder must be live and have no pending upload."));
        }
        // Recheck every descendant. In a private drive, a source share on the root does not
        // automatically grant access to data hidden by an inconsistent ancestor chain.
        if !access::node_role(tx, node, me)?.edit() {
            return Err(forbidden());
        }
    }
    Ok(branch)
}

fn move_in_transaction(tx: &Tx, r: &DestinationMutation, me: UserId, operation_id: Id<NodeOperation>) -> Result<OperationInfo> {
    let roots = selected_roots(tx, &r.ids, me, Role::Edit)?;
    if roots.iter().any(|root| root.mount_path.is_some()) {
        return Err(invalid("Moves to or from a mount use the durable copy flow and require host deletion handling."));
    }
    let (dest, _) = destination(tx, r.destination_drive_id, r.destination_parent_id, me)?;
    let mut total = 0u64;
    let mut bytes = 0u64;
    let mut names = BTreeSet::new();
    for root in &roots {
        if access::subtree_contains(tx, root.id, &dest)? {
            return Err(invalid("A folder cannot be moved into itself or its descendant."));
        }
        if root.id == dest.id || root.parent_id == Some(dest.id) && root.drive_id == dest.drive_id {
            return Err(invalid("This item is already in the destination folder."));
        }
        let branch = branch_for_move(tx, root, me)?;
        let root_depth = depth(tx, root)?;
        let dest_depth = depth(tx, &dest)?;
        for node in &branch {
            let relative = depth(tx, node)?.saturating_sub(root_depth);
            if dest_depth + relative + 1 > MAX_DEPTH {
                return Err(invalid("The moved folder would exceed 32 folder levels."));
            }
        }
        if !names.insert(root.name_key.clone()) {
            return Err(conflict("Two selected items have the same normalized name."));
        }
        for sibling in tx.all(NodeRow::query().filter(NodeRow::DRIVE_ID.eq(dest.drive_id)).filter(NodeRow::PARENT_ID.eq(dest.id)))? {
            if sibling.name_scoped && sibling.name_key == root.name_key && !r.ids.contains(&sibling.id) {
                return Err(conflict("Another item with this name is already in this folder."));
            }
        }
        total = total.checked_add(branch.len() as u64).ok_or_else(|| Error::internal("operation count overflow"))?;
        bytes = branch
            .iter()
            .filter(|n| n.kind == "file")
            .try_fold(bytes, |sum, n| sum.checked_add(size(n.size)?).ok_or_else(|| Error::internal("operation byte overflow")))?;
    }
    if total > i64::MAX as u64 || bytes > i64::MAX as u64 {
        return Err(invalid("This move is too large to record."));
    }
    let at = tx.now();
    for root in &roots {
        let branch = branch_for_move(tx, root, me)?;
        for node in branch {
            tx.edit::<NodeRow>(&node.id, |n| {
                n.drive_id = dest.drive_id;
                n.updated_at = at;
                n.updated_by = me;
                if n.id == root.id {
                    n.parent_id = Some(dest.id);
                    n.name_scoped = true;
                }
            })?;
        }
    }
    let row = NodeOperationRow {
        id: operation_id,
        user_id: me,
        kind: "move".into(),
        state: "complete".into(),
        done: total as i64,
        total: total as i64,
        bytes_done: bytes as i64,
        bytes_total: bytes as i64,
        error: None,
        operation_key: r.operation_key.clone(),
        request_hash: idempotency::hash(<MoveNodes as twodb_contract::Request>::NAME, &MoveNodes::from(r.clone()))?,
        created_at: at,
        updated_at: at,
    };
    tx.insert(&row)?;
    info(&row)
}

async fn move_nodes(cx: Cx, r: MoveNodes) -> Result<OperationInfo> {
    let me = cx.user()?;
    let request = DestinationMutation::from(r.clone());
    request_parts(&request)?;
    let operation_id = Id::derived("twodrive.node_operation.move", &format!("{me}\n{}", request.operation_key));
    let durable = run(&cx, {
        let request = request.clone();
        move |tx| {
            let roots = selected_roots(tx, &request.ids, me, Role::Edit)?;
            let (dest, _) = destination(tx, request.destination_drive_id, request.destination_parent_id, me)?;
            Ok(roots.iter().any(|root| root.mount_path.is_some())
                || dest.mount_path.is_some()
                || tx.get::<crate::tables::DriveRow>(&dest.drive_id)?.is_some_and(|drive| drive.kind == "mount"))
        }
    })
    .await?;
    run(&cx, move |tx| {
        idempotency::run(tx, me, <MoveNodes as twodb_contract::Request>::NAME, request.operation_key.clone(), &r, || {
            if durable { prepare_copy(tx, &request, me, operation_id, true) } else { move_in_transaction(tx, &request, me, operation_id) }
        })
    })
    .await
}

fn new_node_like(tx: &Tx, source: &NodeRow, id: Id<Node>, parent: &NodeRow, me: UserId, file_id: Option<FileId>) -> Result<NodeRow> {
    let at = tx.now();
    let drive = tx.get::<crate::tables::DriveRow>(&parent.drive_id)?.ok_or_else(not_found)?;
    Ok(NodeRow {
        id,
        drive_id: parent.drive_id,
        parent_id: Some(parent.id),
        kind: source.kind.clone(),
        name: source.name.clone(),
        name_key: source.name_key.clone(),
        name_scoped: true,
        file_id,
        pending_file_id: None,
        size: source.size,
        mime: source.mime.clone(),
        created_by: me,
        created_at: at,
        updated_by: me,
        updated_at: at,
        trashed_with: None,
        trashed_at: None,
        trash_parent: None,
        state: if source.kind == "file" { "pending".into() } else { "ready".into() },
        mount_path: if drive.kind == "mount" {
            Some(crate::mounts::path_for_parent(parent, &source.name)?.display_escaped())
        } else {
            None
        },
        mount_fingerprint: None,
    })
}

fn copy_work_id(operation: Id<NodeOperation>, source: Id<Node>) -> Id<CopyWork> {
    Id::derived("twodrive.copy.work", &format!("{operation}/{source}"))
}
fn copy_node_id(operation: Id<NodeOperation>, source: Id<Node>) -> Id<Node> {
    Id::derived("twodrive.copy.node", &format!("{operation}/{source}"))
}

fn prepare_copy(tx: &Tx, r: &DestinationMutation, me: UserId, operation_id: Id<NodeOperation>, moving: bool) -> Result<OperationInfo> {
    let roots = selected_roots(tx, &r.ids, me, if moving { Role::Edit } else { Role::View })?;
    let (dest, _) = destination(tx, r.destination_drive_id, r.destination_parent_id, me)?;
    let at = tx.now();
    let row = NodeOperationRow {
        id: operation_id,
        user_id: me,
        kind: if moving { "move".into() } else { "copy".into() },
        state: "queued".into(),
        done: 0,
        total: 0,
        bytes_done: 0,
        bytes_total: 0,
        error: None,
        operation_key: r.operation_key.clone(),
        request_hash: idempotency::hash(<CopyNodes as twodb_contract::Request>::NAME, &CopyNodes::from(r.clone()))?,
        created_at: at,
        updated_at: at,
    };
    tx.insert(&row)?;
    let mut names = BTreeSet::new();
    for source in roots {
        if !names.insert(source.name_key.clone()) {
            return Err(conflict("Two selected items have the same normalized name."));
        }
        check_sibling(tx, dest.drive_id, Some(dest.id), &source.name_key, None)?;
        let copied = new_node_like(tx, &source, copy_node_id(operation_id, source.id), &dest, me, None)?;
        tx.insert(&copied)?;
        tx.insert(&NodeOperationRootRow {
            operation_id,
            source_id: source.id,
            destination_id: copied.id,
            state: "pending".into(),
            remaining: 0,
            copied_files: 0,
        })?;
        tx.insert(&CopyMapRow { operation_id, source_id: source.id, destination_id: copied.id })?;
        tx.insert(&CopyDiscoveryRow { operation_id, source_id: source.id, state: "pending".into() })?;
    }
    tx.enqueue(RunNodeOperation { operation_id }.key(format!("twodrive-operation:{operation_id}")))?;
    info(&row)
}

async fn copy_nodes(cx: Cx, r: CopyNodes) -> Result<OperationInfo> {
    let me = cx.user()?;
    let request = DestinationMutation::from(r.clone());
    request_parts(&request)?;
    let operation_id = Id::derived("twodrive.node_operation.copy", &format!("{me}\n{}", request.operation_key));
    run(&cx, move |tx| {
        idempotency::run(tx, me, <CopyNodes as twodb_contract::Request>::NAME, request.operation_key.clone(), &r, || {
            prepare_copy(tx, &request, me, operation_id, false)
        })
    })
    .await
}

async fn get_operation(cx: Cx, r: GetOperation) -> Result<OperationInfo> {
    let me = cx.user()?;
    run(&cx, move |tx| operation_info(tx, r.operation_id, me)).await
}

async fn list_operations(cx: Cx, r: ListOperations) -> Result<OperationPage> {
    let me = cx.user()?;
    let count = page_size(r.limit)?;
    run(&cx, move |tx| {
        let cursor = match r.cursor.as_deref() {
            None => None,
            Some(c) => Some(
                unbase64(c)
                    .and_then(|v| String::from_utf8(v).ok())
                    .and_then(|v| v.parse::<Id<NodeOperation>>().ok())
                    .ok_or_else(|| Error::new("twodrive.invalid_cursor", "This list cursor is no longer valid."))?,
            ),
        };
        let mut rows = tx.all(NodeOperationRow::query().filter(NodeOperationRow::USER_ID.eq(me)))?;
        rows.sort_by(|a, b| b.created_at.cmp(&a.created_at).then(b.id.cmp(&a.id)));
        if let Some(anchor) = cursor {
            let position = rows
                .iter()
                .position(|o| o.id == anchor)
                .ok_or_else(|| Error::new("twodrive.invalid_cursor", "This list cursor is no longer valid."))?;
            rows = rows.split_off(position + 1);
        }
        let more = rows.len() > count;
        rows.truncate(count);
        let next = more.then(|| rows.last().map(|o| base64(o.id.to_string().as_bytes()))).flatten();
        Ok(Page { items: rows.iter().map(info).collect::<Result<_>>()?, next })
    })
    .await
}

fn delete_fresh_branch(tx: &Tx, root: Id<Node>, me: UserId) -> Result<()> {
    let Some(destination) = tx.get::<NodeRow>(&root)? else { return Ok(()) };
    access::live_node(tx, destination.id, me, Role::Edit)?;
    let mut branch = access::descendants(tx, root, true)?;
    while let Some(position) = branch.iter().position(|node| !branch.iter().any(|other| other.parent_id == Some(node.id))) {
        let node = branch.remove(position);
        tx.delete::<NodeRow>(&node.id)?;
    }
    if !branch.is_empty() {
        return Err(Error::internal("cycle while removing an incomplete copy"));
    }
    Ok(())
}

fn cancel_copy_tree(tx: &Tx, operation: &NodeOperationRow, me: UserId) -> Result<()> {
    let roots = tx.all(NodeOperationRootRow::query().filter(NodeOperationRootRow::OPERATION_ID.eq(operation.id)))?;
    for root in &roots {
        if root.copied_files == 0 {
            delete_fresh_branch(tx, root.destination_id, me)?;
        } else {
            // Keep folders whose contents are partial, but delete every not-yet-copied file
            // reservation so it cannot be downloaded or mistaken for a completed copy.
            let maps = tx.all(CopyMapRow::query().filter(CopyMapRow::OPERATION_ID.eq(operation.id)))?;
            for map in maps {
                if selected_copy_root(tx, operation.id, map.source_id)? != Some(root.source_id) {
                    continue;
                }
                let Some(node) = tx.get::<NodeRow>(&map.destination_id)? else { continue };
                if node.kind == "file" && !copy_file_done(tx, operation.id, map.source_id)? {
                    tx.delete::<NodeRow>(&node.id)?;
                }
            }
        }
    }
    for work in tx.all(CopyWorkRow::query().filter(CopyWorkRow::OPERATION_ID.eq(operation.id)))? {
        if work.state == "pending" {
            tx.delete::<CopyWorkRow>(&work.id)?;
        }
    }
    tx.edit::<NodeOperationRow>(&operation.id, |o| {
        o.state = "cancelled".into();
        o.error = Some("Cancelled; remaining items were not copied.".into());
        o.updated_at = tx.now();
    })?;
    Ok(())
}

fn copy_file_done(tx: &Tx, operation: Id<NodeOperation>, source: Id<Node>) -> Result<bool> {
    Ok(tx.get::<CopyWorkRow>(&copy_work_id(operation, source))?.is_some_and(|w| w.state == "done"))
}

async fn cancel_operation(cx: Cx, r: CancelOperation) -> Result<OperationInfo> {
    let me = cx.user()?;
    run(&cx, move |tx| {
        let operation = owned(tx, r.operation_id, me)?;
        match operation.state.as_str() {
            "complete" | "failed" | "cancelled" => return info(&operation),
            _ => {}
        }
        cancel_copy_tree(tx, &operation, me)?;
        operation_info(tx, r.operation_id, me)
    })
    .await
}

fn update_operation(tx: &Tx, id: Id<NodeOperation>, f: impl FnOnce(&mut NodeOperationRow)) -> Result<NodeOperationRow> {
    tx.edit::<NodeOperationRow>(&id, |o| {
        f(o);
        o.updated_at = tx.now();
    })
}

fn discover_chunk(tx: &Tx, operation: &NodeOperationRow, me: UserId) -> Result<Vec<(NodeRow, NodeRow, Option<FileId>)>> {
    let mut copies = vec![];
    let mut scanned = 0usize;
    loop {
        let Some(item) = tx.first(
            CopyDiscoveryRow::query()
                .filter(CopyDiscoveryRow::OPERATION_ID.eq(operation.id))
                .filter(CopyDiscoveryRow::STATE.eq("pending"))
                .order(CopyDiscoveryRow::SOURCE_ID.asc()),
        )?
        else {
            break;
        };
        if scanned >= CHUNK {
            break;
        }
        scanned += 1;
        let (source, _, _) = access::live_node(tx, item.source_id, me, Role::View)?;
        if source.pending_file_id.is_some() || source.state != "ready" {
            return Err(Error::new("twodrive.upload_pending", "A source has a pending upload."));
        }
        let map = tx.get::<CopyMapRow>(&(operation.id, source.id))?.ok_or_else(|| Error::internal("copy mapping is missing"))?;
        let destination = map.destination_id;
        let copied = tx.get::<NodeRow>(&destination)?.ok_or_else(not_found)?;
        access::live_node(tx, copied.id, me, Role::Edit)?;
        if operation.total >= MAX_COPY_NODES as i64 {
            return Err(invalid("A copy operation can contain at most 10,000 items."));
        }
        if source.kind == "file" {
            if let Some(old) = tx.get::<CopyWorkRow>(&copy_work_id(operation.id, source.id))? {
                if old.destination_id != destination {
                    return Err(Error::internal("copy destination belongs to another work item"));
                }
                if old.state == "pending" {
                    copies.push((source.clone(), copied.clone(), copied.file_id));
                }
                tx.edit::<CopyDiscoveryRow>(&(operation.id, source.id), |d| d.state = "done".into())?;
                continue;
            }
            if copied.file_id.is_some() {
                return Err(Error::internal("copy destination already has a file reservation"));
            }
            let file = (copied.mount_path.is_none()).then(FileId::new);
            tx.edit::<NodeRow>(&destination, |n| n.file_id = file)?;
            tx.insert(&CopyWorkRow {
                id: copy_work_id(operation.id, source.id),
                operation_id: operation.id,
                source_id: source.id,
                destination_id: destination,
                state: "pending".into(),
                bytes: source.size,
            })?;
            copies.push((source.clone(), tx.get::<NodeRow>(&destination)?.ok_or_else(not_found)?, file));
        }
        update_operation(tx, operation.id, |o| {
            o.total += 1;
            if source.kind == "file" {
                o.bytes_total += source.size;
            } else {
                // Folders are complete as soon as their fresh metadata node exists.
                o.done += 1;
            }
        })?;
        // Children are ordered by id. Their copy rows are committed in this same transaction and
        // are discovered by a later chunk; no source or destination bytes are read here.
        let children = tx.all(
            NodeRow::query().filter(NodeRow::PARENT_ID.eq(source.id)).filter(NodeRow::TRASHED_WITH.is_null()).order(NodeRow::ID.asc()),
        )?;
        for child in children {
            access::live_node(tx, child.id, me, Role::View)?;
            if child.state != "ready" || child.pending_file_id.is_some() {
                return Err(Error::new("twodrive.upload_pending", "A folder contains a pending upload."));
            }
            if tx.get::<CopyMapRow>(&(operation.id, child.id))?.is_some() {
                return Err(Error::internal("cycle in source tree"));
            }
            check_sibling(tx, copied.drive_id, Some(destination), &child.name_key, None)?;
            let copy = new_node_like(tx, &child, copy_node_id(operation.id, child.id), &copied, me, None)?;
            tx.insert(&copy)?;
            tx.insert(&CopyMapRow { operation_id: operation.id, source_id: child.id, destination_id: copy.id })?;
            tx.insert(&CopyDiscoveryRow { operation_id: operation.id, source_id: child.id, state: "pending".into() })?;
            if let Some(root) = selected_copy_root(tx, operation.id, source.id)? {
                tx.edit::<NodeOperationRootRow>(&(operation.id, root), |r| r.remaining += 1)?;
            }
        }
        tx.edit::<CopyDiscoveryRow>(&(operation.id, source.id), |d| d.state = "done".into())?;
        if let Some(root) = selected_copy_root(tx, operation.id, source.id)? {
            let current = tx.get::<NodeOperationRootRow>(&(operation.id, root))?.ok_or_else(not_found)?;
            if current.remaining == 0 {
                tx.edit::<NodeOperationRootRow>(&(operation.id, root), |r| r.state = "done".into())?;
            }
        }
    }
    Ok(copies)
}

fn selected_copy_root(tx: &Tx, operation: Id<NodeOperation>, source: Id<Node>) -> Result<Option<Id<Node>>> {
    let mut current = source;
    for _ in 0..=MAX_DEPTH + 1 {
        if tx.get::<NodeOperationRootRow>(&(operation, current))?.is_some() {
            return Ok(Some(current));
        }
        let Some(node) = tx.get::<NodeRow>(&current)? else { return Ok(None) };
        let Some(parent) = node.parent_id else { return Ok(None) };
        if tx.get::<CopyMapRow>(&(operation, parent))?.is_none() {
            return Ok(None);
        }
        current = parent;
    }
    Err(Error::internal("cycle in source ancestry"))
}

fn finish_if_done(tx: &Tx, operation: &NodeOperationRow) -> Result<bool> {
    let discovery_left = tx.count(
        CopyDiscoveryRow::query().filter(CopyDiscoveryRow::OPERATION_ID.eq(operation.id)).filter(CopyDiscoveryRow::STATE.eq("pending")),
    )?;
    let work_left =
        tx.count(CopyWorkRow::query().filter(CopyWorkRow::OPERATION_ID.eq(operation.id)).filter(CopyWorkRow::STATE.eq("pending")))?;
    if discovery_left + work_left == 0 {
        update_operation(tx, operation.id, |o| {
            o.state = if o.kind == "move" { "moving".into() } else { "complete".into() };
            o.error = None;
        })?;
        Ok(true)
    } else {
        Ok(false)
    }
}

async fn remove_move_sources(cx: &Cx, operation: &NodeOperationRow, me: UserId) -> Result<()> {
    let roots = run(cx, {
        let id = operation.id;
        move |tx| Ok(tx.all(NodeOperationRootRow::query().filter(NodeOperationRootRow::OPERATION_ID.eq(id)))?)
    })
    .await?;
    for root in roots {
        let operation_id = operation.id;
        let source = run(cx, move |tx| {
            let current = owned(tx, operation_id, me)?;
            if current.state != "moving" {
                return Err(Error::new("twodrive.operation_cancelled", "This move was cancelled before source cleanup."));
            }
            Ok(access::live_node(tx, root.source_id, me, Role::Edit)?.0)
        })
        .await?;
        if source.mount_path.is_some() {
            crate::mounts::delete_permanent(cx.clone(), vec![source.id], format!("move-cleanup:{}", operation.id), me).await?;
        } else {
            run(cx, move |tx| crate::tree::trash_copied_source(tx, &source, me)).await?;
        }
        tokio::task::yield_now().await;
    }
    Ok(())
}

fn fail_operation(tx: &Tx, id: Id<NodeOperation>, error: &Error) -> Result<()> {
    if let Some(operation) = tx.get::<NodeOperationRow>(&id)? {
        if !matches!(operation.state.as_str(), "complete" | "cancelled") {
            tx.edit::<NodeOperationRow>(&id, |o| {
                o.state = "failed".into();
                o.error = Some(format!("{}: {}", error.code, error.message));
                o.updated_at = tx.now();
            })?;
        }
    }
    Ok(())
}

async fn run_operation(cx: Cx, job: RunNodeOperation) -> Result<()> {
    let me = cx.user()?;
    let began = Instant::now();
    loop {
        let operation = run(&cx, move |tx| {
            let operation = owned(tx, job.operation_id, me)?;
            if matches!(operation.state.as_str(), "complete" | "failed" | "cancelled") {
                return Ok(None);
            }
            if operation.kind == "move" && operation.state == "moving" {
                update_operation(tx, operation.id, |o| {
                    o.state = "complete".into();
                    o.error = None;
                })?;
                return Ok(None);
            }
            if operation.kind != "copy" && operation.kind != "move" {
                return Ok(None);
            }
            update_operation(tx, operation.id, |o| o.state = "running".into())?;
            Ok(Some(operation))
        })
        .await?;
        let Some(operation) = operation else { return Ok(()) };
        let copies = match run(&cx, {
            let me = me;
            move |tx| {
                let operation = owned(tx, job.operation_id, me)?;
                if operation.state == "cancelled" {
                    return Ok(vec![]);
                }
                discover_chunk(tx, &operation, me)
            }
        })
        .await
        {
            Ok(copies) => copies,
            Err(e) => {
                let stored = Error { code: e.code.clone(), message: e.message.clone(), data: e.data.clone(), detail: None };
                run(&cx, move |tx| fail_operation(tx, job.operation_id, &stored)).await?;
                return Err(e);
            }
        };
        if copies.is_empty() {
            let done = run(&cx, move |tx| {
                let operation = owned(tx, job.operation_id, me)?;
                if operation.state == "cancelled" {
                    return Ok(true);
                }
                finish_if_done(tx, &operation)
            })
            .await?;
            if done {
                if operation.kind == "move" {
                    let cleanup = remove_move_sources(&cx, &operation, me).await;
                    if let Err(error) = cleanup {
                        let stored =
                            Error { code: error.code.clone(), message: error.message.clone(), data: error.data.clone(), detail: None };
                        run(&cx, move |tx| fail_operation(tx, job.operation_id, &stored)).await?;
                        return Err(error);
                    }
                }
                return Ok(());
            }
            // A folder-only chunk made progress without producing file copies.
        }
        for (source, dest, file) in copies {
            let allowed = run(&cx, {
                let source_id = source.id;
                let dest_id = dest.id;
                move |tx| {
                    let operation = owned(tx, job.operation_id, me)?;
                    if operation.state == "cancelled" {
                        return Ok(false);
                    }
                    access::live_node(tx, source_id, me, Role::View)?;
                    let copied = tx.get::<NodeRow>(&dest_id)?.ok_or_else(not_found)?;
                    access::live_node(tx, copied.id, me, Role::Edit)?;
                    Ok(copied.mount_path.is_some() || copied.file_id == file)
                }
            })
            .await?;
            if !allowed {
                continue;
            }
            let result = if source.mount_path.is_some() {
                crate::mounts::copy_to_storage(
                    &cx,
                    source.clone(),
                    dest.clone(),
                    file.ok_or_else(|| Error::internal("mounted source needs a storage destination reservation"))?,
                    me,
                )
                .await
            } else if dest.mount_path.is_some() {
                crate::mounts::copy_from_storage(&cx, source.clone(), dest.clone(), me).await
            } else {
                cx.files()
                    .unfiltered("source and destination TwoDrive ACLs checked for this copy")
                    .copy(
                        &source,
                        source.file_id.ok_or_else(not_found)?,
                        &dest,
                        file.ok_or_else(|| Error::internal("storage copy needs a file reservation"))?,
                    )
                    .await
            };
            match result {
                Ok(()) => {
                    run(&cx, move |tx| {
                        let operation = owned(tx, job.operation_id, me)?;
                        if operation.state == "cancelled" {
                            return Ok(());
                        }
                        let work = tx.get::<CopyWorkRow>(&copy_work_id(operation.id, source.id))?.ok_or_else(not_found)?;
                        if work.state == "pending" {
                            tx.edit::<CopyWorkRow>(&work.id, |w| w.state = "done".into())?;
                            tx.edit::<NodeRow>(&dest.id, |n| n.state = "ready".into())?;
                            update_operation(tx, operation.id, |o| {
                                o.done += 1;
                                o.bytes_done += work.bytes;
                            })?;
                            if let Some(root) = selected_copy_root(tx, operation.id, source.id)? {
                                tx.edit::<NodeOperationRootRow>(&(operation.id, root), |r| r.copied_files += 1)?;
                            }
                        }
                        Ok(())
                    })
                    .await?;
                }
                Err(e) => {
                    let stored = Error { code: e.code.clone(), message: e.message.clone(), data: e.data.clone(), detail: None };
                    run(&cx, move |tx| fail_operation(tx, job.operation_id, &stored)).await?;
                    return Err(e);
                }
            }
            if began.elapsed() >= RUN_FOR {
                cx.enqueue(RunNodeOperation { operation_id: job.operation_id }.key(format!("twodrive-operation:{}", job.operation_id)))
                    .await?;
                return Ok(());
            }
            tokio::task::yield_now().await;
        }
        if began.elapsed() >= RUN_FOR {
            cx.enqueue(RunNodeOperation { operation_id: job.operation_id }.key(format!("twodrive-operation:{}", job.operation_id))).await?;
            return Ok(());
        }
    }
}

impl From<DestinationMutation> for MoveNodes {
    fn from(r: DestinationMutation) -> Self {
        Self {
            ids: r.ids,
            destination_drive_id: r.destination_drive_id,
            destination_parent_id: r.destination_parent_id,
            operation_key: r.operation_key,
        }
    }
}
impl From<DestinationMutation> for CopyNodes {
    fn from(r: DestinationMutation) -> Self {
        Self {
            ids: r.ids,
            destination_drive_id: r.destination_drive_id,
            destination_parent_id: r.destination_parent_id,
            operation_key: r.operation_key,
        }
    }
}
