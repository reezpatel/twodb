import { Cause, Effect } from "effect";
import { ulid } from "ulid";
import type { SqlError } from "@effect/sql/SqlError";
import type { PushOp, SyncChanges } from "./domain.js";
import { inList } from "./domain/fragment.js";
import type { Scope } from "./scope.js";
import type { Db } from "./repository.js";

/**
 * Browser-bookmark sync backend (ported from apps/twopin/src/sync.ts, Effect-shaped). Design:
 *  - every bookmark/folder row carries a monotonically increasing `rev` (DB trigger), so a client
 *    asks "what changed since rev N" (sync.changes) — no clocks involved;
 *  - deletes never remove rows: they move the item under the workspace's "Deleted" system folder
 *    (`system_kind = 'deleted'`). Items in that subtree are reported to browsers as `deleted` and
 *    never created in them. Purging (permanent delete) only happens from the Inkeep UI;
 *  - writes arrive as an idempotent batch (sync.push) with client-generated ids, so a retried
 *    push after a network failure can't duplicate (creating an existing id is a no-op).
 *
 * Push operations run in one transaction with per-op SAVEPOINTs, so one bad op never fails the
 * batch: each op's failure is collected as `{index, error}`.
 */

const validId = (id: string) => /^[A-Za-z0-9_-]{16,64}$/.test(id);

// --- Deleted system folder ------------------------------------------------------

/** Id of the per-workspace "Deleted" system folder, creating it lazily when missing. */
export const ensureDeletedFolder = (sql: Db, scope: Scope): Effect.Effect<string, SqlError> =>
  Effect.gen(function* () {
    const found = yield* sql<{ id: string }>`
      select id from bookmark_folder where workspace_id = ${scope.workspaceId} and system_kind = 'deleted' limit 1`;
    if (found[0]) return found[0].id;
    const id = ulid();
    yield* sql`
      insert into bookmark_folder (id, workspace_id, name, parent_id, position, system_kind, prev_parent_id, created_by)
      values (${id}, ${scope.workspaceId}, 'Deleted', null, 1e12, 'deleted', null, ${scope.actor})
      on conflict (id) do nothing`;
    return id;
  });

/** Ids of the Deleted folder and every folder under it (computed in the DB, one round trip). */
const deletedSubtree = (sql: Db, workspaceId: string, deletedId: string): Effect.Effect<Set<string>, SqlError> =>
  Effect.map(
    sql<{ id: string }>`
      with recursive tree as (
        select id, parent_id from bookmark_folder where workspace_id = ${workspaceId} and id = ${deletedId}
        union all
        select f.id, f.parent_id from bookmark_folder f join tree t on f.parent_id = t.id where f.workspace_id = ${workspaceId}
      )
      select id from tree`,
    (rows) => new Set(rows.map((r) => r.id)),
  );

/** Bumps the subtree's revs (folders only) so browsers see a moved-in folder as changed. */
export const touchSubtree = (sql: Db, workspaceId: string, rootId: string): Effect.Effect<void, SqlError> =>
  Effect.as(
    sql`
      with recursive tree as (
        select id, parent_id from bookmark_folder where workspace_id = ${workspaceId} and id = ${rootId}
        union all
        select f.id, f.parent_id from bookmark_folder f join tree t on f.parent_id = t.id where f.workspace_id = ${workspaceId}
      )
      update bookmark_folder f set updated_at = now(), rev = nextval('inkeep_sync_rev_seq')
      from tree where f.id = tree.id`,
    undefined,
  );

// --- change feed ------------------------------------------------------------------

/** Current server revision for snapshots and change-feed clients. */
export const syncRevision = (sql: Db): Effect.Effect<number, SqlError> =>
  Effect.map(sql<{ rev: number | null }>`select last_value::bigint as rev from inkeep_sync_rev_seq`, (rows) => Number(rows[0]?.rev ?? 0));

