import { Effect } from "effect";
import * as Migrator from "@effect/sql/Migrator";
import { PluginDatabase } from "@twodb/plugin-sdk/server";

// Tactick is intentionally starting over. No legacy rows, documents, projects,
// epics, milestones, notifications, or public shares survive this migration.
// The hierarchy is workspace (console) → Space → board → tickets.

export const TactickMigrations = Migrator.fromRecord({
  // Reserve the original migration id. Existing installations have already run it.
  "0001_tactick": Effect.void,
  // A new id is essential: Migrator skips ids already recorded by an old install.
  "0002_board_reset": Effect.gen(function* () {
    const sql = yield* PluginDatabase;
    // A previous v1 installation may already have the migration recorded. Check
    // for the new root table before recreating the plugin-owned schema.
    const existing = yield* sql<{ present: boolean }>`select to_regclass('board') is not null as present`;
    if (existing[0]?.present) return;
    yield* sql`drop table if exists
      ticket_dev_link, ticket_attachment, ticket_activity, ticket_comment,
      ticket_checklist_item, ticket_checklist, ticket_watcher, ticket_link,
      ticket_field_value, ticket_label, ticket,
      custom_field_option, custom_field,
      document_ticket, project_document_ticket, project_document,
      epic_label, epic, milestone,
      dashboard, project_view, ticket_template, project_template,
      share_link, notification, user_preference,
      label, label_group, ticket_type, status, project cascade`;

    yield* sql`create table board (
      id text primary key,
      workspace_id text not null,
      space_id text not null,
      prefix text not null,
      name text not null,
      description text not null default '',
      next_sequence integer not null default 1,
      points_estimate_enabled boolean not null default true,
      time_estimate_enabled boolean not null default true,
      subtasks_enabled boolean not null default true,
      checklists_enabled boolean not null default true,
      archived_at timestamptz,
      created_by text,
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now(),
      unique (workspace_id, prefix)
    )`;
    yield* sql`create index board_space_idx on board (space_id)`;

    yield* sql`create table status (
      id text primary key,
      board_id text not null references board(id) on delete cascade,
      name text not null,
      color text not null default '#9ca3af',
      category text not null check (category in ('backlog','todo','in_progress','done','canceled')),
      position double precision not null default 0,
      created_at timestamptz not null default now()
    )`;
    yield* sql`create index status_board_idx on status (board_id, position)`;

    yield* sql`create table ticket_type (
      id text primary key,
      board_id text not null references board(id) on delete cascade,
      name text not null,
      icon text not null default 'circle-dot',
      color text not null default '#6b7280',
      position double precision not null default 0,
      created_at timestamptz not null default now()
    )`;
    yield* sql`create index ticket_type_board_idx on ticket_type (board_id, position)`;

    yield* sql`create table label_group (
      id text primary key,
      board_id text not null references board(id) on delete cascade,
      name text not null,
      position double precision not null default 0
    )`;
    yield* sql`create index label_group_board_idx on label_group (board_id)`;

    yield* sql`create table label (
      id text primary key,
      board_id text not null references board(id) on delete cascade,
      group_id text references label_group(id) on delete set null,
      name text not null,
      color text not null default '#6b7280',
      created_at timestamptz not null default now(),
      unique (board_id, name)
    )`;

    yield* sql`create table ticket (
      id text primary key,
      board_id text not null references board(id) on delete cascade,
      sequence_number integer not null,
      type_id text references ticket_type(id) on delete set null,
      status_id text not null references status(id),
      parent_id text references ticket(id) on delete set null,
      assignee_user_id text,
      title text not null,
      description text not null default '',
      priority text check (priority is null or priority in ('urgent','high','medium','low')),
      estimate_points numeric,
      estimate_minutes integer,
      start_date date,
      due_date date,
      position double precision not null default 0,
      archived_at timestamptz,
      created_by text,
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now(),
      unique (board_id, sequence_number)
    )`;
    yield* sql`create index ticket_board_idx on ticket (board_id, status_id, position)`;
    yield* sql`create index ticket_parent_idx on ticket (parent_id)`;
    yield* sql`create index ticket_assignee_idx on ticket (assignee_user_id)`;
    yield* sql`create index ticket_dates_idx on ticket (board_id, start_date, due_date)`;

    yield* sql`create table ticket_label (
      ticket_id text not null references ticket(id) on delete cascade,
      label_id text not null references label(id) on delete cascade,
      primary key (ticket_id, label_id)
    )`;
    yield* sql`create table ticket_link (
      id text primary key,
      source_ticket_id text not null references ticket(id) on delete cascade,
      target_ticket_id text not null references ticket(id) on delete cascade,
      relation text not null check (relation in ('blocks','relates_to','duplicates')),
      created_at timestamptz not null default now(),
      check (source_ticket_id <> target_ticket_id),
      unique (source_ticket_id, target_ticket_id, relation)
    )`;
    yield* sql`create index ticket_link_target_idx on ticket_link (target_ticket_id)`;
    yield* sql`create table ticket_watcher (
      ticket_id text not null references ticket(id) on delete cascade,
      user_id text not null,
      created_at timestamptz not null default now(),
      primary key (ticket_id, user_id)
    )`;
    yield* sql`create table ticket_checklist (
      id text primary key,
      ticket_id text not null references ticket(id) on delete cascade,
      title text not null,
      position double precision not null default 0
    )`;
    yield* sql`create index ticket_checklist_ticket_idx on ticket_checklist (ticket_id, position)`;
    yield* sql`create table ticket_checklist_item (
      id text primary key,
      checklist_id text not null references ticket_checklist(id) on delete cascade,
      text text not null,
      done boolean not null default false,
      position double precision not null default 0
    )`;
    yield* sql`create index ticket_checklist_item_idx on ticket_checklist_item (checklist_id, position)`;
    yield* sql`create table ticket_comment (
      id text primary key,
      ticket_id text not null references ticket(id) on delete cascade,
      user_id text,
      body text not null,
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now()
    )`;
    yield* sql`create index ticket_comment_ticket_idx on ticket_comment (ticket_id, created_at)`;
    yield* sql`create table ticket_activity (
      id text primary key,
      ticket_id text not null references ticket(id) on delete cascade,
      user_id text,
      action text not null,
      field text,
      old_value text,
      new_value text,
      created_at timestamptz not null default now()
    )`;
    yield* sql`create index ticket_activity_ticket_idx on ticket_activity (ticket_id, created_at)`;
    yield* sql`create table ticket_attachment (
      id text primary key,
      ticket_id text not null references ticket(id) on delete cascade,
      storage_key text not null,
      file_name text not null,
      content_type text not null,
      size integer not null,
      uploaded_by text,
      created_at timestamptz not null default now()
    )`;
    yield* sql`create index ticket_attachment_ticket_idx on ticket_attachment (ticket_id)`;

    yield* sql`create table custom_field (
      id text primary key,
      board_id text not null references board(id) on delete cascade,
      name text not null,
      type text not null check (type in ('text','number','date','select','checkbox','url')),
      position double precision not null default 0,
      created_at timestamptz not null default now()
    )`;
    yield* sql`create index custom_field_board_idx on custom_field (board_id, position)`;
    yield* sql`create table custom_field_option (
      id text primary key,
      field_id text not null references custom_field(id) on delete cascade,
      label text not null,
      color text not null default '#6b7280',
      position double precision not null default 0
    )`;
    yield* sql`create table ticket_field_value (
      ticket_id text not null references ticket(id) on delete cascade,
      field_id text not null references custom_field(id) on delete cascade,
      value jsonb,
      primary key (ticket_id, field_id)
    )`;
    yield* sql`create table ticket_dev_link (
      id text primary key,
      ticket_id text not null references ticket(id) on delete cascade,
      provider text not null default 'github',
      kind text not null default 'pull_request' check (kind in ('pull_request','branch','commit')),
      url text not null,
      title text not null default '',
      state text not null default 'open' check (state in ('open','draft','merged','closed')),
      ci_state text check (ci_state in ('pending','success','failure')),
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now()
    )`;
    yield* sql`create index ticket_dev_link_ticket_idx on ticket_dev_link (ticket_id)`;
  }),
  // Additive consolidation of TwoDoo workflows. Existing boards remain task boards.
  "0003_smart_todo_habits": Effect.gen(function* () {
    const sql = yield* PluginDatabase;
    yield* sql`alter table board add column mode text not null default 'task' check (mode in ('task','todo'))`;
    yield* sql`alter table ticket add column recurrence_rule text`;
    yield* sql`create index ticket_board_due_idx on ticket (board_id, due_date) where archived_at is null`;

    yield* sql`create table space_default_board (
      workspace_id text not null,
      space_id text not null,
      board_id text not null references board(id) on delete cascade,
      updated_by text,
      updated_at timestamptz not null default now(),
      primary key (workspace_id, space_id)
    )`;

    yield* sql`create table habit (
      id text primary key,
      workspace_id text not null,
      space_id text not null,
      name text not null,
      color text,
      schedule text not null default 'daily' check (schedule in ('daily','weekly','interval','monthly')),
      interval_days integer,
      by_weekday integer[],
      target_count integer not null default 1 check (target_count > 0),
      goal_streak integer,
      archived_at timestamptz,
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now()
    )`;
    yield* sql`create index habit_scope_idx on habit (workspace_id, space_id) where archived_at is null`;
    yield* sql`create table habit_log (
      id text primary key,
      workspace_id text not null,
      habit_id text not null references habit(id) on delete cascade,
      log_date text not null,
      count integer not null check (count > 0),
      created_at timestamptz not null default now(),
      unique (habit_id, log_date)
    )`;
    yield* sql`create index habit_log_date_idx on habit_log (habit_id, log_date)`;
  }),
});

export function runMigrations() {
  return Migrator.make({})({ loader: TactickMigrations, table: "tactick_migrations" });
}
