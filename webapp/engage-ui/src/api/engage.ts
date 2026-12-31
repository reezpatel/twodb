// Written by `twodb types`. Do not edit.
import type { Id } from "./client.ts";

/** Can be called from outside. */
export interface Methods {
  /** The user's mail accounts, sender addresses, labels, calendars, phone lines for SMS, groups of contacts and settings, and how much is unread. Most ids for the other methods come from here. */
  "engage.start": { params: Start; result: Overview; error: never };
  /** Saves the user's settings: default account and calendar, seconds for undoing, time zone, first day of the week. Send the whole row: `preference` of `engage.start`. */
  "engage.preference.save": { params: SavePreference; result: null; error: never };
  /** Gives the page at Google where the user agrees. Works for 15 minutes. Not with an API key. */
  "engage.account.begin": { params: BeginAccount; result: Begun; error: never };
  /** Only by the user who began it. Not with an API key. */
  "engage.account.finish": { params: FinishAccount; result: AccountRow; error: never };
  /** Signs in to both servers first, so mistakes show up at once. Not with an API key. */
  "engage.account.add_imap": { params: AddImap; result: AccountRow; error: never };
  /** How it was signed in, to fill in the form when the password has changed. Not with an API key. */
  "engage.account.servers": { params: GetServers; result: ImapServers; error: never };
  /** Changes the settings of a mail account. Empty fields stay as they are. `engage.needs_permission` if calendars or contacts were not allowed at Google yet: then the user has to sign in again with them. */
  "engage.account.save": { params: SaveAccount; result: AccountRow; error: never };
  /** Starts looking for new mail now, also in calendars and contacts. Asking again within 10 seconds does nothing. */
  "engage.account.refresh": { params: RefreshAccounts; result: null; error: never };
  /** Deletes its mail, calendars and contacts here. Nothing changes at the provider. Not with an API key. */
  "engage.account.remove": { params: RemoveAccount; result: null; error: never };
  /** Adds or changes an address from which an account can send. They are listed in `engage.start`. */
  "engage.account.save_identity": { params: SaveIdentity; result: null; error: never };
  /** Removes an address from which an account can send. */
  "engage.account.delete_identity": { params: DeleteIdentity; result: null; error: never };
  /** Lists conversations of mail, the newest first; snoozed ones by when they come back. The texts come from `engage.thread.get`. */
  "engage.thread.list": { params: ListThreads; result: ThreadPage; error: never };
  /** One conversation with all its mails, files and drafts. Long ones come with the text of the newest 20 mails only. */
  "engage.thread.get": { params: GetThread; result: ThreadDetails; error: never };
  /** Changes up to 500 conversations at once: moves them, marks them as read, stars, mutes, snoozes them or sets labels. Empty fields stay as they are. If one of them fails, nothing is changed. */
  "engage.thread.change": { params: ChangeThreads; result: null; error: never };
  /** Puts one mail of a conversation into the trash, or takes it out again with `back`. */
  "engage.message.trash": { params: TrashMessage; result: null; error: never };
  /** Gives a link to download the complete mail as a file (.eml). Fetches it from the provider if it is not here. */
  "engage.message.original": { params: OpenOriginal; result: string; error: never };
  /** Loads a picture from the internet that is linked in a mail. The server fetches it, so the sender does not learn who looks, or where. */
  "engage.message.image": { params: LoadImage; result: LoadedImage; error: never };
  /** As the mail offers it: by a request, or by a mail. Not with an API key. */
  "engage.message.unsubscribe": { params: Unsubscribe; result: null; error: never };
  /** Gives a link to download an attachment of a mail. It works for 5 minutes. The ids come from `engage.thread.get`. */
  "engage.attachment.open": { params: OpenAttachment; result: string; error: never };
  /** Searches mail, events, contacts and SMS. For mail, the text can also have `from:asha`, `to:`, `subject:`, `label:`, `has:file`, `before:2026-01-31`, `after:`, `in:trash`. */
  "engage.search": { params: Search; result: Found; error: never };
  /** Lists mails that are not sent yet, with their files: drafts, those that wait for their time, and those that failed. */
  "engage.draft.list": { params: ListDrafts; result: DraftDetails[]; error: never };
  /** Creates a draft of a mail, or replaces it. The caller chooses the id. Does not send it: that is `engage.draft.send`. */
  "engage.draft.save": { params: SaveDraft; result: DraftRow; error: never };
  /** Adds a file to a draft, or takes it away. After adding, send its content with `kernel.file.upload_link` and `kernel.file.finish`. With `copy_of`, an attachment of the mail that is forwarded is copied. */
  "engage.draft.attach": { params: Attach; result: null; error: never };
  /** Sends a draft. Without a time, it goes out after the seconds the user has set for undoing (usually 10). */
  "engage.draft.send": { params: SendDraft; result: DraftRow; error: never };
  /** Stops a mail that waits to be sent. It is a draft again. `engage.already_sent` if it is too late. */
  "engage.draft.undo": { params: UndoSend; result: DraftRow; error: never };
  /** Deletes a mail that is being written, with its files. Cannot be undone. */
  "engage.draft.delete": { params: DeleteDraft; result: null; error: never };
  /** Writes a mail and sends it at once. It cannot be taken back. Needs `text` or `html`. The accounts come from `engage.start`. */
  "engage.mail.send": { params: SendMail; result: DraftRow; error: never };
  /** Creates a label for mail, or changes its name, color and place. The caller chooses the id of a new one. */
  "engage.label.save": { params: SaveLabel; result: null; error: never };
  /** Deletes a label and takes it off all conversations. The mails stay. Cannot be undone. */
  "engage.label.delete": { params: DeleteLabel; result: null; error: never };
  /** Lists the user's rules for new mail: what a mail must have, and what is done with it then. */
  "engage.rule.list": { params: ListRules; result: RuleRow[]; error: never };
  /** Creates or changes a rule for mail that comes in from now on. For mail that is here already, there is `engage.rule.run`. */
  "engage.rule.save": { params: SaveRule; result: null; error: never };
  /** Deletes a rule. What it did with mails stays. */
  "engage.rule.delete": { params: DeleteRule; result: null; error: never };
  /** Uses a rule for all mail that is here already. It runs in the background. */
  "engage.rule.run": { params: RunRule; result: null; error: never };
  /** Finds up to 10 people whose name or mail address begins with this text: contacts first, then people the user had mail with. */
  "engage.sender.suggest": { params: SuggestPeople; result: Person[]; error: never };
  /** Lists the senders the user has decided about: blocked, or their pictures are always shown. */
  "engage.sender.list": { params: ListSenders; result: SenderRow[]; error: never };
  /** Blocks a sender or not, or always shows the pictures in their mails or not. Empty fields stay as they are. */
  "engage.sender.save": { params: SaveSender; result: null; error: never };
  /** Creates a calendar, or changes its name, color, time zone and whether everybody in the workspace has it. A new one goes into the selected space, or into the one of its account. */
  "engage.calendar.save": { params: SaveCalendar; result: CalendarRow; error: never };
  /** Follows a calendar by its link. Reads it first, so mistakes show up at once. Not with an API key. */
  "engage.calendar.add_link": { params: AddCalendarLink; result: CalendarRow; error: never };
  /** Deletes a calendar with all its events. Cannot be undone. Not with an API key. */
  "engage.calendar.delete": { params: DeleteCalendar; result: null; error: never };
  /** Replaces the list. Only by its owner, and not for calendars of an account. Not with an API key. */
  "engage.calendar.share": { params: ShareCalendar; result: null; error: never };
  /** Saves how the user sees a calendar: color, shown or not, and reminders in minutes before an event. Others do not notice. */
  "engage.calendar.view": { params: ViewCalendar; result: null; error: never };
  /** Lists events between two times, up to 400 days. Events that repeat are there once for each time. */
  "engage.event.list": { params: ListEvents; result: Occurrence[]; error: never };
  /** One event by its id. The ids come from `engage.event.list`. For one that repeats, `repeats` has the rule. */
  "engage.event.get": { params: GetEvent; result: EventRow; error: never };
  /** The reminders of the user that were due since `after`, but not older than a day. */
  "engage.event.reminders": { params: ListReminders; result: Reminder[]; error: never };
  /** Creates an event, or changes it. The caller chooses the id of a new one. The calendars come from `engage.start`. */
  "engage.event.save": { params: SaveEvent; result: EventRow; error: never };
  /** Deletes an event, or some days of one that repeats. Cannot be undone. */
  "engage.event.delete": { params: DeleteEvent; result: null; error: never };
  /** Answers an invitation and tells the organizer. The note is not sent for calendars at Google. */
  "engage.event.answer": { params: AnswerInvite; result: null; error: never };
  /** Lists the user's contacts by name, with their addresses, numbers and groups. */
  "engage.contact.list": { params: ListContacts; result: ContactPage; error: never };
  /** One contact with all addresses, numbers and groups. The ids come from `engage.contact.list`. */
  "engage.contact.get": { params: GetContact; result: Contact; error: never };
  /** Creates a contact, or replaces it with all its values and groups: those that are missing are taken away. Contacts from a phone (`source` is `phone`) cannot be changed. */
  "engage.contact.save": { params: SaveContact; result: null; error: never };
  /** Deletes a contact, also at its account if it is kept there. Not possible for contacts from a phone. Cannot be undone. */
  "engage.contact.delete": { params: DeleteContact; result: null; error: never };
  /** Makes one contact out of 2 to 50. The first one stays and gets what the others have; the others are deleted. Cannot be undone. */
  "engage.contact.merge": { params: MergeContacts; result: Contact; error: never };
  /** Creates a group of contacts, or changes its name. Who is in it is saved with `engage.contact.save`. */
  "engage.contact.save_group": { params: SaveGroup; result: null; error: never };
  /** Deletes a group. Its contacts stay. */
  "engage.contact.delete_group": { params: DeleteGroup; result: null; error: never };
  /** Lists SMS conversations, the newest first. `codes` gives those with a code for signing in somewhere. */
  "engage.sms.threads": { params: ListSmsThreads; result: SmsThreadPage; error: never };
  /** Opens one conversation, also when a search links to one outside the selected view. */
  "engage.sms.thread": { params: GetSmsThread; result: SmsThreadDetails; error: never };
  /** The messages of one SMS conversation, the newest first. The ids come from `engage.sms.threads`. */
  "engage.sms.list": { params: ListSms; result: SmsPage; error: never };
  /** Sends an SMS by the user's phone. If the phone is offline, it waits for up to a day. The lines come from `engage.start`. */
  "engage.sms.send": { params: SendSms; result: SmsRow; error: never };
  /** Changes up to 500 SMS conversations: moves them, marks them as read, stars or mutes them. Empty fields stay as they are. */
  "engage.sms.change": { params: ChangeSmsThreads; result: null; error: never };
  /** Deletes one SMS here. One that is still waiting is not sent. Cannot be undone. */
  "engage.sms.delete": { params: DeleteSms; result: null; error: never };
  /** Changes a phone line for SMS, e.g. its name, number or color. The app on the phone makes new ones. Send the whole row: `lines` of `engage.start`. */
  "engage.sms.save_line": { params: SaveLine; result: null; error: never };
  /** Never gives back the secret. Only for super admins, with a session. */
  "engage.server.google": { params: GetGoogle; result: GoogleSetup; error: never };
  /** Without a client id, the one of the server is used again. Only for super admins, with a session. */
  "engage.server.save_google": { params: SaveGoogle; result: null; error: never };
}

