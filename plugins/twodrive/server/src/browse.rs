use crate::{Cx, TwoDrive, Tx, access::*, tables::*, util::*};
use std::collections::BTreeMap;
use twodb_sdk::prelude::*;
use twodrive_api::*;

pub fn register(r: &mut Registrar<TwoDrive>) {
    r.method(list);
    r.method(get);
    r.method(search);
    r.method(shared_with_me);
    r.method(recent);
    r.method(starred);
    r.method(star);
    r.method(open);
    r.method(trash_list);
    r.method(mount_list);
}

pub fn node_info(tx: &Tx, node: &NodeRow, role: Role, me: UserId) -> Result<NodeInfo> {
    Ok(NodeInfo {
        id: node.id,
        drive_id: node.drive_id,
        parent_id: node.parent_id,
        kind: node_kind(&node.kind),
        name: node.name.clone(),
        size: size(node.size)?,
        mime: node.mime.clone(),
        role: role.info(),
        state: match node.state.as_str() {
            "pending" => NodeState::Pending,
            "ready" => NodeState::Ready,
            _ => NodeState::Failed,
        },
        created_at: node.created_at,
        updated_at: node.updated_at,
        trashed_at: node.trashed_at,
        original_path: node.trash_parent.map(|id| id.to_string()),
        drive_name: tx.get::<DriveRow>(&node.drive_id)?.map(|drive| drive.name),
        shared: !tx.all(ShareRow::query().filter(ShareRow::NODE_ID.eq(node.id)))?.is_empty()
            || !tx
                .all(PublicLinkRow::query().filter(PublicLinkRow::NODE_ID.eq(node.id)).filter(PublicLinkRow::REVOKED_AT.is_null()))?
                .is_empty(),
        starred: tx.get::<StarRow>(&(me, node.id))?.is_some(),
        pending: node.state != "ready",
    })
}

fn page(
    tx: &Tx,
    mut nodes: Vec<NodeRow>,
    me: UserId,
    sort: &str,
    descending: bool,
    cursor: Option<String>,
    limit: Option<u32>,
) -> Result<Page<NodeInfo>> {
    let count = page_size(limit)?;
    let marker = decode_cursor(sort, descending, cursor.as_deref())?;
    if let Some((value, id)) = &marker {
        let anchor: Id<Node> = id.parse().map_err(|_| Error::new("twodrive.invalid_cursor", "This list cursor is no longer valid."))?;
        let probe = nodes.iter().find(|n| n.id == anchor && cursor_value(n, sort) == *value);
        if let Some(anchor_node) = probe.cloned() {
            nodes.retain(|n| after_cursor(n, &anchor_node, sort, descending));
        } else {
            return Err(Error::new("twodrive.invalid_cursor", "This list cursor is no longer valid."));
        }
    }
    sort_infos(&mut nodes, sort, descending);
    let more = nodes.len() > count;
    nodes.truncate(count);
    let next = more.then(|| nodes.last().map(|n| encode_cursor(sort, descending, &cursor_value(n, sort), n.id))).flatten();
    let items = nodes
        .iter()
        .map(|n| {
            let role = node_role(tx, n, me)?;
            node_info(tx, n, role, me)
        })
        .collect::<Result<_>>()?;
    Ok(Page { items, next })
}

