import { Effect } from "effect";
import { ulid } from "ulid";
import { notFound } from "../errors.js";
import { assertInProject, BLANK_PROGRESS, progress, resolveProject, type Db, type ProjectRow } from "./shared.js";
import { toApi, toApiList } from "../rows.js";
import type { Epic, Milestone, Progress } from "../../shared/model.js";

const blank = BLANK_PROGRESS;

export function listEpics(sql: Db, project: ProjectRow): Effect.Effect<Epic[], any, any> {
  return Effect.gen(function* () {
    const [rows, prog, labels] = yield* Effect.all([
      sql`select * from epic where project_id = ${project.id} order by position`,
      progress(sql, project.id, "epic_id"),
      sql`select el.epic_id, el.label_id from epic_label el join epic e on e.id = el.epic_id where e.project_id = ${project.id}`,
    ]);
    return (rows as any[]).map((r) => ({
      ...toApi(r),
      progress: prog.get(r.id) ?? blank,
      labelIds: (labels as any[]).filter((l) => l.epic_id === r.id).map((l) => l.label_id),
    }));
  });
}

export function getEpic(sql: Db, project: ProjectRow, id: string): Effect.Effect<Epic, any, any> {
  return Effect.gen(function* () {
    const rows = yield* sql`select * from epic where id = ${id} and project_id = ${project.id} limit 1`;
    if (!rows[0]) return yield* notFound("epic");
    const [prog, labels] = yield* Effect.all([progress(sql, project.id, "epic_id"), sql`select label_id from epic_label where epic_id = ${id}`]);
    return { ...toApi(rows[0]), progress: prog.get(id) ?? blank, labelIds: (labels as any[]).map((l) => l.label_id) };
  });
}

export function listMilestones(sql: Db, project: ProjectRow): Effect.Effect<Milestone[], any, any> {
  return Effect.gen(function* () {
    const [rows, prog] = yield* Effect.all([
      sql`select * from milestone where project_id = ${project.id} order by start_date`,
      progress(sql, project.id, "milestone_id"),
    ]);
    const today = new Date().toISOString().slice(0, 10);
    return (rows as any[]).map((r) => {
      const a = toApi<Milestone>(r);
      const state = a.completedAt || a.endDate < today ? "completed" : a.startDate > today ? "upcoming" : "active";
      return { ...a, progress: prog.get(r.id) ?? blank, state };
    });
  });
}

export function getMilestone(sql: Db, project: ProjectRow, id: string): Effect.Effect<Milestone, any, any> {
  return Effect.gen(function* () {
    const rows = yield* sql`select * from milestone where id = ${id} and project_id = ${project.id} limit 1`;
    if (!rows[0]) return yield* notFound("milestone");
    const [prog] = yield* Effect.all([progress(sql, project.id, "milestone_id")]);
    const a = toApi<Milestone>(rows[0]);
    const today = new Date().toISOString().slice(0, 10);
    const state = a.completedAt || a.endDate < today ? "completed" : a.startDate > today ? "upcoming" : "active";
    return { ...a, progress: prog.get(id) ?? blank, state };
  });
}

export function setEpicLabels(sql: Db, project: ProjectRow, id: string, labelIds: string[]): Effect.Effect<void, any, any> {
  return Effect.gen(function* () {
    yield* assertInProject(sql, "epic", id, project.id, "epic");
    for (const l of labelIds) yield* assertInProject(sql, "label", l, project.id, "label");
    yield* sql.withTransaction(
      Effect.gen(function* () {
        yield* sql`delete from epic_label where epic_id = ${id}`;
        if (labelIds.length) yield* sql`insert into epic_label ${sql.insert(labelIds.map((label_id) => ({ epic_id: id, label_id })))}`;
      }),
    );
  });
}

export function getTimeline(sql: Db, project: ProjectRow) {
  return Effect.gen(function* () {
    const [epics, milestones, tickets, prog] = yield* Effect.all([
      sql`select * from epic where project_id = ${project.id} order by position`,
      sql`select * from milestone where project_id = ${project.id} order by start_date`,
      sql`select t.id, t.sequence_number, t.title, t.epic_id, t.milestone_id, t.start_date, t.due_date, t.assignee_user_id, t.priority,
          s.category as status_category, s.color as status_color
        from ticket t join status s on s.id = t.status_id
        where t.project_id = ${project.id} and t.archived_at is null and (t.start_date is not null or t.due_date is not null)
        order by t.start_date`,
      progress(sql, project.id, "epic_id"),
    ]);
    return {
      epics: (epics as any[]).map((e) => ({ ...toApi(e), progress: prog.get(e.id) ?? blank })),
      milestones: toApiList(milestones),
      tickets: (tickets as any[]).map((t) => ({ ...toApi(t), identifier: `${project.key}-${t.sequence_number}` })),
    };
  });
}

export { notFound, toApi, toApiList, ulid };
export type { Progress };
