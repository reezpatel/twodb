//! Method dispatch. Every function below uses the same core implementation as the offline client.
use crate::{Cx, Fincal, Tx, exports, store::Store};
use fincal_api::*;
use fincal_core::{accounts, mutations, reports, suggestions, wealth};
use twodb_sdk::prelude::*;

async fn run<T: Send + 'static>(cx: Cx, f: impl FnOnce(&Store) -> Result<T> + Send + 'static) -> Result<T> {
    cx.db().tx(move |tx: &Tx| f(&Store(tx))).await
}
pub fn register(r: &mut Registrar<Fincal>) {
    macro_rules! methods { ($($f:path)*) => {$(r.method(|cx, request| run(cx, |s| $f(s, request)));)*}; }
    methods! {
        reports::start reports::overview reports::list_accounts reports::list_transactions reports::list_repeats
        reports::list_budgets reports::list_envelopes reports::envelope_history reports::list_goals
        reports::list_holdings reports::get_holding reports::list_loans reports::schedule
        wealth::net_worth wealth::spending mutations::calculate mutations::calculate_finance
        mutations::save_account mutations::delete_account accounts::compare reconcile
        mutations::save_transaction mutations::change_transactions mutations::delete_transactions mutations::attach mutations::field_names
        mutations::save_category mutations::delete_category mutations::suggest_payees mutations::save_payee
        mutations::save_repeat mutations::delete_repeat mutations::set_budget mutations::save_envelope mutations::delete_envelope mutations::put_envelope
        mutations::save_goal mutations::delete_goal mutations::put_goal mutations::save_holding mutations::delete_holding mutations::save_trade mutations::set_values
        mutations::save_loan mutations::delete_loan list_plans mutations::save_plan mutations::delete_plan
        suggestions::list suggestions::accept suggestions::save_suggestion suggestions::join suggestions::dismiss
        mutations::save_preference mutations::save_setting
    }
    r.method(exports::export);
}
fn list_plans(s: &Store, _: ListPlans) -> Result<Vec<PlanRow>> {
    s.0.all(PlanRow::query())
}
fn reconcile(s: &Store, r: ReconcileAccount) -> Result<AccountInfo> {
    let account = s.0.get::<AccountRow>(&r.reconciliation.account_id)?.ok_or_else(fincal_core::not_found)?;
    if account.owner_id != s.0.user()? {
        return Err(fincal_core::not_yours());
    }
    let comparison =
        accounts::compare(s, CompareAccount { id: account.id, day: r.reconciliation.day.clone(), balance: r.reconciliation.balance })?;
    let mut reconciliation = r.reconciliation;
    reconciliation.difference = comparison.difference;
    let key = (account.id, reconciliation.day.clone());
    let saved = reconciliation.clone();
    if s.0.get::<ReconciliationRow>(&key)?.is_some() {
        s.0.edit(&key, |old: &mut ReconciliationRow| *old = saved)?;
    } else {
        s.0.insert(&reconciliation)?;
    }
    if comparison.difference != 0 && r.correct {
        let transaction = TransactionRow {
            id: Id::new(),
            account_id: account.id,
            kind: if comparison.difference > 0 { "income" } else { "expense" }.into(),
            amount: comparison.difference.abs(),
            day: comparison.last.as_ref().map(|r| r.day.clone()).unwrap_or(account.opened_on.clone()),
            payee_id: None,
            category_id: None,
            to_account_id: None,
            accepted: false,
            envelope_id: None,
            loan_id: None,
            holding_id: None,
            note: "Reconciliation difference".into(),
            method: "other".into(),
            reference: None,
            repeat_id: None,
            created_at: fincal_core::now(),
            edited_at: fincal_core::now(),
        };
        // Correct on the requested day, not on the previous reconciliation day.
        let transaction = TransactionRow { day: reconciliation.day.clone(), ..transaction };
        mutations::save_transaction(
            s,
            SaveTransaction { transaction, payee: Some("Reconciliation".into()), tags: vec![], fields: vec![] },
        )?;
        s.0.edit(&key, |r: &mut ReconciliationRow| r.difference = 0)?;
    }
    accounts::info(s, account, reports::today())
}
