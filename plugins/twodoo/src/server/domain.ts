import { Schema } from "effect";

// Wire types (mirror the legacy apps/twodoo manifest + repository payload shapes). Output DTOs are plain
// objects (the RPC boundary serializes JSON); input schemas below validate/decode RPC payloads.

export type Priority = "none" | "low" | "medium" | "high" | "urgent";
export type TaskStatus = "open" | "done" | "trashed";
export type HabitSchedule = "daily" | "weekly" | "interval" | "monthly";
export type HabitDirection = "build" | "quit";
export type SmartList = "today" | "tomorrow" | "week" | "month" | "all" | "completed";

export interface Tag {
  id: string;
  name: string;
  color: string | null;
  createdAt: string;
}

export interface ChecklistItem {
  id: string;
  taskId: string;
  content: string;
  checked: boolean;
  position: number;
}

export interface Task {
  id: string;
  listId: string;
  parentId: string | null;
  title: string;
  descriptionHtml: string | null;
  status: TaskStatus;
  priority: Priority;
  startAt: string | null;
  endAt: string | null;
  allDay: boolean;
  recurrenceRule: string | null;
  recurrenceNextAt: string | null;
  habitId: string | null;
  completedAt: string | null;
  assigneeUserId: string | null;
  position: number;
  createdAt: string;
  updatedAt: string;
  tags: Tag[];
  checklist: ChecklistItem[];
  checklistTotal: number;
  checklistDone: number;
}

