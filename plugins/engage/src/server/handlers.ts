import { Effect, Schema } from "effect";
import * as D from "./domain.js";
import { decode, safe } from "./errors.js";
import * as service from "./services.js";
import * as sms from "./sms.js";
import * as google from "./google-services.js";
import { EngageConfig, MailPolicyStore } from "./config.js";

const EmptyInput = Schema.Struct({});
export const handlers = {
  "settings.get": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        yield* decode(EmptyInput, input);
        return yield* (yield* MailPolicyStore).get();
      }),
    ),
  "settings.update": (input: unknown) => safe(Effect.flatMap(MailPolicyStore, (store) => store.update(input))),
  "settings.googleGet": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        yield* decode(EmptyInput, input);
        return yield* (yield* EngageConfig).googleStatus();
      }),
    ),
  "settings.googleUpdate": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(D.GoogleSettingsInput, input);
        return yield* (yield* EngageConfig).updateGoogle(body);
      }),
    ),
  "accounts.list": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(D.ListAccountsInput, input);
        return yield* service.listAccounts(body.spaceId);
      }),
    ),
  "accounts.createTwodb": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        return yield* service.createTwodbAccount(yield* decode(D.CreateAccountInput, input));
      }),
    ),
  "accounts.disconnect": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        return yield* service.disconnect((yield* decode(D.AccountInput, input)).accountId);
      }),
    ),
  "accounts.startGoogleOAuth": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(D.StartGoogleInput, input);
        return yield* google.startGoogle(body.spaceId, body.name);
      }),
    ),
  "accounts.completeGoogleOAuth": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(D.CompleteGoogleInput, input);
        return yield* google.completeGoogle(body.state, body.callbackUrl);
      }),
    ),
  "folders.list": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        return yield* service.listFolders((yield* decode(D.AccountInput, input)).accountId);
      }),
    ),
  "folders.create": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(D.FolderCreateInput, input);
        return yield* service.createFolder(body.accountId, body.name);
      }),
    ),
  "folders.rename": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(D.FolderRenameInput, input);
        return yield* service.renameFolder(body.accountId, body.folderId, body.name);
      }),
    ),
  "folders.delete": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(D.FolderDeleteInput, input);
        return yield* service.deleteFolder(body.accountId, body.folderId);
      }),
    ),
  "mail.sync": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const accountId = (yield* decode(D.AccountInput, input)).accountId;
        const account = yield* service.visibleAccount(accountId);
        return yield* account.provider === "gmail" ? google.syncGmail(accountId) : service.syncTwodbMail(accountId);
      }),
    ),
  "messages.list": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        return yield* service.listMessages(yield* decode(D.ListMessagesInput, input));
      }),
    ),
  "messages.get": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(D.MessageInput, input);
        return yield* service.getMessage(body.accountId, body.messageId);
      }),
    ),
  "messages.moveLocal": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(D.MoveMessageInput, input);
        return yield* service.moveMessage(body.accountId, body.messageId, body.folderId);
      }),
    ),
  "events.list": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        return yield* service.listEvents(yield* decode(D.ListEventsInput, input));
      }),
    ),
  "calendar.sync": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(D.ListEventsInput, input);
        return yield* google.syncCalendar(body.accountId, body.from, body.to);
      }),
    ),
  "contacts.list": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        return yield* service.listContacts(yield* decode(D.ListContactsInput, input));
      }),
    ),
  "contacts.create": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        return yield* service.createContact(yield* decode(D.CreateContactInput, input));
      }),
    ),
  "contacts.update": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        return yield* service.updateContact(yield* decode(D.UpdateContactInput, input));
      }),
    ),
  "contacts.delete": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(D.DeleteContactInput, input);
        return yield* service.deleteContact(body.accountId, body.contactId);
      }),
    ),
  "sms.list": (input: unknown) => safe(Effect.flatMap(decode(D.ListSmsInput, input), sms.listSms)),
  "sms.ingest": (input: unknown) => safe(Effect.flatMap(decode(D.IngestSmsInput, input), (body) => sms.ingestSms(body.messages))),
  "sms.markSpam": (input: unknown) => safe(Effect.flatMap(decode(D.MarkSmsSpamInput, input), (body) => sms.markSmsSpam(body.smsId, body.spam))),
  "sms.delete": (input: unknown) => safe(Effect.flatMap(decode(D.SmsIdInput, input), (body) => sms.deleteSms(body.smsId))),
};
