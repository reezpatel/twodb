import { Effect } from "effect";
import { ulid } from "ulid";
import { badRequest, conflict, notFound } from "../errors.js";
import { assertInProject, resolveProject, type Db, type ProjectRow } from "./shared.js";
import { snake, toApi, toApiList } from "../rows.js";
import type { CustomField, Label, LabelGroup, ProjectConfig, Status, TicketType } from "../../shared/model.js";

// ── project config (one call for the UI) ─────────────────────────────────────────────────────────────────

export function getProjectConfig(sql: Db, project: ProjectRow): Effect.Effect<ProjectConfig, any, any> {
  return Effect.gen(function* () {
    const [statuses, ticketTypes, labelGroups, labels, fields] = yield* Effect.all([
      sql`select * from status where project_id = ${project.id} order by position`,
      sql`select * from ticket_type where project_id = ${project.id} order by position`,
      sql`select * from label_group where project_id = ${project.id} order by position`,
      sql`select * from label where project_id = ${project.id} order by name`,
      sql`select * from custom_field where project_id = ${project.id} order by position`,
    ]);
    const options = fields.length
      ? yield* sql`select * from custom_field_option where field_id in (select id from custom_field where project_id = ${project.id}) order by position`
      : [];
    return {
      statuses: toApiList<Status>(statuses),
      ticketTypes: toApiList<TicketType>(ticketTypes),
      labelGroups: toApiList<LabelGroup>(labelGroups),
      labels: toApiList<Label>(labels),
      customFields: (fields as any[]).map((f) => ({
        ...toApi<CustomField>(f),
        options: (options as any[]).filter((o) => o.field_id === f.id).map((o) => toApi(o)),
      })),
    };
  });
}

// ── generic project-scoped CRUD ───────────────────────────────────────────────────────────────────────────

export interface CrudTable {
  table: string;
  /** kebab segment for `<what>_not_found` naming (e.g. "status", "label-group", "custom-field"). */
  singular: string;
  orderBy?: string;
  /** camelCase columns writable through create/update. */
  columns: readonly string[];
  /** jsonb columns that must be JSON.stringify'd on write. */
  json?: readonly string[];
  /** Foreign keys that must belong to the same project: camelCase column -> table. */
  fks?: Record<string, string>;
  /** Extra columns inserted on create. */
  onCreate?: (scope: { userId: string | null }) => Record<string, unknown>;
  /** Position column (default "position"); pass null if none. */
  position?: string | null;
}

const toColumns = (input: Record<string, unknown>, columns: readonly string[], json?: readonly string[]) => {
  const out: Record<string, unknown> = {};
  for (const c of columns) if (input[c] !== undefined) out[snake(c)] = json?.includes(c) ? JSON.stringify(input[c]) : input[c];
  return out;
};

export const projectCrud = (o: CrudTable) => {
  const posCol = o.position === undefined ? "position" : o.position;
  const order = o.orderBy ?? posCol ?? "created_at";
  const checkFks = (sql: Db, projectId: string, input: Record<string, unknown>) =>
    Effect.forEach(Object.entries(o.fks ?? {}), ([col, table]) => assertInProject(sql, table, input[col] as string | null | undefined, projectId, col), {
      discard: true,
    });

  const list = (sql: Db, project: ProjectRow) =>
    Effect.map(
      sql`select * from ${sql(o.table)} where project_id = ${project.id} order by ${sql.literal(/^[a-z_]+$/.test(order) ? order : "created_at")}`,
      (rows) => toApiList(rows),
    );

  const create = (sql: Db, project: ProjectRow, input: Record<string, unknown>, userId: string | null) =>
    Effect.gen(function* () {
      yield* checkFks(sql, project.id, input);
      const values: Record<string, unknown> = {
        id: ulid(),
        project_id: project.id,
        ...toColumns(input, o.columns, o.json),
        ...(o.onCreate?.({ userId }) ?? {}),
      };
      const row = yield* sql`insert into ${sql(o.table)} ${sql.insert(values)} returning *`;
      return toApi(row[0]);
    });

  const update = (sql: Db, project: ProjectRow, id: string, input: Record<string, unknown>) =>
    Effect.gen(function* () {
      yield* checkFks(sql, project.id, input);
      const set = toColumns(input, o.columns, o.json);
      const rows = yield* sql`update ${sql(o.table)} set ${sql.update(set)} where id = ${id} and project_id = ${project.id} returning *`;
      if (!rows.length) return yield* notFound(o.singular);
      return toApi(rows[0]);
    });

  const remove = (sql: Db, project: ProjectRow, id: string) =>
    Effect.flatMap(sql`select 1 from ${sql(o.table)} where id = ${id} and project_id = ${project.id} limit 1`, (rows) =>
      rows.length
        ? (sql`delete from ${sql(o.table)} where id = ${id}`.pipe(Effect.as({ ok: true as const })) as Effect.Effect<{ ok: true }, any, any>)
        : notFound(o.singular),
    );

  return { list, create, update, remove };
};

export { assertInProject, badRequest, conflict, notFound, resolveProject };
