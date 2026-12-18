// Runs the REAL migration record against a scratch Postgres role + schema (the console provisions
// plugins exactly this way: a dedicated role whose search_path is the plugin schema) and checks the
// 0003 backfill: legacy single-media pins gain exactly one pin_asset row (position 0), nothing is
// dropped, and re-running is a no-op.
// Opt-in: TWODB_MIGRATION_INTEGRATION=true (needs local Postgres with a role-creating admin URL).
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { Effect, type Layer } from "effect";
import * as Migrator from "@effect/sql/Migrator";
import { PluginDatabase, pluginDatabaseLayer } from "@twodb/plugin-sdk/server";
import { InkeepMigrationRecord, runMigrations } from "./migrations.js";
import { raw } from "./domain/fragment.js";

const enabled = process.env.TWODB_MIGRATION_INTEGRATION === "true";
const admin = process.env.POSTGRES_ADMIN_URL ?? "postgres://twodb:twodb@localhost:5432/twodb";
const stamp = `${process.pid}`;
const role = `pa_mig_${stamp}`;
const schema = `pa_mig_${stamp}`;
const password = `pa_mig_${stamp}_pw`;

// Admin connection through the SDK's own layer (no direct driver dependency in the plugin).
const adminLayer = pluginDatabaseLayer({ database: { connectionString: admin, schema: "public" } } as any);
const inAdmin = <A>(eff: Effect.Effect<A, any, any>) => Effect.runPromise(Effect.provide(eff, adminLayer as Layer.Layer<any, never, never>));
const ident = (name: string) => `"${name.replace(/"/g, '""')}"`;
const pluginUrl = new URL(admin);
pluginUrl.username = role;
pluginUrl.password = password;
const pluginLayer = pluginDatabaseLayer({ database: { connectionString: pluginUrl.toString(), schema } } as any);
const inPlugin = <A>(eff: Effect.Effect<A, any, any>) =>
  Effect.runPromise(
    Effect.provide(eff, pluginLayer as Layer.Layer<any, never, never>).pipe(
      Effect.catchAll((error) => {
        const cause = (error as { cause?: { message?: string; detail?: string } }).cause;
        console.error("SQL FAILED:", (error as Error).message, cause?.message ?? "", cause?.detail ?? "");
        return Effect.fail(error);
      }),
    ),
  );

/** Replays the given prefix of the record (same `inkeep_migrations` table as `runMigrations`). */
const migrationsUpTo = (keys: string[]) => Migrator.make({})({ loader: Migrator.fromRecord(Object.fromEntries(Object.entries(InkeepMigrationRecord).filter(([k]) => keys.includes(k)))), table: "inkeep_migrations" });

describe("0003_pin_assets backfill", { skip: !enabled }, () => {
  before(async () => {
    // Mirrors how the console provisions a plugin: a dedicated role whose search_path is its schema.
    await inAdmin(
      Effect.gen(function* () {
        const sql = yield* PluginDatabase;
        yield* sql`drop role if exists ${raw(ident(role))}`;
        yield* sql`drop schema if exists ${raw(ident(schema))} cascade`;
        // A bind parameter is not valid as the PASSWORD literal, so the whole statement is one raw literal
        // (identifiers are quoted; the password is generated per run and never user data).
        yield* sql`${raw(`create role ${ident(role)} login password '${password}'`)}`;
        yield* sql`create schema ${raw(ident(schema))} authorization ${raw(ident(role))}`;
        yield* sql`alter role ${raw(ident(role))} set search_path = ${raw(ident(schema))}`;
      }),
    );
  });
  after(async () => {
    await inAdmin(
      Effect.gen(function* () {
        const sql = yield* PluginDatabase;
        yield* sql`drop schema if exists ${raw(ident(schema))} cascade`;
        yield* sql`drop role if exists ${raw(ident(role))}`;
      }),
    );
  });

  it("keeps legacy single-media pins (one asset at position 0), is idempotent, and never touches pin.media_key", async () => {
    // 1) Legacy state: apply 0001 + 0002 only, then seed one media pin (with its attached upload) and one link pin.
    await inPlugin(migrationsUpTo(["0001_inkeep", "0002_uploads"]));
    await inPlugin(
      Effect.gen(function* () {
        const sql = yield* PluginDatabase;
        yield* sql`insert into board (id, workspace_id, name) values ('brd_1', 'ws_1', 'Board')`;
        yield* sql`insert into pin (id, workspace_id, board_id, title, media_key, media_content_type) values ('pin_media', 'ws_1', 'brd_1', 'Legacy media', 'assets/ws_1/media/pin-x', 'image/png')`;
        yield* sql`insert into pin (id, workspace_id, board_id, title) values ('pin_link', 'ws_1', 'brd_1', 'Legacy link')`;
        yield* sql`insert into upload (id, workspace_id, key, content_type, size, status, pin_id) values ('u1', 'ws_1', 'assets/ws_1/media/pin-x', 'image/png', 123, 'attached', 'pin_media')`;
      }),
    );

    // 2) Full record → adds 0003 and backfills.
    await inPlugin(runMigrations());
    const rows = () =>
      inPlugin(
        Effect.gen(function* () {
          const sql = yield* PluginDatabase;
          return yield* sql<{ id: string; pin_id: string; upload_id: string | null; key: string; content_type: string; size: number; position: number }>`
            select id, pin_id, upload_id, key, content_type, size, position from pin_asset order by pin_id, position`;
        }),
      ) as unknown as Promise<Array<Record<string, unknown>>>;
    const got = await rows();
    assert.equal(got.length, 1, "only the legacy media pin is backfilled");
    // pg returns `bigint` as text; the repository layer normalises with Number().
    assert.deepEqual(got[0], { id: "pa_pin_media", pin_id: "pin_media", upload_id: "u1", key: "assets/ws_1/media/pin-x", content_type: "image/png", size: "123", position: 0 });
    assert.equal(Number(got[0]!.size), 123);

    const legacy = (await inPlugin(Effect.gen(function* () { const sql = yield* PluginDatabase; return yield* sql`select media_key, media_content_type from pin where id = 'pin_media'`; }))) as unknown as Array<Record<string, unknown>>;
    assert.deepEqual(legacy[0], { media_key: "assets/ws_1/media/pin-x", media_content_type: "image/png" }, "legacy columns are left untouched");

    // 3) Idempotent: re-running changes nothing.
    await inPlugin(runMigrations());
    assert.deepEqual(await rows(), got);
  });

  it("0004 adds file_name to upload and pin_asset (nullable, backfilled rows stay null) and is idempotent", async () => {
    await inPlugin(runMigrations());
    const cols = (table: string) =>
      inPlugin(Effect.gen(function* () {
        const sql = yield* PluginDatabase;
        return yield* sql`select column_name, is_nullable, data_type from information_schema.columns where table_schema = current_schema() and table_name = ${table} and column_name = 'file_name'`;
      })) as unknown as Promise<Array<Record<string, unknown>>>;
    for (const table of ["upload", "pin_asset"]) {
      const got = await cols(table);
      assert.equal(got.length, 1, `${table}.file_name exists`);
      assert.deepEqual(got[0], { column_name: "file_name", is_nullable: "YES", data_type: "text" });
    }
    await inPlugin(runMigrations());
    assert.equal((await cols("pin_asset")).length, 1, "re-running does not fail or duplicate the column");
  });
});

