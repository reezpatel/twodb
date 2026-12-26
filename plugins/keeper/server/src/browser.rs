//! Bounded idempotent Chrome batches, durable mappings and remote-change reconciliation.
use crate::{
    Cx, Keeper, Tx, error, invalid, not_found, now,
    tables::{BrowserBatchRow, BrowserChangeRow, BrowserReconcileRow, BrowserStateRow},
};
use keeper_api::*;
use keeper_core::{
    browser,
    checks::{Projection, browser_allowed},
};
use std::collections::{BTreeMap, BTreeSet};
use twodb_sdk::prelude::*;

pub fn register(r: &mut Registrar<Keeper>) {
    r.method(register_profile);
    r.method(save_roots);
    r.method(revoke_profile);
    r.method(sync);
    r.method(resolve_issue);
}

fn credential(cx: &Cx) -> String {
    match cx.caller() {
        Principal::ApiKey { key, .. } => key.to_string(),
        Principal::User(_) => "user".into(),
        _ => String::new(),
    }
}
fn owned_profile(tx: &Tx, id: Id<BrowserProfileRow>) -> Result<BrowserProfileRow> {
    let user = tx.user()?;
    let profile = tx.get::<BrowserProfileRow>(&id)?.filter(|p: &BrowserProfileRow| p.owner_id == user).ok_or_else(not_found)?;
    if profile.revoked_at.is_some() {
        return Err(error("keeper.profile_revoked", "This browser profile has been revoked."));
    }
    if !browser_allowed(&profile, tx.caller()) {
        return Err(error("keeper.profile_revoked", "This profile belongs to a different browser credential."));
    }
    Ok(profile)
}
async fn register_profile(cx: Cx, r: RegisterProfile) -> Result<BrowserProfileRow> {
    let user = cx.user()?;
    keeper_core::line(&r.name, 120, "The profile name")?;
    keeper_core::line(&r.installation_id, 200, "The installation id")?;
    let credential = credential(&cx);
    if credential.is_empty() || r.credential_id != credential {
        return Err(error("keeper.profile_revoked", "The profile credential must equal the authenticated device/API key id."));
    }
    let id = Id::derived("keeper.browser_profile", &format!("{user}/{credential}/{}", r.installation_id));
    cx.db()
        .tx(move |tx| {
            if let Some(old) = tx.get::<BrowserProfileRow>(&id)? {
                if old.owner_id != user
                    || old.installation_id != r.installation_id
                    || old.credential_id != r.credential_id
                    || old.name != r.name.trim()
                {
                    return Err(error("keeper.id_conflict", "This browser profile id belongs to a different installation."));
                }
                return Ok(old);
            }
            let row = BrowserProfileRow {
                id,
                owner_id: user,
                name: r.name.trim().into(),
                installation_id: r.installation_id,
                credential_id: r.credential_id,
                paired_at: now(),
                last_seen_at: None,
                revoked_at: None,
            };
            tx.insert(&row)?;
            tx.insert(&BrowserStateRow {
                profile_id: id,
                owner_id: user,
                revision: 0,
                generation: Id::<BrowserProfileRow>::new().to_string(),
                acknowledged_revision: 0,
                last_full_reconcile: None,
            })?;
            Ok(row)
        })
        .await
}
async fn save_roots(cx: Cx, r: SaveRoots) -> Result<BrowserSyncReply> {
    if r.roots.len() > 100 {
        return Err(error("keeper.limit", "Select at most 100 roots per browser profile."));
    }
    let generation = Id::<BrowserProfileRow>::new().to_string();
    cx.db()
        .tx(move |tx| {
            let profile = owned_profile(tx, r.profile)?;
            let user = profile.owner_id;
            let mut ids = BTreeSet::new();
            let mut paths = Vec::<String>::new();
            for root in &r.roots {
                keeper_core::line(&root.chrome_id, 256, "The Chrome root id")?;
                keeper_core::bounded(&root.path, 4096, "The root path")?;
                if !ids.insert(root.chrome_id.clone()) {
                    return Err(invalid("A Chrome root cannot be selected twice."));
                }
                let normalized = root
                    .path
                    .trim_matches('/')
                    .split('/')
                    .filter(|p| !p.is_empty())
                    .map(|p| p.to_lowercase())
                    .collect::<Vec<_>>()
                    .join("/");
                if paths.iter().any(|other| is_below(other, &normalized) || is_below(&normalized, other)) {
                    return Err(error("keeper.folder_cycle", "Selected Chrome roots must not contain one another."));
                }
                paths.push(normalized);
            }
            for root in r.roots {
                let folder_id = Id::derived("keeper.browser_root", &format!("{}/{}/{}", profile.id, root.chrome_id, root.path));
                let name = root.path.trim_matches('/').split('/').next_back().filter(|s| !s.is_empty()).unwrap_or("Chrome").to_string();
                if tx.get::<BookmarkFolderRow>(&folder_id)?.is_none() {
                    tx.insert(&BookmarkFolderRow {
                        id: folder_id,
                        owner_id: user,
                        parent_id: None,
                        name,
                        place: "a0".into(),
                        source: "chrome".into(),
                        created_at: now(),
                        archived: false,
                        previous_parent_id: None,
                        deletion_origin: "normal".into(),
                    })?;
                }
                let row = BrowserRootRow {
                    profile_id: profile.id,
                    root_chrome_id: root.chrome_id.clone(),
                    owner_id: user,
                    folder_id,
                    root_path: root.path,
                    enabled: root.enabled,
                };
                match tx.get::<BrowserRootRow>(&(profile.id, root.chrome_id.clone()))? {
                    Some(old) if old.owner_id == user && old.folder_id == folder_id => {
                        tx.edit(&(profile.id, root.chrome_id.clone()), |r: &mut BrowserRootRow| {
                            r.root_path = row.root_path.clone();
                            r.enabled = row.enabled;
                        })?;
                    }
                    Some(_) => {
                        return Err(error(
                            "keeper.id_conflict",
                            "A selected root changed its folder mapping; use a full reconciliation with a new installation.",
                        ));
                    }
                    None => tx.insert(&row)?,
                }
                if root.enabled && tx.get::<BrowserNodeRow>(&(profile.id, root.chrome_id.clone()))?.is_none() {
                    tx.insert(&BrowserNodeRow {
                        profile_id: profile.id,
                        chrome_id: root.chrome_id,
                        owner_id: user,
                        kind: "folder".into(),
                        row_id: folder_id.to_string(),
                        parent_chrome_id: None,
                        content_hash: String::new(),
                        position: 0,
                        present: true,
                        tombstoned_at: None,
                    })?;
                }
            }
            let state = BrowserStateRow {
                profile_id: profile.id,
                owner_id: user,
                revision: 0,
                generation: generation.clone(),
                acknowledged_revision: 0,
                last_full_reconcile: None,
            };
            tx.edit(&profile.id, |s: &mut BrowserStateRow| *s = state)?;
            let session = BrowserReconcileRow {
                profile_id: profile.id,
                owner_id: user,
                generation: generation.clone(),
                started_at: now(),
                complete_upload: false,
                exported: false,
                chunks: Json(BTreeMap::new()),
            };
            tx.insert(&session)?;
            tx.edit(&profile.id, |p: &mut BrowserProfileRow| p.last_seen_at = Some(now()))?;
            Ok(empty_reply(tx, profile.id, generation, true)?)
        })
        .await
}
fn is_below(parent: &str, child: &str) -> bool {
    !parent.is_empty() && child.starts_with(&format!("{parent}/"))
}
async fn revoke_profile(cx: Cx, r: RevokeProfile) -> Result<()> {
    cx.db()
        .tx(move |tx| {
            let profile = owned_profile(tx, r.profile)?;
            tx.edit(&profile.id, |p: &mut BrowserProfileRow| p.revoked_at = Some(now())).map(drop)
        })
        .await
}

