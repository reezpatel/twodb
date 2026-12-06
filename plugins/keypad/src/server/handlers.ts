import { Effect, Schema } from "effect";
import { CurrentInvocation, HostError, PluginClient, PluginDatabase } from "@twodb/plugin-sdk/server";
import type { PluginInvocation } from "@twodb/plugin-protocol";
import { FILTER_OPERATORS, OPTION_COLORS, ROLLUP_FNS, USER_FIELD_TYPES, VIEW_TYPES } from "../shared/model.js";
import { badRequest, decode, fail, notFound, safe } from "./errors.js";
import { allowsSpace, actorOf, scope, scopeOf, spacesOf, validateSpaces, type Scope } from "./scope.js";
import * as repo from "./repository.js";
import * as store from "./schema-store.js";
import * as trash from "./trash.js";

// ---------------------------------------------------------------------------
// Request schemas (effect `Schema`). Mirrors apps/garden/src/schemas.ts.
// ---------------------------------------------------------------------------

const uuid = Schema.String.pipe(Schema.filter((s) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s) || "invalid uuid"));
const IdInput = Schema.Struct({ id: uuid });

const json = Schema.Record({ key: Schema.String, value: Schema.Unknown });

const SelectOption = Schema.Struct({
  id: Schema.String.pipe(Schema.minLength(1)),
  name: Schema.String.pipe(Schema.minLength(1), Schema.maxLength(200)),
  color: Schema.Literal(...OPTION_COLORS),
  group: Schema.optional(Schema.Literal("todo", "in_progress", "complete")),
});
const NumberFormat = Schema.Struct({
  format: Schema.Literal("number", "integer", "percent", "currency"),
  currency: Schema.optional(Schema.String.pipe(Schema.maxLength(8))),
});
const FieldConfigSchema = Schema.Struct({
  options: Schema.optional(Schema.Array(SelectOption).pipe(Schema.maxItems(500))),
  number: Schema.optional(NumberFormat),
  date: Schema.optional(Schema.Struct({ includeTime: Schema.optional(Schema.Boolean) })),
  relation: Schema.optional(
    Schema.Struct({ databaseId: uuid, reverseFieldId: Schema.optional(Schema.NullOr(uuid)), limitOne: Schema.optional(Schema.Boolean) }),
  ),
  rollup: Schema.optional(Schema.Struct({ relationFieldId: uuid, targetFieldId: Schema.String.pipe(Schema.minLength(1)), fn: Schema.Literal(...ROLLUP_FNS) })),
  formula: Schema.optional(Schema.Struct({ expression: Schema.String.pipe(Schema.maxLength(10_000)) })),
  description: Schema.optional(Schema.String.pipe(Schema.maxLength(2000))),
});

const FilterCondition = Schema.Struct({
  id: Schema.String,
  fieldId: Schema.String,
  operator: Schema.Literal(...FILTER_OPERATORS),
  value: Schema.optional(Schema.Unknown),
});
/** Recursive schema: a group is either conditions or nested groups. Built with a lazy getter (effect's `Schema.suspend`). */
const FilterGroup: Schema.Schema<import("../shared/model.js").FilterGroup> = Schema.suspend(() =>
  Schema.Struct({
    id: Schema.String,
    conjunction: Schema.Literal("and", "or"),
    conditions: Schema.Array(Schema.Union(FilterCondition, FilterGroup)).pipe(Schema.maxItems(50)),
  }),
) as any;
const SortSpec = Schema.Struct({ fieldId: Schema.String, direction: Schema.Literal("asc", "desc") });
const ViewConfigSchema = Schema.Struct({
  filter: Schema.optional(Schema.NullOr(FilterGroup)),
  sorts: Schema.optional(Schema.Array(SortSpec).pipe(Schema.maxItems(20))),
  groupBy: Schema.optional(
    Schema.NullOr(
      Schema.Struct({ fieldId: Schema.String, hideEmpty: Schema.optional(Schema.Boolean), collapsed: Schema.optional(Schema.Array(Schema.String)) }),
    ),
  ),
  fields: Schema.optional(
    Schema.Array(
      Schema.Struct({
        fieldId: Schema.String,
        hidden: Schema.optional(Schema.Boolean),
        width: Schema.optional(Schema.Number.pipe(Schema.greaterThanOrEqualTo(40), Schema.lessThanOrEqualTo(2000))),
      }),
    ),
  ),
  calendar: Schema.optional(Schema.Struct({ dateFieldId: Schema.optional(Schema.NullOr(Schema.String)) })),
  gallery: Schema.optional(
    Schema.Struct({ cover: Schema.optional(Schema.Literal("page", "none")), size: Schema.optional(Schema.Literal("small", "medium", "large")) }),
  ),
  wrap: Schema.optional(Schema.Boolean),
});

