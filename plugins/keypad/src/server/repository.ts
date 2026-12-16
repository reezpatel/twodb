import { Effect } from "effect";
import type { SqlClient } from "@effect/sql/SqlClient";
import type {
  DatabaseDetail,
  Field,
  FieldType,
  QueryResult,
  RecordDetail,
  RecordRef,
  Row,
  SortSpec,
  TreeNode,
  FilterGroup,
  View,
  ViewConfig,
  ViewType,
} from "../shared/model.js";
import { PHYSICAL_FIELD_TYPES } from "../shared/model.js";
import { badRequest, fail, notFound } from "./errors.js";
import { allowsSpace, type Scope } from "./scope.js";
import { frag, type Fragment, inList } from "./domain/fragment.js";
import {
  addColumn,
  columnRef,
  createDynamicTable,
  deleteRow,
  ensureRow,
  isUuid,
  lockDatabaseStructure,
  relationAdd,
  relationRemove,
  tableRef,
  writeValues,
} from "./domain/dynamic-table.js";
import { rootCtx, safeFieldExpr } from "./domain/field-expr.js";
import { compileFilter, compileSorts } from "./domain/filters.js";
import { coerceValue } from "./domain/values.js";
import { systemFields, toFieldDto, type FieldCatalog, type FieldDef } from "./domain/field-def.js";
import { emptyDoc, extractEmbeddedDatabases, extractMentions, extractText } from "./domain/content.js";

// ---------------------------------------------------------------------------
// Row types (snake_case straight from Postgres; `@effect/sql-pg` returns
// timestamptz as JS Date, jsonb as parsed JSON, text[] / uuid[] as JS arrays).
// ---------------------------------------------------------------------------

export type Db = SqlClient;

export interface DatabaseRecordRow {
  id: string;
  workspace_id: string;
  space_id: string;
  kind: "database" | "field" | "page";
  parent_id: string | null;
  database_id: string | null;
  title: string;
  icon: string | null;
  cover: string | null;
  content: Record<string, unknown> | null;
  config: Record<string, unknown>;
  text_content: string;
  position: number;
  is_favorite: boolean;
  created_by: string | null;
  updated_by: string | null;
  created_at: Date | string;
  updated_at: Date | string;
  deleted_at: Date | string | null;
  /** Root of the soft-deleted batch this record went to trash with. */
  trash_root_id: string | null;
}

export interface RecordOpts {
  includeDeleted?: boolean;
  kind?: DatabaseRecordRow["kind"];
}

export interface DatabaseViewRow {
  id: string;
  workspace_id: string;
  database_id: string;
  name: string;
  type: string;
  position: number;
  config: Record<string, unknown>;
  created_at: Date | string;
  updated_at: Date | string;
}

const iso = (d: Date | string | null | undefined) => (d ? new Date(d).toISOString() : null);
const normalizeValue = (v: unknown) => (v instanceof Date ? v.toISOString() : v);
export const toView = (v: DatabaseViewRow): View => ({
  id: v.id,
  databaseId: v.database_id,
  name: v.name,
  type: v.type as ViewType,
  position: v.position,
  config: (v.config ?? {}) as ViewConfig,
});
export const now = () => new Date();
const raw = frag.literal;
/** jsonb bind parameter (pg serializes the string; `::jsonb` cast at the call site). */
const json = (value: unknown) => JSON.stringify(value);

// ---------------------------------------------------------------------------
// Scope helpers. Every query filters by workspace_id + the allowed Spaces.
// ---------------------------------------------------------------------------

/** `space_id = any(…)` for a selected scope; always true with all-Space access. */
const spaceScope = (scope: Scope): Fragment => (scope.allSpaces ? raw("true") : frag`space_id = any(${scope.spaceIds}::text[])`);
/** `space_id = any(…)` with an alias prefix (e.g. `r.space_id`). */
const spaceScopeAs = (scope: Scope, alias: string): Fragment =>
  scope.allSpaces ? raw("true") : frag`${raw(`${alias}.space_id`)} = any(${scope.spaceIds}::text[])`;

export const getRecord = (sql: Db, scope: Scope, id: string, opts: RecordOpts = {}) =>
  Effect.gen(function* () {
    if (!isUuid(id)) return null;
    const rows = yield* sql<DatabaseRecordRow>`
      select * from database_record
      where id = ${id}::uuid and workspace_id = ${scope.workspaceId} and ${spaceScope(scope)}
        and (${opts.includeDeleted ? raw("true") : frag`deleted_at is null`})
        and (${opts.kind ? frag`kind = ${opts.kind}` : raw("true")})
      limit 1`;
    return rows[0] ?? null;
  });

export const requireRecord = (sql: Db, scope: Scope, id: string, opts: RecordOpts = {}) =>
  getRecord(sql, scope, id, opts).pipe(Effect.flatMap((r) => (r ? Effect.succeed(r) : Effect.fail(notFound(opts.kind ?? "record")))));

export const assertDatabase = (sql: Db, scope: Scope, databaseId: string) => requireRecord(sql, scope, databaseId, { kind: "database" });

