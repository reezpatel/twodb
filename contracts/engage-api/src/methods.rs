//! What programs can ask, and what is told to other plugins.
use crate::{Contract, tables::*};
use twodb_contract::prelude::*;

/// Everything the menus need, in one call.
#[method("engage.start", public)]
pub struct Start {}
impl Returns for Start { type Output = Overview; type Error = Error; }
#[data]
pub struct Overview {
    pub accounts: Vec<AccountRow>,
    pub identities: Vec<IdentityRow>,
    pub labels: Vec<LabelRow>,
    pub calendars: Vec<CalendarRow>,
    pub calendar_views: Vec<CalendarMemberRow>,
    pub lines: Vec<SmsLineRow>,
    pub groups: Vec<ContactGroupRow>,
    pub preference: Option<PreferenceRow>,
    pub unread: Vec<Unread>,
    /// gmail is missing until the super admin has set it up.
    pub providers: Vec<ProviderInfo>,
}
#[data]
pub struct Unread { pub account: Option<Id<AccountRow>>, pub line: Option<Id<SmsLineRow>>, pub count: u32 }
#[data]
pub struct ProviderInfo { pub id: String, pub label: String, pub ready: bool, pub presets: Vec<ImapPreset> }
/// E.g. Yahoo, with a hint about its app passwords.
#[data]
pub struct ImapPreset { pub id: String, pub label: String, pub imap: MailServer, pub smtp: MailServer, pub hint: String }
#[data]
pub struct MailServer { pub host: String, pub port: u16, pub security: Security }
#[data]
pub enum Security { Tls, StartTls }

#[method("engage.preference.save", public, spaces = "none")]
pub struct SavePreference { pub preference: PreferenceRow }
impl Returns for SavePreference { type Output = (); type Error = Error; }

/// Gives the page at Google where the user agrees. Works for 15 minutes.
#[method("engage.account.begin", public, interactive_only, spaces = "single")]
pub struct BeginAccount {
    pub provider: String,
    /// To sign in again.
    pub account: Option<Id<AccountRow>>,
    /// So the browser returns to the app that asked.
    pub from_app: bool,
    /// Also asks for these. Otherwise for what the account has now; a new one asks for its calendars.
    pub calendars: Option<bool>,
    pub contacts: Option<bool>,
}
impl Returns for BeginAccount { type Output = Begun; type Error = Error; }
#[data]
pub struct Begun { pub id: String, pub url: String }

/// Only by the user who began it.
#[method("engage.account.finish", public, interactive_only, spaces = "none")]
pub struct FinishAccount { pub state: String, pub code: String }
impl Returns for FinishAccount { type Output = AccountRow; type Error = Error; }

/// Signs in to both servers first, so mistakes show up at once.
#[method("engage.account.add_imap", public, interactive_only, spaces = "single")]
pub struct AddImap {
    /// To change the password of an account.
    pub account: Option<Id<AccountRow>>,
    pub address: String,
    pub name: String,
    pub user: String,
    pub password: String,
    pub imap: MailServer,
    pub smtp: MailServer,
}
impl Returns for AddImap { type Output = AccountRow; type Error = Error; }

/// How it was signed in, to fill in the form when the password has changed.
#[method("engage.account.servers", public, interactive_only, spaces = "none")]
pub struct GetServers { pub id: Id<AccountRow> }
impl Returns for GetServers { type Output = ImapServers; type Error = Error; }
#[data]
pub struct ImapServers { pub user: String, pub imap: MailServer, pub smtp: MailServer }

/// Empty fields stay as they are. `engage.needs_permission` if calendars or contacts were not allowed at Google yet:
/// then begin to sign in again with them.
#[method("engage.account.save", public, spaces = "none")]
pub struct SaveAccount {
    pub id: Id<AccountRow>,
    pub name: Option<String>,
    pub color: Option<String>,
    pub signature: Option<String>,
    pub notify: Option<String>,
    pub calendars: Option<bool>,
    pub contacts: Option<bool>,
}
impl Returns for SaveAccount { type Output = AccountRow; type Error = Error; }