/** Available offline. */
export interface Tables {
  "engage.account": AccountRow;
  "engage.identity": IdentityRow;
  "engage.label": LabelRow;
  "engage.thread": ThreadRow;
  "engage.thread_label": ThreadLabelRow;
  "engage.message": MessageRow;
  "engage.message_body": MessageBodyRow;
  "engage.attachment": AttachmentRow;
  "engage.draft": DraftRow;
  "engage.draft_file": DraftFileRow;
  "engage.rule": RuleRow;
  "engage.sender": SenderRow;
  "engage.calendar": CalendarRow;
  "engage.calendar_member": CalendarMemberRow;
  "engage.event": EventRow;
  "engage.contact": ContactRow;
  "engage.contact_value": ContactValueRow;
  "engage.contact_group": ContactGroupRow;
  "engage.contact_in_group": ContactInGroupRow;
  "engage.sms_line": SmsLineRow;
  "engage.sms_thread": SmsThreadRow;
  "engage.sms_thread_label": SmsThreadLabelRow;
  "engage.sms": SmsRow;
  "engage.sms_file": SmsFileRow;
  "engage.preference": PreferenceRow;
}

/** The space is the one of the account and never changes. */
export type AccountRow = {
  /** Server: when the access ends, if the provider limits it. */
  access_until: number | null;
  address: string;
  calendars: boolean;
  /** Server: why calendars or contacts are not kept the same: `needs_permission` if the user has not allowed it at the provider, or a text for the user. Mail goes on working. */
  calendars_problem: string | null;
  color: string;
  contacts: boolean;
  contacts_problem: string | null;
  created_at: number;
  id: Id<"AccountRow">;
  /** Server: how many old mails are here, of how many. */
  imported: number;
  name: string;
  /** all, important, none */
  notify: string;
  owner_id: Id<"User">;
  problem: string | null;
  /** gmail, imap; later outlook */
  provider: string;
  signature: string;
  /** Server: connecting, importing, ready, needs_sign_in, failed, removing */
  state: string;
  to_import: number;
};