export const toRef = (r: Pick<DatabaseRecordRow, "id" | "kind" | "title" | "icon">): RecordRef => ({
  id: r.id,
  kind: r.kind === "database" ? "database" : "page",
  title: r.title,
  icon: r.icon,
});

export const nextPosition = (sql: Db, scope: Scope, spaceId: string, parentId: string | null, kind: DatabaseRecordRow["kind"] = "page") =>
  Effect.map(
    sql<{ p: number }>`
      select coalesce(max(position), 0) + 1 as p from database_record
      where workspace_id = ${scope.workspaceId} and space_id = ${spaceId} and deleted_at is null
        and kind ${kind === "field" ? raw("= 'field'") : raw("in ('page','database')")}
        and parent_id ${parentId === null ? raw("is null") : frag`= ${parentId}::uuid`}`,
    (rows) => Number(rows[0]?.p ?? 1),
  );

// ---------------------------------------------------------------------------
// Fields + catalog
// ---------------------------------------------------------------------------

const UUID_RE_SRC = "^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$";

export const rowToField = (r: DatabaseRecordRow): FieldDef => {
  const cfg = (r.config ?? {}) as FieldDef["config"] & { type?: FieldType };
  const { type, ...config } = cfg;
  return { id: r.id, databaseId: r.database_id!, name: r.title, type: (type ?? "text") as FieldType, config, position: r.position, system: false };
};

/** One round trip: every field of one database (ordered). */
export const loadFields = (sql: Db, databaseId: string) =>
  Effect.map(
    sql<DatabaseRecordRow>`
      select * from database_record
      where kind = 'field' and database_id = ${databaseId}::uuid and deleted_at is null
      order by position, created_at`,
    (rows) => [...systemFields(databaseId), ...rows.map(rowToField)].sort((a, b) => a.position - b.position),
  );

/**
 * Fields of a database and of every database reachable through relation fields
 * (rollups need the targets), up to `depth` hops. ONE recursive CTE instead of
 * the legacy breadth-first loop (which awaited `loadFields` once per frontier
 * database — up to `depth + fanout` sequential round trips on every page open
 * and every query).
 */
export const loadCatalog = (sql: Db, workspaceId: string, databaseId: string, depth = 3): Effect.Effect<FieldCatalog, any, never> =>
  Effect.map(
    sql<DatabaseRecordRow & { hop: number }>`
      with recursive reach as (
        select ${databaseId}::uuid as database_id, 0 as hop
        union
        select (f.config->'relation'->>'databaseId')::uuid, reach.hop + 1
        from reach
        join database_record f on f.kind = 'field' and f.database_id = reach.database_id and f.deleted_at is null
        where reach.hop < ${depth} and f.workspace_id = ${workspaceId} and (f.config->'relation'->>'databaseId') ~ ${UUID_RE_SRC}
      )
      select f.*, reach.hop from reach
      join database_record f on f.kind = 'field' and f.database_id = reach.database_id and f.deleted_at is null and f.workspace_id = ${workspaceId}
      order by f.position, f.created_at`,
    (rows) => {
      const catalog: FieldCatalog = new Map();
      const byDb = new Map<string, DatabaseRecordRow[]>();
      for (const r of rows) byDb.set(r.database_id!, [...(byDb.get(r.database_id!) ?? []), r]);
      const ids = new Set<string>([databaseId, ...byDb.keys()]);
      // Also include relation targets with zero fields (empty databases) so `catalog.get` never misses.
      for (const fields of byDb.values())
        for (const f of fields) {
          const target = (f.config as Record<string, unknown> | null)?.relation as { databaseId?: unknown } | undefined;
          if (target && isUuid(target.databaseId)) ids.add(target.databaseId);
        }
      for (const id of ids)
        catalog.set(
          id,
          [...systemFields(id), ...(byDb.get(id) ?? []).map(rowToField)].sort((a, b) => a.position - b.position),
        );
      return catalog;
    },
  );

export const requireField = (sql: Db, scope: Scope, fieldId: string) => Effect.map(requireRecord(sql, scope, fieldId, { kind: "field" }), rowToField);

export const fieldDtos = (catalog: FieldCatalog, databaseId: string): Field[] => {
  const ctx = rootCtx(catalog);
  return (catalog.get(databaseId) ?? systemFields(databaseId)).map((f) => {
    if (f.type !== "formula" && f.type !== "rollup") return toFieldDto(f);
    const e = safeFieldExpr(f, ctx);
    return toFieldDto(f, e.type, e.error);
  });
};

// ---------------------------------------------------------------------------
// Database + view bootstrap (fields/views CRUD lives in schema-store.ts)
// ---------------------------------------------------------------------------

export interface FieldSpec {
  id?: string;
  name: string;
  type: FieldType;
  config?: FieldDef["config"];
  position?: number;
}

