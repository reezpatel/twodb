//! Typed offline facade. All ordinary financial reads and writes use the local encrypted workspace;
//! only price discovery/history and generated exports require a network.
use crate::store::{Copy, Edit};
use fincal_api::*;
use fincal_core::{accounts, mutations, reports, suggestions, wealth};
use twodb_contract::Result;

/// Read adapter with the lifetime expected by a blocking workspace closure.
fn read_start(rows: &twodb_client::Rows, r: Start) -> Result<Overview> {
    reports::start(&Copy(rows), r)
}
fn read_overview(rows: &twodb_client::Rows, r: GetOverview) -> Result<MonthOverview> {
    reports::overview(&Copy(rows), r)
}
fn read_accounts(rows: &twodb_client::Rows, r: ListAccounts) -> Result<Vec<AccountInfo>> {
    reports::list_accounts(&Copy(rows), r)
}
fn read_transactions(rows: &twodb_client::Rows, r: ListTransactions) -> Result<TransactionPage> {
    reports::list_transactions(&Copy(rows), r)
}
fn read_repeats(rows: &twodb_client::Rows, r: ListRepeats) -> Result<Vec<RepeatInfo>> {
    reports::list_repeats(&Copy(rows), r)
}
fn read_budgets(rows: &twodb_client::Rows, r: ListBudgets) -> Result<Vec<BudgetInfo>> {
    reports::list_budgets(&Copy(rows), r)
}
fn read_envelopes(rows: &twodb_client::Rows, r: ListEnvelopes) -> Result<Vec<EnvelopeInfo>> {
    reports::list_envelopes(&Copy(rows), r)
}
fn read_envelope_history(rows: &twodb_client::Rows, r: EnvelopeHistory) -> Result<EnvelopePage> {
    reports::envelope_history(&Copy(rows), r)
}
fn read_goals(rows: &twodb_client::Rows, r: ListGoals) -> Result<Vec<GoalInfo>> {
    reports::list_goals(&Copy(rows), r)
}
fn read_holdings(rows: &twodb_client::Rows, r: ListHoldings) -> Result<Vec<HoldingInfo>> {
    reports::list_holdings(&Copy(rows), r)
}
fn read_holding(rows: &twodb_client::Rows, r: GetHolding) -> Result<HoldingDetails> {
    reports::get_holding(&Copy(rows), r)
}
fn read_loans(rows: &twodb_client::Rows, r: ListLoans) -> Result<Vec<LoanInfo>> {
    reports::list_loans(&Copy(rows), r)
}
fn read_schedule(rows: &twodb_client::Rows, r: LoanSchedule) -> Result<Vec<LoanMonth>> {
    reports::schedule(&Copy(rows), r)
}
fn read_net_worth(rows: &twodb_client::Rows, r: GetNetWorth) -> Result<Vec<NetWorthDay>> {
    wealth::net_worth(&Copy(rows), r)
}
fn read_spending(rows: &twodb_client::Rows, r: GetSpending) -> Result<Vec<SpendingCell>> {
    wealth::spending(&Copy(rows), r)
}
fn read_compare(rows: &twodb_client::Rows, r: CompareAccount) -> Result<Comparison> {
    accounts::compare(&Copy(rows), r)
}
fn read_field_names(rows: &twodb_client::Rows, r: FieldNames) -> Result<Vec<String>> {
    mutations::field_names(&Copy(rows), r)
}
fn read_payees(rows: &twodb_client::Rows, r: SuggestPayees) -> Result<Vec<PayeeRow>> {
    mutations::suggest_payees(&Copy(rows), r)
}
fn read_calculate(rows: &twodb_client::Rows, r: Calculate) -> Result<PlanResult> {
    mutations::calculate(&Copy(rows), r)
}
fn read_calculator(rows: &twodb_client::Rows, r: CalculateFinance) -> Result<CalculatorResult> {
    mutations::calculate_finance(&Copy(rows), r)
}
fn read_suggestions(rows: &twodb_client::Rows, r: ListSuggestions) -> Result<SuggestionPage> {
    suggestions::list(&Copy(rows), r)
}
fn read_plans(rows: &twodb_client::Rows, _: ListPlans) -> Result<Vec<PlanRow>> {
    fincal_core::store::Rows::all(&Copy(rows), PlanRow::query())
}

