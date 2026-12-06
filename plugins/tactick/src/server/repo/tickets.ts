import { Effect } from "effect";
import { ulid } from "ulid";
import { badRequest, notFound } from "../errors.js";
import type { Scope } from "../scope.js";
import {
  addWatcher,
  assertInProject,
  hydrateTickets,
  logActivity,
  notifyWatchers,
  resolveProject,
  resolveTicket,
  FIELD_LABEL,
  TICKET_PATCH_FIELDS,
  type Db,
  type ProjectRow,
  type TicketRow,
} from "./shared.js";
import { toApi, toApiList, toColumns } from "../rows.js";
import type { Ticket, TicketDetail, TicketFilters } from "../../shared/model.js";
import { ticketFiltersSql, ticketSortSql } from "./shared.js";

export interface CreateTicketInput {
  title: string;
  description?: string;
  statusId?: string;
  typeId?: string | null;
  epicId?: string | null;
  milestoneId?: string | null;
  parentId?: string | null;
  assigneeUserId?: string | null;
  priority?: string | null;
  estimatePoints?: number | null;
  estimateMinutes?: number | null;
  startDate?: string | null;
  dueDate?: string | null;
  labelIds?: string[];
  templateId?: string;
}

export function createTicketRow(sql: Db, scope: Scope, project: ProjectRow, input: CreateTicketInput): Effect.Effect<TicketRow, any, any> {
  return Effect.gen(function* () {
    let tpl: any | undefined;
    if (input.templateId) {
      const r = yield* sql`select * from ticket_template where id = ${input.templateId} and project_id = ${project.id} limit 1`;
      if (!r[0]) return yield* notFound("template");
      tpl = r[0];
    }
    const merged: CreateTicketInput = {
      ...input,
      title: input.title || tpl?.title || "Untitled",
      description: input.description ?? tpl?.description ?? "",
      typeId: input.typeId !== undefined ? input.typeId : (tpl?.type_id ?? null),
      priority: input.priority !== undefined ? input.priority : (tpl?.priority ?? null),
      labelIds: input.labelIds ?? (tpl?.label_ids as string[] | undefined) ?? [],
    };
    for (const [table, id] of [
      ["epic", merged.epicId],
      ["milestone", merged.milestoneId],
      ["ticket_type", merged.typeId],
    ] as const)
      yield* assertInProject(sql, table, id, project.id);
    for (const l of merged.labelIds ?? []) yield* assertInProject(sql, "label", l, project.id);
    if (merged.parentId) {
      const parent = yield* sql`select id, parent_id from ticket where id = ${merged.parentId} and project_id = ${project.id} limit 1`;
      if (!parent[0]) return yield* badRequest("parent ticket not found in this project");
      if (parent[0].parent_id) return yield* badRequest("sub-tasks can only be one level deep");
      if (!project.subtasks_enabled) return yield* badRequest("sub-tasks are disabled for this project");
    }
    let statusId = merged.statusId;
    if (statusId) yield* assertInProject(sql, "status", statusId, project.id);
    else {
      const first =
        (yield* sql<{ id: string }>`select id from status where project_id = ${project.id} and category in ('backlog','todo') order by position limit 1`)[0] ??
        (yield* sql<{ id: string }>`select id from status where project_id = ${project.id} order by position limit 1`)[0];
      if (!first) return yield* badRequest("project has no statuses");
      statusId = first.id;
    }
    // Atomic per-project counter: the row lock serialises concurrent creates.
    const seq = yield* sql`update project set next_sequence = next_sequence + 1 where id = ${project.id} returning next_sequence`;
    const sequenceNumber = Number(seq[0].next_sequence) - 1;
    const max = yield* sql`select coalesce(max(position), 0) as m from ticket where project_id = ${project.id} and status_id = ${statusId}`;
    const row = yield* sql<TicketRow>`insert into ticket ${sql.insert({
      id: ulid(),
      project_id: project.id,
      sequence_number: sequenceNumber,
      type_id: merged.typeId,
      epic_id: merged.epicId ?? null,
      milestone_id: merged.milestoneId ?? null,
      status_id: statusId,
      parent_id: merged.parentId ?? null,
      assignee_user_id: merged.assigneeUserId ?? null,
      title: merged.title,
      description: merged.description,
      priority: merged.priority ?? null,
      estimate_points: merged.estimatePoints ?? null,
      estimate_minutes: merged.estimateMinutes ?? null,
      start_date: merged.startDate ?? null,
      due_date: merged.dueDate ?? null,
      position: Number(max[0]?.m ?? 0) + 1000,
      created_by: scope.userId,
    })} returning *`;
    if (merged.labelIds?.length)
      yield* sql`insert into ticket_label ${sql.insert(merged.labelIds.map((label_id) => ({ ticket_id: row[0].id, label_id })))} on conflict do nothing`;
    if (tpl?.checklist?.length) {
      for (const [i, cl] of (tpl.checklist as { title: string; items: string[] }[]).entries()) {
        const cid = ulid();
        yield* sql`insert into ticket_checklist ${sql.insert({ id: cid, ticket_id: row[0].id, title: cl.title, position: (i + 1) * 1000 })}`;
        if (cl.items?.length)
          yield* sql`insert into ticket_checklist_item ${sql.insert(cl.items.map((text, j) => ({ id: ulid(), checklist_id: cid, text, position: (j + 1) * 1000 })))}`;
      }
    }
    yield* logActivity(sql, scope, row[0].id, "created");
    yield* addWatcher(sql, row[0].id, scope.userId);
    yield* addWatcher(sql, row[0].id, merged.assigneeUserId ?? null);
    if (merged.assigneeUserId)
      yield* notifyWatchers(sql, scope, row[0].id, "assigned", `You were assigned ${project.key}-${sequenceNumber}: ${merged.title}`, [merged.assigneeUserId]);
    return row[0];
  });
}

