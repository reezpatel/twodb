import { Effect } from "effect";
import { PluginDatabase } from "@twodb/plugin-sdk/server";
import { allowsSpace, scope } from "./scope.js";
import { decode, fail, safe } from "./errors.js";
import * as D from "./domain.js";
import * as repo from "./repository.js";

const ok = { ok: true as const };

/** Guard a caller-supplied Space on writes: it must be within the actor's allowed set. */
const requireSpace = (spaceId: string) =>
  Effect.gen(function* () {
    const sc = yield* scope;
    if (!allowsSpace(sc, spaceId)) return yield* fail("space_forbidden", "space_forbidden");
    return spaceId;
  });

const notFoundTask = () => fail("task_not_found", "task_not_found");

export const handlers = {
  // --- lists ---

  "lists.list": () =>
    safe(
      Effect.gen(function* () {
        return yield* repo.listLists(yield* PluginDatabase, yield* scope);
      }),
    ),

  "lists.create": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(D.CreateListInput, input);
        const spaceId = yield* requireSpace(body.spaceId);
        const created = yield* repo.createList(yield* PluginDatabase, yield* scope, {
          spaceId,
          name: body.name,
          color: body.color ?? null,
          icon: body.icon ?? null,
        });
        if (!created) return yield* fail("not_found", "not_found");
        return created;
      }),
    ),

  "lists.update": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(D.UpdateListInput, input);
        const updated = yield* repo.updateList(yield* PluginDatabase, yield* scope, body.id, {
          name: body.name,
          color: body.color,
          icon: body.icon,
          position: body.position,
        });
        if (!updated) return yield* fail("not_found", "not_found");
        return updated;
      }),
    ),

  "lists.delete": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(D.DeleteListInput, input);
        yield* repo.deleteList(yield* PluginDatabase, yield* scope, body.id);
        return ok;
      }),
    ),

  // --- tasks ---

  "tasks.list": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(D.ListTasksInput, input ?? {});
        return yield* repo.listTasks(yield* PluginDatabase, yield* scope, {
          listId: body.listId,
          spaceId: body.spaceId,
          smart: body.smart,
          status: body.status,
          tagId: body.tagId,
          q: body.q,
          from: body.from,
          to: body.to,
          limit: body.limit,
        });
      }),
    ),

  "tasks.create": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(D.CreateTaskInput, input);
        const created = yield* repo.createTask(yield* PluginDatabase, yield* scope, {
          listId: body.listId,
          parentId: body.parentId ?? null,
          title: body.title,
          descriptionHtml: body.descriptionHtml ?? null,
          priority: body.priority ?? "none",
          startAt: body.startAt ?? null,
          endAt: body.endAt ?? null,
          allDay: body.allDay ?? false,
          recurrenceRule: body.recurrenceRule ?? null,
          habitId: body.habitId ?? null,
          assigneeUserId: body.assigneeUserId ?? null,
          tagIds: body.tagIds ? [...body.tagIds] : undefined,
          tagNames: body.tagNames ? [...body.tagNames] : undefined,
        });
        if (!created) return yield* fail("list_not_found", "list_not_found");
        return created;
      }),
    ),

  "tasks.get": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(D.GetTaskInput, input);
        const task = yield* repo.getTask(yield* PluginDatabase, yield* scope, body.id);
        if (!task) return yield* fail("not_found", "not_found");
        return task;
      }),
    ),

  "tasks.update": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(D.UpdateTaskInput, input);
        const updated = yield* repo.updateTask(yield* PluginDatabase, yield* scope, body.id, {
          listId: body.listId,
          parentId: body.parentId,
          title: body.title,
          descriptionHtml: body.descriptionHtml,
          status: body.status,
          priority: body.priority,
          startAt: body.startAt,
          endAt: body.endAt,
          allDay: body.allDay,
          recurrenceRule: body.recurrenceRule,
          habitId: body.habitId,
          assigneeUserId: body.assigneeUserId,
          position: body.position,
          tagIds: body.tagIds ? [...body.tagIds] : undefined,
        });
        if (!updated) return yield* fail("not_found", "not_found");
        return updated;
      }),
    ),

  "tasks.delete": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(D.DeleteTaskInput, input);
        yield* repo.deleteTask(yield* PluginDatabase, yield* scope, body.id);
        return ok;
      }),
    ),

  "tasks.complete": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(D.CompleteTaskInput, input);
        return yield* repo.completeTask(yield* PluginDatabase, yield* scope, body.id, body.done);
      }),
    ),

  "tasks.reorder": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(D.ReorderTaskInput, input);
        yield* repo.reorderTasks(yield* PluginDatabase, yield* scope, body.taskId, body.beforeId ?? null, body.afterId ?? null, body.listId);
        return ok;
      }),
    ),

  // --- checklist ---

  "checklist.add": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(D.AddChecklistInput, input);
        const item = yield* repo.addChecklistItem(yield* PluginDatabase, yield* scope, body.id, body.content);
        if (!item) return yield* notFoundTask();
        return item;
      }),
    ),

  "checklist.update": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(D.UpdateChecklistInput, input);
        const updated = yield* repo.updateChecklistItem(yield* PluginDatabase, yield* scope, body.id, {
          content: body.content,
          checked: body.checked,
          position: body.position,
        });
        if (!updated) return yield* fail("not_found", "not_found");
        return updated;
      }),
    ),

  "checklist.delete": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(D.DeleteChecklistInput, input);
        return { ok: yield* repo.deleteChecklistItem(yield* PluginDatabase, yield* scope, body.id) };
      }),
    ),

  // --- tags ---

  "tags.list": () =>
    safe(
      Effect.gen(function* () {
        return yield* repo.listTags(yield* PluginDatabase, yield* scope);
      }),
    ),

  "tags.ensure": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(D.EnsureTagInput, input);
        const spaceId = yield* requireSpace(body.spaceId);
        return yield* repo.ensureTag(yield* PluginDatabase, yield* scope, spaceId, body.name);
      }),
    ),

  "tags.update": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(D.UpdateTagInput, input);
        const updated = yield* repo.updateTag(yield* PluginDatabase, yield* scope, body.id, { name: body.name, color: body.color });
        if (!updated) return yield* fail("not_found", "not_found");
        return updated;
      }),
    ),

  "tags.delete": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(D.DeleteTagInput, input);
        return { ok: yield* repo.deleteTag(yield* PluginDatabase, yield* scope, body.id) };
      }),
    ),

  // --- overview ---

  "overview.get": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(D.OverviewInput, input ?? {});
        const sc = yield* scope;
        const sql = yield* PluginDatabase;
        // First use in a Space with nothing: seed a default Inbox list. The UI passes an explicit
        // Space (the console's default) so the seed also works when the actor has all-Space access.
        let seedSpace = body.spaceId && allowsSpace(sc, body.spaceId) ? body.spaceId : null;
        if (!seedSpace && !sc.allSpaces && sc.spaceIds.length === 1) seedSpace = sc.spaceIds[0];
        if (seedSpace) yield* repo.ensureDefaultStructure(sql, sc, seedSpace);
        return yield* repo.overview(sql, sc);
      }),
    ),

  // --- habits ---

  "habits.list": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(D.ListHabitsInput, input ?? {});
        return yield* repo.listHabits(yield* PluginDatabase, yield* scope, body.from, body.to);
      }),
    ),

  "habits.create": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(D.CreateHabitInput, input);
        const spaceId = yield* requireSpace(body.spaceId);
        return yield* repo.createHabit(yield* PluginDatabase, yield* scope, {
          spaceId,
          name: body.name,
          color: body.color ?? null,
          icon: body.icon ?? null,
          schedule: body.schedule,
          intervalDays: body.intervalDays ?? null,
          byWeekday: body.byWeekday ? [...body.byWeekday] : null,
          targetCount: body.targetCount ?? 1,
          goalStreak: body.goalStreak ?? null,
          direction: body.direction,
        });
      }),
    ),

  "habits.update": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(D.UpdateHabitInput, input);
        const updated = yield* repo.updateHabit(yield* PluginDatabase, yield* scope, body.id, {
          name: body.name,
          color: body.color,
          icon: body.icon,
          schedule: body.schedule,
          intervalDays: body.intervalDays,
          byWeekday: body.byWeekday ? [...body.byWeekday] : undefined,
          targetCount: body.targetCount,
          goalStreak: body.goalStreak,
          direction: body.direction,
          archived: body.archived,
        });
        if (!updated) return yield* fail("not_found", "not_found");
        return updated;
      }),
    ),

  "habits.delete": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(D.DeleteHabitInput, input);
        return { ok: yield* repo.deleteHabit(yield* PluginDatabase, yield* scope, body.id) };
      }),
    ),

  "habits.log": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(D.LogHabitInput, input);
        return yield* repo.logHabit(yield* PluginDatabase, yield* scope, body.id, body.date, body.delta);
      }),
    ),
};