async fn sync(cx: Cx, r: BrowserSync) -> Result<BrowserSyncReply> {
    keeper_core::line(&r.batch_id, 200, "The browser batch id")?;
    browser::batch(&r.changes)?;
    if r.after_revision < 0 {
        return Err(invalid("The browser cursor cannot be negative."));
    }
    let request_hash = browser::request_hash(&r.batch_id, r.after_revision, r.generation.as_deref(), r.activation, &r.changes)?;
    if let Some(received) = r.request_hash.as_deref()
        && received != request_hash
    {
        return Err(error("keeper.batch_conflict", "The batch was changed before it reached the hub. Retry the durable original request."));
    }
    let caller_credential = credential(&cx);
    cx.db()
        .tx(move |tx| {
            let profile = owned_profile(tx, r.profile)?;
            if profile.credential_id != caller_credential {
                return Err(error("keeper.profile_revoked", "The browser credential changed."));
            }
            let batch_id = Id::derived("keeper.browser_batch", &format!("{}/{}", profile.id, r.batch_id));
            if let Some(old) = tx.get::<BrowserBatchRow>(&batch_id)? {
                if old.request_hash != request_hash {
                    return Err(error("keeper.batch_conflict", "This batch id was already used for a different request."));
                }
                return Ok(old.reply.0);
            }
            let mut state = tx
                .get::<BrowserStateRow>(&profile.id)?
                .ok_or_else(|| error("keeper.cursor_reset", "Register this browser profile before syncing."))?;
            if r.after_revision > state.revision
                || (r.generation.is_none() && state.last_full_reconcile.is_some() && r.after_revision < state.acknowledged_revision)
            {
                return Err(error("keeper.cursor_reset", "The browser cursor is no longer available; send a full selected-root snapshot."));
            }
            let full = r.generation.is_some();
            if full && r.generation.as_deref() != Some(&state.generation) && r.after_revision != 0 {
                return Err(error("keeper.cursor_reset", "Start full reconciliation from revision zero with the current generation."));
            }
            if full {
                reconcile_batch(tx, &profile, &r)?;
            } else {
                if r.activation {
                    return Err(invalid("Only a full reconciliation can activate a generation."));
                }
                let mut accepted = Vec::new();
                let mut issues = Vec::new();
                let mut any_apply_failed = false;
                for index in dependency_order(&r.changes) {
                    let change = &r.changes[index];
                    match apply_local(tx, &profile, change) {
                        Ok(result) => accepted.push(result),
                        Err(e) if is_conflict(&e) => {
                            any_apply_failed = true;
                            accepted.push(BrowserOperationResult {
                                operation_id: change.operation_id.clone(),
                                state: if e.code == "keeper.conflict" { "conflict".into() } else { "rejected".into() },
                                chrome_id: change.chrome_id.clone().or_else(|| change.node.as_ref().map(|n| n.chrome_id.clone())),
                                keeper_row_id: None,
                                server_hash: None,
                                code: Some(e.code.to_string()),
                            });
                            let issue = BrowserIssueRow {
                                id: Id::derived("keeper.browser_issue", &format!("{}/{}/{}", profile.id, r.batch_id, change.operation_id)),
                                owner_id: profile.owner_id,
                                profile_id: profile.id,
                                kind: if e.code == "keeper.conflict" { "conflict".into() } else { "apply_failed".into() },
                                chrome_id: change.chrome_id.clone().or_else(|| change.node.as_ref().map(|n| n.chrome_id.clone())),
                                row_id: None,
                                operation_id: Some(change.operation_id.clone()),
                                code: e.code.to_string(),
                                details: e.message.chars().take(500).collect(),
                                state: "open".into(),
                                created_at: now(),
                                resolved_at: None,
                            };
                            if tx.get::<BrowserIssueRow>(&issue.id)?.is_none() {
                                tx.insert(&issue)?;
                            }
                            issues.push(issue);
                        }
                        Err(e) => return Err(e),
                    }
                }
                if !any_apply_failed {
                    state.acknowledged_revision = state.acknowledged_revision.max(r.after_revision.min(state.revision));
                }
                tx.edit(&profile.id, |s: &mut BrowserStateRow| *s = state.clone())?;
                let reply = remote_reply(tx, &profile, &state, r.after_revision, r.count, accepted, any_apply_failed, issues)?;
                tx.insert(&BrowserBatchRow {
                    id: batch_id,
                    profile_id: profile.id,
                    owner_id: profile.owner_id,
                    batch_id: r.batch_id.clone(),
                    request_hash,
                    reply: Json(reply.clone()),
                    created_at: now(),
                })?;
                return Ok(reply);
            }
            let accepted = r
                .changes
                .iter()
                .map(|change| BrowserOperationResult {
                    operation_id: change.operation_id.clone(),
                    state: "applied".into(),
                    chrome_id: change.chunk.as_ref().map(|c| c.root_chrome_id.clone()).or_else(|| change.chrome_id.clone()),
                    keeper_row_id: None,
                    server_hash: change.chunk.as_ref().map(|c| c.request_hash.clone()),
                    code: None,
                })
                .collect();
            state.revision = tx
                .first(
                    BrowserChangeRow::query().filter(BrowserChangeRow::PROFILE_ID.eq(profile.id)).order(BrowserChangeRow::REVISION.desc()),
                )?
                .map_or(0, |c| c.revision);
            tx.edit(&profile.id, |s: &mut BrowserStateRow| *s = state.clone())?;
            tx.edit(&profile.id, |p: &mut BrowserProfileRow| p.last_seen_at = Some(now()))?;
            let reconcile_required = tx.get::<BrowserReconcileRow>(&profile.id)?.is_some();
            let reply = BrowserSyncReply {
                profile: profile.id,
                generation: state.generation.clone(),
                accepted,
                changes: vec![],
                next_revision: Some(state.acknowledged_revision),
                head_revision: state.revision,
                reconcile_required,
                issues: tx.all(
                    BrowserIssueRow::query()
                        .filter(BrowserIssueRow::PROFILE_ID.eq(profile.id))
                        .filter(BrowserIssueRow::STATE.eq("open".to_string())),
                )?,
            };
            tx.insert(&BrowserBatchRow {
                id: batch_id,
                profile_id: profile.id,
                owner_id: profile.owner_id,
                batch_id: r.batch_id.clone(),
                request_hash,
                reply: Json(reply.clone()),
                created_at: now(),
            })?;
            Ok(reply)
        })
        .await
}

