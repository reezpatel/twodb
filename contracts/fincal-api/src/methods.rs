//! Public methods, events and jobs for the web and native screens. Fincal's first release has no
//! AI, so none of these methods is exposed as an AI tool.
//!
//! Reads and writes are also implemented by fincal-client except for explicitly server-only
//! instrument discovery/history and exports.
use crate::{Contract, tables::*};
use twodb_contract::prelude::*;

#[method("fincal.start", public, tool = false)]
pub struct Start {}
impl Returns for Start {
    type Output = Overview;
    type Error = Error;
}
#[data]
pub struct Overview {
    pub accounts: Vec<AccountInfo>,
    pub categories: Vec<CategoryRow>,
    pub envelopes: Vec<EnvelopeInfo>,
    pub preference: Option<PreferenceRow>,
    pub setting: Option<SettingRow>,
    pub waiting: u32,
    /// First financial day known on this device; lifetime reports start here.
    pub earliest_day: Option<String>,
}
#[data]
pub struct AccountInfo {
    pub account: AccountRow,
    pub balance: i64,
    pub last_reconciled: Option<ReconciliationRow>,
    pub changed_since: Option<String>,
    pub difference: Option<i64>,
    pub due: Option<CardDue>,
}
#[data]
pub struct CardDue {
    pub amount: i64,
    pub day: String,
}

#[method("fincal.report.overview", public, tool = false)]
pub struct GetOverview {
    pub who: Who,
    pub month: String,
}
impl Returns for GetOverview {
    type Output = MonthOverview;
    type Error = Error;
}
#[data]
pub enum Who {
    Household,
    Person { user: UserId },
}
#[data]
pub struct MonthOverview {
    pub income: i64,
    pub spent: i64,
    pub net_worth: i64,
    pub budgets: Vec<BudgetInfo>,
    pub upcoming: Vec<Upcoming>,
    pub latest: Vec<TransactionInfo>,
}
#[data]
pub struct Upcoming {
    pub kind: String,
    pub name: String,
    pub day: String,
    pub amount: i64,
    pub id: String,
}

#[method("fincal.preference.save", public, tool = false)]
pub struct SavePreference {
    pub preference: PreferenceRow,
}
impl Returns for SavePreference {
    type Output = ();
    type Error = Error;
}
#[method("fincal.setting.save", public, interactive_only, tool = false)]
pub struct SaveSetting {
    pub setting: SettingRow,
}
impl Returns for SaveSetting {
    type Output = ();
    type Error = Error;
}

#[method("fincal.account.list", public, tool = false)]
pub struct ListAccounts {
    pub who: Who,
    pub archived: bool,
}
impl Returns for ListAccounts {
    type Output = Vec<AccountInfo>;
    type Error = Error;
}
#[method("fincal.account.save", public, tool = false)]
pub struct SaveAccount {
    pub account: AccountRow,
}
impl Returns for SaveAccount {
    type Output = ();
    type Error = Error;
}
#[method("fincal.account.delete", public, interactive_only, tool = false)]
pub struct DeleteAccount {
    pub id: Id<AccountRow>,
}
impl Returns for DeleteAccount {
    type Output = ();
    type Error = Error;
}
#[method("fincal.account.compare", public, tool = false)]
pub struct CompareAccount {
    pub id: Id<AccountRow>,
    pub day: String,
    pub balance: i64,
}
impl Returns for CompareAccount {
    type Output = Comparison;
    type Error = Error;
}
#[data]
pub struct Comparison {
    pub last: Option<ReconciliationRow>,
    pub difference: i64,
    pub changed_before: i64,
    pub causes: Vec<Cause>,
}
#[data]
pub enum Cause {
    MissingRepeat { repeat: RepeatRow, day: String },
    Waiting { suggestion: SuggestionRow },
    Twice { first: TransactionInfo, second: TransactionInfo },
    WrongWay { transaction: TransactionInfo },
    Typo { transaction: TransactionInfo, amount: i64 },
    NearDay { transaction: TransactionInfo },
}
#[method("fincal.account.reconcile", public, tool = false)]
pub struct ReconcileAccount {
    pub reconciliation: ReconciliationRow,
    pub correct: bool,
}
impl Returns for ReconcileAccount {
    type Output = AccountInfo;
    type Error = Error;
}

