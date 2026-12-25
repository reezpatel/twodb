//! Members and spaces, and who may change them.
use crate::{Workspace, files::Inner};
use rusqlite::{Connection, OptionalExtension, Row, params, types::Type};
use std::{str::FromStr, time::SystemTime};
use twodb_contract::{
    Error, Id, Result, SpaceId, UserId, WorkspaceId,
    kernel::{MemberAdded, MemberRemoved, SpaceCreated, SpaceRenamed},
};

const LONGEST_NAME: usize = 100;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Info {
    pub id: WorkspaceId,
    pub name: String,
    pub owner: UserId,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Member {
    pub user: UserId,
    /// In milliseconds since 1970.
    pub joined: i64,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SpaceInfo {
    pub id: SpaceId,
    pub name: String,
}

pub(crate) fn good_name(name: &str) -> Result<String> {
    let name = name.trim();
    if name.is_empty() || name.chars().count() > LONGEST_NAME || name.chars().any(char::is_control) {
        return Err(Error::new("name_invalid", format!("A name needs 1 to {LONGEST_NAME} characters on one line.")));
    }
    Ok(name.to_string())
}

fn id<T>(r: &Row, column: usize) -> rusqlite::Result<Id<T>> {
    let text: String = r.get(column)?;
    Id::from_str(&text).map_err(|e| rusqlite::Error::FromSqlConversionFailure(column, Type::Text, Box::new(e)))
}

fn insert_member(all: &Inner, c: &Connection, w: WorkspaceId, user: UserId) -> Result<()> {
    let now = SystemTime::now().duration_since(SystemTime::UNIX_EPOCH).map_or(0, |d| d.as_millis() as i64);
    c.execute("INSERT INTO kernel__member(user, joined) VALUES(?1, ?2)", params![user.to_string(), now]).map_err(Error::internal)?;
    all.tell(c, w, &MemberAdded { user }, None)
}
fn insert_space(all: &Inner, c: &Connection, w: WorkspaceId, name: &str) -> Result<SpaceId> {
    let space = Id::new();
    c.execute("INSERT INTO kernel__space(id, name) VALUES(?1, ?2)", params![space.to_string(), name]).map_err(Error::internal)?;
    all.tell(c, w, &SpaceCreated { space }, None)?;
    Ok(space)
}

pub(crate) fn first_rows(all: &Inner, c: &Connection, workspace: WorkspaceId, name: &str, owner: UserId) -> Result<()> {
    let tx = c.unchecked_transaction().map_err(Error::internal)?;
    tx.execute("INSERT INTO kernel__workspace(id, name, owner) VALUES(?1, ?2, ?3)", params![workspace.to_string(), name, owner.to_string()])
        .map_err(Error::internal)?;
    insert_member(all, &tx, workspace, owner)?;
    insert_space(all, &tx, workspace, "General")?;
    tx.commit().map_err(Error::internal)
}

fn read_info(c: &Connection) -> Result<Info> {
    c.query_row("SELECT id, name, owner FROM kernel__workspace", [], |r| Ok(Info { id: id(r, 0)?, name: r.get(1)?, owner: id(r, 2)? }))
        .map_err(Error::internal)
}
pub(crate) fn is_member(c: &Connection, user: UserId) -> Result<bool> {
    c.query_row("SELECT EXISTS(SELECT 1 FROM kernel__member WHERE user = ?1)", [user.to_string()], |r| r.get(0)).map_err(Error::internal)
}
fn need_member(c: &Connection, user: UserId) -> Result<()> {
    if is_member(c, user)? { Ok(()) } else { Err(Error::new("member.not_found", "This user is not a member.")) }
}
pub(crate) fn need_owner(c: &Connection, user: UserId) -> Result<()> {
    if read_info(c)?.owner == user { Ok(()) } else { Err(Error::new("forbidden", "Only the owner of the workspace can do this.")) }
}
fn space_not_found() -> Error {
    Error::new("scope.space_not_found", "There is no such space.")
}
pub(crate) fn need_space(c: &Connection, space: SpaceId) -> Result<()> {
    let found = c.query_row("SELECT 1 FROM kernel__space WHERE id = ?1", [space.to_string()], |_| Ok(())).optional().map_err(Error::internal)?;
    found.ok_or_else(space_not_found)
}
/// Two spaces with the same name could not be told apart. `except` is the space being renamed.
fn need_free_name(c: &Connection, name: &str, except: Option<SpaceId>) -> Result<()> {
    let mut q = c.prepare_cached("SELECT id, name FROM kernel__space").map_err(Error::internal)?;
    let mut rows = q.query([]).map_err(Error::internal)?;
    // Compared here, because SQLite ignores case only for the letters A to Z.
    let wanted = name.to_lowercase();
    while let Some(r) = rows.next().map_err(Error::internal)? {
        let (space, other): (SpaceId, String) = (id(r, 0).map_err(Error::internal)?, r.get(1).map_err(Error::internal)?);
        if Some(space) != except && other.to_lowercase() == wanted {
            return Err(Error::new("space.name_taken", "There is already a space with this name."));
        }
    }
    Ok(())
}

/// `by` is the signed-in user who asks for the change.
impl Workspace {
    pub async fn info(&self) -> Result<Info> {
        self.transaction(read_info).await
    }

    pub async fn rename(&self, by: UserId, name: &str) -> Result<()> {
        let name = good_name(name)?;
        self.transaction(move |c| {
            need_owner(c, by)?;
            c.execute("UPDATE kernel__workspace SET name = ?1", [name]).map_err(Error::internal)?;
            Ok(())
        })
        .await
    }

    /// Makes another member the owner. The old owner stays a member.
    pub async fn hand_over(&self, by: UserId, to: UserId) -> Result<()> {
        self.transaction(move |c| {
            need_owner(c, by)?;
            need_member(c, to)?;
            c.execute("UPDATE kernel__workspace SET owner = ?1", [to.to_string()]).map_err(Error::internal)?;
            Ok(())
        })
        .await
    }

    pub async fn members(&self) -> Result<Vec<Member>> {
        self.transaction(|c| {
            let mut q = c.prepare_cached("SELECT user, joined FROM kernel__member ORDER BY joined, user").map_err(Error::internal)?;
            let rows = q.query_map([], |r| Ok(Member { user: id(r, 0)?, joined: r.get(1)? })).map_err(Error::internal)?;
            rows.collect::<rusqlite::Result<_>>().map_err(Error::internal)
        })
        .await
    }

    /// Every member may invite others. Nothing happens if the user is a member already.
    pub async fn add_member(&self, by: UserId, user: UserId) -> Result<()> {
        let w = self.clone();
        self.transaction(move |c| {
            need_member(c, by)?;
            if is_member(c, user)? { Ok(()) } else { insert_member(&w.all.0, c, w.id(), user) }
        })
        .await
    }

    /// The owner removes somebody, or a member leaves. What they made stays.
    pub async fn remove_member(&self, by: UserId, user: UserId) -> Result<()> {
        let w = self.clone();
        self.transaction(move |c| {
            if by != user {
                need_owner(c, by)?;
            }
            need_member(c, user)?;
            if read_info(c)?.owner == user {
                return Err(Error::new("owner_must_stay", "The owner must hand over the workspace first."));
            }
            c.execute("DELETE FROM kernel__member WHERE user = ?1", [user.to_string()]).map_err(Error::internal)?;
            c.execute("DELETE FROM _kernel_push WHERE user = ?1", [user.to_string()]).map_err(Error::internal)?;
            w.all.0.tell(c, w.id(), &MemberRemoved { user }, None)
        })
        .await
    }

    pub async fn spaces(&self) -> Result<Vec<SpaceInfo>> {
        self.transaction(|c| {
            let mut q = c.prepare_cached("SELECT id, name FROM kernel__space ORDER BY id").map_err(Error::internal)?;
            let rows = q.query_map([], |r| Ok(SpaceInfo { id: id(r, 0)?, name: r.get(1)? })).map_err(Error::internal)?;
            rows.collect::<rusqlite::Result<_>>().map_err(Error::internal)
        })
        .await
    }

    pub async fn create_space(&self, by: UserId, name: &str) -> Result<SpaceId> {
        let (w, name) = (self.clone(), good_name(name)?);
        self.transaction(move |c| {
            need_owner(c, by)?;
            need_free_name(c, &name, None)?;
            insert_space(&w.all.0, c, w.id(), &name)
        })
        .await
    }

    pub async fn rename_space(&self, by: UserId, space: SpaceId, name: &str) -> Result<()> {
        let (w, name) = (self.clone(), good_name(name)?);
        self.transaction(move |c| {
            need_owner(c, by)?;
            need_free_name(c, &name, Some(space))?;
            let changed = c.execute("UPDATE kernel__space SET name = ?2 WHERE id = ?1", params![space.to_string(), name]);
            if changed.map_err(Error::internal)? == 0 {
                return Err(space_not_found());
            }
            w.all.0.tell(c, w.id(), &SpaceRenamed { space }, None)
        })
        .await
    }

    /// Checks a call before it runs, and gives back the spaces that exist. If `need_all`, one that
    /// does not exist is an error. A user who is not a member gets the same answer as for a
    /// workspace that does not exist.
    pub async fn check(&self, user: Option<UserId>, spaces: &[SpaceId], need_all: bool) -> Result<Vec<SpaceId>> {
        if user.is_some_and(|u| self.all.is_disabled(u)) {
            return Err(crate::files::not_found());
        }
        let mut found = vec![];
        let spaces = spaces.to_vec();
        self.transaction(move |c| {
            if let Some(user) = user
                && !is_member(c, user)?
            {
                return Err(crate::files::not_found());
            }
            let mut q = c.prepare_cached("SELECT 1 FROM kernel__space WHERE id = ?1").map_err(Error::internal)?;
            for space in spaces {
                match q.query_row([space.to_string()], |_| Ok(())).optional().map_err(Error::internal)? {
                    Some(()) if !found.contains(&space) => found.push(space),
                    None if need_all => return Err(space_not_found()),
                    _ => {}
                }
            }
            Ok(found)
        })
        .await
    }
}