/// Looks for new mail now, also in calendars and contacts. For the refresh button.
/// Asking again within 10 seconds does nothing.
#[method("engage.account.refresh", public)]
pub struct RefreshAccounts { pub account: Option<Id<AccountRow>> }
impl Returns for RefreshAccounts { type Output = (); type Error = Error; }

/// Deletes its mail, calendars and contacts here. Nothing changes at the provider.
#[method("engage.account.remove", public, interactive_only, spaces = "none")]
pub struct RemoveAccount { pub id: Id<AccountRow> }
impl Returns for RemoveAccount { type Output = (); type Error = Error; }

#[method("engage.account.save_identity", public, spaces = "none")]
pub struct SaveIdentity { pub identity: IdentityRow }
impl Returns for SaveIdentity { type Output = (); type Error = Error; }

#[method("engage.account.delete_identity", public, spaces = "none")]
pub struct DeleteIdentity { pub account: Id<AccountRow>, pub id: Id<IdentityRow> }
impl Returns for DeleteIdentity { type Output = (); type Error = Error; }

#[method("engage.thread.list", public)]
pub struct ListThreads {
    /// inbox, archive, spam, trash, snoozed, starred, sent, all
    pub view: String,
    pub accounts: Vec<Id<AccountRow>>,
    pub label: Option<Id<LabelRow>>,
    pub unread_only: bool,
    pub after: Option<String>,
    pub count: u32,
}
impl Returns for ListThreads { type Output = ThreadPage; type Error = Error; }
#[data]
pub struct ThreadPage { pub threads: Vec<ThreadInfo>, pub next: Option<String> }
#[data]
pub struct ThreadInfo { pub thread: ThreadRow, pub labels: Vec<Id<LabelRow>>, pub unread: bool }

/// With all mails. Long conversations come with the text of the newest 20 only.
#[method("engage.thread.get", public, spaces = "none")]
pub struct GetThread { pub id: Id<ThreadRow>, pub older_texts: bool }
impl Returns for GetThread { type Output = ThreadDetails; type Error = Error; }
#[data]
pub struct ThreadDetails {
    pub info: ThreadInfo,
    pub messages: Vec<MessageRow>,
    pub bodies: Vec<MessageBodyRow>,
    pub attachments: Vec<AttachmentRow>,
    pub drafts: Vec<DraftRow>,
}

/// Up to 500 at once. All or none.
#[method("engage.thread.change", public, spaces = "none")]
pub struct ChangeThreads {
    pub ids: Vec<Id<ThreadRow>>,
    /// inbox, archive, spam, trash
    pub place: Option<String>,
    pub read: Option<bool>,
    pub starred: Option<bool>,
    pub muted: Option<bool>,
    pub snooze: Option<Snooze>,
    pub add_labels: Vec<Id<LabelRow>>,
    pub remove_labels: Vec<Id<LabelRow>>,
}
impl Returns for ChangeThreads { type Output = (); type Error = Error; }
#[data]
pub enum Snooze { Until { at: i64 }, Never }

/// One mail of a conversation, or back again.
#[method("engage.message.trash", public, spaces = "none")]
pub struct TrashMessage { pub id: Id<MessageRow>, pub back: bool }
impl Returns for TrashMessage { type Output = (); type Error = Error; }

/// A link to the complete mail as a file.
#[method("engage.message.original", public, spaces = "none")]
pub struct OpenOriginal { pub id: Id<MessageRow> }
impl Returns for OpenOriginal { type Output = String; type Error = Error; }

/// A picture from the internet, fetched by the server, so the sender does not learn who looks, or where.
#[method("engage.message.image", public, spaces = "none")]
pub struct LoadImage { pub message: Id<MessageRow>, pub url: String }
impl Returns for LoadImage { type Output = LoadedImage; type Error = Error; }
#[data]
pub struct LoadedImage { pub kind: String, /** base64 */ pub data: String }

/// As the mail offers it: by a request, or by a mail.
#[method("engage.message.unsubscribe", public, interactive_only, spaces = "none")]
pub struct Unsubscribe { pub id: Id<MessageRow> }
impl Returns for Unsubscribe { type Output = (); type Error = Error; }