#[method("fincal.transaction.list", public, tool = false)]
pub struct ListTransactions {
    pub filter: Filter,
    pub after: Option<String>,
    pub count: u32,
}
impl Returns for ListTransactions {
    type Output = TransactionPage;
    type Error = Error;
}
#[data]
#[derive(Default)]
pub struct Filter {
    pub text: Option<String>,
    pub accounts: Vec<Id<AccountRow>>,
    pub categories: Vec<Id<CategoryRow>>,
    pub payee: Option<Id<PayeeRow>>,
    pub envelope: Option<Id<EnvelopeRow>>,
    pub loan: Option<Id<LoanRow>>,
    pub tags: Vec<String>,
    pub kinds: Vec<String>,
    pub first_day: Option<String>,
    pub last_day: Option<String>,
    pub least: Option<i64>,
    pub most: Option<i64>,
    pub without_category: bool,
    pub field: Option<FieldFilter>,
    pub with_files: bool,
}
#[data]
pub struct FieldFilter {
    pub name: String,
    pub value: Option<String>,
}
#[data]
pub struct TransactionPage {
    pub transactions: Vec<TransactionInfo>,
    pub next: Option<String>,
    pub income: i64,
    pub spent: i64,
}
#[data]
pub struct TransactionInfo {
    pub transaction: TransactionRow,
    pub payee: String,
    pub tags: Vec<String>,
    pub fields: Vec<TransactionFieldRow>,
    pub files: Vec<TransactionFileRow>,
}
#[method("fincal.transaction.save", public, tool = false)]
pub struct SaveTransaction {
    pub transaction: TransactionRow,
    pub payee: Option<String>,
    pub tags: Vec<String>,
    pub fields: Vec<TransactionFieldRow>,
}
impl Returns for SaveTransaction {
    type Output = TransactionInfo;
    type Error = Error;
}
#[method("fincal.transaction.change", public, tool = false)]
pub struct ChangeTransactions {
    pub ids: Vec<Id<TransactionRow>>,
    pub category: Option<Id<CategoryRow>>,
    pub envelope: Option<Id<EnvelopeRow>>,
    pub add_tag: Option<String>,
    pub remove_tag: Option<String>,
}
impl Returns for ChangeTransactions {
    type Output = ();
    type Error = Error;
}
#[method("fincal.transaction.delete", public, tool = false)]
pub struct DeleteTransactions {
    pub ids: Vec<Id<TransactionRow>>,
}
impl Returns for DeleteTransactions {
    type Output = ();
    type Error = Error;
}
#[method("fincal.transaction.attach", public, tool = false)]
pub struct Attach {
    pub file: TransactionFileRow,
    pub remove: bool,
}
impl Returns for Attach {
    type Output = ();
    type Error = Error;
}
#[method("fincal.transaction.field_names", public, tool = false)]
pub struct FieldNames {
    pub text: String,
}
impl Returns for FieldNames {
    type Output = Vec<String>;
    type Error = Error;
}
#[method("fincal.transaction.export", public, tool = false)]
pub struct Export {
    pub filter: Filter,
    pub format: String,
}
impl Returns for Export {
    type Output = String;
    type Error = Error;
}

#[method("fincal.category.save", public, tool = false)]
pub struct SaveCategory {
    pub category: CategoryRow,
}
impl Returns for SaveCategory {
    type Output = ();
    type Error = Error;
}
#[method("fincal.category.delete", public, tool = false)]
pub struct DeleteCategory {
    pub id: Id<CategoryRow>,
    pub instead: Option<Id<CategoryRow>>,
}
impl Returns for DeleteCategory {
    type Output = ();
    type Error = Error;
}
#[method("fincal.payee.suggest", public, tool = false)]
pub struct SuggestPayees {
    pub text: String,
}
impl Returns for SuggestPayees {
    type Output = Vec<PayeeRow>;
    type Error = Error;
}
#[method("fincal.payee.save", public, tool = false)]
pub struct SavePayee {
    pub id: Id<PayeeRow>,
    pub name: String,
    pub category: Option<Id<CategoryRow>>,
}
impl Returns for SavePayee {
    type Output = PayeeRow;
    type Error = Error;
}

#[method("fincal.repeat.list", public, tool = false)]
pub struct ListRepeats {}
impl Returns for ListRepeats {
    type Output = Vec<RepeatInfo>;
    type Error = Error;
}
#[data]
pub struct RepeatInfo {
    pub repeat: RepeatRow,
    pub next: Option<String>,
}
#[method("fincal.repeat.save", public, tool = false)]
pub struct SaveRepeat {
    pub repeat: RepeatRow,
}
impl Returns for SaveRepeat {
    type Output = ();
    type Error = Error;
}
#[method("fincal.repeat.delete", public, tool = false)]
pub struct DeleteRepeat {
    pub id: Id<RepeatRow>,
}
impl Returns for DeleteRepeat {
    type Output = ();
    type Error = Error;
}