/// Persist each bounded upload before the next one. Only the final activation removes absence.
fn reconcile_batch(tx: &Tx, profile: &BrowserProfileRow, request: &BrowserSync) -> Result<()> {
    let mut session = tx
        .get::<BrowserReconcileRow>(&profile.id)?
        .ok_or_else(|| error("keeper.cursor_reset", "Select roots again to start a full reconciliation."))?;
    if session.generation != request.generation.as_deref().unwrap_or_default() {
        return Err(error("keeper.cursor_reset", "This reconciliation belongs to an older root selection."));
    }
    if session.exported || (session.complete_upload && !request.changes.is_empty()) {
        return Err(error(
            "keeper.cursor_reset",
            "This full snapshot is already complete; continue the reconciliation instead of replacing it.",
        ));
    }
    if request.activation {
        if !session.complete_upload {
            return Err(error("keeper.cursor_reset", "Finish uploading every selected-root snapshot before activating it."));
        }
        if !session.exported {
            let mut snapshot = Snapshot::default();
            for chunks in session.chunks.0.values() {
                for chunk in chunks {
                    for node in &chunk.nodes {
                        if snapshot.nodes.insert(node.chrome_id.clone(), node.clone()).is_some() {
                            return Err(invalid("A full snapshot contains a Chrome id twice."));
                        }
                    }
                }
            }
            validate_snapshot(
                tx,
                profile,
                &snapshot
                    .nodes
                    .values()
                    .cloned()
                    .map(|node| BrowserLocalChange {
                        operation_id: format!("snapshot:{}", node.chrome_id),
                        operation: "snapshot".into(),
                        node: Some(node),
                        chrome_id: None,
                        parent_chrome_id: None,
                        position: None,
                        base_hash: None,
                        descendants: vec![],
                        removal_manifest: None,
                        chunk: None,
                    })
                    .collect::<Vec<_>>(),
            )?;
            let changes: Vec<_> = snapshot
                .nodes
                .into_values()
                .map(|node| BrowserLocalChange {
                    operation_id: format!("snapshot:{}", node.chrome_id),
                    operation: "snapshot".into(),
                    node: Some(node),
                    chrome_id: None,
                    parent_chrome_id: None,
                    position: None,
                    base_hash: None,
                    descendants: vec![],
                    removal_manifest: None,
                    chunk: None,
                })
                .collect();
            for index in dependency_order(&changes) {
                apply_local(tx, profile, &changes[index])?;
            }
            reconcile_absent(
                tx,
                profile,
                &Snapshot {
                    nodes: changes.into_iter().filter_map(|c| c.node.map(|n| (n.chrome_id.clone(), n))).collect(),
                    removals: vec![],
                },
                false,
            )?;
            session.exported = true;
            tx.edit(&profile.id, |state: &mut BrowserStateRow| state.last_full_reconcile = Some(now()))?;
            tx.delete::<BrowserReconcileRow>(&profile.id)?;
            return Ok(());
        }
        tx.edit(&profile.id, |state: &mut BrowserStateRow| state.last_full_reconcile = Some(now()))?;
        tx.delete::<BrowserReconcileRow>(&profile.id)?;
        return Ok(());
    }
    for change in &request.changes {
        if change.operation != "snapshot" || change.node.is_some() || change.removal_manifest.is_some() {
            return Err(invalid("A resumable snapshot contains only typed chunk operations."));
        }
        let chunk = change.chunk.as_ref().ok_or_else(|| invalid("A snapshot chunk is missing."))?;
        if chunk.count as usize != chunk.nodes.len()
            || chunk.nodes.len() > 500
            || chunk.total == 0
            || chunk.total > 10_000
            || chunk.index >= chunk.total
            || chunk.r#final != (chunk.index + 1 == chunk.total)
        {
            return Err(invalid("The snapshot chunk boundaries are inconsistent."));
        }
        let roots =
            tx.all(BrowserRootRow::query().filter(BrowserRootRow::PROFILE_ID.eq(profile.id)).filter(BrowserRootRow::ENABLED.eq(true)))?;
        if !roots.iter().any(|root| root.root_chrome_id == chunk.root_chrome_id) {
            return Err(error("keeper.cursor_reset", "The snapshot contains an unselected root."));
        }
        for node in &chunk.nodes {
            browser::node_value(node)?;
            if !node.present {
                return Err(invalid("A complete snapshot cannot contain a tombstone."));
            }
        }
        let parts = session.chunks.0.entry(chunk.root_chrome_id.clone()).or_default();
        if parts.iter().any(|old| old.index == chunk.index && old != chunk) {
            return Err(error("keeper.batch_conflict", "This snapshot chunk was already used for different content."));
        }
        if !parts.iter().any(|old| old.index == chunk.index) {
            parts.push(chunk.clone());
            parts.sort_by_key(|part| part.index);
        }
    }
    let roots =
        tx.all(BrowserRootRow::query().filter(BrowserRootRow::PROFILE_ID.eq(profile.id)).filter(BrowserRootRow::ENABLED.eq(true)))?;
    session.complete_upload = roots.iter().all(|root| {
        let parts = session.chunks.0.get(&root.root_chrome_id).map(Vec::as_slice).unwrap_or(&[]);
        let Some(first) = parts.first() else { return root.root_chrome_id.is_empty() };
        first.total as usize == parts.len() && parts.iter().enumerate().all(|(index, part)| part.index as usize == index)
    });
    tx.edit(&profile.id, |row: &mut BrowserReconcileRow| *row = session)?;
    Ok(())
}

