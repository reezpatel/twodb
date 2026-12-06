import { ulid } from "ulid";
import { sql, type Kysely } from "kysely";
import type { FastifyInstance, FastifyRequest, FastifyReply } from "fastify";
import type { TwoPinDb } from "./db/schema.js";
import type { ForwardedContext } from "./gateway-context.js";

/**
 * Browser-bookmark sync backend. Design:
 *  - every bookmark/folder row carries a monotonically increasing `rev` (DB trigger), so a client
 *    asks "what changed since rev N" (GET /sync/changes) — no clocks involved;
 *  - deletes never remove rows: they move the item under the workspace's "Deleted" system folder
 *    (`system_kind = 'deleted'`). Items in that subtree are reported to browsers as `deleted` and
 *    never created in them. Purging (permanent delete) only happens from the TwoPin UI;
 *  - writes arrive as an idempotent batch (POST /sync/push) with client-generated ids, so a retried
 *    push after a network failure can't duplicate (creating an existing id is a no-op).
 */

export interface FolderOut {
  id: string;
  parentId: string | null;
  name: string;
  position: number;
  rev: number;
  deleted: boolean;
}
export interface BookmarkOut {
  id: string;
  folderId: string | null;
  url: string;
  title: string | null;
  position: number;
  rev: number;
  deleted: boolean;
}

export type PushOp =
  | { op: "createFolder"; id: string; name: string; parentId: string | null; position?: number }
  | { op: "createBookmark"; id: string; url: string; title?: string | null; folderId: string | null; position?: number }
  | { op: "updateFolder"; id: string; name?: string; parentId?: string | null; position?: number }
  | { op: "updateBookmark"; id: string; url?: string; title?: string | null; folderId?: string | null; position?: number }
  | { op: "deleteFolder"; id: string }
  | { op: "deleteBookmark"; id: string };

const validId = (id: unknown): id is string => typeof id === "string" && /^[A-Za-z0-9_-]{16,64}$/.test(id);

export async function ensureDeletedFolder(db: Kysely<TwoPinDb>, workspaceId: string, userId: string | null): Promise<string> {
  const found = await db
    .selectFrom("bookmark_folder")
    .select("id")
    .where("workspace_id", "=", workspaceId)
    .where("system_kind", "=", "deleted")
    .executeTakeFirst();
  if (found) return found.id;
  const id = ulid();
  await db
    .insertInto("bookmark_folder")
    .values({
      id,
      workspace_id: workspaceId,
      name: "Deleted",
      parent_id: null,
      position: 1e12,
      system_kind: "deleted",
      prev_parent_id: null,
      created_by: userId,
    })
    .execute();
  return id;
}

/** Ids of the Deleted folder and every folder under it. */
async function deletedSubtree(
  db: Kysely<TwoPinDb>,
  workspaceId: string,
  deletedId: string,
  folders?: { id: string; parent_id: string | null }[],
): Promise<Set<string>> {
  const rows = folders ?? (await db.selectFrom("bookmark_folder").select(["id", "parent_id"]).where("workspace_id", "=", workspaceId).execute());
  const kids = new Map<string, string[]>();
  for (const r of rows) if (r.parent_id) kids.set(r.parent_id, [...(kids.get(r.parent_id) ?? []), r.id]);
  const out = new Set<string>([deletedId]);
  const q = [deletedId];
  while (q.length) for (const k of kids.get(q.shift()!) ?? []) if (!out.has(k)) (out.add(k), q.push(k));
  return out;
}

/** Bumps `rev` on a folder's whole subtree so incremental clients learn that descendants moved in/out of Deleted. */
export async function touchSubtree(db: Kysely<TwoPinDb>, workspaceId: string, folderId: string): Promise<void> {
  const rows = await db.selectFrom("bookmark_folder").select(["id", "parent_id"]).where("workspace_id", "=", workspaceId).execute();
  const sub = [...(await deletedSubtree(db, workspaceId, folderId, rows))];
  await db
    .updateTable("bookmark_folder")
    .set({ updated_at: sql`now()` as never })
    .where("workspace_id", "=", workspaceId)
    .where("id", "in", sub)
    .execute();
  await db
    .updateTable("bookmark")
    .set({ updated_at: sql`now()` as never })
    .where("workspace_id", "=", workspaceId)
    .where("folder_id", "in", sub)
    .execute();
}

