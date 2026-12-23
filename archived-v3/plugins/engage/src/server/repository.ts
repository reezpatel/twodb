import { Effect } from "effect";
import { ulid } from "ulid";
import { PluginDatabase } from "@twodb/plugin-sdk/server";
import type { SqlClient } from "@effect/sql/SqlClient";
import type { Account, AccountStatus, CalendarEvent, Contact, Folder, IncomingEvent, IncomingMessage, Message, MessageSummary, Provider } from "./domain.js";
import type { EngageScope } from "./scope.js";

export type Db = PluginDatabase;
export interface AccountRow {
  id: string;
  workspace_id: string;
  owner_user_id: string;
  space_id: string;
  provider: Provider;
  name: string;
  address: string;
  secret_ciphertext: string;
  status: AccountStatus;
  created_at: Date | string;
  updated_at: Date | string;
}
interface FolderRow {
  id: string;
  account_id: string;
  name: string;
  kind: "system" | "custom";
  created_at: Date | string;
}
interface MessageRow {
  id: string;
  account_id: string;
  provider_id: string;
  folder_id: string;
  thread_id: string | null;
  sender: string;
  recipients: string;
  subject: string;
  text?: string;
  provider_date: Date | string;
  synced_at: Date | string;
}
interface EventRow {
  id: string;
  account_id: string;
  provider_calendar_id: string;
  provider_event_id: string;
  title: string;
  description: string;
  location: string;
  all_day: boolean;
  start_at: Date | string | null;
  end_at: Date | string | null;
  start_date: Date | string | null;
  end_date: Date | string | null;
  provider_updated_at: Date | string | null;
  synced_at: Date | string;
}
interface ContactRow {
  id: string;
  account_id: string;
  name: string;
  email: string;
  phone: string;
  company: string;
  notes: string;
  pinned: boolean;
  created_at: Date | string;
  updated_at: Date | string;
}
const iso = (value: Date | string | null): string | null => (value == null ? null : value instanceof Date ? value.toISOString() : value);
const day = (value: Date | string | null): string | null => {
  if (value == null || typeof value === "string") return value;
  return `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, "0")}-${String(value.getDate()).padStart(2, "0")}`;
};
export const accountOut = (row: AccountRow): Account => ({
  id: row.id,
  spaceId: row.space_id,
  provider: row.provider,
  name: row.name,
  address: row.address,
  status: row.status,
  createdAt: iso(row.created_at)!,
  updatedAt: iso(row.updated_at)!,
});
const folderOut = (row: FolderRow): Folder => ({ id: row.id, accountId: row.account_id, name: row.name, kind: row.kind, createdAt: iso(row.created_at)! });
const messageOut = (row: MessageRow): MessageSummary => ({
  id: row.id,
  accountId: row.account_id,
  folderId: row.folder_id,
  sender: row.sender,
  recipients: row.recipients,
  subject: row.subject,
  date: iso(row.provider_date)!,
});
const eventOut = (row: EventRow): CalendarEvent => ({
  id: row.id,
  accountId: row.account_id,
  providerCalendarId: row.provider_calendar_id,
  providerEventId: row.provider_event_id,
  title: row.title,
  description: row.description,
  location: row.location,
  allDay: row.all_day,
  startAt: iso(row.start_at),
  endAt: iso(row.end_at),
  startDate: day(row.start_date),
  endDate: day(row.end_date),
  providerUpdatedAt: iso(row.provider_updated_at),
});
const contactOut = (row: ContactRow): Contact => ({
  id: row.id,
  accountId: row.account_id,
  name: row.name,
  email: row.email,
  phone: row.phone,
  company: row.company,
  notes: row.notes,
  pinned: row.pinned,
  createdAt: iso(row.created_at)!,
  updatedAt: iso(row.updated_at)!,
});
const visible = (sql: SqlClient, scope: EngageScope) =>
  !scope.userId
    ? sql`and false`
    : scope.allSpaces
      ? sql`and owner_user_id = ${scope.userId}`
      : scope.spaceIds.length
        ? sql`and owner_user_id = ${scope.userId} and space_id = any(${[...scope.spaceIds]})`
        : sql`and false`;

