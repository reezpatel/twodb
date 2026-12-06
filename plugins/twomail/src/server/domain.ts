import { Schema } from "effect";

const Host = Schema.Trim.pipe(Schema.minLength(1), Schema.maxLength(253), Schema.pattern(/^[a-zA-Z0-9.-]+$/));
const Port = Schema.Number.pipe(Schema.int(), Schema.between(1, 65535));
// Same practical single-mailbox grammar as the legacy Zod email validator. No display names/address lists.
const Email = Schema.Trim.pipe(
  Schema.maxLength(320),
  Schema.pattern(/^(?:[A-Za-z0-9_'+\-]+\.)*[A-Za-z0-9_'+\-]*[A-Za-z0-9_+-]@(?:[A-Za-z0-9][A-Za-z0-9\-]*\.)+[A-Za-z]{2,}$/),
);
const Count = Schema.Union(Schema.Number, Schema.NumberFromString).pipe(Schema.int());

export class ConnectionInput extends Schema.Class<ConnectionInput>("ConnectionInput")({
  username: Schema.String.pipe(Schema.minLength(1), Schema.maxLength(320)),
  password: Schema.String.pipe(Schema.minLength(1), Schema.maxLength(4096)),
  imapHost: Host,
  imapPort: Schema.optionalWith(Port, { default: () => 993 }),
  smtpHost: Host,
  smtpPort: Schema.optionalWith(Port, { default: () => 465 }),
  smtpSecure: Schema.optionalWith(Schema.Boolean, { default: () => true }),
}) {}

export class CreateAccountInput extends Schema.Class<CreateAccountInput>("CreateAccountInput")({
  spaceId: Schema.String.pipe(Schema.minLength(1)),
  name: Schema.Trim.pipe(Schema.minLength(1), Schema.maxLength(200)),
  address: Email,
  connection: ConnectionInput,
}) {}

export class AccountIdInput extends Schema.Class<AccountIdInput>("AccountIdInput")({
  accountId: Schema.String.pipe(Schema.minLength(1)),
}) {}

export class ListMessagesInput extends Schema.Class<ListMessagesInput>("ListMessagesInput")({
  accountId: Schema.String.pipe(Schema.minLength(1)),
  folder: Schema.optionalWith(Schema.Literal("inbox", "sent"), { default: () => "inbox" as const }),
  limit: Schema.optionalWith(Count.pipe(Schema.between(1, 200)), { default: () => 100 }),
  offset: Schema.optionalWith(Count.pipe(Schema.nonNegative()), { default: () => 0 }),
}) {}

export class SendMessageInput extends Schema.Class<SendMessageInput>("SendMessageInput")({
  accountId: Schema.String.pipe(Schema.minLength(1)),
  requestId: Schema.transform(Schema.UUID, Schema.String, {
    decode: (value) => value.toLowerCase(),
    encode: (value) => value.toLowerCase(),
  }),
  to: Email,
  subject: Schema.String.pipe(
    Schema.maxLength(998),
    Schema.filter((value) => !/[\r\n]/.test(value) || "subject must not contain newlines"),
  ),
  text: Schema.String.pipe(Schema.minLength(1), Schema.maxLength(100_000)),
}) {}

export interface Connection {
  username: string;
  password: string;
  imapHost: string;
  imapPort: number;
  smtpHost: string;
  smtpPort: number;
  smtpSecure: boolean;
}

export interface Account {
  id: string;
  spaceId: string;
  name: string;
  address: string;
  createdAt: string;
}

export type MailFolder = "inbox" | "sent";
export type DeliveryStatus = "received" | "sending" | "sent" | "unknown";

export interface Message {
  id: string;
  accountId: string;
  folder: MailFolder;
  sender: string;
  recipient: string;
  subject: string;
  text: string;
  date: string;
  status: DeliveryStatus;
}

export interface IncomingMessage {
  providerId: string;
  sender: string;
  recipient: string;
  subject: string;
  text: string;
  date: string;
}
