//! Typed and JSON method dispatch over the offline workspace.
use crate::Fincal;
use fincal_api::*;
use serde_json::{Map, Value as Json};
use twodb_contract::{Error, Request, Result};

pub(crate) fn read<M: Request>(value: Json) -> Result<M> {
    serde_json::from_value(if value.is_null() { Json::Object(Map::new()) } else { value })
        .map_err(|e| Error::new("invalid_params", e.to_string()))
}
fn json(value: impl serde::Serialize) -> Result<Json> {
    serde_json::to_value(value).map_err(Error::internal)
}
pub(crate) async fn call_json(fincal: &Fincal, method: &str, params: Json) -> Result<Json> {
    macro_rules! dispatch {
        ($($name:ident: $request:ident;)*) => { match method { $(<$request as Request>::NAME => json(fincal.$name(read::<$request>(params)?).await?),)* _ => fincal.workspace.call_json(method, params).await } };
    }
    dispatch! {
        start: Start; overview: GetOverview; accounts: ListAccounts; transactions: ListTransactions; repeats: ListRepeats;
        budgets: ListBudgets; envelopes: ListEnvelopes; envelope_history: EnvelopeHistory; goals: ListGoals;
        holdings: ListHoldings; holding: GetHolding; loans: ListLoans; loan_schedule: LoanSchedule;
        net_worth: GetNetWorth; spending: GetSpending; compare_account: CompareAccount; field_names: FieldNames;
        suggest_payees: SuggestPayees; calculate: Calculate; calculate_finance: CalculateFinance;
        suggestions: ListSuggestions; plans: ListPlans; save_account: SaveAccount; delete_account: DeleteAccount;
        save_transaction: SaveTransaction; change_transactions: ChangeTransactions; delete_transactions: DeleteTransactions;
        attach: Attach; save_category: SaveCategory; delete_category: DeleteCategory; save_payee: SavePayee;
        save_repeat: SaveRepeat; delete_repeat: DeleteRepeat; set_budget: SetBudget; save_envelope: SaveEnvelope;
        delete_envelope: DeleteEnvelope; put_envelope: PutIntoEnvelope; save_goal: SaveGoal; delete_goal: DeleteGoal;
        put_goal: PutIntoGoal; save_holding: SaveHolding; delete_holding: DeleteHolding; save_trade: SaveTrade;
        set_values: SetValues; save_loan: SaveLoan; delete_loan: DeleteLoan; save_plan: SavePlan; delete_plan: DeletePlan;
        save_preference: SavePreference; save_setting: SaveSetting; accept_suggestions: AcceptSuggestions;
        save_suggestion: SaveSuggestion; join_suggestion: JoinSuggestion; dismiss_suggestions: DismissSuggestions;
        reconcile_account: ReconcileAccount; search_instruments: SearchInstruments; add_instrument: AddInstrument;
        prices: GetPrices; export: Export;
    }
}