#[method("fincal.budget.list", public, tool = false)]
pub struct ListBudgets {
    pub who: Who,
    pub month: String,
}
impl Returns for ListBudgets {
    type Output = Vec<BudgetInfo>;
    type Error = Error;
}
#[data]
pub struct BudgetInfo {
    pub budget: BudgetRow,
    pub spent: i64,
}
#[method("fincal.budget.set", public, tool = false)]
pub struct SetBudget {
    pub who: Who,
    pub category: Id<CategoryRow>,
    pub since: String,
    pub amount: i64,
}
impl Returns for SetBudget {
    type Output = ();
    type Error = Error;
}
#[method("fincal.envelope.list", public, tool = false)]
pub struct ListEnvelopes {
    pub archived: bool,
}
impl Returns for ListEnvelopes {
    type Output = Vec<EnvelopeInfo>;
    type Error = Error;
}
#[data]
pub struct EnvelopeInfo {
    pub envelope: EnvelopeRow,
    pub put_in: i64,
    pub spent: i64,
    pub left: i64,
}
#[method("fincal.envelope.save", public, tool = false)]
pub struct SaveEnvelope {
    pub envelope: EnvelopeRow,
}
impl Returns for SaveEnvelope {
    type Output = ();
    type Error = Error;
}
#[method("fincal.envelope.delete", public, tool = false)]
pub struct DeleteEnvelope {
    pub id: Id<EnvelopeRow>,
}
impl Returns for DeleteEnvelope {
    type Output = ();
    type Error = Error;
}
#[method("fincal.envelope.put", public, tool = false)]
pub struct PutIntoEnvelope {
    pub id: Id<EnvelopeRow>,
    pub amount: i64,
    pub day: String,
    pub note: String,
    pub to: Option<Id<EnvelopeRow>>,
}
impl Returns for PutIntoEnvelope {
    type Output = ();
    type Error = Error;
}
#[method("fincal.envelope.history", public, tool = false)]
pub struct EnvelopeHistory {
    pub id: Id<EnvelopeRow>,
    pub after: Option<String>,
    pub count: u32,
}
impl Returns for EnvelopeHistory {
    type Output = EnvelopePage;
    type Error = Error;
}
#[data]
pub struct EnvelopePage {
    pub entries: Vec<EnvelopeEntryRow>,
    pub transactions: Vec<TransactionInfo>,
    pub next: Option<String>,
}

#[method("fincal.goal.list", public, tool = false)]
pub struct ListGoals {
    pub archived: bool,
}
impl Returns for ListGoals {
    type Output = Vec<GoalInfo>;
    type Error = Error;
}
#[data]
pub struct GoalInfo {
    pub goal: GoalRow,
    pub saved: i64,
    pub invested: i64,
    pub monthly_needed: Option<i64>,
    pub entries: Vec<GoalEntryRow>,
}
#[method("fincal.goal.save", public, tool = false)]
pub struct SaveGoal {
    pub goal: GoalRow,
}
impl Returns for SaveGoal {
    type Output = ();
    type Error = Error;
}
#[method("fincal.goal.delete", public, tool = false)]
pub struct DeleteGoal {
    pub id: Id<GoalRow>,
}
impl Returns for DeleteGoal {
    type Output = ();
    type Error = Error;
}
#[method("fincal.goal.put", public, tool = false)]
pub struct PutIntoGoal {
    pub entry: GoalEntryRow,
    pub remove: bool,
}
impl Returns for PutIntoGoal {
    type Output = ();
    type Error = Error;
}

#[method("fincal.holding.list", public, tool = false)]
pub struct ListHoldings {
    pub who: Who,
    pub archived: bool,
}
impl Returns for ListHoldings {
    type Output = Vec<HoldingInfo>;
    type Error = Error;
}
#[data]
pub struct HoldingInfo {
    pub holding: HoldingRow,
    pub instrument: Option<InstrumentRow>,
    pub quantity: i64,
    pub average: i64,
    pub invested: i64,
    pub value: i64,
    pub change: i64,
    pub received: i64,
    pub yearly: Option<i64>,
    pub value_on: Option<String>,
    pub at_the_end: Option<i64>,
}
#[method("fincal.holding.get", public, tool = false)]
pub struct GetHolding {
    pub id: Id<HoldingRow>,
}
impl Returns for GetHolding {
    type Output = HoldingDetails;
    type Error = Error;
}
#[data]
pub struct HoldingDetails {
    pub info: HoldingInfo,
    pub trades: Vec<TradeRow>,
    pub values: Vec<HoldingValueRow>,
}
#[method("fincal.holding.save", public, tool = false)]
pub struct SaveHolding {
    pub holding: HoldingRow,
}
impl Returns for SaveHolding {
    type Output = ();
    type Error = Error;
}
#[method("fincal.holding.delete", public, tool = false)]
pub struct DeleteHolding {
    pub id: Id<HoldingRow>,
}
impl Returns for DeleteHolding {
    type Output = ();
    type Error = Error;
}
#[method("fincal.holding.trade", public, tool = false)]
pub struct SaveTrade {
    pub trade: TradeRow,
    pub account: Option<Id<AccountRow>>,
    pub remove: bool,
}
impl Returns for SaveTrade {
    type Output = HoldingInfo;
    type Error = Error;
}
#[method("fincal.holding.set_values", public, tool = false)]
pub struct SetValues {
    pub values: Vec<HoldingValueRow>,
}
impl Returns for SetValues {
    type Output = ();
    type Error = Error;
}

