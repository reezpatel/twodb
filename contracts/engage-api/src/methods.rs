//! What programs can ask, and what is told to other plugins.
use crate::{Contract, tables::*};
use twodb_contract::prelude::*;

/// The user's mail accounts, sender addresses, labels, calendars, phone lines for SMS, groups of contacts and settings, and how
/// much is unread. Most ids for the other methods come from here.
#[method("engage.start", public, tool = "read")]
pub struct Start {}
impl Returns for Start {
    type Output = Overview;
    type Error = Error;
}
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
pub struct Unread {
    pub account: Option<Id<AccountRow>>,
    pub line: Option<Id<SmsLineRow>>,
    pub count: u32,
}
#[data]
pub struct ProviderInfo {
    pub id: String,
    pub label: String,
    pub ready: bool,
    pub presets: Vec<ImapPreset>,
}
/// E.g. Yahoo, with a hint about its app passwords.
#[data]
pub struct ImapPreset {
    pub id: String,
    pub label: String,
    pub imap: MailServer,
    pub smtp: MailServer,
    pub hint: String,
}
#[data]
pub struct MailServer {
    pub host: String,
    pub port: u16,
    pub security: Security,
}
#[data]
pub enum Security {
    Tls,
    StartTls,
}

/// Saves the user's settings: default account and calendar, seconds for undoing, time zone, first day of the week. Send the
/// whole row: `preference` of `engage.start`.
#[method("engage.preference.save", public, spaces = "none")]
pub struct SavePreference {
    pub preference: PreferenceRow,
}
impl Returns for SavePreference {
    type Output = ();
    type Error = Error;
}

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
impl Returns for BeginAccount {
    type Output = Begun;
    type Error = Error;
}
#[data]
pub struct Begun {
    pub id: String,
    pub url: String,
    /** The signed-in callback to open directly when `from_app` is true. It contains no credentials. */
    pub app_url: Option<String>,
}

/// Only by the user who began it.
#[method("engage.account.finish", public, interactive_only, spaces = "none")]
pub struct FinishAccount {
    pub state: String,
    pub code: String,
}
impl Returns for FinishAccount {
    type Output = AccountRow;
    type Error = Error;
}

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
impl Returns for AddImap {
    type Output = AccountRow;
    type Error = Error;
}

/// How it was signed in, to fill in the form when the password has changed.
#[method("engage.account.servers", public, interactive_only, spaces = "none")]
pub struct GetServers {
    pub id: Id<AccountRow>,
}
impl Returns for GetServers {
    type Output = ImapServers;
    type Error = Error;
}
#[data]
pub struct ImapServers {
    pub user: String,
    pub imap: MailServer,
    pub smtp: MailServer,
}

/// Changes the settings of a mail account. Empty fields stay as they are. `engage.needs_permission` if calendars or contacts
/// were not allowed at Google yet: then the user has to sign in again with them.
#[method("engage.account.save", public, spaces = "none")]
pub struct SaveAccount {
    pub id: Id<AccountRow>,
    pub name: Option<String>,
    pub color: Option<String>,
    pub signature: Option<String>,
    /// all, important, none
    pub notify: Option<String>,
    /// Whether its calendars are kept here too.
    pub calendars: Option<bool>,
    /// Whether its contacts are kept here too.
    pub contacts: Option<bool>,
}
impl Returns for SaveAccount {
    type Output = AccountRow;
    type Error = Error;
}

/// Starts looking for new mail now, also in calendars and contacts. Asking again within 10 seconds does nothing.
#[method("engage.account.refresh", public)]
pub struct RefreshAccounts {
    /** Without one, all accounts. */
    pub account: Option<Id<AccountRow>>,
}
impl Returns for RefreshAccounts {
    type Output = ();
    type Error = Error;
}

/// Deletes its mail, calendars and contacts here. Nothing changes at the provider.
#[method("engage.account.remove", public, interactive_only, spaces = "none")]
pub struct RemoveAccount {
    pub id: Id<AccountRow>,
}
impl Returns for RemoveAccount {
    type Output = ();
    type Error = Error;
}

/// Adds or changes an address from which an account can send. They are listed in `engage.start`.
#[method("engage.account.save_identity", public, spaces = "none")]
pub struct SaveIdentity {
    pub identity: IdentityRow,
}
impl Returns for SaveIdentity {
    type Output = ();
    type Error = Error;
}

