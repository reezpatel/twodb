import { Effect } from "effect";
import { ulid } from "ulid";
import { HostError } from "@twodb/plugin-protocol";
import { PluginDatabase, type PluginDatabase as SqlClient } from "@twodb/plugin-sdk/server";
import type {
  ChecklistItem as ChecklistDto,
  Habit as HabitDto,
  HabitLog as HabitLogDto,
  Overview,
  Tag as TagDto,
  Task as TaskDto,
  TaskList as ListDto,
  Priority,
  TaskStatus,
  HabitSchedule,
  HabitDirection,
  SmartList,
} from "./domain.js";
import { frag, inList, raw, type Fragment } from "./domain/fragment.js";
import type { Scope } from "./scope.js";
import { canRecur, nextOccurrence, parseRule, smartRanges, toDayKey } from "./recurrence.js";

export type Db = SqlClient;

// --- row types (snake_case straight from Postgres; timestamptz → Date | string) ---

export interface ListRow {
  id: string;
  workspace_id: string;
  space_id: string;
  name: string;
  color: string | null;
  icon: string | null;
  position: number;
  archived_at: string | null;
  created_at: Date | string;
  updated_at: Date | string;
}

export interface TaskRow {
  id: string;
  workspace_id: string;
  space_id: string;
  list_id: string;
  parent_task_id: string | null;
  title: string;
  description_html: string | null;
  status: TaskStatus;
  priority: Priority;
  start_at: Date | string | null;
  end_at: Date | string | null;
  all_day: boolean;
  recurrence_rule: string | null;
  recurrence_next_at: Date | string | null;
  habit_id: string | null;
  completed_at: Date | string | null;
  assignee_user_id: string | null;
  position: number;
  created_at: Date | string;
  updated_at: Date | string;
}

export interface ChecklistItemRow {
  id: string;
  workspace_id: string;
  task_id: string;
  content: string;
  checked: boolean;
  position: number;
  created_at: Date | string;
  updated_at: Date | string;
}

export interface TagRow {
  id: string;
  workspace_id: string;
  space_id: string;
  name: string;
  color: string | null;
  created_at: Date | string;
}

export interface HabitRow {
  id: string;
  workspace_id: string;
  space_id: string;
  name: string;
  color: string | null;
  icon: string | null;
  schedule: HabitSchedule;
  interval_days: number | null;
  by_weekday: number[] | null;
  target_count: number;
  goal_streak: number | null;
  direction: HabitDirection;
  archived_at: string | null;
  created_at: Date | string;
  updated_at: Date | string;
}

export interface HabitLogRow {
  id: string;
  workspace_id: string;
  habit_id: string;
  log_date: string;
  count: number;
  note: string | null;
  created_at: Date | string;
}

// --- helpers ---

export const now = () => new Date();
const iso = (d: Date | string | null | undefined): string | null => (d == null ? null : d instanceof Date ? d.toISOString() : d);

const newId = (prefix: string) => `${prefix}_${ulid()}`;

const spaceScope = (scope: Scope): Fragment => (scope.allSpaces ? raw("true") : frag`space_id = any(${scope.spaceIds}::text[])`);

const rowToTag = (r: { id: string; name: string; color: string | null; created_at: Date | string }): TagDto => ({
  id: r.id,
  name: r.name,
  color: r.color,
  createdAt: iso(r.created_at)!,
});

const rowToChecklist = (r: ChecklistItemRow): ChecklistDto => ({
  id: r.id,
  taskId: r.task_id,
  content: r.content,
  checked: r.checked,
  position: r.position,
});

const rowToHabitLog = (r: HabitLogRow): HabitLogDto => ({
  id: r.id,
  habitId: r.habit_id,
  date: r.log_date,
  count: r.count,
  note: r.note,
});

const isInRange = (d: Date, range: { start: Date; end: Date }): boolean => d.getTime() >= range.start.getTime() && d.getTime() <= range.end.getTime();

// --- tags ---

export function listTags(sql: Db, scope: Scope) {
  return Effect.gen(function* () {
    const rows = yield* sql<TagRow>`select * from tag where workspace_id = ${scope.workspaceId} and ${spaceScope(scope)} order by name`;
    return rows.map(rowToTag);
  });
}

export function ensureTag(sql: Db, scope: Scope, spaceId: string, name: string) {
  return Effect.gen(function* () {
    const existing = yield* sql<TagRow>`select * from tag where workspace_id = ${scope.workspaceId} and space_id = ${spaceId} and name = ${name} limit 1`;
    if (existing[0]) return rowToTag(existing[0]);
    const id = newId("tag");
    const rows = yield* sql<TagRow>`insert into tag (id, workspace_id, space_id, name, color, created_at)
      values (${id}, ${scope.workspaceId}, ${spaceId}, ${name}, null, ${now().toISOString()}) returning *`;
    return rowToTag(rows[0]!);
  });
}

