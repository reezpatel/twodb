import { Effect } from "effect";
import { ulid } from "ulid";
import { badRequest, notFound } from "../errors.js";
import { frag, inList, type Fragment } from "../fragment.js";
import { allowsSpace, type Scope } from "../scope.js";
import type { Habit, HabitLog, HabitSchedule, SpaceDefaultBoard } from "../../shared/model.js";
import type { Db } from "./shared.js";

function spaceScope(sc: Scope): Fragment {
  return sc.allSpaces ? frag`true` : frag`space_id in ${inList(sc.spaceIds)}`;
}
export function listSpaceDefaults(sql: Db, sc: Scope): Effect.Effect<SpaceDefaultBoard[], any, any> {
  return Effect.map(
    sql<{ space_id: string; board_id: string | null }>`select b.space_id, min(d.board_id) as board_id from board b
      left join space_default_board d on d.workspace_id = b.workspace_id and d.space_id = b.space_id
      where b.workspace_id = ${sc.workspaceId} and ${spaceScope(sc)} group by b.space_id`,
    (rows) => rows.map((r) => ({ spaceId: r.space_id, boardId: r.board_id ?? null })),
  );
}
export function setSpaceDefault(sql: Db, sc: Scope, spaceId: string, boardId: string | null): Effect.Effect<{ ok: true }, any, any> {
  return Effect.gen(function* () {
    if (!allowsSpace(sc, spaceId)) return yield* badRequest("space_forbidden", "space_forbidden");
    if (boardId) {
      const valid = yield* sql`select id from board where id = ${boardId} and workspace_id = ${sc.workspaceId} and space_id = ${spaceId}`;
      if (!valid.length) return yield* badRequest("default board does not belong to the Space");
      yield* sql`insert into space_default_board (workspace_id, space_id, board_id, updated_by, updated_at)
        values (${sc.workspaceId}, ${spaceId}, ${boardId}, ${sc.userId}, ${new Date()})
        on conflict (workspace_id, space_id) do update set board_id = excluded.board_id, updated_by = excluded.updated_by, updated_at = excluded.updated_at`;
    } else {
      yield* sql`delete from space_default_board where workspace_id = ${sc.workspaceId} and space_id = ${spaceId}`;
    }
    return { ok: true as const };
  });
}