export const listAccounts = (sql: Db, scope: EngageScope, spaceId?: string) =>
  Effect.map(
    sql<AccountRow>`select * from engage_account where workspace_id = ${scope.workspaceId} ${visible(sql, scope)}
    ${spaceId ? sql`and space_id = ${spaceId}` : sql``} and status <> 'disconnected' order by name, id`,
    (rows) => rows.map(accountOut),
  );
export const getAccount = (sql: Db, scope: EngageScope, id: string) =>
  Effect.map(
    sql<AccountRow>`select * from engage_account where id = ${id} and workspace_id = ${scope.workspaceId} ${visible(sql, scope)} and status <> 'disconnected'`,
    (rows) => rows[0],
  );
export const createAccount = (
  sql: Db,
  scope: EngageScope,
  input: { id: string; spaceId: string; provider: Provider; name: string; address: string; secretCiphertext: string },
) =>
  sql.withTransaction(
    Effect.gen(function* () {
      const now = new Date().toISOString();
      const rows = yield* sql<AccountRow>`insert into engage_account
      (id, workspace_id, owner_user_id, space_id, provider, name, address, secret_ciphertext, status, created_at, updated_at)
      values (${input.id}, ${scope.workspaceId}, ${scope.userId}, ${input.spaceId}, ${input.provider}, ${input.name}, ${input.address.toLowerCase()}, ${input.secretCiphertext}, 'active', ${now}, ${now}) returning *`;
      yield* sql`insert into engage_folder (id, account_id, name, kind) values (${`fld_${ulid()}`}, ${input.id}, 'Inbox', 'system')`;
      return accountOut(rows[0]!);
    }),
  );
export const resealAccount = (sql: Db, row: AccountRow, ciphertext: string) =>
  sql`update engage_account set secret_ciphertext = ${ciphertext}, updated_at = now() where id = ${row.id} and secret_ciphertext = ${row.secret_ciphertext}`;
export const setAccountStatus = (sql: Db, accountId: string, status: AccountStatus) =>
  sql`update engage_account set status = ${status}, updated_at = now() where id = ${accountId}`;
export const disconnectAccount = (sql: Db, accountId: string) => sql`delete from engage_account where id = ${accountId}`;

export const listFolders = (sql: Db, accountId: string) =>
  Effect.map(
    sql<FolderRow>`select * from engage_folder where account_id = ${accountId} order by case when kind = 'system' then 0 else 1 end, name, id`,
    (rows) => rows.map(folderOut),
  );
export const getFolder = (sql: Db, accountId: string, folderId: string) =>
  Effect.map(sql<FolderRow>`select * from engage_folder where account_id = ${accountId} and id = ${folderId}`, (rows) => rows[0]);
export const inboxFolder = (sql: Db, accountId: string) =>
  Effect.map(sql<FolderRow>`select * from engage_folder where account_id = ${accountId} and kind = 'system' order by id limit 1`, (rows) => rows[0]);
export const createFolder = (sql: Db, accountId: string, name: string) =>
  Effect.map(
    sql<FolderRow>`insert into engage_folder (id, account_id, name, kind) values (${`fld_${ulid()}`}, ${accountId}, ${name}, 'custom') returning *`,
    (rows) => folderOut(rows[0]!),
  );
export const renameFolder = (sql: Db, accountId: string, folderId: string, name: string) =>
  Effect.map(
    sql<FolderRow>`update engage_folder set name = ${name} where account_id = ${accountId} and id = ${folderId} and kind = 'custom' returning *`,
    (rows) => (rows[0] ? folderOut(rows[0]) : undefined),
  );
export const deleteFolder = (sql: Db, accountId: string, folderId: string) =>
  sql.withTransaction(
    Effect.gen(function* () {
      const inbox = yield* inboxFolder(sql, accountId);
      if (!inbox) return false;
      const moved = yield* sql`update engage_message set folder_id = ${inbox.id} where account_id = ${accountId} and folder_id = ${folderId}`;
      void moved;
      const rows = yield* sql<FolderRow>`delete from engage_folder where account_id = ${accountId} and id = ${folderId} and kind = 'custom' returning id`;
      return rows.length > 0;
    }),
  );