export function updateTag(sql: Db, scope: Scope, id: string, patch: { name?: string; color?: string | null }) {
  return Effect.gen(function* () {
    const existing = yield* sql<TagRow>`select * from tag where id = ${id} and workspace_id = ${scope.workspaceId} limit 1`;
    if (!existing[0]) return null;
    const name = patch.name !== undefined ? patch.name : existing[0].name;
    const color = patch.color !== undefined ? patch.color : existing[0].color;
    const rows = yield* sql<TagRow>`update tag set name = ${name}, color = ${color} where id = ${id} and workspace_id = ${scope.workspaceId} returning *`;
    return rows[0] ? rowToTag(rows[0]) : null;
  });
}

export function deleteTag(sql: Db, scope: Scope, id: string) {
  return Effect.gen(function* () {
    const rows = yield* sql<{ id: string }>`delete from tag where id = ${id} and workspace_id = ${scope.workspaceId} returning id`;
    if (rows.length) yield* sql`delete from task_tag where tag_id = ${id}`;
    return rows.length > 0;
  });
}

// --- tasks ---

export function hydrateTasks(sql: Db, rows: readonly TaskRow[]) {
  return Effect.gen(function* () {
    if (!rows.length) return [];
    const ids = rows.map((r) => r.id);
    const tagRows = yield* sql<{ task_id: string; tag_id: string; name: string; color: string | null; created_at: Date | string }>`
      select tt.task_id, t.id as tag_id, t.name, t.color, t.created_at
      from task_tag tt join tag t on t.id = tt.tag_id
      where tt.task_id in ${inList(ids)}`;
    const checklistRows = yield* sql<ChecklistItemRow>`select * from checklist_item where task_id in ${inList(ids)} order by position`;
    const tagsByTask = new Map<string, TagDto[]>();
    for (const t of tagRows) {
      const list = tagsByTask.get(t.task_id) ?? [];
      list.push({ id: t.tag_id, name: t.name, color: t.color, createdAt: iso(t.created_at)! });
      tagsByTask.set(t.task_id, list);
    }
    const clByTask = new Map<string, ChecklistItemRow[]>();
    for (const c of checklistRows) {
      const list = clByTask.get(c.task_id) ?? [];
      list.push(c);
      clByTask.set(c.task_id, list);
    }
    return rows.map((r) => {
      const cl = clByTask.get(r.id) ?? [];
      return {
        id: r.id,
        listId: r.list_id,
        parentId: r.parent_task_id,
        title: r.title,
        descriptionHtml: r.description_html,
        status: r.status,
        priority: r.priority,
        startAt: iso(r.start_at),
        endAt: iso(r.end_at),
        allDay: r.all_day,
        recurrenceRule: r.recurrence_rule,
        recurrenceNextAt: iso(r.recurrence_next_at),
        habitId: r.habit_id,
        completedAt: iso(r.completed_at),
        assigneeUserId: r.assignee_user_id,
        position: r.position,
        createdAt: iso(r.created_at)!,
        updatedAt: iso(r.updated_at)!,
        tags: tagsByTask.get(r.id) ?? [],
        checklist: cl.map(rowToChecklist),
        checklistTotal: cl.length,
        checklistDone: cl.filter((c) => c.checked).length,
      };
    });
  });
}

export interface ListTasksFilters {
  listId?: string;
  spaceId?: string;
  smart?: SmartList;
  status?: TaskStatus | "any";
  tagId?: string;
  q?: string;
  from?: string;
  to?: string;
  limit?: number;
}

export function listTasks(sql: Db, scope: Scope, filters: ListTasksFilters) {
  return Effect.gen(function* () {
    const conditions: Fragment[] = [frag`workspace_id = ${scope.workspaceId}`, spaceScope(scope)];

    if (filters.listId) conditions.push(frag`list_id = ${filters.listId}`);
    if (filters.spaceId) conditions.push(frag`space_id = ${filters.spaceId}`);

    const status = filters.status ?? (filters.smart === "completed" ? "done" : "open");
    if (status !== "any") conditions.push(frag`status = ${status}`);

    if (filters.tagId) {
      const taskIds = yield* sql<{ task_id: string }>`select task_id from task_tag where tag_id = ${filters.tagId}`;
      const ids = taskIds.map((t) => t.task_id);
      if (!ids.length) return [];
      conditions.push(frag`id in ${inList(ids)}`);
    }

    if (filters.q) {
      conditions.push(frag`(title ilike ${`%${filters.q}%`} or description_html ilike ${`%${filters.q}%`})`);
    }

    if (filters.from) conditions.push(frag`end_at >= ${filters.from}`);
    if (filters.to) conditions.push(frag`start_at <= ${filters.to}`);

    if (filters.smart === "today" || filters.smart === "tomorrow" || filters.smart === "week" || filters.smart === "month") {
      const ranges = smartRanges(new Date(), filters.smart);
      if (ranges) {
        const { start, end, includeOverdue } = ranges;
        const startIso = start.toISOString();
        const endIso = end.toISOString();
        if (includeOverdue) {
          conditions.push(frag`((start_at >= ${startIso} and start_at <= ${endIso}) or (start_at < ${startIso} and completed_at is null))`);
        } else {
          conditions.push(frag`(start_at >= ${startIso} and start_at <= ${endIso})`);
        }
      }
    }

    const where = frag`${frag.join(" and ", false)(conditions)}`;
    const rows = yield* sql<TaskRow>`select * from task where ${where} order by position, created_at limit ${filters.limit ?? 1000}`;
    return yield* hydrateTasks(sql, rows);
  });
}