export const insertField = (sql: Db, scope: Scope, databaseId: string, spec: FieldSpec, spaceId: string) =>
  Effect.gen(function* () {
    const id = spec.id ?? crypto.randomUUID();
    const position = spec.position ?? (yield* nextPosition(sql, scope, spaceId, databaseId, "field"));
    const t = now();
    yield* sql`insert into database_record
      (id, workspace_id, space_id, kind, parent_id, database_id, title, config, position, created_by, updated_by, created_at, updated_at)
      values (${id}::uuid, ${scope.workspaceId}, ${spaceId}, 'field', ${databaseId}::uuid, ${databaseId}::uuid, ${spec.name},
        ${json({ ...(spec.config ?? {}), type: spec.type })}::jsonb, ${position}, ${scope.actor}, ${scope.actor}, ${t}, ${t})`;
    yield* addColumn(sql, databaseId, id, spec.type);
    return { id, databaseId, name: spec.name, type: spec.type, config: spec.config ?? {}, position, system: false } satisfies FieldDef;
  });

export const insertView = (
  sql: Db,
  scope: Scope,
  databaseId: string,
  spec: { name: string; type: string; config?: Record<string, unknown>; position?: number },
) =>
  Effect.gen(function* () {
    const id = crypto.randomUUID();
    const t = now();
    const position =
      spec.position ??
      Number((yield* sql<{ p: number }>`select coalesce(max(position), 0) + 1 as p from database_view where database_id = ${databaseId}::uuid`)[0]?.p ?? 1);
    yield* sql`insert into database_view
      (id, workspace_id, database_id, name, type, position, config, created_at, updated_at)
      values (${id}::uuid, ${scope.workspaceId}, ${databaseId}::uuid, ${spec.name}, ${spec.type}, ${position}, ${json(spec.config ?? {})}::jsonb, ${t}, ${t})`;
    return id;
  });

/** Creates a database record + its dynamic table + starter field/view. Caller supplies the (transaction) client. */
export const createDatabaseRecord = (
  sql: Db,
  scope: Scope,
  spec: { parentId: string | null; title: string; inline?: boolean; isDefault?: boolean; icon?: string | null; spaceId: string },
) =>
  Effect.gen(function* () {
    // Must be the first statement of the surrounding transaction (see lockDatabaseStructure).
    yield* lockDatabaseStructure(sql);
    const id = crypto.randomUUID();
    const t = now();
    const position = yield* nextPosition(sql, scope, spec.spaceId, spec.parentId);
    yield* sql`insert into database_record
      (id, workspace_id, space_id, kind, parent_id, database_id, title, icon, config, position, created_by, updated_by, created_at, updated_at)
      values (${id}::uuid, ${scope.workspaceId}, ${spec.spaceId}, 'database', ${spec.parentId}, null, ${spec.title}, ${spec.icon ?? null},
        ${json({ ...(spec.inline ? { inline: true } : {}), ...(spec.isDefault ? { isDefault: true } : {}) })}::jsonb,
        ${position}, ${scope.actor}, ${scope.actor}, ${t}, ${t})`;
    yield* createDynamicTable(sql, id);
    const tags = yield* insertField(sql, scope, id, { name: "Tags", type: "multi_select", config: { options: [] }, position: 1 }, spec.spaceId);
    if (spec.isDefault) {
      yield* insertView(sql, scope, id, {
        name: "All docs",
        type: "list",
        position: 1,
        config: { sorts: [{ fieldId: "updated_time", direction: "desc" }], fields: [{ fieldId: tags.id }, { fieldId: "updated_time" }] },
      });
      yield* insertView(sql, scope, id, { name: "Table", type: "table", position: 2 });
    } else {
      yield* insertView(sql, scope, id, { name: "Table", type: "table", position: 1 });
    }
    return id;
  });

const findDefaultDatabase = (sql: Db, scope: Scope, spaceId: string) =>
  Effect.map(
    sql<{ id: string }>`
      select id from database_record
      where workspace_id = ${scope.workspaceId} and space_id = ${spaceId} and kind = 'database' and (config->>'isDefault') = 'true'
      limit 1`,
    (rows) => rows[0]?.id ?? null,
  );

/** The Space's default "Notes" database (every page's home), created lazily and race-safe (partial unique index). */
export const defaultDatabaseId = (sql: Db, scope: Scope, spaceId: string) =>
  Effect.gen(function* () {
    const existing = yield* findDefaultDatabase(sql, scope, spaceId);
    if (existing) return existing;
    return yield* sql
      .withTransaction(
        Effect.gen(function* () {
          // Lock before checking or writing so a racing creator cannot commit between the two.
          yield* lockDatabaseStructure(sql);
          const raced = yield* findDefaultDatabase(sql, scope, spaceId);
          if (raced) return raced;
          return yield* createDatabaseRecord(sql, scope, { parentId: null, title: "Notes", isDefault: true, spaceId });
        }),
      )
      .pipe(
        // Another writer may still race a non-cooperating operation. Only then re-read; preserve the real
        // creation error if no default database exists rather than replacing it with a generic defect.
        Effect.catchAll((error) => Effect.flatMap(findDefaultDatabase(sql, scope, spaceId), (again) => (again ? Effect.succeed(again) : Effect.fail(error)))),
      );
  });

