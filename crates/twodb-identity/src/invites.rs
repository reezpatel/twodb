//! Invites: they make somebody a member, and let them create an account.
use crate::{
    Access, Identity,
    db::{DAY, all, audit, id, one, run},
    homes::may_join,
    people::active,
    secret,
};
use rusqlite::{Connection, params};
use std::time::Duration;
use twodb_contract::{Error, Id, Result, UserId, WorkspaceId};

const USUAL: i64 = 7 * DAY;
const LONGEST: i64 = 30 * DAY;

#[derive(Debug)]
pub enum Invite {}
pub type InviteId = Id<Invite>;

#[derive(Debug, Clone)]
pub struct NewInvite {
    pub id: InviteId,
    /// Shown once; only its hash is kept.
    pub code: String,
    /// In milliseconds since 1970.
    pub expires: i64,
}
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct InviteInfo {
    pub id: InviteId,
    pub by: UserId,
    pub expires: i64,
}
/// What somebody sees before accepting.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct InvitePreview {
    pub workspace: String,
    pub by: String,
}

/// The workspace, and who made the invite.
pub(crate) fn usable(c: &Connection, now: i64, hash: &[u8]) -> Result<(WorkspaceId, UserId)> {
    // It ends with the access of the one who made it.
    let q = "SELECT i.workspace, i.by FROM invite i JOIN member m ON m.workspace = i.workspace AND m.user = i.by JOIN user u ON u.id = i.by
             WHERE i.hash = ?1 AND i.used_by IS NULL AND i.expires > ?2 AND NOT u.disabled";
    let found = one(c, q, params![hash, now], |r| Ok((id(r, 0)?, id(r, 1)?)))?;
    found.ok_or_else(|| Error::new("invite.invalid", "This invite does not exist, was used already, or has ended."))
}

impl Identity {
    /// Every member can invite. It works once, and ends after 7 days or `valid`, at most 30 days.
    pub async fn invite(&self, by: &Access, valid: Option<Duration>) -> Result<NewInvite> {
        let (user, workspace) = (by.person()?, by.workspace());
        let valid = valid.map_or(USUAL, |v| v.as_millis().min(LONGEST as u128) as i64);
        self.tx(move |c, now| {
            by_member(c, user, workspace)?;
            let new = NewInvite { id: Id::new(), code: secret::code(), expires: now + valid };
            let q = "INSERT INTO invite(id, hash, workspace, by, created, expires) VALUES(?1, ?2, ?3, ?4, ?5, ?6)";
            run(c, q, params![new.id.to_string(), secret::code_hash(&new.code), workspace.to_string(), user.to_string(), now, new.expires])?;
            audit(c, now, Some(user), "invite.created", new.id)?;
            Ok(new)
        })
        .await
    }
    /// Those of the workspace that can still be used.
    pub async fn invites(&self, by: &Access) -> Result<Vec<InviteInfo>> {
        let (user, workspace) = (by.person()?, by.workspace());
        self.tx(move |c, now| {
            by_member(c, user, workspace)?;
            let q = "SELECT id, by, expires FROM invite WHERE workspace = ?1 AND used_by IS NULL AND expires > ?2 ORDER BY id";
            all(c, q, params![workspace.to_string(), now], |r| Ok(InviteInfo { id: id(r, 0)?, by: id(r, 1)?, expires: r.get(2)? }))
        })
        .await
    }
    /// For whoever made it, and the owner.
    pub async fn withdraw_invite(&self, by: &Access, invite: InviteId) -> Result<()> {
        let (user, workspace) = (by.person()?, by.workspace());
        self.tx(move |c, now| {
            let owner = by_member(c, user, workspace)?;
            let q = "DELETE FROM invite WHERE id = ?1 AND workspace = ?2 AND used_by IS NULL AND (by = ?3 OR ?4)";
            if run(c, q, params![invite.to_string(), workspace.to_string(), user.to_string(), owner])? == 0 {
                return Err(Error::new("invite.not_found", "There is no such invite of yours."));
            }
            audit(c, now, Some(user), "invite.withdrawn", invite)
        })
        .await
    }
    pub async fn preview_invite(&self, code: &str) -> Result<InvitePreview> {
        let hash = secret::code_hash(code);
        let (workspace, by) = self
            .tx(move |c, now| {
                let (w, by) = usable(c, now, &hash)?;
                Ok((w, active(c, by)?.name))
            })
            .await?;
        Ok(InvitePreview { workspace: self.0.workspaces.get(workspace)?.info().await?.name, by })
    }

    /// Called with the turn for changes. Does nothing for somebody who is a member already.
    pub(crate) async fn join(&self, user: UserId, hash: Vec<u8>) -> Result<WorkspaceId> {
        let (workspace, by, member) = self
            .tx(move |c, now| {
                let (w, by) = usable(c, now, &hash)?;
                let member = by_member(c, user, w).is_ok();
                if !member {
                    may_join(c, user)?;
                    // Used first: if the server stops now, it is lost, but never works twice.
                    run(c, "UPDATE invite SET used_by = ?2 WHERE hash = ?1", params![hash, user.to_string()])?;
                    audit(c, now, Some(user), "invite.used", w)?;
                }
                Ok((w, by, member))
            })
            .await?;
        if !member {
            self.add(by, user, &self.0.workspaces.get(workspace)?).await?;
        }
        Ok(workspace)
    }
}

/// Whether the user is the owner.
pub(crate) fn by_member(c: &Connection, user: UserId, workspace: WorkspaceId) -> Result<bool> {
    active(c, user)?;
    let q = "SELECT owner FROM member WHERE user = ?1 AND workspace = ?2";
    one(c, q, (user.to_string(), workspace.to_string()), |r| r.get(0))?.ok_or_else(crate::homes::not_found)
}
