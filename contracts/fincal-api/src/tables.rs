//! Rows available to offline clients. All monetary values are integer paise.
use crate::Contract;
use twodb_contract::prelude::*;

#[table(sync, visible = "workspace", owner = "owner_id", index = "owner_id, archived, place")]
pub struct AccountRow {
    pub id: Id<AccountRow>,
    pub owner_id: UserId,
    /// Whose it is, as the household calls them. Only for showing; empty shows nobody.
    pub holder: Option<String>,
    pub name: String,
    /// bank, card, cash, wallet, other
    pub kind: String,
    pub institution: String,
    pub color: String,
    pub opening: i64,
    pub opened_on: String,
    pub credit_limit: Option<i64>,
    pub statement_day: Option<i64>,
    pub due_day: Option<i64>,
    pub in_net_worth: bool,
    pub place: String,
    pub archived: bool,
}

#[table(sync, visible = "parent(AccountRow, account_id)", index = "account_id, day")]
pub struct ReconciliationRow {
    #[id]
    pub account_id: Id<AccountRow>,
    #[id]
    pub day: String,
    pub balance: i64,
    /// The bank balance less Fincal's balance on this day at reconciliation time.
    pub difference: i64,
}

#[table(sync, visible = "workspace", index = "account_id, day", index = "day, id")]
pub struct TransactionRow {
    pub id: Id<TransactionRow>,
    #[index]
    pub account_id: Id<AccountRow>,
    /// expense, income, transfer
    pub kind: String,
    pub amount: i64,
    #[index]
    pub day: String,
    pub payee_id: Option<Id<PayeeRow>>,
    #[index]
    pub category_id: Option<Id<CategoryRow>>,
    #[index]
    pub to_account_id: Option<Id<AccountRow>>,
    pub accepted: bool,
    #[index]
    pub envelope_id: Option<Id<EnvelopeRow>>,
    #[index]
    pub loan_id: Option<Id<LoanRow>>,
    pub holding_id: Option<Id<HoldingRow>>,
    pub note: String,
    pub method: String,
    pub reference: Option<String>,
    pub repeat_id: Option<Id<RepeatRow>>,
    pub created_at: i64,
    pub edited_at: i64,
}

#[table(sync, visible = "parent(TransactionRow, transaction_id)")]
pub struct TransactionTagRow {
    #[id]
    pub transaction_id: Id<TransactionRow>,
    #[id]
    pub tag: String,
}

#[table(sync, visible = "parent(TransactionRow, transaction_id)", index = "transaction_id, place")]
pub struct TransactionFieldRow {
    #[id]
    pub transaction_id: Id<TransactionRow>,
    #[id]
    pub id: Id<TransactionFieldRow>,
    pub name: String,
    pub value: String,
    pub place: String,
}

#[table(sync, visible = "parent(TransactionRow, transaction_id)")]
pub struct TransactionFileRow {
    #[id]
    pub transaction_id: Id<TransactionRow>,
    #[id]
    pub id: Id<TransactionFileRow>,
    pub name: String,
    pub kind: String,
    pub size: i64,
    pub file: Option<FileId>,
}

#[table(sync, visible = "workspace", index = "kind, archived, place")]
pub struct CategoryRow {
    pub id: Id<CategoryRow>,
    pub name: String,
    pub kind: String,
    pub inside: Option<Id<CategoryRow>>,
    pub color: String,
    pub place: String,
    pub archived: bool,
}

#[table(sync, visible = "workspace")]
pub struct PayeeRow {
    pub id: Id<PayeeRow>,
    #[index]
    pub name: String,
    pub category_id: Option<Id<CategoryRow>>,
}

#[table(sync, visible = "workspace", index = "account_id, paused")]
pub struct RepeatRow {
    pub id: Id<RepeatRow>,
    #[index]
    pub account_id: Id<AccountRow>,
    pub name: String,
    pub kind: String,
    pub amount: i64,
    pub payee_id: Option<Id<PayeeRow>>,
    pub category_id: Option<Id<CategoryRow>>,
    pub to_account_id: Option<Id<AccountRow>>,
    pub envelope_id: Option<Id<EnvelopeRow>>,
    pub loan_id: Option<Id<LoanRow>>,
    pub holding_id: Option<Id<HoldingRow>>,
    pub method: String,
    /// RFC 5545 RRULE without a leading RRULE:.
    pub repeats: String,
    pub starts_on: String,
    pub ends_on: Option<String>,
    pub automatic: bool,
    pub paused: bool,
}

