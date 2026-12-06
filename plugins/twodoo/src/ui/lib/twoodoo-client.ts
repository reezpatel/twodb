import type { ConsolePluginContext } from "@twodb/plugin-sdk/browser";

// Wire types (shared with the backend's Effect Schema — see src/server/domain.ts). The client executes the
// plugin's RPCs through the console host (`context.call`), never fetch/cookies.

export type Priority = "none" | "low" | "medium" | "high" | "urgent";
export type TaskStatus = "open" | "done" | "trashed";
export type SmartListKey = "today" | "tomorrow" | "week" | "month" | "all" | "completed";
export type HabitSchedule = "daily" | "weekly" | "interval" | "monthly";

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

/** A task list — belongs to exactly one Space. */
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
  direction: "build" | "quit";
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

export interface TaskQuery {
  listId?: string;
  spaceId?: string;
  smart?: SmartListKey;
  status?: TaskStatus | "any";
  tagId?: string;
  q?: string;
  from?: string;
  to?: string;
}

export interface SpaceInfo {
  id: string;
  name: string;
}

/** Error thrown by the host transport: `call` rejects with an Error whose message is the error code. */
export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
  ) {
    super(message);
  }
}

/** `GET /api/spaces` — the console's own endpoint (the plugin UI runs on the console origin). */
export async function listSpaces(workspaceId: string): Promise<SpaceInfo[]> {
  const response = await fetch(`/api/spaces?workspaceId=${encodeURIComponent(workspaceId)}`, { credentials: "include" });
  if (!response.ok) throw new ApiError(response.status, "spaces_unavailable", "Unable to load Spaces");
  const body = (await response.json()) as { spaces?: Array<{ id: string; name: string }> };
  return (body.spaces ?? []).map((s) => ({ id: s.id, name: s.name }));
}

/** Typed client over the plugin's own RPCs, executed by the console host (`context.call`). */
export function createTwoDooClient(context: ConsolePluginContext) {
  const call = async <T>(method: string, payload?: unknown): Promise<T> => {
    try {
      return await context.call<T>(method, payload);
    } catch (cause) {
      const code = cause instanceof Error ? cause.message : String(cause ?? "error");
      throw new ApiError(0, code, code);
    }
  };

  return {
    // lists
    listLists: () => call<TaskList[]>("lists.list", {}),
    createList: (input: { spaceId: string; name: string; color?: string | null; icon?: string | null }) => call<TaskList>("lists.create", input),
    updateList: (id: string, patch: { name?: string; color?: string | null; icon?: string | null; position?: number }) =>
      call<TaskList>("lists.update", { id, ...patch }),
    deleteList: (id: string) => call<{ ok: boolean }>("lists.delete", { id }),

    // tasks
    listTasks: (q: TaskQuery = {}) => call<Task[]>("tasks.list", q),
    createTask: (input: {
      listId: string;
      title: string;
      priority?: Priority;
      startAt?: string | null;
      endAt?: string | null;
      allDay?: boolean;
      recurrenceRule?: string | null;
      tagIds?: string[];
      tagNames?: string[];
      parentId?: string | null;
    }) => call<Task>("tasks.create", input),
    getTask: (id: string) => call<Task>("tasks.get", { id }),
    updateTask: (id: string, patch: Record<string, unknown>) => call<Task>("tasks.update", { id, ...patch }),
    deleteTask: (id: string) => call<{ ok: boolean }>("tasks.delete", { id }),
    completeTask: (id: string, done: boolean) => call<{ task: Task; spawned: Task | null }>("tasks.complete", { id, done }),
    reorderTask: (input: { taskId: string; beforeId?: string | null; afterId?: string | null; listId?: string }) =>
      call<{ ok: boolean }>("tasks.reorder", input),

    // checklist
    addChecklistItem: (taskId: string, content: string) => call<ChecklistItem>("checklist.add", { id: taskId, content }),
    updateChecklistItem: (id: string, patch: { content?: string; checked?: boolean }) => call<ChecklistItem>("checklist.update", { id, ...patch }),
    deleteChecklistItem: (id: string) => call<{ ok: boolean }>("checklist.delete", { id }),

    // tags
    listTags: () => call<Tag[]>("tags.list", {}),
    updateTag: (id: string, patch: { name?: string; color?: string | null }) => call<Tag>("tags.update", { id, ...patch }),

    // overview + habits
    getOverview: (spaceId?: string) => call<Overview>("overview.get", { ...(spaceId ? { spaceId } : {}) }),
    listHabits: (from?: string, to?: string) => call<Habit[]>("habits.list", { ...(from ? { from } : {}), ...(to ? { to } : {}) }),
    createHabit: (input: {
      spaceId: string;
      name: string;
      schedule?: HabitSchedule;
      byWeekday?: number[] | null;
      targetCount?: number;
      goalStreak?: number | null;
      color?: string | null;
    }) => call<Habit>("habits.create", input),
    updateHabit: (id: string, patch: Record<string, unknown>) => call<Habit>("habits.update", { id, ...patch }),
    deleteHabit: (id: string) => call<{ ok: boolean }>("habits.delete", { id }),
    logHabit: (id: string, date: string, delta: number) => call<HabitLog | null>("habits.log", { id, date, delta }),
  };
}

export type TwoDooClient = ReturnType<typeof createTwoDooClient>;
