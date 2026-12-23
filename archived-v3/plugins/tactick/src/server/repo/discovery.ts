import { Effect } from "effect";
import { badRequest } from "../errors.js";
import { frag, inList, type Fragment } from "../fragment.js";
import { allowsSpace, type Scope } from "../scope.js";
import { canRecur, nextRecurrence, smartRange, toDayKey } from "../../shared/recurrence.js";
import type { CrossBoardTicket, SmartList, SmartListResult } from "../../shared/model.js";
import { resolveTicket, type BoardRow, type Db } from "./shared.js";
import { createTicketRow } from "./tickets.js";

const SMART = ["today", "tomorrow", "week", "month", "all", "completed"] as const;
type Row = Record<string, any>;

function scopeSql(sc: Scope): Fragment {
  if (sc.allSpaces) return frag`true`;
  return frag`b.space_id in ${inList(sc.spaceIds)}`;
}
function smartSql(smart: SmartList, now: Date): Fragment {
  if (smart === "completed") return frag`t.parent_id is null and s.category in ('done','canceled')`;
  if (smart === "all") return frag`t.parent_id is null and s.category not in ('done','canceled')`;
  const range = smartRange(now, smart)!;
  const parts: Fragment[] = [frag`t.due_date is not null`, frag`t.parent_id is null`, frag`s.category not in ('done','canceled')`];
  if (range.after) parts.push(frag`t.due_date >= ${range.after}`);
  if (range.before) parts.push(frag`t.due_date <= ${range.before}`);
  return frag`${frag.join(" and ", false)(parts)}`;
}

function queryRows(sql: Db, sc: Scope, smart: SmartList, now: Date): Effect.Effect<readonly Row[], any, never> {
  return sql<Row>`select t.*, to_char(t.start_date, 'YYYY-MM-DD') as start_date, to_char(t.due_date, 'YYYY-MM-DD') as due_date, b.prefix as board_prefix, b.name as board_name, b.mode as board_mode,
    b.space_id as space_id, s.category as status_category, s.name as status_name
    from ticket t join board b on b.id = t.board_id join status s on s.id = t.status_id
    where b.workspace_id = ${sc.workspaceId} and ${scopeSql(sc)} and b.archived_at is null
      and t.archived_at is null and ${smartSql(smart, now)}
    order by t.due_date asc nulls last, t.updated_at desc limit 5000`;
}
function toApi(row: Row): CrossBoardTicket {
  return {
    id: row.id,
    boardId: row.board_id,
    identifier: `${row.board_prefix}-${row.sequence_number}`,
    sequenceNumber: Number(row.sequence_number),
    typeId: row.type_id,
    statusId: row.status_id,
    parentId: row.parent_id,
    assigneeUserId: row.assignee_user_id,
    title: row.title,
    description: row.description,
    priority: row.priority,
    estimatePoints: row.estimate_points == null ? null : Number(row.estimate_points),
    estimateMinutes: row.estimate_minutes,
    startDate: row.start_date ? String(row.start_date).slice(0, 10) : null,
    dueDate: row.due_date ? String(row.due_date).slice(0, 10) : null,
    recurrenceRule: row.recurrence_rule,
    position: Number(row.position),
    archivedAt: row.archived_at ? new Date(row.archived_at).toISOString() : null,
    labelIds: [],
    subtaskCount: 0,
    subtaskDoneCount: 0,
    createdAt: new Date(row.created_at).toISOString(),
    updatedAt: new Date(row.updated_at).toISOString(),
    boardPrefix: row.board_prefix,
    boardName: row.board_name,
    boardMode: row.board_mode,
    spaceId: row.space_id,
    statusCategory: row.status_category,
    statusName: row.status_name,
  };
}

/** One RPC returns counts and the selected list, avoiding six UI requests per navigation. */
export function smartTickets(sql: Db, sc: Scope, smart: SmartList, spaceIds?: readonly string[], now = new Date()): Effect.Effect<SmartListResult, any, any> {
  return Effect.gen(function* () {
    const selected = spaceIds?.filter((id) => allowsSpace(sc, id));
    const narrowed: Scope = spaceIds?.length ? { ...sc, allSpaces: false, spaceIds: selected ?? [] } : sc;
    const results = yield* Effect.forEach(SMART, (key) => queryRows(sql, narrowed, key, now));
    const unique = new Map<string, Row>();
    for (const rows of results) for (const row of rows) unique.set(row.id, row);
    const ids = [...unique.keys()];
    const labels = ids.length ? yield* sql<{ ticket_id: string; label_id: string }>`select ticket_id, label_id from ticket_label where ticket_id in ${inList(ids)}` : [];
    const byTicket = new Map<string, string[]>();
    for (const label of labels) byTicket.set(label.ticket_id, [...(byTicket.get(label.ticket_id) ?? []), label.label_id]);
    const items = results[SMART.indexOf(smart)].map((row) => ({ ...toApi(row), labelIds: byTicket.get(row.id) ?? [] }));
    return { items, counts: Object.fromEntries(SMART.map((key, index) => [key, results[index].length])) as SmartListResult["counts"] };
  });
}

