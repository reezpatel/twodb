//! A small database abstraction. Exactly the same validation and calculation code is used by the
//! hub and by the native client's real SQLite transaction.
use fincal_api::*;
use twodb_contract::{Query, Result, Row, Synced, UserId};

pub trait Table: Row<Contract = Contract> + Synced + Clone + PartialEq + Send + Sync + 'static {
    /// A new/changed row may already be visible in `all`; a deleted row may still be visible.
    fn check(s: &impl Rows, old: Option<&Self>, new: Option<&Self>) -> Result<()>;
}
pub trait Rows {
    const ON_DEVICE: bool;
    fn user(&self) -> Result<UserId>;
    fn is_member(&self, user: UserId) -> Result<bool>;
    fn get<R: Table>(&self, key: &R::Key) -> Result<Option<R>>;
    fn all<R: Table>(&self, query: Query<R>) -> Result<Vec<R>>;
    fn count<R: Table>(&self, query: Query<R>) -> Result<u64>;
}
pub trait Changes: Rows {
    fn insert<R: Table>(&self, row: &R) -> Result<()>;
    fn edit<R: Table>(&self, key: &R::Key, f: impl FnOnce(&mut R)) -> Result<R>;
    fn delete<R: Table>(&self, key: &R::Key) -> Result<()>;
}

pub fn save<R: Table>(s: &impl Changes, row: R) -> Result<()> {
    let key = row.key();
    if s.get::<R>(&key)?.is_some() { s.edit(&key, |old| *old = row).map(drop) } else { s.insert(&row) }
}
pub fn remove<R: Table>(s: &impl Changes, key: &R::Key) -> Result<()> {
    if s.get::<R>(key)?.is_some() { s.delete::<R>(key) } else { Ok(()) }
}