/** Everything with `rev > since` for this workspace; items inside Deleted report `deleted: true`. */
export const listChanges = (sql: Db, scope: Scope, since: number): Effect.Effect<SyncChanges, SqlError> =>
  Effect.gen(function* () {
    const deletedId = yield* ensureDeletedFolder(sql, scope);
    const dead = yield* deletedSubtree(sql, scope.workspaceId, deletedId);
    const headRev = yield* sql<{ rev: number | null }>`select last_value::bigint as rev from inkeep_sync_rev_seq`;
    const fRows = yield* sql<{ id: string; parent_id: string | null; name: string; position: number; rev: number }>`
      select id, parent_id, name, position, rev from bookmark_folder
      where workspace_id = ${scope.workspaceId} and rev > ${since} order by rev`;
    const bRows = yield* sql<{ id: string; folder_id: string | null; url: string; title: string | null; position: number; rev: number }>`
      select id, folder_id, url, title, position, rev from bookmark
      where workspace_id = ${scope.workspaceId} and rev > ${since} order by rev`;
    const folders = fRows
      .filter((f) => f.id !== deletedId)
      .map((f) => ({
        id: f.id,
        // items directly under Deleted report root (browsers never see the system folder itself)
        parentId: f.parent_id === deletedId ? null : f.parent_id,
        name: f.name,
        position: Number(f.position),
        rev: Number(f.rev),
        deleted: dead.has(f.id),
      }));
    const bookmarks = bRows.map((b) => ({
      id: b.id,
      folderId: b.folder_id,
      url: b.url,
      title: b.title,
      position: Number(b.position),
      rev: Number(b.rev),
      deleted: b.folder_id != null && dead.has(b.folder_id),
    }));
    return { deletedFolderId: deletedId, rev: Number(headRev[0]?.rev ?? 0), full: since === 0, folders, bookmarks };
  });

// --- idempotent push ----------------------------------------------------------------

interface FolderLite {
  id: string;
  parent_id: string | null;
}

/** Applies one idempotent push op inside the caller's transaction + savepoint. `dead` is the Deleted subtree. */
const applyOp = (
  trx: Db,
  scope: Scope,
  deletedId: string,
  dead: Set<string>,
  op: PushOp,
): Effect.Effect<void, SqlError | Error> =>
  Effect.gen(function* () {
    const ws = scope.workspaceId;
    const folderExists = (id: string | null) =>
      id == null
        ? Effect.succeed(true)
        : Effect.map(trx<{ id: string }>`select id from bookmark_folder where workspace_id = ${ws} and id = ${id} limit 1`, (rows) => rows.length > 0);

    if (op.op === "createFolder") {
      const parentId = op.parentId ?? null;
      if (!(yield* folderExists(parentId))) throw new Error("parent folder not found");
      if (!validId(op.id)) throw new Error("invalid id");
      const have = yield* trx<{ workspace_id: string }>`select workspace_id from bookmark_folder where id = ${op.id} limit 1`;
      if (have[0] && have[0].workspace_id !== ws) throw new Error("id in use");
      if (!have[0])
        yield* trx`
          insert into bookmark_folder (id, workspace_id, name, parent_id, position, system_kind, prev_parent_id, created_by)
          values (${op.id}, ${ws}, ${op.name}, ${parentId}, ${op.position ?? 0}, null, null, ${scope.actor})
          on conflict (id) do nothing`;
    } else if (op.op === "createBookmark") {
      const folderId = op.folderId ?? null;
      if (!(yield* folderExists(folderId))) throw new Error("folder not found");
      if (!validId(op.id)) throw new Error("invalid id");
      const have = yield* trx<{ workspace_id: string }>`select workspace_id from bookmark where id = ${op.id} limit 1`;
      if (have[0] && have[0].workspace_id !== ws) throw new Error("id in use");
      if (!have[0])
        yield* trx`
          insert into bookmark (id, workspace_id, folder_id, url, title, position, created_by)
          values (${op.id}, ${ws}, ${folderId}, ${op.url}, ${op.title ?? null}, ${op.position ?? 0}, ${scope.actor})
          on conflict (id) do nothing`;
    } else if (op.op === "updateFolder") {
      const cur = yield* trx<{ id: string; system_kind: string | null; parent_id: string | null }>`
        select id, system_kind, parent_id from bookmark_folder where workspace_id = ${ws} and id = ${op.id} limit 1`;
      if (!cur[0] || cur[0].system_kind) throw new Error("folder not found");
      if (op.name !== undefined || op.position !== undefined)
        yield* trx`
          update bookmark_folder set
            name = coalesce(${op.name ?? null}, name),
            position = coalesce(${op.position ?? null}, position)
          where workspace_id = ${ws} and id = ${op.id}`;
      // Never "undelete" via a browser edit — restoring is an Inkeep UI action.
      if (op.parentId !== undefined && !dead.has(op.id)) {
        const parentId = op.parentId ?? null;
        if (!(yield* folderExists(parentId))) throw new Error("parent folder not found");
        if (parentId && parentId !== op.id) {
          const rows = yield* trx<FolderLite>`select id, parent_id from bookmark_folder where workspace_id = ${ws}`;
          const parent = new Map(rows.map((r) => [r.id, r.parent_id]));
          for (let curId: string | null = parentId; curId; curId = parent.get(curId) ?? null) {
            if (curId === op.id) throw new Error("cycle");
          }
        } else if (parentId === op.id) {
          throw new Error("cycle");
        }
        yield* trx`update bookmark_folder set parent_id = ${parentId} where workspace_id = ${ws} and id = ${op.id}`;
      }
    } else if (op.op === "updateBookmark") {
      const cur = yield* trx<{ id: string; folder_id: string | null }>`
        select id, folder_id from bookmark where workspace_id = ${ws} and id = ${op.id} limit 1`;
      if (!cur[0]) throw new Error("bookmark not found");
      const isDead = cur[0].folder_id != null && dead.has(cur[0].folder_id);
      if (op.url !== undefined || op.title !== undefined || op.position !== undefined)
        yield* trx`
          update bookmark set
            url = coalesce(${op.url ?? null}, url),
            title = coalesce(${op.title === undefined ? null : op.title}, title),
            position = coalesce(${op.position ?? null}, position)
          where workspace_id = ${ws} and id = ${op.id}`;
      if (op.folderId !== undefined && !isDead) {
        const folderId = op.folderId ?? null;
        if (!(yield* folderExists(folderId))) throw new Error("folder not found");
        yield* trx`update bookmark set folder_id = ${folderId} where workspace_id = ${ws} and id = ${op.id}`;
      }
    } else if (op.op === "deleteFolder") {
      const cur = yield* trx<{ id: string; system_kind: string | null; parent_id: string | null }>`
        select id, system_kind, parent_id from bookmark_folder where workspace_id = ${ws} and id = ${op.id} limit 1`;
      if (cur[0] && !cur[0].system_kind) {
        if (!dead.has(op.id)) {
          yield* trx`
            update bookmark_folder set prev_parent_id = ${cur[0].parent_id}, parent_id = ${deletedId}
            where workspace_id = ${ws} and id = ${op.id}`;
          yield* touchSubtree(trx, ws, op.id);
        }
      }
    } else if (op.op === "deleteBookmark") {
      const cur = yield* trx<{ id: string; folder_id: string | null }>`
        select id, folder_id from bookmark where workspace_id = ${ws} and id = ${op.id} limit 1`;
      if (cur[0]) {
        if (!(cur[0].folder_id && dead.has(cur[0].folder_id))) {
          yield* trx`
            update bookmark set prev_folder_id = ${cur[0].folder_id}, folder_id = ${deletedId}
            where workspace_id = ${ws} and id = ${op.id}`;
        }
      }
    }
  });