export const listMessages = (sql: Db, accountId: string, folderId: string, limit: number, offset: number) =>
  Effect.map(
    sql<MessageRow>`select id, account_id, provider_id, folder_id, thread_id, sender, recipients, subject, provider_date, synced_at
    from engage_message where account_id = ${accountId} and folder_id = ${folderId}
    order by provider_date desc, id limit ${limit} offset ${offset}`,
    (rows) => rows.map(messageOut),
  );
export const getMessage = (sql: Db, accountId: string, messageId: string) =>
  Effect.map(sql<MessageRow>`select * from engage_message where account_id = ${accountId} and id = ${messageId}`, (rows): Message | undefined =>
    rows[0] ? { ...messageOut(rows[0]), text: rows[0].text ?? "" } : undefined,
  );
export const moveMessage = (sql: Db, accountId: string, messageId: string, folderId: string) =>
  Effect.map(sql`update engage_message set folder_id = ${folderId} where account_id = ${accountId} and id = ${messageId}`, () => true);
export const importMessages = (sql: Db, account: AccountRow, incoming: readonly IncomingMessage[]) =>
  sql.withTransaction(
    Effect.gen(function* () {
      const inbox = yield* inboxFolder(sql, account.id);
      if (!inbox) return { imported: 0, updated: 0 };
      let imported = 0,
        updated = 0;
      for (const item of incoming) {
        const rows = yield* sql<{ inserted: boolean }>`insert into engage_message
      (id, account_id, provider_id, folder_id, thread_id, sender, recipients, subject, text, provider_date, synced_at)
      values (${`msg_${ulid()}`}, ${account.id}, ${item.providerId}, ${inbox.id}, ${item.threadId ?? null}, ${item.sender}, ${item.recipients}, ${item.subject}, ${item.text}, ${item.date}, now())
      on conflict (account_id, provider_id) do update set thread_id = excluded.thread_id, sender = excluded.sender,
        recipients = excluded.recipients, subject = excluded.subject, text = excluded.text, provider_date = excluded.provider_date, synced_at = now()
      returning (xmax = 0) as inserted`;
        if (rows[0]?.inserted) imported++;
        else updated++;
      }
      return { imported, updated };
    }),
  );

export const listEvents = (sql: Db, accountId: string, from: string, to: string, limit: number, offset: number) =>
  Effect.map(
    sql<EventRow>`select * from engage_event where account_id = ${accountId} and (
    (not all_day and start_at < ${to}::timestamptz and end_at > ${from}::timestamptz)
    or (all_day and start_date < ${to}::date and end_date > ${from}::date)
  ) order by coalesce(start_at::text, start_date::text), id limit ${limit} offset ${offset}`,
    (rows) => rows.map(eventOut),
  );
export const importEvents = (sql: Db, accountId: string, incoming: readonly IncomingEvent[], from: string, to: string) =>
  sql.withTransaction(
    Effect.gen(function* () {
      let imported = 0,
        updated = 0;
      const seen = new Set<string>();
      for (const item of incoming) {
        const key = `${item.providerCalendarId}\0${item.providerEventId}`;
        seen.add(key);
        const rows = yield* sql<{ inserted: boolean }>`insert into engage_event
      (id, account_id, provider_calendar_id, provider_event_id, title, description, location, all_day, start_at, end_at, start_date, end_date, provider_updated_at, synced_at)
      values (${`evt_${ulid()}`}, ${accountId}, ${item.providerCalendarId}, ${item.providerEventId}, ${item.title}, ${item.description}, ${item.location}, ${item.allDay},
        ${item.startAt}, ${item.endAt}, ${item.startDate}, ${item.endDate}, ${item.providerUpdatedAt}, now())
      on conflict (account_id, provider_calendar_id, provider_event_id) do update set title = excluded.title, description = excluded.description,
        location = excluded.location, all_day = excluded.all_day, start_at = excluded.start_at, end_at = excluded.end_at,
        start_date = excluded.start_date, end_date = excluded.end_date, provider_updated_at = excluded.provider_updated_at, synced_at = now()
      returning (xmax = 0) as inserted`;
        if (rows[0]?.inserted) imported++;
        else updated++;
      }
      const existing = yield* sql<{ provider_calendar_id: string; provider_event_id: string }>`select provider_calendar_id, provider_event_id from engage_event
    where account_id = ${accountId} and ((not all_day and start_at < ${to}::timestamptz and end_at > ${from}::timestamptz)
    or (all_day and start_date < ${to}::date and end_date > ${from}::date))`;
      const stale = existing.filter((row) => !seen.has(`${row.provider_calendar_id}\0${row.provider_event_id}`));
      for (const row of stale)
        yield* sql`delete from engage_event where account_id = ${accountId} and provider_calendar_id = ${row.provider_calendar_id} and provider_event_id = ${row.provider_event_id}`;
      return { imported, updated, removed: stale.length };
    }),
  );