fn is_conflict(e: &Error) -> bool {
    matches!(
        &*e.code,
        "keeper.conflict"
            | "keeper.folder_cycle"
            | "keeper.mapping_missing"
            | "keeper.invalid"
            | "keeper.url_unsupported"
            | "keeper.board_archived"
    )
}

fn dependency_order(changes: &[BrowserLocalChange]) -> Vec<usize> {
    let rank = |c: &BrowserLocalChange| match (c.operation.as_str(), c.node.as_ref().map(|n| n.kind.as_str())) {
        ("create", Some("folder")) | ("snapshot", Some("folder")) => 0,
        ("create", _) | ("snapshot", _) => 1,
        ("update", _) => 2,
        ("move", _) => 3,
        ("restore", _) => 4,
        ("remove", _) => 5,
        _ => 6,
    };
    let mut all: Vec<_> = changes.iter().enumerate().map(|(i, c)| (rank(c), i)).collect();
    all.sort();
    all.into_iter().map(|(_, i)| i).collect()
}
#[derive(Default)]
struct Snapshot {
    nodes: BTreeMap<String, BrowserNodeValue>,
    removals: Vec<BrowserLocalChange>,
}
fn validate_snapshot(tx: &Tx, profile: &BrowserProfileRow, changes: &[BrowserLocalChange]) -> Result<Snapshot> {
    let roots =
        tx.all(BrowserRootRow::query().filter(BrowserRootRow::PROFILE_ID.eq(profile.id)).filter(BrowserRootRow::ENABLED.eq(true)))?;
    if roots.is_empty() {
        return Err(error("keeper.cursor_reset", "Select at least one enabled browser root before reconciliation."));
    }
    let root_ids: BTreeSet<_> = roots.iter().map(|r| r.root_chrome_id.clone()).collect();
    let mut snapshot = Snapshot::default();
    for change in changes {
        match change.operation.as_str() {
            "snapshot" => {
                let node = change.node.clone().ok_or_else(|| invalid("A snapshot operation needs its complete node value."))?;
                if snapshot.nodes.insert(node.chrome_id.clone(), node).is_some() {
                    return Err(invalid("A full snapshot contains a Chrome id twice."));
                }
            }
            "remove" => snapshot.removals.push(change.clone()),
            _ => {}
        }
    }
    for id in &root_ids {
        if !snapshot.nodes.contains_key(id) {
            return Err(error("keeper.cursor_reset", "The full snapshot does not contain every selected root."));
        }
    }
    for (id, node) in &snapshot.nodes {
        if root_ids.contains(id) {
            continue;
        }
        let mut at = node.parent_chrome_id.clone();
        let mut seen = BTreeSet::new();
        let mut inside = false;
        while let Some(parent) = at {
            if !seen.insert(parent.clone()) {
                return Err(error("keeper.folder_cycle", "The browser snapshot contains a parent cycle."));
            }
            if root_ids.contains(&parent) {
                inside = true;
                break;
            }
            at = snapshot.nodes.get(&parent).and_then(|n| n.parent_chrome_id.clone());
        }
        if !inside {
            return Err(error("keeper.cursor_reset", "The full snapshot contains a node outside every selected root."));
        }
    }
    Ok(snapshot)
}