/** Applies a batch of client ops idempotently; per-op failures are returned, never thrown.
 * The whole batch runs in one transaction (one pooled connection — savepoints would not survive
 * across connections), with a per-op SAVEPOINT so a failed op rolls back only itself. */
export const applyPush = (sql: Db, scope: Scope, ops: PushOp[]): Effect.Effect<{ errors: { index: number; error: string }[] }, SqlError> =>
  Effect.map(
    sql.withTransaction(
      Effect.gen(function* () {
        const deletedId = yield* ensureDeletedFolder(sql, scope);
        const dead = yield* deletedSubtree(sql, scope.workspaceId, deletedId);
        const errors: { index: number; error: string }[] = [];
        for (let i = 0; i < ops.length; i++) {
          yield* sql`savepoint inkeep_op`;
          const exit = yield* applyOp(sql, scope, deletedId, dead, ops[i]).pipe(Effect.exit);
          if (exit._tag === "Failure") {
            yield* sql`rollback to savepoint inkeep_op`;
            const failure = Cause.squash(exit.cause);
            errors.push({ index: i, error: failure instanceof Error ? failure.message : String(failure) });
          } else {
            yield* sql`release savepoint inkeep_op`;
          }
        }
        return { errors };
      }),
    ),
    (result) => result,
  );

// --- restore / purge ------------------------------------------------------------------

/** Where a restored item goes: the remembered parent if it still lives outside Deleted, else top level. */
const liveTarget = (dead: Set<string>, id: string | null): string | null => (id && !dead.has(id) ? id : null);