/// A household budget. The `owner_id` column is retained for wire/schema stability, but must be
/// `None`: first-release budgets deliberately have no personal variant.
#[table(sync, visible = "workspace", index = "category_id, since")]
pub struct BudgetRow {
    pub id: Id<BudgetRow>,
    pub owner_id: Option<UserId>,
    #[index]
    pub category_id: Id<CategoryRow>,
    pub since: String,
    pub amount: i64,
}

#[table(sync, visible = "workspace", index = "owner_id, archived, place")]
pub struct EnvelopeRow {
    pub id: Id<EnvelopeRow>,
    pub owner_id: Option<UserId>,
    pub name: String,
    pub color: String,
    pub target: Option<i64>,
    pub monthly: Option<i64>,
    pub place: String,
    pub archived: bool,
}

#[table(sync, visible = "parent(EnvelopeRow, envelope_id)", index = "envelope_id, day")]
pub struct EnvelopeEntryRow {
    #[id]
    pub envelope_id: Id<EnvelopeRow>,
    #[id]
    pub id: Id<EnvelopeEntryRow>,
    pub day: String,
    pub amount: i64,
    pub note: String,
    pub other_id: Option<Id<EnvelopeRow>>,
    pub by_user: Option<UserId>,
}

#[table(sync, visible = "workspace", index = "owner_id, archived, place")]
pub struct GoalRow {
    pub id: Id<GoalRow>,
    pub owner_id: Option<UserId>,
    pub name: String,
    pub color: String,
    pub target: i64,
    pub due_on: Option<String>,
    pub note: String,
    pub place: String,
    pub archived: bool,
}

#[table(sync, visible = "parent(GoalRow, goal_id)", index = "goal_id, day")]
pub struct GoalEntryRow {
    #[id]
    pub goal_id: Id<GoalRow>,
    #[id]
    pub id: Id<GoalEntryRow>,
    pub day: String,
    pub amount: i64,
    pub note: String,
    pub by_user: Option<UserId>,
}

/// An instrument used by a workspace holding. Maintained only by the server.
#[table(sync, visible = "workspace")]
pub struct InstrumentRow {
    pub id: Id<InstrumentRow>,
    pub source: String,
    pub code: String,
    #[index]
    pub isin: Option<String>,
    pub name: String,
    pub price: Option<i64>,
    pub price_on: Option<String>,
    pub before: Option<i64>,
}

#[table(sync, visible = "workspace", owner = "owner_id", index = "owner_id, archived, place")]
pub struct HoldingRow {
    pub id: Id<HoldingRow>,
    pub owner_id: UserId,
    pub kind: String,
    pub name: String,
    pub institution: String,
    #[index]
    pub instrument_id: Option<Id<InstrumentRow>>,
    pub deposit: Json<Option<Deposit>>,
    pub goal_id: Option<Id<GoalRow>>,
    pub retirement: bool,
    pub note: String,
    pub place: String,
    pub archived: bool,
}

#[table(sync, visible = "parent(HoldingRow, holding_id)", index = "holding_id, day, id")]
pub struct TradeRow {
    #[id]
    pub holding_id: Id<HoldingRow>,
    #[id]
    pub id: Id<TradeRow>,
    pub day: String,
    /// buy, sell, bonus, split, dividend, payment, withdrawal, interest
    pub kind: String,
    pub quantity: i64,
    pub price: i64,
    pub amount: i64,
    pub fees: i64,
    pub note: String,
}

#[table(sync, visible = "parent(HoldingRow, holding_id)")]
pub struct HoldingValueRow {
    #[id]
    pub holding_id: Id<HoldingRow>,
    #[id]
    pub day: String,
    pub value: i64,
}