macro_rules! write_adapter {
    ($name:ident, $request:ident, $output:ty, $f:path) => {
        fn $name(tx: &twodb_client::Tx, r: $request) -> Result<$output> {
            $f(&Edit(tx), r)
        }
    };
}
write_adapter!(write_account, SaveAccount, (), mutations::save_account);
write_adapter!(delete_account, DeleteAccount, (), mutations::delete_account);
write_adapter!(write_transaction, SaveTransaction, TransactionInfo, mutations::save_transaction);
write_adapter!(change_transactions, ChangeTransactions, (), mutations::change_transactions);
write_adapter!(delete_transactions, DeleteTransactions, (), mutations::delete_transactions);
write_adapter!(attach, Attach, (), mutations::attach);
write_adapter!(write_category, SaveCategory, (), mutations::save_category);
write_adapter!(delete_category, DeleteCategory, (), mutations::delete_category);
write_adapter!(write_payee, SavePayee, PayeeRow, mutations::save_payee);
write_adapter!(write_repeat, SaveRepeat, (), mutations::save_repeat);
write_adapter!(delete_repeat, DeleteRepeat, (), mutations::delete_repeat);
write_adapter!(set_budget, SetBudget, (), mutations::set_budget);
write_adapter!(write_envelope, SaveEnvelope, (), mutations::save_envelope);
write_adapter!(delete_envelope, DeleteEnvelope, (), mutations::delete_envelope);
write_adapter!(put_envelope, PutIntoEnvelope, (), mutations::put_envelope);
write_adapter!(write_goal, SaveGoal, (), mutations::save_goal);
write_adapter!(delete_goal, DeleteGoal, (), mutations::delete_goal);
write_adapter!(put_goal, PutIntoGoal, (), mutations::put_goal);
write_adapter!(write_holding, SaveHolding, (), mutations::save_holding);
write_adapter!(delete_holding, DeleteHolding, (), mutations::delete_holding);
write_adapter!(write_trade, SaveTrade, HoldingInfo, mutations::save_trade);
write_adapter!(set_values, SetValues, (), mutations::set_values);
write_adapter!(write_loan, SaveLoan, (), mutations::save_loan);
write_adapter!(delete_loan, DeleteLoan, (), mutations::delete_loan);
write_adapter!(write_plan, SavePlan, (), mutations::save_plan);
write_adapter!(delete_plan, DeletePlan, (), mutations::delete_plan);
write_adapter!(write_preference, SavePreference, (), mutations::save_preference);
write_adapter!(write_setting, SaveSetting, (), mutations::save_setting);
write_adapter!(accept_suggestions, AcceptSuggestions, Vec<TransactionInfo>, suggestions::accept);
write_adapter!(write_suggestion, SaveSuggestion, (), suggestions::save_suggestion);
write_adapter!(join_suggestion, JoinSuggestion, (), suggestions::join);
write_adapter!(dismiss_suggestions, DismissSuggestions, (), suggestions::dismiss);

