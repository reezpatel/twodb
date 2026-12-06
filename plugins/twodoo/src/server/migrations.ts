import { Effect } from "effect";
import * as Migrator from "@effect/sql/Migrator";
import { PluginDatabase } from "@twodb/plugin-sdk/server";

// TwoDoo schema. The plugin role owns `plugin_twodoo` (search_path set by the console), so DDL is allowed.
//
// Hierarchy (TickTick-style): Space (platform-level, intrinsic on every row) → List (task container) → Task.
// Tasks carry an optional description, checklist items, time bounds, priority, tags, recurrence and a habit link.

export const TwoDooMigrations = Migrator.fromRecord({
  "0001_twodoo": Effect.gen(function* () {
    const sql = yield* PluginDatabase;

    yield* sql`create table if not exists list (
      id text primary key,
      workspace_id text not null,
      space_id text not null,
      name text not null,
      color text,
      icon text,
      position integer not null default 0,
      archived_at timestamptz,
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now()
    )`;
    yield* sql`create index if not exists list_space_idx on list (space_id, position)`;
    yield* sql`create index if not exists list_workspace_idx on list (workspace_id)`;

    yield* sql`create table if not exists task (
      id text primary key,
      workspace_id text not null,
      space_id text not null,
      list_id text not null,
      parent_task_id text,
      title text not null,
      description_html text,
      status text not null default 'open',
      priority text not null default 'none',
      start_at timestamptz,
      end_at timestamptz,
      all_day boolean not null default false,
      recurrence_rule text,
      recurrence_next_at timestamptz,
      habit_id text,
      completed_at timestamptz,
      assignee_user_id text,
      position integer not null default 0,
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now()
    )`;
    yield* sql`create index if not exists task_list_pos_idx on task (list_id, status, position)`;
    yield* sql`create index if not exists task_space_status_idx on task (space_id, status, start_at)`;
    yield* sql`create index if not exists task_parent_idx on task (parent_task_id)`;
    yield* sql`create index if not exists task_habit_idx on task (habit_id)`;

    yield* sql`create table if not exists checklist_item (
      id text primary key,
      workspace_id text not null,
      task_id text not null,
      content text not null,
      checked boolean not null default false,
      position integer not null default 0,
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now()
    )`;
    yield* sql`create index if not exists checklist_task_idx on checklist_item (task_id, position)`;

    yield* sql`create table if not exists tag (
      id text primary key,
      workspace_id text not null,
      space_id text not null,
      name text not null,
      color text,
      created_at timestamptz not null default now()
    )`;
    yield* sql`create index if not exists tag_space_name_idx on tag (space_id, name)`;

    yield* sql`create table if not exists task_tag (
      task_id text not null,
      tag_id text not null,
      primary key (task_id, tag_id)
    )`;
    yield* sql`create index if not exists task_tag_task_idx on task_tag (task_id)`;
    yield* sql`create index if not exists task_tag_tag_idx on task_tag (tag_id)`;

    yield* sql`create table if not exists habit (
      id text primary key,
      workspace_id text not null,
      space_id text not null,
      name text not null,
      color text,
      icon text,
      schedule text not null default 'daily',
      interval_days integer,
      by_weekday integer[],
      target_count integer not null default 1,
      goal_streak integer,
      direction text not null default 'build',
      archived_at timestamptz,
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now()
    )`;
    yield* sql`create index if not exists habit_space_idx on habit (space_id)`;

    yield* sql`create table if not exists habit_log (
      id text primary key,
      workspace_id text not null,
      habit_id text not null,
      log_date text not null,
      count integer not null default 1,
      note text,
      created_at timestamptz not null default now()
    )`;
    yield* sql`create index if not exists habit_log_habit_date_idx on habit_log (habit_id, log_date)`;
  }),
  // Space → Board → List became Space → List: drop the board table (and, in 0003, the list.board_id column).
  "0002_drop_boards": Effect.gen(function* () {
    const sql = yield* PluginDatabase;
    yield* sql`drop table if exists board`;
  }),
  // Drop list.board_id (lists belong directly to a Space). Its index (`list_board_idx`) is dropped with it.
  // Kept as a separate migration so installs that already ran 0002 (board table only) still converge.
  "0003_drop_list_board_id": Effect.gen(function* () {
    const sql = yield* PluginDatabase;
    yield* sql`alter table list drop column if exists board_id`;
  }),
});

export function runMigrations() {
  return Migrator.make({})({ loader: TwoDooMigrations, table: "twodoo_migrations" });
}