export async function listChanges(db: Kysely<TwoPinDb>, workspaceId: string, userId: string | null, since: number) {
  const deletedId = await ensureDeletedFolder(db, workspaceId, userId);
  // Read the head first and cap by it: a write landing mid-read gets a higher rev and is picked up next time.
  const head = await sql<{
    rev: string;
  }>`select coalesce(greatest((select max(rev) from bookmark where workspace_id = ${workspaceId}), (select max(rev) from bookmark_folder where workspace_id = ${workspaceId})), 0) as rev`.execute(
    db,
  );
  const headRev = String(head.rows[0]?.rev ?? 0);
  const all = await db.selectFrom("bookmark_folder").select(["id", "parent_id"]).where("workspace_id", "=", workspaceId).execute();
  const dead = await deletedSubtree(db, workspaceId, deletedId, all);
  const fRows = await db
    .selectFrom("bookmark_folder")
    .selectAll()
    .where("workspace_id", "=", workspaceId)
    .where("rev", ">", String(since) as never)
    .where("rev", "<=", headRev as never)
    .orderBy("rev")
    .execute();
  const bRows = await db
    .selectFrom("bookmark")
    .select(["id", "folder_id", "url", "title", "position", "rev"])
    .where("workspace_id", "=", workspaceId)
    .where("rev", ">", String(since) as never)
    .where("rev", "<=", headRev as never)
    .orderBy("rev")
    .execute();
  const folders: FolderOut[] = fRows
    .filter((f) => f.id !== deletedId)
    .map((f) => ({
      id: f.id,
      parentId: f.parent_id === deletedId ? null : f.parent_id,
      name: f.name,
      position: Number(f.position),
      rev: Number(f.rev),
      deleted: dead.has(f.id),
    }));
  const bookmarks: BookmarkOut[] = bRows.map((b) => ({
    id: b.id,
    folderId: b.folder_id,
    url: b.url,
    title: b.title,
    position: Number(b.position),
    rev: Number(b.rev),
    deleted: b.folder_id != null && dead.has(b.folder_id),
  }));
  return { deletedFolderId: deletedId, rev: Number(headRev), full: since === 0, folders, bookmarks };
}

