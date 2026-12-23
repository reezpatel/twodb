import type { ConsoleDatabase } from "../db/schema.js";
import { randomId } from "../crypto.js";

/** Local-only, transactional test identity. Production uses the passkey bootstrap flow. */
export async function seedLocalIdentity(db: ConsoleDatabase) {
  return db.transaction().execute(async (trx) => {
    const existing = await trx.selectFrom("console_user").select("id").executeTakeFirst();
    const userId = existing?.id ?? randomId();
    const now = new Date().toISOString();
    if (!existing) await trx.insertInto("console_user").values({ id: userId, name: "Local Demo User", is_superadmin: 1, created_at: now }).execute();
    const authUser = await (trx as any).selectFrom("user").select("id").where("id", "=", userId).executeTakeFirst();
    if (!authUser)
      await (trx as any)
        .insertInto("user")
        .values({ id: userId, name: "Local Demo User", email: "demo@localhost", emailVerified: 1, image: null, createdAt: now, updatedAt: now })
        .execute();
    let membership = await trx.selectFrom("workspace_member").select("workspace_id").where("user_id", "=", userId).executeTakeFirst();
    if (!membership) {
      const workspaceId = randomId();
      await trx.insertInto("workspace").values({ id: workspaceId, name: "Default", created_at: now }).execute();
      await trx.insertInto("workspace_member").values({ workspace_id: workspaceId, user_id: userId, role: "owner", created_at: now }).execute();
      membership = { workspace_id: workspaceId };
    }
    const space = await trx.selectFrom("space").select("id").where("workspace_id", "=", membership.workspace_id).executeTakeFirst();
    if (!space) await trx.insertInto("space").values({ id: randomId(), workspace_id: membership.workspace_id, name: "default", created_at: now }).execute();
    return { userId, workspaceId: membership.workspace_id };
  });
}
