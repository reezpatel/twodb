import { Effect } from "effect";
import { ulid } from "ulid";
import type { SqlClient } from "@effect/sql/SqlClient";
import type { Scope } from "../scope.js";
import { badRequest, notFound } from "../errors.js";
import { frag, inList, type Fragment } from "../fragment.js";
import { toApi, toApiList, type Row } from "../rows.js";
import type { Ticket, TicketFilters } from "../../shared/model.js";

export type Db = SqlClient;
export type { Scope };
export const tableRef = (sql: Db, table: string) => {
  if (!/^[a-z_]+$/.test(table)) throw new Error(`invalid table identifier: ${table}`);
  return sql(table);
};
const iso = (d: Date | string | null | undefined) => (d ? new Date(d).toISOString() : null);

export interface BoardRow extends Row {
  id: string;
  mode: "task" | "todo";
  workspace_id: string;
  space_id: string;
  prefix: string;
  name: string;
  next_sequence: number;
  points_estimate_enabled: boolean;
  time_estimate_enabled: boolean;
  subtasks_enabled: boolean;
  checklists_enabled: boolean;
  archived_at: Date | string | null;
}
export interface TicketRow extends Row {
  id: string;
  board_id: string;
  sequence_number: number;
  board_prefix: string;
  workspace_id: string;
  title: string;
  parent_id: string | null;
  assignee_user_id: string | null;
  status_id: string;
}

export const resolveBoard = (sql: Db, scope: Scope, ref: string): Effect.Effect<BoardRow, any, any> =>
  Effect.flatMap(
    sql<BoardRow>`select * from board where workspace_id = ${scope.workspaceId}
      and ${scope.allSpaces ? sql`true` : sql`space_id in ${inList(scope.spaceIds)}`}
      and (id = ${ref} or prefix = ${ref.toUpperCase()}) limit 1`,
    (rows) => (rows[0] ? Effect.succeed(rows[0]) : notFound("board")),
  );

const IDENT = /^([A-Za-z][A-Za-z0-9]*)-(\d+)$/;
export const resolveTicket = (sql: Db, scope: Scope, ref: string): Effect.Effect<TicketRow, any, any> => {
  const m = IDENT.exec(ref);
  const clause = m ? sql`board.prefix = ${m[1].toUpperCase()} and ticket.sequence_number = ${Number(m[2])}` : sql`ticket.id = ${ref}`;
  return Effect.flatMap(
    sql<TicketRow>`select ticket.*, board.prefix as board_prefix, board.workspace_id as workspace_id, board.space_id as space_id, board.name as board_name
      from ticket join board on board.id = ticket.board_id
      where board.workspace_id = ${scope.workspaceId} and ${scope.allSpaces ? sql`true` : sql`board.space_id in ${inList(scope.spaceIds)}`} and ${clause} limit 1`,
    (rows) => (rows[0] ? Effect.succeed(rows[0]) : notFound("ticket")),
  );
};

export const assertInBoard = (sql: Db, table: string, id: string | null | undefined, boardId: string, label = table) =>
  id
    ? Effect.flatMap(sql`select 1 from ${tableRef(sql, table)} where id = ${id} and board_id = ${boardId} limit 1`, (rows) =>
        rows.length ? Effect.void : badRequest(`${label} does not belong to this board`),
      )
    : Effect.void;

export const identifier = (t: { board_prefix: string; sequence_number: number }) => `${t.board_prefix}-${t.sequence_number}`;
const csv = (s?: string) =>
  s
    ? s
        .split(",")
        .map((x) => x.trim())
        .filter(Boolean)
    : undefined;

/** WHERE fragment for aliases `t` (ticket) and `s` (status). */
export function ticketFiltersSql(sql: Db, f: TicketFilters, boardPrefix: string): Fragment {
  const parts: Fragment[] = [];
  const list = (v?: string) => csv(v) ?? [];
  const orNone = (col: string, ids: string[]) => {
    const real = ids.filter((i) => i !== "none");
    const hasNone = ids.includes("none");
    if (hasNone && real.length) parts.push(sql`(t.${sql(col)} is null or t.${sql(col)} in ${inList(real)})`);
    else if (hasNone) parts.push(sql`t.${sql(col)} is null`);
    else parts.push(sql`t.${sql(col)} in ${inList(ids)}`);
  };
  const statuses = list(f.statusId);
  if (statuses.length) parts.push(sql`t.status_id in ${inList(statuses)}`);
  const categories = list(f.statusCategory);
  if (categories.length) parts.push(sql`s.category in ${inList(categories)}`);
  const assignees = list(f.assigneeUserId);
  if (assignees.length) orNone("assignee_user_id", assignees);
  const priorities = list(f.priority);
  if (priorities.length) orNone("priority", priorities);
  const types = list(f.typeId);
  if (types.length) orNone("type_id", types);
  if (f.parentId) parts.push(f.parentId === "none" ? sql`t.parent_id is null` : sql`t.parent_id = ${f.parentId}`);
  const labels = list(f.labelId);
  if (labels.length) parts.push(sql`t.id in (select ticket_id from ticket_label where label_id in ${inList(labels)})`);
  if (f.dueBefore) parts.push(sql`t.due_date <= ${f.dueBefore}`);
  if (f.dueAfter) parts.push(sql`t.due_date >= ${f.dueAfter}`);
  if (f.q) {
    const q = f.q.trim();
    const m = IDENT.exec(q);
    if (m && m[1].toUpperCase() === boardPrefix) parts.push(sql`t.sequence_number = ${Number(m[2])}`);
    else parts.push(sql`(t.title ilike ${`%${q.replace(/[%_]/g, "\\$&")}%`} or cast(t.sequence_number as text) = ${q})`);
  }
  parts.push(f.archived ? sql`t.archived_at is not null` : sql`t.archived_at is null`);
  return parts.length ? frag`(${frag.join(" and ", false)(parts)})` : frag`true`;
}

