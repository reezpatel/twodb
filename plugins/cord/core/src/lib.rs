#![doc = include_str!("../README.md")]
pub mod chats;
pub mod checks;
pub mod info;
pub mod messages;
pub mod migration;
pub mod notify;
pub mod people;
pub mod store;
pub mod text;

use std::{borrow::Cow, time::SystemTime};
use twodb_contract::prelude::*;

pub const MOST_MEMBERS: u64 = 100;
pub const MOST_FILES: u64 = 30;
pub const LARGEST_FILE: i64 = 100 << 20;
pub const MOST_PINS: u64 = 50;
/// Of one person for one message.
pub const MOST_REACTIONS: u64 = 20;
/// Of one person in a minute.
pub const MESSAGES_A_MINUTE: u64 = 60;
pub const REACTIONS_A_MINUTE: u64 = 300;
/// In larger groups, only admins can mention everybody.
pub const ALL_BY_ANYBODY: usize = 20;
const MINUTE: i64 = 60_000;

pub fn now() -> i64 {
    SystemTime::now().duration_since(SystemTime::UNIX_EPOCH).map_or(0, |d| d.as_millis() as i64)
}
pub fn error(code: &'static str, message: impl Into<Cow<'static, str>>) -> Error {
    Error::new(code, message)
}
pub fn invalid(why: impl Into<Cow<'static, str>>) -> Error {
    error("cord.invalid", why)
}
/// Also for what somebody is not allowed to know about.
pub fn not_found() -> Error {
    error("cord.not_found", "It does not exist any more, or you are not in this chat.")
}
pub fn not_admin() -> Error {
    error("cord.not_admin", "Only an admin of the group can do this.")
}
pub fn not_yours() -> Error {
    error("cord.not_yours", "This belongs to somebody else.")
}
pub fn always_two() -> Error {
    error("cord.direct", "This chat always has the same two people.")
}
pub fn too_many(what: impl Into<Cow<'static, str>>) -> Error {
    error("cord.too_many", what)
}
pub fn too_fast() -> Error {
    too_many("That was too much in one minute. Wait a moment.")
}

/// The place in a list after a row: the value it is sorted by, and the id.
fn token(value: i64, id: impl std::fmt::Display) -> String {
    format!("{value}.{id}")
}
fn read_token<T>(text: &str) -> Result<(i64, Id<T>)> {
    let wrong = || invalid("`after` is not from the last reply.");
    let (value, id) = text.split_once('.').ok_or_else(wrong)?;
    Ok((value.parse().map_err(|_| wrong())?, id.parse().map_err(|_| wrong())?))
}
/// How many rows somebody gets who asks for so many. 0: they do not mind.
fn page(count: u32) -> usize {
    if count == 0 { 50 } else { count.min(200) as usize }
}