fn apply_local(tx: &Tx, profile: &BrowserProfileRow, change: &BrowserLocalChange) -> Result<BrowserOperationResult> {
    match change.operation.as_str() {
        "snapshot" | "create" | "update" | "restore" => upsert_node(tx, profile, change),
        "move" => move_node(tx, profile, change),
        "remove" => remove_node(tx, profile, change),
        _ => Err(invalid("The browser operation is unsupported.")),
    }
}
fn mapping(tx: &Tx, profile: Id<BrowserProfileRow>, chrome_id: &str) -> Result<BrowserNodeRow> {
    tx.get::<BrowserNodeRow>(&(profile, chrome_id.to_string()))?
        .ok_or_else(|| error("keeper.mapping_missing", "This Chrome node has no Keeper mapping; reconcile first."))
}
fn parent_folder(tx: &Tx, profile: &BrowserProfileRow, chrome_id: Option<&str>) -> Result<Option<Id<BookmarkFolderRow>>> {
    let Some(chrome_id) = chrome_id else { return Ok(None) };
    let parent = mapping(tx, profile.id, chrome_id)?;
    if parent.kind != "folder" || !parent.present {
        return Err(error("keeper.mapping_missing", "The parent Chrome folder is not mapped and present."));
    }
    Ok(parent.row_id.parse().ok())
}
fn upsert_node(tx: &Tx, profile: &BrowserProfileRow, change: &BrowserLocalChange) -> Result<BrowserOperationResult> {
    let node = change.node.as_ref().ok_or_else(|| invalid("This browser operation needs a node value."))?;
    let hash = browser::node_hash(node)?;
    let existing = tx.get::<BrowserNodeRow>(&(profile.id, node.chrome_id.clone()))?;
    if let Some(old) = &existing
        && change.operation != "snapshot"
        && change.base_hash.as_deref().is_some_and(|base| base != old.content_hash)
    {
        return Err(error("keeper.conflict", "The Chrome mapping changed since this operation was made."));
    }
    let folder = parent_folder(tx, profile, node.parent_chrome_id.as_deref())?;
    // Seed the three-way baseline before row hooks run. The row_id is deterministic for a new
    // mapping, so it can be installed first and the whole operation still rolls back atomically.
    let user = profile.owner_id;
    let fresh_id = if existing.is_none() {
        if node.kind == "folder" {
            Id::<BookmarkFolderRow>::derived("keeper.chrome.folder", &format!("{}/{}/{}", profile.id, node.chrome_id, change.operation_id))
                .to_string()
        } else {
            Id::<BookmarkRow>::derived("keeper.chrome.bookmark", &format!("{}/{}/{}", profile.id, node.chrome_id, change.operation_id))
                .to_string()
        }
    } else {
        String::new()
    };
    let seeded = BrowserNodeRow {
        profile_id: profile.id,
        chrome_id: node.chrome_id.clone(),
        owner_id: user,
        kind: node.kind.clone(),
        row_id: existing.as_ref().map(|m| m.row_id.clone()).unwrap_or(fresh_id),
        parent_chrome_id: node.parent_chrome_id.clone(),
        content_hash: hash.clone(),
        position: node.position,
        present: node.present,
        tombstoned_at: (!node.present).then(now),
    };
    if existing.is_some() {
        // Existing mappings get the new baseline before the row hook runs, suppressing an echo.
        tx.edit(&(profile.id, node.chrome_id.clone()), |m: &mut BrowserNodeRow| m.content_hash = hash.clone())?;
    }
    // A new mapping is inserted only after its Keeper row exists (required by node checks).
    // Until then no mapping exists, so the create hook cannot emit a remote echo.
    let _ = seeded;
    let at = node.added_at.unwrap_or_else(now).max(1);
    let (row_id, kind) = if node.kind == "folder" {
        let id = existing
            .as_ref()
            .and_then(|m| m.row_id.parse().ok())
            .unwrap_or_else(|| Id::derived("keeper.chrome.folder", &format!("{}/{}/{}", profile.id, node.chrome_id, change.operation_id)));
        let old = tx.get::<BookmarkFolderRow>(&id)?;
        if let Some(old) = old {
            if old.owner_id != user {
                return Err(error("keeper.mapping_missing", "The mapped Keeper folder is unavailable."));
            }
            tx.edit(&id, |f: &mut BookmarkFolderRow| {
                f.name = node.title.clone();
                f.parent_id = folder;
                f.archived = !node.present;
                if node.present {
                    f.deletion_origin = "normal".into();
                    f.previous_parent_id = None;
                }
            })?;
        } else {
            tx.insert(&BookmarkFolderRow {
                id,
                owner_id: user,
                parent_id: folder,
                name: node.title.clone(),
                place: "a0".into(),
                source: "chrome".into(),
                created_at: at,
                archived: !node.present,
                previous_parent_id: None,
                deletion_origin: if node.present { "normal".into() } else { "chrome".into() },
            })?;
        }
        (id.to_string(), "folder")
    } else {
        let url = node.url.clone().ok_or_else(|| invalid("A browser bookmark needs a URL."))?;
        let id = existing.as_ref().and_then(|m| m.row_id.parse().ok()).unwrap_or_else(|| {
            Id::derived("keeper.chrome.bookmark", &format!("{}/{}/{}", profile.id, node.chrome_id, change.operation_id))
        });
        let old = tx.get::<BookmarkRow>(&id)?;
        if let Some(old) = old {
            if old.owner_id != user {
                return Err(error("keeper.mapping_missing", "The mapped Keeper bookmark is unavailable."));
            }
            tx.edit(&id, |b: &mut BookmarkRow| {
                b.url = url;
                b.title = node.title.clone();
                b.folder_id = folder;
                b.archived = !node.present;
                b.deletion_origin = if node.present { "normal".into() } else { "chrome".into() };
                if node.present {
                    b.previous_folder_id = None;
                }
            })?;
        } else {
            let p = Projection::pending();
            tx.insert(&BookmarkRow {
                id,
                owner_id: user,
                folder_id: folder,
                url,
                title: node.title.clone(),
                note: String::new(),
                place: "a0".into(),
                source: "chrome".into(),
                created_at: at,
                added_at: at,
                archived: !node.present,
                previous_folder_id: None,
                deletion_origin: if node.present { "normal".into() } else { "chrome".into() },
                resolved_title: p.resolved_title,
                resolved_description: p.resolved_description,
                site_name: p.site_name,
                fetch_state: p.fetch_state,
                fetched_at: p.fetched_at,
                has_favicon: p.has_favicon,
                has_image: p.has_image,
                health_state: p.health_state,
                health_at: p.health_at,
                final_url: p.final_url,
            })?;
        }
        (id.to_string(), "bookmark")
    };
    let mapping_row = BrowserNodeRow {
        profile_id: profile.id,
        chrome_id: node.chrome_id.clone(),
        owner_id: user,
        kind: kind.into(),
        row_id: row_id.clone(),
        parent_chrome_id: node.parent_chrome_id.clone(),
        content_hash: hash.clone(),
        position: node.position,
        present: node.present,
        tombstoned_at: (!node.present).then(now),
    };
    match existing {
        Some(_) => {
            tx.edit(&(profile.id, node.chrome_id.clone()), |m: &mut BrowserNodeRow| *m = mapping_row)?;
        }
        None => {
            tx.insert(&mapping_row)?;
        }
    }
    Ok(BrowserOperationResult {
        operation_id: change.operation_id.clone(),
        state: "applied".into(),
        chrome_id: Some(node.chrome_id.clone()),
        keeper_row_id: Some(row_id),
        server_hash: Some(hash),
        code: None,
    })
}
fn move_node(tx: &Tx, profile: &BrowserProfileRow, change: &BrowserLocalChange) -> Result<BrowserOperationResult> {
    let chrome_id = change
        .chrome_id
        .as_deref()
        .or_else(|| change.node.as_ref().map(|n| n.chrome_id.as_str()))
        .ok_or_else(|| invalid("A move needs a Chrome id."))?;
    let old = mapping(tx, profile.id, chrome_id)?;
    if change.base_hash.as_deref().is_some_and(|base| base != old.content_hash) {
        return Err(error("keeper.conflict", "The mapped node changed before this move."));
    }
    let parent = parent_folder(tx, profile, change.parent_chrome_id.as_deref().or(old.parent_chrome_id.as_deref()))?;
    match old.kind.as_str() {
        "folder" => {
            let id: Id<BookmarkFolderRow> = old.row_id.parse().map_err(|_| invalid("The folder mapping is invalid."))?;
            tx.edit(&id, |f: &mut BookmarkFolderRow| f.parent_id = parent)?;
        }
        _ => {
            let id: Id<BookmarkRow> = old.row_id.parse().map_err(|_| invalid("The bookmark mapping is invalid."))?;
            tx.edit(&id, |b: &mut BookmarkRow| b.folder_id = parent)?;
        }
    }
    let mut node = change.node.clone().unwrap_or(BrowserNodeValue {
        chrome_id: chrome_id.into(),
        kind: old.kind.clone(),
        parent_chrome_id: change.parent_chrome_id.clone().or(old.parent_chrome_id.clone()),
        title: String::new(),
        url: None,
        position: change.position.unwrap_or(old.position),
        added_at: None,
        present: true,
    });
    node.parent_chrome_id = change.parent_chrome_id.clone().or(old.parent_chrome_id.clone());
    node.position = change.position.unwrap_or(old.position);
    // Fill display content from Keeper when a compact move operation supplied none.
    if change.node.is_none() {
        if old.kind == "folder" {
            let id = old.row_id.parse().map_err(|_| invalid("The folder mapping is invalid."))?;
            let f = tx.get::<BookmarkFolderRow>(&id)?.ok_or_else(not_found)?;
            node.title = f.name;
        } else {
            let id = old.row_id.parse().map_err(|_| invalid("The bookmark mapping is invalid."))?;
            let b = tx.get::<BookmarkRow>(&id)?.ok_or_else(not_found)?;
            node.title = b.title;
            node.url = Some(b.url);
        }
    }
    let with_node =
        BrowserLocalChange { operation: "update".into(), node: Some(node), base_hash: Some(old.content_hash), ..change.clone() };
    upsert_node(tx, profile, &with_node)
}
fn remove_node(tx: &Tx, profile: &BrowserProfileRow, change: &BrowserLocalChange) -> Result<BrowserOperationResult> {
    let root = change
        .chrome_id
        .as_deref()
        .or_else(|| change.node.as_ref().map(|n| n.chrome_id.as_str()))
        .ok_or_else(|| invalid("A removal needs a Chrome id."))?;
    let first = mapping(tx, profile.id, root)?;
    if first.kind == "folder" {
        let actual = descendants(tx, profile.id, root)?;
        let supplied: BTreeSet<_> = change.descendants.iter().cloned().collect();
        let expected: BTreeSet<_> = actual.iter().cloned().collect();
        if supplied != expected {
            return Err(error("keeper.cursor_reset", "The folder removal manifest is incomplete; no subtree was removed."));
        }
    }
    let mut ids = vec![root.to_string()];
    ids.extend(change.descendants.clone());
    for id in &ids {
        let map = mapping(tx, profile.id, id)?;
        if map.kind == "folder" {
            let row: Id<BookmarkFolderRow> = map.row_id.parse().map_err(|_| invalid("The folder mapping is invalid."))?;
            tx.edit(&row, |f: &mut BookmarkFolderRow| {
                f.previous_parent_id = f.previous_parent_id.or(f.parent_id);
                f.archived = true;
                f.deletion_origin = "chrome".into();
            })?;
        } else {
            let row: Id<BookmarkRow> = map.row_id.parse().map_err(|_| invalid("The bookmark mapping is invalid."))?;
            tx.edit(&row, |b: &mut BookmarkRow| {
                b.previous_folder_id = b.previous_folder_id.or(b.folder_id);
                b.archived = true;
                b.deletion_origin = "chrome".into();
            })?;
        }
        tx.edit(&(profile.id, id.clone()), |m: &mut BrowserNodeRow| {
            m.present = false;
            m.tombstoned_at = Some(now());
        })?;
    }
    Ok(BrowserOperationResult {
        operation_id: change.operation_id.clone(),
        state: "applied".into(),
        chrome_id: Some(root.into()),
        keeper_row_id: Some(first.row_id),
        server_hash: None,
        code: None,
    })
}
fn descendants(tx: &Tx, profile: Id<BrowserProfileRow>, root: &str) -> Result<Vec<String>> {
    let all = tx.all(BrowserNodeRow::query().filter(BrowserNodeRow::PROFILE_ID.eq(profile)).filter(BrowserNodeRow::PRESENT.eq(true)))?;
    let mut found = BTreeSet::new();
    loop {
        let before = found.len();
        let children: Vec<_> = all
            .iter()
            .filter(|n| n.chrome_id != root && n.parent_chrome_id.as_deref().is_some_and(|p| p == root || found.contains(p)))
            .map(|n| n.chrome_id.clone())
            .collect();
        found.extend(children);
        if found.len() == before {
            break;
        }
    }
    Ok(found.into_iter().collect())
}
fn reconcile_absent(tx: &Tx, profile: &BrowserProfileRow, snapshot: &Snapshot, apply_failed: bool) -> Result<()> {
    if apply_failed {
        return Err(error("keeper.cursor_reset", "Resolve rejected operations before destructive full reconciliation."));
    }
    let roots =
        tx.all(BrowserRootRow::query().filter(BrowserRootRow::PROFILE_ID.eq(profile.id)).filter(BrowserRootRow::ENABLED.eq(true)))?;
    for root in roots {
        let mapped = mapping(tx, profile.id, &root.root_chrome_id)?;
        let all = descendants(tx, profile.id, &root.root_chrome_id)?;
        let absent: Vec<_> = all.into_iter().filter(|id| !snapshot.nodes.contains_key(id)).collect();
        if !absent.is_empty() {
            let change = BrowserLocalChange {
                operation_id: format!("reconcile:{}", root.root_chrome_id),
                operation: "remove".into(),
                node: None,
                chrome_id: Some(root.root_chrome_id),
                parent_chrome_id: None,
                position: None,
                base_hash: None,
                descendants: absent,
                removal_manifest: None,
                chunk: None,
            };
            // Reconciliation archives the complete absent descendants, never the selected root.
            for id in &change.descendants {
                let map = mapping(tx, profile.id, id)?;
                archive_mapping(tx, &map)?;
            }
            let _ = mapped;
        }
    }
    Ok(())
}
fn archive_mapping(tx: &Tx, map: &BrowserNodeRow) -> Result<()> {
    if map.kind == "folder" {
        let id = map.row_id.parse().map_err(|_| invalid("The folder mapping is invalid."))?;
        tx.edit(&id, |f: &mut BookmarkFolderRow| {
            f.archived = true;
            f.deletion_origin = "chrome".into();
        })?;
    } else {
        let id = map.row_id.parse().map_err(|_| invalid("The bookmark mapping is invalid."))?;
        tx.edit(&id, |b: &mut BookmarkRow| {
            b.archived = true;
            b.deletion_origin = "chrome".into();
        })?;
    }
    tx.edit(&(map.profile_id, map.chrome_id.clone()), |m: &mut BrowserNodeRow| {
        m.present = false;
        m.tombstoned_at = Some(now());
    })
    .map(drop)
}