export type Action = ("Archive" | "Trash" | "Spam" | "Star" | "MarkRead" | "Mute" | {
  Label: {
    label: Id<"LabelRow">;
  };
});

/** Follows a calendar by its link. Reads it first, so mistakes show up at once. */
export type AddCalendarLink = {
  color: string;
  name?: string | null;
  url: string;
};

/** Signs in to both servers first, so mistakes show up at once. */
export type AddImap = {
  /** To change the password of an account. */
  account?: Id<"AccountRow"> | null;
  address: string;
  imap: MailServer;
  name: string;
  password: string;
  smtp: MailServer;
  user: string;
};

export type Answer = "Waiting" | "Yes" | "No" | "Maybe";

/** Answers an invitation and tells the organizer. The note is not sent for calendars at Google. */
export type AnswerInvite = {
  answer: Answer;
  /** The event in the calendar: `event_id` of the invitation of a mail. */
  id: Id<"EventRow">;
  note?: string | null;
};

/** Adds a file to a draft, or takes it away. After adding, send its content with `kernel.file.upload_link` and `kernel.file.finish`. With `copy_of`, an attachment of the mail that is forwarded is copied. */
export type Attach = {
  file: DraftFileRowInput;
  /** Takes it away again */
  remove: boolean;
};

export type AttachmentRow = {
  /** For pictures inside the text. */
  content_id: string | null;
  /** Taken out of the original when it is first opened. */
  file: Id<"File"> | null;
  id: Id<"AttachmentRow">;
  kind: string;
  message_id: Id<"MessageRow">;
  name: string;
  size: number;
};

/** Gives the page at Google where the user agrees. Works for 15 minutes. */
export type BeginAccount = {
  /** To sign in again. */
  account?: Id<"AccountRow"> | null;
  /** Also asks for these. Otherwise for what the account has now; a new one asks for its calendars. */
  calendars?: boolean | null;
  contacts?: boolean | null;
  /** So the browser returns to the app that asked. */
  from_app: boolean;
  provider: string;
};

export type Begun = {
  /** The signed-in callback to open directly when `from_app` is true. It contains no credentials. */
  app_url: string | null;
  id: string;
  url: string;
};

/** Who has a calendar, and how they want to see it. */
export type CalendarMemberRow = {
  calendar_id: Id<"CalendarRow">;
  color: string | null;
  /** Minutes before, for events without their own. */
  reminders: number[];
  shown: boolean;
  user_id: Id<"User">;
};

/** Who has a calendar, and how they want to see it. */
export type CalendarMemberRowInput = {
  calendar_id: Id<"CalendarRow">;
  color?: string | null;
  /** Minutes before, for events without their own. */
  reminders: number[];
  shown: boolean;
  user_id: Id<"User">;
};

/** Its space: the one of the account, or chosen by the user. */
export type CalendarRow = {
  /** Without one, it is a calendar of TwoDB. */
  account_id: Id<"AccountRow"> | null;
  /** Server: when it was read, and why that failed. */
  checked_at: number | null;
  color: string;
  /** Also for people who join the workspace later. Never with an account. */
  for_everybody: boolean;
  /** Server: comes from a link. The link itself is in the encrypted store. */
  from_link: boolean;
  id: Id<"CalendarRow">;
  name: string;
  owner_id: Id<"User">;
  problem: string | null;
  /** Added by a link, or one at Google that can only be read. Server. */
  read_only: boolean;
  time_zone: string;
};

/** Its space: the one of the account, or chosen by the user. */
export type CalendarRowInput = {
  /** Without one, it is a calendar of TwoDB. */
  account_id?: Id<"AccountRow"> | null;
  /** Server: when it was read, and why that failed. */
  checked_at?: number | null;
  color: string;
  /** Also for people who join the workspace later. Never with an account. */
  for_everybody: boolean;
  /** Server: comes from a link. The link itself is in the encrypted store. */
  from_link: boolean;
  id: Id<"CalendarRow">;
  name: string;
  owner_id: Id<"User">;
  problem?: string | null;
  /** Added by a link, or one at Google that can only be read. Server. */
  read_only: boolean;
  time_zone: string;
};

