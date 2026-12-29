//! Server transaction adapter and registration of checks on every synced table.
use crate::Tx;
use fincal_api::*;
use fincal_core::store::{Changes, Rows, Table};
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
    fn all<R: Table>(&self, query: Query<R>) -> Result<Vec<R>> {
        self.0.all(query)
    }
    fn count<R: Table>(&self, query: Query<R>) -> Result<u64> {
        self.0.count(query)
    }
}
impl Changes for Store<'_, '_> {
    fn insert<R: Table>(&self, row: &R) -> Result<()> {
        R::check(self, None, Some(row))?;
        self.0.insert(row)
    }
    fn edit<R: Table>(&self, key: &R::Key, f: impl FnOnce(&mut R)) -> Result<R> {
        let old = self.get::<R>(key)?.ok_or_else(fincal_core::not_found)?;
        let mut new = old.clone();
        f(&mut new);
        R::check(self, Some(&old), Some(&new))?;
        self.0.edit(key, |current| *current = new)
    }
    fn delete<R: Table>(&self, key: &R::Key) -> Result<()> {
        let old = self.get::<R>(key)?.ok_or_else(fincal_core::not_found)?;
        R::check(self, Some(&old), None)?;
        self.0.delete::<R>(key)
    }
}

pub fn register(r: &mut Registrar<crate::Fincal>) {
    macro_rules! check { ($($row:ty)*) => {$(r.check(|tx, c: &Change<$row>| <$row>::check(&Store(tx), c.old.as_ref(), c.new.as_ref()));)*}; }
    check! {
        AccountRow ReconciliationRow TransactionRow TransactionTagRow TransactionFieldRow TransactionFileRow
        CategoryRow PayeeRow RepeatRow BudgetRow EnvelopeRow EnvelopeEntryRow GoalRow GoalEntryRow
        InstrumentRow HoldingRow TradeRow HoldingValueRow LoanRow NetWorthRow PlanRow SuggestionRow PreferenceRow SettingRow ExportRow
    }
}
