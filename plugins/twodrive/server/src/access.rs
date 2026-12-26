//! The single authorization policy for every public read and mutation.
use crate::{Tx, tables::*, util::*};
use std::cmp::Ordering;
use std::collections::BTreeMap;
use twodb_sdk::prelude::*;
use twodrive_api::{AccessRole, Drive, DriveKind, DriveState, Node, NodeKind};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Role {
    None,
    View,
    Edit,
    Manage,
}
impl Role {
    pub fn rank(self) -> u8 {
        match self {
            Role::None => 0,
            Role::View => 1,
            Role::Edit => 2,
            Role::Manage => 3,
        }
    }
    pub fn view(self) -> bool {
        self.rank() >= Role::View.rank()
    }
    pub fn edit(self) -> bool {
        self.rank() >= Role::Edit.rank()
    }
    pub fn manage(self) -> bool {
        self.rank() >= Role::Manage.rank()
    }
    pub fn best(self, other: Role) -> Role {
        if self.rank() >= other.rank() { self } else { other }
    }
    pub fn info(self) -> AccessRole {
        match self {
            Role::View | Role::None => AccessRole::View,
            Role::Edit => AccessRole::Edit,
            Role::Manage => AccessRole::Manage,
        }
    }
}

pub fn drive_kind(kind: &str) -> DriveKind {
    match kind {
        "personal" => DriveKind::Personal,
        "shared" => DriveKind::Shared,
        "mount" => DriveKind::Mount,
        _ => DriveKind::Mount,
    }
}
pub fn drive_state(state: &str) -> DriveState {
    match state {
        "active" => DriveState::Active,
        "indexing" => DriveState::Indexing,
        "unavailable" => DriveState::Unavailable,
        "disabling" => DriveState::Disabling,
        "removed" => DriveState::Removed,
        _ => DriveState::Unavailable,
    }
}
pub fn node_kind(kind: &str) -> NodeKind {
    match kind {
        "root" => NodeKind::Root,
        "folder" => NodeKind::Folder,
        _ => NodeKind::File,
    }
}

pub fn drive_role(tx: &Tx, drive: &DriveRow, me: UserId, member: bool) -> Role {
    if !member || drive.state == "removed" || drive.state == "disabling" {
        return Role::None;
    }
    match drive.kind.as_str() {
        "personal" if drive.owner_id == me => Role::Manage,
        "shared" if drive.owner_id == me => Role::Manage,
        "shared" => Role::Edit,
        // Read-write mounts allow workspace editors; read-only mounts remain viewers.
        "mount" => {
            let writable = tx
                .first(crate::mounts::MountRow::query().filter(crate::mounts::MountRow::DRIVE_ID.eq(drive.id)))
                .ok()
                .flatten()
                .is_some_and(|mount| mount.mode == "rw" && mount.state != "removed");
            if writable { Role::Edit } else { Role::View }
        }
        _ => Role::None,
    }
}

/// Effective role for a drive root. Personal drives are included only when a current node/ancestor grant exists.
pub fn root_role(tx: &Tx, drive: &DriveRow, me: UserId) -> Result<Role> {
    let member = tx.is_member(me)?;
    let direct = drive_role(tx, drive, me, member);
    if direct.view() || drive.kind != "personal" || !member {
        return Ok(direct);
    }
    let nodes = tx.all(NodeRow::query().filter(NodeRow::DRIVE_ID.eq(drive.id)))?;
    let by_id: BTreeMap<_, _> = nodes.iter().map(|n| (n.id, n)).collect();
    let mut best = Role::None;
    for node in &nodes {
        if node.state != "ready" || node.trashed_with.is_some() {
            continue;
        }
        let own = tx.get::<ShareRow>(&(node.id, me))?;
        if let Some(own) = own {
            best = best.best(if own.role == "edit" { Role::Edit } else { Role::View });
            if best.edit() {
                return Ok(best);
            }
        }
        // A grant anywhere in the current ancestry authorizes this node. Walk every node here only
        // for drive-level discovery; normal node resolution stops at the first applicable grant.
        let mut next = by_id.get(&node.id).and_then(|n| n.parent_id);
        for _ in 0..=MAX_DEPTH {
            let Some(id) = next else { break };
            let Some(parent) = by_id.get(&id) else { break };
            if let Some(share) = tx.get::<ShareRow>(&(parent.id, me))? {
                best = best.best(if share.role == "edit" { Role::Edit } else { Role::View });
            }
            next = parent.parent_id;
        }
    }
    Ok(best)
}

/// Resolves a node by walking its current ancestors. A grant on a trashed/inaccessible ancestor cannot
/// expose a live descendant, because any trashed ancestor makes the whole branch non-live.
pub fn node_role(tx: &Tx, node: &NodeRow, me: UserId) -> Result<Role> {
    let Some(drive) = tx.get::<DriveRow>(&node.drive_id)? else { return Ok(Role::None) };
    if node.state != "ready" && node.created_by != me {
        return Ok(Role::None);
    }
    let direct = drive_role(tx, &drive, me, tx.is_member(me)?);
    if direct.view() {
        return Ok(direct);
    }
    if drive.kind != "personal" || !tx.is_member(me)? {
        return Ok(Role::None);
    }
    let mut current = Some(node.clone());
    let mut best = Role::None;
    for _ in 0..=MAX_DEPTH {
        let Some(n) = current else { break };
        if n.drive_id != drive.id {
            return Ok(Role::None);
        }
        if let Some(share) = tx.get::<ShareRow>(&(n.id, me))? {
            best = best.best(if share.role == "edit" { Role::Edit } else { Role::View });
        }
        current = match n.parent_id {
            Some(id) => tx.get::<NodeRow>(&id)?,
            None => None,
        };
    }
    Ok(best)
}