/** Changes up to 500 SMS conversations: moves them, marks them as read, stars or mutes them. Empty fields stay as they are. */
export type ChangeSmsThreads = {
  add_labels: Id<"LabelRow">[];
  ids: Id<"SmsThreadRow">[];
  muted?: boolean | null;
  /** inbox, archive, spam, trash */
  place?: string | null;
  read?: boolean | null;
  remove_labels: Id<"LabelRow">[];
  starred?: boolean | null;
};

/** Changes up to 500 conversations at once: moves them, marks them as read, stars, mutes, snoozes them or sets labels. Empty fields stay as they are. If one of them fails, nothing is changed. */
export type ChangeThreads = {
  add_labels: Id<"LabelRow">[];
  ids: Id<"ThreadRow">[];
  muted?: boolean | null;
  /** inbox, archive, spam, trash */
  place?: string | null;
  read?: boolean | null;
  remove_labels: Id<"LabelRow">[];
  snooze?: (Snooze | null);
  starred?: boolean | null;
};

export type Condition = {
  field: Field;
  has: string;
};

export type Contact = {
  contact: ContactRow;
  groups: Id<"ContactGroupRow">[];
  values: ContactValueRow[];
};

export type ContactGroupRow = {
  id: Id<"ContactGroupRow">;
  name: string;
  owner_id: Id<"User">;
};

export type ContactInGroupRow = {
  contact_id: Id<"ContactRow">;
  group_id: Id<"ContactGroupRow">;
};

export type ContactInput = {
  contact: ContactRowInput;
  groups: Id<"ContactGroupRow">[];
  values: ContactValueRow[];
};

export type ContactPage = {
  contacts: Contact[];
  next: string | null;
};

export type ContactRow = {
  /** With one, it is kept the same in this account. */
  account_id: Id<"AccountRow"> | null;
  birthday: string | null;
  company: string;
  edited_at: number;
  first_name: string;
  id: Id<"ContactRow">;
  job: string;
  last_name: string;
  name: string;
  notes: string;
  owner_id: Id<"User">;
  photo: Id<"File"> | null;
  /** twodb, account, phone. Those of the phone can only be read. */
  source: string;
  starred: boolean;
};

export type ContactRowInput = {
  /** With one, it is kept the same in this account. */
  account_id?: Id<"AccountRow"> | null;
  birthday?: string | null;
  company: string;
  edited_at: number;
  first_name: string;
  id: Id<"ContactRow">;
  job: string;
  last_name: string;
  name: string;
  notes: string;
  owner_id: Id<"User">;
  photo?: Id<"File"> | null;
  /** twodb, account, phone. Those of the phone can only be read. */
  source: string;
  starred: boolean;
};

export type ContactValueRow = {
  contact_id: Id<"ContactRow">;
  id: Id<"ContactValueRow">;
  /** email, phone, address, web */
  kind: string;
  label: string;
  /** For comparing: small letters, or a number such as +919876543210. */
  plain: string;
  value: string;
};

/** Deletes a calendar with all its events. Cannot be undone. */
export type DeleteCalendar = {
  id: Id<"CalendarRow">;
};

/** Deletes a contact, also at its account if it is kept there. Not possible for contacts from a phone. Cannot be undone. */
export type DeleteContact = {
  id: Id<"ContactRow">;
};

/** Deletes a mail that is being written, with its files. Cannot be undone. */
export type DeleteDraft = {
  id: Id<"DraftRow">;
};

/** Deletes an event, or some days of one that repeats. Cannot be undone. */
export type DeleteEvent = {
  id: Id<"EventRow">;
  /** Sends mail to the guests that it does not take place. */
  tell_guests: boolean;
  /** Only matters for an event that repeats. */
  which: Which;
};

/** Deletes a group. Its contacts stay. */
export type DeleteGroup = {
  id: Id<"ContactGroupRow">;
};

/** Removes an address from which an account can send. */
export type DeleteIdentity = {
  account: Id<"AccountRow">;
  id: Id<"IdentityRow">;
};

/** Deletes a label and takes it off all conversations. The mails stay. Cannot be undone. */
export type DeleteLabel = {
  id: Id<"LabelRow">;
};

/** Deletes a rule. What it did with mails stays. */
export type DeleteRule = {
  id: Id<"RuleRow">;
};

/** Deletes one SMS here. One that is still waiting is not sent. Cannot be undone. */
export type DeleteSms = {
  id: Id<"SmsRow">;
};

export type DraftDetails = {
  draft: DraftRow;
  files: DraftFileRow[];
};

export type DraftFileRow = {
  content_id: string | null;
  /** Instead of `file`, when forwarding: a file belongs to one row, so the server copies it. */
  copy_of: Id<"AttachmentRow"> | null;
  draft_id: Id<"DraftRow">;
  file: Id<"File"> | null;
  id: Id<"DraftFileRow">;
  kind: string;
  name: string;
  size: number;
};

export type DraftFileRowInput = {
  content_id?: string | null;
  /** Instead of `file`, when forwarding: a file belongs to one row, so the server copies it. */
  copy_of?: Id<"AttachmentRow"> | null;
  draft_id: Id<"DraftRow">;
  file?: Id<"File"> | null;
  id: Id<"DraftFileRow">;
  kind: string;
  name: string;
  size: number;
};

export type DraftRow = {
  /** The mail it answers or forwards. */
  about: Id<"MessageRow"> | null;
  account_id: Id<"AccountRow">;
  bcc: Person[];
  cc: Person[];
  edited_at: number;
  html: string;
  id: Id<"DraftRow">;
  identity_id: Id<"IdentityRow"> | null;
  /** new, reply, forward */
  kind: string;
  owner_id: Id<"User">;
  problem: string | null;
  recipients: Person[];
  send_at: number | null;
  /** App: draft, queued. Server: sending, sent, failed, unsure */
  state: string;
  subject: string;
};