export function getTask(sql: Db, scope: Scope, id: string) {
  return Effect.gen(function* () {
    const rows = yield* sql<TaskRow>`select * from task where id = ${id} and workspace_id = ${scope.workspaceId} and ${spaceScope(scope)}`;
    const hydrated = yield* hydrateTasks(sql, rows);
    return hydrated[0] ?? null;
  });
}

export interface CreateTaskInput {
  listId: string;
  parentId?: string | null;
  title: string;
  descriptionHtml?: string | null;
  priority?: Priority;
  startAt?: string | null;
  endAt?: string | null;
  allDay?: boolean;
  recurrenceRule?: string | null;
  habitId?: string | null;
  assigneeUserId?: string | null;
  tagIds?: string[];
  tagNames?: string[];
}

export function createTask(sql: Db, scope: Scope, input: CreateTaskInput) {
  return Effect.gen(function* () {
    const listRow = yield* sql<ListRow>`select * from list where id = ${input.listId} and workspace_id = ${scope.workspaceId} limit 1`;
    if (!listRow[0]) return null;
    const list = listRow[0];

    const parentPosition = yield* sql<{ max: number | null }>`select max(position) as max from task where list_id = ${input.listId} and parent_task_id is null`;
    const position = (parentPosition[0]?.max ?? -1024) + 1024;

    const id = newId("tsk");
    const startAt = input.startAt ?? null;
    yield* sql`insert into task (
      id, workspace_id, space_id, list_id, parent_task_id, title, description_html, status, priority,
      start_at, end_at, all_day, recurrence_rule, recurrence_next_at, habit_id, completed_at,
      assignee_user_id, position, created_at, updated_at
    ) values (
      ${id}, ${scope.workspaceId}, ${list.space_id}, ${input.listId}, ${input.parentId ?? null}, ${input.title},
      ${input.descriptionHtml ?? null}, 'open', ${input.priority ?? "none"}, ${startAt}, ${input.endAt ?? startAt},
      ${input.allDay ?? false}, ${input.recurrenceRule ?? null}, ${startAt}, ${input.habitId ?? null}, null,
      ${input.assigneeUserId ?? null}, ${position}, ${now().toISOString()}, ${now().toISOString()}
    )`;

    const tagIds = new Set(input.tagIds ?? []);
    if (input.tagNames?.length) {
      for (const name of input.tagNames) {
        const tag = yield* ensureTag(sql, scope, list.space_id, name);
        tagIds.add(tag.id);
      }
    }
    for (const tagId of tagIds) {
      yield* sql`insert into task_tag (task_id, tag_id) values (${id}, ${tagId}) on conflict do nothing`;
    }
    return yield* getTask(sql, scope, id);
  });
}

export interface UpdateTaskInput {
  title?: string;
  descriptionHtml?: string | null;
  status?: TaskStatus;
  priority?: Priority;
  startAt?: string | null;
  endAt?: string | null;
  allDay?: boolean;
  recurrenceRule?: string | null;
  habitId?: string | null;
  assigneeUserId?: string | null;
  listId?: string;
  parentId?: string | null;
  position?: number;
  tagIds?: string[];
}

