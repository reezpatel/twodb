//! What apps keep offline. The rules behind it are in the README.
use crate::Contract;
use twodb_contract::prelude::*;

/// The space is the one of the account and never changes.
#[table(sync, spaces, visible = "owner", owner = "owner_id")]
pub struct AccountRow {
    pub id: Id<AccountRow>,
    pub owner_id: UserId,
    /// gmail, imap; later outlook
    pub provider: String,
    pub address: String,
    pub name: String,
    pub color: String,
    pub signature: String,
    pub calendars: bool,
    pub contacts: bool,
    /// all, important, none
    pub notify: String,
    /// Server: connecting, importing, ready, needs_sign_in, failed, removing
    pub state: String,
    pub problem: Option<String>,
    /// Server: why calendars or contacts are not kept the same: `needs_permission` if the user has not allowed it at the
    /// provider, or a text for the user. Mail goes on working.
    pub calendars_problem: Option<String>,
    pub contacts_problem: Option<String>,
    /// Server: when the access ends, if the provider limits it.
    pub access_until: Option<i64>,
    /// Server: how many old mails are here, of how many.
    pub imported: i64,
    pub to_import: i64,
    pub created_at: i64,
}

#[table(sync, visible = "parent(AccountRow, account_id)")]
pub struct IdentityRow {
    #[id]
    pub account_id: Id<AccountRow>,
    #[id]
    pub id: Id<IdentityRow>,
    pub address: String,
    pub name: String,
    pub signature: Option<String>,
}

#[table(sync, visible = "owner", owner = "owner_id")]
pub struct LabelRow {
    pub id: Id<LabelRow>,
    pub owner_id: UserId,
    pub name: String,
    pub color: String,
    /// Shown inside another one.
    pub inside: Option<Id<LabelRow>>,
    pub position: f64,
}

#[table(
    sync,
    visible = "owner",
    owner = "owner_id",
    index = "owner_id, place, last_at, account_id, last_in_at, seen_at",
    index = "owner_id, starred, last_at",
    index = "owner_id, last_at",
    index = "owner_id, snoozed_until"
)]
pub struct ThreadRow {
    pub id: Id<ThreadRow>,
    pub owner_id: UserId,
    #[index]
    pub account_id: Id<AccountRow>,

    // Server
    pub subject: String,
    pub snippet: String,
    pub people: Json<Vec<Person>>,
    pub messages: i64,
    pub has_files: bool,
    pub has_sent: bool,
    pub last_at: i64,
    /// The newest one from somebody else.
    pub last_in_at: i64,

    // The user
    /// inbox, archive, spam, trash
    pub place: String,
    /// `last_at` as the user saw it when moving the conversation. A newer mail brings it back.
    pub placed_for: i64,
    /// Unread if `last_in_at` is later.
    pub seen_at: i64,
    pub starred: bool,
    pub muted: bool,
    pub snoozed_until: Option<i64>,
}

#[table(sync, visible = "parent(ThreadRow, thread_id)", index = "label_id, thread_id")]
pub struct ThreadLabelRow {
    #[id]
    pub thread_id: Id<ThreadRow>,
    #[id]
    pub label_id: Id<LabelRow>,
}

/// Server, except `trashed`.
#[table(sync, visible = "owner", owner = "owner_id", index = "owner_id, thread_id, at", index = "owner_id, at")]
pub struct MessageRow {
    pub id: Id<MessageRow>,
    pub owner_id: UserId,
    pub account_id: Id<AccountRow>,
    pub thread_id: Id<ThreadRow>,
    /// in, out
    pub direction: String,
    /// `Message-ID` of the mail.
    #[index]
    pub header_id: String,
    pub sender: Json<Person>,
    pub recipients: Json<Vec<Person>>,
    pub cc: Json<Vec<Person>>,
    pub bcc: Json<Vec<Person>>,
    pub reply_to: Json<Vec<Person>>,
    pub subject: String,
    pub snippet: String,
    pub at: i64,
    pub size: i64,
    /// Whether SPF, DKIM and DMARC say that the sender is real: pass, fail, unknown
    pub verified: String,
    pub unsubscribe: Option<String>,
    pub invite: Json<Option<Invite>>,
    /// The original mail, complete.
    pub original: Option<FileId>,
    pub trashed: bool,
}

