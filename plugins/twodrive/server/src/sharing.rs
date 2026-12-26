use crate::{Cx, TwoDrive, Tx, access::*, tables::*, util::*};
use sha2::{Digest, Sha256};
use std::collections::{BTreeMap, BTreeSet};
use twodb_sdk::prelude::*;
use twodrive_api::*;

pub fn register(r: &mut Registrar<TwoDrive>) {
    r.method(list_shares);
    r.method(effective);
    r.method(set_share);
    r.method(remove_share);
    r.method(list_links);
    r.method(create_link);
    r.method(revoke_link);
}

fn share_role(role: &str) -> ShareRole {
    if role == "edit" { ShareRole::Edit } else { ShareRole::View }
}

fn personal_target(tx: &Tx, id: Id<Node>, me: UserId, members: bool) -> Result<(NodeRow, DriveRow)> {
    let (node, drive, _) = live_node(tx, id, me, Role::Edit)?;
    if drive.kind == "mount" && members {
        return Err(unavailable());
    }
    if node.kind == "root" {
        return Err(invalid("Share a file or folder, not a drive root."));
    }
    Ok((node, drive))
}

async fn list_shares(cx: Cx, r: ListShares) -> Result<SharesInfo> {
    let me = cx.user()?;
    run(&cx, move |tx| {
        let (node, _) = personal_target(tx, r.node_id, me, true)?;
        let members: BTreeMap<_, _> = tx.members()?.into_iter().map(|m| (m.user, m.name)).collect();
        let mut rows = tx.all(ShareRow::query().filter(ShareRow::NODE_ID.eq(node.id)))?;
        rows.sort_by_key(|s| (s.user_id, s.node_id));
        let direct = rows
            .into_iter()
            .map(|s| {
                Ok(ShareInfo {
                    node_id: s.node_id,
                    user_id: s.user_id,
                    user_name: members.get(&s.user_id).cloned().unwrap_or_default(),
                    role: share_role(&s.role),
                    inherited: false,
                    source_node_id: Some(s.node_id),
                    created_at: s.created_at,
                })
            })
            .collect::<Result<Vec<_>>>()?;
        let inherited =
            inherited_grants(tx, &node)?.into_iter().filter(|(_, (_, source))| *source == "ancestor").map(|(user_id, (role, source))| {
                let source_node_id = if source == "ancestor" { node.parent_id } else { Some(node.id) };
                ShareInfo {
                    node_id: node.id,
                    user_id,
                    user_name: members.get(&user_id).cloned().unwrap_or_default(),
                    role: if role == Role::Edit { ShareRole::Edit } else { ShareRole::View },
                    inherited: true,
                    source_node_id,
                    created_at: node.created_at,
                }
            });
        let mut items = direct;
        items.extend(inherited);
        Ok(SharesInfo { items, can_manage: true })
    })
    .await
}

fn inherited_grants(tx: &Tx, node: &NodeRow) -> Result<BTreeMap<UserId, (Role, &'static str)>> {
    let mut out = BTreeMap::new();
    let mut current = Some(node.clone());
    for _ in 0..=MAX_DEPTH {
        let Some(n) = current else { break };
        for share in tx.all(ShareRow::query().filter(ShareRow::NODE_ID.eq(n.id)))? {
            let role = if share.role == "edit" { Role::Edit } else { Role::View };
            let source = if n.id == node.id { "self" } else { "ancestor" };
            out.entry(share.user_id)
                .and_modify(|(old, where_from): &mut (Role, &'static str)| {
                    if role.rank() > old.rank() {
                        *old = role;
                        *where_from = source;
                    }
                })
                .or_insert((role, source));
        }
        current = match n.parent_id {
            Some(id) => tx.get::<NodeRow>(&id)?,
            None => None,
        };
    }
    Ok(out)
}