export type DraftRowInput = {
  /** The mail it answers or forwards. */
  about?: Id<"MessageRow"> | null;
  account_id: Id<"AccountRow">;
  bcc: Person[];
  cc: Person[];
  edited_at: number;
  html: string;
  id: Id<"DraftRow">;
  identity_id?: Id<"IdentityRow"> | null;
  /** new, reply, forward */
  kind: string;
  owner_id: Id<"User">;
  problem?: string | null;
  recipients: Person[];
  send_at?: number | null;
  /** App: draft, queued. Server: sending, sent, failed, unsure */
  state: string;
  subject: string;
};

export type EventRow = {
  /** For whole days: midnight UTC of the first day, and of the day after the last one. */
  all_day: boolean;
  busy: boolean;
  calendar_id: Id<"CalendarRow">;
  description: string;
  edited_at: number;
  ends_at: number;
  guests: Guest[];
  /** Of a changed occurrence: `EventRow::occurrence_id`. */
  id: Id<"EventRow">;
  instead_of: number | null;
  link: string | null;
  location: string;
  organizer: (Person | null);
  /** The end of the last one, far in the future if it never ends. For finding a week quickly. */
  over_at: number;
  reminders: number[] | null;
  /** RRULE, e.g. `FREQ=WEEKLY;BYDAY=MO` */
  repeats: string | null;
  /** One changed occurrence: the event it belongs to, and when it should have started. If its state is `cancelled`, this day is left out, as in `skipped`. */
  series_id: Id<"EventRow"> | null;
  /** Starts of the days that are left out. */
  skipped: number[];
  starts_at: number;
  /** confirmed, tentative, cancelled */
  state: string;
  time_zone: string;
  title: string;
  /** The id the event has in every calendar program. */
  uid: string;
};

export type EventRowInput = {
  /** For whole days: midnight UTC of the first day, and of the day after the last one. */
  all_day: boolean;
  busy: boolean;
  calendar_id: Id<"CalendarRow">;
  description: string;
  edited_at: number;
  ends_at: number;
  guests: Guest[];
  /** Of a changed occurrence: `EventRow::occurrence_id`. */
  id: Id<"EventRow">;
  instead_of?: number | null;
  link?: string | null;
  location: string;
  organizer: (Person | null);
  /** The end of the last one, far in the future if it never ends. For finding a week quickly. */
  over_at: number;
  reminders: number[] | null;
  /** RRULE, e.g. `FREQ=WEEKLY;BYDAY=MO` */
  repeats?: string | null;
  /** One changed occurrence: the event it belongs to, and when it should have started. If its state is `cancelled`, this day is left out, as in `skipped`. */
  series_id?: Id<"EventRow"> | null;
  /** Starts of the days that are left out. */
  skipped: number[];
  starts_at: number;
  /** confirmed, tentative, cancelled */
  state: string;
  time_zone: string;
  title: string;
  /** The id the event has in every calendar program. */
  uid: string;
};

export type Field = "From" | "To" | "Subject" | "Text" | "HasFile";

/** Only by the user who began it. */
export type FinishAccount = {
  code: string;
  state: string;
};

export type Found = {
  contacts: ContactRow[];
  events: EventRow[];
  next: string | null;
  sms: SmsRow[];
  threads: ThreadInfo[];
};

/** One contact with all addresses, numbers and groups. The ids come from `engage.contact.list`. */
export type GetContact = {
  id: Id<"ContactRow">;
};

/** One event by its id. The ids come from `engage.event.list`. For one that repeats, `repeats` has the rule. */
export type GetEvent = {
  id: Id<"EventRow">;
};

/** Never gives back the secret. */
export type GetGoogle = Record<string, never>;

/** How it was signed in, to fill in the form when the password has changed. */
export type GetServers = {
  id: Id<"AccountRow">;
};

/** Opens one conversation, also when a search links to one outside the selected view. */
export type GetSmsThread = {
  id: Id<"SmsThreadRow">;
};

/** One conversation with all its mails, files and drafts. Long ones come with the text of the newest 20 mails only. */
export type GetThread = {
  id: Id<"ThreadRow">;
  /** Also the texts of all older mails. */
  older_texts: boolean;
};

export type GoogleSetup = {
  /** To enter at Google. */
  back: string;
  /** Only for Engage. */
  client_id: string | null;
  has_secret: boolean;
  /** The one for signing in to this server. It is used if there is no other. */
  server_client: string | null;
};

export type Guest = {
  answer: Answer;
  optional: boolean;
  person: Person;
};

export type IdentityRow = {
  account_id: Id<"AccountRow">;
  address: string;
  id: Id<"IdentityRow">;
  name: string;
  signature: string | null;
};

export type IdentityRowInput = {
  account_id: Id<"AccountRow">;
  address: string;
  id: Id<"IdentityRow">;
  name: string;
  signature?: string | null;
};

/** E.g. Yahoo, with a hint about its app passwords. */
export type ImapPreset = {
  hint: string;
  id: string;
  imap: MailServer;
  label: string;
  smtp: MailServer;
};

export type ImapServers = {
  imap: MailServer;
  smtp: MailServer;
  user: string;
};

/** An invitation that came by mail. */
export type Invite = {
  cancelled: boolean;
  event_id: Id<"EventRow"> | null;
  starts_at: number;
  title: string;
  uid: string;
};

export type LabelRow = {
  color: string;
  id: Id<"LabelRow">;
  /** Shown inside another one. */
  inside: Id<"LabelRow"> | null;
  name: string;
  owner_id: Id<"User">;
  position: number;
};

export type LabelRowInput = {
  color: string;
  id: Id<"LabelRow">;
  /** Shown inside another one. */
  inside?: Id<"LabelRow"> | null;
  name: string;
  owner_id: Id<"User">;
  position: number;
};

/** Lists the user's contacts by name, with their addresses, numbers and groups. */
export type ListContacts = {
  /** `next` of the last page. */
  after?: string | null;
  /** 1 to 500. */
  count: number;
  group?: Id<"ContactGroupRow"> | null;
  starred_only: boolean;
  /** Words of the contact, or the beginning of a mail address or number. */
  text?: string | null;
};