#[method("fincal.instrument.search", public, tool = false)]
pub struct SearchInstruments {
    pub text: String,
    pub kind: Option<String>,
}
impl Returns for SearchInstruments {
    type Output = Vec<InstrumentRow>;
    type Error = Error;
}
#[method("fincal.instrument.add", public, tool = false)]
pub struct AddInstrument {
    pub source: String,
    pub code: String,
}
impl Returns for AddInstrument {
    type Output = InstrumentRow;
    type Error = Error;
}
#[method("fincal.instrument.prices", public, tool = false)]
pub struct GetPrices {
    pub id: Id<InstrumentRow>,
    pub first_day: String,
    pub last_day: String,
}
impl Returns for GetPrices {
    type Output = Vec<DayPrice>;
    type Error = Error;
}
#[data]
pub struct DayPrice {
    pub day: String,
    pub price: i64,
}

#[method("fincal.loan.list", public, tool = false)]
pub struct ListLoans {
    pub who: Who,
}
impl Returns for ListLoans {
    type Output = Vec<LoanInfo>;
    type Error = Error;
}
#[data]
pub struct LoanInfo {
    pub loan: LoanRow,
    pub owed: i64,
    pub paid: i64,
    pub interest_paid: i64,
    pub free_on: Option<String>,
    pub interest_left: Option<i64>,
}
#[method("fincal.loan.save", public, tool = false)]
pub struct SaveLoan {
    pub loan: LoanRow,
    pub pay_from: Option<Id<AccountRow>>,
}
impl Returns for SaveLoan {
    type Output = ();
    type Error = Error;
}
#[method("fincal.loan.delete", public, tool = false)]
pub struct DeleteLoan {
    pub id: Id<LoanRow>,
}
impl Returns for DeleteLoan {
    type Output = ();
    type Error = Error;
}
#[method("fincal.loan.schedule", public, tool = false)]
pub struct LoanSchedule {
    pub id: Id<LoanRow>,
    pub extra: i64,
    pub once: i64,
}
impl Returns for LoanSchedule {
    type Output = Vec<LoanMonth>;
    type Error = Error;
}
#[data]
pub struct LoanMonth {
    pub month: String,
    pub interest: i64,
    pub principal: i64,
    pub owed: i64,
}

#[method("fincal.report.net_worth", public, tool = false)]
pub struct GetNetWorth {
    pub who: Who,
    pub first_day: String,
    pub last_day: String,
}
impl Returns for GetNetWorth {
    type Output = Vec<NetWorthDay>;
    type Error = Error;
}
#[data]
pub struct NetWorthDay {
    pub day: String,
    pub cash: i64,
    pub cards: i64,
    pub loans: i64,
    pub holdings: Vec<KindValue>,
    pub total: i64,
}
#[method("fincal.report.spending", public, tool = false)]
pub struct GetSpending {
    pub who: Who,
    pub first_month: String,
    pub last_month: String,
}
impl Returns for GetSpending {
    type Output = Vec<SpendingCell>;
    type Error = Error;
}
#[data]
pub struct SpendingCell {
    pub month: String,
    pub kind: String,
    pub category: Option<Id<CategoryRow>>,
    pub amount: i64,
}

