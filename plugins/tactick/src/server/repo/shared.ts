import { Effect } from "effect";
import { ulid } from "ulid";
import type { SqlClient } from "@effect/sql/SqlClient";
import type { Scope } from "../scope.js";
import { badRequest, notFound } from "../errors.js";
import { frag, inList, type Fragment } from "../fragment.js";
import { toApi, toApiList, type Row } from "../rows.js";
import type { Progress, Ticket, TicketFilters } from "../../shared/model.js";

export type Db = SqlClient;
export type { Scope };

/** Quoted table name. Only code-owned identifiers reach this; anything else is a defect. */
export const tableRef = (sql: Db, table: string) => {
  if (!/^[a-z_]+$/.test(table)) throw new Error(`invalid table identifier: ${table}`);
  return sql(table);
};

export const now = () => new Date();
const iso = (d: Date | string | null | undefined) => (d ? new Date(d).toISOString() : null);

export interface ProjectRow extends Row {
  id: string;
  workspace_id: string;
  space_id: string;
  key: string;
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
  project_id: string;
  sequence_number: number;
  project_key: string;
  workspace_id: string;
  title: string;
  parent_id: string | null;
  assignee_user_id: string | null;
  status_id: string;
}

/** Workspace-level access: any member may touch any project in the workspace, by id or key. */
export const resolveProject = (sql: Db, scope: Scope, ref: string): Effect.Effect<ProjectRow, any, any> =>
  Effect.flatMap(
    sql<ProjectRow>`select * from project where workspace_id = ${scope.workspaceId} and (id = ${ref} or key = ${ref.toUpperCase()}) limit 1`,
    (rows) => (rows[0] ? Effect.succeed(rows[0]) : notFound("project")),
  );

const IDENT = /^([A-Za-z][A-Za-z0-9]*)-(\d+)$/;

/** Accepts a ticket id or a human identifier like `PLAN-42`. */
export const resolveTicket = (sql: Db, scope: Scope, ref: string): Effect.Effect<TicketRow, any, any> => {
  const m = IDENT.exec(ref);
  const clause = m ? sql`project.key = ${m[1].toUpperCase()} and ticket.sequence_number = ${Number(m[2])}` : sql`ticket.id = ${ref}`;
  return Effect.flatMap(
    sql<TicketRow>`select ticket.*, project.key as project_key, project.workspace_id as workspace_id, project.name as project_name
      from ticket join project on project.id = ticket.project_id
      where project.workspace_id = ${scope.workspaceId} and ${clause} limit 1`,
    (rows) => (rows[0] ? Effect.succeed(rows[0]) : notFound("ticket")),
  );
};

/** Asserts a child row (by table + id) belongs to the given project. */
export const assertInProject = (sql: Db, table: string, id: string | null | undefined, projectId: string, label = table) =>
  id
    ? Effect.flatMap(sql`select 1 from ${tableRef(sql, table)} where id = ${id} and project_id = ${projectId} limit 1`, (rows) =>
        rows.length ? Effect.void : badRequest(`${label} does not belong to this project`),
      )
    : Effect.void;

export const identifier = (t: { project_key: string; sequence_number: number }) => `${t.project_key}-${t.sequence_number}`;

/** Rollup per grouping column: ticket counts by status category and point totals. */
export function progress(sql: Db, projectId: string, col: "epic_id" | "milestone_id"): Effect.Effect<Map<string, Progress>, any, any> {
  return Effect.map(
    sql<{ gid: string; category: string; count: string; points: string | null }>`
      select t.${sql(col)} as gid, s.category as category, count(*) as count, sum(t.estimate_points) as points
      from ticket t join status s on s.id = t.status_id
      where t.project_id = ${projectId} and t.archived_at is null and t.${sql(col)} is not null
      group by t.${sql(col)}, s.category`,
    (rows) => {
      const out = new Map<string, Progress>();
      for (const r of rows) {
        const e = out.get(r.gid) ?? { total: 0, done: 0, canceled: 0, inProgress: 0, points: 0, donePoints: 0 };
        const c = Number(r.count);
        const pts = Number(r.points ?? 0);
        e.total += c;
        e.points += pts;
        if (r.category === "done") {
          e.done += c;
          e.donePoints += pts;
        }
        if (r.category === "canceled") e.canceled += c;
        if (r.category === "in_progress") e.inProgress += c;
        out.set(r.gid, e);
      }
      return out;
    },
  );
}

export const BLANK_PROGRESS: Progress = { total: 0, done: 0, canceled: 0, inProgress: 0, points: 0, donePoints: 0 };

// ── ticket filters (shared by list / export / saved views) ────────────────────────────────────────────────

const csv = (s?: string) =>
  s
    ? s
        .split(",")
        .map((x) => x.trim())
        .filter(Boolean)
    : undefined;

