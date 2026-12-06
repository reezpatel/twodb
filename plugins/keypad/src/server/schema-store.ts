import { Effect } from "effect";
import type { Field, FieldType, View, ViewConfig, ViewType } from "../shared/model.js";
import { PHYSICAL_FIELD_TYPES } from "../shared/model.js";
import { badRequest, fail, notFound } from "./errors.js";
import type { Scope } from "./scope.js";
import { frag } from "./domain/fragment.js";
import { addColumn, dropColumn, readColumn, replaceColumn, tableRef } from "./domain/dynamic-table.js";
import type { FieldDef } from "./domain/field-def.js";
import { renameProp } from "./domain/formula.js";
import { convertValues, defaultStatusOptions } from "./domain/values.js";
import {
  assertDatabase,
  fieldDtos,
  insertField,
  insertView,
  loadCatalog,
  loadFields,
  now,
  requireField,
  rowToField,
  toView,
  type Db,
  type DatabaseRecordRow,
  type DatabaseViewRow,
  type FieldSpec,
} from "./repository.js";

function normalizeConfig(type: FieldType, config: FieldDef["config"] | undefined): FieldDef["config"] {
  const c: FieldDef["config"] = { ...(config ?? {}) };
  if ((type === "select" || type === "multi_select") && !c.options) c.options = [];
  if (type === "status" && !c.options?.length) c.options = defaultStatusOptions();
  if (type === "number" && !c.number) c.number = { format: "number" };
  if (type === "formula" && !c.formula) c.formula = { expression: "" };
  return c;
}

const json = (value: unknown) => JSON.stringify(value);
const SYSTEM_TYPES: ReadonlySet<string> = new Set(["title", "created_time", "updated_time", "created_by"]);

/** Schema-decoded inputs are deeply readonly; the stores only read them. */
export type Mutable<T> = { -readonly [K in keyof T]: T[K] extends object ? Mutable<T[K]> : T[K] };
export type FieldConfigInput = Mutable<FieldDef["config"]>;
export type ViewConfigInput = Mutable<ViewConfig>;

export interface CreateFieldSpec {
  name: string;
  type: FieldType;
  config?: FieldConfigInput;
  position?: number;
  twoWay?: boolean;
  reverseName?: string;
}

export const createField = (sql: Db, scope: Scope, databaseId: string, spec: CreateFieldSpec): Effect.Effect<Field, any, any> =>
  Effect.gen(function* () {
    const db = yield* assertDatabase(sql, scope, databaseId);
    if (SYSTEM_TYPES.has(spec.type)) return yield* badRequest("system_field_type");
    const config = normalizeConfig(spec.type, spec.config);
    const spaceId = db.space_id;

    const id = yield* sql.withTransaction(
      Effect.gen(function* () {
        if (spec.type === "relation") {
          const target = config.relation?.databaseId;
          if (!target) return yield* badRequest("relation_target_required");
          const targetDb = yield* assertDatabase(sql, scope, target);
          // Relations never cross Spaces: the target's rows would be invisible from this Space.
          if (targetDb.space_id !== spaceId) return yield* badRequest("relation_across_spaces");
          const fieldId = crypto.randomUUID();
          let reverseFieldId: string | null = null;
          if (spec.twoWay) {
            reverseFieldId = crypto.randomUUID();
            const source = yield* assertDatabase(sql, scope, databaseId);
            yield* insertField(
              sql,
              scope,
              targetDb.id,
              {
                id: reverseFieldId,
                name: spec.reverseName?.trim() || `Related ${source.title || "Untitled"}`,
                type: "relation",
                config: { relation: { databaseId, reverseFieldId: fieldId } },
              },
              targetDb.space_id,
            );
          }
          config.relation = { ...config.relation!, databaseId: target, reverseFieldId };
          yield* insertField(sql, scope, databaseId, { id: fieldId, name: spec.name, type: spec.type, config, position: spec.position }, spaceId);
          return fieldId;
        }
        const f = yield* insertField(sql, scope, databaseId, { name: spec.name, type: spec.type, config, position: spec.position }, spaceId);
        return f.id;
      }),
    );
    const catalog = yield* loadCatalog(sql, scope.workspaceId, databaseId);
    return fieldDtos(catalog, databaseId).find((f) => f.id === id)!;
  });

export interface FieldPatch {
  name?: string;
  type?: FieldType;
  config?: FieldConfigInput;
  position?: number;
}

