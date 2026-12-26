//! Device transaction adapter and checked local mutations.
use keeper_api::*;
use keeper_core::not_found;
use keeper_core::store::{Changes, Rows, Table};
use twodb_contract::{Query, Result, UserId};

pub(crate) struct Copy<'a>(pub &'a twodb_client::Rows<'a>);
pub(crate) struct Edit<'a>(pub &'a twodb_client::Tx<'a>);

macro_rules! rows {
    ($type:ident, $me:ident => $rows:expr) => {
        impl Rows for $type<'_> {
            const ON_DEVICE: bool = true;
            fn user(&$me) -> Result<UserId> { Ok($rows.user()) }
            fn is_member(&$me, user: UserId) -> Result<bool> { $rows.is_member(user) }
            fn get<R: Table>(&$me, key: &R::Key) -> Result<Option<R>> { $rows.get(key) }
            fn all<R: Table>(&$me, query: Query<R>) -> Result<Vec<R>> { $rows.all(query) }
            fn count<R: Table>(&$me, query: Query<R>) -> Result<u64> { $rows.count(query) }
        }
    };
}
rows!(Copy, self => self.0);
rows!(Edit, self => self.0);

impl Changes for Edit<'_> {
    fn insert_first_board(&self, board: &BoardRow, owner: &BoardMemberRow) -> Result<()> {
        // Local SQLite has no server visibility filter; validate fields without requiring a
        // pre-existing membership, then insert the pair in this one transaction.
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
        // Write through the actual client transaction after checking the prospective row.
        self.0.edit(key, |current| *current = new.clone())
    }
    fn delete<R: Table>(&self, key: &R::Key) -> Result<()> {
        let old = self.get::<R>(key)?.ok_or_else(not_found)?;
        R::check(self, Some(&old), None)?;
        self.0.delete::<R>(key)
    }
}

pub(crate) fn create_board_local(edit: &Edit, r: CreateBoard) -> Result<BoardSummary> {
    keeper_core::mutations::create_board(edit, r)
}
pub(crate) fn start_local(s: &impl Rows, r: Start) -> Result<Overview> {
    keeper_core::mutations::start(s, r)
}
