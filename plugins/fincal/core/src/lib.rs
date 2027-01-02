#![doc = include_str!("../README.md")]

pub mod accounts;
pub mod calculations;
pub mod calculators;
pub mod checks;
pub mod dates;
pub mod holdings;
pub mod migration;
pub mod mutations;
pub mod plans;
pub mod repeats;
pub mod reports;
pub mod store;
pub mod suggestions;
pub mod wealth;

use fincal_api::*;
use std::{borrow::Cow, time::SystemTime};
use twodb_contract::prelude::*;

pub fn now() -> i64 {
    SystemTime::now().duration_since(SystemTime::UNIX_EPOCH).map_or(0, |d| d.as_millis() as i64)
}
pub fn error(code: &'static str, message: impl Into<Cow<'static, str>>) -> Error {
    Error::new(code, message)
}
pub fn invalid(message: impl Into<Cow<'static, str>>) -> Error {
    error("fincal.invalid", message)
}
pub fn not_found() -> Error {
    error("fincal.not_found", "It does not exist.")
}
pub fn not_yours() -> Error {
    error("fincal.not_yours", "This belongs to somebody else.")
}
pub fn server_only() -> Error {
    error("fincal.server_only", "Only the Fincal server may change this.")
}
pub fn preference_id(user: UserId) -> Id<PreferenceRow> {
    Id::derived("fincal.preference", &user.to_string())
}
pub fn setting_id() -> Id<SettingRow> {
    Id::derived("fincal.setting", "setting")
}
pub fn payee_id(name: &str) -> Id<PayeeRow> {
    Id::derived("fincal.payee", &name.trim().to_lowercase())
}
pub fn budget_id(category: Id<CategoryRow>, since: &str) -> Id<BudgetRow> {
    Id::derived("fincal.budget", &format!("household/{category}/{since}"))
}
pub fn net_worth_id(owner: UserId, day: &str) -> Id<NetWorthRow> {
    Id::derived("fincal.net_worth", &format!("{owner}/{day}"))
}
pub fn repeat_transaction_id(repeat: Id<RepeatRow>, day: &str) -> Id<TransactionRow> {
    Id::derived("fincal.repeat_transaction", &format!("{repeat}/{day}"))
}
pub fn repeat_suggestion_id(repeat: Id<RepeatRow>, day: &str) -> Id<SuggestionRow> {
    Id::derived("fincal.repeat_suggestion", &format!("{repeat}/{day}"))
}
pub fn transfer_suggestion_id(transaction: Id<TransactionRow>) -> Id<SuggestionRow> {
    Id::derived("fincal.transfer_suggestion", &transaction.to_string())
}

pub fn month_of(day: &str) -> Result<String> {
    dates::day(day)?;
    Ok(day[..7].into())
}
pub fn page_size(count: u32) -> usize {
    (if count == 0 { 100 } else { count }).clamp(1, 500) as usize
}
pub fn round(value: f64) -> i64 {
    if !value.is_finite() {
        return 0;
    }
    let rounded = value.round();
    rounded.clamp(i64::MIN as f64, i64::MAX as f64) as i64
}
pub fn includes(who: &Who, owner: UserId) -> bool {
    matches!(who, Who::Household) || matches!(who, Who::Person { user } if *user == owner)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn half_is_away_from_zero() {
        assert_eq!([round(1.5), round(-1.5), round(1.49), round(-1.49)], [2, -2, 1, -1]);
    }
}