/// Takes the file out of the original if nobody opened it before. The link works for 5 minutes.
#[method("engage.attachment.open", public, spaces = "none")]
pub struct OpenAttachment { pub message: Id<MessageRow>, pub id: Id<AttachmentRow>, /** For a picture: small, large */ pub image: Option<String> }
impl Returns for OpenAttachment { type Output = String; type Error = Error; }

/// Words, and `from:asha`, `to:`, `subject:`, `label:`, `has:file`, `before:2026-01-31`, `after:`, `in:trash`.
#[method("engage.search", public)]
pub struct Search { pub text: String, /** mail, events, contacts, sms */ pub kinds: Vec<String>, pub after: Option<String>, pub count: u32 }
impl Returns for Search { type Output = Found; type Error = Error; }
#[data]
pub struct Found { pub threads: Vec<ThreadInfo>, pub events: Vec<EventRow>, pub contacts: Vec<ContactRow>, pub sms: Vec<SmsRow>, pub next: Option<String> }

#[method("engage.draft.list", public)]
pub struct ListDrafts {}
impl Returns for ListDrafts { type Output = Vec<DraftDetails>; type Error = Error; }
#[data]
pub struct DraftDetails { pub draft: DraftRow, pub files: Vec<DraftFileRow> }

/// Creates it, or replaces it. `edited_at` must be the one the caller has read; otherwise `engage.draft_changed`.
#[method("engage.draft.save", public, spaces = "none")]
pub struct SaveDraft { pub draft: DraftRow, pub read_at: Option<i64> }
impl Returns for SaveDraft { type Output = DraftRow; type Error = Error; }

/// Then send the file with `kernel.file.upload_link` and `kernel.file.finish`.
#[method("engage.draft.attach", public, spaces = "none")]
pub struct Attach { pub file: DraftFileRow, /** Takes it away again */ pub remove: bool }
impl Returns for Attach { type Output = (); type Error = Error; }

/// Without a time: after the user's seconds for undoing.
#[method("engage.draft.send", public, spaces = "none")]
pub struct SendDraft { pub id: Id<DraftRow>, pub at: Option<i64> }
impl Returns for SendDraft { type Output = DraftRow; type Error = Error; }

/// Back to a draft. `engage.already_sent` if it is too late.
#[method("engage.draft.undo", public, spaces = "none")]
pub struct UndoSend { pub id: Id<DraftRow> }
impl Returns for UndoSend { type Output = DraftRow; type Error = Error; }

#[method("engage.draft.delete", public, spaces = "none")]
pub struct DeleteDraft { pub id: Id<DraftRow> }
impl Returns for DeleteDraft { type Output = (); type Error = Error; }

/// For scripts and other plugins: writes and sends in one step.
#[method("engage.mail.send", public, spaces = "none")]
pub struct SendMail {
    /// The caller chooses it. The same one again sends nothing, so trying again is safe.
    pub id: Id<DraftRow>,
    pub account: Id<AccountRow>,
    pub recipients: Vec<Person>,
    pub cc: Vec<Person>,
    pub bcc: Vec<Person>,
    pub subject: String,
    /// One of the two is enough.
    pub text: Option<String>,
    pub html: Option<String>,
    pub answers: Option<Id<MessageRow>>,
    pub files: Vec<SmallFile>,
}
impl Returns for SendMail { type Output = DraftRow; type Error = Error; }
/// Together up to 5 MB. For more, use a draft.
#[data]
pub struct SmallFile { pub name: String, pub kind: String, /** base64 */ pub data: String }

#[method("engage.label.save", public, spaces = "none")]
pub struct SaveLabel { pub label: LabelRow }
impl Returns for SaveLabel { type Output = (); type Error = Error; }
#[method("engage.label.delete", public, spaces = "none")]
pub struct DeleteLabel { pub id: Id<LabelRow> }
impl Returns for DeleteLabel { type Output = (); type Error = Error; }

