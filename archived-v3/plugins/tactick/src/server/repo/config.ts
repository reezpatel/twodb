import { Effect } from "effect";
import { ulid } from "ulid";
import { badRequest, conflict, notFound } from "../errors.js";
import { assertInBoard, resolveBoard, type Db, type BoardRow } from "./shared.js";
import { snake, toApi, toApiList } from "../rows.js";
import type { CustomField, Label, LabelGroup, BoardConfig, Status, TicketType } from "../../shared/model.js";

// ── board config (one call for the UI) ─────────────────────────────────────────────────────────────────

export function getBoardConfig(sql: Db, board: BoardRow): Effect.Effect<BoardConfig, any, any> {
  return Effect.gen(function* () {
    const [statuses, ticketTypes, labelGroups, labels, fields] = yield* Effect.all([
      sql`select * from status where board_id = ${board.id} order by position`,
      sql`select * from ticket_type where board_id = ${board.id} order by position`,
      sql`select * from label_group where board_id = ${board.id} order by position`,
      sql`select * from label where board_id = ${board.id} order by name`,
      sql`select * from custom_field where board_id = ${board.id} order by position`,
    ]);
    const options = fields.length
      ? yield* sql`select * from custom_field_option where field_id in (select id from custom_field where board_id = ${board.id}) order by position`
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

// ── generic board-scoped CRUD ───────────────────────────────────────────────────────────────────────────

export interface CrudTable {
  table: string;
  /** kebab segment for `<what>_not_found` naming (e.g. "status", "label-group", "custom-field"). */
  singular: string;
  orderBy?: string;
  /** camelCase columns writable through create/update. */
  columns: readonly string[];
  /** jsonb columns that must be JSON.stringify'd on write. */
  json?: readonly string[];
  /** Foreign keys that must belong to the same board: camelCase column -> table. */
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

export const boardCrud = (o: CrudTable) => {
  const posCol = o.position === undefined ? "position" : o.position;
  const order = o.orderBy ?? posCol ?? "created_at";
  const checkFks = (sql: Db, boardId: string, input: Record<string, unknown>) =>
    Effect.forEach(Object.entries(o.fks ?? {}), ([col, table]) => assertInBoard(sql, table, input[col] as string | null | undefined, boardId, col), {
      discard: true,
    });

  const list = (sql: Db, board: BoardRow) =>
    Effect.map(
      sql`select * from ${sql(o.table)} where board_id = ${board.id} order by ${sql.literal(/^[a-z_]+$/.test(order) ? order : "created_at")}`,
      (rows) => toApiList(rows),
    );

  const create = (sql: Db, board: BoardRow, input: Record<string, unknown>, userId: string | null) =>
    Effect.gen(function* () {
      yield* checkFks(sql, board.id, input);
      const values: Record<string, unknown> = {
        id: ulid(),
        board_id: board.id,
        ...toColumns(input, o.columns, o.json),
        ...(o.onCreate?.({ userId }) ?? {}),
      };
      const row = yield* sql`insert into ${sql(o.table)} ${sql.insert(values)} returning *`;
      return toApi(row[0]);
    });

  const update = (sql: Db, board: BoardRow, id: string, input: Record<string, unknown>) =>
    Effect.gen(function* () {
      yield* checkFks(sql, board.id, input);
      const set = toColumns(input, o.columns, o.json);
      const rows = yield* sql`update ${sql(o.table)} set ${sql.update(set)} where id = ${id} and board_id = ${board.id} returning *`;
      if (!rows.length) return yield* notFound(o.singular);
      return toApi(rows[0]);
    });

  const remove = (sql: Db, board: BoardRow, id: string) =>
    Effect.flatMap(sql`select 1 from ${sql(o.table)} where id = ${id} and board_id = ${board.id} limit 1`, (rows) =>
      rows.length
        ? (sql`delete from ${sql(o.table)} where id = ${id}`.pipe(Effect.as({ ok: true as const })) as Effect.Effect<{ ok: true }, any, any>)
        : notFound(o.singular),
    );

  return { list, create, update, remove };
};

export { assertInBoard, badRequest, conflict, notFound, resolveBoard };