const CreatePageInput = Schema.Struct({
  parentId: Schema.optional(Schema.NullOr(uuid)),
  /** Space of a root page (the parent's Space wins when both are given). Defaults to the actor's first Space. */
  spaceId: Schema.optional(Schema.NullOr(Schema.String.pipe(Schema.minLength(1), Schema.maxLength(128)))),
  title: Schema.optional(Schema.String.pipe(Schema.maxLength(500))),
  icon: Schema.optional(Schema.NullOr(Schema.String.pipe(Schema.maxLength(500)))),
  content: Schema.optional(json),
  values: Schema.optional(json),
  position: Schema.optional(Schema.Number),
});
const CreateDatabaseInput = Schema.Struct({
  parentId: Schema.optional(Schema.NullOr(uuid)),
  /** Space of a root database (the parent's Space wins when both are given). Defaults to the actor's first Space. */
  spaceId: Schema.optional(Schema.NullOr(Schema.String.pipe(Schema.minLength(1), Schema.maxLength(128)))),
  title: Schema.optional(Schema.String.pipe(Schema.maxLength(500))),
  icon: Schema.optional(Schema.NullOr(Schema.String.pipe(Schema.maxLength(500)))),
  inline: Schema.optional(Schema.Boolean),
});
const PatchRecordInput = Schema.Struct({
  id: uuid,
  title: Schema.optional(Schema.String.pipe(Schema.maxLength(500))),
  icon: Schema.optional(Schema.NullOr(Schema.String.pipe(Schema.maxLength(2000)))),
  cover: Schema.optional(Schema.NullOr(Schema.String.pipe(Schema.maxLength(2000)))),
  content: Schema.optional(json),
  config: Schema.optional(Schema.Struct({ fullWidth: Schema.optional(Schema.Boolean) })),
  isFavorite: Schema.optional(Schema.Boolean),
  parentId: Schema.optional(Schema.NullOr(uuid)),
  position: Schema.optional(Schema.Number),
});
const PatchValuesInput = Schema.Struct({ id: uuid, values: json });
const QueryRowsInput = Schema.Struct({
  id: uuid,
  viewId: Schema.optional(uuid),
  filter: Schema.optional(Schema.NullOr(FilterGroup)),
  sorts: Schema.optional(Schema.Array(SortSpec)),
  search: Schema.optional(Schema.String.pipe(Schema.maxLength(200))),
  limit: Schema.optional(Schema.Number.pipe(Schema.int(), Schema.between(1, 2000))),
  offset: Schema.optional(Schema.Number.pipe(Schema.int(), Schema.greaterThanOrEqualTo(0))),
});
const CreateFieldInput = Schema.Struct({
  databaseId: uuid,
  name: Schema.String.pipe(Schema.minLength(1), Schema.maxLength(200)),
  type: Schema.Literal(...USER_FIELD_TYPES),
  config: Schema.optional(FieldConfigSchema),
  position: Schema.optional(Schema.Number),
  twoWay: Schema.optional(Schema.Boolean),
  reverseName: Schema.optional(Schema.String.pipe(Schema.maxLength(200))),
});
const PatchFieldInput = Schema.Struct({
  id: uuid,
  name: Schema.optional(Schema.String.pipe(Schema.minLength(1), Schema.maxLength(200))),
  type: Schema.optional(Schema.Literal(...USER_FIELD_TYPES)),
  config: Schema.optional(FieldConfigSchema),
  position: Schema.optional(Schema.Number),
});
const CreateViewInput = Schema.Struct({
  databaseId: uuid,
  name: Schema.String.pipe(Schema.minLength(1), Schema.maxLength(100)),
  type: Schema.Literal(...VIEW_TYPES),
  config: Schema.optional(ViewConfigSchema),
});
const PatchViewInput = Schema.Struct({
  id: uuid,
  name: Schema.optional(Schema.String.pipe(Schema.minLength(1), Schema.maxLength(100))),
  type: Schema.optional(Schema.Literal(...VIEW_TYPES)),
  config: Schema.optional(ViewConfigSchema),
  position: Schema.optional(Schema.Number),
});
const SpaceIdInput = Schema.Struct({ spaceId: Schema.String.pipe(Schema.minLength(1), Schema.maxLength(128)) });
/** Trash spans Spaces: `spaceIds` (subset of what the actor may read), else every in-scope Space. */
const TrashInput = Schema.Struct({
  spaceIds: Schema.optional(Schema.Array(Schema.String.pipe(Schema.minLength(1), Schema.maxLength(128))).pipe(Schema.maxItems(500))),
});