/// Removes an address from which an account can send.
#[method("engage.account.delete_identity", public, spaces = "none")]
pub struct DeleteIdentity {
    pub account: Id<AccountRow>,
    pub id: Id<IdentityRow>,
}
impl Returns for DeleteIdentity {
    type Output = ();
    type Error = Error;
}

/// Lists conversations of mail, the newest first; snoozed ones by when they come back. The texts come from `engage.thread.get`.
#[method("engage.thread.list", public, tool = "read")]
pub struct ListThreads {
    /// inbox, archive, spam, trash, snoozed, starred, sent, all
    pub view: String,
    /// Empty: all of them.
    pub accounts: Vec<Id<AccountRow>>,
    pub label: Option<Id<LabelRow>>,
    pub unread_only: bool,
    /// `next` of the last page.
    pub after: Option<String>,
    /// 1 to 200.
    pub count: u32,
}
impl Returns for ListThreads {
    type Output = ThreadPage;
    type Error = Error;
}
#[data]
pub struct ThreadPage {
    pub threads: Vec<ThreadInfo>,
    pub next: Option<String>,
}
#[data]
pub struct ThreadInfo {
    pub thread: ThreadRow,
    pub labels: Vec<Id<LabelRow>>,
    pub unread: bool,
}

/// One conversation with all its mails, files and drafts. Long ones come with the text of the newest 20 mails only.
#[method("engage.thread.get", public, spaces = "none", tool = "read")]
pub struct GetThread {
    pub id: Id<ThreadRow>,
    /** Also the texts of all older mails. */
    pub older_texts: bool,
}
impl Returns for GetThread {
    type Output = ThreadDetails;
    type Error = Error;
}
#[data]
pub struct ThreadDetails {
    pub info: ThreadInfo,
    pub messages: Vec<MessageRow>,
    pub bodies: Vec<MessageBodyRow>,
    pub attachments: Vec<AttachmentRow>,
    pub drafts: Vec<DraftRow>,
}

/// Changes up to 500 conversations at once: moves them, marks them as read, stars, mutes, snoozes them or sets labels. Empty
/// fields stay as they are. If one of them fails, nothing is changed.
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
impl Returns for ChangeThreads {
    type Output = ();
    type Error = Error;
}
#[data]
pub enum Snooze {
    Until { at: i64 },
    Never,
}

/// Puts one mail of a conversation into the trash, or takes it out again with `back`.
#[method("engage.message.trash", public, spaces = "none")]
pub struct TrashMessage {
    pub id: Id<MessageRow>,
    pub back: bool,
}
impl Returns for TrashMessage {
    type Output = ();
    type Error = Error;
}

/// Gives a link to download the complete mail as a file (.eml). Fetches it from the provider if it is not here.
#[method("engage.message.original", public, spaces = "none")]
pub struct OpenOriginal {
    pub id: Id<MessageRow>,
}
impl Returns for OpenOriginal {
    type Output = String;
    type Error = Error;
}

/// Loads a picture from the internet that is linked in a mail. The server fetches it, so the sender does not learn who looks,
/// or where.
#[method("engage.message.image", public, spaces = "none", tool = "read")]
pub struct LoadImage {
    pub message: Id<MessageRow>,
    /** Exactly as it is in the HTML of the mail. */
    pub url: String,
}
impl Returns for LoadImage {
    type Output = LoadedImage;
    type Error = Error;
}
#[data]
pub struct LoadedImage {
    pub kind: String,
    /** base64 */
    pub data: String,
}

/// As the mail offers it: by a request, or by a mail.
#[method("engage.message.unsubscribe", public, interactive_only, spaces = "none")]
pub struct Unsubscribe {
    pub id: Id<MessageRow>,
}
impl Returns for Unsubscribe {
    type Output = ();
    type Error = Error;
}

/// Gives a link to download an attachment of a mail. It works for 5 minutes. The ids come from `engage.thread.get`.
#[method("engage.attachment.open", public, spaces = "none")]
pub struct OpenAttachment {
    pub message: Id<MessageRow>,
    pub id: Id<AttachmentRow>,
    /** For a picture: small, large */
    pub image: Option<String>,
}
impl Returns for OpenAttachment {
    type Output = String;
    type Error = Error;
}