export async function applyPush(db: Kysely<TwoPinDb>, ctx: Pick<ForwardedContext, "workspaceId" | "userId">, ops: PushOp[]) {
  const ws = ctx.workspaceId;
  const deletedId = await ensureDeletedFolder(db, ws, ctx.userId);
  const errors: { index: number; error: string }[] = [];
  const resolve = (id: string | null | undefined) => id ?? null;

  await db.transaction().execute(async (trx) => {
    const folderOk = async (id: string | null) =>
      id == null || !!(await trx.selectFrom("bookmark_folder").select("id").where("workspace_id", "=", ws).where("id", "=", id).executeTakeFirst());
    /** True when `target` is `id` or inside it (cycle guard). */
    const isInside = async (id: string, target: string | null) => {
      const rows = await trx.selectFrom("bookmark_folder").select(["id", "parent_id"]).where("workspace_id", "=", ws).execute();
      const parent = new Map(rows.map((r) => [r.id, r.parent_id]));
      for (let cur = target; cur; cur = parent.get(cur) ?? null) if (cur === id) return true;
      return false;
    };
    let i = -1;
    for (const op of ops) {
      i++;
      try {
        await sql`savepoint s`.execute(trx);
        if (op.op === "createFolder") {
          const parentId = resolve(op.parentId);
          if (!(await folderOk(parentId))) throw new Error("parent folder not found");
          // Client-generated id => idempotent retries: re-sending the same create is a no-op.
          if (!validId(op.id)) throw new Error("invalid id");
          const have = await trx.selectFrom("bookmark_folder").select("workspace_id").where("id", "=", op.id).executeTakeFirst();
          if (have && have.workspace_id !== ws) throw new Error("id in use");
          if (!have)
            await trx
              .insertInto("bookmark_folder")
              .values({
                id: op.id,
                workspace_id: ws,
                name: op.name,
                parent_id: parentId,
                position: op.position ?? 0,
                system_kind: null,
                prev_parent_id: null,
                created_by: ctx.userId,
              })
              .execute();
        } else if (op.op === "createBookmark") {
          const folderId = resolve(op.folderId);
          if (!(await folderOk(folderId))) throw new Error("folder not found");
          if (!validId(op.id)) throw new Error("invalid id");
          const have = await trx.selectFrom("bookmark").select("workspace_id").where("id", "=", op.id).executeTakeFirst();
          if (have && have.workspace_id !== ws) throw new Error("id in use");
          if (!have)
            await trx
              .insertInto("bookmark")
              .values({
                id: op.id,
                workspace_id: ws,
                folder_id: folderId,
                url: op.url,
                title: op.title ?? null,
                description: null,
                favicon: null,
                favicon_content_type: null,
                position: op.position ?? 0,
                prev_folder_id: null,
                created_by: ctx.userId,
              })
              .execute();
        } else if (op.op === "updateFolder") {
          const id = resolve(op.id)!;
          const cur = await trx.selectFrom("bookmark_folder").selectAll().where("workspace_id", "=", ws).where("id", "=", id).executeTakeFirst();
          if (!cur || cur.system_kind) throw new Error("folder not found");
          const dead = await deletedSubtree(trx as never, ws, deletedId);
          const patch: Record<string, unknown> = {};
          if (op.name !== undefined) patch.name = op.name;
          if (op.position !== undefined) patch.position = op.position;
          // Never "undelete" via a browser edit — restoring is a TwoPin UI action.
          if (op.parentId !== undefined && !dead.has(id)) {
            const parentId = resolve(op.parentId);
            if (!(await folderOk(parentId))) throw new Error("parent folder not found");
            if (parentId && (await isInside(id, parentId))) throw new Error("cycle");
            patch.parent_id = parentId;
          }
          if (Object.keys(patch).length) await trx.updateTable("bookmark_folder").set(patch).where("id", "=", id).execute();
        } else if (op.op === "updateBookmark") {
          const id = resolve(op.id)!;
          const cur = await trx.selectFrom("bookmark").selectAll().where("workspace_id", "=", ws).where("id", "=", id).executeTakeFirst();
          if (!cur) throw new Error("bookmark not found");
          const dead = await deletedSubtree(trx as never, ws, deletedId);
          const isDead = cur.folder_id != null && dead.has(cur.folder_id);
          const patch: Record<string, unknown> = {};
          if (op.url !== undefined) patch.url = op.url;
          if (op.title !== undefined) patch.title = op.title;
          if (op.position !== undefined) patch.position = op.position;
          if (op.folderId !== undefined && !isDead) {
            const folderId = resolve(op.folderId);
            if (!(await folderOk(folderId))) throw new Error("folder not found");
            patch.folder_id = folderId;
          }
          if (Object.keys(patch).length) await trx.updateTable("bookmark").set(patch).where("id", "=", id).execute();
        } else if (op.op === "deleteFolder") {
          const id = resolve(op.id)!;
          const cur = await trx.selectFrom("bookmark_folder").selectAll().where("workspace_id", "=", ws).where("id", "=", id).executeTakeFirst();
          if (cur && !cur.system_kind) {
            const dead = await deletedSubtree(trx as never, ws, deletedId);
            if (!dead.has(id))
              await trx.updateTable("bookmark_folder").set({ prev_parent_id: cur.parent_id, parent_id: deletedId }).where("id", "=", id).execute();
            if (!dead.has(id)) await touchSubtree(trx as never, ws, id);
          }
        } else if (op.op === "deleteBookmark") {
          const id = resolve(op.id)!;
          const cur = await trx.selectFrom("bookmark").selectAll().where("workspace_id", "=", ws).where("id", "=", id).executeTakeFirst();
          if (cur) {
            const dead = await deletedSubtree(trx as never, ws, deletedId);
            if (!(cur.folder_id && dead.has(cur.folder_id)))
              await trx.updateTable("bookmark").set({ prev_folder_id: cur.folder_id, folder_id: deletedId }).where("id", "=", id).execute();
          }
        }
        await sql`release savepoint s`.execute(trx);
      } catch (err) {
        await sql`rollback to savepoint s`.execute(trx);
        errors.push({ index: i, error: (err as Error).message });
      }
    }
  });
  return { errors };
}

