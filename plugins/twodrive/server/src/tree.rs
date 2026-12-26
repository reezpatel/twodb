use crate::{Cx, TwoDrive, Tx, access::*, browse::node_info, idempotency, tables::*, util::*};
use std::collections::BTreeSet;
use twodb_sdk::prelude::*;
use twodrive_api::*;

pub fn register(r: &mut Registrar<TwoDrive>) {
    r.method(create_folder);
    r.method(rename_node);
    r.method(trash);
    r.method(restore);
    r.method(delete);
    r.method(empty);
}

pub fn check_sibling(tx: &Tx, drive_id: Id<Drive>, parent: Option<Id<Node>>, name_key: &str, except: Option<Id<Node>>) -> Result<()> {
    let Some(parent) = parent else { return Ok(()) };
    for n in tx.all(NodeRow::query().filter(NodeRow::DRIVE_ID.eq(drive_id)).filter(NodeRow::PARENT_ID.eq(parent)))? {
        if n.name_scoped && n.name_key == name_key && Some(n.id) != except {
            return Err(conflict("Another item with this name is already in this folder."));
        }
    }
    Ok(())
}

pub fn new_node(drive_id: Id<Drive>, parent: Id<Node>, name: String, key: String, kind: &str, me: UserId, at: i64) -> NodeRow {
    NodeRow {
        id: Id::new(),
        drive_id,
        parent_id: Some(parent),
        kind: kind.into(),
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

async fn create_folder(cx: Cx, r: CreateFolder) -> Result<NodeInfo> {
    let me = cx.user()?;
    let (name, key) = normalize_name(&r.name)?;
    let parent = run(&cx, move |tx| Ok(live_node(tx, r.parent_id, me, Role::View)?.0)).await?;
    if parent.mount_path.is_some() || tx_drive_kind(&cx, parent.drive_id).await? == "mount" {
        return crate::mounts::create_folder(cx, parent, name, key, me, r.operation_key).await;
    }
    run(&cx, move |tx| {
        idempotency::run(tx, me, <CreateFolder as twodb_contract::Request>::NAME, r.operation_key.clone(), &r, || {
            let (parent, drive, _) = live_node(tx, r.parent_id, me, Role::Edit)?;
            if drive.kind == "mount" {
                return Err(unavailable());
            }
            if !matches!(parent.kind.as_str(), "root" | "folder") {
                return Err(invalid("A folder must be inside another folder."));
            }
            if depth(tx, &parent)? >= MAX_DEPTH {
                return Err(invalid("A drive can have at most 32 folder levels."));
            }
            check_sibling(tx, parent.drive_id, Some(parent.id), &key, None)?;
            let node = new_node(parent.drive_id, parent.id, name, key, "folder", me, tx.now());
            tx.insert(&node)?;
            node_info(tx, &node, Role::Edit, me)
        })
    })
    .await
}

async fn rename_node(cx: Cx, r: RenameNode) -> Result<NodeInfo> {
    let me = cx.user()?;
    let (name, key) = normalize_name(&r.name)?;
    let node = run(&cx, move |tx| Ok(live_node(tx, r.node_id, me, Role::Edit)?.0)).await?;
    if node.mount_path.is_some() || tx_drive_kind(&cx, node.drive_id).await? == "mount" {
        return crate::mounts::rename(cx, node, name, key, me, r.operation_key).await;
    }
    run(&cx, move |tx| {
        idempotency::run(tx, me, <RenameNode as twodb_contract::Request>::NAME, r.operation_key.clone(), &r, || {
            let (mut node, drive, role) = live_node(tx, r.node_id, me, Role::Edit)?;
            if drive.kind == "mount" {
                return Err(unavailable());
            }
            if node.kind == "root" {
                return Err(invalid("Rename the drive instead of its root."));
            }
            check_sibling(tx, node.drive_id, node.parent_id, &key, Some(node.id))?;
            let at = tx.now();
            tx.edit::<NodeRow>(&node.id, |n| {
                n.name = name.clone();
                n.name_key = key.clone();
                n.updated_at = at;
                n.updated_by = me;
            })?;
            node.name = name;
            node.name_key = key;
            node.updated_at = at;
            node_info(tx, &node, role, me)
        })
    })
    .await
}

pub fn depth(tx: &Tx, node: &NodeRow) -> Result<usize> {
    let mut depth = 0;
    let mut current = node.parent_id;
    for _ in 0..=MAX_DEPTH {
        let Some(id) = current else { return Ok(depth) };
        let parent = tx.get::<NodeRow>(&id)?.ok_or_else(not_found)?;
        if parent.drive_id != node.drive_id {
            return Err(invalid("Drive parents must be in the same drive."));
        }
        depth += 1;
        current = parent.parent_id;
    }
    Err(invalid("The folder tree is deeper than 32 levels."))
}

/// True when a selected ancestor makes this node part of the same move/copy selection.
/// Used by the new operations module; trash keeps its original private helper.
pub fn selected_ancestor(tx: &Tx, node: &NodeRow, selected: &BTreeSet<Id<Node>>) -> Result<bool> {
    subtree_selected(tx, node, selected)
}

fn subtree_selected(tx: &Tx, node: &NodeRow, selected: &BTreeSet<Id<Node>>) -> Result<bool> {
    let mut current = node.parent_id;
    for _ in 0..=MAX_DEPTH {
        let Some(id) = current else { return Ok(false) };
        if selected.contains(&id) {
            return Ok(true);
        }
        current = tx.get::<NodeRow>(&id)?.and_then(|n| n.parent_id);
    }
    Ok(false)
}

fn check_ids(ids: &[Id<Node>]) -> Result<()> {
    if ids.is_empty() || ids.len() > MAX_IDS {
        return Err(invalid("Choose 1 to 100 items."));
    }
    let unique: BTreeSet<_> = ids.iter().collect();
    if unique.len() != ids.len() {
        return Err(invalid("Choose each item only once."));
    }
    Ok(())
}

async fn trash(cx: Cx, r: TrashNodes) -> Result<()> {
    let me = cx.user()?;
    check_ids(&r.node_ids)?;
    run(&cx, move |tx| {
        idempotency::run(tx, me, <TrashNodes as twodb_contract::Request>::NAME, r.operation_key.clone(), &r, || {
            let mut selected = vec![];
            for id in r.node_ids.clone() {
                let (node, drive, _) = live_node(tx, id, me, Role::Edit)?;
                if drive.kind == "mount" {
                    return Err(Error::new(
                        "twodrive.mount_permanent_delete_required",
                        "Mounted files are deleted permanently, not moved to TwoDrive trash.",
                    ));
                }
                if node.kind == "root" {
                    return Err(invalid("A drive root cannot be trashed."));
                }
                if node.pending_file_id.is_some() {
                    return Err(Error::new("twodrive.upload_pending", "Finish or abort the pending upload first."));
                }
                selected.push(node);
            }
            // Nested selections collapse into their selected ancestor; this avoids inventing a second trash root.
            let ids: BTreeSet<_> = selected.iter().map(|n| n.id).collect();
            let at = tx.now();
            for node in selected {
                if subtree_selected(tx, &node, &ids)? {
                    continue;
                }
                let branch = descendants(tx, node.id, true)?;
                for mut n in branch.into_iter().filter(|n| n.trashed_with.is_none()) {
                    if n.pending_file_id.is_some() {
                        return Err(Error::new("twodrive.upload_pending", "Finish or abort pending uploads in this folder first."));
                    }
                    n.trashed_with = Some(node.id);
                    n.trashed_at = Some(at);
                    n.trash_parent = n.parent_id;
                    n.updated_at = at;
                    n.updated_by = me;
                    if n.id == node.id {
                        n.name_scoped = false;
                    }
                    tx.edit::<NodeRow>(&n.id, |row| *row = n.clone())?;
                }
            }
            Ok(())
        })
    })
    .await
}

/// Source cleanup for a durable cross-backend move. It uses the normal trash model; unlike an
/// atomic move this can follow a completed copy and is therefore intentionally a separate step.
pub fn trash_copied_source(tx: &Tx, node: &NodeRow, me: UserId) -> Result<()> {
    live_node(tx, node.id, me, Role::Edit)?;
    if node.pending_file_id.is_some() || node.mount_path.is_some() {
        return Err(Error::new("twodrive.upload_pending", "The source is not ready for cleanup."));
    }
    let at = tx.now();
    for mut current in descendants(tx, node.id, true)?.into_iter().filter(|n| n.trashed_with.is_none()) {
        current.trashed_with = Some(node.id);
        current.trashed_at = Some(at);
        current.trash_parent = current.parent_id;
        current.updated_at = at;
        current.updated_by = me;
        if current.id == node.id {
            current.name_scoped = false;
        }
        tx.edit::<NodeRow>(&current.id, |row| *row = current.clone())?;
    }
    Ok(())
}

async fn restore(cx: Cx, r: RestoreNodes) -> Result<()> {
    let me = cx.user()?;
    check_ids(&r.node_ids)?;
    run(&cx, move |tx| {
        idempotency::run(tx, me, <RestoreNodes as twodb_contract::Request>::NAME, r.operation_key.clone(), &r, || {
            let mut roots = vec![];
            let mut destination = None;
            if let Some(id) = r.destination_id {
                let (dest, drive, _) = live_node(tx, id, me, Role::Edit)?;
                if !matches!(dest.kind.as_str(), "root" | "folder") {
                    return Err(invalid("Restore destination must be a folder."));
                }
                destination = Some((dest, drive));
            }
            for id in r.node_ids.clone() {
                let (node, drive, _) = trash_node(tx, id, me, Role::Edit)?;
                if let Some((dest, dest_drive)) = &destination {
                    if dest_drive.id != drive.id {
                        return Err(invalid("Restore into a folder in the same drive."));
                    }
                    if subtree_contains(tx, node.id, dest)? {
                        return Err(invalid("A folder cannot be restored into itself."));
                    }
                }
                roots.push((node, drive));
            }
            let at = tx.now();
            for (root, _) in roots {
                let parent_id = destination.as_ref().map(|d| d.0.id).or(root.trash_parent);
                let parent = match parent_id.and_then(|id| tx.get::<NodeRow>(&id).ok().flatten()) {
                    Some(p)
                        if p.drive_id == root.drive_id
                            && p.trashed_with.is_none()
                            && p.state == "ready"
                            && matches!(p.kind.as_str(), "root" | "folder") =>
                    {
                        p
                    }
                    _ => tx
                        .first(NodeRow::query().filter(NodeRow::DRIVE_ID.eq(root.drive_id)).filter(NodeRow::PARENT_ID.is_null()))?
                        .ok_or_else(not_found)?,
                };
                if subtree_contains(tx, root.id, &parent)? {
                    return Err(invalid("A folder cannot be restored into its own subtree."));
                }
                if node_role(tx, &parent, me)?.rank() < Role::Edit.rank() {
                    return Err(forbidden());
                }
                let mut root = root;
                if let Some(name) = r.names.as_ref().and_then(|names| names.get(&root.id)) {
                    let (name, key) = normalize_name(name)?;
                    check_sibling(tx, root.drive_id, Some(parent.id), &key, Some(root.id))?;
                    tx.edit::<NodeRow>(&root.id, |node| {
                        node.name = name.clone();
                        node.name_key = key.clone();
                    })?;
                    root.name = name;
                    root.name_key = key;
                }
                check_sibling(tx, root.drive_id, Some(parent.id), &root.name_key, Some(root.id))?;
                let branch = descendants(tx, root.id, true)?;
                for n in branch.into_iter().filter(|n| n.trashed_with == Some(root.id)) {
                    tx.edit::<NodeRow>(&n.id, |row| {
                        row.parent_id = if n.id == root.id { Some(parent.id) } else { row.parent_id };
                        row.trashed_with = None;
                        row.trashed_at = None;
                        row.trash_parent = None;
                        row.name_scoped = true;
                        row.updated_at = at;
                        row.updated_by = me;
                    })?;
                }
            }
            Ok(())
        })
    })
    .await
}

pub fn remove_dependents(tx: &Tx, node: &NodeRow) -> Result<()> {
    for share in tx.all(ShareRow::query().filter(ShareRow::NODE_ID.eq(node.id)))? {
        tx.delete::<ShareRow>(&(share.node_id, share.user_id))?;
    }
    for star in tx.all(StarRow::query().filter(StarRow::NODE_ID.eq(node.id)))? {
        tx.delete::<StarRow>(&(star.user_id, star.node_id))?;
    }
    for recent in tx.all(RecentRow::query().filter(RecentRow::NODE_ID.eq(node.id)))? {
        tx.delete::<RecentRow>(&(recent.user_id, recent.node_id))?;
    }
    for link in tx.all(PublicLinkRow::query().filter(PublicLinkRow::NODE_ID.eq(node.id)))? {
        tx.delete::<PublicLinkRow>(&link.id)?;
    }
    for upload in tx.all(UploadRow::query().filter(UploadRow::NODE_ID.eq(node.id)))? {
        tx.delete::<UploadRow>(&upload.id)?;
    }
    tx.delete::<NodeRow>(&node.id)
}

pub fn delete_roots(tx: &Tx, roots: Vec<NodeRow>) -> Result<u64> {
    let mut total = 0;
    for root in roots {
        let mut branch = descendants(tx, root.id, true)?;
        // Delete deepest/leaf first. Only this operation's marker is removed; independently trashed
        // descendants must be detached as independent top-level trash entries first.
        for mut nested in branch.iter().filter(|n| n.id != root.id && n.trashed_with != Some(root.id)).cloned().collect::<Vec<_>>() {
            if nested.trashed_with == Some(nested.id) {
                nested.parent_id = root.parent_id;
                nested.trash_parent = root.trash_parent;
                tx.edit::<NodeRow>(&nested.id, |n| {
                    n.parent_id = nested.parent_id;
                    n.trash_parent = nested.trash_parent;
                })?;
            }
            // Non-root rows here belong to that independent root's marker. They remain in its
            // subtree and are deliberately not part of this deletion.
        }
        branch = descendants(tx, root.id, true)?.into_iter().filter(|n| n.trashed_with == Some(root.id)).collect();
        // Iterative leaf deletion is robust to arbitrary depth and avoids relying on SQL cascade.
        // A detached independent trash root and all of its descendants are outside this marker.
        while !branch.is_empty() {
            let ids: BTreeSet<_> = branch.iter().map(|n| n.id).collect();
            let pos = branch
                .iter()
                .position(|n| n.parent_id.is_none_or(|p| !ids.contains(&p)) || !branch.iter().any(|c| c.parent_id == Some(n.id)))
                .ok_or_else(|| Error::internal("cycle while deleting a trash subtree"))?;
            let n = branch.remove(pos);
            remove_dependents(tx, &n)?;
            total += 1;
        }
    }
    Ok(total)
}

async fn delete(cx: Cx, r: DeleteNodes) -> Result<u64> {
    let me = cx.user()?;
    check_ids(&r.node_ids)?;
    if r.mounted_permanent {
        return crate::mounts::delete_permanent(cx, r.node_ids, r.operation_key, me).await;
    }
    run(&cx, move |tx| {
        idempotency::run(tx, me, <DeleteNodes as twodb_contract::Request>::NAME, r.operation_key.clone(), &r, || {
            let mut roots = vec![];
            for id in r.node_ids.clone() {
                let (node, drive, _) = trash_node(tx, id, me, Role::Edit)?;
                if drive.kind == "mount" {
                    return Err(unavailable());
                }
                roots.push(node);
            }
            delete_roots(tx, roots)
        })
    })
    .await
}

async fn empty(cx: Cx, r: EmptyTrash) -> Result<u64> {
    let me = cx.user()?;
    run(&cx, move |tx| {
        idempotency::run(tx, me, <EmptyTrash as twodb_contract::Request>::NAME, r.operation_key.clone(), &r, || {
            let (drive, _, _) = editable_drive(tx, r.drive_id, me)?;
            let roots = tx
                .all(NodeRow::query().filter(NodeRow::DRIVE_ID.eq(drive.id)))?
                .into_iter()
                .filter(|n| n.trashed_with == Some(n.id) && node_role(tx, n, me).is_ok_and(|r| r.edit()))
                .collect();
            delete_roots(tx, roots)
        })
    })
    .await
}

async fn tx_drive_kind(cx: &Cx, id: Id<Drive>) -> Result<String> {
    run(cx, move |tx| Ok(tx.get::<DriveRow>(&id)?.ok_or_else(not_found)?.kind)).await
}

/// Used by upload start to enforce the same name rules as folders.
pub fn pending_file(
    parent: &NodeRow,
    name: String,
    key: String,
    me: UserId,
    file: FileId,
    mime: String,
    expected: i64,
    now: i64,
) -> NodeRow {
    let mut node = new_node(parent.drive_id, parent.id, name, key, "file", me, now);
    node.pending_file_id = Some(file);
    node.state = "pending".into();
    node.mime = mime;
    node.size = expected;
    node
}
