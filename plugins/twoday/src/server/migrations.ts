import { Effect } from "effect";
import * as Migrator from "@effect/sql/Migrator";
import { PluginDatabase } from "@twodb/plugin-sdk/server";

// TwoDay schema. The plugin role owns `plugin_twoday` (search_path set by the console), so DDL is allowed.
//
// Space (platform-level, intrinsic on the calendar row) → Calendar → Event.
// Timed events: start_at/end_at timestamptz instants (end exclusive). All-day events: start_date/end_date
// dates (end exclusive), the legacy calendar's date-only distinction.

export const TwoDayMigrations = Migrator.fromRecord({
  "0001_twoday": Effect.gen(function* () {
    const sql = yield* PluginDatabase;

    yield* sql`create table if not exists calendar (
      id text primary key,
      workspace_id text not null,
      space_id text not null,
      name text not null,
      color text not null,
      created_at timestamptz not null default now()
    )`;
    yield* sql`create index if not exists calendar_workspace_space_idx on calendar (workspace_id, space_id)`;
    yield* sql`create index if not exists calendar_space_idx on calendar (space_id)`;

    yield* sql`create table if not exists event (
      id text primary key,
      workspace_id text not null,
      calendar_id text not null references calendar (id) on delete cascade,
      title text not null,
      description text not null default '',
      location text not null default '',
      all_day boolean not null,
      start_at timestamptz,
      end_at timestamptz,
      start_date date,
      end_date date,
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now()
    )`;
    yield* sql`create index if not exists event_calendar_start_idx on event (calendar_id, start_at)`;
    yield* sql`create index if not exists event_dates_idx on event (start_date, end_date)`;
  }),
});

export function runMigrations() {
  return Migrator.make({})({ loader: TwoDayMigrations, table: "twoday_migrations" });
}