// ---------------------------------------------------------------------------
// Records: tree, children, detail, create, patch
// ---------------------------------------------------------------------------

const toNode = (r: DatabaseRecordRow & { parent_kind?: string | null; child_count: string | number }): TreeNode => ({
  ...toRef(r),
  parentId: r.parent_id,
  databaseId: r.database_id,
  position: r.position,
  isFavorite: r.is_favorite,
  inline: Boolean((r.config as { inline?: boolean })?.inline),
  childCount: Number(r.child_count),
});

/** Ancestors from the root down to the direct parent. */
export const ancestors = (sql: Db, scope: Scope, rec: Pick<DatabaseRecordRow, "parent_id">) =>
  Effect.map(
    sql<DatabaseRecordRow>`
      with recursive up as (
        select id, parent_id, kind, title, icon, 1 as depth from database_record where id = ${rec.parent_id ?? null}::uuid and workspace_id = ${scope.workspaceId}
        union all
        select p.id, p.parent_id, p.kind, p.title, p.icon, up.depth + 1 from database_record p join up on p.id = up.parent_id where up.depth < 50
      ) select id, kind, title, icon, depth from up order by depth desc`,
    (rows) => rows.map((x) => toRef(x)),
  );

/**
 * Sidebar tree of ONE Space: one query returns both top-level nodes and favorites (split in JS).
 * Root-level pages of the Space's default database are its "All docs"; everything else hangs under pages.
 */
export const spaceTree = (sql: Db, scope: Scope, spaceId: string) =>
  Effect.gen(function* () {
    const defaultId = yield* defaultDatabaseId(sql, scope, spaceId);
    const rows = yield* sql<DatabaseRecordRow & { parent_kind: string | null; child_count: string }>`
      select n.id, n.kind, n.parent_id, n.database_id, n.title, n.icon, n.position, n.is_favorite, n.config, p.kind as parent_kind,
        (select count(*) from database_record c where c.parent_id = n.id and c.kind in ('page','database') and c.deleted_at is null) as child_count
      from database_record n left join database_record p on p.id = n.parent_id
      where n.workspace_id = ${scope.workspaceId} and n.space_id = ${spaceId} and n.deleted_at is null
        and n.kind in ('page','database') and n.id <> ${defaultId}::uuid
        and (n.is_favorite or n.parent_id is null or p.kind = 'page')
      order by n.position asc, n.created_at asc`;
    return {
      spaceId,
      nodes: rows.filter((r) => r.parent_id === null || r.parent_kind === "page").map(toNode),
      favorites: rows.filter((r) => r.is_favorite).map(toNode),
      defaultDatabaseId: defaultId,
    };
  });
export type SpaceTree = ReturnType<typeof spaceTree> extends Effect.Effect<infer A, any, any> ? A : never;

/** Spaces that already hold Keypad data (what an all-Space actor sees when nobody narrowed the list). */
export const spacesWithData = (sql: Db, scope: Scope) =>
  Effect.map(
    sql<{ space_id: string }>`select distinct space_id from database_record where workspace_id = ${scope.workspaceId} and ${spaceScope(scope)}`,
    (rows) => rows.map((r) => r.space_id),
  );

/** Sidebar trees for several Spaces. Independent reads → concurrent; empty Spaces are included (so a new Space shows up). */
export const trees = (sql: Db, scope: Scope, spaceIds: string[]) =>
  Effect.all(
    spaceIds.map((spaceId) => spaceTree(sql, scope, spaceId)),
    { concurrency: 4 },
  );

/** Rows of a database for the sidebar (titles only). */
export const children = (sql: Db, scope: Scope, parentId: string, limit = 100) =>
  Effect.map(
    sql<DatabaseRecordRow & { child_count: string }>`
      select n.*, (select count(*) from database_record c where c.parent_id = n.id and c.kind in ('page','database') and c.deleted_at is null) as child_count
      from database_record n where n.parent_id = ${parentId}::uuid and n.workspace_id = ${scope.workspaceId} and ${spaceScopeAs(scope, "n")}
        and n.deleted_at is null and n.kind in ('page','database')
      order by n.position asc, n.created_at asc limit ${limit}`,
    (rows) => rows.map(toNode),
  );

/** The database a page under `parent` must belong to (invariant: db rows are children of their db). */
const homeDatabase = (sql: Db, scope: Scope, parent: Pick<DatabaseRecordRow, "id" | "kind" | "space_id"> | null, spaceId: string) =>
  parent?.kind === "database" ? Effect.succeed(parent.id) : defaultDatabaseId(sql, scope, spaceId);

