//! Hub transaction adapter and checked-row registration.
use crate::{Tx, not_found};
use keeper_core::store::{Changes, Rows, Table};
use twodb_sdk::{Query, prelude::*};

pub struct Store<'a, 'b>(pub &'a Tx<'b>);
impl Rows for Store<'_, '_> {
    const ON_DEVICE: bool = false;
    fn user(&self) -> Result<UserId> {
        self.0.user()
    }
    fn is_member(&self, user: UserId) -> Result<bool> {
        self.0.is_member(user)
    }
    fn get<R: Table>(&self, key: &R::Key) -> Result<Option<R>> {
        self.0.get(key)
    }
    fn all<R: Table>(&self, q: Query<R>) -> Result<Vec<R>> {
        self.0.all(q)
    }
    fn count<R: Table>(&self, q: Query<R>) -> Result<u64> {
        self.0.count(q)
    }
}
impl Changes for Store<'_, '_> {
    fn insert_first_board(&self, board: &keeper_api::BoardRow, owner: &keeper_api::BoardMemberRow) -> Result<()> {
        self.0.insert(board)?;
        self.0.insert(owner)
    }
    fn insert<R: Table>(&self, row: &R) -> Result<()> {
        R::check(self, None, Some(row))?;
        self.0.insert(row)
    }
    fn edit<R: Table>(&self, key: &R::Key, f: impl FnOnce(&mut R)) -> Result<R> {
        let old = self.get::<R>(key)?.ok_or_else(not_found)?;
        let mut new = old.clone();
        f(&mut new);
        R::check(self, Some(&old), Some(&new))?;
        self.0.edit(key, |current| *current = new)
    }
    fn delete<R: Table>(&self, key: &R::Key) -> Result<()> {
        let old = self.get::<R>(key)?.ok_or_else(not_found)?;
        R::check(self, Some(&old), None)?;
        self.0.delete::<R>(key)
    }
}
