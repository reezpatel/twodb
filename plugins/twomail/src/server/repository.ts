import { Effect } from "effect";
import { ulid } from "ulid";
import { PluginDatabase } from "@twodb/plugin-sdk/server";
import type { SqlClient } from "@effect/sql/SqlClient";
import type { Account, Connection, DeliveryStatus, IncomingMessage, MailFolder, Message } from "./domain.js";
import type { MailScope } from "./scope.js";

export interface AccountRow {
  id: string;
  workspace_id: string;
  space_id: string;
  name: string;
  address: string;
  secret_ciphertext: string;
  created_at: string;
}

export interface MessageRow {
  id: string;
  workspace_id: string;
  space_id: string;
  account_id: string;
  provider_id: string;
  folder: MailFolder;
  sender: string;
  recipient: string;
  subject: string;
  text: string;
  date: string;
  status: DeliveryStatus;
}

export const accountOut = (row: AccountRow): Account => ({
  id: row.id,
  spaceId: row.space_id,
  name: row.name,
  address: row.address,
  createdAt: row.created_at,
});

export const messageOut = (row: MessageRow): Message => ({
  id: row.id,
  accountId: row.account_id,
  folder: row.folder,
  sender: row.sender,
  recipient: row.recipient,
  subject: row.subject,
  text: row.text,
  date: row.date,
  status: row.status,
});

const visible = (sql: SqlClient, scope: MailScope) =>
  scope.allSpaces ? sql`` : scope.spaceIds.length ? sql`and space_id = any(${[...scope.spaceIds]})` : sql`and false`;

export const listAccounts = (sql: SqlClient, scope: MailScope) =>
  Effect.map(sql<AccountRow>`select * from mail_account where workspace_id = ${scope.workspaceId} ${visible(sql, scope)} order by name, id`, (rows) =>
    rows.map(accountOut),
  );

export const getAccount = (sql: SqlClient, scope: MailScope, id: string) =>
  Effect.map(sql<AccountRow>`select * from mail_account where id = ${id} and workspace_id = ${scope.workspaceId} ${visible(sql, scope)}`, (rows) => rows[0]);

export const createAccount = (sql: SqlClient, scope: MailScope, input: { spaceId: string; name: string; address: string; secretCiphertext: string }) =>
  Effect.gen(function* () {
    const row: AccountRow = {
      id: ulid(),
      workspace_id: scope.workspaceId,
      space_id: input.spaceId,
      name: input.name,
      address: input.address.toLowerCase(),
      secret_ciphertext: input.secretCiphertext,
      created_at: new Date().toISOString(),
    };
    yield* sql`insert into mail_account (id, workspace_id, space_id, name, address, secret_ciphertext, created_at)
      values (${row.id}, ${row.workspace_id}, ${row.space_id}, ${row.name}, ${row.address}, ${row.secret_ciphertext}, ${row.created_at})`;
    return accountOut(row);
  });

export const resealAccount = (sql: SqlClient, row: AccountRow, secretCiphertext: string) =>
  sql`update mail_account set secret_ciphertext = ${secretCiphertext}
    where id = ${row.id} and secret_ciphertext = ${row.secret_ciphertext}`;

export const listMessages = (sql: SqlClient, account: AccountRow, query: { folder: MailFolder; limit: number; offset: number }) =>
  Effect.map(
    sql<MessageRow>`select * from mail_message
      where account_id = ${account.id} and workspace_id = ${account.workspace_id} and space_id = ${account.space_id}
        and folder = ${query.folder}
      order by date desc, id limit ${query.limit} offset ${query.offset}`,
    (rows) => rows.map(messageOut),
  );

export const importMessages = (sql: SqlClient, account: AccountRow, incoming: readonly IncomingMessage[]) =>
  sql.withTransaction(
    Effect.gen(function* () {
      let imported = 0;
      for (const item of incoming) {
        const rows = yield* sql<{ id: string }>`insert into mail_message
          (id, workspace_id, space_id, account_id, provider_id, folder, sender, recipient, subject, text, date, status)
          values (${ulid()}, ${account.workspace_id}, ${account.space_id}, ${account.id}, ${item.providerId}, 'inbox',
            ${item.sender}, ${item.recipient}, ${item.subject}, ${item.text}, ${item.date}, 'received')
          on conflict (account_id, provider_id) do nothing returning id`;
        imported += rows.length;
      }
      return { imported };
    }),
  );

export const reserveMessage = (sql: SqlClient, account: AccountRow, input: { requestId: string; to: string; subject: string; text: string }) =>
  Effect.gen(function* () {
    const row: MessageRow = {
      id: ulid(),
      workspace_id: account.workspace_id,
      space_id: account.space_id,
      account_id: account.id,
      provider_id: `send:${input.requestId}`,
      folder: "sent",
      sender: account.address,
      recipient: input.to,
      subject: input.subject,
      text: input.text,
      date: new Date().toISOString(),
      status: "sending",
    };
    const inserted = yield* sql<{ id: string }>`insert into mail_message
      (id, workspace_id, space_id, account_id, provider_id, folder, sender, recipient, subject, text, date, status)
      values (${row.id}, ${row.workspace_id}, ${row.space_id}, ${row.account_id}, ${row.provider_id}, ${row.folder},
        ${row.sender}, ${row.recipient}, ${row.subject}, ${row.text}, ${row.date}, ${row.status})
      on conflict (account_id, provider_id) do nothing returning id`;
    if (inserted.length) return { row, inserted: true as const };
    const existing = yield* sql<MessageRow>`select * from mail_message where account_id = ${account.id} and provider_id = ${row.provider_id}`;
    return { row: existing[0]!, inserted: false as const };
  });

export const setDeliveryStatus = (sql: SqlClient, accountId: string, id: string, status: DeliveryStatus) =>
  sql`update mail_message set status = ${status} where id = ${id} and account_id = ${accountId}`;

/** Kept separate from transport code so request-id behavior is explicit and testable. */
export function sameSubmission(row: MessageRow, input: { to: string; subject: string; text: string }): boolean {
  return row.recipient === input.to && row.subject === input.subject && row.text === input.text;
}

export type MailConnection = Connection;
export type Database = PluginDatabase;
