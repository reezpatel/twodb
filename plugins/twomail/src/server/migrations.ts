import { Effect } from "effect";
import * as Migrator from "@effect/sql/Migrator";
import { PluginDatabase } from "@twodb/plugin-sdk/server";

/** Fresh plugin schema; legacy apps/twomail rows are deliberately not migrated. */
export const TwoMailMigrations = Migrator.fromRecord({
  "0001_twomail": Effect.gen(function* () {
    const sql = yield* PluginDatabase;
    yield* sql`create table if not exists mail_account (
      id text primary key,
      workspace_id text not null,
      space_id text not null,
      name text not null,
      address text not null,
      secret_ciphertext text not null,
      created_at text not null
    )`;
    yield* sql`create index if not exists mail_account_scope_idx on mail_account (workspace_id, space_id, name)`;

    yield* sql`create table if not exists mail_message (
      id text primary key,
      workspace_id text not null,
      space_id text not null,
      account_id text not null references mail_account(id) on delete cascade,
      provider_id text not null,
      folder text not null,
      sender text not null,
      recipient text not null,
      subject text not null,
      text text not null,
      date text not null,
      status text not null,
      unique (account_id, provider_id)
    )`;
    yield* sql`create index if not exists mail_message_list_idx on mail_message (account_id, folder, date desc, id)`;
    yield* sql`create index if not exists mail_message_scope_idx on mail_message (workspace_id, space_id, account_id)`;
  }),
});

export function runMigrations() {
  return Migrator.make({})({ loader: TwoMailMigrations, table: "twomail_migrations" });
}