async fn list(cx: Cx, r: ListNodes) -> Result<Page<NodeInfo>> {
    let me = cx.user()?;
    let count = page_size(r.limit)?;
    run(&cx, move |tx| {
        let parent = match (r.parent_id, r.drive_id) {
            (Some(id), None) => live_node(tx, id, me, Role::View)?.0,
            (None, Some(id)) => {
                let _drive = tx.get::<DriveRow>(&id)?.ok_or_else(not_found)?;
                let root = tx
                    .first(NodeRow::query().filter(NodeRow::DRIVE_ID.eq(id)).filter(NodeRow::PARENT_ID.is_null()))?
                    .ok_or_else(not_found)?;
                live_node(tx, root.id, me, Role::View)?.0
            }
            _ => return Err(invalid("Choose exactly one parent or drive.")),
        };
        if !matches!(parent.kind.as_str(), "root" | "folder") {
            return Err(invalid("Files have no children."));
        }
        let sort = sort_name(r.sort.as_ref());
        let mut nodes = tx.all(NodeRow::query().filter(NodeRow::DRIVE_ID.eq(parent.drive_id)).filter(NodeRow::PARENT_ID.eq(parent.id)))?;
        nodes.retain(|n| n.trashed_with.is_none() && (n.state == "ready" || n.created_by == me));
        // Pending nodes are the only state-specific exception, and only for their own uploader.
        let mut authorized = vec![];
        for n in nodes {
            if node_role(tx, &n, me)?.view() {
                authorized.push(n)
            }
        }
        page(tx, authorized, me, sort, r.descending, r.cursor, Some(count as u32))
    })
    .await
}

fn sort_name(sort: Option<&NodeSort>) -> &'static str {
    match sort {
        Some(NodeSort::Size) => "size",
        Some(NodeSort::Kind) => "kind",
        Some(NodeSort::Updated) => "updated",
        _ => "name",
    }
}

async fn get(cx: Cx, r: GetNode) -> Result<NodeDetail> {
    let me = cx.user()?;
    run(&cx, move |tx| {
        let (node, _, role) = live_node(tx, r.node_id, me, Role::View)?;
        let info = node_info(tx, &node, role, me)?;
        let mut path = vec![];
        let mut current = node.parent_id;
        for _ in 0..=MAX_DEPTH {
            let Some(id) = current else { break };
            let Some(parent) = tx.get::<NodeRow>(&id)? else { break };
            if parent.trashed_with.is_some() {
                return Err(not_found());
            }
            if parent.kind != "root" {
                path.push(Breadcrumb { id: parent.id, name: parent.name.clone() });
            }
            current = parent.parent_id;
        }
        path.reverse();
        // Counts are safe sharing metadata, available only to an editor. Viewers get zero rather than
        // learning which other people or public links can see a private item.
        let (share_count, public_link_count) = if role.edit() {
            (
                tx.count(ShareRow::query().filter(ShareRow::NODE_ID.eq(node.id)))?,
                tx.count(PublicLinkRow::query().filter(PublicLinkRow::NODE_ID.eq(node.id)).filter(PublicLinkRow::REVOKED_AT.is_null()))?
                    as u64,
            )
        } else {
            (0, 0)
        };
        Ok(NodeDetail { node: info, path, share_count, public_link_count })
    })
    .await
}

async fn search(cx: Cx, r: SearchNodes) -> Result<Page<NodeInfo>> {
    let me = cx.user()?;
    let query = normalize_query(&r.query)?;
    let count = page_size(r.limit)?;
    run(&cx, move |tx| {
        let mut subtree_drive = None;
        if let Some(id) = r.subtree_id {
            let (root, _, _) = live_node(tx, id, me, Role::View)?;
            if !matches!(root.kind.as_str(), "folder" | "root") {
                return Err(invalid("Search subtree must be a folder."));
            }
            if r.drive_id.is_some_and(|d| d != root.drive_id) {
                return Err(not_found());
            }
            subtree_drive = Some(root);
        }
        if let Some(id) = r.drive_id {
            let drive = tx.get::<DriveRow>(&id)?.ok_or_else(not_found)?;
            if drive.kind == "mount" {
                return Err(unavailable());
            }
        }
        let candidates = tx.all(NodeRow::query())?;
        let mut found = vec![];
        for n in candidates {
            if n.kind == "root" || n.state != "ready" || n.trashed_with.is_some() || !n.name_key.contains(&query) {
                continue;
            }
            if r.drive_id.is_some_and(|id| n.drive_id != id) {
                continue;
            }
            if r.kind.as_ref().is_some_and(|k| *k != node_kind(&n.kind)) {
                continue;
            }
            if !node_role(tx, &n, me)?.view() {
                continue;
            }
            if let Some(root) = &subtree_drive {
                if n.drive_id != root.drive_id || !subtree_contains(tx, root.id, &n)? {
                    continue;
                }
            }
            found.push(n);
        }
        page(tx, found, me, "name", false, r.cursor, Some(count as u32))
    })
    .await
}

