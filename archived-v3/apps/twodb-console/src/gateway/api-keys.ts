import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import type { ConsoleDatabase } from "../db/schema.js";
import { randomId } from "../crypto.js";

export const API_KEY_PREFIX = "twodb_sk_";
const hash = (secret: string) => createHash("sha256").update(secret).digest("hex");

export interface ApiKeyRecord {
  id: string;
  workspaceId: string;
  name: string;
  prefix: string;
  spaceIds: string[];
  pluginIds: string[];
  createdBy: string;
  createdAt: string;
  lastUsedAt: string | null;
  expiresAt: string | null;
  revokedAt: string | null;
}

const toRecord = (row: Awaited<ReturnType<ApiKeyService["rows"]>>[number]): ApiKeyRecord => ({
  id: row.id,
  workspaceId: row.workspace_id,
  name: row.name,
  prefix: row.prefix,
  spaceIds: JSON.parse(row.space_ids_json),
  pluginIds: JSON.parse(row.plugin_ids_json),
  createdBy: row.created_by,
  createdAt: row.created_at,
  lastUsedAt: row.last_used_at,
  expiresAt: row.expires_at,
  revokedAt: row.revoked_at,
});

/**
 * Workspace API keys for the HTTP gateway. The secret is shown once; only its SHA-256 is stored (the secret is 256 bits of
 * randomness, so a fast hash is appropriate and lookups are O(1)). A key is bound to one workspace, optionally narrowed to
 * Spaces and to specific plugins, and acts as an `automation` actor — never as the user who created it.
 */
export class ApiKeyService {
  private readonly touched = new Map<string, number>();
  constructor(private readonly db: ConsoleDatabase) {}

  rows(workspaceId: string) {
    return this.db.selectFrom("api_key").selectAll().where("workspace_id", "=", workspaceId).orderBy("created_at", "desc").execute();
  }

  async list(workspaceId: string): Promise<ApiKeyRecord[]> {
    return (await this.rows(workspaceId)).map(toRecord);
  }

  async create(input: { workspaceId: string; name: string; createdBy: string; spaceIds?: string[]; pluginIds?: string[]; expiresInDays?: number }) {
    const name = input.name.trim();
    if (!name || name.length > 100) throw new Error("name must be 1-100 characters");
    const spaceIds = [...new Set(input.spaceIds ?? [])];
    if (spaceIds.length) {
      const valid = await this.db.selectFrom("space").select("id").where("workspace_id", "=", input.workspaceId).where("id", "in", spaceIds).execute();
      if (valid.length !== spaceIds.length) throw new Error("space selection is outside workspace");
    }
    const pluginIds = [...new Set(input.pluginIds ?? [])];
    if (pluginIds.length) {
      const valid = await this.db.selectFrom("installed_plugin").select("id").where("id", "in", pluginIds).where("status", "!=", "uninstalled").execute();
      if (valid.length !== pluginIds.length) throw new Error("unknown plugin");
    }
    const secret = `${API_KEY_PREFIX}${randomBytes(32).toString("base64url")}`;
    const now = new Date();
    const row = {
      id: randomId(),
      workspace_id: input.workspaceId,
      name,
      prefix: secret.slice(0, API_KEY_PREFIX.length + 6),
      key_hash: hash(secret),
      space_ids_json: JSON.stringify(spaceIds),
      plugin_ids_json: JSON.stringify(pluginIds),
      created_by: input.createdBy,
      created_at: now.toISOString(),
      last_used_at: null,
      expires_at: input.expiresInDays ? new Date(now.getTime() + input.expiresInDays * 86_400_000).toISOString() : null,
      revoked_at: null,
    };
    await this.db.insertInto("api_key").values(row).execute();
    return { key: secret, record: toRecord(row) };
  }

  async revoke(workspaceId: string, id: string): Promise<boolean> {
    const result = await this.db
      .updateTable("api_key")
      .set({ revoked_at: new Date().toISOString() })
      .where("id", "=", id)
      .where("workspace_id", "=", workspaceId)
      .where("revoked_at", "is", null)
      .executeTakeFirst();
    return Number(result.numUpdatedRows) > 0;
  }

  /** Resolves a presented secret; null for unknown, revoked or expired keys. Never throws on malformed input. */
  async authenticate(secret: string | undefined): Promise<ApiKeyRecord | null> {
    if (!secret || !secret.startsWith(API_KEY_PREFIX) || secret.length > 200) return null;
    const digest = hash(secret);
    const row = await this.db.selectFrom("api_key").selectAll().where("key_hash", "=", digest).executeTakeFirst();
    if (!row || row.revoked_at || (row.expires_at && Date.parse(row.expires_at) <= Date.now())) return null;
    if (!timingSafeEqual(Buffer.from(row.key_hash), Buffer.from(digest))) return null;
    // Throttle last_used writes to one per key per minute: authentication must not become a write hotspot.
    const last = this.touched.get(row.id) ?? 0;
    if (Date.now() - last > 60_000) {
      this.touched.set(row.id, Date.now());
      void this.db
        .updateTable("api_key")
        .set({ last_used_at: new Date().toISOString() })
        .where("id", "=", row.id)
        .execute()
        .catch(() => undefined);
    }
    return toRecord(row);
  }
}

/** `Authorization: Bearer <key>` (what stock OpenAI SDKs send) or `x-api-key`. */
export function presentedKey(headers: Record<string, string | string[] | undefined>): string | undefined {
  const auth = headers.authorization;
  const bearer = typeof auth === "string" && /^Bearer\s+/i.test(auth) ? auth.replace(/^Bearer\s+/i, "").trim() : undefined;
  const header = headers["x-api-key"];
  return bearer ?? (typeof header === "string" ? header.trim() : undefined);
}