export const updateField = (sql: Db, scope: Scope, fieldId: string, patch: FieldPatch): Effect.Effect<Field, any, any> =>
  Effect.gen(function* () {
    const field = yield* requireField(sql, scope, fieldId);
    const databaseId = field.databaseId;
    const db = yield* assertDatabase(sql, scope, databaseId);
    const spaceId = db.space_id;

    yield* sql.withTransaction(
      Effect.gen(function* () {
        let type = field.type;
        let config: FieldDef["config"] = patch.config ? { ...field.config, ...patch.config } : field.config;

        if (patch.type && patch.type !== field.type) {
          if (SYSTEM_TYPES.has(patch.type)) return yield* badRequest("system_field_type");
          type = patch.type;
          const target = normalizeConfig(type, patch.config ?? (type === "relation" ? field.config : {}));
          if (type === "relation") {
            if (!target.relation?.databaseId) return yield* badRequest("relation_target_required");
            if ((yield* assertDatabase(sql, scope, target.relation.databaseId)).space_id !== spaceId) return yield* badRequest("relation_across_spaces");
          }
          if (field.type === "relation" && field.config.relation?.reverseFieldId) yield* deleteReverse(sql, scope, field);

          const fromPhysical = PHYSICAL_FIELD_TYPES.has(field.type);
          const toPhysical = PHYSICAL_FIELD_TYPES.has(type);
          if (fromPhysical && toPhysical) {
            const rows = yield* readColumn(sql, databaseId, fieldId);
            const converted = convertValues(field, type, target, [...rows]);
            config = converted.config;
            yield* replaceColumn(sql, databaseId, fieldId, type, converted.rows);
          } else if (fromPhysical) {
            config = target;
            yield* dropColumn(sql, databaseId, fieldId);
          } else {
            config = target;
            if (toPhysical) yield* addColumn(sql, databaseId, fieldId, type);
          }
          if (type === "relation") config.relation = { ...config.relation!, reverseFieldId: null };
        } else if (patch.config?.relation?.databaseId && patch.config.relation.databaseId !== field.config.relation?.databaseId) {
          // Re-pointing an existing relation: same rule, the target stays inside the Space.
          if ((yield* assertDatabase(sql, scope, patch.config.relation.databaseId)).space_id !== spaceId) return yield* badRequest("relation_across_spaces");
        }

        // Removing select options clears them from stored values.
        if (patch.config?.options && (type === "select" || type === "status" || type === "multi_select") && type === field.type) {
          const keep = patch.config.options.map((o) => o.id);
          const col = frag`"${fieldId}"`;
          if (type === "multi_select") {
            yield* sql`update ${tableRef(databaseId)} set ${col} = nullif(array(select e from unnest(${col}) e where e = any(${keep}::text[])), '{}') where ${col} is not null`;
          } else {
            yield* sql`update ${tableRef(databaseId)} set ${col} = null where ${col} is not null and not (${col} = any(${keep}::text[]))`;
          }
        }

        const name = patch.name?.trim() ? patch.name.trim().slice(0, 200) : field.name;
        yield* sql`update database_record set title = ${name}, config = ${json({ ...config, type })}::jsonb,
          position = coalesce(${patch.position ?? null}, position), updated_at = ${now()}, updated_by = ${scope.actor}
          where id = ${fieldId}::uuid`;

        if (name !== field.name) yield* rewriteFormulas(sql, databaseId, field.name, name);
      }),
    );

    const catalog = yield* loadCatalog(sql, scope.workspaceId, databaseId);
    return fieldDtos(catalog, databaseId).find((f) => f.id === fieldId)!;
  });

/** Keeps prop("Old name") references working after a rename. */
const rewriteFormulas = (sql: Db, databaseId: string, oldName: string, newName: string) =>
  Effect.flatMap(loadFields(sql, databaseId), (fields) =>
    Effect.forEach(
      fields,
      (f) => {
        const expr = f.config.formula?.expression;
        if (f.type !== "formula" || !expr) return Effect.void;
        const next = renameProp(expr, oldName, newName);
        if (next === expr) return Effect.void;
        return Effect.asVoid(
          sql`update database_record set config = ${json({ ...f.config, formula: { expression: next }, type: "formula" })}::jsonb where id = ${f.id}::uuid`,
        );
      },
      { discard: true },
    ),
  );

function deleteReverse(sql: Db, scope: Scope, field: FieldDef) {
  return Effect.gen(function* () {
    const reverseId = field.config.relation?.reverseFieldId;
    const target = field.config.relation?.databaseId;
    if (!reverseId || !target) return;
    yield* sql`delete from database_record where id = ${reverseId}::uuid and kind = 'field' and workspace_id = ${scope.workspaceId}`;
    yield* dropColumn(sql, target, reverseId);
  });
}

