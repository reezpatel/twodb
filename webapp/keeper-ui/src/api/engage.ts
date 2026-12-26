// Written by `twodb types`. Do not edit.
import type { Id } from "./client.ts";

/** Can be called from outside. */
export interface Methods {
  /** Everything the menus need, in one call. */
  "engage.start": { params: Start; result: Overview; error: never };
  "engage.preference.save": { params: SavePreference; result: null; error: never };
  /** Gives the page at Google where the user agrees. Works for 15 minutes. Not with an API key. */
  "engage.account.begin": { params: BeginAccount; result: Begun; error: never };
  /** Only by the user who began it. Not with an API key. */
  "engage.account.finish": { params: FinishAccount; result: AccountRow; error: never };
  /** Signs in to both servers first, so mistakes show up at once. Not with an API key. */
  "engage.account.add_imap": { params: AddImap; result: AccountRow; error: never };
  /** How it was signed in, to fill in the form when the password has changed. Not with an API key. */
  "engage.account.servers": { params: GetServers; result: ImapServers; error: never };
  /** Empty fields stay as they are. `engage.needs_permission` if calendars or contacts were not allowed at Google yet: then begin to sign in again with them. */
  "engage.account.save": { params: SaveAccount; result: AccountRow; error: never };
  /** Looks for new mail now, also in calendars and contacts. For the refresh button. Asking again within 10 seconds does nothing. */
  "engage.account.refresh": { params: RefreshAccounts; result: null; error: never };
  /** Deletes its mail, calendars and contacts here. Nothing changes at the provider. Not with an API key. */
  "engage.account.remove": { params: RemoveAccount; result: null; error: never };
  "engage.account.save_identity": { params: SaveIdentity; result: null; error: never };
  "engage.account.delete_identity": { params: DeleteIdentity; result: null; error: never };
  "engage.thread.list": { params: ListThreads; result: ThreadPage; error: never };
  /** With all mails. Long conversations come with the text of the newest 20 only. */
  "engage.thread.get": { params: GetThread; result: ThreadDetails; error: never };
  /** Up to 500 at once. All or none. */
  "engage.thread.change": { params: ChangeThreads; result: null; error: never };
  /** One mail of a conversation, or back again. */
  "engage.message.trash": { params: TrashMessage; result: null; error: never };
  /** A link to the complete mail as a file. */
  "engage.message.original": { params: OpenOriginal; result: string; error: never };
  /** A picture from the internet, fetched by the server, so the sender does not learn who looks, or where. */
  "engage.message.image": { params: LoadImage; result: LoadedImage; error: never };
  /** As the mail offers it: by a request, or by a mail. Not with an API key. */
  "engage.message.unsubscribe": { params: Unsubscribe; result: null; error: never };
  /** Takes the file out of the original if nobody opened it before. The link works for 5 minutes. */
  "engage.attachment.open": { params: OpenAttachment; result: string; error: never };
  /** Words, and `from:asha`, `to:`, `subject:`, `label:`, `has:file`, `before:2026-01-31`, `after:`, `in:trash`. */
  "engage.search": { params: Search; result: Found; error: never };
  "engage.draft.list": { params: ListDrafts; result: DraftDetails[]; error: never };
  /** Creates it, or replaces it. `edited_at` must be the one the caller has read; otherwise `engage.draft_changed`. */
  "engage.draft.save": { params: SaveDraft; result: DraftRow; error: never };
  /** Then send the file with `kernel.file.upload_link` and `kernel.file.finish`. */
  "engage.draft.attach": { params: Attach; result: null; error: never };
  /** Without a time: after the user's seconds for undoing. */
  "engage.draft.send": { params: SendDraft; result: DraftRow; error: never };
  /** Back to a draft. `engage.already_sent` if it is too late. */
  "engage.draft.undo": { params: UndoSend; result: DraftRow; error: never };
  "engage.draft.delete": { params: DeleteDraft; result: null; error: never };
  /** For scripts and other plugins: writes and sends in one step. */
  "engage.mail.send": { params: SendMail; result: DraftRow; error: never };
  "engage.label.save": { params: SaveLabel; result: null; error: never };
  "engage.label.delete": { params: DeleteLabel; result: null; error: never };
  "engage.rule.list": { params: ListRules; result: RuleRow[]; error: never };
  "engage.rule.save": { params: SaveRule; result: null; error: never };
  "engage.rule.delete": { params: DeleteRule; result: null; error: never };
  /** Also for mail that is here already, in the background. */
  "engage.rule.run": { params: RunRule; result: null; error: never };
  /** While typing an address: contacts first, then people the user wrote to. */
  "engage.sender.suggest": { params: SuggestPeople; result: Person[]; error: never };
  /** Only those with a decision: blocked, or pictures are always shown. */
  "engage.sender.list": { params: ListSenders; result: SenderRow[]; error: never };
  "engage.sender.save": { params: SaveSender; result: null; error: never };
  /** A new one goes into the selected space, or into the one of its account. */
  "engage.calendar.save": { params: SaveCalendar; result: CalendarRow; error: never };
  /** Follows a calendar by its link. Reads it first, so mistakes show up at once. Not with an API key. */
  "engage.calendar.add_link": { params: AddCalendarLink; result: CalendarRow; error: never };
  /** Not with an API key. */
  "engage.calendar.delete": { params: DeleteCalendar; result: null; error: never };
  /** Replaces the list. Only by its owner, and not for calendars of an account. Not with an API key. */
  "engage.calendar.share": { params: ShareCalendar; result: null; error: never };
  /** Color, reminders, shown or not: only for the caller. */
  "engage.calendar.view": { params: ViewCalendar; result: null; error: never };
  /** Up to 400 days. Events that repeat are there once for each time. */
  "engage.event.list": { params: ListEvents; result: Occurrence[]; error: never };
  "engage.event.get": { params: GetEvent; result: EventRow; error: never };
  /** What the user wants to be reminded of since `after`, up to one day ago. For apps that are open. */
  "engage.event.reminders": { params: ListReminders; result: Reminder[]; error: never };
  "engage.event.save": { params: SaveEvent; result: EventRow; error: never };
  "engage.event.delete": { params: DeleteEvent; result: null; error: never };
  /** Answers an invitation and tells the organizer. Google does not take a note. */
  "engage.event.answer": { params: AnswerInvite; result: null; error: never };
  "engage.contact.list": { params: ListContacts; result: ContactPage; error: never };
  "engage.contact.get": { params: GetContact; result: Contact; error: never };
  "engage.contact.save": { params: SaveContact; result: null; error: never };
  "engage.contact.delete": { params: DeleteContact; result: null; error: never };
  /** Keeps the first one and moves everything into it. */
  "engage.contact.merge": { params: MergeContacts; result: Contact; error: never };
  "engage.contact.save_group": { params: SaveGroup; result: null; error: never };
  "engage.contact.delete_group": { params: DeleteGroup; result: null; error: never };
  "engage.sms.threads": { params: ListSmsThreads; result: SmsThreadPage; error: never };
  "engage.sms.list": { params: ListSms; result: SmsPage; error: never };
  /** The phone sends it. If the phone is offline, it waits. */
  "engage.sms.send": { params: SendSms; result: SmsRow; error: never };
  "engage.sms.change": { params: ChangeSmsThreads; result: null; error: never };
  /** Also takes back one that is still waiting. */
  "engage.sms.delete": { params: DeleteSms; result: null; error: never };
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

/** Answers an invitation and tells the organizer. Google does not take a note. */
export type AnswerInvite = {
  answer: Answer;
  id: Id<"EventRow">;
  note?: string | null;
};

/** Then send the file with `kernel.file.upload_link` and `kernel.file.finish`. */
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

export type ChangeSmsThreads = {
  ids: Id<"SmsThreadRow">[];
  muted?: boolean | null;
  place?: string | null;
  read?: boolean | null;
  starred?: boolean | null;
};

/** Up to 500 at once. All or none. */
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

export type DeleteCalendar = {
  id: Id<"CalendarRow">;
};

export type DeleteContact = {
  id: Id<"ContactRow">;
};

export type DeleteDraft = {
  id: Id<"DraftRow">;
};

export type DeleteEvent = {
  id: Id<"EventRow">;
  tell_guests: boolean;
  which: Which;
};

export type DeleteGroup = {
  id: Id<"ContactGroupRow">;
};

export type DeleteIdentity = {
  account: Id<"AccountRow">;
  id: Id<"IdentityRow">;
};

export type DeleteLabel = {
  id: Id<"LabelRow">;
};

export type DeleteRule = {
  id: Id<"RuleRow">;
};

/** Also takes back one that is still waiting. */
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

export type GetContact = {
  id: Id<"ContactRow">;
};

export type GetEvent = {
  id: Id<"EventRow">;
};

/** Never gives back the secret. */
export type GetGoogle = Record<string, never>;

/** How it was signed in, to fill in the form when the password has changed. */
export type GetServers = {
  id: Id<"AccountRow">;
};

/** With all mails. Long conversations come with the text of the newest 20 only. */
export type GetThread = {
  id: Id<"ThreadRow">;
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

export type ListContacts = {
  after?: string | null;
  count: number;
  group?: Id<"ContactGroupRow"> | null;
  starred_only: boolean;
  text?: string | null;
};

export type ListDrafts = Record<string, never>;

/** Up to 400 days. Events that repeat are there once for each time. */
export type ListEvents = {
  calendars: Id<"CalendarRow">[];
  from: number;
  until: number;
};

/** What the user wants to be reminded of since `after`, up to one day ago. For apps that are open. */
export type ListReminders = {
  after: number;
};

export type ListRules = Record<string, never>;

/** Only those with a decision: blocked, or pictures are always shown. */
export type ListSenders = Record<string, never>;

export type ListSms = {
  after?: string | null;
  count: number;
  thread: Id<"SmsThreadRow">;
};

export type ListSmsThreads = {
  after?: string | null;
  count: number;
  lines: Id<"SmsLineRow">[];
  /** inbox, archive, spam, trash, codes */
  view: string;
};

export type ListThreads = {
  accounts: Id<"AccountRow">[];
  after?: string | null;
  count: number;
  label?: Id<"LabelRow"> | null;
  unread_only: boolean;
  /** inbox, archive, spam, trash, snoozed, starred, sent, all */
  view: string;
};

/** A picture from the internet, fetched by the server, so the sender does not learn who looks, or where. */
export type LoadImage = {
  message: Id<"MessageRow">;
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

/** Keeps the first one and moves everything into it. */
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

/** Takes the file out of the original if nobody opened it before. The link works for 5 minutes. */
export type OpenAttachment = {
  id: Id<"AttachmentRow">;
  /** For a picture: small, large */
  image?: string | null;
  message: Id<"MessageRow">;
};

/** A link to the complete mail as a file. */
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

/** Looks for new mail now, also in calendars and contacts. For the refresh button. Asking again within 10 seconds does nothing. */
export type RefreshAccounts = {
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

/** Also for mail that is here already, in the background. */
export type RunRule = {
  id: Id<"RuleRow">;
};

/** Empty fields stay as they are. `engage.needs_permission` if calendars or contacts were not allowed at Google yet: then begin to sign in again with them. */
export type SaveAccount = {
  calendars?: boolean | null;
  color?: string | null;
  contacts?: boolean | null;
  id: Id<"AccountRow">;
  name?: string | null;
  notify?: string | null;
  signature?: string | null;
};

/** A new one goes into the selected space, or into the one of its account. */
export type SaveCalendar = {
  calendar: CalendarRowInput;
};

export type SaveContact = {
  contact: ContactInput;
};

/** Creates it, or replaces it. `edited_at` must be the one the caller has read; otherwise `engage.draft_changed`. */
export type SaveDraft = {
  draft: DraftRowInput;
  read_at?: number | null;
};

export type SaveEvent = {
  event: EventRowInput;
  /** Sends mail to the guests */
  tell_guests: boolean;
  which: Which;
};

/** Without a client id, the one of the server is used again. */
export type SaveGoogle = {
  client_id: string;
  secret?: string | null;
};

export type SaveGroup = {
  group: ContactGroupRow;
};

export type SaveIdentity = {
  identity: IdentityRowInput;
};

export type SaveLabel = {
  label: LabelRowInput;
};

export type SaveLine = {
  line: SmsLineRow;
};

export type SavePreference = {
  preference: PreferenceRowInput;
};

export type SaveRule = {
  rule: RuleRowInput;
};

export type SaveSender = {
  address: string;
  blocked?: boolean | null;
  show_images?: boolean | null;
};

/** Words, and `from:asha`, `to:`, `subject:`, `label:`, `has:file`, `before:2026-01-31`, `after:`, `in:trash`. */
export type Search = {
  after?: string | null;
  count: number;
  /** mail, events, contacts, sms */
  kinds: string[];
  text: string;
};

export type Security = "Tls" | "StartTls";

/** Without a time: after the user's seconds for undoing. */
export type SendDraft = {
  at?: number | null;
  id: Id<"DraftRow">;
};

/** For scripts and other plugins: writes and sends in one step. */
export type SendMail = {
  account: Id<"AccountRow">;
  answers?: Id<"MessageRow"> | null;
  bcc: Person[];
  cc: Person[];
  files: SmallFile[];
  html?: string | null;
  /** The caller chooses it. The same one again sends nothing, so trying again is safe. */
  id: Id<"DraftRow">;
  recipients: Person[];
  subject: string;
  /** One of the two is enough. */
  text?: string | null;
};

/** The phone sends it. If the phone is offline, it waits. */
export type SendSms = {
  body: string;
  /** The caller chooses it, as for `engage.mail.send`. */
  id: Id<"SmsRow">;
  line: Id<"SmsLineRow">;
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

export type SmsThreadPage = {
  /** Only for `codes`: the newest one of each conversation */
  codes: SmsRow[];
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

/** Everything the menus need, in one call. */
export type Start = Record<string, never>;

/** While typing an address: contacts first, then people the user wrote to. */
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

/** One mail of a conversation, or back again. */
export type TrashMessage = {
  back: boolean;
  id: Id<"MessageRow">;
};

/** Back to a draft. `engage.already_sent` if it is too late. */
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

/** Color, reminders, shown or not: only for the caller. */
export type ViewCalendar = {
  view: CalendarMemberRowInput;
};

/** `starts_at` is when it should start in its series. */
export type Which = ("All" | {
  OnlyThis: {
    starts_at: number;
  };
} | {
  FromHere: {
    starts_at: number;
  };
});
