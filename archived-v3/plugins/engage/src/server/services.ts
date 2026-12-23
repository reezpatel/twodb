import { Effect } from "effect";
import { PluginDatabase } from "@twodb/plugin-sdk/server";
import * as repo from "./repository.js";
import { scope, requireSpace, allowsSpace } from "./scope.js";
import { engageError } from "./errors.js";
import { EngageSecrets } from "./secrets.js";
import { ImapProvider } from "./providers/imap.js";
import type { AccountRow } from "./repository.js";
import type {
  Connection,
  CreateAccountInput,
  CreateContactInput,
  ListContactsInput,
  ListEventsInput,
  ListMessagesInput,
  UpdateContactInput,
} from "./domain.js";

const activeSync = new Set<string>();
export const withSyncLock = <A, E, R>(key: string, effect: Effect.Effect<A, E, R>) =>
  Effect.suspend(() => {
    if (activeSync.has(key)) return Effect.fail(engageError("sync_in_progress", "A sync is already in progress for this account") as E);
    activeSync.add(key);
    return Effect.ensuring(
      effect,
      Effect.sync(() => {
        activeSync.delete(key);
      }),
    );
  });

export const visibleAccount = (accountId: string) =>
  Effect.gen(function* () {
    const account = yield* repo.getAccount(yield* PluginDatabase, yield* scope, accountId);
    if (!account) return yield* engageError("account_not_found", "Account not found");
    return account;
  });

export const listAccounts = (spaceId?: string) =>
  Effect.gen(function* () {
    const current = yield* scope;
    if (spaceId && !allowsSpace(current, spaceId)) return yield* engageError("space_forbidden", "Selected Space is not active");
    return yield* repo.listAccounts(yield* PluginDatabase, current, spaceId);
  });

export const createTwodbAccount = (input: CreateAccountInput) =>
  Effect.gen(function* () {
    const current = yield* scope;
    const spaceId = yield* requireSpace(input.spaceId);
    yield* (yield* ImapProvider).verify(input.connection);
    const id = `acc_${crypto.randomUUID()}`;
    const secretCiphertext = yield* (yield* EngageSecrets).seal(input.connection, `engage-account-v1:${id}`);
    return yield* repo.createAccount(yield* PluginDatabase, current, {
      id,
      spaceId,
      provider: "twodb",
      name: input.name,
      address: input.address,
      secretCiphertext,
    });
  });

export const openConnection = (account: AccountRow) =>
  Effect.gen(function* () {
    const opened = yield* (yield* EngageSecrets).open<Connection>(account.secret_ciphertext, `engage-account-v1:${account.id}`);
    if (!opened.current) {
      const ciphertext = yield* (yield* EngageSecrets).seal(opened.value, `engage-account-v1:${account.id}`);
      yield* repo.resealAccount(yield* PluginDatabase, account, ciphertext);
    }
    return opened.value;
  });

export const disconnect = (accountId: string) =>
  Effect.gen(function* () {
    const account = yield* visibleAccount(accountId);
    yield* repo.disconnectAccount(yield* PluginDatabase, account.id);
    return { ok: true };
  });

export const syncTwodbMail = (accountId: string) =>
  Effect.gen(function* () {
    const account = yield* visibleAccount(accountId);
    if (account.provider !== "twodb") return yield* engageError("invalid_provider", "This account does not use IMAP");
    const sql = yield* PluginDatabase;
    return yield* withSyncLock(
      `${accountId}:mail`,
      Effect.gen(function* () {
        yield* repo.syncStart(sql, accountId, "mail");
        const result = yield* Effect.gen(function* () {
          const connection = yield* openConnection(account);
          const incoming = yield* (yield* ImapProvider).inbox(connection);
          return yield* repo.importMessages(sql, account, incoming);
        }).pipe(Effect.tapError(() => repo.syncFailure(sql, accountId, "mail", "Inbox sync failed")));
        yield* repo.syncSuccess(sql, accountId, "mail");
        return { ...result, syncedAt: new Date().toISOString() };
      }),
    );
  });

export const listMessages = (input: ListMessagesInput) =>
  Effect.gen(function* () {
    yield* visibleAccount(input.accountId);
    const sql = yield* PluginDatabase;
    const folder = input.folderId ? yield* repo.getFolder(sql, input.accountId, input.folderId) : yield* repo.inboxFolder(sql, input.accountId);
    if (!folder) return yield* engageError("folder_not_found", "Folder not found");
    return yield* repo.listMessages(sql, input.accountId, folder.id, input.limit, input.offset);
  });
export const getMessage = (accountId: string, messageId: string) =>
  Effect.gen(function* () {
    yield* visibleAccount(accountId);
    const message = yield* repo.getMessage(yield* PluginDatabase, accountId, messageId);
    if (!message) return yield* engageError("message_not_found", "Message not found");
    return message;
  });