const escapeLike = (value: string) => value.replace(/[\\%_]/g, (char) => `\\${char}`);
export const listContacts = (sql: Db, accountId: string, q: string, limit: number, offset: number) =>
  Effect.map(
    sql<ContactRow>`select * from engage_contact where account_id = ${accountId}
    ${q ? sql`and (name ilike ${`%${escapeLike(q)}%`} escape '\\' or email ilike ${`%${escapeLike(q)}%`} escape '\\' or company ilike ${`%${escapeLike(q)}%`} escape '\\')` : sql``}
    order by pinned desc, name, id limit ${limit} offset ${offset}`,
    (rows) => rows.map(contactOut),
  );
export type ContactFields = { name: string; email: string; phone: string; company: string; notes: string; pinned: boolean };
export const createContact = (sql: Db, accountId: string, input: ContactFields) =>
  Effect.map(
    sql<ContactRow>`insert into engage_contact (id, account_id, name, email, phone, company, notes, pinned)
    values (${`con_${ulid()}`}, ${accountId}, ${input.name}, ${input.email.toLowerCase()}, ${input.phone}, ${input.company}, ${input.notes}, ${input.pinned}) returning *`,
    (rows) => contactOut(rows[0]!),
  );
export const updateContact = (sql: Db, accountId: string, contactId: string, input: Partial<ContactFields>) =>
  Effect.gen(function* () {
    const current = yield* sql<ContactRow>`select * from engage_contact where account_id = ${accountId} and id = ${contactId}`;
    if (!current[0]) return undefined;
    const value = { ...contactOut(current[0]), ...input, email: (input.email ?? current[0].email).toLowerCase() };
    const rows = yield* sql<ContactRow>`update engage_contact set name = ${value.name}, email = ${value.email}, phone = ${value.phone},
    company = ${value.company}, notes = ${value.notes}, pinned = ${value.pinned}, updated_at = now()
    where account_id = ${accountId} and id = ${contactId} returning *`;
    return contactOut(rows[0]!);
  });
export const deleteContact = (sql: Db, accountId: string, contactId: string) =>
  Effect.map(sql<ContactRow>`delete from engage_contact where account_id = ${accountId} and id = ${contactId} returning id`, (rows) => rows.length > 0);

export const syncStart = (sql: Db, accountId: string, resource: "mail" | "calendar") =>
  sql`insert into engage_sync_state (account_id, resource, last_started_at, last_error) values (${accountId}, ${resource}, now(), null)
    on conflict (account_id, resource) do update set last_started_at = now(), last_error = null`;
export const syncSuccess = (sql: Db, accountId: string, resource: "mail" | "calendar", cursor?: string | null) =>
  sql`update engage_sync_state set last_succeeded_at = now(), last_error = null, cursor = coalesce(${cursor ?? null}, cursor) where account_id = ${accountId} and resource = ${resource}`;
export const syncFailure = (sql: Db, accountId: string, resource: "mail" | "calendar", message: string) =>
  sql`update engage_sync_state set last_error = ${message.slice(0, 500)} where account_id = ${accountId} and resource = ${resource}`;