export function calendarTickets(sql: Db, sc: Scope, from: string, to: string, spaceIds?: readonly string[]): Effect.Effect<CrossBoardTicket[], any, any> {
  return Effect.gen(function* () {
    const narrowed: Scope = spaceIds?.length ? { ...sc, allSpaces: false, spaceIds: spaceIds.filter((id) => allowsSpace(sc, id)) } : sc;
    const rows = yield* sql<Row>`select t.*, to_char(t.start_date, 'YYYY-MM-DD') as start_date, to_char(t.due_date, 'YYYY-MM-DD') as due_date, b.prefix as board_prefix, b.name as board_name, b.mode as board_mode,
      b.space_id as space_id, s.category as status_category, s.name as status_name
      from ticket t join board b on b.id = t.board_id join status s on s.id = t.status_id
      where b.workspace_id = ${sc.workspaceId} and ${scopeSql(narrowed)} and b.archived_at is null
        and t.archived_at is null and t.parent_id is null and t.due_date >= ${from} and t.due_date <= ${to}
      order by t.due_date, t.position limit 5000`;
    return rows.map(toApi);
  });
}

/** Moving to/from a terminal status is completion for both task and todo boards. */
export function completeTicket(sql: Db, sc: Scope, ref: string, done: boolean): Effect.Effect<{ ticket: CrossBoardTicket; spawned: CrossBoardTicket | null }, any, any> {
  return sql.withTransaction(Effect.gen(function* () {
    const resolved = yield* resolveTicket(sql, sc, ref);
    const locked = yield* sql<Row>`select * from ticket where id = ${resolved.id} for update`;
    if (!locked[0]) return yield* badRequest("ticket not found");
    const ticket: typeof resolved = { ...resolved, ...locked[0] };
    const boardRows = yield* sql<BoardRow>`select * from board where id = ${ticket.board_id}`;
    const board = boardRows[0];
    if (!board) return yield* badRequest("board not found");
    const statuses = yield* sql<Row>`select * from status where board_id = ${ticket.board_id} order by position`;
    const doneStatus = statuses.find((s) => s.category === "done") ?? statuses.find((s) => s.category === "canceled");
    const openStatus = statuses.find((s) => s.category === "todo") ?? statuses.find((s) => s.category === "backlog") ?? statuses[0];
    const target = done ? doneStatus : openStatus;
    if (!target) return yield* badRequest("board has no suitable status");
    const wasDone = statuses.some((s) => s.id === ticket.status_id && ["done", "canceled"].includes(s.category));
    let spawnedId: string | null = null;
    if (done && !wasDone) {
      const completed = yield* sql<{ count: string }>`select count(*) as count from ticket t join status s on s.id = t.status_id
        where t.board_id = ${ticket.board_id} and t.title = ${ticket.title} and t.recurrence_rule = ${ticket.recurrence_rule}
          and s.category in ('done','canceled')`;
      if (ticket.recurrence_rule && canRecur(ticket.recurrence_rule, Number(completed[0]?.count ?? 0) + 1)) {
        const anchorDate = ticket.due_date ? (yield* sql<{ value: string }>`select to_char(${ticket.due_date}::date, 'YYYY-MM-DD') as value`)[0]?.value : null;
        const anchor = anchorDate ?? toDayKey(new Date());
        const next = nextRecurrence(ticket.recurrence_rule, anchor);
        const rule = ticket.recurrence_rule?.match(/(?:^|;)UNTIL=(\d{4}-\d{2}-\d{2})/)?.[1];
        if (next && (!rule || next <= rule)) {
          const labels = yield* sql<{ label_id: string }>`select label_id from ticket_label where ticket_id = ${ticket.id}`;
          const child = yield* createTicketRow(sql, sc, board, {
            title: ticket.title,
            description: ticket.description,
            typeId: ticket.type_id,
            assigneeUserId: ticket.assignee_user_id,
            priority: ticket.priority,
            estimatePoints: ticket.estimate_points,
            estimateMinutes: ticket.estimate_minutes,
            startDate: ticket.start_date ? (yield* sql<{ value: string }>`select to_char(${ticket.start_date}::date, 'YYYY-MM-DD') as value`)[0]?.value ?? null : null,
            dueDate: next,
            recurrenceRule: ticket.recurrence_rule,
            labelIds: labels.map((l) => l.label_id),
          });
          spawnedId = child.id;
        }
      }
      }
    yield* sql`update ticket set status_id = ${target.id}, updated_at = ${new Date()} where id = ${ticket.id}`;
    const get = (id: string) => sql<Row>`select t.*, to_char(t.start_date, 'YYYY-MM-DD') as start_date, to_char(t.due_date, 'YYYY-MM-DD') as due_date, b.prefix as board_prefix, b.name as board_name, b.mode as board_mode, b.space_id as space_id,
      s.category as status_category, s.name as status_name from ticket t join board b on b.id = t.board_id join status s on s.id = t.status_id where t.id = ${id}`;
    const updated = yield* get(ticket.id);
    const spawned = spawnedId ? yield* get(spawnedId) : null;
    return { ticket: toApi(updated[0]), spawned: spawned?.[0] ? toApi(spawned[0]) : null };
  }));
}
