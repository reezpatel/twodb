import type { ConsoleDatabase } from "../db/schema.js";
import { randomId } from "../crypto.js";

export const MAX_WORKSPACE_NAME_LENGTH = 80;

export function workspaceNameError(value: unknown): string | null {
  if (typeof value !== "string") return "Workspace name is required";
  const name = value.trim();
  if (!name) return "Workspace name is required";
  if (name.length > MAX_WORKSPACE_NAME_LENGTH) return `Workspace name must be ${MAX_WORKSPACE_NAME_LENGTH} characters or fewer`;
  if (/\p{Cc}/u.test(name)) return "Workspace name cannot contain control characters";
  return null;
}

export async function listUserWorkspaces(db: ConsoleDatabase, userId: string) {
  const memberships = await db
    .selectFrom("workspace_member")
    .innerJoin("workspace", "workspace.id", "workspace_member.workspace_id")
    .select(["workspace.id as workspace_id", "workspace.name", "workspace_member.role", "workspace.created_at"])
    .where("workspace_member.user_id", "=", userId)
    .orderBy("workspace.created_at", "asc")
    .orderBy("workspace.id", "asc")
    .execute();
  return memberships.map(({ workspace_id, name, role }) => ({ workspace_id, name, role }));
}

export async function createWorkspace(db: ConsoleDatabase, userId: string, value: unknown) {
  const invalid = workspaceNameError(value);
  if (invalid) return { status: 400 as const, body: { error: invalid } };
  const name = (value as string).trim();
  const existing = await db
    .selectFrom("workspace_member")
    .innerJoin("workspace", "workspace.id", "workspace_member.workspace_id")
    .select("workspace.id")
    .where("workspace_member.user_id", "=", userId)
    .where("workspace.name", "=", name)
    .executeTakeFirst();
  if (existing) return { status: 409 as const, body: { error: "You already have a workspace with this name" } };

  const workspace = { workspace_id: randomId(), name, role: "owner" as const };
  try {
    await db.transaction().execute(async (trx) => {
      const duplicate = await trx
        .selectFrom("workspace_member")
        .innerJoin("workspace", "workspace.id", "workspace_member.workspace_id")
        .select("workspace.id")
        .where("workspace_member.user_id", "=", userId)
        .where("workspace.name", "=", name)
        .executeTakeFirst();
      if (duplicate) throw new WorkspaceNameConflict();
      const timestamp = new Date().toISOString();
      await trx.insertInto("workspace").values({ id: workspace.workspace_id, name, created_at: timestamp }).execute();
      await trx.insertInto("space").values({ id: randomId(), workspace_id: workspace.workspace_id, name: "default", created_at: timestamp }).execute();
      await trx
        .insertInto("workspace_member")
        .values({ workspace_id: workspace.workspace_id, user_id: userId, role: "owner", created_at: timestamp })
        .execute();
    });
  } catch (error) {
    if (error instanceof WorkspaceNameConflict) return { status: 409 as const, body: { error: "You already have a workspace with this name" } };
    throw error;
  }
  return { status: 201 as const, body: { workspace } };
}

class WorkspaceNameConflict extends Error {}