export const createPage = (
  sql: Db,
  scope: Scope,
  spec: {
    parentId?: string | null;
    /** Space of a root-level page (required unless a parent names it). Must be allowed for the actor. */
    spaceId?: string | null;
    title?: string;
    icon?: string | null;
    content?: Record<string, unknown>;
    values?: Record<string, unknown>;
    position?: number;
  },
) =>
  Effect.gen(function* () {
    const parent = spec.parentId ? yield* requireRecord(sql, scope, spec.parentId) : null;
    if (parent && parent.kind === "field") return yield* badRequest("invalid_parent");
    // The Space is the parent's, or the one the caller chose for a root page.
    // No explicit choice → the actor's first Space ("default" only with all-Space access).
    // The Space is the parent's, or the one the caller chose for a root record (default: the actor's first selected Space).
    const spaceId = parent ? parent.space_id : (spec.spaceId ?? scope.spaceIds[0]);
    if (!spaceId) return yield* badRequest("space_required", "space_required: root records need a Space");
    if (!parent && !allowsSpace(scope, spaceId)) return yield* fail("space_forbidden", "space_forbidden");
    // Resolve the home database first (may lazily create the default one in its own transaction), then write atomically.
    const databaseId = yield* homeDatabase(sql, scope, parent, spaceId);
    const parentId = parent && !(parent.kind === "database" && (parent.config as { isDefault?: boolean }).isDefault) ? parent.id : null;
    const id = crypto.randomUUID();
    const t = now();
    const content = spec.content ?? emptyDoc();
    yield* sql.withTransaction(
      Effect.gen(function* () {
        const position = spec.position ?? (yield* nextPosition(sql, scope, spaceId, parentId));
        yield* sql`insert into database_record
          (id, workspace_id, space_id, kind, parent_id, database_id, title, icon, content, text_content, config, position, created_by, updated_by, created_at, updated_at)
          values (${id}::uuid, ${scope.workspaceId}, ${spaceId}, 'page', ${parentId}, ${databaseId}::uuid, ${(spec.title ?? "").slice(0, 500)},
            ${spec.icon ?? null}, ${json(content)}::jsonb, ${extractText(content)}, '{}'::jsonb, ${position}, ${scope.actor}, ${scope.actor}, ${t}, ${t})`;
        yield* ensureRow(sql, databaseId, id);
      }),
    );
    if (spec.values && Object.keys(spec.values).length) yield* updateValues(sql, scope, databaseId, id, spec.values);
    return id;
  });

export const createDatabase = (
  sql: Db,
  scope: Scope,
  spec: { parentId?: string | null; spaceId?: string | null; title?: string; inline?: boolean; icon?: string | null },
) =>
  Effect.gen(function* () {
    const parent = spec.parentId ? yield* requireRecord(sql, scope, spec.parentId) : null;
    if (parent && parent.kind !== "page") return yield* badRequest("databases_live_under_pages");
    // No explicit choice → the actor's first Space ("default" only with all-Space access).
    // The Space is the parent's, or the one the caller chose for a root record (default: the actor's first selected Space).
    const spaceId = parent ? parent.space_id : (spec.spaceId ?? scope.spaceIds[0]);
    if (!spaceId) return yield* badRequest("space_required", "space_required: root records need a Space");
    if (!parent && !allowsSpace(scope, spaceId)) return yield* fail("space_forbidden", "space_forbidden");
    return yield* sql.withTransaction(
      createDatabaseRecord(sql, scope, {
        parentId: parent?.id ?? null,
        title: spec.title ?? "",
        inline: spec.inline && !!parent,
        icon: spec.icon,
        spaceId,
      }),
    );
  });

/** Page/database detail. Ancestors and property values are independent reads → run concurrently. */
export const recordDetail = (sql: Db, scope: Scope, id: string): Effect.Effect<RecordDetail, any, never> =>
  Effect.gen(function* () {
    const rec = yield* requireRecord(sql, scope, id, { includeDeleted: true });
    if (rec.kind === "field") return yield* notFound("record");
    const base: RecordDetail = {
      ...toRef(rec),
      spaceId: rec.space_id,
      parentId: rec.parent_id,
      databaseId: rec.database_id,
      cover: rec.cover,
      content: rec.kind === "page" ? rec.content : null,
      config: rec.config ?? {},
      isFavorite: rec.is_favorite,
      createdAt: iso(rec.created_at)!,
      updatedAt: iso(rec.updated_at)!,
      createdBy: rec.created_by,
      deletedAt: iso(rec.deleted_at),
      ancestors: [],
    };
    if (rec.kind === "database") return { ...base, isDefaultDatabase: Boolean((rec.config as { isDefault?: boolean }).isDefault) };
    const [anc, values] = yield* Effect.all([ancestors(sql, scope, rec), recordValues(sql, scope, rec.database_id!, rec.id)]);
    return { ...base, ancestors: anc, fields: fieldDtos(values.catalog, rec.database_id!), values: values.row?.values ?? {}, relations: values.relations };
  });

/** Metadata + fields (single CTE) + views; catalog and views are independent → concurrent. */
export const databaseDetail = (sql: Db, scope: Scope, id: string): Effect.Effect<DatabaseDetail, any, any> =>
  Effect.gen(function* () {
    const database = yield* recordDetail(sql, scope, id);
    if (database.kind !== "database") return yield* notFound("database");
    const [catalog, views] = yield* Effect.all([loadCatalog(sql, scope.workspaceId, id), listViews(sql, id)]);
    return { database, fields: fieldDtos(catalog, id), views };
  });

