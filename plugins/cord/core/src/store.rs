//! Where rows come from: the database of the server, or the copy on a device. So both give the same answers.
use cord_api::*;
use twodb_contract::{Id, Query, Result, Row, Synced, UserId};

/// A table of the contract, with its rules.
pub trait Table: Synced<Contract = Contract> {
    /// Whether the user may make this change. A new row has no `old`, a deleted one no `new`. New and changed rows are in the
    /// table already, a deleted one still is. If both are the same, the user wants to send the file of the row.
    fn check(s: &impl Rows, old: Option<&Self>, new: Option<&Self>) -> Result<()>;
}

/// What the user may see. All of it belongs to the same moment.
pub trait Rows {
    fn user(&self) -> Result<UserId>;
    /// Whether this is the copy on a device. Only there, messages can be without a `number`: the server does not have them yet.
    fn on_device(&self) -> bool {
        false
    }
    fn get<R: Table>(&self, key: &R::Key) -> Result<Option<R>>;
    fn all<R: Table>(&self, q: Query<R>) -> Result<Vec<R>>;
    fn first<R: Table>(&self, q: Query<R>) -> Result<Option<R>> {
        Ok(self.all(q.limit(1))?.pop())
    }
    fn count<R: Table>(&self, q: Query<R>) -> Result<u64>;
    /// Whether there was a group with this id that was deleted.
    fn is_gone(&self, chat: Id<ChatRow>) -> Result<bool>;
    /// Whether a message of the chat above this number mentions the user. Not what is only in a thread.
    fn is_mentioned(&self, chat: Id<ChatRow>, above: i64) -> Result<bool>;
}

/// An open transaction. If it ends with an error, nothing is saved.
pub trait Changes: Rows {
    fn insert<R: Table>(&self, row: &R) -> Result<()>;
    /// The row as it is afterwards.
    fn edit<R: Table>(&self, key: &R::Key, f: impl FnOnce(&mut R)) -> Result<R>;
    fn delete<R: Table>(&self, key: &R::Key) -> Result<()>;
}

/// Adds the row, or changes the one with this id.
pub(crate) fn save<R: Table>(s: &impl Changes, row: R) -> Result<()> {
    match s.get::<R>(&Row::key(&row))? {
        Some(_) => s.edit(&row.key(), |r: &mut R| *r = row).map(drop),
        None => s.insert(&row),
    }
}
/// Makes the row be there or not.
pub(crate) fn switch<R: Table>(s: &impl Changes, on: bool, row: R) -> Result<()> {
    match (s.get::<R>(&row.key())?.is_some(), on) {
        (false, true) => s.insert(&row),
        (true, false) => s.delete::<R>(&row.key()),
        _ => Ok(()),
    }
}