/// Has the id of its message. Server.
#[table(sync, visible = "owner", owner = "owner_id")]
pub struct MessageBodyRow {
    pub id: Id<MessageRow>,
    pub owner_id: UserId,
    pub text: String,
    /// Without scripts, forms and anything else that is dangerous.
    pub html: Option<String>,
    /// Longer than 1 MB. The rest is in the original.
    pub cut: bool,
}

#[table(sync, visible = "parent(MessageRow, message_id)")]
pub struct AttachmentRow {
    #[id]
    pub message_id: Id<MessageRow>,
    #[id]
    pub id: Id<AttachmentRow>,
    pub name: String,
    pub kind: String,
    pub size: i64,
    /// For pictures inside the text.
    pub content_id: Option<String>,
    /// Taken out of the original when it is first opened.
    pub file: Option<FileId>,
}

#[table(sync, visible = "owner", owner = "owner_id")]
pub struct DraftRow {
    pub id: Id<DraftRow>,
    pub owner_id: UserId,
    #[index]
    pub account_id: Id<AccountRow>,
    pub identity_id: Option<Id<IdentityRow>>,
    /// The mail it answers or forwards.
    pub about: Option<Id<MessageRow>>,
    /// new, reply, forward
    pub kind: String,
    pub recipients: Json<Vec<Person>>,
    pub cc: Json<Vec<Person>>,
    pub bcc: Json<Vec<Person>>,
    pub subject: String,
    pub html: String,
    /// App: draft, queued. Server: sending, sent, failed, unsure
    pub state: String,
    pub send_at: Option<i64>,
    pub problem: Option<String>,
    pub edited_at: i64,
}

#[table(sync, visible = "parent(DraftRow, draft_id)")]
pub struct DraftFileRow {
    #[id]
    pub draft_id: Id<DraftRow>,
    #[id]
    pub id: Id<DraftFileRow>,
    pub name: String,
    pub kind: String,
    pub size: i64,
    pub content_id: Option<String>,
    pub file: Option<FileId>,
    /// Instead of `file`, when forwarding: a file belongs to one row, so the server copies it.
    pub copy_of: Option<Id<AttachmentRow>>,
}

#[table(sync, visible = "owner", owner = "owner_id")]
pub struct RuleRow {
    pub id: Id<RuleRow>,
    pub owner_id: UserId,
    /// Without one, for all accounts.
    pub account_id: Option<Id<AccountRow>>,
    pub name: String,
    pub conditions: Json<Vec<Condition>>,
    pub actions: Json<Vec<Action>>,
    pub active: bool,
    pub position: f64,
}

/// Every address the user had mail with. For suggestions while typing, and decisions about a sender.
#[table(sync, visible = "owner", owner = "owner_id")]
pub struct SenderRow {
    /// `Id::derived` from user and address.
    pub id: Id<SenderRow>,
    pub owner_id: UserId,
    #[index]
    pub address: String,
    pub name: String,
    pub written: i64,
    pub last_at: i64,
    pub show_images: bool,
    pub blocked: bool,
}

/// Its space: the one of the account, or chosen by the user.
#[table(sync, spaces, visible = "members(CalendarMemberRow, calendar_id)")]
pub struct CalendarRow {
    pub id: Id<CalendarRow>,
    pub owner_id: UserId,
    /// Without one, it is a calendar of TwoDB.
    pub account_id: Option<Id<AccountRow>>,
    pub name: String,
    pub color: String,
    pub time_zone: String,
    /// Also for people who join the workspace later. Never with an account.
    pub for_everybody: bool,
    /// Added by a link, or one at Google that can only be read. Server.
    pub read_only: bool,
    /// Server: comes from a link. The link itself is in the encrypted store.
    pub from_link: bool,
    /// Server: when it was read, and why that failed.
    pub checked_at: Option<i64>,
    pub problem: Option<String>,
}

