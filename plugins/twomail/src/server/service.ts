import { Effect } from "effect";
import { PluginDatabase } from "@twodb/plugin-sdk/server";
import { MailProvider } from "./provider.js";
import { MailSecrets } from "./secrets.js";
import * as repo from "./repository.js";
import { mailError } from "./errors.js";
import { scope, requireSpace, type MailScope } from "./scope.js";
import type { CreateAccountInput, ListMessagesInput, SendMessageInput } from "./domain.js";

const liveAccount = (mailScope: MailScope, accountId: string) =>
  Effect.gen(function* () {
    const sql = yield* PluginDatabase;
    const row = yield* repo.getAccount(sql, mailScope, accountId);
    if (!row) return yield* mailError("not_found", "account_not_found");
    const opened = yield* (yield* MailSecrets).open(row.secret_ciphertext);
    if (!opened.current) {
      const ciphertext = yield* (yield* MailSecrets).seal(opened.connection);
      yield* repo.resealAccount(sql, row, ciphertext);
    }
    return { row, connection: opened.connection };
  });

export const listAccounts = () =>
  Effect.gen(function* () {
    return yield* repo.listAccounts(yield* PluginDatabase, yield* scope);
  });

export const createAccount = (input: CreateAccountInput) =>
  Effect.gen(function* () {
    const mailScope = yield* scope;
    const spaceId = yield* requireSpace(input.spaceId);
    yield* (yield* MailProvider).verify(input.connection);
    const secretCiphertext = yield* (yield* MailSecrets).seal(input.connection);
    return yield* repo.createAccount(yield* PluginDatabase, mailScope, {
      spaceId,
      name: input.name,
      address: input.address,
      secretCiphertext,
    });
  });

export const syncAccount = (accountId: string) =>
  Effect.gen(function* () {
    const account = yield* liveAccount(yield* scope, accountId);
    const incoming = yield* (yield* MailProvider).inbox(account.connection);
    return yield* repo.importMessages(yield* PluginDatabase, account.row, incoming);
  });

export const listMessages = (input: ListMessagesInput) =>
  Effect.gen(function* () {
    const sql = yield* PluginDatabase;
    const account = yield* repo.getAccount(sql, yield* scope, input.accountId);
    if (!account) return yield* mailError("not_found", "account_not_found");
    return yield* repo.listMessages(sql, account, input);
  });

export const sendMessage = (input: SendMessageInput) =>
  Effect.gen(function* () {
    const sql = yield* PluginDatabase;
    const account = yield* liveAccount(yield* scope, input.accountId);
    // A policy denial is certain and must not leave a misleading `unknown` delivery row.
    yield* (yield* MailProvider).authorize(account.connection);
    const reserved = yield* repo.reserveMessage(sql, account.row, input);
    if (!reserved.inserted) {
      const existing = reserved.row;
      if (!existing) return yield* mailError("mail_submission_conflict", "Mail submission could not be read; retry with the same request ID");
      if (!repo.sameSubmission(existing, input)) return yield* mailError("request_id_conflict", "requestId already used for a different message");
      if (existing.status !== "sent")
        return yield* mailError("delivery_pending_or_unknown", "Delivery is pending or uncertain; check the recipient before sending a new message.");
      return repo.messageOut(existing);
    }

    yield* (yield* MailProvider)
      .send(account.connection, {
        from: account.row.address,
        to: input.to,
        subject: input.subject,
        text: input.text,
        messageId: `<${reserved.row.id}@twomail.local>`,
      })
      .pipe(
        Effect.tapError((error) =>
          error.code === "mail_delivery_unknown" ? repo.setDeliveryStatus(sql, account.row.id, reserved.row.id, "unknown") : Effect.void,
        ),
      );
    yield* repo.setDeliveryStatus(sql, account.row.id, reserved.row.id, "sent");
    return repo.messageOut({ ...reserved.row, status: "sent" });
  }).pipe(
    // A console deadline may interrupt the caller, but SMTP + its one persisted outcome must finish together.
    Effect.uninterruptible,
  );