async fn shared_with_me(cx: Cx, r: SharedWithMe) -> Result<Page<NodeInfo>> {
    let me = cx.user()?;
    run(&cx, move |tx| {
        let mut roots = BTreeMap::<Id<Node>, NodeRow>::new();
        for share in tx.all(ShareRow::query().filter(ShareRow::USER_ID.eq(me)))? {
            let Ok((node, drive, _)) = live_node(tx, share.node_id, me, Role::View) else { continue };
            if drive.kind != "personal" || drive.owner_id == me {
                continue;
            }
            roots.insert(node.id, node);
        }
        let mut items: Vec<_> = roots.into_values().collect();
        sort_infos(&mut items, "name", false);
        let count = page_size(r.limit)?;
        if let Some(cursor) = r.cursor {
            let (_, id) = decode_cursor("name", false, Some(&cursor))?.ok_or_else(|| invalid("This list cursor is no longer valid."))?;
            let id: Id<Node> = id.parse().map_err(|_| invalid("This list cursor is no longer valid."))?;
            let Some(anchor) = items.iter().find(|node| node.id == id).cloned() else {
                return Err(invalid("This list cursor is no longer valid."));
            };
            items.retain(|node| after_cursor(node, &anchor, "name", false));
        }
        let next =
            (items.len() > count).then(|| encode_cursor("name", false, &cursor_value(&items[count - 1], "name"), items[count - 1].id));
        items.truncate(count);
        let items = items
            .iter()
            .map(|node| {
                let role = node_role(tx, node, me)?;
                node_info(tx, node, role, me)
            })
            .collect::<Result<_>>()?;
        Ok(Page { items, next })
    })
    .await
}

async fn recent(cx: Cx, r: ListRecent) -> Result<Page<NodeInfo>> {
    let me = cx.user()?;
    run(&cx, move |tx| {
        let mut rows = tx.all(RecentRow::query().filter(RecentRow::USER_ID.eq(me)))?;
        rows.sort_by(|a, b| b.opened_at.cmp(&a.opened_at).then(a.node_id.cmp(&b.node_id)));
        let count = page_size(r.limit)?;
        let start =
            r.cursor.as_deref().and_then(|c| unbase64(c)).and_then(|v| String::from_utf8(v).ok()).and_then(|s| s.parse::<Id<Node>>().ok());
        if r.cursor.is_some() && start.is_none() {
            return Err(Error::new("twodrive.invalid_cursor", "This list cursor is no longer valid."));
        }
        let mut items = vec![];
        let mut next = None;
        let mut after = start.is_none();
        for row in rows {
            if !after {
                after = start == Some(row.node_id);
                continue;
            }
            let Ok((node, _, role)) = live_node(tx, row.node_id, me, Role::View) else { continue };
            if items.len() == count {
                next = Some(base64(row.node_id.to_string().as_bytes()));
                break;
            }
            items.push(node_info(tx, &node, role, me)?);
        }
        Ok(Page { items, next })
    })
    .await
}

async fn starred(cx: Cx, r: ListStarred) -> Result<Page<NodeInfo>> {
    let me = cx.user()?;
    run(&cx, move |tx| {
        let mut rows = tx.all(StarRow::query().filter(StarRow::USER_ID.eq(me)))?;
        rows.sort_by(|a, b| b.created_at.cmp(&a.created_at).then(a.node_id.cmp(&b.node_id)));
        let count = page_size(r.limit)?;
        let start =
            r.cursor.as_deref().and_then(|c| unbase64(c)).and_then(|v| String::from_utf8(v).ok()).and_then(|s| s.parse::<Id<Node>>().ok());
        if r.cursor.is_some() && start.is_none() {
            return Err(Error::new("twodrive.invalid_cursor", "This list cursor is no longer valid."));
        }
        let mut items = vec![];
        let mut next = None;
        let mut after = start.is_none();
        for row in rows {
            if !after {
                after = start == Some(row.node_id);
                continue;
            }
            let Ok((node, _, role)) = live_node(tx, row.node_id, me, Role::View) else { continue };
            if items.len() == count {
                next = Some(base64(row.node_id.to_string().as_bytes()));
                break;
            }
            items.push(node_info(tx, &node, role, me)?);
        }
        Ok(Page { items, next })
    })
    .await
}