export const deleteField = (sql: Db, scope: Scope, fieldId: string) =>
  Effect.gen(function* () {
    const field = yield* requireField(sql, scope, fieldId);
    yield* sql.withTransaction(
      Effect.gen(function* () {
        if (field.type === "relation") {
          // Detach the partner instead of deleting it: it becomes a one-way relation.
          const reverseId = field.config.relation?.reverseFieldId;
          if (reverseId) {
            const partner = yield* sql<DatabaseRecordRow>`select * from database_record where id = ${reverseId}::uuid limit 1`;
            const p = partner[0];
            if (p) {
              const pf = rowToField(p);
              yield* sql`update database_record set config = ${json({ ...pf.config, relation: { ...pf.config.relation!, reverseFieldId: null }, type: "relation" })}::jsonb where id = ${reverseId}::uuid`;
            }
          }
        }
        yield* sql`delete from database_record where id = ${fieldId}::uuid`;
        yield* dropColumn(sql, field.databaseId, fieldId);
      }),
    );
  });

// ---------------------------------------------------------------------------
// Views
// ---------------------------------------------------------------------------

export const createView = (
  sql: Db,
  scope: Scope,
  databaseId: string,
  spec: { name: string; type: ViewType; config?: ViewConfig },
): Effect.Effect<View, any, never> =>
  Effect.gen(function* () {
    yield* assertDatabase(sql, scope, databaseId);
    const config: ViewConfig = { ...(spec.config ?? {}) };
    if ((spec.type === "kanban" && !config.groupBy) || (spec.type === "calendar" && !config.calendar?.dateFieldId)) {
      const fields = yield* loadFields(sql, databaseId);
      if (spec.type === "kanban" && !config.groupBy) {
        const g = fields.find((f) => f.type === "status") ?? fields.find((f) => f.type === "select") ?? fields.find((f) => f.type === "multi_select");
        if (g) config.groupBy = { fieldId: g.id };
      }
      if (spec.type === "calendar" && !config.calendar?.dateFieldId) {
        const d = fields.find((f) => f.type === "date");
        config.calendar = { dateFieldId: d?.id ?? null };
      }
    }
    const id = yield* insertView(sql, scope, databaseId, { name: spec.name, type: spec.type, config: config as Record<string, unknown> });
    const rows = yield* sql<DatabaseViewRow>`select * from database_view where id = ${id}::uuid`;
    return toView(rows[0]!);
  });

const requireView = (sql: Db, scope: Scope, viewId: string) =>
  Effect.gen(function* () {
    const rows = yield* sql<DatabaseViewRow>`select * from database_view where id = ${viewId}::uuid and workspace_id = ${scope.workspaceId} limit 1`;
    const v = rows[0];
    if (!v) return yield* notFound("view");
    yield* assertDatabase(sql, scope, v.database_id);
    return v;
  });

export const getView = (sql: Db, scope: Scope, viewId: string) => Effect.map(requireView(sql, scope, viewId), toView);

export interface ViewPatch {
  name?: string;
  type?: ViewType;
  config?: ViewConfigInput;
  position?: number;
}

export const updateView = (sql: Db, scope: Scope, viewId: string, patch: ViewPatch): Effect.Effect<View, any, any> =>
  Effect.gen(function* () {
    yield* requireView(sql, scope, viewId);
    const set: Record<string, unknown> = { updated_at: now() };
    if (patch.name?.trim()) set.name = patch.name.trim().slice(0, 100);
    if (patch.type) set.type = patch.type;
    if (patch.position !== undefined) set.position = patch.position;
    const configSql = patch.config ? frag`config = ${json(patch.config)}::jsonb, ` : frag``;
    const rows = yield* sql<DatabaseViewRow>`update database_view set ${configSql}${sql.update(set)} where id = ${viewId}::uuid returning *`;
    return toView(rows[0]!);
  });

export const deleteView = (sql: Db, scope: Scope, viewId: string) =>
  Effect.gen(function* () {
    const v = yield* requireView(sql, scope, viewId);
    const count = yield* sql<{ n: string }>`select count(*) as n from database_view where database_id = ${v.database_id}::uuid`;
    if (Number(count[0]?.n ?? 0) <= 1) return yield* fail("last_view", "A database needs at least one view");
    yield* sql`delete from database_view where id = ${viewId}::uuid`;
  });

export const duplicateView = (sql: Db, scope: Scope, viewId: string) =>
  Effect.flatMap(requireView(sql, scope, viewId), (v) =>
    createView(sql, scope, v.database_id, { name: `${v.name} copy`, type: v.type as ViewType, config: v.config as ViewConfig }),
  );