export const listViews = (sql: Db, databaseId: string) =>
  Effect.map(sql<DatabaseViewRow>`select * from database_view where database_id = ${databaseId}::uuid order by position, created_at`, (rows) =>
    rows.map(toView),
  );

const isDescendant = (sql: Db, ancestorId: string, nodeId: string) =>
  Effect.map(
    sql<{ hit: boolean }>`
      with recursive up as (
        select id, parent_id, 0 as d from database_record where id = ${nodeId}::uuid
        union all select p.id, p.parent_id, up.d + 1 from database_record p join up on p.id = up.parent_id where up.d < 60
      ) select exists(select 1 from up where id = ${ancestorId}::uuid) as hit`,
    (rows) => Boolean(rows[0]?.hit),
  );

export interface RecordPatch {
  title?: string;
  icon?: string | null;
  cover?: string | null;
  content?: Record<string, unknown>;
  config?: Record<string, unknown>;
  isFavorite?: boolean;
  parentId?: string | null;
  position?: number;
}

export const patchRecord = (sql: Db, scope: Scope, id: string, patch: RecordPatch) =>
  Effect.gen(function* () {
    const rec = yield* requireRecord(sql, scope, id);
    if (rec.kind === "field") return yield* badRequest("use_fields_api");
    const isDefault = rec.kind === "database" && (rec.config as { isDefault?: boolean }).isDefault;
    const set: Record<string, unknown> = { updated_at: now(), updated_by: scope.actor };
    /** jsonb columns can't go through `sql.update` (no cast); they're written in a separate statement below. */
    const jsonb: Record<string, unknown> = {};
    if (patch.title !== undefined) set.title = patch.title.slice(0, 500);
    if (patch.icon !== undefined) set.icon = patch.icon;
    if (patch.cover !== undefined) set.cover = patch.cover;
    if (patch.isFavorite !== undefined) set.is_favorite = patch.isFavorite;
    if (patch.position !== undefined) set.position = patch.position;
    if (patch.config !== undefined) {
      const { isDefault: _d, inline: _i, ...rest } = patch.config;
      jsonb.config = { ...(rec.config ?? {}), ...rest };
    }

    yield* sql.withTransaction(
      Effect.gen(function* () {
        if (patch.parentId !== undefined && patch.parentId !== rec.parent_id) {
          if (isDefault) return yield* badRequest("default_database_fixed");
          const parent = patch.parentId ? yield* requireRecord(sql, scope, patch.parentId) : null;
          if (parent?.kind === "field") return yield* badRequest("invalid_parent");
          if (rec.kind === "database" && parent && parent.kind !== "page") return yield* badRequest("databases_live_under_pages");
          if (parent && (parent.id === rec.id || (yield* isDescendant(sql, rec.id, parent.id)))) return yield* badRequest("cannot_move_into_descendant");
          // A record's Space is intrinsic: pages and databases never move across Spaces.
          if (parent && parent.space_id !== rec.space_id) return yield* badRequest("cannot_move_across_spaces");
          const parentIsDefault = parent?.kind === "database" && (parent.config as { isDefault?: boolean }).isDefault;
          set.parent_id = parentIsDefault ? null : (parent?.id ?? null);
          if (patch.position === undefined) set.position = yield* nextPosition(sql, scope, rec.space_id, (set.parent_id as string | null) ?? null);
          if (rec.kind === "database") jsonb.config = { ...((jsonb.config as object | undefined) ?? rec.config), inline: false };
          if (rec.kind === "page") {
            const home = yield* homeDatabase(sql, scope, parent, rec.space_id);
            if (home !== rec.database_id) {
              yield* deleteRow(sql, rec.database_id!, rec.id); // properties don't carry across databases
              yield* ensureRow(sql, home, rec.id);
              set.database_id = home;
            }
          }
        }

        if (patch.content !== undefined && rec.kind === "page") {
          jsonb.content = patch.content;
          set.text_content = extractText(patch.content);
          yield* syncLinks(sql, scope, rec.id, extractMentions(patch.content));
          yield* syncInlineDatabases(sql, scope, rec.id, extractEmbeddedDatabases(patch.content));
        }
        yield* sql`update database_record set ${sql.update(set)} where id = ${id}::uuid`;
        // jsonb columns: explicit cast, one statement (both are optional).
        if (jsonb.config !== undefined)
          yield* sql`update database_record set config = ${json(jsonb.config)}::jsonb${jsonb.content !== undefined ? frag`, content = ${json(jsonb.content)}::jsonb` : frag``} where id = ${id}::uuid`;
        else if (jsonb.content !== undefined) yield* sql`update database_record set content = ${json(jsonb.content)}::jsonb where id = ${id}::uuid`;
      }),
    );
  });

