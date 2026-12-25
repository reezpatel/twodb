#![doc = include_str!("../README.md")]
mod accounts;
mod calendar;
mod checks;
mod contacts;
mod drafts;
mod events;
mod fetch;
mod files;
mod google_calendar;
mod google_contacts;
mod invites;
mod links;
mod order;
mod outbox;
mod providers;
mod receive;
mod search;
mod send;
mod sms;
mod soon;
mod tables;
mod threads;
mod upkeep;

pub use providers::{Providers, Standard, configure, use_providers};

use engage_api::*;
use engage_core::{mail, provider::ProviderError};
use std::{borrow::Cow, time::SystemTime};
use twodb_sdk::prelude::*;

twodb_sdk::plugin!(Engage, "../plugin.toml");

type Cx = twodb_sdk::prelude::Cx<Engage>;

const MINUTE: i64 = 60_000;
const HOUR: i64 = 60 * MINUTE;
const DAY: i64 = 24 * HOUR;

impl Plugin for Engage {
    fn register(r: &mut Registrar<Self>) {
        r.table::<tables::FetchedRow>();
        r.table::<tables::CursorRow>();
        r.table::<tables::MentionRow>();
        r.table::<tables::HeadRow>();
        r.table::<tables::BinRow>();
        r.table::<tables::SendRow>();
        r.table::<tables::RemoteEventRow>();
        r.table::<tables::RemoteContactRow>();
        r.table::<tables::SourceRow>();
        r.table::<tables::PushRow>();
        r.table::<tables::RemoteGroupRow>();
        r.table::<tables::InviteRow>();
        r.table::<tables::DraftInviteRow>();
        r.search::<MessageRow>()
            .text(MessageRow::SUBJECT)
            .text(MessageRow::SENDER)
            .text(MessageRow::RECIPIENTS)
            .text(MessageRow::CC)
            .text(MessageBodyRow::TEXT);
        r.search::<EventRow>().text(EventRow::TITLE).text(EventRow::LOCATION).text(EventRow::DESCRIPTION).text(EventRow::GUESTS).text(EventRow::ORGANIZER);
        r.search::<ContactRow>().text(ContactRow::NAME).text(ContactRow::COMPANY).text(ContactRow::JOB).text(ContactRow::NOTES);
        r.search::<SmsRow>().text(SmsRow::BODY).text(SmsRow::NUMBER);
        checks::register(r);
        accounts::register(r);
        threads::register(r);
        files::register(r);
        r.method(search::search);
        drafts::register(r);
        send::register(r);
        order::register(r);
        calendar::register(r);
        events::register(r);
        invites::register(r);
        links::register(r);
        google_calendar::register(r);
        soon::register(r);
        contacts::register(r);
        google_contacts::register(r);
        sms::register(r);
        fetch::register(r);
        upkeep::register(r);
    }
}

fn now() -> i64 {
    SystemTime::now().duration_since(SystemTime::UNIX_EPOCH).map_or(0, |d| d.as_millis() as i64)
}
fn error(code: &'static str, message: impl Into<Cow<'static, str>>) -> Error {
    Error::new(code, message)
}
fn not_found() -> Error {
    error("engage.not_found", "It does not exist any more.")
}
fn invalid(why: impl Into<Cow<'static, str>>) -> Error {
    error("engage.invalid", why)
}
/// The codes of the framework mean the same as ours.
fn ours(e: Error) -> Error {
    if e.code == "not_found" { not_found() } else { e }
}
fn needs_permission() -> Error {
    error("engage.needs_permission", "This was not allowed at Google yet. Sign in again and allow it.")
}
fn read_only() -> Error {
    error("engage.read_only", "This can only be read here.")
}
/// For the person who asked.
fn told(e: ProviderError) -> Error {
    match e {
        ProviderError::SignIn => error("engage.needs_sign_in", "This account has to be connected again."),
        ProviderError::NotAllowed => needs_permission(),
        e => error("engage.cannot_connect", e.to_string()),
    }
}
/// Something here did not work, which has nothing to do with the provider. It is tried again.
fn failed(e: Error) -> ProviderError {
    error!(code = %e.code, detail = e.detail, "the server has a problem");
    ProviderError::Connection { why: "the server itself has a problem".into() }
}

/// In a transaction with all rows: the account, if it belongs to this user and is not being removed.
fn my_account(tx: &Tx<Engage>, user: UserId, id: Id<AccountRow>) -> Result<AccountRow> {
    tx.get(&id)?.filter(|a: &AccountRow| a.owner_id == user && a.state != "removing").ok_or_else(not_found)
}
/// The addresses of an account, for comparing.
fn own_addresses(tx: &Tx<Engage>, a: &AccountRow) -> Result<Vec<String>> {
    let more = tx.all(IdentityRow::query().filter(IdentityRow::ACCOUNT_ID.eq(a.id)))?;
    Ok(std::iter::once(plain(&a.address)).chain(more.iter().map(|i| plain(&i.address))).collect())
}
/// All addresses of a user, for comparing.
fn addresses_of(tx: &Tx<Engage>, user: UserId) -> Result<Vec<String>> {
    let mut all = vec![];
    for a in tx.all(AccountRow::query().all_spaces().filter(AccountRow::OWNER_ID.eq(user)).order(AccountRow::CREATED_AT.asc()))? {
        if a.state != "removing" {
            all.extend(own_addresses(tx, &a)?);
        }
    }
    Ok(all)
}
/// When the user has changed something. Clocks of apps can be wrong, and some forget to say it.
fn edited(old: Option<i64>, new: i64) -> i64 {
    if new <= 0 || Some(new) == old || new > now() { now() } else { new }
}
fn plain(address: &str) -> String {
    address.trim().to_lowercase()
}
fn to_core(p: &Person) -> mail::Person {
    mail::Person::new(&p.name, &p.address)
}
fn from_core(p: mail::Person) -> Person {
    Person { name: p.name, address: p.address }
}
fn is_address(a: &str) -> bool {
    mail::is_address(a)
}
/// Work that takes long, but does not wait for anything.
async fn thinking<T: std::marker::Send + 'static>(f: impl FnOnce() -> T + std::marker::Send + 'static) -> Result<T> {
    tokio::task::spawn_blocking(f).await.map_err(|_| Error::internal("reading or writing a mail crashed"))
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
