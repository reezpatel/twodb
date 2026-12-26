#![doc = include_str!("../README.md")]
mod accounts;
mod calendar;
mod contacts;
mod drafts;
mod events;
mod fetch;
mod files;
mod google_calendar;
mod google_contacts;
mod invites;
mod links;
mod methods;
mod order;
mod outbox;
mod providers;
mod receive;
mod search;
mod send;
mod sms;
mod soon;
mod store;
mod tables;
mod upkeep;

pub use providers::{Providers, Standard, configure, use_providers};

use engage_api::*;
use engage_core::{provider::ProviderError, rules::{error, not_found}};
use twodb_sdk::prelude::*;

twodb_sdk::plugin!(Engage, "../plugin.toml");

type Cx = twodb_sdk::prelude::Cx<Engage>;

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
        store::register(r);
        methods::register(r);
        accounts::register(r);
        files::register(r);
        r.method(search::search);
        drafts::register(r);
        send::register(r);
        order::register(r);
        invites::register(r);
        links::register(r);
        google_calendar::register(r);
        soon::register(r);
        contacts::register(r);
        google_contacts::register(r);
        fetch::register(r);
        upkeep::register(r);
    }
}

fn needs_permission() -> Error {
    error("engage.needs_permission", "This was not allowed at Google yet. Sign in again and allow it.")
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
/// Work that takes long, but does not wait for anything.
async fn thinking<T: std::marker::Send + 'static>(f: impl FnOnce() -> T + std::marker::Send + 'static) -> Result<T> {
    tokio::task::spawn_blocking(f).await.map_err(|_| Error::internal("reading or writing a mail crashed"))
}
