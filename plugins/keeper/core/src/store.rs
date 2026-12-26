//! A small abstraction so precisely the same rules run on hub and device transactions.
use keeper_api::*;
use twodb_contract::{Query, Result, Row, Synced, UserId};

pub trait Table: Row<Contract = Contract> + Synced + Clone + PartialEq + Send + Sync + 'static {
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
    /// Atomic first board/member creation. The framework still applies its first-member rule;
    /// ordinary inserts must use `insert` and prospective checks.
    fn insert_first_board(&self, board: &BoardRow, owner: &BoardMemberRow) -> Result<()> {
        self.insert(board)?;
        self.insert(owner)
    }
    fn insert<R: Table>(&self, row: &R) -> Result<()>;
    fn edit<R: Table>(&self, key: &R::Key, f: impl FnOnce(&mut R)) -> Result<R>;
    fn delete<R: Table>(&self, key: &R::Key) -> Result<()>;
}