/** Lists mails that are not sent yet, with their files: drafts, those that wait for their time, and those that failed. */
export type ListDrafts = Record<string, never>;

/** Lists events between two times, up to 400 days. Events that repeat are there once for each time. */
export type ListEvents = {
  /** Empty: all of the user. */
  calendars: Id<"CalendarRow">[];
  /** Milliseconds since 1970, UTC. */
  from: number;
  /** Milliseconds since 1970, UTC. */
  until: number;
};

/** The reminders of the user that were due since `after`, but not older than a day. */
export type ListReminders = {
  /** Milliseconds since 1970, UTC. */
  after: number;
};

/** Lists the user's rules for new mail: what a mail must have, and what is done with it then. */
export type ListRules = Record<string, never>;

/** Lists the senders the user has decided about: blocked, or their pictures are always shown. */
export type ListSenders = Record<string, never>;

/** The messages of one SMS conversation, the newest first. The ids come from `engage.sms.threads`. */
export type ListSms = {
  /** `next` of the last page. */
  after?: string | null;
  /** 1 to 500. */
  count: number;
  thread: Id<"SmsThreadRow">;
};

/** Lists SMS conversations, the newest first. `codes` gives those with a code for signing in somewhere. */
export type ListSmsThreads = {
  /** `next` of the last page. */
  after?: string | null;
  /** 1 to 200. */
  count: number;
  /** Only conversations with this label, also across inbox, archive, spam and trash. */
  label?: Id<"LabelRow"> | null;
  /** Empty: all phone lines of the user. */
  lines: Id<"SmsLineRow">[];
  /** inbox, archive, spam, trash, codes */
  view: string;
};

/** Lists conversations of mail, the newest first; snoozed ones by when they come back. The texts come from `engage.thread.get`. */
export type ListThreads = {
  /** Empty: all of them. */
  accounts: Id<"AccountRow">[];
  /** `next` of the last page. */
  after?: string | null;
  /** 1 to 200. */
  count: number;
  label?: Id<"LabelRow"> | null;
  unread_only: boolean;
  /** inbox, archive, spam, trash, snoozed, starred, sent, all */
  view: string;
};

/** Loads a picture from the internet that is linked in a mail. The server fetches it, so the sender does not learn who looks, or where. */
export type LoadImage = {
  message: Id<"MessageRow">;
  /** Exactly as it is in the HTML of the mail. */
  url: string;
};

export type LoadedImage = {
  /** base64 */
  data: string;
  kind: string;
};

export type MailServer = {
  host: string;
  port: number;
  security: Security;
};

/** Makes one contact out of 2 to 50. The first one stays and gets what the others have; the others are deleted. Cannot be undone. */
export type MergeContacts = {
  ids: Id<"ContactRow">[];
};

/** Has the id of its message. Server. */
export type MessageBodyRow = {
  /** Longer than 1 MB. The rest is in the original. */
  cut: boolean;
  /** Without scripts, forms and anything else that is dangerous. */
  html: string | null;
  id: Id<"MessageRow">;
  owner_id: Id<"User">;
  text: string;
};

/** Server, except `trashed`. */
export type MessageRow = {
  account_id: Id<"AccountRow">;
  at: number;
  bcc: Person[];
  cc: Person[];
  /** in, out */
  direction: string;
  /** `Message-ID` of the mail. */
  header_id: string;
  id: Id<"MessageRow">;
  invite: (Invite | null);
  /** The original mail, complete. */
  original: Id<"File"> | null;
  owner_id: Id<"User">;
  recipients: Person[];
  reply_to: Person[];
  sender: Person;
  size: number;
  snippet: string;
  subject: string;
  thread_id: Id<"ThreadRow">;
  trashed: boolean;
  unsubscribe: string | null;
  /** Whether SPF, DKIM and DMARC say that the sender is real: pass, fail, unknown */
  verified: string;
};

export type Occurrence = {
  ends_at: number;
  event: EventRow;
  starts_at: number;
};

/** Gives a link to download an attachment of a mail. It works for 5 minutes. The ids come from `engage.thread.get`. */
export type OpenAttachment = {
  id: Id<"AttachmentRow">;
  /** For a picture: small, large */
  image?: string | null;
  message: Id<"MessageRow">;
};

/** Gives a link to download the complete mail as a file (.eml). Fetches it from the provider if it is not here. */
export type OpenOriginal = {
  id: Id<"MessageRow">;
};

export type Overview = {
  accounts: AccountRow[];
  calendar_views: CalendarMemberRow[];
  calendars: CalendarRow[];
  groups: ContactGroupRow[];
  identities: IdentityRow[];
  labels: LabelRow[];
  lines: SmsLineRow[];
  preference: (PreferenceRow | null);
  /** gmail is missing until the super admin has set it up. */
  providers: ProviderInfo[];
  unread: Unread[];
};

export type Person = {
  address: string;
  name: string;
};

export type PreferenceRow = {
  default_account: Id<"AccountRow"> | null;
  default_calendar: Id<"CalendarRow"> | null;
  /** `Id::derived` from the user. */
  id: Id<"PreferenceRow">;
  owner_id: Id<"User">;
  swipe_left: string;
  swipe_right: string;
  time_zone: string;
  /** Seconds in which sending can be undone. */
  undo_seconds: number;
  week_starts: string;
};

export type PreferenceRowInput = {
  default_account?: Id<"AccountRow"> | null;
  default_calendar?: Id<"CalendarRow"> | null;
  /** `Id::derived` from the user. */
  id: Id<"PreferenceRow">;
  owner_id: Id<"User">;
  swipe_left: string;
  swipe_right: string;
  time_zone: string;
  /** Seconds in which sending can be undone. */
  undo_seconds: number;
  week_starts: string;
};

