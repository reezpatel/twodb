#![doc = include_str!("../README.md")]
pub mod browser;
pub mod checks;
pub mod imports;
pub mod lists;
pub mod mutations;
pub mod store;
pub mod url;

pub const MAX_DEPTH: usize = 32;
pub const MAX_URL: usize = 16 * 1024;
pub const MAX_TEXT: usize = 64 * 1024;

pub fn now() -> i64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap_or_default().as_millis().min(i64::MAX as u128) as i64
}
pub fn error(code: &'static str, message: impl Into<String>) -> twodb_contract::Error {
    twodb_contract::Error::new(code, message.into())
}
pub fn invalid(message: impl Into<String>) -> twodb_contract::Error {
    error("keeper.invalid", message)
}
pub fn not_found() -> twodb_contract::Error {
    error("keeper.not_found", "There is no such Keeper entry, or you cannot see it.")
}
pub fn server_only() -> twodb_contract::Error {
    error("keeper.server_only", "This field can only be changed by Keeper on the server.")
}
pub fn line(value: &str, most: usize, what: &str) -> twodb_contract::Result<()> {
    if value.trim().is_empty() {
        return Err(invalid(format!("{what} is missing.")));
    }
    if value.len() > most || value.chars().any(char::is_control) {
        return Err(invalid(format!("{what} is too long or contains control characters.")));
    }
    Ok(())
}
pub fn bounded(value: &str, most: usize, what: &str) -> twodb_contract::Result<()> {
    if value.len() > most { Err(invalid(format!("{what} is too long."))) } else { Ok(()) }
}
pub fn one_of(value: &str, choices: &[&str], what: &str) -> twodb_contract::Result<()> {
    if choices.contains(&value) { Ok(()) } else { Err(invalid(format!("{what} must be one of: {}.", choices.join(", ")))) }
}
pub fn clean_color(value: &str) -> twodb_contract::Result<()> {
    if value.is_empty() || (value.len() == 7 && value.starts_with('#') && value[1..].chars().all(|c| c.is_ascii_hexdigit())) {
        Ok(())
    } else {
        Err(invalid("A color must be empty or #RRGGBB."))
    }
}
pub fn preference_id(user: twodb_contract::UserId) -> twodb_contract::Id<keeper_api::PreferenceRow> {
    twodb_contract::Id::derived("keeper.preference", &user.to_string())
}