async fn effective(cx: Cx, r: ListEffectiveAccess) -> Result<EffectiveAccessInfo> {
    let me = cx.user()?;
    run(&cx, move |tx| {
        let (node, drive) = personal_target(tx, r.node_id, me, true)?;
        let mut entries = BTreeMap::<UserId, EffectiveShare>::new();
        for member in tx.members()? {
            let role = drive_role(tx, &drive, member.user, true);
            if role.view() {
                entries.insert(
                    member.user,
                    EffectiveShare { node_id: node.id, user_id: member.user, role: role.info(), source: "drive".into() },
                );
            }
        }
        for (user, (role, source)) in inherited_grants(tx, &node)? {
            if !tx.is_member(user)? {
                continue;
            }
            let candidate = EffectiveShare { node_id: node.id, user_id: user, role: role.info(), source: source.into() };
            entries
                .entry(user)
                .and_modify(|old| {
                    if candidate.role_rank() > role_rank(&old.role) {
                        *old = candidate.clone();
                    }
                })
                .or_insert(candidate);
        }
        Ok(EffectiveAccessInfo { node_id: node.id, entries: entries.into_values().collect() })
    })
    .await
}

fn role_rank(role: &AccessRole) -> u8 {
    match role {
        AccessRole::View => 1,
        AccessRole::Edit => 2,
        AccessRole::Manage => 3,
    }
}
trait Rank {
    fn role_rank(&self) -> u8;
}
impl Rank for EffectiveShare {
    fn role_rank(&self) -> u8 {
        role_rank(&self.role)
    }
}

async fn set_share(cx: Cx, r: SetShare) -> Result<ShareInfo> {
    let me = cx.user()?;
    run(&cx, move |tx| {
        let (node, drive) = personal_target(tx, r.node_id, me, true)?;
        if !tx.is_member(r.user_id)? {
            return Err(invalid("Shares can only go to current workspace members."));
        }
        let base = drive_role(tx, &drive, r.user_id, true);
        if base.edit() {
            return Err(invalid("This member already has broader access through the drive."));
        }
        let role = match r.role {
            ShareRole::View => "view",
            ShareRole::Edit => "edit",
        }
        .to_string();
        let at = tx.now();
        if tx.get::<ShareRow>(&(node.id, r.user_id))?.is_some() {
            tx.edit::<ShareRow>(&(node.id, r.user_id), |s| {
                s.role = role.clone();
                s.created_by = me;
                s.created_at = at;
            })?;
        } else {
            tx.insert(&ShareRow { node_id: node.id, user_id: r.user_id, role: role.clone(), created_by: me, created_at: at })?;
        }
        let name = tx.members()?.into_iter().find(|m| m.user == r.user_id).map(|m| m.name).unwrap_or_default();
        Ok(ShareInfo {
            node_id: node.id,
            user_id: r.user_id,
            user_name: name,
            role: share_role(&role),
            inherited: false,
            source_node_id: Some(node.id),
            created_at: at,
        })
    })
    .await
}

async fn remove_share(cx: Cx, r: RemoveShare) -> Result<()> {
    let me = cx.user()?;
    run(&cx, move |tx| {
        let (node, _) = personal_target(tx, r.node_id, me, true)?;
        if tx.get::<ShareRow>(&(node.id, r.user_id))?.is_some() {
            tx.delete::<ShareRow>(&(node.id, r.user_id))?;
        }
        Ok(())
    })
    .await
}

fn public_info(tx: &Tx, row: PublicLinkRow) -> PublicLinkInfo {
    PublicLinkInfo {
        id: row.id,
        node_id: row.node_id,
        created_by: row.created_by,
        creator_name: tx
            .members()
            .ok()
            .and_then(|members| members.into_iter().find(|member| member.user == row.created_by).map(|member| member.name))
            .unwrap_or_default(),
        created_at: row.created_at,
        expires_at: row.expires_at,
        revoked_at: row.revoked_at,
    }
}

async fn list_links(cx: Cx, r: ListPublicLinks) -> Result<Vec<PublicLinkInfo>> {
    let me = cx.user()?;
    run(&cx, move |tx| {
        let (node, _) = personal_target(tx, r.node_id, me, false)?;
        let mut links = tx.all(PublicLinkRow::query().filter(PublicLinkRow::NODE_ID.eq(node.id)))?;
        links.sort_by_key(|l| l.id);
        Ok(links.into_iter().map(|link| public_info(tx, link)).collect())
    })
    .await
}

