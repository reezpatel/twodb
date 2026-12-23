import type { ConsoleDatabase } from "../db/schema.js";

/** Preferences owned by the console shell itself (not by a plugin). Each one is scoped to a user inside a
 *  workspace, so a setting made on one device follows the user everywhere they are a member of that workspace. */
export const SHELL_PREFERENCE_KEYS = ["sidebar.favoriteApps"] as const;
export type ShellPreferenceKey = (typeof SHELL_PREFERENCE_KEYS)[number];

const keyPattern = /^[a-z][A-Za-z0-9_.-]{0,127}$/;
const MAX_VALUE_BYTES = 32 * 1024;

export function isShellPreferenceKey(key: unknown): key is ShellPreferenceKey {
  return typeof key === "string" && keyPattern.test(key) && SHELL_PREFERENCE_KEYS.includes(key as ShellPreferenceKey);
}

/** Shape check per key: the value a client sends must already be the type the shell expects. */
export function shellPreferenceValueError(key: ShellPreferenceKey, value: unknown): string | null {
  if (key === "sidebar.favoriteApps") {
    if (!Array.isArray(value)) return "Favourites must be a list of app ids";
    if (!value.every((id) => typeof id === "string" && id.length > 0 && id.length <= 128)) return "Favourites must be a list of app ids";
    if (new Set(value).size !== value.length) return "Favourites must not contain duplicates";
  }
  return null;
}

/** Returns a rejection reason for an invalid key/value, or null when both are acceptable. */
export function shellPreferenceError(key: unknown, value: unknown): string | null {
  if (!isShellPreferenceKey(key)) return "Unknown preference key";
  let encoded: string;
  try {
    encoded = JSON.stringify(value);
  } catch {
    return "Preference value must be JSON";
  }
  if (encoded === undefined || encoded.length > MAX_VALUE_BYTES) return `Preference value must be ${MAX_VALUE_BYTES} bytes or fewer`;
  return null;
}

export async function getShellPreference(db: ConsoleDatabase, userId: string, workspaceId: string, key: ShellPreferenceKey): Promise<unknown | undefined> {
  const row = await db
    .selectFrom("console_preference")
    .select("value_json")
    .where("user_id", "=", userId)
    .where("workspace_id", "=", workspaceId)
    .where("key", "=", key)
    .executeTakeFirst();
  if (!row) return undefined;
  try {
    return JSON.parse(row.value_json);
  } catch {
    return undefined;
  }
}

/** Upserts the preference. Returns the stored value as the server persisted it. */
export async function setShellPreference(db: ConsoleDatabase, userId: string, workspaceId: string, key: ShellPreferenceKey, value: unknown): Promise<unknown> {
  const valueJson = JSON.stringify(value);
  const updatedAt = new Date().toISOString();
  await db
    .insertInto("console_preference")
    .values({ user_id: userId, workspace_id: workspaceId, key, value_json: valueJson, updated_at: updatedAt })
    // Kysely's SQLite dialect supports onConflict; Postgres does too (same target = the primary key columns).
    .onConflict((oc) => oc.columns(["user_id", "workspace_id", "key"]).doUpdateSet({ value_json: valueJson, updated_at: updatedAt }))
    .execute();
  return JSON.parse(valueJson);
}

export async function deleteShellPreference(db: ConsoleDatabase, userId: string, workspaceId: string, key: ShellPreferenceKey): Promise<void> {
  await db.deleteFrom("console_preference").where("user_id", "=", userId).where("workspace_id", "=", workspaceId).where("key", "=", key).execute();
}
