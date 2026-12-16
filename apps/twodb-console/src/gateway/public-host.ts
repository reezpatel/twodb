import { Schema } from "effect";
import type { ConsoleDatabase } from "../db/schema.js";
import { PluginManifest } from "@twodb/plugin-protocol";

/** A plugin asked for the public catch-all while another one already holds it. */
export class PublicHostTakenError extends Error {
  constructor(readonly holder: { id: string; name: string }) {
    super(`${holder.name} (${holder.id}) already serves every public host — remove or stop it first`);
    this.name = "PublicHostTakenError";
  }
}

/** The installed plugin serving every host that is not the console's SITE_URL, if any. */
export async function publicHostHolder(db: ConsoleDatabase) {
  const row = await db
    .selectFrom("installed_plugin")
    .select(["id", "name", "version", "status", "desired_state", "manifest_json"])
    .where("public_host", "=", 1)
    .where("status", "!=", "uninstalled")
    .executeTakeFirst();
  if (!row) return null;
  let description = "";
  try {
    // Decode rather than construct: the class constructor does not apply field defaults.
    description = Schema.decodeUnknownSync(PluginManifest)(JSON.parse(row.manifest_json)).publicHost?.description ?? "";
  } catch {
    description = "";
  }
  return { id: row.id, name: row.name, version: row.version, status: row.status, desiredState: row.desired_state, description };
}

/**
 * Decides whether `pluginId` may hold the catch-all after this install or upgrade:
 * a plugin that does not request it never holds it (so an upgrade that drops the field releases the claim), a plugin
 * that already holds it keeps it, and a fresh request is refused when another plugin holds it.
 */
export async function resolvePublicHostClaim(db: ConsoleDatabase, pluginId: string, requested: boolean): Promise<boolean> {
  if (!requested) return false;
  const holder = await db.selectFrom("installed_plugin").select(["id", "name"]).where("public_host", "=", 1).executeTakeFirst();
  if (!holder || holder.id === pluginId) return true;
  throw new PublicHostTakenError(holder);
}

/** Releases the claim when its holder is removed, so another plugin can take over. */
export async function releasePublicHostClaim(db: ConsoleDatabase, pluginId: string): Promise<void> {
  await db.updateTable("installed_plugin").set({ public_host: 0 }).where("id", "=", pluginId).execute();
}