export type ProviderInfo = {
  id: string;
  label: string;
  presets: ImapPreset[];
  ready: boolean;
};

/** Starts looking for new mail now, also in calendars and contacts. Asking again within 10 seconds does nothing. */
export type RefreshAccounts = {
  /** Without one, all accounts. */
  account?: Id<"AccountRow"> | null;
};

export type Reminder = {
  /** When to remind */
  at: number;
  event: EventRow;
  starts_at: number;
};

/** Deletes its mail, calendars and contacts here. Nothing changes at the provider. */
export type RemoveAccount = {
  id: Id<"AccountRow">;
};

export type RuleRow = {
  /** Without one, for all accounts. */
  account_id: Id<"AccountRow"> | null;
  actions: Action[];
  active: boolean;
  conditions: Condition[];
  id: Id<"RuleRow">;
  name: string;
  owner_id: Id<"User">;
  position: number;
};

export type RuleRowInput = {
  /** Without one, for all accounts. */
  account_id?: Id<"AccountRow"> | null;
  actions: Action[];
  active: boolean;
  conditions: Condition[];
  id: Id<"RuleRow">;
  name: string;
  owner_id: Id<"User">;
  position: number;
};

/** Uses a rule for all mail that is here already. It runs in the background. */
export type RunRule = {
  id: Id<"RuleRow">;
};

/** Changes the settings of a mail account. Empty fields stay as they are. `engage.needs_permission` if calendars or contacts were not allowed at Google yet: then the user has to sign in again with them. */
export type SaveAccount = {
  /** Whether its calendars are kept here too. */
  calendars?: boolean | null;
  color?: string | null;
  /** Whether its contacts are kept here too. */
  contacts?: boolean | null;
  id: Id<"AccountRow">;
  name?: string | null;
  /** all, important, none */
  notify?: string | null;
  signature?: string | null;
};

/** Creates a calendar, or changes its name, color, time zone and whether everybody in the workspace has it. A new one goes into the selected space, or into the one of its account. */
export type SaveCalendar = {
  calendar: CalendarRowInput;
};

/** Creates a contact, or replaces it with all its values and groups: those that are missing are taken away. Contacts from a phone (`source` is `phone`) cannot be changed. */
export type SaveContact = {
  contact: ContactInput;
};

/** Creates a draft of a mail, or replaces it. The caller chooses the id. Does not send it: that is `engage.draft.send`. */
export type SaveDraft = {
  draft: DraftRowInput;
  /** `edited_at` of the draft as it was read. Empty for a new one. If it was changed since, the error is `engage.draft_changed`. */
  read_at?: number | null;
};

/** Creates an event, or changes it. The caller chooses the id of a new one. The calendars come from `engage.start`. */
export type SaveEvent = {
  event: EventRowInput;
  /** Sends mail to the guests */
  tell_guests: boolean;
  /** Only matters for an event that repeats. */
  which: Which;
};

/** Without a client id, the one of the server is used again. */
export type SaveGoogle = {
  client_id: string;
  secret?: string | null;
};

/** Creates a group of contacts, or changes its name. Who is in it is saved with `engage.contact.save`. */
export type SaveGroup = {
  group: ContactGroupRow;
};

/** Adds or changes an address from which an account can send. They are listed in `engage.start`. */
export type SaveIdentity = {
  identity: IdentityRowInput;
};

/** Creates a label for mail, or changes its name, color and place. The caller chooses the id of a new one. */
export type SaveLabel = {
  label: LabelRowInput;
};

/** Changes a phone line for SMS, e.g. its name, number or color. The app on the phone makes new ones. Send the whole row: `lines` of `engage.start`. */
export type SaveLine = {
  line: SmsLineRow;
};

/** Saves the user's settings: default account and calendar, seconds for undoing, time zone, first day of the week. Send the whole row: `preference` of `engage.start`. */
export type SavePreference = {
  preference: PreferenceRowInput;
};

/** Creates or changes a rule for mail that comes in from now on. For mail that is here already, there is `engage.rule.run`. */
export type SaveRule = {
  rule: RuleRowInput;
};

/** Blocks a sender or not, or always shows the pictures in their mails or not. Empty fields stay as they are. */
export type SaveSender = {
  /** A mail address, or for SMS a number or the name of a company. */
  address: string;
  blocked?: boolean | null;
  show_images?: boolean | null;
};

/** Searches mail, events, contacts and SMS. For mail, the text can also have `from:asha`, `to:`, `subject:`, `label:`, `has:file`, `before:2026-01-31`, `after:`, `in:trash`. */
export type Search = {
  /** `next` of the last page. Then only mail is found. */
  after?: string | null;
  /** 1 to 200. */
  count: number;
  /** What to look through, at least one of: mail, events, contacts, sms */
  kinds: string[];
  text: string;
};

export type Security = "Tls" | "StartTls";

/** Sends a draft. Without a time, it goes out after the seconds the user has set for undoing (usually 10). */
export type SendDraft = {
  /** When to send it, up to a year ahead, in milliseconds since 1970, UTC. */
  at?: number | null;
  id: Id<"DraftRow">;
};

/** Writes a mail and sends it at once. It cannot be taken back. Needs `text` or `html`. The accounts come from `engage.start`. */
export type SendMail = {
  account: Id<"AccountRow">;
  /** The mail it is a reply to. */
  answers?: Id<"MessageRow"> | null;
  bcc: Person[];
  cc: Person[];
  /** Together up to 5 MB. For more, use a draft. */
  files: SmallFile[];
  html?: string | null;
  /** The caller chooses it. The same one again sends nothing, so trying again is safe. */
  id: Id<"DraftRow">;
  recipients: Person[];
  subject: string;
  /** One of the two is enough. */
  text?: string | null;
};

/** Sends an SMS by the user's phone. If the phone is offline, it waits for up to a day. The lines come from `engage.start`. */
export type SendSms = {
  body: string;
  /** The caller chooses it. The same one again sends nothing, so trying again is safe. */
  id: Id<"SmsRow">;
  line: Id<"SmsLineRow">;
  /** Who gets it. With the country, such as +919876543210. */
  numbers: string[];
};

