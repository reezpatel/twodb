import { Schema } from "effect";

const Id = Schema.String.pipe(Schema.minLength(1), Schema.maxLength(128));
const Name = Schema.Trim.pipe(Schema.minLength(1), Schema.maxLength(200));
const Count = Schema.Union(Schema.Number, Schema.NumberFromString).pipe(Schema.int());
const Email = Schema.Trim.pipe(
  Schema.maxLength(320),
  Schema.pattern(/^(?:[A-Za-z0-9_'+\-]+\.)*[A-Za-z0-9_'+\-]*[A-Za-z0-9_+-]@(?:[A-Za-z0-9][A-Za-z0-9\-]*\.)+[A-Za-z]{2,}$/),
);
const Host = Schema.Trim.pipe(Schema.minLength(1), Schema.maxLength(253), Schema.pattern(/^[a-zA-Z0-9.-]+$/));
const Port = Schema.Number.pipe(Schema.int(), Schema.between(1, 65535));

export class ConnectionInput extends Schema.Class<ConnectionInput>("ConnectionInput")({
  username: Schema.String.pipe(Schema.minLength(1), Schema.maxLength(320)),
  password: Schema.String.pipe(Schema.minLength(1), Schema.maxLength(4096)),
  imapHost: Host,
  imapPort: Schema.optionalWith(Port, { default: () => 993 }),
}) {}
export interface Connection extends Schema.Schema.Type<typeof ConnectionInput> {}

export class CreateAccountInput extends Schema.Class<CreateAccountInput>("CreateAccountInput")({
  spaceId: Id,
  name: Name,
  address: Email,
  connection: ConnectionInput,
}) {}

export class ListAccountsInput extends Schema.Class<ListAccountsInput>("ListAccountsInput")({
  spaceId: Schema.optional(Id),
}) {}
export class AccountInput extends Schema.Class<AccountInput>("AccountInput")({ accountId: Id }) {}
export class StartGoogleInput extends Schema.Class<StartGoogleInput>("StartGoogleInput")({ spaceId: Id, name: Name }) {}
export class CompleteGoogleInput extends Schema.Class<CompleteGoogleInput>("CompleteGoogleInput")({
  state: Schema.String.pipe(Schema.minLength(20), Schema.maxLength(512)),
  callbackUrl: Schema.String.pipe(Schema.minLength(1), Schema.maxLength(8192)),
}) {}

export class FolderCreateInput extends Schema.Class<FolderCreateInput>("FolderCreateInput")({ accountId: Id, name: Name }) {}
export class FolderRenameInput extends Schema.Class<FolderRenameInput>("FolderRenameInput")({ accountId: Id, folderId: Id, name: Name }) {}
export class FolderDeleteInput extends Schema.Class<FolderDeleteInput>("FolderDeleteInput")({ accountId: Id, folderId: Id }) {}

export class ListMessagesInput extends Schema.Class<ListMessagesInput>("ListMessagesInput")({
  accountId: Id,
  folderId: Schema.optional(Id),
  limit: Schema.optionalWith(Count.pipe(Schema.between(1, 200)), { default: () => 100 }),
  offset: Schema.optionalWith(Count.pipe(Schema.nonNegative()), { default: () => 0 }),
}) {}
export class MessageInput extends Schema.Class<MessageInput>("MessageInput")({ accountId: Id, messageId: Id }) {}
export class MoveMessageInput extends Schema.Class<MoveMessageInput>("MoveMessageInput")({ accountId: Id, messageId: Id, folderId: Id }) {}

const Day = Schema.String.pipe(
  Schema.pattern(/^\d{4}-\d{2}-\d{2}$/),
  Schema.filter((value) => {
    const [y, m, d] = value.split("-").map(Number);
    const date = new Date(Date.UTC(y, m - 1, d));
    return date.getUTCFullYear() === y && date.getUTCMonth() === m - 1 && date.getUTCDate() === d ? undefined : "Invalid calendar date";
  }),
);
export class ListEventsInput extends Schema.Class<ListEventsInput>("ListEventsInput")({
  accountId: Id,
  from: Day,
  to: Day,
  limit: Schema.optionalWith(Count.pipe(Schema.between(1, 500)), { default: () => 500 }),
  offset: Schema.optionalWith(Count.pipe(Schema.nonNegative()), { default: () => 0 }),
}) {}

const ContactFields = {
  name: Schema.Trim.pipe(Schema.maxLength(200)),
  email: Email,
  phone: Schema.Trim.pipe(Schema.maxLength(100)),
  company: Schema.Trim.pipe(Schema.maxLength(200)),
  notes: Schema.String.pipe(Schema.maxLength(20000)),
  pinned: Schema.Boolean,
};
export class ListContactsInput extends Schema.Class<ListContactsInput>("ListContactsInput")({
  accountId: Id,
  q: Schema.optionalWith(Schema.String.pipe(Schema.maxLength(200)), { default: () => "" }),
  limit: Schema.optionalWith(Count.pipe(Schema.between(1, 200)), { default: () => 100 }),
  offset: Schema.optionalWith(Count.pipe(Schema.nonNegative()), { default: () => 0 }),
}) {}
export class CreateContactInput extends Schema.Class<CreateContactInput>("CreateContactInput")({
  accountId: Id,
  name: Schema.optionalWith(ContactFields.name, { default: () => "" }),
  email: ContactFields.email,
  phone: Schema.optionalWith(ContactFields.phone, { default: () => "" }),
  company: Schema.optionalWith(ContactFields.company, { default: () => "" }),
  notes: Schema.optionalWith(ContactFields.notes, { default: () => "" }),
  pinned: Schema.optionalWith(ContactFields.pinned, { default: () => false }),
}) {}
export class UpdateContactInput extends Schema.Class<UpdateContactInput>("UpdateContactInput")({
  accountId: Id,
  contactId: Id,
  name: Schema.optional(ContactFields.name),
  email: Schema.optional(ContactFields.email),
  phone: Schema.optional(ContactFields.phone),
  company: Schema.optional(ContactFields.company),
  notes: Schema.optional(ContactFields.notes),
  pinned: Schema.optional(ContactFields.pinned),
}) {}
export class DeleteContactInput extends Schema.Class<DeleteContactInput>("DeleteContactInput")({ accountId: Id, contactId: Id }) {}

export class GoogleSettingsInput extends Schema.Class<GoogleSettingsInput>("GoogleSettingsInput")({
  clientId: Schema.Trim.pipe(Schema.minLength(1), Schema.maxLength(512)),
  clientSecret: Schema.String.pipe(Schema.minLength(1), Schema.maxLength(4096)),
  redirectUrl: Schema.Trim.pipe(
    Schema.minLength(1),
    Schema.maxLength(2048),
    Schema.filter((value) => {
      try {
        const url = new URL(value);
        return url.protocol === "https:" || url.hostname === "localhost" || url.hostname === "127.0.0.1" ? undefined : "Redirect URL must use HTTPS";
      } catch {
        return "Invalid redirect URL";
      }
    }),
  ),
}) {}

export type Provider = "twodb" | "gmail";
export type AccountStatus = "active" | "reauthorization_required" | "disconnected";
export interface Account {
  id: string;
  spaceId: string;
  provider: Provider;
  name: string;
  address: string;
  status: AccountStatus;
  createdAt: string;
  updatedAt: string;
}
export interface Folder {
  id: string;
  accountId: string;
  name: string;
  kind: "system" | "custom";
  createdAt: string;
}
export interface IncomingMessage {
  providerId: string;
  threadId?: string | null;
  sender: string;
  recipients: string;
  subject: string;
  text: string;
  date: string;
}
export interface MessageSummary {
  id: string;
  accountId: string;
  folderId: string;
  sender: string;
  recipients: string;
  subject: string;
  date: string;
}
export interface Message extends MessageSummary {
  text: string;
}
export interface IncomingEvent {
  providerCalendarId: string;
  providerEventId: string;
  title: string;
  description: string;
  location: string;
  allDay: boolean;
  startAt: string | null;
  endAt: string | null;
  startDate: string | null;
  endDate: string | null;
  providerUpdatedAt: string | null;
}
export interface CalendarEvent extends IncomingEvent {
  id: string;
  accountId: string;
}
export interface Contact {
  id: string;
  accountId: string;
  name: string;
  email: string;
  phone: string;
  company: string;
  notes: string;
  pinned: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface Sms {
  id: string;
  sender: string;
  body: string;
  receivedAt: string;
  sim: string;
  otpCode: string | null;
  spam: boolean;
}
export const SmsView = Schema.Literal("inbox", "otp", "spam");
export class ListSmsInput extends Schema.Class<ListSmsInput>("ListSmsInput")({
  view: Schema.optionalWith(SmsView, { default: () => "inbox" as const }),
  q: Schema.optionalWith(Schema.Trim.pipe(Schema.maxLength(200)), { default: () => "" }),
  limit: Schema.optionalWith(Count.pipe(Schema.between(1, 200)), { default: () => 100 }),
  offset: Schema.optionalWith(Count.pipe(Schema.nonNegative()), { default: () => 0 }),
}) {}
const SmsIncoming = Schema.Struct({
  sender: Schema.Trim.pipe(Schema.minLength(1), Schema.maxLength(100)),
  body: Schema.String.pipe(Schema.minLength(1), Schema.maxLength(20_000)),
  receivedAt: Schema.String.pipe(Schema.maxLength(40)),
  sim: Schema.optionalWith(Schema.String.pipe(Schema.maxLength(40)), { default: () => "" }),
});
export type SmsIncoming = typeof SmsIncoming.Type;
export class IngestSmsInput extends Schema.Class<IngestSmsInput>("IngestSmsInput")({
  messages: Schema.Array(SmsIncoming).pipe(Schema.minItems(1), Schema.maxItems(100)),
}) {}
export class SmsIdInput extends Schema.Class<SmsIdInput>("SmsIdInput")({ smsId: Id }) {}
export class MarkSmsSpamInput extends Schema.Class<MarkSmsSpamInput>("MarkSmsSpamInput")({ smsId: Id, spam: Schema.Boolean }) {}