macro_rules! methods {
    ($($(#[$doc:meta])* $kind:ident $name:ident($request:ident) => $f:path;)*) => {
        $(pub async fn $name(&self, request: $request) -> Result<<$request as twodb_contract::Returns>::Output> {
            let w = self.workspace.clone();
            tokio::task::spawn_blocking(move || w.$kind(|rows| $f(rows, request))).await.unwrap_or_else(|e| Err(twodb_contract::Error::internal(e)))
        })*
    };
}

use twodb_contract::Row;

impl crate::Fincal {
    methods! {
        read start(Start) => read_start;
        read overview(GetOverview) => read_overview;
        read accounts(ListAccounts) => read_accounts;
        read transactions(ListTransactions) => read_transactions;
        read repeats(ListRepeats) => read_repeats;
        read budgets(ListBudgets) => read_budgets;
        read envelopes(ListEnvelopes) => read_envelopes;
        read envelope_history(EnvelopeHistory) => read_envelope_history;
        read goals(ListGoals) => read_goals;
        read holdings(ListHoldings) => read_holdings;
        read holding(GetHolding) => read_holding;
        read loans(ListLoans) => read_loans;
        read loan_schedule(LoanSchedule) => read_schedule;
        read net_worth(GetNetWorth) => read_net_worth;
        read spending(GetSpending) => read_spending;
        read compare_account(CompareAccount) => read_compare;
        read field_names(FieldNames) => read_field_names;
        read suggest_payees(SuggestPayees) => read_payees;
        read calculate(Calculate) => read_calculate;
        read calculate_finance(CalculateFinance) => read_calculator;
        read suggestions(ListSuggestions) => read_suggestions;
        read plans(ListPlans) => read_plans;
        edit save_account(SaveAccount) => write_account;
        edit delete_account(DeleteAccount) => delete_account;
        edit save_transaction(SaveTransaction) => write_transaction;
        edit change_transactions(ChangeTransactions) => change_transactions;
        edit delete_transactions(DeleteTransactions) => delete_transactions;
        edit attach(Attach) => attach;
        edit save_category(SaveCategory) => write_category;
        edit delete_category(DeleteCategory) => delete_category;
        edit save_payee(SavePayee) => write_payee;
        edit save_repeat(SaveRepeat) => write_repeat;
        edit delete_repeat(DeleteRepeat) => delete_repeat;
        edit set_budget(SetBudget) => set_budget;
        edit save_envelope(SaveEnvelope) => write_envelope;
        edit delete_envelope(DeleteEnvelope) => delete_envelope;
        edit put_envelope(PutIntoEnvelope) => put_envelope;
        edit save_goal(SaveGoal) => write_goal;
        edit delete_goal(DeleteGoal) => delete_goal;
        edit put_goal(PutIntoGoal) => put_goal;
        edit save_holding(SaveHolding) => write_holding;
        edit delete_holding(DeleteHolding) => delete_holding;
        edit save_trade(SaveTrade) => write_trade;
        edit set_values(SetValues) => set_values;
        edit save_loan(SaveLoan) => write_loan;
        edit delete_loan(DeleteLoan) => delete_loan;
        edit save_plan(SavePlan) => write_plan;
        edit delete_plan(DeletePlan) => delete_plan;
        edit save_preference(SavePreference) => write_preference;
        edit save_setting(SaveSetting) => write_setting;
        edit accept_suggestions(AcceptSuggestions) => accept_suggestions;
        edit save_suggestion(SaveSuggestion) => write_suggestion;
        edit join_suggestion(JoinSuggestion) => join_suggestion;
        edit dismiss_suggestions(DismissSuggestions) => dismiss_suggestions;
    }

    pub async fn reconcile_account(&self, request: ReconcileAccount) -> Result<AccountInfo> {
        let w = self.workspace.clone();
        tokio::task::spawn_blocking(move || {
            w.edit(|tx| {
                let store = Edit(tx);
                let account = tx.get::<AccountRow>(&request.reconciliation.account_id)?.ok_or_else(fincal_core::not_found)?;
                if account.owner_id != tx.user() {
                    return Err(fincal_core::not_yours());
                }
                let comparison = accounts::compare(
                    &store,
                    CompareAccount { id: account.id, day: request.reconciliation.day.clone(), balance: request.reconciliation.balance },
                )?;
                let mut reconciliation = request.reconciliation;
                reconciliation.difference = comparison.difference;
                fincal_core::store::save(&store, reconciliation.clone())?;
                if comparison.difference != 0 && request.correct {
                    let transaction = TransactionRow {
                        id: twodb_contract::Id::new(),
                        account_id: account.id,
                        kind: if comparison.difference > 0 { "income" } else { "expense" }.into(),
                        amount: comparison.difference.abs(),
                        day: reconciliation.day.clone(),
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
                    mutations::save_transaction(
                        &store,
                        SaveTransaction { transaction, payee: Some("Reconciliation".into()), tags: vec![], fields: vec![] },
                    )?;
                    fincal_core::store::save(&store, ReconciliationRow { difference: 0, ..reconciliation.clone() })?;
                }
                accounts::info(&store, account, reports::today())
            })
        })
        .await
        .unwrap_or_else(|e| Err(twodb_contract::Error::internal(e)))
    }
    async fn online<M: twodb_contract::Method>(&self, request: M) -> Result<M::Output> {
        self.workspace.sync_now().await?;
        let result = self.workspace.call(request).await?;
        let _ = self.workspace.sync_now().await;
        Ok(result)
    }
    pub async fn search_instruments(&self, request: SearchInstruments) -> Result<Vec<InstrumentRow>> {
        self.online(request).await
    }
    pub async fn add_instrument(&self, request: AddInstrument) -> Result<InstrumentRow> {
        self.online(request).await
    }
    pub async fn prices(&self, request: GetPrices) -> Result<Vec<DayPrice>> {
        self.online(request).await
    }
    pub async fn export(&self, request: Export) -> Result<String> {
        self.online(request).await
    }
}
