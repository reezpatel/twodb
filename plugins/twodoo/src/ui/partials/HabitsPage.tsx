import { useState } from "react";
import { EmptyState, HabitCard, Input, Page, PageToolbar, Stack, type HabitCardData, type HeatCell } from "@twodb/blocks";
import { Plus } from "lucide-react";
import { useTwoDoo } from "../lib/twoodoo-context";
import { addDays, startOfDay, toDayKey } from "../lib/dates";
import type { Habit } from "../lib/twoodoo-client";

/** Habits tab: check-in cards with streaks + goal progress + 91-day mini heatmaps. */
export function HabitsPage() {
  const app = useTwoDoo();
  const [newHabit, setNewHabit] = useState("");

  return (
    <Page width="narrow" padding="md">
      <PageToolbar sticky={false} title="Habits" subtitle={`${app.habits.length} tracked`} />

      <Stack direction="row" align="center" gap="sm" padding="sm">
        <Plus className="size-3.5 shrink-0 text-ink-muted" />
        <Input
          value={newHabit}
          size="md"
          placeholder="New habit — e.g. Read 20 pages"
          onChange={(e) => setNewHabit(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && newHabit.trim()) {
              void app.createHabit(newHabit.trim());
              setNewHabit("");
            }
          }}
        />
      </Stack>

      {app.habits.length === 0 && !app.loading && <EmptyState title="No habits yet — add one above" />}

      <Stack gap="md" padding="sm">
        {app.habits.map((habit) => (
          <HabitItem key={habit.id} habit={habit} />
        ))}
      </Stack>
    </Page>
  );
}

/** Adapter: Habit → HabitCardData (streak/goal/heatmap derivation) + callbacks. */
function HabitItem(props: { habit: Habit }) {
  const app = useTwoDoo();
  const { habit } = props;
  const today = toDayKey(new Date());

  const counts = new Map<string, number>();
  for (const l of habit.logs) counts.set(l.date, (counts.get(l.date) ?? 0) + l.count);

  const metToday = (counts.get(today) ?? 0) >= habit.targetCount;
  const goalPct = habit.goalStreak ? Math.min(100, Math.round((habit.streak / habit.goalStreak) * 100)) : null;
  const scheduledToday = habit.schedule !== "weekly" || !habit.byWeekday?.length || habit.byWeekday.includes(new Date().getDay());

  // Last 13 weeks (91 days), padded to Saturday, in columns of 7 days.
  const base = startOfDay(new Date());
  const end = addDays(base, 6 - base.getDay());
  const days: Date[] = [];
  for (let i = 90; i >= 0; i--) days.push(addDays(end, -i));
  const level = (d: Date): 0 | 1 | 2 | 3 => {
    const c = counts.get(toDayKey(d)) ?? 0;
    if (c === 0) return 0;
    if (c >= habit.targetCount) return 3;
    if (c === 1 && habit.targetCount > 1) return 1;
    return 2;
  };
  const future = (d: Date) => d.getTime() > Date.now();
  const weeks: HeatCell[][] = [];
  for (let i = 0; i < days.length; i += 7)
    weeks.push(
      days.slice(i, i + 7).map((d) => {
        const key = toDayKey(d);
        const c = counts.get(key) ?? 0;
        return { key, level: level(d), future: future(d), today: key === today, title: `${key} — ${c} check-in${c === 1 ? "" : "s"}` };
      }),
    );

  const data: HabitCardData = {
    id: habit.id,
    name: habit.name,
    streak: habit.streak,
    bestStreak: habit.bestStreak,
    goalStreak: habit.goalStreak,
    goalPct,
    metToday,
    scheduledToday,
    totalCheckIns: habit.totalCheckIns,
    weeks,
  };

  return (
    <HabitCard
      habit={data}
      onCheckIn={() => void app.checkInHabit(habit.id, today, metToday ? -1 : 1)}
      onCellClick={(key) => {
        if (new Date(`${key}T00:00`).getTime() > Date.now()) return;
        void app.checkInHabit(habit.id, key, (counts.get(key) ?? 0) > 0 ? -1 : 1);
      }}
      onDelete={() => void app.deleteHabit(habit.id)}
    />
  );
}