/** Restore items from Deleted back to where they came from. */
export const restoreItems = (
  sql: Db,
  scope: Scope,
  input: { bookmarkIds?: string[]; folderIds?: string[] },
): Effect.Effect<{ restored: number }, SqlError> =>
  Effect.gen(function* () {
    const deletedId = yield* ensureDeletedFolder(sql, scope);
    const dead = yield* deletedSubtree(sql, scope.workspaceId, deletedId);
    let restored = 0;

    for (const id of input.bookmarkIds ?? []) {
      const cur = yield* sql<{ prev_folder_id: string | null; folder_id: string | null }>`
        select prev_folder_id, folder_id from bookmark where workspace_id = ${scope.workspaceId} and id = ${id} limit 1`;
      if (!cur[0] || cur[0].folder_id == null || !dead.has(cur[0].folder_id)) continue;
      yield* sql`update bookmark set folder_id = ${liveTarget(dead, cur[0].prev_folder_id)} where workspace_id = ${scope.workspaceId} and id = ${id}`;
      restored++;
    }
    for (const id of input.folderIds ?? []) {
      const cur = yield* sql<{ prev_parent_id: string | null; parent_id: string | null; system_kind: string | null }>`
        select prev_parent_id, parent_id, system_kind from bookmark_folder where workspace_id = ${scope.workspaceId} and id = ${id} limit 1`;
      if (!cur[0] || cur[0].system_kind || cur[0].parent_id == null || !dead.has(cur[0].parent_id)) continue;
      // restoring a folder revives its whole subtree
      const subtree = yield* sql<{ id: string }>`
        with recursive tree as (
          select id, parent_id from bookmark_folder where workspace_id = ${scope.workspaceId} and id = ${id}
          union all
          select f.id, f.parent_id from bookmark_folder f join tree t on f.parent_id = t.id where f.workspace_id = ${scope.workspaceId}
        )
        select id from tree`;
      const deadInside = new Set(subtree.map((r) => r.id).filter((sid) => sid !== id && dead.has(sid)));
      // items nested under another deleted folder get restored with it, not with this one
      const target = liveTarget(dead, cur[0].prev_parent_id);
      yield* sql`update bookmark_folder set parent_id = ${target}, prev_parent_id = null where workspace_id = ${scope.workspaceId} and id = ${id}`;
      for (const sid of deadInside) {
        const child = yield* sql<{ prev_parent_id: string | null; parent_id: string | null }>`
          select prev_parent_id, parent_id from bookmark_folder where workspace_id = ${scope.workspaceId} and id = ${sid} limit 1`;
        if (child[0]?.parent_id) yield* sql`update bookmark_folder set parent_id = ${id} where workspace_id = ${scope.workspaceId} and id = ${sid}`;
      }
      yield* touchSubtree(sql, scope.workspaceId, id);
      restored++;
    }
    return { restored };
  });

/** Permanently purges items inside Deleted. No ids → empties the whole Deleted folder. */
export const purgeDeleted = (
  sql: Db,
  scope: Scope,
  input: { bookmarkIds?: string[]; folderIds?: string[] },
): Effect.Effect<{ purged: number }, SqlError> =>
  Effect.gen(function* () {
    const deletedId = yield* ensureDeletedFolder(sql, scope);
    const dead = yield* deletedSubtree(sql, scope.workspaceId, deletedId);
    let purged = 0;

    const bookmarkIds = input.bookmarkIds ?? [];
    if (bookmarkIds.length) {
      const rows = yield* sql<{ id: string; folder_id: string | null }>`
        select id, folder_id from bookmark where workspace_id = ${scope.workspaceId} and id in ${inList(bookmarkIds)}`;
      const removable = rows.filter((r) => r.folder_id != null && dead.has(r.folder_id)).map((r) => r.id);
      if (removable.length) {
        yield* sql`delete from bookmark where workspace_id = ${scope.workspaceId} and id in ${inList(removable)}`;
        purged += removable.length;
      }
    }
    const folderIds = input.folderIds ?? [];
    if (folderIds.length) {
      const rows = yield* sql<{ id: string; parent_id: string | null; system_kind: string | null }>`
        select id, parent_id, system_kind from bookmark_folder where workspace_id = ${scope.workspaceId} and id in ${inList(folderIds)}`;
      const removable = rows.filter((r) => r.system_kind !== "deleted" && r.parent_id != null && dead.has(r.parent_id)).map((r) => r.id);
      if (removable.length) {
        yield* sql`delete from bookmark_folder where workspace_id = ${scope.workspaceId} and id in ${inList(removable)}`;
        purged += removable.length;
      }
    }
    // empty-body call = empty the whole Deleted folder. Bookmarks must go before
    // folders: otherwise only the folders disappear and their bookmarks remain.
    if (!input.bookmarkIds?.length && !input.folderIds?.length) {
      const deadBookmarks = yield* sql<{ id: string }>`select id from bookmark where workspace_id = ${scope.workspaceId} and folder_id in ${inList([...dead])}`;
      if (deadBookmarks.length) {
        yield* sql`delete from bookmark where workspace_id = ${scope.workspaceId} and id in ${inList(deadBookmarks.map((row) => row.id))}`;
        purged += deadBookmarks.length;
      }
      const deadFolders = [...dead].filter((id) => id !== deletedId);
      if (deadFolders.length) {
        yield* sql`delete from bookmark_folder where workspace_id = ${scope.workspaceId} and id in ${inList(deadFolders)}`;
        purged += deadFolders.length;
      }
    }
    return { purged };
  });

