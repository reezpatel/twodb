import { useState } from "react";
import { EmptyState, HabitCard, Input, Page, PageToolbar, Select, Stack, Text, type HabitCardData, type HeatCell } from "@twodb/blocks";
import { del, post } from "../../lib/api";
import { useApiMutation, useHabits, useSpaces } from "../../lib/queries";
import { useSelectedSpaceIds } from "../../lib/use-selected-spaces";
import { addDays, toIsoDate } from "../../lib/format";
import type { Habit } from "../../lib/types";
import { Spinner } from "../../components/Visuals";

export function HabitsPage() {
  const { data: habits = [], isLoading } = useHabits();
  const { data: spaces = [] } = useSpaces();
  const selected = useSelectedSpaceIds();
  const visible = selected ? habits.filter((habit) => selected.includes(habit.spaceId)) : habits;
  const allowedSpaces = selected ? spaces.filter((space) => selected.includes(space.id)) : spaces;
  const [name, setName] = useState("");
  const [spaceId, setSpaceId] = useState("");
  const target = spaceId || allowedSpaces[0]?.id || "";
  const create = useApiMutation(() => post("/habits", { spaceId: target, name: name.trim() }), { onSuccess: () => setName("") });
  return (
    <Page width="narrow" padding="md">
      <PageToolbar title="Habits" subtitle={`${visible.length} tracked`} sticky={false} />
      <Stack direction="row" gap="sm" padding="sm" align="center">
        <Input value={name} placeholder="New habit — e.g. Read 20 pages" onChange={(event) => setName(event.target.value)} onKeyDown={(event) => {
          if (event.key === "Enter" && name.trim() && target) create.mutate(undefined);
        }} />
        <div className="w-40 shrink-0">
          <Select aria-label="Habit Space" value={target} onValueChange={setSpaceId} options={allowedSpaces.map((space) => ({ value: space.id, label: space.name }))} placeholder="Space" />
        </div>
      </Stack>
      {isLoading ? <Spinner /> : null}
      {!isLoading && !visible.length ? <EmptyState title="No habits yet" description="Choose a Space and add a habit above." /> : null}
      <Stack gap="md" padding="sm">
        {visible.map((habit) => <HabitItem key={habit.id} habit={habit} spaceName={spaces.find((space) => space.id === habit.spaceId)?.name} />)}
      </Stack>
    </Page>
  );
}

function HabitItem({ habit, spaceName }: { habit: Habit; spaceName?: string }) {
  const today = toIsoDate(new Date());
  const counts = new Map(habit.logs.map((log) => [log.date, log.count]));
  const metToday = (counts.get(today) ?? 0) >= habit.targetCount;
  const log = useApiMutation(({ date, delta }: { date: string; delta: number }) => post(`/habits/${habit.id}/log`, { date, delta }));
  const remove = useApiMutation(() => del(`/habits/${habit.id}`));
  const base = new Date();
  base.setHours(12, 0, 0, 0);
  const end = addDays(base, 6 - base.getDay());
  const days = Array.from({ length: 91 }, (_, index) => addDays(end, index - 90));
  const weeks: HeatCell[][] = [];
  for (let i = 0; i < days.length; i += 7) {
    weeks.push(days.slice(i, i + 7).map((date) => {
      const key = toIsoDate(date);
      const count = counts.get(key) ?? 0;
      const level = count === 0 ? 0 : count >= habit.targetCount ? 3 : count === 1 && habit.targetCount > 1 ? 1 : 2;
      return { key, level, future: date > new Date(), today: key === today, title: `${key} — ${count} check-in${count === 1 ? "" : "s"}` };
    }));
  }
  const data: HabitCardData = {
    id: habit.id,
    name: spaceName ? `${habit.name} · ${spaceName}` : habit.name,
    streak: habit.streak,
    bestStreak: habit.bestStreak,
    goalStreak: habit.goalStreak,
    goalPct: habit.goalStreak ? Math.min(100, Math.round((habit.streak / habit.goalStreak) * 100)) : null,
    metToday,
    scheduledToday: habit.schedule !== "weekly" || !habit.byWeekday?.length || habit.byWeekday.includes(new Date().getDay()),
    totalCheckIns: habit.totalCheckIns,
    weeks,
  };
  return (
    <Stack gap="xs">
      <HabitCard habit={data} onCheckIn={() => log.mutate({ date: today, delta: metToday ? -1 : 1 })} onCellClick={(date) => {
        if (new Date(`${date}T23:59:59`) > new Date()) return;
        log.mutate({ date, delta: (counts.get(date) ?? 0) > 0 ? -1 : 1 });
      }} onDelete={() => confirm(`Delete ${habit.name}?`) && remove.mutate()} />
      <Text variant="tiny">{habit.targetCount > 1 ? `${habit.targetCount} check-ins per day` : "Daily target"}</Text>
    </Stack>
  );
}