fn empty_reply(tx: &Tx, profile: Id<BrowserProfileRow>, generation: String, reconcile: bool) -> Result<BrowserSyncReply> {
    let state = tx.get::<BrowserStateRow>(&profile)?.ok_or_else(not_found)?;
    Ok(BrowserSyncReply {
        profile,
        generation,
        accepted: vec![],
        changes: vec![],
        next_revision: Some(state.acknowledged_revision),
        head_revision: state.revision,
        reconcile_required: reconcile,
        issues: tx.all(
            BrowserIssueRow::query().filter(BrowserIssueRow::PROFILE_ID.eq(profile)).filter(BrowserIssueRow::STATE.eq("open".to_string())),
        )?,
    })
}
fn remote_reply(
    tx: &Tx,
    profile: &BrowserProfileRow,
    state: &BrowserStateRow,
    after: i64,
    count: u32,
    accepted: Vec<BrowserOperationResult>,
    failed: bool,
    mut issues: Vec<BrowserIssueRow>,
) -> Result<BrowserSyncReply> {
    let count = if count == 0 { 50 } else { count.min(browser::MAX_REMOTE_PAGE as u32) } as usize;
    let all = tx.all(
        BrowserChangeRow::query()
            .filter(BrowserChangeRow::PROFILE_ID.eq(profile.id))
            .filter(BrowserChangeRow::REVISION.gt(after))
            .order(BrowserChangeRow::REVISION.asc()),
    )?;
    let page: Vec<_> = all.into_iter().take(count).collect();
    let next_revision = page.last().map(|c| c.revision).or(Some(after));
    let changes = page.into_iter().map(|c| c.payload.0).collect();
    issues.extend(tx.all(
        BrowserIssueRow::query().filter(BrowserIssueRow::PROFILE_ID.eq(profile.id)).filter(BrowserIssueRow::STATE.eq("open".to_string())),
    )?);
    issues.sort_by_key(|i| i.id);
    issues.dedup_by_key(|i| i.id);
    Ok(BrowserSyncReply {
        profile: profile.id,
        generation: state.generation.clone(),
        accepted,
        changes,
        next_revision,
        head_revision: state.revision,
        reconcile_required: failed,
        issues,
    })
}

