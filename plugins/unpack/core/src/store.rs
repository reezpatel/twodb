//! The storage interface shared by an online transaction and the encrypted native transaction.
use twodb_contract::{Query, Result, Row, Synced, UserId};
use unpack_api::Contract;

pub trait Table: Row<Contract = Contract> + Synced + Clone + PartialEq + Send + Sync + 'static + crate::checks::Checked {}
impl<T: Row<Contract = Contract> + Synced + Clone + PartialEq + Send + Sync + 'static + crate::checks::Checked> Table for T {}

pub trait Rows {
    const ON_DEVICE: bool;
    fn user(&self) -> Result<UserId>;
    fn is_member(&self, user: UserId) -> Result<bool>;
    fn get<R: Table>(&self, key: &R::Key) -> Result<Option<R>>;
    fn all<R: Table>(&self, query: Query<R>) -> Result<Vec<R>>;
    fn count<R: Table>(&self, query: Query<R>) -> Result<u64>;
    /// A precise full predicate used where a query cannot express nested JSON/label relations.
    fn selected<R: Table>(&self, rows: Vec<R>, predicate: impl Fn(&R) -> bool) -> Result<Vec<R>> {
        Ok(rows.into_iter().filter(|row| predicate(row)).collect())
    }
}

pub trait Changes: Rows {
    fn insert<R: Table>(&self, row: &R) -> Result<()>;
    fn edit<R: Table>(&self, key: &R::Key, f: impl FnOnce(&mut R)) -> Result<R>;
    fn delete<R: Table>(&self, key: &R::Key) -> Result<()>;
}

pub fn save<S: Changes, R: Table>(store: &S, row: R) -> Result<()> {
    match store.get::<R>(&row.key())? {
        Some(_) => store.edit::<R>(&row.key(), |old| *old = row).map(drop),
        None => store.insert::<R>(&row),
    }
}
