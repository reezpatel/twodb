import { useMemo, useState } from "react";
import { useNavigate } from "react-router";
import { DayTaskList, Page, TaskMonthGrid, type DayTaskItem, type MonthCell } from "@twodb/blocks";
import { addDays, parseDate, toIsoDate } from "../../lib/format";
import { useCalendar } from "../../lib/queries";
import { useSelectedSpaceIds } from "../../lib/use-selected-spaces";
import { Spinner } from "../../components/Visuals";

export function CalendarPage() {
  const [month, setMonth] = useState(() => new Date());
  const [selectedDay, setSelectedDay] = useState(() => toIsoDate(new Date()));
  const spaceIds = useSelectedSpaceIds();
  const nav = useNavigate();
  const first = new Date(month.getFullYear(), month.getMonth(), 1);
  const last = new Date(month.getFullYear(), month.getMonth() + 1, 0);
  const query = useCalendar(toIsoDate(first), toIsoDate(last), spaceIds);
  const tickets = query.data ?? [];
  const byDay = useMemo(() => {
    const map = new Map<string, typeof tickets>();
    for (const ticket of tickets) {
      if (!ticket.dueDate) continue;
      map.set(ticket.dueDate, [...(map.get(ticket.dueDate) ?? []), ticket]);
    }
    return map;
  }, [tickets]);
  const gridStart = addDays(first, -((first.getDay() + 6) % 7));
  const today = toIsoDate(new Date());
  const cells: MonthCell[] = Array.from({ length: 42 }, (_, index) => {
    const date = addDays(gridStart, index);
    const key = toIsoDate(date);
    const dayTickets = byDay.get(key) ?? [];
    return {
      key,
      dayOfMonth: date.getDate(),
      outside: date.getMonth() !== month.getMonth(),
      today: key === today,
      selected: key === selectedDay,
      items: dayTickets.slice(0, 3).map((ticket) => ({ id: ticket.id, label: ticket.title, done: ["done", "canceled"].includes(ticket.statusCategory), priority: ticket.priority ?? "none" })),
      more: Math.max(0, dayTickets.length - 3),
    };
  });
  const items: DayTaskItem[] = (byDay.get(selectedDay) ?? []).map((ticket) => ({
    id: ticket.id,
    title: `${ticket.boardPrefix} · ${ticket.title}`,
    done: ["done", "canceled"].includes(ticket.statusCategory),
    priority: ticket.priority ?? "none",
  }));
  return (
    <Page width="wide" padding="md">
      {query.isLoading ? <Spinner /> : null}
      <TaskMonthGrid
        title={month.toLocaleDateString([], { month: "long", year: "numeric" })}
        weekdays={["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]}
        cells={cells}
        onPrev={() => setMonth(new Date(month.getFullYear(), month.getMonth() - 1, 1))}
        onNext={() => setMonth(new Date(month.getFullYear(), month.getMonth() + 1, 1))}
        onToday={() => { setMonth(new Date()); setSelectedDay(toIsoDate(new Date())); }}
        onSelect={setSelectedDay}
      />
      <DayTaskList
        heading={parseDate(selectedDay)?.toLocaleDateString([], { weekday: "long", month: "long", day: "numeric" }) ?? selectedDay}
        items={items}
        emptyLabel="No tickets due"
        onOpen={(id) => {
          const ticket = tickets.find((item) => item.id === id);
          if (ticket) nav(`/b/${ticket.boardPrefix}/t/${ticket.identifier}`);
        }}
      />
    </Page>
  );
}