export function updateTask(sql: Db, scope: Scope, id: string, patch: UpdateTaskInput) {
  return Effect.gen(function* () {
    const existing = yield* sql<TaskRow>`select * from task where id = ${id} and workspace_id = ${scope.workspaceId} and ${spaceScope(scope)}`;
    if (!existing[0]) return null;
    const current = existing[0];

    const title = patch.title !== undefined ? patch.title : current.title;
    const descriptionHtml = patch.descriptionHtml !== undefined ? patch.descriptionHtml : current.description_html;
    const priority = patch.priority !== undefined ? patch.priority : current.priority;
    const listId = patch.listId !== undefined ? patch.listId : current.list_id;
    const parentId = patch.parentId !== undefined ? patch.parentId : current.parent_task_id;
    const position = patch.position !== undefined ? patch.position : current.position;
    const habitId = patch.habitId !== undefined ? patch.habitId : current.habit_id;
    const assigneeUserId = patch.assigneeUserId !== undefined ? patch.assigneeUserId : current.assignee_user_id;
    const startAt = patch.startAt !== undefined ? patch.startAt : iso(current.start_at);
    const endAt = patch.endAt !== undefined ? patch.endAt : iso(current.end_at);
    const allDay = patch.allDay !== undefined ? patch.allDay : current.all_day;
    const recurrenceRule = patch.recurrenceRule !== undefined ? patch.recurrenceRule : current.recurrence_rule;
    const recurrenceNextAt = patch.recurrenceRule !== undefined ? (patch.recurrenceRule && startAt ? startAt : null) : iso(current.recurrence_next_at);
    const status = patch.status !== undefined ? patch.status : current.status;
    const completedAt = patch.status !== undefined ? (patch.status === "done" ? now().toISOString() : null) : iso(current.completed_at);

    yield* sql`update task set
      title = ${title}, description_html = ${descriptionHtml}, priority = ${priority}, list_id = ${listId},
      parent_task_id = ${parentId}, position = ${position}, habit_id = ${habitId}, assignee_user_id = ${assigneeUserId},
      start_at = ${startAt}, end_at = ${endAt}, all_day = ${allDay}, recurrence_rule = ${recurrenceRule},
      recurrence_next_at = ${recurrenceNextAt}, status = ${status}, completed_at = ${completedAt}, updated_at = ${now().toISOString()}
      where id = ${id} and workspace_id = ${scope.workspaceId}`;

    if (patch.tagIds !== undefined) {
      yield* sql`delete from task_tag where task_id = ${id}`;
      for (const tagId of patch.tagIds) {
        yield* sql`insert into task_tag (task_id, tag_id) values (${id}, ${tagId}) on conflict do nothing`;
      }
    }
    return yield* getTask(sql, scope, id);
  });
}

function collectDescendantTaskIds(sql: Db, id: string, acc: string[] = []): Effect.Effect<string[], import("@effect/sql/SqlError").SqlError> {
  return Effect.gen(function* () {
    const children = yield* sql<{ id: string }>`select id from task where parent_task_id = ${id}`;
    for (const child of children) {
      acc.push(child.id);
      yield* collectDescendantTaskIds(sql, child.id, acc);
    }
    return acc;
  });
}

export function deleteTask(sql: Db, scope: Scope, id: string) {
  return Effect.gen(function* () {
    const ids = [...(yield* collectDescendantTaskIds(sql, id)), id];
    if (ids.length) {
      yield* sql`delete from checklist_item where task_id in ${inList(ids)}`;
      yield* sql`delete from task_tag where task_id in ${inList(ids)}`;
      yield* sql`delete from task where id in ${inList(ids)} and workspace_id = ${scope.workspaceId}`;
    }
  });
}

export function completeTask(sql: Db, scope: Scope, id: string, done: boolean) {
  return Effect.gen(function* () {
    const row = yield* sql<TaskRow>`select * from task where id = ${id} and workspace_id = ${scope.workspaceId} and ${spaceScope(scope)} limit 1`;
    if (!row[0]) return yield* Effect.fail(new HostError({ code: "not_found", message: "not_found", retryable: false }));
    const task = row[0];

    if (!done) {
      const updated = yield* updateTask(sql, scope, id, { status: "open" });
      return { task: updated!, spawned: null };
    }

    const rule = parseRule(task.recurrence_rule);
    const completedCount = yield* sql<{ n: string | number }>`
      select count(*) as n from task where list_id = ${task.list_id} and title = ${task.title} and status = 'done'`;
    const alreadyDone = Number(completedCount[0]?.n ?? 0);

    let spawned: TaskDto | null = null;
    if (rule && canRecur(task.recurrence_rule, alreadyDone + 1)) {
      const anchor = task.recurrence_next_at ? new Date(task.recurrence_next_at) : task.start_at ? new Date(task.start_at) : new Date();
      const nextStart = nextOccurrence(task.recurrence_rule, anchor);
      if (nextStart) {
        const duration = task.start_at && task.end_at ? new Date(task.end_at).getTime() - new Date(task.start_at).getTime() : 0;
        const nextId = newId("tsk");
        yield* sql`insert into task (
          id, workspace_id, space_id, list_id, parent_task_id, title, description_html, status, priority,
          start_at, end_at, all_day, recurrence_rule, recurrence_next_at, habit_id, completed_at,
          assignee_user_id, position, created_at, updated_at
        ) values (
          ${nextId}, ${task.workspace_id}, ${task.space_id}, ${task.list_id}, null, ${task.title},
          ${task.description_html}, 'open', ${task.priority}, ${nextStart.toISOString()}, ${new Date(nextStart.getTime() + duration).toISOString()},
          ${task.all_day}, ${task.recurrence_rule}, ${nextStart.toISOString()}, ${task.habit_id}, null,
          ${task.assignee_user_id}, ${task.position}, ${now().toISOString()}, ${now().toISOString()}
        )`;
        const cl = yield* sql<ChecklistItemRow>`select * from checklist_item where task_id = ${id} order by position`;
        for (const item of cl) {
          yield* sql`insert into checklist_item (id, workspace_id, task_id, content, checked, position, created_at, updated_at)
            values (${newId("chk")}, ${task.workspace_id}, ${nextId}, ${item.content}, false, ${item.position}, ${now().toISOString()}, ${now().toISOString()})`;
        }
        const tagLinks = yield* sql<{ task_id: string; tag_id: string }>`select task_id, tag_id from task_tag where task_id = ${id}`;
        for (const t of tagLinks) {
          yield* sql`insert into task_tag (task_id, tag_id) values (${nextId}, ${t.tag_id}) on conflict do nothing`;
        }
        spawned = yield* getTask(sql, scope, nextId);
      }
    }

    const completed = yield* updateTask(sql, scope, id, { status: "done" });
    return { task: completed!, spawned };
  });
}