export interface TicketPatch {
  title?: string;
  description?: string;
  priority?: string | null;
  statusId?: string;
  typeId?: string | null;
  epicId?: string | null;
  milestoneId?: string | null;
  parentId?: string | null;
  assigneeUserId?: string | null;
  estimatePoints?: number | null;
  estimateMinutes?: number | null;
  startDate?: string | null;
  dueDate?: string | null;
  position?: number;
  labelIds?: string[];
}

export function applyTicketPatch(sql: Db, scope: Scope, ticket: TicketRow, patch: TicketPatch): Effect.Effect<TicketRow, any, any> {
  return Effect.gen(function* () {
    const pid = ticket.project_id;
    yield* assertInProject(sql, "status", patch.statusId, pid);
    yield* assertInProject(sql, "epic", patch.epicId, pid);
    yield* assertInProject(sql, "milestone", patch.milestoneId, pid);
    yield* assertInProject(sql, "ticket_type", patch.typeId, pid);
    for (const l of patch.labelIds ?? []) yield* assertInProject(sql, "label", l, pid);
    if (patch.parentId) {
      if (patch.parentId === ticket.id) return yield* badRequest("a ticket cannot be its own parent");
      const parent = yield* sql`select id, parent_id from ticket where id = ${patch.parentId} and project_id = ${pid} limit 1`;
      if (!parent[0]) return yield* badRequest("parent ticket not found in this project");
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
      if (String(before ?? "") !== String(cols[snakeKey] ?? "") && FIELD_LABEL[k]) changed.push({ field: k, from: before, to: cols[snakeKey] });
    }
    if (Object.keys(cols).length) yield* sql`update ticket set ${sql.update({ ...cols, updated_at: new Date() })} where id = ${ticket.id}`;
    if (patch.labelIds) {
      yield* sql`delete from ticket_label where ticket_id = ${ticket.id}`;
      if (patch.labelIds.length) yield* sql`insert into ticket_label ${sql.insert(patch.labelIds.map((label_id) => ({ ticket_id: ticket.id, label_id })))}`;
      changed.push({ field: "labels", from: null, to: patch.labelIds.length });
    }
    const nameOf = (field: string, id: unknown): Effect.Effect<unknown, any, any> => {
      if (id == null || id === "") return Effect.succeed(id);
      const table = ({ statusId: "status", epicId: "epic", milestoneId: "milestone", typeId: "ticket_type" } as Record<string, string>)[field];
      if (!table) return Effect.succeed(id);
      const col = table === "epic" ? "title" : "name";
      return Effect.map(sql`select ${sql(col)} as n from ${sql(table)} where id = ${id as string} limit 1`, (r) => r[0]?.n ?? id);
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
      const from = yield* nameOf(c.field, c.from);
      const to = yield* nameOf(c.field, c.to);
      yield* logActivity(sql, scope, ticket.id, "updated", FIELD_LABEL[c.field], from, to);
    }
    const ident = `${ticket.project_key}-${ticket.sequence_number}`;
    if (patch.assigneeUserId && patch.assigneeUserId !== ticket.assignee_user_id) {
      yield* addWatcher(sql, ticket.id, patch.assigneeUserId);
      yield* notifyWatchers(sql, scope, ticket.id, "assigned", `You were assigned ${ident}: ${patch.title ?? ticket.title}`, [patch.assigneeUserId]);
    }
    if (patch.statusId && patch.statusId !== ticket.status_id) {
      const s = yield* sql`select name from status where id = ${patch.statusId} limit 1`;
      yield* notifyWatchers(sql, scope, ticket.id, "status", `${ident} moved to ${s[0]?.name}`);
    }
    return (yield* sql<TicketRow>`select * from ticket where id = ${ticket.id}`)[0];
  });
}