async fn resolve_issue(cx: Cx, r: ResolveBrowserIssue) -> Result<BrowserSyncReply> {
    keeper_core::one_of(&r.choice, &["keep_keeper", "keep_chrome", "keep_both", "retry", "dismiss"], "The issue resolution")?;
    cx.db()
        .tx(move |tx| {
            let user = tx.user()?;
            let issue = tx.get::<BrowserIssueRow>(&r.id)?.filter(|i: &BrowserIssueRow| i.owner_id == user).ok_or_else(not_found)?;
            let profile = owned_profile(tx, issue.profile_id)?;
            if issue.state != "open" {
                return empty_reply(tx, profile.id, tx.get::<BrowserStateRow>(&profile.id)?.ok_or_else(not_found)?.generation, false);
            }
            match r.choice.as_str() {
                "dismiss" => {
                    tx.edit(&issue.id, |i: &mut BrowserIssueRow| {
                        i.state = "dismissed".into();
                        i.resolved_at = Some(now());
                    })?;
                }
                "keep_keeper" => {
                    let Some(chrome_id) = issue.chrome_id.clone() else {
                        return Err(error("keeper.cursor_reset", "This issue has no retained Chrome mapping."));
                    };
                    let map = mapping(tx, profile.id, &chrome_id)?;
                    enqueue_keeper_node(tx, &map)?;
                    tx.edit(&issue.id, |i: &mut BrowserIssueRow| {
                        i.state = "resolved".into();
                        i.resolved_at = Some(now());
                    })?;
                }
                "keep_chrome" | "keep_both" => {
                    // The retained browser value is not stored in a URL-bearing issue. Never guess it:
                    // require a fresh selected-root snapshot instead of silently discarding either side.
                    tx.edit(&issue.id, |i: &mut BrowserIssueRow| {
                        i.state = "resolved".into();
                        i.resolved_at = Some(now());
                    })?;
                    return empty_reply(tx, profile.id, tx.get::<BrowserStateRow>(&profile.id)?.ok_or_else(not_found)?.generation, true);
                }
                "retry" => {
                    tx.edit(&issue.id, |i: &mut BrowserIssueRow| {
                        i.state = "resolved".into();
                        i.resolved_at = Some(now());
                    })?;
                    return empty_reply(tx, profile.id, tx.get::<BrowserStateRow>(&profile.id)?.ok_or_else(not_found)?.generation, true);
                }
                _ => unreachable!(),
            }
            let state = tx.get::<BrowserStateRow>(&profile.id)?.ok_or_else(not_found)?;
            remote_reply(tx, &profile, &state, state.acknowledged_revision, 50, vec![], false, vec![])
        })
        .await
}