/**
 * The Spaces a multi-Space call covers: the requested list (validated, intersected with the actor's scope),
 * else the actor's selected Spaces, else — with all-Space access — every Space that holds data.
 */
const resolveSpaces = (sql: repo.Db, sc: Scope, inv: PluginInvocation, requested?: readonly string[]) =>
  requested?.length ? validateSpaces(spacesOf(inv, requested)) : sc.allSpaces ? repo.spacesWithData(sql, sc) : Effect.succeed(sc.spaceIds);
const SearchInput = Schema.Struct({
  q: Schema.String.pipe(Schema.maxLength(200)),
  /** One Space, or every Space the actor may read when omitted. */
  spaceId: Schema.optional(Schema.String.pipe(Schema.minLength(1), Schema.maxLength(128))),
  databaseId: Schema.optional(uuid),
  kind: Schema.optional(Schema.Literal("page", "database")),
  limit: Schema.optional(Schema.Number.pipe(Schema.int(), Schema.between(1, 100))),
});
const CreateAssetInput = Schema.Struct({
  name: Schema.optional(Schema.String.pipe(Schema.maxLength(200))),
  contentType: Schema.String.pipe(Schema.minLength(1), Schema.maxLength(100)),
  size: Schema.Number.pipe(Schema.int(), Schema.greaterThanOrEqualTo(1)),
  recordId: Schema.optional(uuid),
  /** Space of an unattached asset (defaults to the record's, else the actor's first Space). */
  spaceId: Schema.optional(Schema.String.pipe(Schema.minLength(1), Schema.maxLength(128))),
});

// ---------------------------------------------------------------------------
// Handlers. `safe` maps unknown failures to `keypad_failed`; typed HostErrors pass through.
// ---------------------------------------------------------------------------

const IMAGE_TYPES = new Set(["image/png", "image/jpeg", "image/gif", "image/webp", "image/svg+xml", "image/avif"]);
const MAX_ASSET_BYTES = 10 * 1024 * 1024;
const ok = { ok: true as const };

