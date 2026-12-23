import { Effect, Schema } from "effect";
import { Migrator } from "@effect/sql";
import { PluginDatabase } from "@twodb/plugin-sdk/server";

export const DemoMigrations = Migrator.fromRecord({
  "0001_notes": Effect.gen(function* () {
    const sql = yield* PluginDatabase;
    yield* sql`create table if not exists notes (
      id text primary key,
      workspace_id text not null,
      space_id text not null,
      title text not null,
      body text not null,
      attachment_key text,
      created_at timestamptz not null
    )`;
    yield* sql`create index if not exists notes_workspace_space_idx on notes (workspace_id, space_id, created_at desc)`;
  }),
});

export function runMigrations() {
  return Migrator.make({})({ loader: DemoMigrations, table: "demo_migrations" });
}