/** Every address the user had mail with. For suggestions while typing, and decisions about a sender. */
export type SenderRow = {
  address: string;
  blocked: boolean;
  /** `Id::derived` from user and address. */
  id: Id<"SenderRow">;
  last_at: number;
  name: string;
  owner_id: Id<"User">;
  show_images: boolean;
  written: number;
};

/** Replaces the list. Only by its owner, and not for calendars of an account. */
export type ShareCalendar = {
  everybody: boolean;
  id: Id<"CalendarRow">;
  with: Id<"User">[];
};

/** Together up to 5 MB. For more, use a draft. */
export type SmallFile = {
  /** base64 */
  data: string;
  kind: string;
  name: string;
};

/** Pictures and other parts of an MMS. */
export type SmsFileRow = {
  file: Id<"File">;
  id: Id<"SmsFileRow">;
  kind: string;
  size: number;
  sms_id: Id<"SmsRow">;
};

/** A SIM in a phone. */
export type SmsLineRow = {
  color: string;
  /** The phone that sends for this line, as the app calls itself. */
  device: string;
  id: Id<"SmsLineRow">;
  number: string;
  owner_id: Id<"User">;
  phone: string;
  /** The phone was last connected. */
  seen_at: number;
  sim: string;
};

export type SmsPage = {
  files: SmsFileRow[];
  messages: SmsRow[];
  next: string | null;
};

export type SmsRow = {
  at: number;
  body: string;
  /** A code for signing in somewhere. */
  code: string | null;
  /** in, out */
  direction: string;
  /** Of one that the phone has: `SmsRow::id_of`, so importing twice does nothing. */
  id: Id<"SmsRow">;
  line_id: Id<"SmsLineRow">;
  /** Who wrote it, or who gets it. If it goes to several, all of them with commas. */
  number: string;
  owner_id: Id<"User">;
  problem: string | null;
  /** received; queued, sending, sent, delivered, failed, unsure */
  state: string;
  thread_id: Id<"SmsThreadRow">;
};

export type SmsThreadDetails = {
  labels: SmsThreadLabelRow[];
  thread: SmsThreadRow;
};

export type SmsThreadLabelRow = {
  label_id: Id<"LabelRow">;
  thread_id: Id<"SmsThreadRow">;
};

export type SmsThreadPage = {
  /** Only for `codes`: the newest one of each conversation */
  codes: SmsRow[];
  /** The private labels of each conversation, keyed by thread id. */
  labels: SmsThreadLabelRow[];
  next: string | null;
  threads: SmsThreadRow[];
};

export type SmsThreadRow = {
  /** `SmsThreadRow::id_of`, so phone and server make the same one. */
  id: Id<"SmsThreadRow">;
  last_at: number;
  last_in_at: number;
  line_id: Id<"SmsLineRow">;
  muted: boolean;
  /** In the form for comparing, such as +919876543210, and in order. */
  numbers: string[];
  owner_id: Id<"User">;
  /** inbox, archive, spam, trash */
  place: string;
  placed_for: number;
  seen_at: number;
  snippet: string;
  starred: boolean;
};

export type Snooze = ("Never" | {
  Until: {
    at: number;
  };
});

/** The user's mail accounts, sender addresses, labels, calendars, phone lines for SMS, groups of contacts and settings, and how much is unread. Most ids for the other methods come from here. */
export type Start = Record<string, never>;

/** Finds up to 10 people whose name or mail address begins with this text: contacts first, then people the user had mail with. */
export type SuggestPeople = {
  text: string;
};

export type ThreadDetails = {
  attachments: AttachmentRow[];
  bodies: MessageBodyRow[];
  drafts: DraftRow[];
  info: ThreadInfo;
  messages: MessageRow[];
};

export type ThreadInfo = {
  labels: Id<"LabelRow">[];
  thread: ThreadRow;
  unread: boolean;
};

export type ThreadLabelRow = {
  label_id: Id<"LabelRow">;
  thread_id: Id<"ThreadRow">;
};

export type ThreadPage = {
  next: string | null;
  threads: ThreadInfo[];
};

export type ThreadRow = {
  account_id: Id<"AccountRow">;
  has_files: boolean;
  has_sent: boolean;
  id: Id<"ThreadRow">;
  last_at: number;
  /** The newest one from somebody else. */
  last_in_at: number;
  messages: number;
  muted: boolean;
  owner_id: Id<"User">;
  people: Person[];
  /** inbox, archive, spam, trash */
  place: string;
  /** `last_at` as the user saw it when moving the conversation. A newer mail brings it back. */
  placed_for: number;
  /** Unread if `last_in_at` is later. */
  seen_at: number;
  snippet: string;
  snoozed_until: number | null;
  starred: boolean;
  subject: string;
};

/** Puts one mail of a conversation into the trash, or takes it out again with `back`. */
export type TrashMessage = {
  back: boolean;
  id: Id<"MessageRow">;
};

/** Stops a mail that waits to be sent. It is a draft again. `engage.already_sent` if it is too late. */
export type UndoSend = {
  id: Id<"DraftRow">;
};

export type Unread = {
  account: Id<"AccountRow"> | null;
  count: number;
  line: Id<"SmsLineRow"> | null;
};

/** As the mail offers it: by a request, or by a mail. */
export type Unsubscribe = {
  id: Id<"MessageRow">;
};

/** Saves how the user sees a calendar: color, shown or not, and reminders in minutes before an event. Others do not notice. */
export type ViewCalendar = {
  view: CalendarMemberRowInput;
};

/** Which days of an event that repeats. `starts_at` is when that day should start in its series, in milliseconds since 1970. */
export type Which = ("All" | {
  OnlyThis: {
    starts_at: number;
  };
} | {
  FromHere: {
    starts_at: number;
  };
});
