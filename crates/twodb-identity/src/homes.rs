//! Workspaces of a user: joining, leaving, limits, and the default one.
//!
//! The truth about members is in the file of each workspace. A change goes there first, then `follow`
//! copies it. If the server stops in between, `catch_up` does it at the next start.
use crate::{
    Access, Account, Identity,
    db::{all, audit, id, one, run},
    invites::by_member,
    people::{active, need_super_admin},
};
use rusqlite::{Connection, params};
use twodb_contract::{Error, Result, UserId, WorkspaceId};
use twodb_workspace::Workspace;

const MOST_OWNED: i64 = 3;
const MOST_JOINED: i64 = 5;

/// A workspace the user is a member of.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Home {
    pub id: WorkspaceId,
    pub name: String,
    pub is_owner: bool,
    /// Opens first after signing in.
    pub is_default: bool,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct MemberInfo {
    pub user: UserId,
    pub name: String,
    /// In milliseconds since 1970.
    pub joined: i64,
    pub is_owner: bool,
    pub disabled: bool,
}

/// For the super admin, who sees no more than this.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct WorkspaceInfo {
    pub id: WorkspaceId,
    pub name: String,
    pub owner: UserId,
    pub members: usize,
}

fn count(c: &Connection, user: UserId) -> Result<(i64, i64)> {
    let q = "SELECT count(*), coalesce(sum(owner), 0) FROM member WHERE user = ?1";
    Ok(one(c, q, [user.to_string()], |r| Ok((r.get(0)?, r.get(1)?)))?.unwrap_or_default())
}
pub(crate) fn may_join(c: &Connection, user: UserId) -> Result<()> {
    if count(c, user)?.0 < MOST_JOINED {
        return Ok(());
    }
    Err(Error::new("limit.workspaces", format!("A user can be in at most {MOST_JOINED} workspaces.")))
}
fn may_own(c: &Connection, user: UserId) -> Result<()> {
    if count(c, user)?.1 < MOST_OWNED {
        return Ok(());
    }
    Err(Error::new("limit.owned_workspaces", format!("A user can own at most {MOST_OWNED} workspaces.")))
}

impl Identity {
    /// Copies the members of a workspace, and revokes the keys of those who are gone.
    async fn follow(&self, id: WorkspaceId) -> Result<()> {
        let (members, owner) = match self.0.workspaces.get(id) {
            Ok(w) => (w.members().await?, Some(w.info().await?.owner)),
            Err(e) if e.code == "workspace.not_found" => (vec![], None),
            Err(e) => return Err(e),
        };
        self.tx(move |c, now| {
            let w = id.to_string();
            run(c, "DELETE FROM member WHERE workspace = ?1", [&w])?;
            for m in members {
                let q = "INSERT INTO member(user, workspace, owner, joined) SELECT ?1, ?2, ?3, ?4 WHERE EXISTS(SELECT 1 FROM user WHERE id = ?1)";
                run(c, q, params![m.user.to_string(), w, Some(m.user) == owner, m.joined])?;
            }
            let gone = "UPDATE key SET revoked = ?2 WHERE workspace = ?1 AND revoked IS NULL AND user NOT IN (SELECT user FROM member WHERE workspace = ?1)";
            run(c, gone, (&w, now))?;
            if owner.is_none() {
                run(c, "DELETE FROM invite WHERE workspace = ?1", [&w])?;
            }
            Ok(())
        })
        .await
    }

    /// Everybody has a default workspace. If theirs is gone, another one takes its place, or a new one.
    pub(crate) async fn need_home(&self, user: UserId) -> Result<WorkspaceId> {
        let find = move |c: &Connection, _| {
            let u = user.to_string();
            let q = "SELECT m.workspace FROM member m JOIN user u ON u.id = m.user WHERE m.user = ?1 ORDER BY m.workspace = u.home DESC, m.joined, m.workspace LIMIT 1";
            let home: Option<WorkspaceId> = one(c, q, [&u], |r| id(r, 0))?;
            if let Some(home) = home {
                run(c, "UPDATE user SET home = ?2 WHERE id = ?1 AND home IS NOT ?2", (&u, home.to_string()))?;
            }
            Ok(home)
        };
        if let Some(home) = self.tx(find).await? {
            return Ok(home);
        }
        let name: String = self.tx(move |c, _| one(c, "SELECT name FROM user WHERE id = ?1", [user.to_string()], |r| r.get(0))).await?.unwrap_or_default();
        let w = self.0.workspaces.create(&format!("{name}'s workspace"), user).await?;
        self.follow(w.id()).await?;
        self.tx(find).await?.ok_or_else(|| Error::internal("the new workspace was lost"))
    }

