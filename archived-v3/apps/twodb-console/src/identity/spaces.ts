import type { ConsoleDatabase } from "../db/schema.js";
import { randomId } from "../crypto.js";

export const MAX_SPACE_NAME_LENGTH = 60;
/** Every workspace gets one at creation; it cannot be renamed or deleted. */
export const DEFAULT_SPACE_NAME = "default";

export function spaceNameError(value: unknown): string | null {
  if (typeof value !== "string") return "Space name is required";
  const name = value.trim();
  if (!name) return "Space name is required";
  if (name.length > MAX_SPACE_NAME_LENGTH) return `Space name must be ${MAX_SPACE_NAME_LENGTH} characters or fewer`;
  if (/\p{Cc}/u.test(name)) return "Space name cannot contain control characters";
  return null;
}

export interface SpaceSummary {
  id: string;
  name: string;
  createdAt: string;
  isDefault: boolean;
  /** Live (not revoked) API keys whose scope names this Space. */
  apiKeyCount: number;
  /** Plugins reachable by those keys (only keys narrowed to plugins contribute; an unscoped key reaches every plugin). */
  pluginIds: string[];
}

/**
 * Spaces of one workspace with their references. The console can only see what it owns: API keys
 * (scoped to Spaces and optionally plugins). Plugin rows live in each plugin's own Postgres schema,
 * so "which plugin data uses this Space" is deliberately not claimed here — only the keys that
 * would let a client act in it, and which plugins those keys can reach.
 */
export async function listSpaces(db: ConsoleDatabase, workspaceId: string): Promise<SpaceSummary[]> {
  const spaces = await db.selectFrom("space").selectAll().where("workspace_id", "=", workspaceId).orderBy("created_at", "asc").orderBy("name", "asc").execute();
  const keys = await db
    .selectFrom("api_key")
    .select(["space_ids_json", "plugin_ids_json", "revoked_at"])
    .where("workspace_id", "=", workspaceId)
    .where("revoked_at", "is", null)
    .execute();
  const keyCounts = new Map<string, number>();
  const pluginIdsBySpace = new Map<string, Set<string>>();
  for (const key of keys) {
    const spaceIds = JSON.parse(key.space_ids_json) as string[];
    if (!spaceIds.length) continue;
    const pluginIds = JSON.parse(key.plugin_ids_json) as string[];
    for (const spaceId of spaceIds) {
      keyCounts.set(spaceId, (keyCounts.get(spaceId) ?? 0) + 1);
      if (pluginIds.length) {
        const set = pluginIdsBySpace.get(spaceId) ?? new Set<string>();
        for (const pluginId of pluginIds) set.add(pluginId);
        pluginIdsBySpace.set(spaceId, set);
      }
    }
  }
  return spaces.map((space) => ({
    id: space.id,
    name: space.name,
    createdAt: space.created_at,
    isDefault: space.id === defaultSpaceId(spaces, workspaceId),
    apiKeyCount: keyCounts.get(space.id) ?? 0,
    pluginIds: [...(pluginIdsBySpace.get(space.id) ?? [])].sort(),
  }));
}

/** The Space created with the workspace: the oldest one. Marked rather than a column so existing rows need no migration. */
function defaultSpaceId(spaces: Array<{ id: string; workspace_id: string; created_at: string }>, workspaceId: string): string | null {
  const sorted = [...spaces].sort((a, b) => a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id));
  return sorted[0]?.id ?? null;
}

export async function createSpace(db: ConsoleDatabase, workspaceId: string, value: unknown) {
  const invalid = spaceNameError(value);
  if (invalid) return { status: 400 as const, body: { error: invalid } };
  const name = (value as string).trim();
  const existing = await db.selectFrom("space").select("id").where("workspace_id", "=", workspaceId).where("name", "=", name).executeTakeFirst();
  if (existing) return { status: 409 as const, body: { error: "A Space with this name already exists" } };
  const space = { id: randomId(), workspace_id: workspaceId, name, created_at: new Date().toISOString() };
  try {
    await db.insertInto("space").values(space).execute();
  } catch (error) {
    // No unique index on (workspace_id, name) — a concurrent create wins, report the conflict rather than 500.
    const race = await db.selectFrom("space").select("id").where("workspace_id", "=", workspaceId).where("name", "=", name).executeTakeFirst();
    if (race) return { status: 409 as const, body: { error: "A Space with this name already exists" } };
    throw error;
  }
  return { status: 201 as const, body: { space: { id: space.id, name: space.name, createdAt: space.created_at } } };
}

export async function renameSpace(db: ConsoleDatabase, workspaceId: string, spaceId: string, value: unknown) {
  const invalid = spaceNameError(value);
  if (invalid) return { status: 400 as const, body: { error: invalid } };
  const name = (value as string).trim();
  const space = await db.selectFrom("space").selectAll().where("id", "=", spaceId).where("workspace_id", "=", workspaceId).executeTakeFirst();
  if (!space) return { status: 404 as const, body: { error: "not_found" } };
  const spaces = await db.selectFrom("space").selectAll().where("workspace_id", "=", workspaceId).execute();
  if (space.id === defaultSpaceId(spaces, workspaceId)) return { status: 409 as const, body: { error: "The default Space cannot be renamed" } };
  const duplicate = spaces.find((candidate) => candidate.id !== space.id && candidate.name === name);
  if (duplicate) return { status: 409 as const, body: { error: "A Space with this name already exists" } };
  await db.updateTable("space").set({ name }).where("id", "=", space.id).execute();
  return { status: 200 as const, body: { space: { id: space.id, name, createdAt: space.created_at } } };
}

/**
 * Deleting a Space leaves rows that reference its id untouched: API keys scoped to it keep working for the
 * remaining Spaces in their scope, and plugin rows tagged with it simply no longer match the filter.
 */
export async function deleteSpace(db: ConsoleDatabase, workspaceId: string, spaceId: string) {
  const spaces = await db.selectFrom("space").selectAll().where("workspace_id", "=", workspaceId).execute();
  const space = spaces.find((candidate) => candidate.id === spaceId);
  if (!space) return { status: 404 as const, body: { error: "not_found" } };
  if (space.id === defaultSpaceId(spaces, workspaceId)) return { status: 409 as const, body: { error: "The default Space cannot be deleted" } };
  await db.deleteFrom("space").where("id", "=", space.id).execute();
  return { status: 200 as const, body: { ok: true } };
}

