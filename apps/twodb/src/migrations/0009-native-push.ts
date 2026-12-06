import type { Kysely } from "kysely";

/** Opaque native provider tokens are user-scoped and separate from Web Push keys. */
export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .createTable("native_push_registration")
    .ifNotExists()
    .addColumn("id", "text", (c) => c.primaryKey())
    .addColumn("user_id", "text", (c) => c.notNull())
    .addColumn("app", "text", (c) => c.notNull())
    .addColumn("platform", "text", (c) => c.notNull())
    .addColumn("token", "text", (c) => c.notNull().unique())
    .addColumn("device_label", "text")
    .addColumn("created_at", "text", (c) => c.notNull())
    .addColumn("updated_at", "text", (c) => c.notNull())
    .execute();
  await db.schema.createIndex("native_push_user_app_idx").ifNotExists().on("native_push_registration").columns(["user_id", "app"]).execute();
}