/** Builds the WHERE fragment for the shared ticket filter vocabulary. Uses aliases `t` (ticket) and `s` (status). */
export function ticketFiltersSql(sql: Db, f: TicketFilters, projectKey: string): Fragment {
  const parts: Fragment[] = [];
  const list = (v?: string) => csv(v) ?? [];
  const inT = (col: string, ids: string[]) => parts.push(sql`t.${sql(col)} in ${inList(ids)}`);
  const orNone = (col: string, ids: string[]) => {
    const real = ids.filter((i) => i !== "none");
    const hasNone = ids.includes("none");
    if (hasNone && real.length) parts.push(sql`(t.${sql(col)} is null or t.${sql(col)} in ${inList(real)})`);
    else if (hasNone) parts.push(sql`t.${sql(col)} is null`);
    else parts.push(sql`t.${sql(col)} in ${inList(ids)}`);
  };

  const sids = list(f.statusId);
  if (sids.length) inT("status_id", sids);
  const cats = list(f.statusCategory);
  if (cats.length) parts.push(sql`s.category in ${inList(cats)}`);
  const assignees = list(f.assigneeUserId);
  if (assignees.length) orNone("assignee_user_id", assignees);
  const priorities = list(f.priority);
  if (priorities.length) orNone("priority", priorities);
  if (f.typeId) parts.push(sql`t.type_id = ${f.typeId}`);
  if (f.epicId) parts.push(f.epicId === "none" ? sql`t.epic_id is null` : sql`t.epic_id = ${f.epicId}`);
  if (f.milestoneId) parts.push(f.milestoneId === "none" ? sql`t.milestone_id is null` : sql`t.milestone_id = ${f.milestoneId}`);
  if (f.parentId) parts.push(f.parentId === "none" ? sql`t.parent_id is null` : sql`t.parent_id = ${f.parentId}`);
  const labels = list(f.labelId);
  if (labels.length) parts.push(sql`t.id in (select ticket_id from ticket_label where label_id in ${inList(labels)})`);
  if (f.dueBefore) parts.push(sql`t.due_date <= ${f.dueBefore}`);
  if (f.dueAfter) parts.push(sql`t.due_date >= ${f.dueAfter}`);
  if (f.q) {
    const m = /^([A-Za-z][A-Za-z0-9]*)-(\d+)$/.exec(f.q.trim());
    if (m && m[1].toUpperCase() === projectKey) parts.push(sql`t.sequence_number = ${Number(m[2])}`);
    else parts.push(sql`t.title ilike ${`%${f.q.replace(/[%_]/g, "\\$&")}%`}`);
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

/** Priority sorts by urgency rank rather than alphabetically. */
export function ticketSortSql(sql: Db, sort: string, dir: "asc" | "desc"): Fragment {
  const d = dir === "desc" ? "desc" : "asc";
  if (sort === "priority")
    return frag`case t.priority when 'urgent' then 0 when 'high' then 1 when 'medium' then 2 when 'low' then 3 else 4 end ${frag.literal(d)}, t.sequence_number asc`;
  const col = /^[a-z_.]+$/.test(SORTABLE[sort] ?? "") ? SORTABLE[sort]! : "t.position";
  return frag`${frag.literal(col)} ${frag.literal(d)}, t.sequence_number asc`;
}

/** Adds identifier, labelIds and subtask counts to raw ticket rows of ONE project. */
export function hydrateTickets(sql: Db, projectKey: string, rows: readonly Row[]): Effect.Effect<Ticket[], any, any> {
  if (!rows.length) return Effect.succeed([]);
  const ids = rows.map((r) => r.id as string);
  return Effect.gen(function* () {
    const [labels, subs] = yield* Effect.all([
      sql<{ ticket_id: string; label_id: string }>`select ticket_id, label_id from ticket_label where ticket_id in ${inList(ids)}`,
      sql<{ parent_id: string; total: string; done: string }>`
        select t.parent_id, count(*) as total, count(*) filter (where s.category in ('done','canceled')) as done
        from ticket t join status s on s.id = t.status_id
        where t.parent_id in ${inList(ids)} and t.archived_at is null
        group by t.parent_id`,
    ]);
    const labelMap = new Map<string, string[]>();
    for (const l of labels) labelMap.set(l.ticket_id, [...(labelMap.get(l.ticket_id) ?? []), l.label_id]);
    const subMap = new Map(subs.map((s) => [s.parent_id, s]));
    return rows.map((r) => ({
      ...(toApi(r) as Ticket),
      identifier: `${projectKey}-${r.sequence_number}`,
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
  "epicId",
  "milestoneId",
  "parentId",
  "assigneeUserId",
  "estimatePoints",
  "estimateMinutes",
  "startDate",
  "dueDate",
  "position",
] as const;

export const FIELD_LABEL: Record<string, string> = {
  title: "title",
  description: "description",
  priority: "priority",
  statusId: "status",
  typeId: "type",
  epicId: "epic",
  milestoneId: "milestone",
  parentId: "parent",
  assigneeUserId: "assignee",
  estimatePoints: "points",
  estimateMinutes: "time estimate",
  startDate: "start date",
  dueDate: "due date",
};

// ── activity / watchers / notifications (plugin-local inbox) ──────────────────────────────────────────────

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

export function notifyWatchers(sql: Db, scope: Scope, ticketId: string, kind: string, message: string, extraUserIds: (string | null)[] = []) {
  return Effect.gen(function* () {
    const watchers = yield* sql<{ user_id: string }>`select user_id from ticket_watcher where ticket_id = ${ticketId}`;
    const ids = new Set<string>([...watchers.map((w) => w.user_id), ...(extraUserIds.filter(Boolean) as string[])]);
    if (scope.userId) ids.delete(scope.userId);
    if (!ids.size) return;
    yield* sql`insert into notification ${sql.insert(
      [...ids].map((user_id) => ({
        id: ulid(),
        workspace_id: scope.workspaceId,
        user_id,
        actor_user_id: scope.userId,
        ticket_id: ticketId,
        kind,
        message,
      })),
    )}`;
  });
}

export { iso, toApi, toApiList };