const syncLinks = (sql: Db, scope: Scope, sourceId: string, targets: string[]) =>
  Effect.gen(function* () {
    yield* sql`delete from record_link where source_id = ${sourceId}::uuid`;
    const valid = [...new Set(targets)].filter((t) => isUuid(t) && t !== sourceId);
    if (!valid.length) return;
    // Mentions stay inside the Space (a link to another Space would be unreadable there anyway).
    const live = yield* sql<{
      id: string;
    }>`select id from database_record where id in ${inList(valid, "uuid")} and workspace_id = ${scope.workspaceId} and ${spaceScope(scope)}`;
    if (live.length) yield* sql`insert into record_link ${sql.insert(live.map((l) => ({ source_id: sourceId, target_id: l.id })))} on conflict do nothing`;
  });

/** Child databases embedded in the page are "inline"; removing the block turns them into regular sub-databases (reversible). */
const syncInlineDatabases = (sql: Db, scope: Scope, pageId: string, embedded: string[]) =>
  Effect.flatMap(
    sql<DatabaseRecordRow>`select id, config from database_record where parent_id = ${pageId}::uuid and kind = 'database' and workspace_id = ${scope.workspaceId} and ${spaceScope(scope)}`,
    (rows) =>
      Effect.forEach(
        rows,
        (c) => {
          const inline = embedded.includes(c.id);
          if (Boolean((c.config as { inline?: boolean }).inline) === inline) return Effect.void;
          return Effect.asVoid(sql`update database_record set config = ${json({ ...c.config, inline })}::jsonb where id = ${c.id}::uuid`);
        },
        { discard: true },
      ),
  );

/** Pages mentioning `id`. */
export const backlinks = (sql: Db, scope: Scope, id: string) =>
  Effect.gen(function* () {
    yield* requireRecord(sql, scope, id, { includeDeleted: true });
    const rows = yield* sql<DatabaseRecordRow & { snippet: string }>`
      select r.id, r.kind, r.title, r.icon, left(r.text_content, 140) as snippet from record_link l
      join database_record r on r.id = l.source_id
      where l.target_id = ${id}::uuid and r.deleted_at is null and r.workspace_id = ${scope.workspaceId} and ${spaceScopeAs(scope, "r")}
      order by r.updated_at desc`;
    return rows.map((r) => ({ ...toRef(r), snippet: r.snippet ?? "" }));
  });

// ---------------------------------------------------------------------------
// Rows: query + values
// ---------------------------------------------------------------------------

export interface RowQuery {
  filter?: FilterGroup | null;
  sorts?: ReadonlyArray<SortSpec>;
  search?: string;
  limit?: number;
  offset?: number;
  recordIds?: string[];
}

/** Runs a view-style query over a database's rows (pages with database_id = db). */
export const queryRows = (sql: Db, scope: Scope, databaseId: string, q: RowQuery, catalog?: FieldCatalog): Effect.Effect<QueryResult, any, never> =>
  Effect.gen(function* () {
    catalog ??= yield* loadCatalog(sql, scope.workspaceId, databaseId);
    const fields = catalog.get(databaseId) ?? systemFields(databaseId);
    const ctx = rootCtx(catalog);
    const valueFields = fields.filter((f) => !f.system);
    const compiled = valueFields.map((f) => ({ f, e: safeFieldExpr(f, ctx) }));

    const where: Fragment[] = [
      frag`r.kind = 'page'`,
      frag`r.database_id = ${databaseId}::uuid`,
      frag`r.workspace_id = ${scope.workspaceId}`,
      spaceScopeAs(scope, "r"),
      frag`r.deleted_at is null`,
    ];
    const f = compileFilter(q.filter ?? null, fields, ctx);
    if (f) where.push(f);
    if (q.search?.trim()) where.push(frag`(r.title ilike ${`%${q.search.trim().replace(/[\\%_]/g, (m) => `\\${m}`)}%`})`);
    if (q.recordIds) where.push(frag`r.id = any(${q.recordIds}::uuid[])`);

    const order = [...compileSorts([...(q.sorts ?? [])], fields, ctx), frag`r.position asc`, frag`r.created_at asc`];
    const selects = compiled.map(({ e }, i) => frag`${e.sql} as ${frag(`v${i}`)}`);
    const limit = Math.min(Math.max(q.limit ?? 500, 1), 2000);
    const offset = Math.max(q.offset ?? 0, 0);

    const whereSql = frag`(${frag.join(" and ", false)(where)})`;
    const from = frag`database_record r left join ${tableRef(databaseId)} s on s.record_id = r.id`;
    // Rows + total count are independent reads → issued concurrently (one round trip each, overlapped).
    const [rowsRes, countRes] = yield* Effect.all([
      sql<Record<string, unknown>>`
          select r.id, r.title, r.icon, r.cover, left(r.text_content, 240) as preview, r.is_favorite, r.created_at, r.updated_at, r.created_by
          ${selects.length ? frag`, ${frag.join(", ", false)(selects)}` : frag``}
          from ${from} where ${whereSql}
          order by ${frag.join(", ", false)(order)}
          limit ${limit} offset ${offset}`,
      sql<{ n: string }>`select count(*) as n from ${from} where ${whereSql}`,
    ]);

    const rows: Row[] = rowsRes.map((r) => {
      const values: Record<string, unknown> = {};
      compiled.forEach(({ f }, i) => (values[f.id] = normalizeValue(r[`v${i}`])));
      return {
        id: r.id as string,
        title: r.title as string,
        icon: r.icon as string | null,
        cover: r.cover as string | null,
        preview: (r.preview as string) ?? "",
        isFavorite: r.is_favorite as boolean,
        createdAt: iso(r.created_at as string)!,
        updatedAt: iso(r.updated_at as string)!,
        createdBy: r.created_by as string | null,
        values,
      };
    });
    const refs = yield* relationRefs(sql, scope, valueFields, rows);
    return { rows, total: Number(countRes[0]?.n ?? 0), relations: refs };
  });