export function reorderTasks(sql: Db, scope: Scope, taskId: string, beforeId: string | null, afterId: string | null, listId?: string) {
  return Effect.gen(function* () {
    const targetList =
      listId ?? (yield* sql<{ list_id: string }>`select list_id from task where id = ${taskId} and workspace_id = ${scope.workspaceId} limit 1`)[0]?.list_id;
    if (!targetList) return;
    let pos: number;
    if (beforeId && afterId) {
      const before = (yield* sql<{ position: number }>`select position from task where id = ${beforeId} limit 1`)[0];
      const after = (yield* sql<{ position: number }>`select position from task where id = ${afterId} limit 1`)[0];
      pos = Math.round(((before?.position ?? 0) + (after?.position ?? 0)) / 2);
    } else if (beforeId) {
      const before = (yield* sql<{ position: number }>`select position from task where id = ${beforeId} limit 1`)[0];
      pos = (before?.position ?? 0) + 1024;
    } else {
      const max = (yield* sql<{ max: number | null }>`select max(position) as max from task where list_id = ${targetList}`)[0];
      pos = (max?.max ?? -1024) + 1024;
    }
    if (listId) {
      yield* sql`update task set position = ${pos}, list_id = ${listId}, updated_at = ${now().toISOString()} where id = ${taskId} and workspace_id = ${scope.workspaceId}`;
    } else {
      yield* sql`update task set position = ${pos}, updated_at = ${now().toISOString()} where id = ${taskId} and workspace_id = ${scope.workspaceId}`;
    }
  });
}

// --- checklist ---

export function addChecklistItem(sql: Db, scope: Scope, taskId: string, content: string) {
  return Effect.gen(function* () {
    const task = yield* sql<TaskRow>`select * from task where id = ${taskId} and workspace_id = ${scope.workspaceId} and ${spaceScope(scope)} limit 1`;
    if (!task[0]) return null;
    const max = (yield* sql<{ max: number | null }>`select max(position) as max from checklist_item where task_id = ${taskId}`)[0];
    const id = newId("chk");
    const rows = yield* sql<ChecklistItemRow>`insert into checklist_item (id, workspace_id, task_id, content, checked, position, created_at, updated_at)
      values (${id}, ${scope.workspaceId}, ${taskId}, ${content}, false, ${(max?.max ?? -1024) + 1024}, ${now().toISOString()}, ${now().toISOString()}) returning *`;
    return rowToChecklist(rows[0]!);
  });
}

export function updateChecklistItem(sql: Db, scope: Scope, id: string, patch: { content?: string; checked?: boolean; position?: number }) {
  return Effect.gen(function* () {
    const existing = yield* sql<ChecklistItemRow>`select * from checklist_item where id = ${id} and workspace_id = ${scope.workspaceId} limit 1`;
    if (!existing[0]) return null;
    const content = patch.content !== undefined ? patch.content : existing[0].content;
    const checked = patch.checked !== undefined ? patch.checked : existing[0].checked;
    const position = patch.position !== undefined ? patch.position : existing[0].position;
    const rows =
      yield* sql<ChecklistItemRow>`update checklist_item set content = ${content}, checked = ${checked}, position = ${position}, updated_at = ${now().toISOString()}
      where id = ${id} and workspace_id = ${scope.workspaceId} returning *`;
    return rows[0] ? rowToChecklist(rows[0]) : null;
  });
}

export function deleteChecklistItem(sql: Db, scope: Scope, id: string) {
  return Effect.gen(function* () {
    const rows = yield* sql<{ id: string }>`delete from checklist_item where id = ${id} and workspace_id = ${scope.workspaceId} returning id`;
    return rows.length > 0;
  });
}

// --- lists ---

