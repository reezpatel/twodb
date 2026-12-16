import { ConsoleDatabase, type ConsoleDb } from "./schema.js";
import { Effect, Layer } from "effect";
import { sql } from "kysely";
import { randomId, randomToken } from "../crypto.js";

const now = () => new Date().toISOString();

export class Store extends Effect.Tag("@twodb/console/Store")<
  Store,
  {
    db: ConsoleDatabase;
    close(): Promise<void>;
    audit(action: string, input?: { userId?: string | null; pluginId?: string | null; metadata?: unknown }): Effect.Effect<void>;
  }
>() {}

export async function migrate(db: ConsoleDatabase): Promise<void> {
  await db.schema
    .createTable("console_config")
    .ifNotExists()
    .addColumn("key", "text", (c) => c.primaryKey())
    .addColumn("value_json", "text", (c) => c.notNull())
    .addColumn("updated_at", "text", (c) => c.notNull())
    .execute();
  await db.schema
    .createTable("console_user")
    .ifNotExists()
    .addColumn("id", "text", (c) => c.primaryKey())
    .addColumn("name", "text", (c) => c.notNull())
    .addColumn("is_superadmin", "integer", (c) => c.notNull().defaultTo(0))
    .addColumn("created_at", "text", (c) => c.notNull())
    .execute();
  await db.schema
    .createTable("workspace")
    .ifNotExists()
    .addColumn("id", "text", (c) => c.primaryKey())
    .addColumn("name", "text", (c) => c.notNull())
    .addColumn("created_at", "text", (c) => c.notNull())
    .execute();
  await db.schema
    .createTable("space")
    .ifNotExists()
    .addColumn("id", "text", (c) => c.primaryKey())
    .addColumn("workspace_id", "text", (c) => c.notNull().references("workspace.id"))
    .addColumn("name", "text", (c) => c.notNull())
    .addColumn("created_at", "text", (c) => c.notNull())
    .execute();
  await db.schema
    .createTable("workspace_member")
    .ifNotExists()
    .addColumn("workspace_id", "text", (c) => c.notNull().references("workspace.id"))
    .addColumn("user_id", "text", (c) => c.notNull().references("console_user.id"))
    .addColumn("role", "text", (c) => c.notNull())
    .addColumn("created_at", "text", (c) => c.notNull())
    .addPrimaryKeyConstraint("workspace_member_pk", ["workspace_id", "user_id"])
    .execute();
  await db.schema
    .createTable("installed_plugin")
    .ifNotExists()
    .addColumn("id", "text", (c) => c.primaryKey())
    .addColumn("installation_id", "text", (c) => c.notNull().unique())
    .addColumn("name", "text", (c) => c.notNull())
    .addColumn("version", "text", (c) => c.notNull())
    .addColumn("source", "text", (c) => c.notNull())
    .addColumn("artifact_digest", "text", (c) => c.notNull())
    .addColumn("trust", "text", (c) => c.notNull())
    .addColumn("manifest_json", "text", (c) => c.notNull())
    .addColumn("permissions_json", "text", (c) => c.notNull())
    .addColumn("status", "text", (c) => c.notNull())
    .addColumn("desired_state", "text", (c) => c.notNull().defaultTo("running"))
    .addColumn("desired_version", "text", (c) => c.notNull())
    .addColumn("previous_version", "text")
    .addColumn("active_generation", "integer", (c) => c.notNull().defaultTo(0))
    .addColumn("pg_role", "text")
    .addColumn("pg_schema", "text")
    .addColumn("pg_connection_string", "text")
    .addColumn("data_key", "text")
    .addColumn("created_at", "text", (c) => c.notNull())
    .addColumn("updated_at", "text", (c) => c.notNull())
    .execute();
  // Additive control-plane migrations; existing installations retain their data.
  for (const [name, definition] of [
    ["desired_state", (column: any) => column.notNull().defaultTo("running")],
    ["artifact_root", (column: any) => column],
    ["signature_key_id", (column: any) => column],
    ["provenance_json", (column: any) => column],
    ["restart_count", (column: any) => column.notNull().defaultTo(0)],
    ["last_exit_code", (column: any) => column],
    ["last_exit_signal", (column: any) => column],
    ["last_started_at", (column: any) => column],
    ["public_host", (column: any) => column.notNull().defaultTo(0)],
  ] as const) {
    const table = await db.introspection.getTables().then((tables) => tables.find((item) => item.name === "installed_plugin"));
    if (!table?.columns.some((column) => column.name === name))
      await db.schema
        .alterTable("installed_plugin")
        .addColumn(name, name === "restart_count" || name === "public_host" ? "integer" : "text", definition as any)
        .execute();
  }
  // At most one installed plugin may serve the console's public catch-all hosts.
  await sql.raw("create unique index if not exists installed_plugin_public_host_idx on installed_plugin (public_host) where public_host = 1").execute(db);
  await db.schema
    .createTable("plugin_release")
    .ifNotExists()
    .addColumn("id", "text", (c) => c.primaryKey())
    .addColumn("plugin_id", "text", (c) => c.notNull().references("installed_plugin.id"))
    .addColumn("generation", "integer", (c) => c.notNull())
    .addColumn("version", "text", (c) => c.notNull())
    .addColumn("digest", "text", (c) => c.notNull())
    .addColumn("source", "text", (c) => c.notNull())
    .addColumn("artifact_root", "text", (c) => c.notNull())
    .addColumn("manifest_json", "text", (c) => c.notNull())
    .addColumn("permissions_json", "text", (c) => c.notNull())
    .addColumn("signature_key_id", "text")
    .addColumn("provenance_json", "text", (c) => c.notNull())
    .addColumn("status", "text", (c) => c.notNull())
    .addColumn("schema_version", "integer", (c) => c.notNull().defaultTo(0))
    .addColumn("created_at", "text", (c) => c.notNull())
    .addColumn("activated_at", "text")
    .execute();
  await db.schema.createIndex("plugin_release_generation_idx").ifNotExists().on("plugin_release").columns(["plugin_id", "generation"]).execute();
  await db.schema
    .createTable("delegated_grant")
    .ifNotExists()
    .addColumn("id", "text", (c) => c.primaryKey())
    .addColumn("workspace_id", "text", (c) => c.notNull().references("workspace.id"))
    .addColumn("source_plugin_id", "text", (c) => c.notNull())
    .addColumn("target_plugin_id", "text", (c) => c.notNull())
    .addColumn("method", "text", (c) => c.notNull())
    .addColumn("on_behalf_of_user", "integer", (c) => c.notNull().defaultTo(0))
    .addColumn("created_by", "text", (c) => c.notNull())
    .addColumn("created_at", "text", (c) => c.notNull())
    .addColumn("revoked_at", "text")
    .execute();
  await db.schema
    .createIndex("delegated_grant_lookup_idx")
    .ifNotExists()
    .on("delegated_grant")
    .columns(["workspace_id", "source_plugin_id", "target_plugin_id", "method"])
    .execute();
  await db.schema
    .createTable("shared_preference")
    .ifNotExists()
    .addColumn("scope", "text", (c) => c.notNull())
    .addColumn("workspace_id", "text", (c) => c.notNull())
    .addColumn("user_id", "text")
    .addColumn("key", "text", (c) => c.notNull())
    .addColumn("value_json", "text", (c) => c.notNull())
    .addColumn("revision", "integer", (c) => c.notNull().defaultTo(1))
    .addColumn("writer_plugin_id", "text", (c) => c.notNull())
    .addColumn("updated_at", "text", (c) => c.notNull())
    .addPrimaryKeyConstraint("shared_preference_pk", ["scope", "workspace_id", "user_id", "key"])
    .execute();
  await db.schema
    .createTable("notification")
    .ifNotExists()
    .addColumn("id", "text", (c) => c.primaryKey())
    .addColumn("user_id", "text", (c) => c.notNull())
    .addColumn("workspace_id", "text", (c) => c.notNull())
    .addColumn("plugin_id", "text", (c) => c.notNull())
    .addColumn("kind", "text", (c) => c.notNull())
    .addColumn("title", "text", (c) => c.notNull())
    .addColumn("body", "text", (c) => c.notNull())
    .addColumn("deep_link", "text", (c) => c.notNull())
    .addColumn("read_at", "text")
    .addColumn("created_at", "text", (c) => c.notNull())
    .execute();
  await db.schema.createIndex("notification_user_created_idx").ifNotExists().on("notification").columns(["user_id", "created_at"]).execute();
  // The initial console bootstrap workspace was previously called Personal.
  await db.updateTable("workspace").set({ name: "Default" }).where("name", "=", "Personal").execute();
  await db.schema
    .createTable("audit_event")
    .ifNotExists()
    .addColumn("id", "text", (c) => c.primaryKey())
    .addColumn("actor_user_id", "text")
    .addColumn("plugin_id", "text")
    .addColumn("action", "text", (c) => c.notNull())
    .addColumn("metadata_json", "text", (c) => c.notNull())
    .addColumn("created_at", "text", (c) => c.notNull())
    .execute();
  await db.schema
    .createTable("keyring_key")
    .ifNotExists()
    .addColumn("id", "text", (c) => c.primaryKey())
    .addColumn("version", "integer", (c) => c.notNull().unique())
    .addColumn("wrapped_key", "text", (c) => c.notNull())
    .addColumn("status", "text", (c) => c.notNull())
    .addColumn("created_at", "text", (c) => c.notNull())
    .addColumn("retired_at", "text")
    .execute();
  await db.schema
    .createTable("plugin_secret")
    .ifNotExists()
    .addColumn("plugin_id", "text", (c) => c.notNull())
    .addColumn("workspace_id", "text", (c) => c.notNull())
    .addColumn("name", "text", (c) => c.notNull())
    .addColumn("ciphertext", "text", (c) => c.notNull())
    .addColumn("key_version", "integer", (c) => c.notNull())
    .addColumn("revision", "integer", (c) => c.notNull().defaultTo(1))
    .addColumn("updated_at", "text", (c) => c.notNull())
    .addPrimaryKeyConstraint("plugin_secret_pk", ["plugin_id", "workspace_id", "name"])
    .execute();
  await db.schema
    .createTable("api_key")
    .ifNotExists()
    .addColumn("id", "text", (c) => c.primaryKey())
    .addColumn("workspace_id", "text", (c) => c.notNull())
    .addColumn("name", "text", (c) => c.notNull())
    .addColumn("prefix", "text", (c) => c.notNull())
    .addColumn("key_hash", "text", (c) => c.notNull().unique())
    .addColumn("space_ids_json", "text", (c) => c.notNull().defaultTo("[]"))
    .addColumn("plugin_ids_json", "text", (c) => c.notNull().defaultTo("[]"))
    .addColumn("created_by", "text", (c) => c.notNull())
    .addColumn("created_at", "text", (c) => c.notNull())
    .addColumn("last_used_at", "text")
    .addColumn("expires_at", "text")
    .addColumn("revoked_at", "text")
    .execute();
  await db.schema.createIndex("api_key_workspace_idx").ifNotExists().on("api_key").columns(["workspace_id", "created_at"]).execute();
  await db.schema
    .createTable("extension_auth_grant")
    .ifNotExists()
    .addColumn("id", "text", (c) => c.primaryKey())
    .addColumn("code_hash", "text", (c) => c.notNull().unique())
    .addColumn("challenge_hash", "text", (c) => c.notNull())
    .addColumn("redirect_uri", "text", (c) => c.notNull())
    .addColumn("workspace_id", "text", (c) => c.notNull().references("workspace.id"))
    .addColumn("user_id", "text", (c) => c.notNull().references("console_user.id"))
    .addColumn("client_name", "text", (c) => c.notNull())
    .addColumn("plugin_ids_json", "text", (c) => c.notNull().defaultTo('["inkeep"]'))
    .addColumn("created_at", "text", (c) => c.notNull())
    .addColumn("expires_at", "text", (c) => c.notNull())
    .addColumn("consumed_at", "text")
    .execute();
  await db.schema.createIndex("extension_auth_grant_expiry_idx").ifNotExists().on("extension_auth_grant").columns(["expires_at"]).execute();
  const extensionGrants = await db.introspection.getTables().then((tables) => tables.find((table) => table.name === "extension_auth_grant"));
  if (!extensionGrants?.columns.some((column) => column.name === "plugin_ids_json"))
    await db.schema
      .alterTable("extension_auth_grant")
      .addColumn("plugin_ids_json", "text", (column) => column.notNull().defaultTo('["inkeep"]'))
      .execute();
  await db.schema
    .createTable("console_preference")
    .ifNotExists()
    .addColumn("user_id", "text", (c) => c.notNull().references("console_user.id"))
    .addColumn("workspace_id", "text", (c) => c.notNull().references("workspace.id"))
    .addColumn("key", "text", (c) => c.notNull())
    .addColumn("value_json", "text", (c) => c.notNull())
    .addColumn("updated_at", "text", (c) => c.notNull())
    .addPrimaryKeyConstraint("console_preference_pk", ["user_id", "workspace_id", "key"])
    .execute();
}