interface HabitRow {
  id: string;
  space_id: string;
  name: string;
  color: string | null;
  schedule: HabitSchedule;
  interval_days: number | null;
  by_weekday: number[] | null;
  target_count: number;
  goal_streak: number | null;
}
interface LogRow {
  id: string;
  habit_id: string;
  log_date: string;
  count: number;
}
const key = (date: Date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
const metDates = (habit: HabitRow, logs: readonly LogRow[]) => new Set(logs.filter((log) => log.habit_id === habit.id && log.count >= habit.target_count).map((log) => log.log_date));
function streak(habit: HabitRow, logs: readonly LogRow[], best = false): number {
  const met = metDates(habit, logs);
  const scheduled = (date: Date) => habit.schedule !== "weekly" || !habit.by_weekday?.length || habit.by_weekday.includes(date.getDay());
  if (best) {
    let longest = 0;
    let run = 0;
    let previous: Date | null = null;
    for (const dateKey of [...met].sort()) {
      const date = new Date(`${dateKey}T12:00:00`);
      if (previous) {
        const probe = new Date(previous);
        let consecutive = true;
        do {
          probe.setDate(probe.getDate() + 1);
          if (probe < date && scheduled(probe)) consecutive = false;
        } while (probe < date);
        run = consecutive ? run + 1 : 1;
      } else run = 1;
      longest = Math.max(longest, run);
      previous = date;
    }
    return longest;
  }
  let count = 0;
  const cursor = new Date();
  cursor.setHours(12, 0, 0, 0);
  for (let i = 0; i < 3660; i += 1) {
    if (scheduled(cursor)) {
      if (met.has(key(cursor))) count += 1;
      else if (i > 0) break;
    }
    cursor.setDate(cursor.getDate() - 1);
  }
  return count;
}
function toHabit(row: HabitRow, logs: readonly LogRow[]): Habit {
  const own = logs.filter((log) => log.habit_id === row.id);
  return {
    id: row.id,
    spaceId: row.space_id,
    name: row.name,
    color: row.color,
    schedule: row.schedule,
    intervalDays: row.interval_days,
    byWeekday: row.by_weekday,
    targetCount: row.target_count,
    goalStreak: row.goal_streak,
    logs: own.map((log): HabitLog => ({ id: log.id, habitId: log.habit_id, date: log.log_date, count: log.count })),
    streak: streak(row, logs),
    bestStreak: streak(row, logs, true),
    totalCheckIns: own.reduce((sum, log) => sum + log.count, 0),
  };
}

export function listHabits(sql: Db, sc: Scope): Effect.Effect<Habit[], any, any> {
  return Effect.gen(function* () {
    const rows = yield* sql<HabitRow>`select * from habit where workspace_id = ${sc.workspaceId} and ${spaceScope(sc)} and archived_at is null order by created_at`;
    if (!rows.length) return [];
    const logs = yield* sql<LogRow>`select * from habit_log where workspace_id = ${sc.workspaceId} and habit_id in ${inList(rows.map((row) => row.id))} order by log_date`;
    return rows.map((row) => toHabit(row, logs));
  });
}
export interface HabitInput {
  spaceId: string;
  name: string;
  color?: string | null;
  schedule?: HabitSchedule;
  intervalDays?: number | null;
  byWeekday?: readonly number[] | null;
  targetCount?: number;
  goalStreak?: number | null;
}
export function createHabit(sql: Db, sc: Scope, input: HabitInput): Effect.Effect<Habit | null, any, any> {
  return Effect.gen(function* () {
    const id = ulid();
    yield* sql`insert into habit ${sql.insert({
      id,
      workspace_id: sc.workspaceId,
      space_id: input.spaceId,
      name: input.name,
      color: input.color ?? null,
      schedule: input.schedule ?? "daily",
      interval_days: input.intervalDays ?? null,
      by_weekday: input.byWeekday ?? null,
      target_count: input.targetCount ?? 1,
      goal_streak: input.goalStreak ?? null,
    })}`;
    return (yield* listHabits(sql, sc)).find((habit) => habit.id === id) ?? null;
  });
}
export function updateHabit(sql: Db, sc: Scope, id: string, patch: Partial<HabitInput> & { archived?: boolean }): Effect.Effect<Habit | null, any, any> {
  return Effect.gen(function* () {
    const rows = yield* sql`update habit set ${sql.update({
      name: patch.name,
      color: patch.color,
      schedule: patch.schedule,
      interval_days: patch.intervalDays,
      by_weekday: patch.byWeekday,
      target_count: patch.targetCount,
      goal_streak: patch.goalStreak,
      archived_at: patch.archived === undefined ? undefined : patch.archived ? new Date() : null,
      updated_at: new Date(),
    })} where id = ${id} and workspace_id = ${sc.workspaceId} and ${spaceScope(sc)} returning id`;
    return rows.length ? (yield* listHabits(sql, sc)).find((habit) => habit.id === id) ?? null : null;
  });
}
export function deleteHabit(sql: Db, sc: Scope, id: string) {
  return sql`delete from habit where id = ${id} and workspace_id = ${sc.workspaceId} and ${spaceScope(sc)}`;
}
export function logHabit(sql: Db, sc: Scope, id: string, date: string, delta: number): Effect.Effect<HabitLog | null, any, any> {
  return sql.withTransaction(Effect.gen(function* () {
    const habits = yield* sql`select id from habit where id = ${id} and workspace_id = ${sc.workspaceId} and ${spaceScope(sc)}`;
    if (!habits.length) return yield* notFound("habit");
    const existing = yield* sql<LogRow>`select * from habit_log where habit_id = ${id} and log_date = ${date} for update`;
    const count = Math.max(0, (existing[0]?.count ?? 0) + delta);
    if (count === 0) {
      if (existing[0]) yield* sql`delete from habit_log where id = ${existing[0].id}`;
      return null;
    }
    const rows = existing[0]
      ? yield* sql<LogRow>`update habit_log set count = ${count} where id = ${existing[0].id} returning *`
      : yield* sql<LogRow>`insert into habit_log (id, workspace_id, habit_id, log_date, count)
          values (${ulid()}, ${sc.workspaceId}, ${id}, ${date}, ${count}) returning *`;
    return rows[0] ? { id: rows[0].id, habitId: id, date, count: rows[0].count } : null;
  }));
}
