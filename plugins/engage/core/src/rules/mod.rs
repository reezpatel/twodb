//! What can be read and changed, and what follows from it. The same code runs on the server and on a device, which bring the
//! rows ([`store`]). A function has the name of what its request does, and takes the request.
pub mod accounts;
pub mod calendars;
pub mod checks;
pub mod contacts;
pub mod drafts;
pub mod events;
pub mod order;
pub mod reminders;
pub mod search;
pub mod sms;
pub mod store;
pub mod threads;

use crate::mail;
use engage_api::*;
use std::{borrow::Cow, time::SystemTime};
use store::Rows;
use twodb_contract::prelude::*;

pub const MINUTE: i64 = 60_000;
pub const HOUR: i64 = 60 * MINUTE;
pub const DAY: i64 = 24 * HOUR;

pub fn now() -> i64 {
    SystemTime::now().duration_since(SystemTime::UNIX_EPOCH).map_or(0, |d| d.as_millis() as i64)
}
pub fn error(code: &'static str, message: impl Into<Cow<'static, str>>) -> Error {
    Error::new(code, message)
}
pub fn not_found() -> Error {
    error("engage.not_found", "It does not exist any more.")
}
pub fn invalid(why: impl Into<Cow<'static, str>>) -> Error {
    error("engage.invalid", why)
}
/// The codes of the framework mean the same as ours.
pub fn ours(e: Error) -> Error {
    if e.code == "not_found" { not_found() } else { e }
}
pub fn read_only() -> Error {
    error("engage.read_only", "This can only be read here.")
}
pub fn already_sent() -> Error {
    error("engage.already_sent", "This mail is on its way already.")
}

/// The addresses of an account, for comparing.
pub fn own_addresses(s: &impl Rows, a: &AccountRow) -> Result<Vec<String>> {
    let more = s.all(IdentityRow::query().filter(IdentityRow::ACCOUNT_ID.eq(a.id)))?;
    Ok(std::iter::once(plain(&a.address)).chain(more.iter().map(|i| plain(&i.address))).collect())
}
/// All addresses of a user, for comparing.
pub fn addresses_of(s: &impl Rows, user: UserId) -> Result<Vec<String>> {
    let mut all = vec![];
    for a in s.all(AccountRow::query().all_spaces().filter(AccountRow::OWNER_ID.eq(user)).order(AccountRow::CREATED_AT.asc()))? {
        if a.state != "removing" {
            all.extend(own_addresses(s, &a)?);
        }
    }
    Ok(all)
}
/// When the user has changed something. Clocks of apps can be wrong, and some forget to say it.
pub fn edited(old: Option<i64>, new: i64) -> i64 {
    if new <= 0 || Some(new) == old || new > now() { now() } else { new }
}
/// An address for comparing.
pub fn plain(address: &str) -> String {
    address.trim().to_lowercase()
}
pub fn to_core(p: &Person) -> mail::Person {
    mail::Person::new(&p.name, &p.address)
}
pub fn from_core(p: mail::Person) -> Person {
    Person { name: p.name, address: p.address }
}
pub fn is_address(a: &str) -> bool {
    mail::is_address(a)
}
pub fn is_bin(place: &str) -> bool {
    place == "trash" || place == "spam"
}
pub fn sender_id(user: UserId, address: &str) -> Id<SenderRow> {
    Id::derived("engage.sender", &format!("{user}/{}", plain(address)))
}
pub fn preference_id(user: UserId) -> Id<PreferenceRow> {
    Id::derived("engage.preference", &user.to_string())
}
/// While somebody types, the last word is not finished. Quotes stay as they are.
pub fn starts_of_words(text: &str) -> String {
    if text.contains('"') {
        return text.into();
    }
    text.split_whitespace().map(|w| if w.ends_with('*') || w.chars().count() < 2 { w.to_string() } else { format!("{w}*") }).collect::<Vec<_>>().join(" ")
}
/// The place in a list after a row: the value it is sorted by, and the id.
pub fn token(value: i64, id: impl std::fmt::Display) -> String {
    format!("{value}.{id}")
}
pub fn read_token<T>(text: &str) -> Result<(i64, Id<T>)> {
    let wrong = || invalid("`after` is not from the last reply.");
    let (value, id) = text.split_once('.').ok_or_else(wrong)?;
    Ok((value.parse().map_err(|_| wrong())?, id.parse().map_err(|_| wrong())?))
}
/// The place of the last one, if there are more.
pub(crate) fn cut<R>(rows: &mut Vec<R>, count: usize, place: impl Fn(&R) -> String) -> Option<String> {
    let more = rows.len() > count;
    rows.truncate(count);
    rows.last().filter(|_| more).map(place)
}
