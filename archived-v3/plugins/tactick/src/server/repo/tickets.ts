import { Effect } from "effect";
import { ulid } from "ulid";
import { badRequest } from "../errors.js";
import type { Scope } from "../scope.js";
import {
  addWatcher,
  assertInBoard,
  hydrateTickets,
  logActivity,
  resolveTicket,
  FIELD_LABEL,
  TICKET_PATCH_FIELDS,
  ticketFiltersSql,
  ticketSortSql,
  type Db,
  type BoardRow,
  type TicketRow,
} from "./shared.js";
import { toApi, toApiList, toColumns } from "../rows.js";
import type { Ticket, TicketDetail, TicketFilters } from "../../shared/model.js";

export interface CreateTicketInput {
  title: string;
  description?: string;
  statusId?: string;
  typeId?: string | null;
  parentId?: string | null;
  assigneeUserId?: string | null;
  priority?: string | null;
  estimatePoints?: number | null;
  estimateMinutes?: number | null;
  startDate?: string | null;
  dueDate?: string | null;
  recurrenceRule?: string | null;
  labelIds?: string[];
}

export function createTicketRow(sql: Db, scope: Scope, board: BoardRow, input: CreateTicketInput): Effect.Effect<TicketRow, any, any> {
  return Effect.gen(function* () {
    yield* assertInBoard(sql, "ticket_type", input.typeId, board.id);
    for (const l of input.labelIds ?? []) yield* assertInBoard(sql, "label", l, board.id);
    if (input.parentId) {
      const parent = yield* sql`select id, parent_id from ticket where id = ${input.parentId} and board_id = ${board.id} limit 1`;
      if (!parent[0]) return yield* badRequest("parent ticket not found in this board");
      if (parent[0].parent_id) return yield* badRequest("sub-tasks can only be one level deep");
      if (!board.subtasks_enabled) return yield* badRequest("sub-tasks are disabled for this board");
    }
    let statusId = input.statusId;
    if (statusId) yield* assertInBoard(sql, "status", statusId, board.id);
    else {
      const first =
        (yield* sql<{ id: string }>`select id from status where board_id = ${board.id} and category in ('backlog','todo') order by position limit 1`)[0] ??
        (yield* sql<{ id: string }>`select id from status where board_id = ${board.id} order by position limit 1`)[0];
      if (!first) return yield* badRequest("board has no statuses");
      statusId = first.id;
    }
    return yield* sql.withTransaction(
      Effect.gen(function* () {
        const seq = yield* sql`update board set next_sequence = next_sequence + 1 where id = ${board.id} returning next_sequence`;
        const sequenceNumber = Number(seq[0].next_sequence) - 1;
        const max = yield* sql`select coalesce(max(position), 0) as m from ticket where board_id = ${board.id} and status_id = ${statusId}`;
        const row = yield* sql<TicketRow>`insert into ticket ${sql.insert({
          id: ulid(),
          board_id: board.id,
          sequence_number: sequenceNumber,
          type_id: input.typeId ?? null,
          status_id: statusId,
          parent_id: input.parentId ?? null,
          assignee_user_id: input.assigneeUserId ?? null,
          title: input.title || "Untitled",
          description: input.description ?? "",
          priority: input.priority ?? null,
          estimate_points: input.estimatePoints ?? null,
          estimate_minutes: input.estimateMinutes ?? null,
          start_date: input.startDate ?? null,
          due_date: input.dueDate ?? null,
          recurrence_rule: input.recurrenceRule ?? null,
          position: Number(max[0]?.m ?? 0) + 1000,
          created_by: scope.userId,
        })} returning *`;
        if (input.labelIds?.length)
          yield* sql`insert into ticket_label ${sql.insert(input.labelIds.map((label_id) => ({ ticket_id: row[0].id, label_id })))} on conflict do nothing`;
        yield* logActivity(sql, scope, row[0].id, "created");
        yield* addWatcher(sql, row[0].id, scope.userId);
        yield* addWatcher(sql, row[0].id, input.assigneeUserId ?? null);
        return row[0];
      }),
    );
  });
}

