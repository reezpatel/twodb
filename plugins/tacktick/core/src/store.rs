//! Where rows come from: the database of the server, or the copy on a device. So both give the same answers.
use tacktick_api::*;
use twodb_contract::{Id, Query, Result, Row, SpaceId, Synced, UserId};

/// Somebody in the workspace.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Member {
    pub user: UserId,
    pub name: String,
}

/// A table of the contract, with its rules.
pub trait Table: Synced<Contract = Contract> {
    /// Whether the user may make this change. A new row has no `old`, a deleted one no `new`. New and changed rows are in the
    /// table already, a deleted one still is.
    fn check(s: &impl Rows, old: Option<&Self>, new: Option<&Self>) -> Result<()>;
}

/// All of it belongs to the same moment. `all` and `count` look only into the selected spaces, `get` into all.
pub trait Rows {
    /// Then something may still wait for the server: `closed_at`, the number, activity and notices. And rows may still name a
    /// label, type or ticket that was deleted here. They are hidden, not changed, as that could overwrite what somebody else did.
    const ON_DEVICE: bool;
    fn user(&self) -> Result<UserId>;
    /// It is a script or an agent, not the person.
    fn automatic(&self) -> bool;
    /// Those who joined first at the top.
    fn members(&self) -> Result<Vec<Member>>;
    fn is_member(&self, user: UserId) -> Result<bool>;
    fn get<R: Table>(&self, key: &R::Key) -> Result<Option<R>>;
    fn all<R: Table>(&self, q: Query<R>) -> Result<Vec<R>>;
    fn first<R: Table>(&self, q: Query<R>) -> Result<Option<R>> {
        Ok(self.all(q.limit(1))?.pop())
    }
    fn count<R: Table>(&self, q: Query<R>) -> Result<u64>;
    fn spaces_of<R: Table>(&self, key: &R::Key) -> Result<Vec<SpaceId>>;
    /// The ticket that had this name, such as `TT-42`, before it went to another board.
    fn old_name(&self, name: &str) -> Result<Option<Id<TicketRow>>>;
}

/// An open transaction. If it ends with an error, nothing is saved.
pub trait Changes: Rows {
    /// In the selected spaces, if the table has spaces.
    fn insert<R: Table>(&self, row: &R) -> Result<()>;
    /// The row as it is afterwards.
    fn edit<R: Table>(&self, key: &R::Key, f: impl FnOnce(&mut R)) -> Result<R>;
    fn delete<R: Table>(&self, key: &R::Key) -> Result<()>;
    fn set_spaces<R: Table>(&self, key: &R::Key, spaces: &[SpaceId]) -> Result<()>;
}

/// Takes the row away. If it is gone already, that is fine.
pub(crate) fn take_away<R: Table>(s: &impl Changes, key: R::Key) -> Result<()> {
    if s.get::<R>(&key)?.is_some() { s.delete::<R>(&key) } else { Ok(()) }
}
/// Adds the row, or changes the one with this id.
pub(crate) fn save<R: Table>(s: &impl Changes, row: R) -> Result<()> {
    match s.get::<R>(&Row::key(&row))? {
        Some(_) => s.edit(&row.key(), |r: &mut R| *r = row).map(drop),
        None => s.insert(&row),
    }
}
