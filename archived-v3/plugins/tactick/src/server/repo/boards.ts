import { Effect } from "effect";
import { ulid } from "ulid";
import { badRequest, conflict } from "../errors.js";
import type { Scope } from "../scope.js";
import type { Db, BoardRow } from "./shared.js";
import { toApi } from "../rows.js";
import { inList } from "../fragment.js";
import type { Board } from "../../shared/model.js";

export const DEFAULT_STATUSES = [
  { name: "Backlog", color: "#9ca3af", category: "backlog" },
  { name: "Todo", color: "#6b7280", category: "todo" },
  { name: "In Progress", color: "#f59e0b", category: "in_progress" },
  { name: "In Review", color: "#8b5cf6", category: "in_progress" },
  { name: "Done", color: "#22c55e", category: "done" },
  { name: "Canceled", color: "#ef4444", category: "canceled" },
] as const;
export const DEFAULT_TYPES = [
  { name: "Task", icon: "check-square", color: "#3b82f6" },
  { name: "Bug", icon: "bug", color: "#ef4444" },
  { name: "Feature", icon: "sparkles", color: "#8b5cf6" },
  { name: "Chore", icon: "wrench", color: "#6b7280" },
] as const;
export interface CreateBoardInput {
  spaceId: string;
  prefix: string;
  mode?: "task" | "todo";
  name: string;
  description?: string;
}

export function normalizePrefix(input: string): string {
  const prefix = input.trim().toUpperCase();
  if (!/^[A-Z][A-Z0-9]{0,9}$/.test(prefix)) throw new Error("Prefix must start with a letter and contain 1–10 letters or numbers");
  return prefix;
}
export function requireValidPrefix(prefix: string): Effect.Effect<string, any, never> {
  try {
    return Effect.succeed(normalizePrefix(prefix));
  } catch (cause) {
    return badRequest(cause instanceof Error ? cause.message : "Invalid prefix", "invalid_prefix");
  }
}
/** Internal sequencing/workspace ownership fields are never part of the client DTO. */
export const boardToApi = (row: BoardRow): Board => {
  const { next_sequence: _nextSequence, created_by: _createdBy, ...apiRow } = row;
  return toApi<Board>(apiRow);
};

export function listBoards(sql: Db, scope: Scope, spaceId: string | undefined, includeArchived: boolean): Effect.Effect<Board[], any, any> {
  return Effect.gen(function* () {
    const allowedSpace = scope.allSpaces ? sql`` : sql`and b.space_id in ${inList(scope.spaceIds)}`;
    const requestedSpace = spaceId && (scope.allSpaces || scope.spaceIds.includes(spaceId)) ? spaceId : undefined;
    const spaceFilter = requestedSpace ? sql`and b.space_id = ${requestedSpace}` : sql``;
    const rows = yield* sql<BoardRow & { ticket_count: string; open_ticket_count: string }>`
      select b.*,
        (select count(*) from ticket t where t.board_id = b.id) as ticket_count,
        (select count(*) from ticket t join status s on s.id = t.status_id where t.board_id = b.id and t.archived_at is null and s.category in ('backlog','todo','in_progress')) as open_ticket_count
      from board b
      where b.workspace_id = ${scope.workspaceId} ${allowedSpace} ${spaceFilter} ${includeArchived ? sql`` : sql`and b.archived_at is null`}
      order by b.created_at`;
    return rows.map((r) => ({ ...boardToApi(r), ticketCount: Number(r.ticket_count), openTicketCount: Number(r.open_ticket_count) }));
  });
}

export function createBoard(sql: Db, scope: Scope, input: CreateBoardInput): Effect.Effect<Board, any, any> {
  return Effect.gen(function* () {
    const prefix = yield* requireValidPrefix(input.prefix);
    const duplicate = yield* sql`select id from board where workspace_id = ${scope.workspaceId} and prefix = ${prefix}`;
    if (duplicate.length) return yield* conflict("a board with this prefix already exists");
    const id = ulid();
    return yield* sql.withTransaction(
      Effect.gen(function* () {
        const rows = yield* sql<BoardRow>`insert into board ${sql.insert({
          id,
          workspace_id: scope.workspaceId,
          space_id: input.spaceId,
          mode: input.mode ?? "task",
          prefix,
          name: input.name.trim(),
          description: input.description ?? "",
          created_by: scope.userId,
        })} returning *`;
        yield* sql`insert into status ${sql.insert(DEFAULT_STATUSES.map((s, i) => ({ id: ulid(), board_id: id, ...s, position: (i + 1) * 1000 })))}`;
        yield* sql`insert into ticket_type ${sql.insert(DEFAULT_TYPES.map((t, i) => ({ id: ulid(), board_id: id, ...t, position: (i + 1) * 1000 })))}`;
        return boardToApi(rows[0]);
      }),
    );
  });
}

export function updateBoard(sql: Db, board: BoardRow, patch: Record<string, unknown>): Effect.Effect<Board, any, any> {
  return Effect.gen(function* () {
    const allowed = ["name", "description", "space_id", "points_estimate_enabled", "time_estimate_enabled", "subtasks_enabled", "checklists_enabled"];
    const set: Record<string, unknown> = { updated_at: new Date() };
    for (const key of allowed) if (patch[key] !== undefined) set[key] = patch[key];
    if (typeof set.name === "string") set.name = set.name.trim();
    if (set.space_id) {
      const currentDefault = yield* sql`select board_id from space_default_board where workspace_id = ${board.workspace_id} and space_id = ${board.space_id}`;
      if (currentDefault[0]?.board_id === board.id) yield* sql`delete from space_default_board where workspace_id = ${board.workspace_id} and space_id = ${board.space_id}`;
    }
    const rows = yield* sql<BoardRow>`update board set ${sql.update(set)} where id = ${board.id} returning *`;
    return boardToApi(rows[0]);
  });
}
export function archiveBoard(sql: Db, board: BoardRow, restore: boolean): Effect.Effect<Board, any, any> {
  return Effect.map(
    sql<BoardRow>`update board set ${sql.update({ archived_at: restore ? null : new Date(), updated_at: new Date() })} where id = ${board.id} returning *`,
    (rows) => boardToApi(rows[0]),
  );
}
export function deleteBoard(sql: Db, board: BoardRow): Effect.Effect<{ ok: true }, any, any> {
  return Effect.as(sql`delete from board where id = ${board.id}`, { ok: true as const });
}
