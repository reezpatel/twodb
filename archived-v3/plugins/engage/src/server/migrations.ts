import { Effect } from "effect";
import * as Migrator from "@effect/sql/Migrator";
import { PluginDatabase } from "@twodb/plugin-sdk/server";

/** Fresh Engage schema. Existing TwoMail, TwoDay, and legacy contacts data is not migrated. */
export const EngageMigrations = Migrator.fromRecord({
  "0001_engage": Effect.gen(function* () {
    const sql = yield* PluginDatabase;

    yield* sql`create table if not exists engage_account (
      id text primary key,
      workspace_id text not null,
      space_id text not null,
      provider text not null check (provider in ('twodb', 'gmail')),
      name text not null,
      address text not null,
      secret_ciphertext text not null,
      status text not null default 'active' check (status in ('active', 'reauthorization_required', 'disconnected')),
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now(),
      unique (workspace_id, space_id, id)
    )`;
    yield* sql`create index if not exists engage_account_scope_idx
      on engage_account (workspace_id, space_id, provider, name, id)`;

    yield* sql`create table if not exists engage_sync_state (
      account_id text not null references engage_account(id) on delete cascade,
      resource text not null check (resource in ('mail', 'calendar')),
      cursor text,
      last_started_at timestamptz,
      last_succeeded_at timestamptz,
      last_error text,
      primary key (account_id, resource)
    )`;

    yield* sql`create table if not exists engage_folder (
      id text primary key,
      account_id text not null references engage_account(id) on delete cascade,
      name text not null,
      kind text not null default 'custom' check (kind in ('system', 'custom')),
      created_at timestamptz not null default now(),
      unique (account_id, id)
    )`;
    yield* sql`create unique index if not exists engage_folder_name_idx
      on engage_folder (account_id, lower(name))`;

    yield* sql`create table if not exists engage_message (
      id text primary key,
      account_id text not null references engage_account(id) on delete cascade,
      provider_id text not null,
      folder_id text not null,
      thread_id text,
      sender text not null default '',
      recipients text not null default '',
      subject text not null default '',
      text text not null default '',
      provider_date timestamptz not null,
      synced_at timestamptz not null default now(),
      unique (account_id, provider_id),
      foreign key (account_id, folder_id) references engage_folder(account_id, id) on delete restrict
    )`;
    yield* sql`create index if not exists engage_message_list_idx
      on engage_message (account_id, folder_id, provider_date desc, id)`;

    yield* sql`create table if not exists engage_event (
      id text primary key,
      account_id text not null references engage_account(id) on delete cascade,
      provider_calendar_id text not null,
      provider_event_id text not null,
      title text not null default '',
      description text not null default '',
      location text not null default '',
      all_day boolean not null,
      start_at timestamptz,
      end_at timestamptz,
      start_date date,
      end_date date,
      provider_updated_at timestamptz,
      synced_at timestamptz not null default now(),
      unique (account_id, provider_calendar_id, provider_event_id),
      check (
        (all_day and start_date is not null and end_date is not null and end_date > start_date and start_at is null and end_at is null)
        or
        (not all_day and start_at is not null and end_at is not null and end_at > start_at and start_date is null and end_date is null)
      )
    )`;
    yield* sql`create index if not exists engage_event_timed_idx
      on engage_event (account_id, start_at, end_at)`;
    yield* sql`create index if not exists engage_event_all_day_idx
      on engage_event (account_id, start_date, end_date)`;

    yield* sql`create table if not exists engage_contact (
      id text primary key,
      account_id text not null references engage_account(id) on delete cascade,
      name text not null default '',
      email text not null,
      phone text not null default '',
      company text not null default '',
      notes text not null default '',
      pinned boolean not null default false,
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now(),
      unique (account_id, email)
    )`;
    yield* sql`create index if not exists engage_contact_list_idx
      on engage_contact (account_id, pinned desc, name, id)`;
  }),
  // Everything in Engage is per user. Legacy rows had no owner and are discarded (children cascade).
  "0002_owner": Effect.gen(function* () {
    const sql = yield* PluginDatabase;
    yield* sql`delete from engage_account`;
    yield* sql`alter table engage_account add column if not exists owner_user_id text not null`;
    yield* sql`create index if not exists engage_account_owner_idx on engage_account (workspace_id, owner_user_id, space_id)`;
  }),
  // Text messages (SMS) belong to the user, not to a Space: they show in every Space.
  "0003_sms": Effect.gen(function* () {
    const sql = yield* PluginDatabase;
    yield* sql`create table if not exists engage_sms (
      id text primary key,
      workspace_id text not null,
      owner_user_id text not null,
      sender text not null,
      body text not null,
      received_at timestamptz not null,
      sim text not null default '',
      otp_code text,
      spam boolean not null default false,
      dedupe_hash text not null,
      created_at timestamptz not null default now(),
      unique (workspace_id, owner_user_id, dedupe_hash)
    )`;
    yield* sql`create index if not exists engage_sms_list_idx
      on engage_sms (workspace_id, owner_user_id, received_at desc, id)`;
  }),
});

export function runMigrations() {
  return Migrator.make({})({ loader: EngageMigrations, table: "engage_migrations" });
}