/** Restore from Deleted: back to the remembered parent if it still lives outside Deleted, else top level. */
export async function restoreItems(
  db: Kysely<TwoPinDb>,
  ctx: Pick<ForwardedContext, "workspaceId" | "userId">,
  input: { bookmarkIds?: string[]; folderIds?: string[] },
) {
  const ws = ctx.workspaceId;
  const deletedId = await ensureDeletedFolder(db, ws, ctx.userId);
  let restored = 0;
  await db.transaction().execute(async (trx) => {
    const dead = await deletedSubtree(trx as never, ws, deletedId);
    const liveTarget = async (id: string | null) => {
      if (!id || dead.has(id)) return null;
      return (await trx.selectFrom("bookmark_folder").select("id").where("workspace_id", "=", ws).where("id", "=", id).executeTakeFirst())?.id ?? null;
    };
    for (const id of input.folderIds ?? []) {
      const f = await trx
        .selectFrom("bookmark_folder")
        .selectAll()
        .where("workspace_id", "=", ws)
        .where("id", "=", id)
        .where("parent_id", "=", deletedId)
        .executeTakeFirst();
      if (!f) continue;
      await trx
        .updateTable("bookmark_folder")
        .set({ parent_id: await liveTarget(f.prev_parent_id), prev_parent_id: null })
        .where("id", "=", id)
        .execute();
      await touchSubtree(trx as never, ws, id);
      restored++;
    }
    for (const id of input.bookmarkIds ?? []) {
      const b = await trx
        .selectFrom("bookmark")
        .selectAll()
        .where("workspace_id", "=", ws)
        .where("id", "=", id)
        .where("folder_id", "in", [...dead])
        .executeTakeFirst();
      if (!b) continue;
      await trx
        .updateTable("bookmark")
        .set({ folder_id: await liveTarget(b.prev_folder_id), prev_folder_id: null })
        .where("id", "=", id)
        .execute();
      restored++;
    }
  });
  return { restored };
}

/** Permanently removes items that are inside Deleted. No ids → empties the whole Deleted folder. */
export async function purgeDeleted(
  db: Kysely<TwoPinDb>,
  ctx: Pick<ForwardedContext, "workspaceId" | "userId">,
  input: { bookmarkIds?: string[]; folderIds?: string[] },
) {
  const ws = ctx.workspaceId;
  const deletedId = await ensureDeletedFolder(db, ws, ctx.userId);
  const dead = await deletedSubtree(db, ws, deletedId);
  const all = !input.bookmarkIds && !input.folderIds;
  let purged = 0;
  await db.transaction().execute(async (trx) => {
    const fids = all ? [...dead].filter((x) => x !== deletedId) : (input.folderIds ?? []).filter((x) => dead.has(x) && x !== deletedId);
    const bq = trx.deleteFrom("bookmark").where("workspace_id", "=", ws);
    if (all) purged += Number((await bq.where("folder_id", "in", [...dead]).executeTakeFirst()).numDeletedRows);
    else if (input.bookmarkIds?.length)
      purged += Number(
        (
          await bq
            .where("id", "in", input.bookmarkIds)
            .where("folder_id", "in", [...dead])
            .executeTakeFirst()
        ).numDeletedRows,
      );
    if (fids.length)
      purged += Number((await trx.deleteFrom("bookmark_folder").where("workspace_id", "=", ws).where("id", "in", fids).executeTakeFirst()).numDeletedRows);
  });
  return { purged };
}

export function registerSyncRoutes(app: FastifyInstance, db: Kysely<TwoPinDb>, auth: (req: FastifyRequest, reply: FastifyReply) => ForwardedContext | null) {
  app.get("/sync/changes", async (req, reply) => {
    const ctx = auth(req, reply);
    if (!ctx) return;
    const since = Math.max(0, Number((req.query as { since?: string }).since) || 0);
    return listChanges(db, ctx.workspaceId, ctx.userId, since);
  });

  app.post("/sync/push", async (req, reply) => {
    const ctx = auth(req, reply);
    if (!ctx) return;
    const ops = (req.body as { ops?: PushOp[] })?.ops;
    if (!Array.isArray(ops)) return reply.code(400).send({ error: "ops[] is required" });
    return applyPush(db, ctx, ops);
  });

  app.post("/sync/deleted/restore", async (req, reply) => {
    const ctx = auth(req, reply);
    if (!ctx) return;
    return restoreItems(db, ctx, (req.body ?? {}) as { bookmarkIds?: string[]; folderIds?: string[] });
  });

  /** Body `{bookmarkIds?, folderIds?}` purges those; empty body empties the whole Deleted folder. */
  app.post("/sync/deleted/purge", async (req, reply) => {
    const ctx = auth(req, reply);
    if (!ctx) return;
    return purgeDeleted(db, ctx, (req.body ?? {}) as { bookmarkIds?: string[]; folderIds?: string[] });
  });
}