/// Searches mail, events, contacts and SMS. For mail, the text can also have `from:asha`, `to:`, `subject:`, `label:`,
/// `has:file`, `before:2026-01-31`, `after:`, `in:trash`.
#[method("engage.search", public, tool = "read")]
pub struct Search {
    pub text: String,
    /** What to look through, at least one of: mail, events, contacts, sms */
    pub kinds: Vec<String>,
    /** `next` of the last page. Then only mail is found. */
    pub after: Option<String>,
    /** 1 to 200. */
    pub count: u32,
}
impl Returns for Search {
    type Output = Found;
    type Error = Error;
}
#[data]
pub struct Found {
    pub threads: Vec<ThreadInfo>,
    pub events: Vec<EventRow>,
    pub contacts: Vec<ContactRow>,
    pub sms: Vec<SmsRow>,
    pub next: Option<String>,
}

/// Lists mails that are not sent yet, with their files: drafts, those that wait for their time, and those that failed.
#[method("engage.draft.list", public, tool = "read")]
pub struct ListDrafts {}
impl Returns for ListDrafts {
    type Output = Vec<DraftDetails>;
    type Error = Error;
}
#[data]
pub struct DraftDetails {
    pub draft: DraftRow,
    pub files: Vec<DraftFileRow>,
}

/// Creates a draft of a mail, or replaces it. The caller chooses the id. Does not send it: that is `engage.draft.send`.
#[method("engage.draft.save", public, spaces = "none")]
pub struct SaveDraft {
    pub draft: DraftRow,
    /** `edited_at` of the draft as it was read. Empty for a new one. If it was changed since, the error is `engage.draft_changed`. */
    pub read_at: Option<i64>,
}
impl Returns for SaveDraft {
    type Output = DraftRow;
    type Error = Error;
}

/// Adds a file to a draft, or takes it away. After adding, send its content with `kernel.file.upload_link` and
/// `kernel.file.finish`. With `copy_of`, an attachment of the mail that is forwarded is copied.
#[method("engage.draft.attach", public, spaces = "none")]
pub struct Attach {
    pub file: DraftFileRow,
    /** Takes it away again */
    pub remove: bool,
}
impl Returns for Attach {
    type Output = ();
    type Error = Error;
}

/// Sends a draft. Without a time, it goes out after the seconds the user has set for undoing (usually 10).
#[method("engage.draft.send", public, spaces = "none")]
pub struct SendDraft {
    pub id: Id<DraftRow>,
    /** When to send it, up to a year ahead, in milliseconds since 1970, UTC. */
    pub at: Option<i64>,
}
impl Returns for SendDraft {
    type Output = DraftRow;
    type Error = Error;
}

/// Stops a mail that waits to be sent. It is a draft again. `engage.already_sent` if it is too late.
#[method("engage.draft.undo", public, spaces = "none")]
pub struct UndoSend {
    pub id: Id<DraftRow>,
}
impl Returns for UndoSend {
    type Output = DraftRow;
    type Error = Error;
}

/// Deletes a mail that is being written, with its files. Cannot be undone.
#[method("engage.draft.delete", public, spaces = "none")]
pub struct DeleteDraft {
    pub id: Id<DraftRow>,
}
impl Returns for DeleteDraft {
    type Output = ();
    type Error = Error;
}

/// Writes a mail and sends it at once. It cannot be taken back. Needs `text` or `html`. The accounts come from `engage.start`.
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
    /// The mail it is a reply to.
    pub answers: Option<Id<MessageRow>>,
    /// Together up to 5 MB. For more, use a draft.
    pub files: Vec<SmallFile>,
}
impl Returns for SendMail {
    type Output = DraftRow;
    type Error = Error;
}
/// Together up to 5 MB. For more, use a draft.
#[data]
pub struct SmallFile {
    pub name: String,
    pub kind: String,
    /** base64 */
    pub data: String,
}

/// Creates a label for mail, or changes its name, color and place. The caller chooses the id of a new one.
#[method("engage.label.save", public, spaces = "none")]
pub struct SaveLabel {
    pub label: LabelRow,
}
impl Returns for SaveLabel {
    type Output = ();
    type Error = Error;
}
/// Deletes a label and takes it off all conversations. The mails stay. Cannot be undone.
#[method("engage.label.delete", public, spaces = "none")]
pub struct DeleteLabel {
    pub id: Id<LabelRow>,
}
impl Returns for DeleteLabel {
    type Output = ();
    type Error = Error;
}

