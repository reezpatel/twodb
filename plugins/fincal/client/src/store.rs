//! Native store adapter. Checks run against the prospective row before the real SQLite edit.
use fincal_core::{
    not_found,
    store::{Changes, Rows, Table},
};
use twodb_contract::{Query, Result, UserId};

pub(crate) struct Copy<'a>(pub &'a twodb_client::Rows<'a>);
pub struct Edit<'a>(pub &'a twodb_client::Tx<'a>);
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