    /// Finishes what the server was doing when it stopped.
    pub(crate) async fn catch_up(&self) -> Result<()> {
        let mut known: Vec<WorkspaceId> = self.tx(|c, _| all(c, "SELECT DISTINCT workspace FROM member", [], |r| id(r, 0))).await?;
        known.extend(self.0.workspaces.list());
        known.sort();
        known.dedup();
        for id in known {
            // One broken workspace must not keep the server from starting.
            if let Err(e) = self.follow(id).await {
                tracing::error!(workspace = %id, detail = e.detail, "cannot read the members: {e}");
            }
        }
        for user in self.tx(|c, _| all(c, "SELECT id FROM user WHERE home IS NULL OR NOT EXISTS(SELECT 1 FROM member WHERE user = user.id AND workspace = home)", [], |r| id(r, 0))).await? {
            self.need_home(user).await?;
        }
        Ok(())
    }

    /// Called with the turn for changes.
    pub(crate) async fn add(&self, by: UserId, user: UserId, w: &Workspace) -> Result<()> {
        w.add_member(by, user).await?;
        self.follow(w.id()).await
    }

    /// Those the user is a member of. To open one, the app needs a key for it.
    pub async fn homes(&self, account: &Account) -> Result<Vec<Home>> {
        let user = account.user;
        let found = self
            .tx(move |c, _| {
                active(c, user)?;
                let q = "SELECT m.workspace, m.owner, m.workspace IS u.home FROM member m JOIN user u ON u.id = m.user WHERE m.user = ?1 ORDER BY m.joined, m.workspace";
                all(c, q, [user.to_string()], |r| Ok((id(r, 0)?, r.get(1)?, r.get(2)?)))
            })
            .await?;
        let mut homes = vec![];
        for (id, is_owner, is_default) in found {
            homes.push(Home { id, name: self.name(id).await, is_owner, is_default });
        }
        Ok(homes)
    }
    /// Everybody in the workspace.
    pub async fn members(&self, by: &Access) -> Result<Vec<MemberInfo>> {
        let (user, workspace) = (by.user(), by.workspace());
        self.tx(move |c, _| {
            by_member(c, user, workspace)?;
            let q = "SELECT u.id, u.name, m.joined, m.owner, u.disabled FROM member m JOIN user u ON u.id = m.user WHERE m.workspace = ?1 ORDER BY m.joined, u.id";
            let read = |r: &rusqlite::Row| Ok(MemberInfo { user: id(r, 0)?, name: r.get(1)?, joined: r.get(2)?, is_owner: r.get(3)?, disabled: r.get(4)? });
            all(c, q, [workspace.to_string()], read)
        })
        .await
    }

    /// One broken file must not hide the other workspaces.
    async fn name(&self, id: WorkspaceId) -> String {
        let info = async { self.0.workspaces.get(id)?.info().await };
        info.await.map_or_else(
            |e| {
                tracing::error!(workspace = %id, detail = e.detail, "cannot read the name: {e}");
                "(cannot be opened)".into()
            },
            |i| i.name,
        )
    }
    pub async fn set_default(&self, account: &Account, workspace: WorkspaceId) -> Result<()> {
        let user = account.user;
        self.tx(move |c, _| {
            active(c, user)?;
            let q = "UPDATE user SET home = ?2 WHERE id = ?1 AND EXISTS(SELECT 1 FROM member WHERE user = ?1 AND workspace = ?2)";
            if run(c, q, (user.to_string(), workspace.to_string()))? == 0 { Err(not_found()) } else { Ok(()) }
        })
        .await
    }

    pub async fn create_workspace(&self, account: &Account, name: &str) -> Result<WorkspaceId> {
        let (user, name) = (account.user, name.to_string());
        self.change(|me| async move {
            me.tx(move |c, _| {
                active(c, user)?;
                may_join(c, user)?;
                may_own(c, user)
            })
            .await?;
            let w = me.0.workspaces.create(&name, user).await?;
            me.follow(w.id()).await?;
            me.tx(move |c, now| audit(c, now, Some(user), "workspace.created", w.id()).map(|_| w.id())).await
        })
        .await
    }

    /// With all its data and files, for all members. Only a backup brings it back. For the owner, unless
    /// it is their only one, and for super admins.
    pub async fn delete_workspace(&self, account: &Account, workspace: WorkspaceId) -> Result<()> {
        let by = account.clone();
        self.change(|me| async move {
            let user = by.user;
            let members: Vec<UserId> = me
                .tx(move |c, _| {
                    let w = workspace.to_string();
                    let owner = active(c, user).and_then(|_| one(c, "SELECT owner FROM member WHERE user = ?1 AND workspace = ?2", (user.to_string(), &w), |r| r.get::<_, bool>(0)))?;
                    if owner != Some(true) {
                        // Strangers are not told that it exists.
                        need_super_admin(c, &by).map_err(|e| if owner.is_none() { not_found() } else { e })?;
                    } else if count(c, user)?.0 == 1 {
                        return Err(Error::new("workspace.last", "This is your only workspace. Create or join another one first."));
                    }
                    all(c, "SELECT user FROM member WHERE workspace = ?1", [w], |r| id(r, 0))
                })
                .await?;
            me.0.workspaces.delete(workspace).await?;
            me.follow(workspace).await?;
            for m in members {
                me.need_home(m).await?;
            }
            me.tx(move |c, now| audit(c, now, Some(user), "workspace.deleted", workspace)).await
        })
        .await
    }