const SORTABLE: Record<string, string> = {
  position: "t.position",
  createdAt: "t.created_at",
  updatedAt: "t.updated_at",
  dueDate: "t.due_date",
  priority: "t.priority",
  title: "t.title",
  sequence: "t.sequence_number",
};
export function ticketSortSql(sql: Db, sort: string, dir: "asc" | "desc"): Fragment {
  const d = dir === "desc" ? "desc" : "asc";
  if (sort === "priority")
    return frag`case t.priority when 'urgent' then 0 when 'high' then 1 when 'medium' then 2 when 'low' then 3 else 4 end ${frag.literal(d)}, t.sequence_number asc`;
  const col = /^[a-z_.]+$/.test(SORTABLE[sort] ?? "") ? SORTABLE[sort]! : "t.position";
  return frag`${frag.literal(col)} ${frag.literal(d)}, t.sequence_number asc`;
}

export function hydrateTickets(sql: Db, boardPrefix: string, rows: readonly Row[]): Effect.Effect<Ticket[], any, any> {
  if (!rows.length) return Effect.succeed([]);
  const ids = rows.map((r) => r.id as string);
  return Effect.gen(function* () {
    const [labels, subs] = yield* Effect.all([
      sql<{ ticket_id: string; label_id: string }>`select ticket_id, label_id from ticket_label where ticket_id in ${inList(ids)}`,
      sql<{ parent_id: string; total: string; done: string }>`
        select t.parent_id, count(*) as total, count(*) filter (where s.category in ('done','canceled')) as done
        from ticket t join status s on s.id = t.status_id
        where t.parent_id in ${inList(ids)} and t.archived_at is null group by t.parent_id`,
    ]);
    const labelMap = new Map<string, string[]>();
    for (const l of labels) labelMap.set(l.ticket_id, [...(labelMap.get(l.ticket_id) ?? []), l.label_id]);
    const subMap = new Map(subs.map((s) => [s.parent_id, s]));
    return rows.map((r) => ({
      ...(toApi(r) as Ticket),
      identifier: `${boardPrefix}-${r.sequence_number}`,
      labelIds: labelMap.get(r.id) ?? [],
      subtaskCount: Number(subMap.get(r.id)?.total ?? 0),
      subtaskDoneCount: Number(subMap.get(r.id)?.done ?? 0),
    }));
  });
}

export const TICKET_PATCH_FIELDS = [
  "title",
  "description",
  "priority",
  "statusId",
  "typeId",
  "parentId",
  "assigneeUserId",
  "estimatePoints",
  "estimateMinutes",
  "startDate",
  "dueDate",
  "recurrenceRule",
  "position",
] as const;
export const FIELD_LABEL: Record<string, string> = {
  title: "title",
  description: "description",
  priority: "priority",
  statusId: "status",
  typeId: "type",
  parentId: "parent",
  assigneeUserId: "assignee",
  estimatePoints: "points",
  estimateMinutes: "time estimate",
  startDate: "start date",
  dueDate: "due date",
  recurrenceRule: "repeat",
};
export const logActivity = (sql: Db, scope: Scope, ticketId: string, action: string, field?: string, oldValue?: unknown, newValue?: unknown) =>
  sql`insert into ticket_activity ${sql.insert({
    id: ulid(),
    ticket_id: ticketId,
    user_id: scope.userId,
    action,
    field: field ?? null,
    old_value: oldValue == null ? null : String(oldValue),
    new_value: newValue == null ? null : String(newValue),
  })}`;
export const addWatcher = (sql: Db, ticketId: string, userId: string | null) =>
  userId ? sql`insert into ticket_watcher (ticket_id, user_id) values (${ticketId}, ${userId}) on conflict do nothing` : Effect.void;
export { iso, toApi, toApiList };
