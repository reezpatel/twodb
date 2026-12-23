import { Effect } from "effect";
import type { RecordRef, SearchHit, TrashItem } from "../shared/model.js";
import { badRequest } from "./errors.js";
import type { Scope } from "./scope.js";
import { frag, raw, inList } from "./domain/fragment.js";
import { dropColumn, dropDynamicTable, ensureRow } from "./domain/dynamic-table.js";
import { defaultDatabaseId, getRecord, now, requireRecord, toRef, type Db, type DatabaseRecordRow } from "./repository.js";

/** Live subtree (pages + databases, incl. database rows) rooted at `id`. One recursive CTE. */
const subtree = (sql: Db, id: string, deleted: boolean) =>
  sql<{ id: string; kind: string }>`
    with recursive t as (
      select id, kind from database_record where id = ${id}::uuid
      union all
      select c.id, c.kind from database_record c join t on c.parent_id = t.id
      where c.kind in ('page','database') and (c.deleted_at is ${deleted ? raw("not null") : raw("null")})
    ) select id, kind from t`;

export const trashRecord = (sql: Db, scope: Scope, id: string) =>
  Effect.gen(function* () {
    const rec = yield* requireRecord(sql, scope, id);
    if (rec.kind === "field") return yield* badRequest("use_fields_api");
    if (rec.kind === "database" && (rec.config as { isDefault?: boolean }).isDefault) return yield* badRequest("default_database_fixed");
    const t = now();
    yield* sql`with recursive t as (
        select id from database_record where id = ${id}::uuid
        union all
        select c.id from database_record c join t on c.parent_id = t.id where c.kind in ('page','database') and c.deleted_at is null
      ), upd as (
        update database_record set deleted_at = ${t}, trash_root_id = ${id}::uuid, updated_by = ${scope.actor}
        where id in (select id from t) and deleted_at is null
        returning id
      )
      select 1 from upd`;
  });

export const restoreRecord = (sql: Db, scope: Scope, id: string) =>
  Effect.gen(function* () {
    const rec = yield* requireRecord(sql, scope, id, { includeDeleted: true });
    if (!rec.deleted_at || rec.trash_root_id !== id) return yield* badRequest("not_in_trash");
    yield* sql.withTransaction(
      Effect.gen(function* () {
        yield* sql`update database_record set deleted_at = null, trash_root_id = null where trash_root_id = ${id}::uuid`;
        // The parent may have been trashed/deleted meanwhile: fall back to the root.
        const parent = rec.parent_id ? yield* getRecord(sql, scope, rec.parent_id) : null;
        if (rec.parent_id && !parent) {
          const set: Record<string, unknown> = { parent_id: null };
          if (rec.kind === "page") {
            const home = yield* defaultDatabaseId(sql, scope, rec.space_id);
            if (home !== rec.database_id) {
              set.database_id = home;
              yield* ensureRow(sql, home, rec.id);
            }
          }
          yield* sql`update database_record set ${sql.update(set)} where id = ${id}::uuid`;
        }
      }),
    );
  });

export const deletePermanently = (sql: Db, scope: Scope, id: string) =>
  Effect.gen(function* () {
    const rec = yield* requireRecord(sql, scope, id, { includeDeleted: true });
    if (!rec.deleted_at) return yield* badRequest("trash_first");
    const nodes = yield* subtree(sql, id, true);
    const dbIds = nodes.filter((n) => n.kind === "database").map((n) => n.id);
    yield* sql.withTransaction(
      Effect.gen(function* () {
        // Relation fields elsewhere pointing at a vanishing database go too (one batched delete + their columns).
        if (dbIds.length) {
          const dangling = yield* sql<{ id: string; database_id: string }>`
            select id, database_id from database_record
            where kind = 'field' and workspace_id = ${scope.workspaceId}
              and (config->'relation'->>'databaseId') = any(${dbIds}::text[])
              and (database_id::text) <> all (${dbIds}::text[])`;
          yield* sql`delete from database_record where id in ${inList(
            dangling.map((d) => d.id),
            "uuid",
          )}`;
          for (const f of dangling) yield* dropColumn(sql, f.database_id, f.id);
          for (const d of dbIds) yield* dropDynamicTable(sql, d);
        }
        yield* sql`delete from database_record where id = ${id}::uuid`;
      }),
    );
  });

/** Trash roots of the given Spaces, newest first; each item carries its `spaceId`. */
export const listTrash = (sql: Db, scope: Scope, spaceIds: readonly string[]) =>
  Effect.map(
    sql<DatabaseRecordRow & { parent_title: string | null }>`
      select r.*, p.title as parent_title from database_record r left join database_record p on p.id = r.parent_id
      where r.workspace_id = ${scope.workspaceId} and r.space_id in ${inList(spaceIds)} and r.deleted_at is not null and r.trash_root_id = r.id
      order by r.deleted_at desc limit 500`,
    (rows) => rows.map((r) => ({ ...toRef(r), spaceId: r.space_id, deletedAt: new Date(r.deleted_at!).toISOString(), parentTitle: r.parent_title })),
  );

export const emptyTrash = (sql: Db, scope: Scope, spaceIds: readonly string[]) =>
  Effect.flatMap(listTrash(sql, scope, spaceIds), (items) => Effect.forEach(items, (t) => deletePermanently(sql, scope, t.id), { discard: true }));

export interface SearchOpts {
  databaseId?: string;
  limit?: number;
  kind?: "page" | "database";
}

const likeEscape = (s: string) => s.replace(/[\\%_]/g, (m) => `\\${m}`);

export const search = (sql: Db, scope: Scope, spaceId: string, q: string, opts: SearchOpts = {}): Effect.Effect<SearchHit[], any, never> => {
  const term = q.trim();
  const limit = Math.min(opts.limit ?? 20, 100);
  const like = `%${likeEscape(term)}%`;
  return Effect.map(
    sql<DatabaseRecordRow & { parent_title: string | null; rank: number }>`
      select r.id, r.kind, r.title, r.icon, r.database_id, r.text_content, p.title as parent_title,
        ${term ? frag`ts_rank(r.search, websearch_to_tsquery('simple', ${term})) + (case when r.title ilike ${like} then 1 else 0 end)` : frag`0`} as rank
      from database_record r left join database_record p on p.id = r.parent_id
      where r.workspace_id = ${scope.workspaceId} and r.space_id = ${spaceId} and r.deleted_at is null
        and r.kind ${opts.kind ? frag`= ${opts.kind}` : raw("in ('page','database')")}
        and not (r.kind = 'database' and (r.config->>'isDefault') = 'true')
        ${opts.databaseId ? frag`and r.database_id = ${opts.databaseId}::uuid and r.kind = 'page'` : frag``}
        ${term ? frag`and (r.search @@ websearch_to_tsquery('simple', ${term}) or r.title ilike ${like} or r.text_content ilike ${like})` : frag``}
      order by rank desc, r.updated_at desc limit ${limit}`,
    (rows) =>
      rows.map((r) => {
        const text = r.text_content ?? "";
        const at = term ? text.toLowerCase().indexOf(term.toLowerCase()) : -1;
        const snippet = at >= 0 ? text.slice(Math.max(0, at - 40), at + 120) : text.slice(0, 140);
        return { ...toRef(r), databaseId: r.database_id, parentTitle: r.parent_title, snippet: snippet.replace(/\s+/g, " ").trim() };
      }),
  );
};

export type { RecordRef };
