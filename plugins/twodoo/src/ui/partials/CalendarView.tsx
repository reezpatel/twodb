import { useEffect, useMemo, useState } from "react";
import { DayTaskList, Page, TaskMonthGrid, type DayTaskItem, type MonthCell } from "@twodb/blocks";
import type { Task } from "../lib/twoodoo-client";
import { addDays, startOfDay, toDayKey } from "../lib/dates";
import { useTwoDoo } from "../lib/twoodoo-context";

/** Calendar month view: time-bounded tasks laid onto a month grid, click a day to see its tasks in the list below. */
export function CalendarView() {
  const app = useTwoDoo();
  const [month, setMonth] = useState(() => new Date());
  const [allTasks, setAllTasks] = useState<Task[]>([]);
  const [selectedDay, setSelectedDay] = useState<string>(() => toDayKey(new Date()));

  useEffect(() => {
    const first = new Date(month.getFullYear(), month.getMonth(), 1);
    const last = new Date(month.getFullYear(), month.getMonth() + 1, 0, 23, 59, 59, 999);
    void app.client
      .listTasks({ from: first.toISOString(), to: last.toISOString(), status: "any" })
      .then(setAllTasks)
      .catch(() => setAllTasks([]));
  }, [month]);

  const byDay = useMemo(() => {
    const m = new Map<string, Task[]>();
    for (const t of allTasks) {
      if (!t.startAt) continue;
      const key = toDayKey(new Date(t.startAt));
      const list = m.get(key) ?? [];
      list.push(t);
      m.set(key, list);
    }
    return m;
  }, [allTasks]);

  // Monday-start grid; include leading/trailing days from adjacent months (muted)
  const grid = useMemo(() => {
    const first = new Date(month.getFullYear(), month.getMonth(), 1);
    const start = addDays(startOfDay(first), -((first.getDay() + 6) % 7));
    return Array.from({ length: 42 }, (_, i) => addDays(start, i));
  }, [month]);

  const todayKey = toDayKey(new Date());
  const monthLabel = month.toLocaleDateString([], { month: "long", year: "numeric" });

  const cells: MonthCell[] = grid.map((day) => {
    const key = toDayKey(day);
    const tasks = byDay.get(key) ?? [];
    return {
      key,
      dayOfMonth: day.getDate(),
      outside: day.getMonth() !== month.getMonth(),
      today: key === todayKey,
      selected: key === selectedDay,
      items: tasks.slice(0, 3).map((t) => ({
        id: t.id,
        done: t.status === "done",
        priority: t.priority,
        label: `${!t.allDay && t.startAt && new Date(t.startAt).getHours() > 0 ? `${new Date(t.startAt).toLocaleTimeString([], { hour: "numeric" })} ` : ""}${t.title}`,
      })),
      more: Math.max(0, tasks.length - 3),
    };
  });

  const dayItems: DayTaskItem[] = (byDay.get(selectedDay) ?? []).map((t) => ({
    id: t.id,
    title: t.title,
    done: t.status === "done",
    priority: t.priority,
    time: !t.allDay && t.startAt ? new Date(t.startAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }) : undefined,
  }));

  return (
    <Page width="wide" padding="md">
      <TaskMonthGrid
        title={monthLabel}
        weekdays={["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]}
        cells={cells}
        onPrev={() => setMonth(new Date(month.getFullYear(), month.getMonth() - 1, 1))}
        onNext={() => setMonth(new Date(month.getFullYear(), month.getMonth() + 1, 1))}
        onToday={() => setMonth(new Date())}
        onSelect={setSelectedDay}
      />
      <DayTaskList
        heading={new Date(`${selectedDay}T12:00`).toLocaleDateString([], { weekday: "long", month: "long", day: "numeric" })}
        items={dayItems}
        emptyLabel="Nothing scheduled"
        onOpen={(id) => {
          const t = allTasks.find((x) => x.id === id);
          if (!t) return;
          app.setView({ kind: "list", listId: t.listId });
          app.setActiveTaskId(t.id);
        }}
      />
    </Page>
  );
}
