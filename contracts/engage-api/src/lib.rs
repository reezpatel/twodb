#![doc = include_str!("../README.md")]
mod methods;
mod tables;
pub use methods::*;
pub use tables::*;
use twodb_contract::prelude::*;

contract!(
    "engage",
    methods = [Start, SavePreference, BeginAccount, FinishAccount, AddImap, GetServers, SaveAccount, RefreshAccounts, RemoveAccount, SaveIdentity, DeleteIdentity, ListThreads, GetThread, ChangeThreads, TrashMessage, OpenOriginal, LoadImage, Unsubscribe, OpenAttachment, Search, ListDrafts, SaveDraft, Attach, SendDraft, UndoSend, DeleteDraft, SendMail, SaveLabel, DeleteLabel, ListRules, SaveRule, DeleteRule, RunRule, SuggestPeople, ListSenders, SaveSender, SaveCalendar, AddCalendarLink, DeleteCalendar, ShareCalendar, ViewCalendar, ListEvents, GetEvent, ListReminders, SaveEvent, DeleteEvent, AnswerInvite, ListContacts, GetContact, SaveContact, DeleteContact, MergeContacts, SaveGroup, DeleteGroup, ListSmsThreads, ListSms, SendSms, ChangeSmsThreads, DeleteSms, SaveLine, GetGoogle, SaveGoogle, GetMail, GetSms],
    jobs = [Fetch, Import, Send, SyncCalendars, SyncContacts, ReadLink, Remind, ApplyRule, Clear],
    events = [MailReceived, MailSent, SmsReceived, EventSoon, AccountFailed],
    tables = [AccountRow, IdentityRow, LabelRow, ThreadRow, ThreadLabelRow, MessageRow, MessageBodyRow, AttachmentRow, DraftRow, DraftFileRow, RuleRow, SenderRow, CalendarRow, CalendarMemberRow, EventRow, ContactRow, ContactValueRow, ContactGroupRow, ContactInGroupRow, SmsLineRow, SmsThreadRow, SmsRow, SmsFileRow, PreferenceRow]
);