function countByList(sql: Db, scope: Scope, listIds: string[]) {
  return Effect.gen(function* () {
    const out = new Map<string, { open: number; dueToday: number }>();
    if (!listIds.length) return out;
    const { start, end } = smartRanges(new Date(), "today")!;
    const rows = yield* sql<{ list_id: string; status: string; start_at: Date | string | null }>`
      select list_id, status, start_at from task
      where workspace_id = ${scope.workspaceId} and list_id in ${inList(listIds)} and parent_task_id is null and status = 'open'`;
    for (const r of rows) {
      const entry = out.get(r.list_id) ?? { open: 0, dueToday: 0 };
      entry.open += 1;
      const s = r.start_at ? new Date(r.start_at) : null;
      if (s && s.getTime() <= end.getTime() && s.getTime() >= start.getTime() - 1000 * 60 * 60 * 24 * 365) entry.dueToday += 1;
      out.set(r.list_id, entry);
    }
    return out;
  });
}

export function listLists(sql: Db, scope: Scope) {
  return Effect.gen(function* () {
    const rows = yield* sql<ListRow>`select * from list where workspace_id = ${scope.workspaceId} and ${spaceScope(scope)} order by position, created_at`;
    const counts = yield* countByList(
      sql,
      scope,
      rows.map((l) => l.id),
    );
    return rows.map((l) => ({
      id: l.id,
      spaceId: l.space_id,
      name: l.name,
      color: l.color,
      icon: l.icon,
      position: l.position,
      openCount: counts.get(l.id)?.open ?? 0,
      dueTodayCount: counts.get(l.id)?.dueToday ?? 0,
      createdAt: iso(l.created_at)!,
      updatedAt: iso(l.updated_at)!,
    }));
  });
}

export interface CreateListInput {
  spaceId: string;
  name: string;
  color?: string | null;
  icon?: string | null;
}

export function createList(sql: Db, scope: Scope, input: CreateListInput) {
  return Effect.gen(function* () {
    const max = (yield* sql<{ max: number | null }>`select max(position) as max from list where space_id = ${input.spaceId}`)[0]?.max;
    const id = newId("lst");
    yield* sql`insert into list (id, workspace_id, space_id, name, color, icon, position, archived_at, created_at, updated_at)
      values (${id}, ${scope.workspaceId}, ${input.spaceId}, ${input.name}, ${input.color ?? null}, ${input.icon ?? null},
        ${(max ?? -1024) + 1024}, null, ${now().toISOString()}, ${now().toISOString()})`;
    return {
      id,
      spaceId: input.spaceId,
      name: input.name,
      color: input.color ?? null,
      icon: input.icon ?? null,
      position: (max ?? -1024) + 1024,
      openCount: 0,
      dueTodayCount: 0,
      createdAt: now().toISOString(),
      updatedAt: now().toISOString(),
    };
  });
}

export interface UpdateListInput {
  name?: string;
  color?: string | null;
  icon?: string | null;
  position?: number;
}

export function updateList(sql: Db, scope: Scope, id: string, patch: UpdateListInput) {
  return Effect.gen(function* () {
    const existing = yield* sql<ListRow>`select * from list where id = ${id} and workspace_id = ${scope.workspaceId} and ${spaceScope(scope)} limit 1`;
    if (!existing[0]) return null;
    const current = existing[0];
    const name = patch.name !== undefined ? patch.name : current.name;
    const color = patch.color !== undefined ? patch.color : current.color;
    const icon = patch.icon !== undefined ? patch.icon : current.icon;
    const position = patch.position !== undefined ? patch.position : current.position;
    const rows = yield* sql<ListRow>`update list set name = ${name}, color = ${color}, icon = ${icon},
      position = ${position}, updated_at = ${now().toISOString()} where id = ${id} and workspace_id = ${scope.workspaceId} returning *`;
    if (!rows[0]) return null;
    return {
      id: rows[0].id,
      spaceId: rows[0].space_id,
      name: rows[0].name,
      color: rows[0].color,
      icon: rows[0].icon,
      position: rows[0].position,
      openCount: 0,
      dueTodayCount: 0,
      createdAt: iso(rows[0].created_at)!,
      updatedAt: iso(rows[0].updated_at)!,
    };
  });
}

export function deleteList(sql: Db, scope: Scope, id: string) {
  return Effect.gen(function* () {
    const tasks = yield* sql<{ id: string }>`select id from task where list_id = ${id}`;
    for (const t of tasks) yield* deleteTask(sql, scope, t.id);
    yield* sql`delete from list where id = ${id} and workspace_id = ${scope.workspaceId}`;
  });
}

// --- overview ---

