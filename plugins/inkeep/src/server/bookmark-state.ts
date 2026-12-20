import { Effect } from "effect";
import { PluginDatabase } from "@twodb/plugin-sdk/server";
import * as D from "./domain.js";
import * as repo from "./repository.js";
import { ensureDeletedFolder, syncRevision } from "./sync.js";
import { scope } from "./scope.js";
import { safe } from "./errors.js";
import { withBookmarkAssetUrls } from "./asset-urls.js";

/** One authoritative mobile snapshot: all folders/bookmarks and recursive subtree counts. */
export const bookmarkStateHandler = () =>
  safe(
    Effect.gen(function* () {
      const [sql, sc] = yield* Effect.all([PluginDatabase, scope]);
      const deletedFolderId = yield* ensureDeletedFolder(sql, sc);
      const [rows, bookmarkRows, rev] = yield* Effect.all([
        sql<repo.BookmarkFolderRow & { bookmark_count: number; folder_count: number }>`
          with recursive descendants as (
            select f.id as root_id, f.id as folder_id
            from bookmark_folder f where f.workspace_id = ${sc.workspaceId}
            union all
            select d.root_id, child.id
            from descendants d
            join bookmark_folder child on child.parent_id = d.folder_id and child.workspace_id = ${sc.workspaceId}
          ), counts as (
            select d.root_id,
              (select count(*)::int from bookmark b where b.workspace_id = ${sc.workspaceId} and b.folder_id in (select folder_id from descendants x where x.root_id = d.root_id)) as bookmark_count,
              (count(*) filter (where d.folder_id <> d.root_id))::int as folder_count
            from descendants d group by d.root_id
          )
          select f.*, coalesce(c.bookmark_count, 0) as bookmark_count, coalesce(c.folder_count, 0) as folder_count
          from bookmark_folder f left join counts c on c.root_id = f.id
          where f.workspace_id = ${sc.workspaceId}
          order by f.position asc, f.created_at asc`,
        repo.listBookmarkRows(sql, sc),
        syncRevision(sql),
      ]);
      const deleted = deletedFolderIds(rows, deletedFolderId);
      return snapshotFromRows(rows, bookmarkRows, deletedFolderId, deleted, rev);
    }),
  );

export function snapshotFromRows(
  rows: readonly (repo.BookmarkFolderRow & { bookmark_count: number; folder_count: number })[],
  bookmarkRows: readonly repo.BookmarkRow[],
  deletedFolderId: string,
  deleted: Set<string>,
  rev: number,
) {
  const folders: D.BookmarkStateFolder[] = rows.map((row) => ({
    ...repo.toFolderDto({ ...row, bookmark_count: row.bookmark_count }),
    folderCount: Number(row.folder_count),
    rev: Number(row.rev),
    deleted: deleted.has(row.id),
  }));
  const bookmarks: D.BookmarkStateBookmark[] = bookmarkRows.map((row) => ({
    ...repo.toBookmarkDto(row),
    position: Number(row.position),
    rev: Number(row.rev),
    deleted: row.folder_id != null && deleted.has(row.folder_id),
  }));
  return { rev, deletedFolderId, folders, bookmarks };
}

export function deletedFolderIds(rows: readonly Pick<repo.BookmarkFolderRow, "id" | "parent_id">[], deletedFolderId: string): Set<string> {
  const deleted = new Set<string>();
  const visit = (id: string) => {
    if (deleted.has(id)) return;
    deleted.add(id);
    for (const row of rows) if (row.parent_id === id) visit(row.id);
  };
  visit(deletedFolderId);
  return deleted;
}