/// Lists the user's rules for new mail: what a mail must have, and what is done with it then.
#[method("engage.rule.list", public, spaces = "none", tool = "read")]
pub struct ListRules {}
impl Returns for ListRules {
    type Output = Vec<RuleRow>;
    type Error = Error;
}
/// Creates or changes a rule for mail that comes in from now on. For mail that is here already, there is `engage.rule.run`.
#[method("engage.rule.save", public, spaces = "none")]
pub struct SaveRule {
    pub rule: RuleRow,
}
impl Returns for SaveRule {
    type Output = ();
    type Error = Error;
}
/// Deletes a rule. What it did with mails stays.
#[method("engage.rule.delete", public, spaces = "none")]
pub struct DeleteRule {
    pub id: Id<RuleRow>,
}
impl Returns for DeleteRule {
    type Output = ();
    type Error = Error;
}
/// Uses a rule for all mail that is here already. It runs in the background.
#[method("engage.rule.run", public, spaces = "none")]
pub struct RunRule {
    pub id: Id<RuleRow>,
}
impl Returns for RunRule {
    type Output = ();
    type Error = Error;
}

/// Finds up to 10 people whose name or mail address begins with this text: contacts first, then people the user had mail with.
#[method("engage.sender.suggest", public, spaces = "none", tool = "read")]
pub struct SuggestPeople {
    pub text: String,
}
impl Returns for SuggestPeople {
    type Output = Vec<Person>;
    type Error = Error;
}
/// Lists the senders the user has decided about: blocked, or their pictures are always shown.
#[method("engage.sender.list", public, spaces = "none", tool = "read")]
pub struct ListSenders {}
impl Returns for ListSenders {
    type Output = Vec<SenderRow>;
    type Error = Error;
}
/// Blocks a sender or not, or always shows the pictures in their mails or not. Empty fields stay as they are.
#[method("engage.sender.save", public, spaces = "none")]
pub struct SaveSender {
    /** A mail address, or for SMS a number or the name of a company. */
    pub address: String,
    pub show_images: Option<bool>,
    pub blocked: Option<bool>,
}
impl Returns for SaveSender {
    type Output = ();
    type Error = Error;
}

/// Creates a calendar, or changes its name, color, time zone and whether everybody in the workspace has it. A new one goes into
/// the selected space, or into the one of its account.
#[method("engage.calendar.save", public)]
pub struct SaveCalendar {
    pub calendar: CalendarRow,
}
impl Returns for SaveCalendar {
    type Output = CalendarRow;
    type Error = Error;
}
/// Follows a calendar by its link. Reads it first, so mistakes show up at once.
#[method("engage.calendar.add_link", public, interactive_only, spaces = "single")]
pub struct AddCalendarLink {
    pub url: String,
    pub name: Option<String>,
    pub color: String,
}
impl Returns for AddCalendarLink {
    type Output = CalendarRow;
    type Error = Error;
}
/// Deletes a calendar with all its events. Cannot be undone.
#[method("engage.calendar.delete", public, interactive_only, spaces = "none")]
pub struct DeleteCalendar {
    pub id: Id<CalendarRow>,
}
impl Returns for DeleteCalendar {
    type Output = ();
    type Error = Error;
}
/// Replaces the list. Only by its owner, and not for calendars of an account.
#[method("engage.calendar.share", public, interactive_only, spaces = "none")]
pub struct ShareCalendar {
    pub id: Id<CalendarRow>,
    pub everybody: bool,
    pub with: Vec<UserId>,
}
impl Returns for ShareCalendar {
    type Output = ();
    type Error = Error;
}
/// Saves how the user sees a calendar: color, shown or not, and reminders in minutes before an event. Others do not notice.
#[method("engage.calendar.view", public, spaces = "none")]
pub struct ViewCalendar {
    pub view: CalendarMemberRow,
}
impl Returns for ViewCalendar {
    type Output = ();
    type Error = Error;
}