export const handlers = {
  /**
   * Sidebar trees, one per Space. `spaceIds` narrows to a subset of what the actor may read; with all-Space
   * access and no list, every Space that holds data is returned.
   */
  "tree.get": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(
          Schema.Struct({ spaceIds: Schema.optional(Schema.Array(Schema.String.pipe(Schema.minLength(1), Schema.maxLength(128))).pipe(Schema.maxItems(500))) }),
          input ?? {},
        );
        const [sql, sc, inv] = yield* Effect.all([PluginDatabase, scope, CurrentInvocation]);
        const wanted = yield* resolveSpaces(sql, sc, inv, body.spaceIds);
        return { spaces: yield* repo.trees(sql, sc, [...new Set(wanted)]) };
      }),
    ),

  "records.children": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(IdInput, input);
        const sql = yield* PluginDatabase;
        const sc = yield* scope;
        if (!(yield* repo.getRecord(sql, sc, body.id))) return yield* notFound();
        return { nodes: yield* repo.children(sql, sc, body.id) };
      }),
    ),

  "records.get": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(IdInput, input);
        return yield* repo.recordDetail(yield* PluginDatabase, yield* scope, body.id);
      }),
    ),

  "records.createPage": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(CreatePageInput, input);
        const sql = yield* PluginDatabase;
        const sc = yield* scope;
        const id = yield* repo.createPage(sql, sc, body);
        return yield* repo.recordDetail(sql, sc, id);
      }),
    ),

  "records.createDatabase": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(CreateDatabaseInput, input);
        const sql = yield* PluginDatabase;
        const sc = yield* scope;
        const id = yield* repo.createDatabase(sql, sc, body);
        return yield* repo.databaseDetail(sql, sc, id);
      }),
    ),

  "records.patch": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const { id, ...patch } = yield* decode(PatchRecordInput, input);
        yield* repo.patchRecord(yield* PluginDatabase, yield* scope, id, patch);
        return ok;
      }),
    ),

  "records.trash": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(IdInput, input);
        yield* trash.trashRecord(yield* PluginDatabase, yield* scope, body.id);
        return ok;
      }),
    ),

  "records.restore": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(IdInput, input);
        yield* trash.restoreRecord(yield* PluginDatabase, yield* scope, body.id);
        return ok;
      }),
    ),

  "records.deleteForever": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(IdInput, input);
        yield* trash.deletePermanently(yield* PluginDatabase, yield* scope, body.id);
        return ok;
      }),
    ),

  "records.backlinks": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(IdInput, input);
        return { backlinks: yield* repo.backlinks(yield* PluginDatabase, yield* scope, body.id) };
      }),
    ),

  "records.values.set": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const { id, values } = yield* decode(PatchValuesInput, input);
        const sql = yield* PluginDatabase;
        const sc = yield* scope;
        const rec = yield* repo.requireRecord(sql, sc, id, { kind: "page" });
        yield* repo.updateValues(sql, sc, rec.database_id!, id, values);
        return yield* repo.recordDetail(sql, sc, id);
      }),
    ),

  "databases.get": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(IdInput, input);
        return yield* repo.databaseDetail(yield* PluginDatabase, yield* scope, body.id);
      }),
    ),

  "databases.query": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const q = yield* decode(QueryRowsInput, input);
        const sql = yield* PluginDatabase;
        const sc = yield* scope;
        yield* repo.requireRecord(sql, sc, q.id, { kind: "database", includeDeleted: true });
        let filter = q.filter;
        let sorts = q.sorts;
        if (q.viewId) {
          const view = yield* store.getView(sql, sc, q.viewId);
          if (view.databaseId !== q.id) return yield* badRequest("view_mismatch");
          if (filter === undefined) filter = (view.config.filter as typeof filter) ?? null;
          if (sorts === undefined) sorts = view.config.sorts ?? []; // group-by field sorts first so groups come out contiguous
        }
        return yield* repo.queryRows(sql, sc, q.id, { filter, sorts, search: q.search, limit: q.limit, offset: q.offset });
      }),
    ),

  "fields.create": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const { databaseId, ...spec } = yield* decode(CreateFieldInput, input);
        return yield* store.createField(yield* PluginDatabase, yield* scope, databaseId, spec as store.CreateFieldSpec);
      }),
    ),

  "fields.patch": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const { id, ...patch } = yield* decode(PatchFieldInput, input);
        return yield* store.updateField(yield* PluginDatabase, yield* scope, id, patch as store.FieldPatch);
      }),
    ),

  "fields.delete": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(IdInput, input);
        yield* store.deleteField(yield* PluginDatabase, yield* scope, body.id);
        return ok;
      }),
    ),

  "views.create": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const { databaseId, ...spec } = yield* decode(CreateViewInput, input);
        return yield* store.createView(
          yield* PluginDatabase,
          yield* scope,
          databaseId,
          spec as { name: string; type: typeof spec.type; config?: store.ViewConfigInput },
        );
      }),
    ),

  "views.patch": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const { id, ...patch } = yield* decode(PatchViewInput, input);
        return yield* store.updateView(yield* PluginDatabase, yield* scope, id, patch as store.ViewPatch);
      }),
    ),

  "views.duplicate": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(IdInput, input);
        return yield* store.duplicateView(yield* PluginDatabase, yield* scope, body.id);
      }),
    ),

  "views.delete": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(IdInput, input);
        yield* store.deleteView(yield* PluginDatabase, yield* scope, body.id);
        return ok;
      }),
    ),

  /** Full-text search in one Space (hits carry `spaceId`), or across every Space the actor may read. */
  "search.query": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const q = yield* decode(SearchInput, { q: "", ...(input ?? {}) });
        const [sql, sc, inv] = yield* Effect.all([PluginDatabase, scope, CurrentInvocation]);
        if (q.spaceId) {
          if (!allowsSpace(sc, q.spaceId)) return yield* fail("space_forbidden", "space_forbidden");
          if (!(yield* validateSpaces([q.spaceId])).length) return yield* fail("space_forbidden", "space_forbidden");
        }
        const spaceIds = q.spaceId ? [q.spaceId] : yield* resolveSpaces(sql, sc, inv);
        const perSpace = yield* Effect.all(spaceIds.map((spaceId) => trash.search(sql, sc, spaceId, q.q, q)));
        return {
          hits: perSpace.flatMap((hits, i) => hits.map((h) => ({ ...h, spaceId: spaceIds[i]! }))),
        };
      }),
    ),

  /** Federated search across every space the actor may read (legacy `/federated-search`). */
  "search.federated": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const { query } = yield* decode(Schema.Struct({ query: Schema.String.pipe(Schema.maxLength(200)) }), { query: "", ...(input ?? {}) });
        const inv = yield* CurrentInvocation;
        const sql = yield* PluginDatabase;
        const results: { id: string; kind: "page" | "database"; title: string; snippet: string; spaceId: string; url: string }[] = [];
        // Spaces are independent → one query per space, issued concurrently.
        const sc = scopeOf(inv);
        const spaceIds = spacesOf(inv, sc.allSpaces ? yield* repo.spacesWithData(sql, sc) : undefined);
        const perSpace = yield* Effect.all(spaceIds.map((spaceId) => trash.search(sql, sc, spaceId, query, { limit: 10 })));
        for (let i = 0; i < perSpace.length; i++) {
          const spaceId = spaceIds[i];
          for (const h of perSpace[i])
            results.push({ id: h.id, kind: h.kind, title: h.title || "Untitled", snippet: h.snippet, spaceId, url: `/keypad/${h.id}` });
        }
        return { results };
      }),
    ),

  /**
   * Trash of one or several Spaces (default: every Space in scope). Records never move across Spaces, so
   * each item carries its `spaceId` and the UI groups by it.
   */
  "trash.list": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(TrashInput, input ?? {});
        const [sql, sc, inv] = yield* Effect.all([PluginDatabase, scope, CurrentInvocation]);
        const spaceIds = yield* resolveSpaces(sql, sc, inv, body.spaceIds);
        return { items: yield* trash.listTrash(sql, sc, spaceIds) };
      }),
    ),

  "trash.empty": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(TrashInput, input ?? {});
        const [sql, sc, inv] = yield* Effect.all([PluginDatabase, scope, CurrentInvocation]);
        const spaceIds = yield* resolveSpaces(sql, sc, inv, body.spaceIds);
        yield* trash.emptyTrash(sql, sc, spaceIds);
        return ok;
      }),
    ),

  /** Registers image metadata and returns a presigned PUT; the browser uploads straight to object storage. */
  "assets.create": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(CreateAssetInput, input);
        const type = body.contentType.split(";")[0].trim().toLowerCase();
        if (!IMAGE_TYPES.has(type)) return yield* new HostError({ code: "unsupported_media_type", message: "unsupported_media_type", retryable: false });
        if (body.size > MAX_ASSET_BYTES)
          return yield* new HostError({ code: "too_large", message: `Image exceeds ${MAX_ASSET_BYTES} bytes`, retryable: false });
        const sql = yield* PluginDatabase;
        const sc = yield* scope;
        const rec = body.recordId ? yield* repo.getRecord(sql, sc, body.recordId) : null;
        if (body.recordId && !rec) return yield* notFound();
        const spaceId = rec?.space_id ?? body.spaceId ?? sc.spaceIds[0];
        if (!spaceId) return yield* badRequest("space_required", "space_required: unattached assets need a Space");
        if (!rec && (!allowsSpace(sc, spaceId) || !(yield* validateSpaces([spaceId])).length)) return yield* fail("space_forbidden", "space_forbidden");
        const id = crypto.randomUUID();
        const key = `assets/${sc.workspaceId}/${id}`;
        yield* sql`insert into asset (id, workspace_id, space_id, record_id, name, content_type, size, key, created_by, created_at)
          values (${id}::uuid, ${sc.workspaceId}, ${spaceId}, ${body.recordId ?? null}, ${(body.name ?? "").slice(0, 200)}, ${type}, ${body.size}, ${key}, ${sc.actor}, ${new Date()})`;
        const client = yield* PluginClient;
        const presigned = yield* client.storage.presignPut(key, body.size, type);
        return { id, url: presigned.url, headers: presigned.headers, expiresAt: presigned.expiresAt };
      }),
    ),

  "assets.url": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(IdInput, input);
        const sc = yield* scope;
        const sql = yield* PluginDatabase;
        const rows = yield* sql<{
          key: string;
          content_type: string;
        }>`select key, content_type from asset where id = ${body.id}::uuid and workspace_id = ${sc.workspaceId} limit 1`;
        const a = rows[0];
        if (!a) return yield* notFound("asset");
        const client = yield* PluginClient;
        const presigned = yield* client.storage.presignGet(a.key);
        return { url: presigned.url, contentType: a.content_type, expiresAt: presigned.expiresAt };
      }),
    ),
};

export type KeypadHandlers = typeof handlers;