/// Who has a calendar, and how they want to see it.
#[table(sync, visible = "members(CalendarMemberRow, calendar_id)", owner = "user_id")]
pub struct CalendarMemberRow {
    #[id]
    pub calendar_id: Id<CalendarRow>,
    #[id]
    pub user_id: UserId,
    pub color: Option<String>,
    pub shown: bool,
    /// Minutes before, for events without their own.
    pub reminders: Json<Vec<u32>>,
}

#[table(sync, visible = "members(CalendarMemberRow, calendar_id)", index = "calendar_id, over_at")]
pub struct EventRow {
    /// Of a changed occurrence: `EventRow::occurrence_id`.
    pub id: Id<EventRow>,
    pub calendar_id: Id<CalendarRow>,
    /// The id the event has in every calendar program.
    #[index]
    pub uid: String,
    pub title: String,
    pub description: String,
    pub location: String,
    pub link: Option<String>,
    /// For whole days: midnight UTC of the first day, and of the day after the last one.
    pub all_day: bool,
    pub starts_at: i64,
    pub ends_at: i64,
    pub time_zone: String,
    /// RRULE, e.g. `FREQ=WEEKLY;BYDAY=MO`
    pub repeats: Option<String>,
    /// Starts of the days that are left out.
    pub skipped: Json<Vec<i64>>,
    /// The end of the last one, far in the future if it never ends. For finding a week quickly.
    #[index]
    pub over_at: i64,
    /// One changed occurrence: the event it belongs to, and when it should have started. If its state is `cancelled`, this
    /// day is left out, as in `skipped`.
    #[index]
    pub series_id: Option<Id<EventRow>>,
    pub instead_of: Option<i64>,
    /// confirmed, tentative, cancelled
    pub state: String,
    pub busy: bool,
    pub organizer: Json<Option<Person>>,
    pub guests: Json<Vec<Guest>>,
    pub reminders: Json<Option<Vec<u32>>>,
    pub edited_at: i64,
}

#[table(sync, visible = "owner", owner = "owner_id")]
pub struct ContactRow {
    pub id: Id<ContactRow>,
    pub owner_id: UserId,
    /// With one, it is kept the same in this account.
    pub account_id: Option<Id<AccountRow>>,
    /// twodb, account, phone. Those of the phone can only be read.
    pub source: String,
    pub name: String,
    pub first_name: String,
    pub last_name: String,
    pub company: String,
    pub job: String,
    pub notes: String,
    pub birthday: Option<String>,
    pub photo: Option<FileId>,
    pub starred: bool,
    pub edited_at: i64,
}

#[table(sync, visible = "parent(ContactRow, contact_id)")]
pub struct ContactValueRow {
    #[id]
    pub contact_id: Id<ContactRow>,
    #[id]
    pub id: Id<ContactValueRow>,
    /// email, phone, address, web
    pub kind: String,
    pub label: String,
    pub value: String,
    /// For comparing: small letters, or a number such as +919876543210.
    #[index]
    pub plain: String,
}

#[table(sync, visible = "owner", owner = "owner_id")]
pub struct ContactGroupRow {
    pub id: Id<ContactGroupRow>,
    pub owner_id: UserId,
    pub name: String,
}

#[table(sync, visible = "parent(ContactRow, contact_id)")]
pub struct ContactInGroupRow {
    #[id]
    pub contact_id: Id<ContactRow>,
    #[id]
    pub group_id: Id<ContactGroupRow>,
}

/// A SIM in a phone.
#[table(sync, spaces, visible = "owner", owner = "owner_id")]
pub struct SmsLineRow {
    pub id: Id<SmsLineRow>,
    pub owner_id: UserId,
    /// The phone that sends for this line, as the app calls itself.
    pub device: String,
    pub phone: String,
    pub sim: String,
    pub number: String,
    pub color: String,
    /// The phone was last connected.
    #[merge(max)]
    pub seen_at: i64,
}

#[table(sync, visible = "parent(SmsThreadRow, thread_id)", index = "label_id, thread_id")]
pub struct SmsThreadLabelRow {
    #[id]
    pub thread_id: Id<SmsThreadRow>,
    #[id]
    pub label_id: Id<LabelRow>,
}

