import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import type { ConsolePluginContext } from "@twodb/plugin-sdk/browser";
import {
  createTwoDooClient,
  listSpaces,
  type Habit,
  type SmartListKey,
  type SpaceInfo,
  type Tag,
  type Task,
  type TaskList,
  type TwoDooClient,
} from "./twoodoo-client";
import { parseQuickAdd } from "./quick-add";
import { toDayKey } from "./dates";

/**
 * App-level TwoDoo state — the "holding hook" per blocks/CONVENTIONS.md.
 * Owns: overview (lists+counts), tasks of the current view, tags, habits,
 * and every mutation with optimistic-ish refresh. Views stay dumb-ish.
 */

export type ViewKind =
  | { kind: "home" }
  | { kind: "list"; listId: string }
  | { kind: "smart"; smart: SmartListKey }
  | { kind: "calendar" }
  | { kind: "habits" }
  | { kind: "tag"; tagId: string };

interface TwoDooState {
  client: TwoDooClient;
  loading: boolean;
  error: string | null;
  view: ViewKind;
  setView: (v: ViewKind) => void;
  lists: TaskList[];
  counts: { today: number; tomorrow: number; week: number; month: number; all: number; completed: number } | null;
  tasks: Task[];
  tags: Tag[];
  habits: Habit[];
  activeTaskId: string | null;
  setActiveTaskId: (id: string | null) => void;
  activeTask: Task | null;
  spaces: SpaceInfo[];
  defaultSpaceId: string | null;
  search: string;
  setSearch: (q: string) => void;
  refresh: (spaceId?: string | null) => Promise<void>;
  refreshTasks: () => Promise<void>;
  quickAdd: (raw: string, targetListId: string) => Promise<void>;
  createList: (spaceId: string, name: string) => Promise<void>;
  renameList: (id: string, name: string) => Promise<void>;
  deleteList: (id: string) => Promise<void>;
  toggleTask: (task: Task) => Promise<void>;
  updateTask: (id: string, patch: Record<string, unknown>) => Promise<void>;
  trashTask: (id: string) => Promise<void>;
  restoreTask: (id: string) => Promise<void>;
  deleteTaskForever: (id: string) => Promise<void>;
  reorderTask: (taskId: string, beforeId: string | null, afterId: string | null, listId?: string) => Promise<void>;
  addChecklistItem: (taskId: string, content: string) => Promise<void>;
  toggleChecklistItem: (taskId: string, itemId: string, checked: boolean) => Promise<void>;
  deleteChecklistItem: (taskId: string, itemId: string) => Promise<void>;
  createHabit: (name: string) => Promise<void>;
  checkInHabit: (habitId: string, date: string, delta: number) => Promise<void>;
  deleteHabit: (habitId: string) => Promise<void>;
}

const TwoDooContext = createContext<TwoDooState | null>(null);

export function useTwoDoo(): TwoDooState {
  const ctx = useContext(TwoDooContext);
  if (!ctx) throw new Error("useTwoDoo must be used inside <TwoDooProvider>");
  return ctx;
}

function collectListNames(lists: TaskList[]): string[] {
  return lists.map((l) => l.name);
}