pub fn live_node(tx: &Tx, id: Id<Node>, me: UserId, minimum: Role) -> Result<(NodeRow, DriveRow, Role)> {
    let node = tx.get::<NodeRow>(&id)?.ok_or_else(not_found)?;
    let drive = tx.get::<DriveRow>(&node.drive_id)?.ok_or_else(not_found)?;
    let role = node_role(tx, &node, me)?;
    if !role.view() || role.rank() < minimum.rank() || node.trashed_with.is_some() || drive.state != "active" {
        return Err(not_found());
    }
    Ok((node, drive, role))
}
pub fn trash_node(tx: &Tx, id: Id<Node>, me: UserId, minimum: Role) -> Result<(NodeRow, DriveRow, Role)> {
    let node = tx.get::<NodeRow>(&id)?.ok_or_else(not_found)?;
    let drive = tx.get::<DriveRow>(&node.drive_id)?.ok_or_else(not_found)?;
    if node.trashed_with != Some(node.id) {
        return Err(not_found());
    }
    let role = node_role(tx, &node, me)?;
    if !role.view() || role.rank() < minimum.rank() {
        return Err(not_found());
    }
    Ok((node, drive, role))
}
pub fn editable_drive(tx: &Tx, id: Id<Drive>, me: UserId) -> Result<(DriveRow, NodeRow, Role)> {
    let drive = tx.get::<DriveRow>(&id)?.ok_or_else(not_found)?;
    let root = tx.first(NodeRow::query().filter(NodeRow::DRIVE_ID.eq(id)).filter(NodeRow::PARENT_ID.is_null()))?.ok_or_else(not_found)?;
    let role = node_role(tx, &root, me)?;
    if drive.kind == "mount" {
        let mount = tx
            .first(crate::mounts::MountRow::query().filter(crate::mounts::MountRow::DRIVE_ID.eq(drive.id)))?
            .filter(|mount| mount.state == "active" && mount.handle.is_some())
            .ok_or_else(unavailable)?;
        if mount.mode != "rw" {
            return Err(Error::new("twodrive.mount_read_only", "This mount is read-only."));
        }
    }
    if !role.edit() {
        return if role.view() { Err(forbidden()) } else { Err(not_found()) };
    }
    if drive.state != "active" {
        return Err(not_found());
    }
    Ok((drive, root, role))
}

pub fn subtree_contains(tx: &Tx, root: Id<Node>, candidate: &NodeRow) -> Result<bool> {
    let mut current = Some(candidate.clone());
    for _ in 0..=MAX_DEPTH {
        let Some(node) = current else { return Ok(false) };
        if node.id == root {
            return Ok(true);
        }
        current = match node.parent_id {
            Some(id) => tx.get::<NodeRow>(&id)?,
            None => None,
        };
    }
    Ok(false)
}

pub fn descendants(tx: &Tx, root: Id<Node>, include_root: bool) -> Result<Vec<NodeRow>> {
    let drive = tx.get::<NodeRow>(&root)?.ok_or_else(not_found)?.drive_id;
    let all = tx.all(NodeRow::query().filter(NodeRow::DRIVE_ID.eq(drive)))?;
    let mut by_parent: BTreeMap<Option<Id<Node>>, Vec<&NodeRow>> = BTreeMap::new();
    for n in &all {
        by_parent.entry(n.parent_id).or_default().push(n);
    }
    let mut out = vec![];
    let mut stack = vec![root];
    let mut visited = 0usize;
    while let Some(id) = stack.pop() {
        visited += 1;
        if visited > all.len() {
            return Err(Error::internal("cycle in drive tree"));
        }
        let node = all.iter().find(|n| n.id == id).ok_or_else(not_found)?;
        if include_root || node.id != root {
            out.push(node.clone())
        }
        if let Some(children) = by_parent.get(&Some(id)) {
            stack.extend(children.iter().map(|n| n.id));
        }
    }
    Ok(out)
}

pub fn sort_infos(nodes: &mut [NodeRow], sort: &str, descending: bool) {
    nodes.sort_by(|a, b| {
        let order = match sort {
            "size" => a.size.cmp(&b.size).then(a.name_key.cmp(&b.name_key)),
            "kind" => a.kind.cmp(&b.kind).then(a.name_key.cmp(&b.name_key)),
            "updated" => a.updated_at.cmp(&b.updated_at).then(a.name_key.cmp(&b.name_key)),
            _ => a.name_key.cmp(&b.name_key),
        }
        .then(a.id.cmp(&b.id));
        if descending { order.reverse() } else { order }
    });
}
pub fn cursor_value(node: &NodeRow, sort: &str) -> String {
    match sort {
        "size" => format!("{:020}", node.size.max(0)),
        "kind" => format!("{}\0{}", node.kind, node.name_key),
        "updated" => format!("{:020}\0{}", node.updated_at.max(0), node.name_key),
        _ => node.name_key.clone(),
    }
}
pub fn after_cursor(a: &NodeRow, b: &NodeRow, sort: &str, descending: bool) -> bool {
    let ordering = match sort {
        "size" => a.size.cmp(&b.size).then(a.name_key.cmp(&b.name_key)),
        "kind" => a.kind.cmp(&b.kind).then(a.name_key.cmp(&b.name_key)),
        "updated" => a.updated_at.cmp(&b.updated_at).then(a.name_key.cmp(&b.name_key)),
        _ => a.name_key.cmp(&b.name_key),
    }
    .then(a.id.cmp(&b.id));
    if descending { ordering == Ordering::Less } else { ordering == Ordering::Greater }
}