#[table(sync, visible = "workspace", owner = "owner_id", index = "owner_id, archived")]
pub struct LoanRow {
    pub id: Id<LoanRow>,
    pub owner_id: UserId,
    pub name: String,
    pub kind: String,
    pub lender: String,
    pub amount: i64,
    pub balance: i64,
    pub balance_on: String,
    pub rate: i64,
    pub emi: i64,
    pub due_day: i64,
    pub ends_on: Option<String>,
    pub note: String,
    pub archived: bool,
}

/// A server-maintained historical projection. Clients may read but never change it.
#[table(sync, visible = "workspace", index = "owner_id, day")]
pub struct NetWorthRow {
    pub id: Id<NetWorthRow>,
    #[index]
    pub owner_id: UserId,
    #[index]
    pub day: String,
    pub cash: i64,
    pub cards: i64,
    pub loans: i64,
    pub holdings: Json<Vec<KindValue>>,
}

#[table(sync, visible = "workspace", index = "owner_id, place")]
pub struct PlanRow {
    pub id: Id<PlanRow>,
    pub owner_id: Option<UserId>,
    pub name: String,
    pub input: Json<Option<PlanInput>>,
    pub place: String,
    pub edited_at: i64,
}

#[table(sync, visible = "workspace", owner = "owner_id", index = "owner_id, state, day")]
pub struct SuggestionRow {
    pub id: Id<SuggestionRow>,
    pub owner_id: UserId,
    pub source: String,
    pub source_id: String,
    pub account_id: Id<AccountRow>,
    pub kind: String,
    pub amount: i64,
    #[index]
    pub day: String,
    pub to_account_id: Option<Id<AccountRow>>,
    pub payee: String,
    pub category_id: Option<Id<CategoryRow>>,
    pub method: String,
    pub state: String,
    pub transaction_id: Option<Id<TransactionRow>>,
    pub created_at: i64,
}

#[table(sync, visible = "owner", owner = "owner_id")]
pub struct PreferenceRow {
    pub id: Id<PreferenceRow>,
    pub owner_id: UserId,
    pub default_account: Option<Id<AccountRow>>,
    pub time_zone: String,
    pub view: String,
    pub notify_suggestions: bool,
    pub notify_dues: bool,
    pub notify_budgets: bool,
}

#[table(sync, visible = "workspace")]
pub struct SettingRow {
    pub id: Id<SettingRow>,
    pub net_worth_target: Option<i64>,
}

#[table(sync, visible = "owner", owner = "owner_id")]
pub struct ExportRow {
    pub id: Id<ExportRow>,
    pub owner_id: UserId,
    pub file: FileId,
    pub format: String,
    pub created_at: i64,
}

#[data]
#[derive(Default)]
pub struct Deposit {
    pub amount: i64,
    pub rate: u32,
    /// 1, 2, 4 or 12; zero pays interest out instead of compounding it.
    pub times: u32,
    pub starts_on: String,
    pub ends_on: String,
}

#[data]
pub struct KindValue {
    pub kind: String,
    pub value: i64,
}

#[data]
pub enum PlanInput {
    Retirement { input: RetirementInput },
    Finance { input: FinanceInput },
}

#[data]
pub struct RetirementInput {
    pub age: u32,
    pub retire_at: u32,
    pub live_until: u32,
    pub monthly_spending: i64,
    pub monthly_saving: i64,
    pub step_up: u32,
    pub inflation: u32,
    pub return_before: u32,
    pub return_after: u32,
    pub savings: Option<i64>,
}

#[data]
pub struct FinanceInput {
    pub age: u32,
    pub retire_at: u32,
    pub live_until: u32,
    pub monthly_spending: i64,
    pub savings: Option<i64>,
    pub step_up: u32,
    pub step_years: u32,
    pub inflation: u32,
    pub return_before: u32,
    pub return_after: u32,
    pub legacy: i64,
    pub big_expenses: Vec<BigExpense>,
}

#[data]
pub struct BigExpense {
    pub name: String,
    pub amount: i64,
    pub in_years: u32,
}