export function TwoDooProvider({ host, children }: { host: ConsolePluginContext; children: ReactNode }) {
  const client = useMemo(() => createTwoDooClient(host), [host]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [view, setView] = useState<ViewKind>({ kind: "home" });
  const [lists, setLists] = useState<TaskList[]>([]);
  const [counts, setCounts] = useState<TwoDooState["counts"]>(null);
  const [tasks, setTasks] = useState<Task[]>([]);
  const [tags, setTags] = useState<Tag[]>([]);
  const [habits, setHabits] = useState<Habit[]>([]);
  const [activeTaskId, setActiveTaskId] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [consoleSpaces, setConsoleSpaces] = useState<SpaceInfo[]>([]);

  // The Space quick-add lands in (and the one seeded on first use): the console's default (first) Space,
  // or the first selected Space when the console has a selection.
  const defaultSpaceId = useMemo(() => host.spaceIds[0] ?? consoleSpaces[0]?.id ?? null, [host.spaceIds, consoleSpaces]);

  const spaces = useMemo(() => {
    // Show every console Space (not just those with data) so the user can create a list in each.
    return consoleSpaces;
  }, [consoleSpaces]);

  const refresh = useCallback(
    async (spaceId?: string | null) => {
      try {
        // Seed a default Inbox list in the console's default Space when there's nothing yet (first use).
        const target = spaceId ?? defaultSpaceId ?? undefined;
        const [overview, tagList] = await Promise.all([client.getOverview(target), client.listTags()]);
        setLists(overview.lists);
        setCounts(overview.counts);
        setTags(tagList);
        setError(null);
      } catch (err) {
        setError((err as Error).message);
      }
    },
    [client, defaultSpaceId],
  );

  const tasksQuery = useMemo(() => {
    if (search.trim()) return { q: search.trim(), status: "any" as const };
    switch (view.kind) {
      case "list":
        return { listId: view.listId };
      case "smart":
        return { smart: view.smart };
      case "tag":
        return { tagId: view.tagId, status: "open" as const };
      case "home":
      case "calendar":
      case "habits":
        return null;
    }
  }, [view, search]);

  const refreshTasks = useCallback(async () => {
    if (!tasksQuery) {
      setTasks([]);
      return;
    }
    try {
      const rows = await client.listTasks(tasksQuery);
      setTasks(rows);
    } catch (err) {
      setError((err as Error).message);
    }
  }, [client, tasksQuery]);

  const refreshHabits = useCallback(async () => {
    try {
      const from = new Date();
      from.setFullYear(from.getFullYear() - 1);
      setHabits(await client.listHabits(toDayKey(from), undefined));
    } catch (err) {
      setError((err as Error).message);
    }
  }, [client]);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      setLoading(true);
      let seedSpaceId: string | null = host.spaceIds[0] ?? null;
      try {
        // Resolve the console's Spaces (every Space is a top-level section). If this fails, we still
        // proceed — `defaultSpaceId` falls back to `host.spaceIds`.
        const loaded = await listSpaces(host.workspaceId);
        if (!cancelled) setConsoleSpaces(loaded);
        seedSpaceId = seedSpaceId ?? loaded[0]?.id ?? null;
      } catch {
        /* the console may be unavailable; the rest of the app still works */
      }
      await Promise.all([refresh(seedSpaceId), refreshTasks(), refreshHabits()]);
      if (!cancelled) setLoading(false);
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    void refreshTasks();
  }, [refreshTasks, search]);

  const activeTask = useMemo(() => tasks.find((t) => t.id === activeTaskId) ?? null, [tasks, activeTaskId]);

  // --- mutations -----------------------------------------------------------------

  const quickAdd = useCallback(
    async (raw: string, targetListId: string) => {
      const parsed = parseQuickAdd(raw, collectListNames(lists));
      if (!parsed.title) return;
      const listRedirect = parsed.tags.find((t) => t.startsWith("@list:"));
      const tagNames = parsed.tags.filter((t) => !t.startsWith("@list:"));
      let listId = targetListId;
      if (listRedirect) {
        const name = listRedirect.slice(6).toLowerCase();
        const target = lists.find((l) => l.name.toLowerCase() === name);
        if (target) listId = target.id;
      }
      await client.createTask({
        listId,
        title: parsed.title,
        priority: parsed.priority !== "none" ? parsed.priority : undefined,
        startAt: parsed.startAt,
        endAt: parsed.endAt,
        allDay: parsed.allDay,
        recurrenceRule: parsed.recurrenceRule,
        tagNames: tagNames.length ? tagNames : undefined,
      });
      await Promise.all([refreshTasks(), refresh()]);
    },
    [lists, client, refresh, refreshTasks],
  );

  const createList = useCallback(
    async (spaceId: string, name: string) => {
      await client.createList({ spaceId, name });
      await refresh();
    },
    [client, refresh],
  );

  const renameList = useCallback(
    async (id: string, name: string) => {
      await client.updateList(id, { name });
      await refresh();
    },
    [client, refresh],
  );

  const deleteList = useCallback(
    async (id: string) => {
      await client.deleteList(id);
      setView((v) => (v.kind === "list" && v.listId === id ? { kind: "home" } : v));
      await refresh();
    },
    [client, refresh],
  );

  const toggleTask = useCallback(
    async (task: Task) => {
      const res = await client.completeTask(task.id, task.status !== "done");
      setTasks((prev) => prev.map((t) => (t.id === res.task.id ? res.task : t)));
      if (res.spawned) await refreshTasks();
      await refresh();
    },
    [client, refresh, refreshTasks],
  );

  const updateTask = useCallback(
    async (id: string, patch: Record<string, unknown>) => {
      const updated = await client.updateTask(id, patch);
      setTasks((prev) => prev.map((t) => (t.id === id ? updated : t)));
      await refresh();
    },
    [client, refresh],
  );

  const trashTask = useCallback(
    async (id: string) => {
      await client.updateTask(id, { status: "trashed" });
      await Promise.all([refreshTasks(), refresh()]);
    },
    [client, refresh, refreshTasks],
  );

  const restoreTask = useCallback(
    async (id: string) => {
      await client.updateTask(id, { status: "open" });
      await Promise.all([refreshTasks(), refresh()]);
    },
    [client, refresh, refreshTasks],
  );

  const deleteTaskForever = useCallback(
    async (id: string) => {
      await client.deleteTask(id);
      setActiveTaskId(null);
      await Promise.all([refreshTasks(), refresh()]);
    },
    [client, refresh, refreshTasks],
  );

  const reorderTask = useCallback(
    async (taskId: string, beforeId: string | null, afterId: string | null, listId?: string) => {
      await client.reorderTask({ taskId, beforeId, afterId, listId });
      await refreshTasks();
    },
    [client, refreshTasks],
  );

  const addChecklistItem = useCallback(
    async (taskId: string, content: string) => {
      const item = await client.addChecklistItem(taskId, content);
      setTasks((prev) => prev.map((t) => (t.id === taskId ? { ...t, checklist: [...t.checklist, item], checklistTotal: t.checklistTotal + 1 } : t)));
    },
    [client],
  );

  const toggleChecklistItem = useCallback(
    async (taskId: string, itemId: string, checked: boolean) => {
      const item = await client.updateChecklistItem(itemId, { checked });
      setTasks((prev) =>
        prev.map((t) => {
          if (t.id !== taskId) return t;
          const checklist = t.checklist.map((c) => (c.id === itemId ? item : c));
          return { ...t, checklist, checklistDone: checklist.filter((c) => c.checked).length };
        }),
      );
    },
    [client],
  );

  const deleteChecklistItem = useCallback(
    async (taskId: string, itemId: string) => {
      await client.deleteChecklistItem(itemId);
      setTasks((prev) =>
        prev.map((t) => {
          if (t.id !== taskId) return t;
          const checklist = t.checklist.filter((c) => c.id !== itemId);
          return { ...t, checklist, checklistTotal: checklist.length, checklistDone: checklist.filter((c) => c.checked).length };
        }),
      );
    },
    [client],
  );

  const createHabit = useCallback(
    async (name: string) => {
      const spaceId = lists[0]?.spaceId ?? defaultSpaceId;
      if (!spaceId) return;
      await client.createHabit({ spaceId, name });
      await refreshHabits();
    },
    [lists, defaultSpaceId, client, refreshHabits],
  );

  const checkInHabit = useCallback(
    async (habitId: string, date: string, delta: number) => {
      await client.logHabit(habitId, date, delta);
      await refreshHabits();
    },
    [client, refreshHabits],
  );

  const deleteHabit = useCallback(
    async (habitId: string) => {
      await client.deleteHabit(habitId);
      await refreshHabits();
    },
    [client, refreshHabits],
  );

  const setViewAndReset = useCallback((v: ViewKind) => {
    setActiveTaskId(null);
    setView(v);
  }, []);

  const value: TwoDooState = {
    client,
    loading,
    error,
    view,
    setView: setViewAndReset,
    lists,
    counts,
    tasks,
    tags,
    habits,
    activeTaskId,
    setActiveTaskId,
    activeTask,
    spaces,
    defaultSpaceId,
    search,
    setSearch,
    refresh,
    refreshTasks,
    quickAdd,
    createList,
    renameList,
    deleteList,
    toggleTask,
    updateTask,
    trashTask,
    restoreTask,
    deleteTaskForever,
    reorderTask,
    addChecklistItem,
    toggleChecklistItem,
    deleteChecklistItem,
    createHabit,
    checkInHabit,
    deleteHabit,
  };

  return <TwoDooContext.Provider value={value}>{children}</TwoDooContext.Provider>;
}
