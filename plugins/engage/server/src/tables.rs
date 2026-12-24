//! Notes for talking to providers. Nobody sees them but this plugin.
use engage_api::{AccountRow, CalendarRow, ContactRow, Contract, DraftRow, EventRow, MessageRow, ThreadRow};
use twodb_contract::prelude::*;

/// Which mails were taken over already. Stays when the mail is deleted here, so it does not come back.
#[table(visible = "server", index = "account_id, header_id")]
pub struct FetchedRow {
    #[id]
    pub account_id: Id<AccountRow>,
    /// The id at the provider, or one of ours, which begins with `engage:`.
    #[id]
    pub remote_id: String,
    /// The `Message-ID`, or for a mail we sent, the one we gave it.
    pub header_id: String,
    #[index]
    pub message_id: Option<Id<MessageRow>>,
    /// The original is in the storage.
    pub stored: bool,
}

/// How far each kind of data was read.
#[table(visible = "server")]
pub struct CursorRow {
    #[id]
    pub account_id: Id<AccountRow>,
    /// mail, old_mail, compare; later calendar/<id>, contacts
    #[id]
    pub what: String,
    /// `None`: from the beginning.
    pub cursor: Option<String>,
    /// There is nothing more to read.
    pub done: bool,
    /// When it was asked the last time, also without success.
    pub checked_at: i64,
    /// One after the other, without a success in between.
    pub failures: i64,
    /// Not before this time.
    pub next_at: i64,
}

/// The conversation a `Message-ID` belongs to, also if we do not have that mail.
#[table(visible = "server")]
pub struct MentionRow {
    #[id]
    pub account_id: Id<AccountRow>,
    #[id]
    pub header_id: String,
    #[index]
    pub thread_id: Id<ThreadRow>,
}

/// What finding a conversation and answering a mail need. Has the id of its message.
#[table(visible = "server", index = "account_id, subject, at")]
pub struct HeadRow {
    pub id: Id<MessageRow>,
    pub account_id: Id<AccountRow>,
    /// Without `Re:` and the like.
    pub subject: String,
    pub at: i64,
    pub refers_to: Json<Vec<String>>,
}

/// Since when something is in the trash or in spam.
#[table(visible = "server")]
pub struct BinRow {
    /// thread, message
    #[id]
    pub what: String,
    #[id]
    pub id: String,
    #[index]
    pub since: i64,
}

/// So that a mail is never sent twice. Stays when the draft is deleted.
#[table(visible = "server")]
pub struct SendRow {
    pub id: Id<DraftRow>,
    /// making: its files are still being saved, for `engage.mail.send`
    /// waiting: it was not sent yet
    /// began: it may have been sent
    /// sent: only the copy for the user is missing
    /// done: all of it
    /// idle: the user decides what happens next
    #[index]
    pub state: String,
    /// Ours, without `<>`.
    pub header_id: String,
    /// What the provider made of it, if that is something else.
    pub sent_as: Option<String>,
    pub remote_id: Option<String>,
    /// The first try.
    pub first_at: i64,
    /// When it was given to the provider the last time. Also the date in the mail.
    pub began_at: i64,
    pub failures: i64,
    pub next_at: i64,
}

/// An event, and what it is at the provider or behind a link.
#[table(visible = "server")]
pub struct RemoteEventRow {
    #[id]
    pub calendar_id: Id<CalendarRow>,
    #[id]
    pub remote_id: String,
    #[index]
    pub event_id: Id<EventRow>,
    pub version: String,
    /// Of the content both sides had last. If it is the same, there is nothing to send.
    pub hash: String,
}

#[table(visible = "server")]
pub struct RemoteContactRow {
    #[id]
    pub account_id: Id<AccountRow>,
    #[id]
    pub remote_id: String,
    #[index]
    pub contact_id: Id<ContactRow>,
    pub version: String,
    pub hash: String,
}