export function getTicketDetail(sql: Db, scope: Scope, ticketId: string): Effect.Effect<TicketDetail, any, any> {
  return Effect.gen(function* () {
    const t = yield* resolveTicket(sql, scope, ticketId);
    const [hydrated] = yield* hydrateTickets(sql, t.project_key, [t]);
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
      ? yield* sql`select ticket.id, ticket.title, ticket.sequence_number, project.key as key, status.category as status_category, status.name as status_name
          from ticket join project on project.id = ticket.project_id join status on status.id = ticket.status_id
          where ticket.id = any(${otherIds}::text[])`
      : [];
    const ref = new Map(
      (others as any[]).map((o) => [
        o.id,
        { id: o.id, identifier: `${o.key}-${o.sequence_number}`, title: o.title, statusCategory: o.status_category, statusName: o.status_name },
      ]),
    );
    const parent = t.parent_id ? ((yield* sql`select id, title, sequence_number from ticket where id = ${t.parent_id} limit 1`) as any[]) : [];
    const subs = yield* hydrateTickets(sql, t.project_key, subtasks);
    return {
      ...hydrated,
      projectKey: t.project_key,
      parent: parent[0] ? { id: parent[0].id, identifier: `${t.project_key}-${parent[0].sequence_number}`, title: parent[0].title } : null,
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
  project: ProjectRow,
  filters: TicketFilters,
  sort: string,
  dir: "asc" | "desc",
  limit: number,
  offset: number,
): Effect.Effect<{ items: Ticket[]; total: number }, any, any> {
  return Effect.gen(function* () {
    const where = ticketFiltersSql(sql, filters, project.key);
    const order = ticketSortSql(sql, sort, dir);
    const rows = yield* sql<TicketRow>`
      select t.* from ticket t join status s on s.id = t.status_id
      where t.project_id = ${project.id} and ${where}
      order by ${order} limit ${limit} offset ${offset}`;
    const total = yield* sql`select count(*) as c from ticket t join status s on s.id = t.status_id where t.project_id = ${project.id} and ${where}`;
    return { items: yield* hydrateTickets(sql, project.key, rows), total: Number(total[0]?.c ?? 0) };
  });
}

export { badRequest, notFound, resolveProject, resolveTicket, toApi };
