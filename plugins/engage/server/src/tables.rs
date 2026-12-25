//! Notes for talking to providers. Nobody sees them but this plugin.
use engage_api::{AccountRow, CalendarRow, ContactGroupRow, ContactRow, Contract, DraftRow, EventRow, MessageRow, ThreadRow};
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
    /// mail, old_mail, compare, calendars (only when they were read), contacts, access. And `refused/..`: when the provider
    /// did not take a change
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

/// Since when something is in the trash or in spam, or an SMS is being sent.
#[table(visible = "server")]
pub struct BinRow {
    /// thread, message, sms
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

/// An event, and what it is at the provider or behind a link. With an empty version, it is being made there.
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
    /// The address of the picture that was fetched last, and of one that still has to be.
    pub photo: Option<String>,
    pub new_photo: Option<String>,
}

/// Where a calendar comes from: a provider, or a link. The link itself is in the encrypted store.
#[table(visible = "server")]
pub struct SourceRow {
    pub id: Id<CalendarRow>,
    #[index]
    pub account_id: Option<Id<AccountRow>>,
    /// The id at the provider.
    pub remote_id: String,
    /// How far it was read. Of a link: the `etag`.
    pub cursor: Option<String>,
    /// Of a link: not before this time.
    pub next_at: i64,
}

/// What was changed here and still has to go to the provider.
#[table(visible = "server")]
pub struct PushRow {
    /// event, contact: the id is that of the row. no_event, no_contact: it was deleted, and the id is one of ours.
    #[id]
    pub what: String,
    #[id]
    pub id: String,
    #[index]
    pub account_id: Id<AccountRow>,
    pub calendar_id: Option<Id<CalendarRow>>,
    /// Of an event, also after it was deleted here.
    #[index]
    pub event_id: Option<Id<EventRow>>,
    /// Of something that was deleted.
    pub remote_id: String,
    /// When the user changed it. The later change wins.
    pub at: i64,
    /// Another one after each change, so that one made meanwhile is not taken for sent.
    pub turn: i64,
    /// The guests get a mail.
    pub tell: bool,
    /// A new contact was handed over, and nobody knows whether it arrived.
    pub began: bool,
    pub failures: i64,
    pub next_at: i64,
}

/// A group at the provider, and the one it is here.
#[table(visible = "server")]
pub struct RemoteGroupRow {
    #[id]
    pub account_id: Id<AccountRow>,
    #[id]
    pub remote_id: String,
    #[index]
    pub group_id: Id<ContactGroupRow>,
    pub name: String,
}

/// An invitation that came by mail. Has the id of its message.
#[table(visible = "server", index = "owner_id, uid, at")]
pub struct InviteRow {
    pub id: Id<MessageRow>,
    pub owner_id: UserId,
    #[index]
    pub account_id: Id<AccountRow>,
    pub uid: String,
    /// Who sent the mail. Only they can change it later.
    pub sender: String,
    pub sequence: i64,
    pub at: i64,
}

/// The part for calendar programs in a mail that is being sent. Has the id of its draft.
#[table(visible = "server")]
pub struct DraftInviteRow {
    pub id: Id<DraftRow>,
    pub method: String,
    pub text: String,
}