#[method("engage.rule.list", public, spaces = "none")]
pub struct ListRules {}
impl Returns for ListRules { type Output = Vec<RuleRow>; type Error = Error; }
#[method("engage.rule.save", public, spaces = "none")]
pub struct SaveRule { pub rule: RuleRow }
impl Returns for SaveRule { type Output = (); type Error = Error; }
#[method("engage.rule.delete", public, spaces = "none")]
pub struct DeleteRule { pub id: Id<RuleRow> }
impl Returns for DeleteRule { type Output = (); type Error = Error; }
/// Also for mail that is here already, in the background.
#[method("engage.rule.run", public, spaces = "none")]
pub struct RunRule { pub id: Id<RuleRow> }
impl Returns for RunRule { type Output = (); type Error = Error; }

/// While typing an address: contacts first, then people the user wrote to.
#[method("engage.sender.suggest", public, spaces = "none")]
pub struct SuggestPeople { pub text: String }
impl Returns for SuggestPeople { type Output = Vec<Person>; type Error = Error; }
/// Only those with a decision: blocked, or pictures are always shown.
#[method("engage.sender.list", public, spaces = "none")]
pub struct ListSenders {}
impl Returns for ListSenders { type Output = Vec<SenderRow>; type Error = Error; }
#[method("engage.sender.save", public, spaces = "none")]
pub struct SaveSender { pub address: String, pub show_images: Option<bool>, pub blocked: Option<bool> }
impl Returns for SaveSender { type Output = (); type Error = Error; }

/// A new one goes into the selected space, or into the one of its account.
#[method("engage.calendar.save", public)]
pub struct SaveCalendar { pub calendar: CalendarRow }
impl Returns for SaveCalendar { type Output = CalendarRow; type Error = Error; }
/// Follows a calendar by its link. Reads it first, so mistakes show up at once.
#[method("engage.calendar.add_link", public, interactive_only, spaces = "single")]
pub struct AddCalendarLink { pub url: String, pub name: Option<String>, pub color: String }
impl Returns for AddCalendarLink { type Output = CalendarRow; type Error = Error; }
#[method("engage.calendar.delete", public, interactive_only, spaces = "none")]
pub struct DeleteCalendar { pub id: Id<CalendarRow> }
impl Returns for DeleteCalendar { type Output = (); type Error = Error; }
/// Replaces the list. Only by its owner, and not for calendars of an account.
#[method("engage.calendar.share", public, interactive_only, spaces = "none")]
pub struct ShareCalendar { pub id: Id<CalendarRow>, pub everybody: bool, pub with: Vec<UserId> }
impl Returns for ShareCalendar { type Output = (); type Error = Error; }
/// Color, reminders, shown or not: only for the caller.
#[method("engage.calendar.view", public, spaces = "none")]
pub struct ViewCalendar { pub view: CalendarMemberRow }
impl Returns for ViewCalendar { type Output = (); type Error = Error; }

/// Up to 400 days. Events that repeat are there once for each time.
#[method("engage.event.list", public)]
pub struct ListEvents { pub from: i64, pub until: i64, pub calendars: Vec<Id<CalendarRow>> }
impl Returns for ListEvents { type Output = Vec<Occurrence>; type Error = Error; }
#[data]
pub struct Occurrence { pub event: EventRow, pub starts_at: i64, pub ends_at: i64 }
#[method("engage.event.get", public, spaces = "none")]
pub struct GetEvent { pub id: Id<EventRow> }
impl Returns for GetEvent { type Output = EventRow; type Error = Error; }

/// What the user wants to be reminded of since `after`, up to one day ago. For apps that are open.
#[method("engage.event.reminders", public, spaces = "none")]
pub struct ListReminders { pub after: i64 }
impl Returns for ListReminders { type Output = Vec<Reminder>; type Error = Error; }
#[data]
pub struct Reminder { pub event: EventRow, pub starts_at: i64, /** When to remind */ pub at: i64 }