/** A task list — a TickTick-style list belonging to exactly one Space. */
export interface TaskList {
  id: string;
  spaceId: string;
  name: string;
  color: string | null;
  icon: string | null;
  position: number;
  openCount: number;
  dueTodayCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface HabitLog {
  id: string;
  habitId: string;
  date: string;
  count: number;
  note: string | null;
}

export interface Habit {
  id: string;
  name: string;
  color: string | null;
  icon: string | null;
  schedule: HabitSchedule;
  intervalDays: number | null;
  byWeekday: number[] | null;
  targetCount: number;
  goalStreak: number | null;
  direction: HabitDirection;
  createdAt: string;
  updatedAt: string;
  logs: HabitLog[];
  streak: number;
  bestStreak: number;
  totalCheckIns: number;
}

export interface Overview {
  lists: TaskList[];
  counts: { today: number; tomorrow: number; week: number; month: number; all: number; completed: number };
}

// ---------------------------------------------------------------------------
// Input schemas.
// ---------------------------------------------------------------------------

const NullableString = Schema.NullOr(Schema.String);
const StringArray = Schema.Array(Schema.String);

export class CreateListInput extends Schema.Class<CreateListInput>("CreateListInput")({
  spaceId: Schema.String.pipe(Schema.minLength(1)),
  name: Schema.String.pipe(Schema.minLength(1)),
  color: Schema.optional(NullableString),
  icon: Schema.optional(NullableString),
}) {}

export class UpdateListInput extends Schema.Class<UpdateListInput>("UpdateListInput")({
  id: Schema.String.pipe(Schema.minLength(1)),
  name: Schema.optional(Schema.String),
  color: Schema.optional(NullableString),
  icon: Schema.optional(NullableString),
  position: Schema.optional(Schema.Number),
}) {}

export class DeleteListInput extends Schema.Class<DeleteListInput>("DeleteListInput")({ id: Schema.String.pipe(Schema.minLength(1)) }) {}

export class ListTasksInput extends Schema.Class<ListTasksInput>("ListTasksInput")({
  listId: Schema.optional(Schema.String),
  spaceId: Schema.optional(Schema.String),
  smart: Schema.optional(Schema.Literal("today", "tomorrow", "week", "month", "all", "completed")),
  status: Schema.optional(Schema.Literal("open", "done", "trashed", "any")),
  tagId: Schema.optional(Schema.String),
  q: Schema.optional(Schema.String),
  from: Schema.optional(Schema.String),
  to: Schema.optional(Schema.String),
  limit: Schema.optional(Schema.Number.pipe(Schema.int(), Schema.between(1, 5000))),
}) {}

export class CreateTaskInput extends Schema.Class<CreateTaskInput>("CreateTaskInput")({
  listId: Schema.String.pipe(Schema.minLength(1)),
  parentId: Schema.optional(NullableString),
  title: Schema.String.pipe(Schema.minLength(1)),
  descriptionHtml: Schema.optional(NullableString),
  priority: Schema.optional(Schema.Literal("none", "low", "medium", "high", "urgent")),
  startAt: Schema.optional(NullableString),
  endAt: Schema.optional(NullableString),
  allDay: Schema.optional(Schema.Boolean),
  recurrenceRule: Schema.optional(NullableString),
  habitId: Schema.optional(NullableString),
  assigneeUserId: Schema.optional(NullableString),
  tagIds: Schema.optional(StringArray),
  tagNames: Schema.optional(StringArray),
}) {}

export class GetTaskInput extends Schema.Class<GetTaskInput>("GetTaskInput")({ id: Schema.String.pipe(Schema.minLength(1)) }) {}

export class UpdateTaskInput extends Schema.Class<UpdateTaskInput>("UpdateTaskInput")({
  id: Schema.String.pipe(Schema.minLength(1)),
  listId: Schema.optional(Schema.String),
  parentId: Schema.optional(NullableString),
  title: Schema.optional(Schema.String),
  descriptionHtml: Schema.optional(NullableString),
  status: Schema.optional(Schema.Literal("open", "done", "trashed")),
  priority: Schema.optional(Schema.Literal("none", "low", "medium", "high", "urgent")),
  startAt: Schema.optional(NullableString),
  endAt: Schema.optional(NullableString),
  allDay: Schema.optional(Schema.Boolean),
  recurrenceRule: Schema.optional(NullableString),
  habitId: Schema.optional(NullableString),
  assigneeUserId: Schema.optional(NullableString),
  position: Schema.optional(Schema.Number),
  tagIds: Schema.optional(StringArray),
}) {}

export class DeleteTaskInput extends Schema.Class<DeleteTaskInput>("DeleteTaskInput")({ id: Schema.String.pipe(Schema.minLength(1)) }) {}

export class CompleteTaskInput extends Schema.Class<CompleteTaskInput>("CompleteTaskInput")({
  id: Schema.String.pipe(Schema.minLength(1)),
  done: Schema.optionalWith(Schema.Boolean, { default: () => true }),
}) {}

export class ReorderTaskInput extends Schema.Class<ReorderTaskInput>("ReorderTaskInput")({
  taskId: Schema.String.pipe(Schema.minLength(1)),
  beforeId: Schema.optional(NullableString),
  afterId: Schema.optional(NullableString),
  listId: Schema.optional(Schema.String),
}) {}

export class AddChecklistInput extends Schema.Class<AddChecklistInput>("AddChecklistInput")({
  id: Schema.String.pipe(Schema.minLength(1)),
  content: Schema.String.pipe(Schema.minLength(1)),
}) {}

export class UpdateChecklistInput extends Schema.Class<UpdateChecklistInput>("UpdateChecklistInput")({
  id: Schema.String.pipe(Schema.minLength(1)),
  content: Schema.optional(Schema.String),
  checked: Schema.optional(Schema.Boolean),
  position: Schema.optional(Schema.Number),
}) {}

export class DeleteChecklistInput extends Schema.Class<DeleteChecklistInput>("DeleteChecklistInput")({ id: Schema.String.pipe(Schema.minLength(1)) }) {}

export class EnsureTagInput extends Schema.Class<EnsureTagInput>("EnsureTagInput")({
  spaceId: Schema.String.pipe(Schema.minLength(1)),
  name: Schema.String.pipe(Schema.minLength(1)),
}) {}

export class UpdateTagInput extends Schema.Class<UpdateTagInput>("UpdateTagInput")({
  id: Schema.String.pipe(Schema.minLength(1)),
  name: Schema.optional(Schema.String),
  color: Schema.optional(NullableString),
}) {}

export class DeleteTagInput extends Schema.Class<DeleteTagInput>("DeleteTagInput")({ id: Schema.String.pipe(Schema.minLength(1)) }) {}

export class OverviewInput extends Schema.Class<OverviewInput>("OverviewInput")({
  /** Optional Space to seed a default Inbox list in when it's empty (first use). */
  spaceId: Schema.optional(Schema.String),
}) {}

export class ListHabitsInput extends Schema.Class<ListHabitsInput>("ListHabitsInput")({
  from: Schema.optional(Schema.String),
  to: Schema.optional(Schema.String),
}) {}

export class CreateHabitInput extends Schema.Class<CreateHabitInput>("CreateHabitInput")({
  spaceId: Schema.String.pipe(Schema.minLength(1)),
  name: Schema.String.pipe(Schema.minLength(1)),
  color: Schema.optional(NullableString),
  icon: Schema.optional(NullableString),
  schedule: Schema.optionalWith(Schema.Literal("daily", "weekly", "interval", "monthly"), { default: () => "daily" }),
  intervalDays: Schema.optional(Schema.NullOr(Schema.Number)),
  byWeekday: Schema.optional(Schema.NullOr(Schema.Array(Schema.Number))),
  targetCount: Schema.optional(Schema.Number),
  goalStreak: Schema.optional(Schema.NullOr(Schema.Number)),
  direction: Schema.optionalWith(Schema.Literal("build", "quit"), { default: () => "build" }),
}) {}

export class UpdateHabitInput extends Schema.Class<UpdateHabitInput>("UpdateHabitInput")({
  id: Schema.String.pipe(Schema.minLength(1)),
  name: Schema.optional(Schema.String),
  color: Schema.optional(NullableString),
  icon: Schema.optional(NullableString),
  schedule: Schema.optional(Schema.Literal("daily", "weekly", "interval", "monthly")),
  intervalDays: Schema.optional(Schema.NullOr(Schema.Number)),
  byWeekday: Schema.optional(Schema.NullOr(Schema.Array(Schema.Number))),
  targetCount: Schema.optional(Schema.Number),
  goalStreak: Schema.optional(Schema.NullOr(Schema.Number)),
  direction: Schema.optional(Schema.Literal("build", "quit")),
  archived: Schema.optional(Schema.Boolean),
}) {}

export class DeleteHabitInput extends Schema.Class<DeleteHabitInput>("DeleteHabitInput")({ id: Schema.String.pipe(Schema.minLength(1)) }) {}

export class LogHabitInput extends Schema.Class<LogHabitInput>("LogHabitInput")({
  id: Schema.String.pipe(Schema.minLength(1)),
  date: Schema.String.pipe(Schema.minLength(1)),
  delta: Schema.optionalWith(Schema.Number, { default: () => 1 }),
}) {}