    /// The owner adds somebody who has an account, by id or email address. Everybody else needs an invite.
    pub async fn add_member(&self, by: &Access, who: &str) -> Result<UserId> {
        let (by, workspace, who) = (by.person()?, by.workspace(), who.trim().to_string());
        self.change(|me| async move {
            let user: UserId = me
                .tx(move |c, _| {
                    if !by_member(c, by, workspace)? {
                        return Err(Error::new("forbidden", "Only the owner of the workspace can do this."));
                    }
                    let q = "SELECT id FROM user WHERE (id = ?1 OR email = ?2) AND NOT disabled";
                    let user = one(c, q, (&who, who.to_lowercase()), |r| id(r, 0))?;
                    let user = user.ok_or_else(|| Error::new("user.not_found", "Nobody with an account here matches this. Send an invite link instead."))?;
                    let there = "SELECT 1 FROM member WHERE user = ?1 AND workspace = ?2";
                    if one(c, there, (user.to_string(), workspace.to_string()), |_| Ok(()))?.is_some() {
                        return Err(Error::new("member.exists", "This person is a member already."));
                    }
                    may_join(c, user)?;
                    Ok(user)
                })
                .await?;
            me.add(by, user, &me.0.workspaces.get(workspace)?).await?;
            me.tx(move |c, now| audit(c, now, Some(by), "member.added", format!("{user} {workspace}"))).await?;
            Ok(user)
        })
        .await
    }

    /// The owner removes somebody, or a member leaves. Their keys for this workspace stop working; what
    /// they made stays.
    pub async fn remove_member(&self, by: &Access, user: UserId) -> Result<()> {
        let (by, workspace) = (by.person()?, by.workspace());
        self.change(|me| async move {
            me.tx(move |c, _| active(c, by)).await?;
            me.0.workspaces.get(workspace)?.remove_member(by, user).await?;
            me.follow(workspace).await?;
            me.need_home(user).await?;
            me.tx(move |c, now| audit(c, now, Some(by), "member.removed", format!("{user} {workspace}"))).await
        })
        .await
    }

    /// The owner makes another member the owner.
    pub async fn hand_over(&self, by: &Access, to: UserId) -> Result<()> {
        let (by, workspace) = (by.person()?, by.workspace());
        self.change(|me| async move {
            me.tx(move |c, _| active(c, by)).await?;
            me.new_owner(by, by, workspace, to).await
        })
        .await
    }
    /// For super admins, if the owner is disabled. Otherwise only the owner decides.
    pub async fn replace_owner(&self, by: &Account, workspace: WorkspaceId, to: UserId) -> Result<()> {
        let by = by.clone();
        self.change(|me| async move {
            let user = by.user;
            let owner = me
                .tx(move |c, _| {
                    need_super_admin(c, &by)?;
                    let q = "SELECT u.id, u.disabled FROM member m JOIN user u ON u.id = m.user WHERE m.workspace = ?1 AND m.owner";
                    let (owner, disabled) = one(c, q, [workspace.to_string()], |r| Ok((id(r, 0)?, r.get::<_, bool>(1)?)))?.ok_or_else(not_found)?;
                    if disabled { Ok(owner) } else { Err(Error::new("forbidden", "Only possible while the owner's account is disabled.")) }
                })
                .await?;
            me.new_owner(user, owner, workspace, to).await
        })
        .await
    }
    async fn new_owner(&self, by: UserId, owner: UserId, workspace: WorkspaceId, to: UserId) -> Result<()> {
        if owner != to {
            self.tx(move |c, _| active(c, to).and_then(|_| may_own(c, to))).await?;
        }
        self.0.workspaces.get(workspace)?.hand_over(owner, to).await?;
        self.follow(workspace).await?;
        self.tx(move |c, now| audit(c, now, Some(by), "workspace.new_owner", format!("{to} {workspace}"))).await
    }

    /// All of the server, for super admins.
    pub async fn all_workspaces(&self, by: &Account) -> Result<Vec<WorkspaceInfo>> {
        let by = by.clone();
        let q = "SELECT workspace, max(CASE WHEN owner THEN user END), count(*) FROM member GROUP BY workspace ORDER BY workspace";
        let rows = self
            .tx(move |c, _| {
                need_super_admin(c, &by)?;
                all(c, q, [], |r| Ok((id(r, 0)?, id(r, 1)?, r.get::<_, i64>(2)? as usize)))
            })
            .await?;
        let mut found = vec![];
        for (id, owner, members) in rows {
            found.push(WorkspaceInfo { id, name: self.name(id).await, owner, members });
        }
        Ok(found)
    }
}

pub(crate) fn not_found() -> Error {
    Error::new("workspace.not_found", "There is no such workspace.")
}