#[table(sync, visible = "owner", owner = "owner_id", index = "owner_id, place, last_at")]
pub struct SmsThreadRow {
    /// `SmsThreadRow::id_of`, so phone and server make the same one.
    pub id: Id<SmsThreadRow>,
    pub owner_id: UserId,
    #[index]
    pub line_id: Id<SmsLineRow>,
    /// In the form for comparing, such as +919876543210, and in order.
    pub numbers: Json<Vec<String>>,
    pub snippet: String,
    #[index]
    #[merge(max)]
    pub last_at: i64,
    #[merge(max)]
    pub last_in_at: i64,
    /// inbox, archive, spam, trash
    pub place: String,
    pub placed_for: i64,
    pub seen_at: i64,
    pub starred: bool,
    pub muted: bool,
}

#[table(sync, visible = "owner", owner = "owner_id", index = "owner_id, at", index = "state, at")]
pub struct SmsRow {
    /// Of one that the phone has: `SmsRow::id_of`, so importing twice does nothing.
    pub id: Id<SmsRow>,
    pub owner_id: UserId,
    pub line_id: Id<SmsLineRow>,
    #[index]
    pub thread_id: Id<SmsThreadRow>,
    /// in, out
    pub direction: String,
    /// Who wrote it, or who gets it. If it goes to several, all of them with commas.
    pub number: String,
    pub body: String,
    #[index]
    pub at: i64,
    /// received; queued, sending, sent, delivered, failed, unsure
    pub state: String,
    pub problem: Option<String>,
    /// A code for signing in somewhere.
    pub code: Option<String>,
}

/// Pictures and other parts of an MMS.
#[table(sync, visible = "parent(SmsRow, sms_id)")]
pub struct SmsFileRow {
    #[id]
    pub sms_id: Id<SmsRow>,
    #[id]
    pub id: Id<SmsFileRow>,
    pub kind: String,
    pub size: i64,
    pub file: FileId,
}

#[table(sync, visible = "owner", owner = "owner_id")]
pub struct PreferenceRow {
    /// `Id::derived` from the user.
    pub id: Id<PreferenceRow>,
    pub owner_id: UserId,
    pub default_account: Option<Id<AccountRow>>,
    pub default_calendar: Option<Id<CalendarRow>>,
    /// Seconds in which sending can be undone.
    pub undo_seconds: i64,
    pub time_zone: String,
    pub week_starts: String,
    pub swipe_left: String,
    pub swipe_right: String,
}

impl EventRow {
    /// The id of the changed occurrence of a series that should have started at this time. The same on all devices.
    pub fn occurrence_id(series: Id<EventRow>, instead_of: i64) -> Id<EventRow> {
        Id::derived("engage.occurrence", &format!("{series}/{instead_of}"))
    }
}
impl SmsThreadRow {
    /// `numbers` in the form for comparing. Their order makes no difference.
    pub fn id_of(line: Id<SmsLineRow>, numbers: &[String]) -> Id<SmsThreadRow> {
        let mut all = numbers.to_vec();
        all.sort();
        all.dedup();
        Id::derived("engage.sms_thread", &format!("{line}/{}", all.join(",")))
    }
}
impl SmsRow {
    pub fn id_of(line: Id<SmsLineRow>, direction: &str, number: &str, at: i64, body: &str) -> Id<SmsRow> {
        Id::derived("engage.sms", &format!("{line}/{direction}/{number}/{at}/{body}"))
    }
}

#[data]
#[derive(Default)]
pub struct Person {
    pub name: String,
    pub address: String,
}

#[data]
pub struct Guest {
    pub person: Person,
    pub answer: Answer,
    pub optional: bool,
}

#[data]
pub enum Answer {
    Waiting,
    Yes,
    No,
    Maybe,
}

/// An invitation that came by mail.
#[data]
pub struct Invite {
    pub uid: String,
    pub cancelled: bool,
    pub title: String,
    pub starts_at: i64,
    pub event_id: Option<Id<EventRow>>,
}

#[data]
pub struct Condition {
    pub field: Field,
    pub has: String,
}

#[data]
pub enum Field {
    From,
    To,
    Subject,
    Text,
    HasFile,
}

#[data]
pub enum Action {
    Label { label: Id<LabelRow> },
    Archive,
    Trash,
    Spam,
    Star,
    MarkRead,
    Mute,
}
