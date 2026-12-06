import { createSqliteDb, Kysely, sql } from "@twodb/core-data/db";
import { applyAuthPlatformSchema, type AuthPlatformDb } from "@twodb/core-platform/auth";

export type InstallStatus =
  | "not_installed"
  | "installing"
  | "running"
  | "stopped"
  | "failed"
  | "uninstalled"
  /** Unmanaged entry: registered for the gateway, lifecycle owned elsewhere. */
  | "external";

export interface RegisteredAppRow {
  slug: string;
  name: string;
  version: string;
  shape: string;
  base_path: string;
  http_url: string;
  /** 1 = control plane owns lifecycle (install/stop/upgrade); 0 = external entry. */
  managed: number;
  socket_path: string | null;
  host_id: string;
  capabilities: string; // JSON string[]
  manifest_json: string; // the app's full endpoint.json, cached — empty string until the app actually registers
  cli_json: string; // the app's cli.json (declared CLI commands), cached — empty string when the app declares none
  pg_schema: string | null;
  pg_role: string | null;
  /** Encrypted full Postgres connection string (AES-256-GCM, keyed off AUTH_SECRET) — needed again every container (re)start. */
  pg_connection_string_encrypted: string | null;
  /**
   * Encrypted stable per-app data key (AES-256-GCM, keyed off AUTH_SECRET),
   * injected into the container as TWODB_DATA_KEY. Unlike the registration
   * token this NEVER rotates on upgrade — apps use it for encrypting their
   * own data at rest, so rotating it would orphan existing rows.
   */
  data_key_encrypted: string | null;
  /** Hash (sha256) of the per-install registration token TwoDB generated — never store the plaintext. */
  registration_token_hash: string | null;
  image_tag: string | null;
  container_name: string | null;
  host_port: number | null;
  install_status: InstallStatus;
  installed_at: string | null;
  registered_at: string | null;
  last_seen_at: string | null;
  /** Reachability as last observed by the Gateway proxy / health probe — distinct from install_status (a container can be "running" per Docker but still "unreachable"). */
  status: string;
}

/**
 * Per-app tokens (only the sha256 hash is stored). An app presents its token
 * as `x-twodb-token` (with `x-twodb-app`) on every gateway request.
 * `expires_at` null = never expires (managed installs); the registration-secret
 * / API path mints 30-day tokens.
 */
export interface AppTokenRow {
  id: string;
  slug: string;
  token_hash: string;
  /** "managed" = minted by the orchestrator for a container it runs; "api" = minted via registration secret / admin API. */
  kind: "managed" | "api";
  created_at: string;
  expires_at: string | null;
  revoked_at: string | null;
  last_used_at: string | null;
}

/** Single-use authorization code of the "Login with TwoDB" flow (hash only). */
export interface OAuthCodeRow {
  code_hash: string;
  user_id: string;
  code_challenge: string;
  redirect_uri: string;
  expires_at: string;
  used_at: string | null;
}

/** Single-use code of the twodb CLI login flow (hash only), binding the PKCE challenge and the localhost redirect. */
export interface CliCodeRow {
  code_hash: string;
  user_id: string;
  code_challenge: string;
  redirect_uri: string;
  key_name: string;
  expires_at: string;
  used_at: string | null;
}

export interface ControlPlaneDb extends AuthPlatformDb {
  oauth_code: OAuthCodeRow;
  registered_app: RegisteredAppRow;
  app_token: AppTokenRow;
  cli_code: CliCodeRow;
  notification: NotificationRow;
  push_subscription: PushSubscriptionRow;
  native_push_registration: NativePushRegistrationRow;
}

/** A cross-app notification (see migrations/0008). Owned by the control plane, addressed to one user, attributed to one app. */
export interface NotificationRow {
  id: string;
  user_id: string;
  app: string;
  kind: string;
  title: string;
  body: string;
  deep_link: string | null;
  read_at: string | null;
  created_at: string;
}

/** One browser Web Push subscription (a device registered for one app's notifications). */
export interface PushSubscriptionRow {
  id: string;
  user_id: string;
  endpoint: string;
  p256dh: string;
  auth: string;
  app: string;
  device_label: string | null;
  created_at: string;
}

export interface NativePushRegistrationRow {
  id: string;
  user_id: string;
  app: string;
  platform: "android";
  token: string;
  device_label: string | null;
  created_at: string;
  updated_at: string;
}

export function openControlPlaneDb(file: string): Kysely<ControlPlaneDb> {
  return createSqliteDb<ControlPlaneDb>({ file });
}

/**
 * Superseded by src/migrations (Kysely Migrator — see db/migrate.ts); kept
 * only as historical reference of the pre-migration self-bootstrapping DDL.
 * Do NOT call this: new schema changes belong in a numbered migration.
 */

/** @deprecated Use runMigrations() (db/migrate.ts) instead. */
export async function bootstrapControlPlaneDb(db: Kysely<ControlPlaneDb>): Promise<void> {
  await applyAuthPlatformSchema(db as any);

  await db.schema
    .createTable("registered_app")
    .ifNotExists()
    .addColumn("slug", "text", (c) => c.primaryKey())
    .addColumn("name", "text", (c) => c.notNull())
    .addColumn("version", "text", (c) => c.notNull())
    .addColumn("shape", "text", (c) => c.notNull())
    .addColumn("base_path", "text", (c) => c.notNull())
    .addColumn("http_url", "text", (c) => c.notNull())
    .addColumn("socket_path", "text")
    .addColumn("host_id", "text", (c) => c.notNull())
    .addColumn("capabilities", "text", (c) => c.notNull().defaultTo("[]"))
    .addColumn("manifest_json", "text", (c) => c.notNull().defaultTo(""))
    .addColumn("pg_schema", "text")
    .addColumn("pg_role", "text")
    .addColumn("pg_connection_string_encrypted", "text")
    .addColumn("data_key_encrypted", "text")
    .addColumn("registration_token_hash", "text")
    .addColumn("image_tag", "text")
    .addColumn("container_name", "text")
    .addColumn("host_port", "integer")
    .addColumn("install_status", "text", (c) => c.notNull().defaultTo("not_installed"))
    .addColumn("managed", "integer", (c) => c.notNull().defaultTo(1))
    .addColumn("installed_at", "text")
    .addColumn("registered_at", "text")
    .addColumn("last_seen_at", "text")
    .addColumn("status", "text", (c) => c.notNull().defaultTo("unknown"))
    .execute();
}

export { sql };