export function overview(sql: Db, scope: Scope) {
  return Effect.gen(function* () {
    const lists = yield* listLists(sql, scope);
    const counts = { today: 0, tomorrow: 0, week: 0, month: 0, all: 0, completed: 0 };
    const withSpace = yield* sql<{ status: string; start_at: Date | string | null; completed_at: Date | string | null }>`
      select status, start_at, completed_at from task
      where workspace_id = ${scope.workspaceId} and ${spaceScope(scope)} and parent_task_id is null`;
    const nowDate = new Date();
    for (const r of withSpace) {
      if (r.status === "open") counts.all += 1;
      if (r.status === "done") {
        counts.completed += 1;
        continue;
      }
      if (r.status === "trashed") continue;
      const s = r.start_at ? new Date(r.start_at) : null;
      if (!s) continue;
      if (isInRange(s, smartRanges(nowDate, "today")!)) counts.today += 1;
      if (isInRange(s, smartRanges(nowDate, "tomorrow")!)) counts.tomorrow += 1;
      if (isInRange(s, smartRanges(nowDate, "week")!)) counts.week += 1;
      if (isInRange(s, smartRanges(nowDate, "month")!)) counts.month += 1;
    }
    return { lists, counts };
  });
}

// --- habits ---

export function listHabits(sql: Db, scope: Scope, from?: string, to?: string) {
  return Effect.gen(function* () {
    const rows = yield* sql<HabitRow>`select * from habit where workspace_id = ${scope.workspaceId} and ${spaceScope(scope)} order by created_at`;
    if (!rows.length) return [];
    const logRows = yield* sql<HabitLogRow>`select * from habit_log where habit_id in ${inList(rows.map((h) => h.id))}`;
    const byHabit = new Map<string, HabitLogRow[]>();
    for (const log of logRows) {
      const list = byHabit.get(log.habit_id) ?? [];
      list.push(log);
      byHabit.set(log.habit_id, list);
    }
    return rows.map((h) => {
      const logs = (byHabit.get(h.id) ?? [])
        .filter((l) => (!from || l.log_date >= from) && (!to || l.log_date <= to))
        .sort((a, b) => a.log_date.localeCompare(b.log_date));
      return {
        id: h.id,
        name: h.name,
        color: h.color,
        icon: h.icon,
        schedule: h.schedule,
        intervalDays: h.interval_days,
        byWeekday: h.by_weekday,
        targetCount: h.target_count,
        goalStreak: h.goal_streak,
        direction: h.direction,
        createdAt: iso(h.created_at)!,
        updatedAt: iso(h.updated_at)!,
        logs: logs.map(rowToHabitLog),
        streak: computeStreak(h, logs),
        bestStreak: computeBestStreak(h, logs),
        totalCheckIns: logs.reduce((n, l) => n + l.count, 0),
      };
    });
  });
}

export interface CreateHabitInput {
  spaceId: string;
  name: string;
  color?: string | null;
  icon?: string | null;
  schedule?: HabitSchedule;
  intervalDays?: number | null;
  byWeekday?: number[] | null;
  targetCount?: number;
  goalStreak?: number | null;
  direction?: HabitDirection;
}

export function createHabit(sql: Db, scope: Scope, input: CreateHabitInput) {
  return Effect.gen(function* () {
    const id = newId("hbt");
    yield* sql`insert into habit (id, workspace_id, space_id, name, color, icon, schedule, interval_days, by_weekday, target_count, goal_streak, direction, archived_at, created_at, updated_at)
      values (${id}, ${scope.workspaceId}, ${input.spaceId}, ${input.name}, ${input.color ?? null}, ${input.icon ?? null},
        ${input.schedule ?? "daily"}, ${input.intervalDays ?? null}, ${input.byWeekday ?? null}, ${input.targetCount ?? 1},
        ${input.goalStreak ?? null}, ${input.direction ?? "build"}, null, ${now().toISOString()}, ${now().toISOString()})`;
    const habits = yield* listHabits(sql, scope);
    return habits.find((h) => h.id === id) ?? null;
  });
}

export function updateHabit(sql: Db, scope: Scope, id: string, patch: Partial<CreateHabitInput> & { archived?: boolean }) {
  return Effect.gen(function* () {
    const existing = yield* sql<HabitRow>`select * from habit where id = ${id} and workspace_id = ${scope.workspaceId} and ${spaceScope(scope)} limit 1`;
    if (!existing[0]) return null;
    const current = existing[0];
    const name = patch.name !== undefined ? patch.name : current.name;
    const color = patch.color !== undefined ? patch.color : current.color;
    const icon = patch.icon !== undefined ? patch.icon : current.icon;
    const schedule = patch.schedule !== undefined ? patch.schedule : current.schedule;
    const intervalDays = patch.intervalDays !== undefined ? patch.intervalDays : current.interval_days;
    const byWeekday = patch.byWeekday !== undefined ? patch.byWeekday : current.by_weekday;
    const targetCount = patch.targetCount !== undefined ? patch.targetCount : current.target_count;
    const goalStreak = patch.goalStreak !== undefined ? patch.goalStreak : current.goal_streak;
    const direction = patch.direction !== undefined ? patch.direction : current.direction;
    const archivedAt = patch.archived !== undefined ? (patch.archived ? now().toISOString() : null) : current.archived_at;
    yield* sql`update habit set name = ${name}, color = ${color}, icon = ${icon}, schedule = ${schedule},
      interval_days = ${intervalDays}, by_weekday = ${byWeekday}, target_count = ${targetCount}, goal_streak = ${goalStreak},
      direction = ${direction}, archived_at = ${archivedAt}, updated_at = ${now().toISOString()}
      where id = ${id} and workspace_id = ${scope.workspaceId}`;
    const habits = yield* listHabits(sql, scope);
    return habits.find((h) => h.id === id) ?? null;
  });
}