fn enqueue_keeper_node(tx: &Tx, map: &BrowserNodeRow) -> Result<()> {
    let node = keeper_node(tx, map)?;
    let hash = browser::node_hash(&node)?;
    append_change(
        tx,
        map.profile_id,
        map.owner_id,
        &format!("keeper:{}", map.row_id),
        if node.present { "update" } else { "remove" },
        node,
        Some(map.row_id.clone()),
        hash,
    )?;
    Ok(())
}
fn keeper_node(tx: &Tx, map: &BrowserNodeRow) -> Result<BrowserNodeValue> {
    if map.kind == "folder" {
        let id = map.row_id.parse().map_err(|_| invalid("The folder mapping is invalid."))?;
        let f = tx.get::<BookmarkFolderRow>(&id)?.ok_or_else(not_found)?;
        Ok(BrowserNodeValue {
            chrome_id: map.chrome_id.clone(),
            kind: "folder".into(),
            parent_chrome_id: map.parent_chrome_id.clone(),
            title: f.name,
            url: None,
            position: map.position,
            added_at: Some(f.created_at),
            present: !f.archived && map.present,
        })
    } else {
        let id = map.row_id.parse().map_err(|_| invalid("The bookmark mapping is invalid."))?;
        let b = tx.get::<BookmarkRow>(&id)?.ok_or_else(not_found)?;
        Ok(BrowserNodeValue {
            chrome_id: map.chrome_id.clone(),
            kind: "bookmark".into(),
            parent_chrome_id: map.parent_chrome_id.clone(),
            title: b.title,
            url: Some(b.url),
            position: map.position,
            added_at: Some(b.added_at),
            present: !b.archived && map.present && b.deletion_origin != "chrome",
        })
    }
}
fn append_change(
    tx: &Tx,
    profile: Id<BrowserProfileRow>,
    owner: UserId,
    operation_id: &str,
    operation: &str,
    node: BrowserNodeValue,
    row_id: Option<String>,
    _hash: String,
) -> Result<()> {
    let mut state = tx
        .get::<BrowserStateRow>(&profile)?
        .ok_or_else(|| error("keeper.cursor_reset", "Register the browser profile before mirroring changes."))?;
    state.revision += 1;
    let change = BrowserRemoteChange {
        revision: state.revision,
        operation_id: operation_id.into(),
        operation: operation.into(),
        chrome_id: Some(node.chrome_id.clone()),
        parent_chrome_id: node.parent_chrome_id.clone(),
        position: Some(node.position),
        node: Some(node),
        keeper_row_id: row_id,
    };
    tx.insert(&BrowserChangeRow {
        profile_id: profile,
        revision_key: revision_key(state.revision),
        revision: state.revision,
        operation_id: operation_id.into(),
        operation: operation.into(),
        payload: Json(change),
        created_at: now(),
    })?;
    tx.edit(&profile, |s: &mut BrowserStateRow| *s = state)?;
    let _ = owner;
    Ok(())
}
fn revision_key(revision: i64) -> String {
    format!("{revision:020}")
}

/// Synced Keeper edits produce durable remote operations for every mapped browser profile.
pub fn bookmark_changed(tx: &Tx, new: &BookmarkRow, old: Option<&BookmarkRow>) -> Result<()> {
    let maps = tx.all(
        BrowserNodeRow::query()
            .filter(BrowserNodeRow::ROW_ID.eq(new.id.to_string()))
            .filter(BrowserNodeRow::KIND.eq("bookmark".to_string())),
    )?;
    for map in maps {
        if map.owner_id != new.owner_id {
            continue;
        }
        let node = keeper_node(tx, &map)?;
        let hash = browser::node_hash(&node)?;
        if old.is_some() && map.content_hash == hash {
            continue;
        }
        let operation = if !node.present {
            if new.deletion_origin == "chrome" { continue } else { "archive" }
        } else if old.is_none_or(|o| o.archived) {
            "create"
        } else if old.is_some_and(|o| o.folder_id != new.folder_id) {
            "move"
        } else {
            "update"
        };
        append_change(
            tx,
            map.profile_id,
            map.owner_id,
            &format!("keeper:{}:{}", new.id, now()),
            operation,
            node,
            Some(new.id.to_string()),
            hash.clone(),
        )?;
        tx.edit(&(map.profile_id, map.chrome_id.clone()), |m: &mut BrowserNodeRow| m.content_hash = hash)?;
    }
    Ok(())
}