export interface TicketPatch {
  title?: string;
  description?: string;
  priority?: string | null;
  statusId?: string;
  typeId?: string | null;
  parentId?: string | null;
  assigneeUserId?: string | null;
  estimatePoints?: number | null;
  estimateMinutes?: number | null;
  startDate?: string | null;
  dueDate?: string | null;
  recurrenceRule?: string | null;
  position?: number;
  labelIds?: string[];
}

export function applyTicketPatch(sql: Db, scope: Scope, ticket: TicketRow, patch: TicketPatch): Effect.Effect<TicketRow, any, any> {
  return Effect.gen(function* () {
    const boardId = ticket.board_id;
    yield* assertInBoard(sql, "status", patch.statusId, boardId);
    yield* assertInBoard(sql, "ticket_type", patch.typeId, boardId);
    for (const l of patch.labelIds ?? []) yield* assertInBoard(sql, "label", l, boardId);
    if (patch.parentId) {
      if (patch.parentId === ticket.id) return yield* badRequest("a ticket cannot be its own parent");
      const parent = yield* sql`select id, parent_id from ticket where id = ${patch.parentId} and board_id = ${boardId} limit 1`;
      if (!parent[0]) return yield* badRequest("parent ticket not found in this board");
      if (parent[0].parent_id) return yield* badRequest("sub-tasks can only be one level deep");
      const kids = yield* sql`select id from ticket where parent_id = ${ticket.id} limit 1`;
      if (kids.length) return yield* badRequest("a ticket with sub-tasks cannot become a sub-task");
    }
    const cols = toColumns(patch as Record<string, unknown>, TICKET_PATCH_FIELDS);
    const changed: { field: string; from: unknown; to: unknown }[] = [];
    for (const k of TICKET_PATCH_FIELDS) {
      const snakeKey = k.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`);
      if (cols[snakeKey] === undefined) continue;
      let before = ticket[snakeKey];
      if (before instanceof Date) before = before.toISOString().slice(0, 10);
      if (String(before ?? "") !== String(cols[snakeKey] ?? "")) changed.push({ field: k, from: before, to: cols[snakeKey] });
    }
    if (Object.keys(cols).length) {
      yield* sql`update ticket set ${sql.update({ ...cols, updated_at: new Date() })} where id = ${ticket.id}`;
    }
    if (patch.labelIds) {
      yield* sql`delete from ticket_label where ticket_id = ${ticket.id}`;
      if (patch.labelIds.length)
        yield* sql`insert into ticket_label ${sql.insert(patch.labelIds.map((label_id) => ({ ticket_id: ticket.id, label_id })))} on conflict do nothing`;
      changed.push({ field: "labels", from: null, to: patch.labelIds.length });
    }
    const nameOf = (field: string, id: unknown): Effect.Effect<unknown, any, any> => {
      if (id == null || id === "") return Effect.succeed(id);
      const table = ({ statusId: "status", typeId: "ticket_type" } as Record<string, string>)[field];
      if (!table) return Effect.succeed(id);
      return Effect.map(sql`select name as n from ${sql(table)} where id = ${id as string} limit 1`, (r) => r[0]?.n ?? id);
    };
    for (const c of changed) {
      if (c.field === "labels") {
        yield* logActivity(sql, scope, ticket.id, "updated", "labels", null, `${c.to} label(s)`);
        continue;
      }
      if (c.field === "description") {
        yield* logActivity(sql, scope, ticket.id, "updated", "description");
        continue;
      }
      yield* logActivity(sql, scope, ticket.id, "updated", FIELD_LABEL[c.field], yield* nameOf(c.field, c.from), yield* nameOf(c.field, c.to));
    }
    if (patch.assigneeUserId && patch.assigneeUserId !== ticket.assignee_user_id) yield* addWatcher(sql, ticket.id, patch.assigneeUserId);
    return (yield* sql<TicketRow>`select * from ticket where id = ${ticket.id}`)[0];
  });
}

export function getTicketDetail(sql: Db, scope: Scope, ticketRef: string): Effect.Effect<TicketDetail, any, any> {
  return Effect.gen(function* () {
    const t = yield* resolveTicket(sql, scope, ticketRef);
    const [hydrated] = yield* hydrateTickets(sql, t.board_prefix, [t]);
    const [subtasks, links, devLinks, checklists, watchers, attachments, fieldValues, comments] = yield* Effect.all([
      sql`select * from ticket where parent_id = ${t.id} order by position`,
      sql`select * from ticket_link where source_ticket_id = ${t.id} or target_ticket_id = ${t.id}`,
      sql`select * from ticket_dev_link where ticket_id = ${t.id} order by created_at`,
      sql`select * from ticket_checklist where ticket_id = ${t.id} order by position`,
      sql`select user_id from ticket_watcher where ticket_id = ${t.id}`,
      sql`select id, ticket_id, file_name, content_type, size, uploaded_by, created_at from ticket_attachment where ticket_id = ${t.id} order by created_at`,
      sql`select * from ticket_field_value where ticket_id = ${t.id}`,
      sql`select * from ticket_comment where ticket_id = ${t.id} order by created_at`,
    ]);
    const items = checklists.length
      ? yield* sql`select * from ticket_checklist_item where checklist_id = any(${checklists.map((c: any) => c.id)}::text[]) order by position`
      : [];
    const otherIds = [...new Set((links as any[]).map((l) => (l.source_ticket_id === t.id ? l.target_ticket_id : l.source_ticket_id)))];
    const others = otherIds.length
      ? yield* sql`select ticket.id, ticket.title, ticket.sequence_number, board.prefix as prefix, status.category as status_category, status.name as status_name
          from ticket join board on board.id = ticket.board_id join status on status.id = ticket.status_id where ticket.id = any(${otherIds}::text[])`
      : [];
    const ref = new Map(
      (others as any[]).map((o) => [
        o.id,
        {
          id: o.id,
          identifier: `${o.prefix}-${o.sequence_number}`,
          title: o.title,
          statusCategory: o.status_category,
          statusName: o.status_name,
        },
      ]),
    );
    const parent = t.parent_id ? ((yield* sql`select id, title, sequence_number from ticket where id = ${t.parent_id} limit 1`) as any[]) : [];
    const subs = yield* hydrateTickets(sql, t.board_prefix, subtasks);
    return {
      ...hydrated,
      boardPrefix: t.board_prefix,
      parent: parent[0] ? { id: parent[0].id, identifier: `${t.board_prefix}-${parent[0].sequence_number}`, title: parent[0].title } : null,
      subtasks: subs,
      links: (links as any[]).map((l) => {
        const outgoing = l.source_ticket_id === t.id;
        return {
          id: l.id,
          relation: l.relation,
          direction: outgoing ? "outgoing" : "incoming",
          ticket: ref.get(outgoing ? l.target_ticket_id : l.source_ticket_id) ?? null,
        };
      }),
      devLinks: toApiList(devLinks),
      checklists: (checklists as any[]).map((c) => ({ ...toApi(c), items: toApiList((items as any[]).filter((i) => i.checklist_id === c.id)) })),
      watcherUserIds: (watchers as any[]).map((w) => w.user_id),
      attachments: toApiList(attachments),
      fieldValues: Object.fromEntries((fieldValues as any[]).map((f) => [f.field_id, f.value])),
      comments: toApiList(comments),
    };
  });
}

export function listTickets(
  sql: Db,
  board: BoardRow,
  filters: TicketFilters,
  sort: string,
  dir: "asc" | "desc",
  limit: number,
  offset: number,
): Effect.Effect<{ items: Ticket[]; total: number }, any, any> {
  return Effect.gen(function* () {
    const where = ticketFiltersSql(sql, filters, board.prefix);
    const order = ticketSortSql(sql, sort, dir);
    const rows = yield* sql<TicketRow>`select t.* from ticket t join status s on s.id = t.status_id
      where t.board_id = ${board.id} and ${where} order by ${order} limit ${limit} offset ${offset}`;
    const total = yield* sql`select count(*) as c from ticket t join status s on s.id = t.status_id where t.board_id = ${board.id} and ${where}`;
    return { items: yield* hydrateTickets(sql, board.prefix, rows), total: Number(total[0]?.c ?? 0) };
  });
}