async fn star(cx: Cx, r: SetStar) -> Result<()> {
    let me = cx.user()?;
    run(&cx, move |tx| {
        live_node(tx, r.node_id, me, Role::View)?;
        if r.starred {
            if tx.get::<StarRow>(&(me, r.node_id))?.is_none() {
                tx.insert(&StarRow { user_id: me, node_id: r.node_id, created_at: tx.now() })?;
            }
        } else if tx.get::<StarRow>(&(me, r.node_id))?.is_some() {
            tx.delete::<StarRow>(&(me, r.node_id))?;
        }
        Ok(())
    })
    .await
}

async fn open(cx: Cx, r: RecordOpen) -> Result<()> {
    let me = cx.user()?;
    run(&cx, move |tx| {
        live_node(tx, r.node_id, me, Role::View)?;
        let at = tx.now();
        if tx.get::<RecentRow>(&(me, r.node_id))?.is_some() {
            tx.delete::<RecentRow>(&(me, r.node_id))?;
        }
        tx.insert(&RecentRow { user_id: me, node_id: r.node_id, opened_at: at })?;
        let mut rows = tx.all(RecentRow::query().filter(RecentRow::USER_ID.eq(me)))?;
        rows.sort_by(|a, b| a.opened_at.cmp(&b.opened_at).then(a.node_id.cmp(&b.node_id)));
        for row in rows.into_iter().rev().skip(200) {
            tx.delete::<RecentRow>(&(row.user_id, row.node_id))?;
        }
        Ok(())
    })
    .await
}

async fn trash_list(cx: Cx, r: ListTrash) -> Result<Page<NodeInfo>> {
    let me = cx.user()?;
    run(&cx, move |tx| {
        let nodes = match r.drive_id {
            Some(id) => {
                editable_drive(tx, id, me)?;
                tx.all(NodeRow::query().filter(NodeRow::DRIVE_ID.eq(id)))?
            }
            None => tx.all(NodeRow::query())?,
        };
        let mut roots = vec![];
        for n in nodes {
            if n.trashed_with == Some(n.id) && node_role(tx, &n, me)?.edit() {
                roots.push(n)
            }
        }
        roots.sort_by(|a, b| b.trashed_at.cmp(&a.trashed_at).then(a.id.cmp(&b.id)));
        let count = page_size(r.limit)?;
        let start =
            r.cursor.as_deref().and_then(|c| unbase64(c)).and_then(|v| String::from_utf8(v).ok()).and_then(|s| s.parse::<Id<Node>>().ok());
        if r.cursor.is_some() && start.is_none() {
            return Err(Error::new("twodrive.invalid_cursor", "This list cursor is no longer valid."));
        }
        let mut items = vec![];
        let mut next = None;
        let mut after = start.is_none();
        for n in roots {
            if !after {
                after = start == Some(n.id);
                continue;
            }
            if items.len() == count {
                next = Some(base64(n.id.to_string().as_bytes()));
                break;
            }
            let role = node_role(tx, &n, me)?;
            items.push(node_info(tx, &n, role, me)?);
        }
        Ok(Page { items, next })
    })
    .await
}

async fn mount_list(cx: Cx, r: ListMountNodes) -> Result<Page<NodeInfo>> {
    list(
        cx,
        ListNodes { parent_id: r.parent_id, drive_id: Some(r.drive_id), sort: None, descending: false, cursor: r.cursor, limit: r.limit },
    )
    .await
}