/// Lists events between two times, up to 400 days. Events that repeat are there once for each time.
#[method("engage.event.list", public, tool = "read")]
pub struct ListEvents {
    /** Milliseconds since 1970, UTC. */
    pub from: i64,
    /** Milliseconds since 1970, UTC. */
    pub until: i64,
    /** Empty: all of the user. */
    pub calendars: Vec<Id<CalendarRow>>,
}
impl Returns for ListEvents {
    type Output = Vec<Occurrence>;
    type Error = Error;
}
#[data]
pub struct Occurrence {
    pub event: EventRow,
    pub starts_at: i64,
    pub ends_at: i64,
}
/// One event by its id. The ids come from `engage.event.list`. For one that repeats, `repeats` has the rule.
#[method("engage.event.get", public, spaces = "none", tool = "read")]
pub struct GetEvent {
    pub id: Id<EventRow>,
}
impl Returns for GetEvent {
    type Output = EventRow;
    type Error = Error;
}

/// The reminders of the user that were due since `after`, but not older than a day.
#[method("engage.event.reminders", public, spaces = "none", tool = "read")]
pub struct ListReminders {
    /** Milliseconds since 1970, UTC. */
    pub after: i64,
}
impl Returns for ListReminders {
    type Output = Vec<Reminder>;
    type Error = Error;
}
#[data]
pub struct Reminder {
    pub event: EventRow,
    pub starts_at: i64,
    /** When to remind */
    pub at: i64,
}

/// Which days of an event that repeats. `starts_at` is when that day should start in its series, in milliseconds since 1970.
#[data]
pub enum Which {
    All,
    OnlyThis { starts_at: i64 },
    FromHere { starts_at: i64 },
}
/// Creates an event, or changes it. The caller chooses the id of a new one. The calendars come from `engage.start`.
#[method("engage.event.save", public, spaces = "none")]
pub struct SaveEvent {
    pub event: EventRow,
    /** Only matters for an event that repeats. */
    pub which: Which,
    /** Sends mail to the guests */
    pub tell_guests: bool,
}
impl Returns for SaveEvent {
    type Output = EventRow;
    type Error = Error;
}
/// Deletes an event, or some days of one that repeats. Cannot be undone.
#[method("engage.event.delete", public, spaces = "none")]
pub struct DeleteEvent {
    pub id: Id<EventRow>,
    /** Only matters for an event that repeats. */
    pub which: Which,
    /** Sends mail to the guests that it does not take place. */
    pub tell_guests: bool,
}
impl Returns for DeleteEvent {
    type Output = ();
    type Error = Error;
}
/// Answers an invitation and tells the organizer. The note is not sent for calendars at Google.
#[method("engage.event.answer", public, spaces = "none")]
pub struct AnswerInvite {
    /** The event in the calendar: `event_id` of the invitation of a mail. */
    pub id: Id<EventRow>,
    pub answer: Answer,
    pub note: Option<String>,
}
impl Returns for AnswerInvite {
    type Output = ();
    type Error = Error;
}

#[data]
pub struct Contact {
    pub contact: ContactRow,
    pub values: Vec<ContactValueRow>,
    pub groups: Vec<Id<ContactGroupRow>>,
}
/// Lists the user's contacts by name, with their addresses, numbers and groups.
#[method("engage.contact.list", public, spaces = "none", tool = "read")]
pub struct ListContacts {
    /** Words of the contact, or the beginning of a mail address or number. */
    pub text: Option<String>,
    pub group: Option<Id<ContactGroupRow>>,
    pub starred_only: bool,
    /** `next` of the last page. */
    pub after: Option<String>,
    /** 1 to 500. */
    pub count: u32,
}
impl Returns for ListContacts {
    type Output = ContactPage;
    type Error = Error;
}
#[data]
pub struct ContactPage {
    pub contacts: Vec<Contact>,
    pub next: Option<String>,
}
/// One contact with all addresses, numbers and groups. The ids come from `engage.contact.list`.
#[method("engage.contact.get", public, spaces = "none", tool = "read")]
pub struct GetContact {
    pub id: Id<ContactRow>,
}
impl Returns for GetContact {
    type Output = Contact;
    type Error = Error;
}
/// Creates a contact, or replaces it with all its values and groups: those that are missing are taken away. Contacts from a
/// phone (`source` is `phone`) cannot be changed.
#[method("engage.contact.save", public, spaces = "none")]
pub struct SaveContact {
    pub contact: Contact,
}
impl Returns for SaveContact {
    type Output = ();
    type Error = Error;
}
/// Deletes a contact, also at its account if it is kept there. Not possible for contacts from a phone. Cannot be undone.
#[method("engage.contact.delete", public, spaces = "none")]
pub struct DeleteContact {
    pub id: Id<ContactRow>,
}
impl Returns for DeleteContact {
    type Output = ();
    type Error = Error;
}
/// Makes one contact out of 2 to 50. The first one stays and gets what the others have; the others are deleted. Cannot be
/// undone.
#[method("engage.contact.merge", public, spaces = "none")]
pub struct MergeContacts {
    pub ids: Vec<Id<ContactRow>>,
}
impl Returns for MergeContacts {
    type Output = Contact;
    type Error = Error;
}
/// Creates a group of contacts, or changes its name. Who is in it is saved with `engage.contact.save`.
#[method("engage.contact.save_group", public, spaces = "none")]
pub struct SaveGroup {
    pub group: ContactGroupRow,
}
impl Returns for SaveGroup {
    type Output = ();
    type Error = Error;
}
/// Deletes a group. Its contacts stay.
#[method("engage.contact.delete_group", public, spaces = "none")]
pub struct DeleteGroup {
    pub id: Id<ContactGroupRow>,
}
impl Returns for DeleteGroup {
    type Output = ();
    type Error = Error;
}