/// `starts_at` is when it should start in its series.
#[data]
pub enum Which { All, OnlyThis { starts_at: i64 }, FromHere { starts_at: i64 } }
#[method("engage.event.save", public, spaces = "none")]
pub struct SaveEvent { pub event: EventRow, pub which: Which, /** Sends mail to the guests */ pub tell_guests: bool }
impl Returns for SaveEvent { type Output = EventRow; type Error = Error; }
#[method("engage.event.delete", public, spaces = "none")]
pub struct DeleteEvent { pub id: Id<EventRow>, pub which: Which, pub tell_guests: bool }
impl Returns for DeleteEvent { type Output = (); type Error = Error; }
/// Answers an invitation and tells the organizer. Google does not take a note.
#[method("engage.event.answer", public, spaces = "none")]
pub struct AnswerInvite { pub id: Id<EventRow>, pub answer: Answer, pub note: Option<String> }
impl Returns for AnswerInvite { type Output = (); type Error = Error; }

#[data]
pub struct Contact { pub contact: ContactRow, pub values: Vec<ContactValueRow>, pub groups: Vec<Id<ContactGroupRow>> }
#[method("engage.contact.list", public, spaces = "none")]
pub struct ListContacts { pub text: Option<String>, pub group: Option<Id<ContactGroupRow>>, pub starred_only: bool, pub after: Option<String>, pub count: u32 }
impl Returns for ListContacts { type Output = ContactPage; type Error = Error; }
#[data]
pub struct ContactPage { pub contacts: Vec<Contact>, pub next: Option<String> }
#[method("engage.contact.get", public, spaces = "none")]
pub struct GetContact { pub id: Id<ContactRow> }
impl Returns for GetContact { type Output = Contact; type Error = Error; }
#[method("engage.contact.save", public, spaces = "none")]
pub struct SaveContact { pub contact: Contact }
impl Returns for SaveContact { type Output = (); type Error = Error; }
#[method("engage.contact.delete", public, spaces = "none")]
pub struct DeleteContact { pub id: Id<ContactRow> }
impl Returns for DeleteContact { type Output = (); type Error = Error; }
/// Keeps the first one and moves everything into it.
#[method("engage.contact.merge", public, spaces = "none")]
pub struct MergeContacts { pub ids: Vec<Id<ContactRow>> }
impl Returns for MergeContacts { type Output = Contact; type Error = Error; }
#[method("engage.contact.save_group", public, spaces = "none")]
pub struct SaveGroup { pub group: ContactGroupRow }
impl Returns for SaveGroup { type Output = (); type Error = Error; }
#[method("engage.contact.delete_group", public, spaces = "none")]
pub struct DeleteGroup { pub id: Id<ContactGroupRow> }
impl Returns for DeleteGroup { type Output = (); type Error = Error; }

#[method("engage.sms.threads", public)]
pub struct ListSmsThreads { /** inbox, archive, spam, trash, codes */ pub view: String, pub lines: Vec<Id<SmsLineRow>>, pub after: Option<String>, pub count: u32 }
impl Returns for ListSmsThreads { type Output = SmsThreadPage; type Error = Error; }
#[data]
pub struct SmsThreadPage { pub threads: Vec<SmsThreadRow>, /** Only for `codes`: the newest one of each conversation */ pub codes: Vec<SmsRow>, pub next: Option<String> }
#[method("engage.sms.list", public, spaces = "none")]
pub struct ListSms { pub thread: Id<SmsThreadRow>, pub after: Option<String>, pub count: u32 }
impl Returns for ListSms { type Output = SmsPage; type Error = Error; }
#[data]
pub struct SmsPage { pub messages: Vec<SmsRow>, pub files: Vec<SmsFileRow>, pub next: Option<String> }