#[method("fincal.plan.list", public, tool = false)]
pub struct ListPlans {}
impl Returns for ListPlans {
    type Output = Vec<PlanRow>;
    type Error = Error;
}
#[method("fincal.plan.save", public, tool = false)]
pub struct SavePlan {
    pub plan: PlanRow,
}
impl Returns for SavePlan {
    type Output = ();
    type Error = Error;
}
#[method("fincal.plan.delete", public, tool = false)]
pub struct DeletePlan {
    pub id: Id<PlanRow>,
}
impl Returns for DeletePlan {
    type Output = ();
    type Error = Error;
}
#[method("fincal.plan.calculate", public, tool = false)]
pub struct Calculate {
    pub input: PlanInput,
}
impl Returns for Calculate {
    type Output = PlanResult;
    type Error = Error;
}
/// Standalone financial calculators. Inputs use the same integer units as stored rows; `months`,
/// `years`, `rate` and `inflation` are explicit. `name` is one of emi, sip, single, fd, rd, goal,
/// withdrawal, fire, cagr, inflation, card_debt or ppf.
#[method("fincal.calculator.calculate", public, tool = false)]
pub struct CalculateFinance {
    pub name: String,
    pub input: CalculatorInput,
}
impl Returns for CalculateFinance {
    type Output = CalculatorResult;
    type Error = Error;
}
#[data]
#[derive(Default)]
pub struct CalculatorInput {
    pub principal: i64,
    pub monthly: i64,
    pub rate: i64,
    pub inflation: i64,
    pub months: u32,
    pub years: u32,
    pub target: i64,
    pub current: i64,
    pub annual: i64,
    pub step_up: i64,
    pub age: u32,
    pub retire_at: u32,
    pub live_until: u32,
    pub times: u32,
    pub extra: i64,
}
#[data]
pub struct CalculatorResult {
    /// The primary answer: EMI, required saving, future value, corpus, or adjusted value.
    pub amount: i64,
    pub total: i64,
    pub interest: i64,
    pub months: Option<u32>,
    pub years: Vec<CalculatorYear>,
}
#[data]
pub struct CalculatorYear {
    pub year: u32,
    pub invested: i64,
    pub interest: i64,
    pub value: i64,
}
#[data]
pub struct PlanResult {
    pub needed: i64,
    pub expected: i64,
    pub monthly_saving: i64,
    pub gone_at: Option<u32>,
    pub years: Vec<PlanYear>,
}
#[data]
pub struct PlanYear {
    pub age: u32,
    pub year: u32,
    pub saved: i64,
    pub spent: i64,
    pub big_expenses: i64,
    pub balance: i64,
    pub real_balance: i64,
}

#[method("fincal.suggestion.list", public, tool = false)]
pub struct ListSuggestions {
    pub state: String,
    pub after: Option<String>,
    pub count: u32,
}
impl Returns for ListSuggestions {
    type Output = SuggestionPage;
    type Error = Error;
}
#[data]
pub struct SuggestionPage {
    pub suggestions: Vec<SuggestionInfo>,
    pub next: Option<String>,
    /// Exact number in this state for the current user, including rows beyond this page.
    pub total: u64,
}
#[data]
pub struct SuggestionInfo {
    pub suggestion: SuggestionRow,
    pub like: Vec<TransactionInfo>,
}
#[method("fincal.suggestion.accept", public, tool = false)]
pub struct AcceptSuggestions {
    pub ids: Vec<Id<SuggestionRow>>,
}
impl Returns for AcceptSuggestions {
    type Output = Vec<TransactionInfo>;
    type Error = Error;
}
#[method("fincal.suggestion.save", public, tool = false)]
pub struct SaveSuggestion {
    pub suggestion: SuggestionRow,
}
impl Returns for SaveSuggestion {
    type Output = ();
    type Error = Error;
}
#[method("fincal.suggestion.join", public, tool = false)]
pub struct JoinSuggestion {
    pub id: Id<SuggestionRow>,
    pub transaction: Id<TransactionRow>,
}
impl Returns for JoinSuggestion {
    type Output = ();
    type Error = Error;
}
#[method("fincal.suggestion.dismiss", public, tool = false)]
pub struct DismissSuggestions {
    pub ids: Vec<Id<SuggestionRow>>,
    pub back: bool,
}
impl Returns for DismissSuggestions {
    type Output = ();
    type Error = Error;
}

#[event("fincal.transaction_added")]
pub struct TransactionAdded {
    pub transaction: Id<TransactionRow>,
    pub account: Id<AccountRow>,
}
#[event("fincal.budget_exceeded")]
pub struct BudgetExceeded {
    pub budget: Id<BudgetRow>,
    pub month: String,
}

#[job("fincal.fetch_prices", minutes = 10)]
pub struct FetchPrices {
    pub source: String,
    pub day: String,
}
#[job("fincal.fetch_history", minutes = 30)]
pub struct FetchHistory {
    pub instrument: Id<InstrumentRow>,
    pub after: Option<String>,
}
#[job("fincal.net_worth", minutes = 30)]
pub struct UpdateNetWorth {
    pub owner: UserId,
    pub since: String,
}