/// Lists SMS conversations, the newest first. `codes` gives those with a code for signing in somewhere.
#[method("engage.sms.threads", public, tool = "read")]
pub struct ListSmsThreads {
    /** inbox, archive, spam, trash, codes */
    pub view: String,
    /** Empty: all phone lines of the user. */
    pub lines: Vec<Id<SmsLineRow>>,
    /** Only conversations with this label, also across inbox, archive, spam and trash. */
    pub label: Option<Id<LabelRow>>,
    /** `next` of the last page. */
    pub after: Option<String>,
    /** 1 to 200. */
    pub count: u32,
}
impl Returns for ListSmsThreads {
    type Output = SmsThreadPage;
    type Error = Error;
}
#[data]
pub struct SmsThreadPage {
    pub threads: Vec<SmsThreadRow>,
    /** The private labels of each conversation, keyed by thread id. */
    pub labels: Vec<SmsThreadLabelRow>,
    /** Only for `codes`: the newest one of each conversation */
    pub codes: Vec<SmsRow>,
    pub next: Option<String>,
}
/// Opens one conversation, also when a search links to one outside the selected view.
#[method("engage.sms.thread", public, spaces = "none", tool = "read")]
pub struct GetSmsThread {
    pub id: Id<SmsThreadRow>,
}
impl Returns for GetSmsThread {
    type Output = SmsThreadDetails;
    type Error = Error;
}
#[data]
pub struct SmsThreadDetails {
    pub thread: SmsThreadRow,
    pub labels: Vec<SmsThreadLabelRow>,
}
/// The messages of one SMS conversation, the newest first. The ids come from `engage.sms.threads`.
#[method("engage.sms.list", public, spaces = "none", tool = "read")]
pub struct ListSms {
    pub thread: Id<SmsThreadRow>,
    /** `next` of the last page. */
    pub after: Option<String>,
    /** 1 to 500. */
    pub count: u32,
}
impl Returns for ListSms {
    type Output = SmsPage;
    type Error = Error;
}
#[data]
pub struct SmsPage {
    pub messages: Vec<SmsRow>,
    pub files: Vec<SmsFileRow>,
    pub next: Option<String>,
}