/// The phone sends it. If the phone is offline, it waits.
#[method("engage.sms.send", public, spaces = "none")]
pub struct SendSms {
    /// The caller chooses it, as for `engage.mail.send`.
    pub id: Id<SmsRow>,
    pub line: Id<SmsLineRow>,
    pub numbers: Vec<String>,
    pub body: String,
}
impl Returns for SendSms { type Output = SmsRow; type Error = Error; }
#[method("engage.sms.change", public, spaces = "none")]
pub struct ChangeSmsThreads { pub ids: Vec<Id<SmsThreadRow>>, pub place: Option<String>, pub read: Option<bool>, pub starred: Option<bool>, pub muted: Option<bool> }
impl Returns for ChangeSmsThreads { type Output = (); type Error = Error; }
/// Also takes back one that is still waiting.
#[method("engage.sms.delete", public, spaces = "none")]
pub struct DeleteSms { pub id: Id<SmsRow> }
impl Returns for DeleteSms { type Output = (); type Error = Error; }
#[method("engage.sms.save_line", public)]
pub struct SaveLine { pub line: SmsLineRow }
impl Returns for SaveLine { type Output = (); type Error = Error; }

/// Never gives back the secret.
#[method("engage.server.google", public, only = "super_admin", spaces = "none")]
pub struct GetGoogle {}
impl Returns for GetGoogle { type Output = GoogleSetup; type Error = Error; }
#[data]
pub struct GoogleSetup {
    /// The one for signing in to this server. It is used if there is no other.
    pub server_client: Option<String>,
    /// Only for Engage.
    pub client_id: Option<String>,
    pub has_secret: bool,
    /// To enter at Google.
    pub back: String,
}
/// Without a client id, the one of the server is used again.
#[method("engage.server.save_google", public, only = "super_admin", spaces = "none")]
pub struct SaveGoogle { pub client_id: String, pub secret: Option<String> }
impl Returns for SaveGoogle { type Output = (); type Error = Error; }

/// Not for old mail that is imported.
/// For plugins that react to an event.
#[method("engage.mail.get", spaces = "none")]
pub struct GetMail { pub id: Id<MessageRow> }
impl Returns for GetMail { type Output = Mail; type Error = Error; }
#[data]
pub struct Mail { pub message: MessageRow, pub text: String, pub attachments: Vec<AttachmentRow> }
#[method("engage.sms.get", spaces = "none")]
pub struct GetSms { pub id: Id<SmsRow> }
impl Returns for GetSms { type Output = SmsRow; type Error = Error; }

#[event("engage.mail_received")]
pub struct MailReceived { pub message: Id<MessageRow>, pub thread: Id<ThreadRow>, pub account: Id<AccountRow> }
#[event("engage.mail_sent")]
pub struct MailSent { pub draft: Id<DraftRow>, pub message: Id<MessageRow> }
#[event("engage.sms_received")]
pub struct SmsReceived { pub sms: Id<SmsRow> }
/// Once for each time that somebody wants to be reminded at.
#[event("engage.event_soon")]
pub struct EventSoon { pub event: Id<EventRow>, pub starts_at: i64 }
#[event("engage.account_failed")]
pub struct AccountFailed { pub account: Id<AccountRow> }

#[job("engage.fetch", minutes = 10)]
pub struct Fetch { pub account: Id<AccountRow> }
/// One page of old mail; then it starts the next one.
#[job("engage.import", minutes = 10)]
pub struct Import { pub account: Id<AccountRow> }
/// `retry = 0`: the job decides itself what is safe to repeat.
#[job("engage.send", retry = 0, minutes = 10)]
pub struct Send { pub draft: Id<DraftRow> }
/// Calendars at the provider: takes over what is new there, then sends what was changed here.
#[job("engage.calendars", minutes = 10)]
pub struct SyncCalendars { pub account: Id<AccountRow> }
#[job("engage.contacts", minutes = 10)]
pub struct SyncContacts { pub account: Id<AccountRow> }
/// A calendar that is followed by its link.
#[job("engage.read_link", minutes = 10)]
pub struct ReadLink { pub calendar: Id<CalendarRow> }
/// Tells the browsers of a user about an event that begins soon.
#[job("engage.remind")]
pub struct Remind { pub user: UserId, pub event: Id<EventRow>, pub starts_at: i64 }
#[job("engage.apply_rule", minutes = 10)]
pub struct ApplyRule { pub rule: Id<RuleRow>, pub after: Option<Id<MessageRow>> }
/// Deletes the rows of an account, label, calendar or phone line in steps.
#[job("engage.clear", minutes = 10)]
pub struct Clear { pub what: String, pub id: String }