export function deleteHabit(sql: Db, scope: Scope, id: string) {
  return Effect.gen(function* () {
    const rows = yield* sql<{ id: string }>`delete from habit where id = ${id} and workspace_id = ${scope.workspaceId} returning id`;
    yield* sql`delete from habit_log where habit_id = ${id}`;
    return rows.length > 0;
  });
}

export function logHabit(sql: Db, scope: Scope, habitId: string, date: string, delta: number) {
  return Effect.gen(function* () {
    const habit = yield* sql<HabitRow>`select * from habit where id = ${habitId} and workspace_id = ${scope.workspaceId} and ${spaceScope(scope)} limit 1`;
    if (!habit[0]) return null;
    const existing = yield* sql<HabitLogRow>`select * from habit_log where habit_id = ${habitId} and log_date = ${date} limit 1`;
    if (existing[0]) {
      const count = Math.max(0, existing[0].count + delta);
      if (count === 0) {
        yield* sql`delete from habit_log where id = ${existing[0].id}`;
        return null;
      }
      const rows = yield* sql<HabitLogRow>`update habit_log set count = ${count} where id = ${existing[0].id} returning *`;
      return rows[0] ? rowToHabitLog(rows[0]) : null;
    }
    if (delta <= 0) return null;
    const id = newId("hlg");
    const rows = yield* sql<HabitLogRow>`insert into habit_log (id, workspace_id, habit_id, log_date, count, note, created_at)
      values (${id}, ${scope.workspaceId}, ${habitId}, ${date}, ${delta}, null, ${now().toISOString()}) returning *`;
    return rows[0] ? rowToHabitLog(rows[0]) : null;
  });
}

export function ensureDefaultStructure(sql: Db, scope: Scope, spaceId: string) {
  return Effect.gen(function* () {
    const existing = yield* sql<{ id: string }>`select id from list where space_id = ${spaceId} and workspace_id = ${scope.workspaceId} limit 1`;
    if (existing[0]) return;
    yield* createList(sql, scope, { spaceId, name: "Inbox" });
  });
}

// --- streak math (module-level pure helpers) ---

function scheduledDays(h: HabitRow): number[] | null {
  if (h.schedule === "weekly") return h.by_weekday?.length ? h.by_weekday : null;
  return null;
}

function dayMet(h: HabitRow, logs: HabitLogRow[], date: string): boolean {
  const total = logs.filter((l) => l.log_date === date).reduce((n, l) => n + l.count, 0);
  return total >= h.target_count;
}

function computeStreak(h: HabitRow, logs: HabitLogRow[]): number {
  const days = scheduledDays(h);
  const met = new Set(logs.filter((l) => dayMet(h, logs, l.log_date)).map((l) => l.log_date));
  const cursor = new Date();
  cursor.setHours(0, 0, 0, 0);
  let streak = 0;
  for (let i = 0; i < 3660; i++) {
    const key = toDayKey(cursor);
    if (days === null || days.includes(cursor.getDay())) {
      if (met.has(key)) streak += 1;
      else if (i > 0) break;
      else if (!met.has(key)) {
        // today not yet done — keep looking back, don't break yet
      }
    }
    cursor.setDate(cursor.getDate() - 1);
  }
  return streak;
}

function computeBestStreak(h: HabitRow, logs: HabitLogRow[]): number {
  const days = scheduledDays(h);
  const met = logs
    .filter((l) => dayMet(h, logs, l.log_date))
    .map((l) => l.log_date)
    .sort();
  if (!met.length) return 0;
  let best = 1;
  let run = 1;
  let prev = new Date(`${met[0]}T00:00:00`);
  for (let i = 1; i < met.length; i++) {
    const cur = new Date(`${met[i]}T00:00:00`);
    const diffDays = Math.round((cur.getTime() - prev.getTime()) / 86400000);
    let consecutive = diffDays === 1;
    if (days !== null) {
      let missing = false;
      const probe = new Date(prev.getTime());
      probe.setDate(probe.getDate() + 1);
      while (probe < cur) {
        if (days.includes(probe.getDay()) && !met.includes(toDayKey(probe))) missing = true;
        probe.setDate(probe.getDate() + 1);
      }
      consecutive = !missing;
    }
    if (consecutive) run += 1;
    else run = 1;
    best = Math.max(best, run);
    prev = cur;
  }
  return best;
}