/** Titles/icons for every record referenced by relation values in `rows` (one batched query). */
export const relationRefs = (sql: Db, scope: Scope, fields: FieldDef[], rows: { values: Record<string, unknown> }[]) =>
  Effect.gen(function* () {
    const ids = new Set<string>();
    for (const f of fields) {
      if (f.type !== "relation") continue;
      for (const r of rows) for (const id of (r.values[f.id] as string[] | null) ?? []) if (isUuid(id)) ids.add(id);
    }
    if (!ids.size) return {};
    const refs = yield* sql<Pick<DatabaseRecordRow, "id" | "kind" | "title" | "icon">>`
      select id, kind, title, icon from database_record where id in ${inList([...ids], "uuid")} and workspace_id = ${scope.workspaceId} and ${spaceScope(scope)}`;
    return Object.fromEntries(refs.map((r) => [r.id, toRef(r)]));
  });

/** Property values of a single page (any page — every page lives in a database). */
export const recordValues = (sql: Db, scope: Scope, databaseId: string, recordId: string) =>
  Effect.gen(function* () {
    const catalog = yield* loadCatalog(sql, scope.workspaceId, databaseId);
    const res = yield* queryRows(sql, scope, databaseId, { recordIds: [recordId], limit: 1 }, catalog);
    return { catalog, row: res.rows[0] ?? null, relations: res.relations };
  });

/**
 * Writes property values for one record. Validates each value against its
 * field, keeps two-way relations in sync and bumps updated_at.
 */
export const updateValues = (sql: Db, scope: Scope, databaseId: string, recordId: string, input: Record<string, unknown>) =>
  Effect.gen(function* () {
    const catalog = yield* loadCatalog(sql, scope.workspaceId, databaseId, 1);
    const fields = catalog.get(databaseId) ?? systemFields(databaseId);
    const writes: { fieldId: string; type: FieldType; value: unknown }[] = [];
    let title: string | undefined;

    for (const [fieldId, value] of Object.entries(input)) {
      if (fieldId === "title") {
        title = typeof value === "string" ? value.slice(0, 500) : "";
        continue;
      }
      const field = fields.find((f) => f.id === fieldId);
      if (!field) return yield* badRequest("unknown_field", fieldId);
      if (!PHYSICAL_FIELD_TYPES.has(field.type)) return yield* badRequest("read_only_field", field.name);
      writes.push({ fieldId, type: field.type, value: coerceValue(field, value) });
    }

    yield* sql.withTransaction(
      Effect.gen(function* () {
        // Two-way relation bookkeeping needs the old values.
        const twoWay = writes.filter((w) => {
          const f = fields.find((x) => x.id === w.fieldId)!;
          return f.type === "relation" && f.config.relation?.reverseFieldId;
        });
        let before: Record<string, string[] | null> = {};
        if (twoWay.length) {
          const cols = frag.join(", ", false)(twoWay.map((w, i) => frag`${columnRef(w.fieldId)} as ${frag(`c${i}`)}`));
          const r = yield* sql<Record<string, string[] | null>>`select ${cols} from ${tableRef(databaseId)} where record_id = ${recordId}::uuid`;
          before = Object.fromEntries(Object.entries(r[0] ?? {}).map(([k, v]) => [twoWay[Number(k.slice(1))].fieldId, v]));
        }
        yield* writeValues(sql, databaseId, recordId, writes);

        for (const w of twoWay) {
          const f = fields.find((x) => x.id === w.fieldId)!;
          const rel = f.config.relation!;
          const oldIds = new Set(before[w.fieldId] ?? []);
          const newIds = new Set((w.value as string[] | null) ?? []);
          const added = [...newIds].filter((id) => !oldIds.has(id) && id !== recordId);
          const removed = [...oldIds].filter((id) => !newIds.has(id));
          // Only sync rows that actually belong to the target database.
          const valid = added.length
            ? (yield* sql<{ id: string }>`select id from database_record where id in ${inList(added, "uuid")} and database_id = ${rel.databaseId}::uuid`).map(
                (r) => r.id,
              )
            : [];
          yield* relationAdd(sql, rel.databaseId, rel.reverseFieldId!, valid, recordId);
          yield* relationRemove(sql, rel.databaseId, rel.reverseFieldId!, removed, recordId);
        }

        yield* sql`update database_record set updated_at = ${now()}, updated_by = ${scope.actor}${title !== undefined ? frag`, title = ${title}` : frag``} where id = ${recordId}::uuid`;
      }),
    );
  });

export { ensureRow };