/// Sends an SMS by the user's phone. If the phone is offline, it waits for up to a day. The lines come from `engage.start`.
#[method("engage.sms.send", public, spaces = "none")]
pub struct SendSms {
    /// The caller chooses it. The same one again sends nothing, so trying again is safe.
    pub id: Id<SmsRow>,
    pub line: Id<SmsLineRow>,
    /// Who gets it. With the country, such as +919876543210.
    pub numbers: Vec<String>,
    pub body: String,
}
impl Returns for SendSms {
    type Output = SmsRow;
    type Error = Error;
}
/// Changes up to 500 SMS conversations: moves them, marks them as read, stars or mutes them. Empty fields stay as they are.
#[method("engage.sms.change", public, spaces = "none")]
pub struct ChangeSmsThreads {
    pub ids: Vec<Id<SmsThreadRow>>,
    /** inbox, archive, spam, trash */
    pub place: Option<String>,
    pub read: Option<bool>,
    pub starred: Option<bool>,
    pub muted: Option<bool>,
    pub add_labels: Vec<Id<LabelRow>>,
    pub remove_labels: Vec<Id<LabelRow>>,
}
impl Returns for ChangeSmsThreads {
    type Output = ();
    type Error = Error;
}
/// Deletes one SMS here. One that is still waiting is not sent. Cannot be undone.
#[method("engage.sms.delete", public, spaces = "none")]
pub struct DeleteSms {
    pub id: Id<SmsRow>,
}
impl Returns for DeleteSms {
    type Output = ();
    type Error = Error;
}
/// Changes a phone line for SMS, e.g. its name, number or color. The app on the phone makes new ones. Send the whole row:
/// `lines` of `engage.start`.
#[method("engage.sms.save_line", public)]
pub struct SaveLine {
    pub line: SmsLineRow,
}
impl Returns for SaveLine {
    type Output = ();
    type Error = Error;
}

/// Never gives back the secret.
#[method("engage.server.google", public, only = "super_admin", spaces = "none")]
pub struct GetGoogle {}
impl Returns for GetGoogle {
    type Output = GoogleSetup;
    type Error = Error;
}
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
pub struct SaveGoogle {
    pub client_id: String,
    pub secret: Option<String>,
}
impl Returns for SaveGoogle {
    type Output = ();
    type Error = Error;
}

/// Not for old mail that is imported.
/// For plugins that react to an event.
#[method("engage.mail.get", spaces = "none")]
pub struct GetMail {
    pub id: Id<MessageRow>,
}
impl Returns for GetMail {
    type Output = Mail;
    type Error = Error;
}
#[data]
pub struct Mail {
    pub message: MessageRow,
    pub text: String,
    pub attachments: Vec<AttachmentRow>,
}
#[method("engage.sms.get", spaces = "none")]
pub struct GetSms {
    pub id: Id<SmsRow>,
}
impl Returns for GetSms {
    type Output = SmsRow;
    type Error = Error;
}

#[event("engage.mail_received")]
pub struct MailReceived {
    pub message: Id<MessageRow>,
    pub thread: Id<ThreadRow>,
    pub account: Id<AccountRow>,
}
#[event("engage.mail_sent")]
pub struct MailSent {
    pub draft: Id<DraftRow>,
    pub message: Id<MessageRow>,
}
#[event("engage.sms_received")]
pub struct SmsReceived {
    pub sms: Id<SmsRow>,
}
/// Once for each time that somebody wants to be reminded at.
#[event("engage.event_soon")]
pub struct EventSoon {
    pub event: Id<EventRow>,
    pub starts_at: i64,
}
#[event("engage.account_failed")]
pub struct AccountFailed {
    pub account: Id<AccountRow>,
}

#[job("engage.fetch", minutes = 10)]
pub struct Fetch {
    pub account: Id<AccountRow>,
}
/// One page of old mail; then it starts the next one.
#[job("engage.import", minutes = 10)]
pub struct Import {
    pub account: Id<AccountRow>,
}
/// `retry = 0`: the job decides itself what is safe to repeat.
#[job("engage.send", retry = 0, minutes = 10)]
pub struct Send {
    pub draft: Id<DraftRow>,
}
/// Calendars at the provider: takes over what is new there, then sends what was changed here.
#[job("engage.calendars", minutes = 10)]
pub struct SyncCalendars {
    pub account: Id<AccountRow>,
}
#[job("engage.contacts", minutes = 10)]
pub struct SyncContacts {
    pub account: Id<AccountRow>,
}
/// A calendar that is followed by its link.
#[job("engage.read_link", minutes = 10)]
pub struct ReadLink {
    pub calendar: Id<CalendarRow>,
}
/// Tells the browsers of a user about an event that begins soon.
#[job("engage.remind")]
pub struct Remind {
    pub user: UserId,
    pub event: Id<EventRow>,
    pub starts_at: i64,
}
#[job("engage.apply_rule", minutes = 10)]
pub struct ApplyRule {
    pub rule: Id<RuleRow>,
    pub after: Option<Id<MessageRow>>,
}
/// Deletes the rows of an account, label, calendar or phone line in steps.
#[job("engage.clear", minutes = 10)]
pub struct Clear {
    pub what: String,
    pub id: String,
}