async fn create_link(cx: Cx, r: CreatePublicLink) -> Result<CreatedPublicLink> {
    let me = cx.user()?;
    let mut token = [0u8; 32];
    getrandom::fill(&mut token).map_err(Error::internal)?;
    let token = base64(&token);
    let token_hash = Sha256::digest(token.as_bytes()).to_vec();
    run(&cx, move |tx| {
        let (node, drive) = personal_target(tx, r.node_id, me, false)?;
        let at = tx.now();
        if let Some(expiry) = r.expires_at {
            if expiry <= at || expiry > at + MAX_PUBLIC_LIFETIME {
                return Err(invalid("A public link expiry must be in the future and at most 90 days away."));
            }
        }
        let row = PublicLinkRow {
            id: Id::new(),
            token_hash,
            node_id: node.id,
            drive_id: drive.id,
            created_by: me,
            created_at: at,
            expires_at: r.expires_at,
            revoked_at: None,
        };
        tx.insert(&row)?;
        Ok(CreatedPublicLink {
            link: public_info(tx, row.clone()),
            token: token.clone(),
            url: format!("/twodrive/public/{}#w={}&l={}&k={}", row.id, tx.workspace_id(), row.id, token),
        })
    })
    .await
}

async fn revoke_link(cx: Cx, r: RevokePublicLink) -> Result<()> {
    let me = cx.user()?;
    run(&cx, move |tx| {
        let link = tx.get::<PublicLinkRow>(&r.link_id)?.ok_or_else(not_found)?;
        let (node, _) = personal_target(tx, link.node_id, me, false)?;
        if link.drive_id != node.drive_id {
            return Err(not_found());
        }
        if link.revoked_at.is_none() {
            tx.edit::<PublicLinkRow>(&link.id, |l| l.revoked_at = Some(tx.now()))?;
        }
        Ok(())
    })
    .await
}

/// Coordination seam for the future public HTTP resolver. This function accepts no authenticated user,
/// returns no creator/member identity, and requires the link's origin drive to remain current.
#[allow(dead_code)] // called by the parent public-HTTP integration, deliberately not an RPC here
pub fn resolve_public_token(tx: &Tx, raw_token: &str) -> Result<NodeRow> {
    let hash = Sha256::digest(raw_token.as_bytes()).to_vec();
    let links = tx.all(PublicLinkRow::query())?;
    let link = links.into_iter().find(|l| l.token_hash == hash && l.revoked_at.is_none()).ok_or_else(not_found)?;
    let at = tx.now();
    if link.expires_at.is_some_and(|e| e <= at) {
        return Err(not_found());
    }
    let node = tx.get::<NodeRow>(&link.node_id)?.ok_or_else(not_found)?;
    if node.drive_id != link.drive_id || node.trashed_with.is_some() || node.state != "ready" {
        return Err(not_found());
    }
    let drive = tx.get::<DriveRow>(&link.drive_id)?.ok_or_else(not_found)?;
    if drive.state != "active" || drive.kind == "mount" {
        return Err(not_found());
    }
    Ok(node)
}

/// Returns only live ready descendants of a public target. Public access never inherits the creator's
/// personal/shared/member role and cannot see stars, recents, member grants or pending uploads.
#[allow(dead_code)] // called by the parent public-HTTP integration
pub fn public_subtree(tx: &Tx, root: &NodeRow) -> Result<Vec<NodeRow>> {
    let all = descendants(tx, root.id, true)?;
    let ids: BTreeSet<_> = all.iter().filter(|n| n.trashed_with.is_none() && n.state == "ready").map(|n| n.id).collect();
    Ok(all
        .into_iter()
        .filter(|n| n.trashed_with.is_none() && n.state == "ready" && (n.id == root.id || n.parent_id.is_some_and(|p| ids.contains(&p))))
        .collect())
}
