#![doc = include_str!("../README.md")]
mod activity;
mod boards;
mod checks;
mod find;
mod follow;
mod habits;
mod info;
mod lists;
mod notices;
mod place;
mod tables;
mod tickets;
mod upkeep;

use chrono::{DateTime, NaiveDate, Utc};
use chrono_tz::Tz;
use std::{borrow::Cow, time::SystemTime};
use tacktick_api::*;
use twodb_sdk::prelude::*;

twodb_sdk::plugin!(Tacktick, "../plugin.toml");

type Cx = twodb_sdk::prelude::Cx<Tacktick>;
type Tx<'a> = twodb_sdk::prelude::Tx<'a, Tacktick>;

const MINUTE: i64 = 60_000;
const DAY: i64 = 24 * 60 * MINUTE;

impl Plugin for Tacktick {
    fn register(r: &mut Registrar<Self>) {
        r.table::<tables::CounterRow>();
        r.table::<tables::OldNameRow>();
        r.table::<tables::ToldRow>();
        r.search::<TicketRow>().text(TicketRow::TITLE).text(TicketRow::DESCRIPTION);
        r.search::<CommentRow>().text(CommentRow::TEXT);
        checks::register(r);
        follow::register(r);
        boards::register(r);
        lists::register(r);
        tickets::register(r);
        habits::register(r);
        notices::register(r);
        upkeep::register(r);
    }
}

fn now() -> i64 {
    SystemTime::now().duration_since(SystemTime::UNIX_EPOCH).map_or(0, |d| d.as_millis() as i64)
}
fn error(code: &'static str, message: impl Into<Cow<'static, str>>) -> Error {
    Error::new(code, message)
}
fn invalid(why: impl Into<Cow<'static, str>>) -> Error {
    error("tacktick.invalid", why)
}
/// For something that was given by its id.
fn gone() -> Error {
    error("tacktick.not_found", "It does not exist any more.")
}
/// The codes of the framework mean the same as ours.
fn ours(e: Error) -> Error {
    if e.code == "not_found" { gone() } else { e }
}
/// For messages: what somebody typed can be long.
fn short(text: &str) -> String {
    text.chars().take(100).collect()
}

fn preference_id(user: UserId) -> Id<PreferenceRow> {
    Id::derived("tacktick.preference", &user.to_string())
}
/// Which time it is where the user is. Without a setting, in UTC.
fn local_time(p: Option<&PreferenceRow>) -> DateTime<Tz> {
    Utc::now().with_timezone(&p.and_then(|p| p.time_zone.parse().ok()).unwrap_or(Tz::UTC))
}
fn today_of(tx: &Tx, user: UserId) -> Result<NaiveDate> {
    Ok(local_time(tx.get(&preference_id(user))?.as_ref()).date_naive())
}
fn read_day(text: &str) -> Result<NaiveDate> {
    tacktick_core::day(text).ok_or_else(|| invalid(format!("\"{}\" is no day. One looks like 2026-12-31.", short(text))))
}

/// How many rows a page has.
fn page(count: u32) -> u32 {
    if count == 0 { 100 } else { count.min(500) }
}
/// A place in a list that is sorted by time.
fn token(at: i64, id: impl std::fmt::Display) -> String {
    format!("{at}.{id}")
}
fn wrong_after() -> Error {
    invalid("`after` is not from the last reply.")
}
fn read_token<T>(text: &str) -> Result<(i64, Id<T>)> {
    let (at, id) = text.split_once('.').ok_or_else(wrong_after)?;
    Ok((at.parse().map_err(|_| wrong_after())?, id.parse().map_err(|_| wrong_after())?))
}