export const moveMessage = (accountId: string, messageId: string, folderId: string) =>
  Effect.gen(function* () {
    yield* visibleAccount(accountId);
    const sql = yield* PluginDatabase;
    if (!(yield* repo.getFolder(sql, accountId, folderId))) return yield* engageError("folder_not_found", "Folder not found");
    if (!(yield* repo.getMessage(sql, accountId, messageId))) return yield* engageError("message_not_found", "Message not found");
    yield* repo.moveMessage(sql, accountId, messageId, folderId);
    return { ok: true, scope: "twodb_only" };
  });

export const listFolders = (accountId: string) =>
  Effect.gen(function* () {
    yield* visibleAccount(accountId);
    return yield* repo.listFolders(yield* PluginDatabase, accountId);
  });
export const createFolder = (accountId: string, name: string) =>
  Effect.gen(function* () {
    yield* visibleAccount(accountId);
    return yield* repo
      .createFolder(yield* PluginDatabase, accountId, name)
      .pipe(
        Effect.mapError((error) =>
          typeof error === "object" &&
          error &&
          "cause" in error &&
          typeof error.cause === "object" &&
          error.cause &&
          "code" in error.cause &&
          error.cause.code === "23505"
            ? engageError("folder_name_conflict", "A folder with that name already exists")
            : error,
        ),
      );
  });
export const renameFolder = (accountId: string, folderId: string, name: string) =>
  Effect.gen(function* () {
    yield* visibleAccount(accountId);
    const sql = yield* PluginDatabase;
    const folder = yield* repo.getFolder(sql, accountId, folderId);
    if (!folder) return yield* engageError("folder_not_found", "Folder not found");
    if (folder.kind === "system") return yield* engageError("system_folder_forbidden", "System folders cannot be renamed");
    const updated = yield* repo
      .renameFolder(sql, accountId, folderId, name)
      .pipe(
        Effect.mapError((error) =>
          typeof error === "object" &&
          error &&
          "cause" in error &&
          typeof error.cause === "object" &&
          error.cause &&
          "code" in error.cause &&
          error.cause.code === "23505"
            ? engageError("folder_name_conflict", "A folder with that name already exists")
            : error,
        ),
      );
    if (!updated) return yield* engageError("folder_not_found", "Folder not found");
    return updated;
  });
export const deleteFolder = (accountId: string, folderId: string) =>
  Effect.gen(function* () {
    yield* visibleAccount(accountId);
    const sql = yield* PluginDatabase;
    const folder = yield* repo.getFolder(sql, accountId, folderId);
    if (!folder) return yield* engageError("folder_not_found", "Folder not found");
    if (folder.kind === "system") return yield* engageError("system_folder_forbidden", "System folders cannot be deleted");
    if (!(yield* repo.deleteFolder(sql, accountId, folderId))) return yield* engageError("folder_not_found", "Folder not found");
    return { ok: true };
  });

export const listContacts = (input: ListContactsInput) =>
  Effect.gen(function* () {
    yield* visibleAccount(input.accountId);
    return yield* repo.listContacts(yield* PluginDatabase, input.accountId, input.q, input.limit, input.offset);
  });
export const createContact = (input: CreateContactInput) =>
  Effect.gen(function* () {
    yield* visibleAccount(input.accountId);
    return yield* repo
      .createContact(yield* PluginDatabase, input.accountId, input)
      .pipe(
        Effect.mapError((error) =>
          typeof error === "object" &&
          error &&
          "cause" in error &&
          typeof error.cause === "object" &&
          error.cause &&
          "code" in error.cause &&
          error.cause.code === "23505"
            ? engageError("contact_email_conflict", "A contact with that email already exists")
            : error,
        ),
      );
  });
export const updateContact = (input: UpdateContactInput) =>
  Effect.gen(function* () {
    yield* visibleAccount(input.accountId);
    const updated = yield* repo
      .updateContact(yield* PluginDatabase, input.accountId, input.contactId, input)
      .pipe(
        Effect.mapError((error) =>
          typeof error === "object" &&
          error &&
          "cause" in error &&
          typeof error.cause === "object" &&
          error.cause &&
          "code" in error.cause &&
          error.cause.code === "23505"
            ? engageError("contact_email_conflict", "A contact with that email already exists")
            : error,
        ),
      );
    if (!updated) return yield* engageError("contact_not_found", "Contact not found");
    return updated;
  });
export const deleteContact = (accountId: string, contactId: string) =>
  Effect.gen(function* () {
    yield* visibleAccount(accountId);
    if (!(yield* repo.deleteContact(yield* PluginDatabase, accountId, contactId))) return yield* engageError("contact_not_found", "Contact not found");
    return { ok: true };
  });

export const listEvents = (input: ListEventsInput) =>
  Effect.gen(function* () {
    const account = yield* visibleAccount(input.accountId);
    if (account.provider !== "gmail") return yield* engageError("calendar_unavailable", "Calendar sync is available for Gmail accounts");
    if (!(input.to > input.from && Date.parse(input.to) - Date.parse(input.from) <= 366 * 86_400_000))
      return yield* engageError("invalid_range", "Range must be positive and at most 366 days");
    return yield* repo.listEvents(yield* PluginDatabase, input.accountId, input.from, input.to, input.limit, input.offset);
  });
