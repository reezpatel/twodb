import { useNavigate } from "../parts/router.ts";
import { addDays, AskDialog, Loaded } from "@twodb/app-kit";
import {
  Avatar, Button, ColorDot, CountButton, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger, EmptyState, Figure, Figures, IconButton, OpenRow, OpenRows, Page, PageHeader, Section, SplitView, Stack, Text, Toolbar, YearMap,
} from "@twodb/blocks";
import { Archive, ArchiveRestore, ArrowDown, ArrowUp, Ellipsis, Pencil, Plus, Repeat, SearchX, Trash2, Undo2, X } from "lucide-react";
import { useMemo, useState } from "react";
import { useParams } from "react-router";
import type { HabitInfo, HabitRow } from "../api/tacktick.ts";
import { showSchedule, streakIn, yearOf } from "../lib/days.ts";
import { moved } from "../lib/order.ts";
import { useTacktick } from "../parts/context.tsx";
import { useQuickAction, useRead } from "../parts/data.ts";
import { EditHabit } from "./EditHabit.tsx";
import { useCheck } from "./check.ts";

/** A year in whole weeks, so the map is full. */
const DAYS = 53 * 7;

/** `/habits/:id?` */
export function HabitsPage() {
  const { today, me } = useTacktick();
  const { id } = useParams();
  const navigate = useNavigate();
  const all = useRead("habits", "tacktick.habit.list", { today, days: DAYS });
  const [edit, setEdit] = useState<HabitRow | "new">();
  return (
    <>
      <Loaded of={all}>
        {(habits) => {
          const mine = habits.filter((h) => h.habit.owner_id === me.user);
          const open = habits.find((h) => h.habit.id === id);
          return (
            <SplitView
              width="rest"
              detail={id ? open ? <Habit key={id} of={open} mine={mine} onEdit={() => setEdit(open.habit)} /> : <EmptyState size="fill" icon={<SearchX />} title="This habit does not exist" action={<Button onClick={() => void navigate("/habits")}>All habits</Button>} /> : undefined}
              list={<HabitLists habits={habits} open={id} onNew={() => setEdit("new")} />}
            />
          );
        }}
      </Loaded>
      {edit ? <EditHabit of={edit === "new" ? undefined : edit} onClose={() => setEdit(undefined)} /> : null}
    </>
  );
}

function HabitLists({ habits, open, onNew }: { habits: HabitInfo[]; open?: string; onNew: () => void }) {
  const { me, nameOf } = useTacktick();
  const groups = useMemo(() => {
    const now = habits.filter((h) => !h.habit.archived);
    const mine = now.filter((h) => h.habit.owner_id === me.user);
    const others = [...new Set(now.map((h) => h.habit.owner_id))].filter((u) => u !== me.user);
    return [
      { id: "due", title: "Today", all: mine.filter((h) => h.due_today) },
      { id: "rest", title: "Not today", all: mine.filter((h) => !h.due_today) },
      ...others.map((u) => ({ id: u, title: nameOf(u), all: now.filter((h) => h.habit.owner_id === u) })),
      { id: "paused", title: "Paused", all: habits.filter((h) => h.habit.archived && h.habit.owner_id === me.user) },
    ].filter((g) => g.all.length);
  }, [habits, me.user, nameOf]);
  const none = !habits.some((h) => h.habit.owner_id === me.user);
  return (
    <Page as="div" padding="md">
      <PageHeader
        title="Habits"
        actions={
          <Button onClick={onNew}>
            <Plus /> New habit
          </Button>
        }
      />
      {none ? <EmptyState icon={<Repeat />} title="No habits yet" description="Something to do every day, on some weekdays, or a few times a week." /> : null}
      {groups.map((g) => (
        <Section key={g.id} title={g.title}>
          <OpenRows label={g.title}>
            {g.all.map((h) => (
              <Line key={h.habit.id} of={h} active={h.habit.id === open} />
            ))}
          </OpenRows>
        </Section>
      ))}
    </Page>
  );
}
function Line({ of: h, active }: { of: HabitInfo; active: boolean }) {
  const { me, today } = useTacktick();
  const navigate = useNavigate();
  const check = useCheck();
  const count = h.days.find((d) => d.day === today)?.count ?? 0;
  const mine = h.habit.owner_id === me.user && !h.habit.archived;
  return (
    <OpenRow
      title={h.habit.name}
      description={`${showSchedule(h.habit.schedule)}${h.streak ? ` · ${streakIn(h.habit.schedule, h.streak)} in a row` : ""}`}
      media={<ColorDot color={h.habit.color} />}
      active={active}
      onOpen={() => void navigate(`/habits/${h.habit.id}`)}
      actions={<CountButton label={`${h.habit.name} today`} count={count} target={h.habit.target} color={h.habit.color} onAdd={mine ? () => check.add(h, today) : undefined} />}
    />
  );
}

function Habit({ of: h, mine, onEdit }: { of: HabitInfo; mine: HabitInfo[]; onEdit: () => void }) {
  const { host, me, today, weekStarts, show, nameOf } = useTacktick();
  const navigate = useNavigate();
  const check = useCheck();
  const [remove, setRemove] = useState(false);
  const row = h.habit;
  const own = row.owner_id === me.user;
  const save = useQuickAction((part: Partial<HabitRow>) => host.call("tacktick.habit.save", { habit: { ...row, ...part } }), ["habits"]);
  const year = useMemo(() => yearOf(h, today, weekStarts, show.shortDay), [h, today, weekStarts, show]);
  const count = (d: string) => h.days.find((x) => x.day === d)?.count ?? 0;
  const week = Array.from({ length: 7 }, (_, i) => addDays(today, i - 6));
  // The order is that among those that are not paused.
  const same = mine.filter((x) => !x.habit.archived).map((x) => x.habit);
  const at = same.findIndex((x) => x.id === row.id);
  const move = (by: 1 | -1) => {
    const place = moved(same, at, by);
    if (place) save.run({ place });
  };
  const goal = row.goal_streak;
  return (
    <>
      <Toolbar label={row.name}>
        <Text as="h2" variant="heading" truncate grow>
          {row.name}
        </Text>
        {own ? (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <IconButton label={`Options for ${row.name}`} size="lg">
                <Ellipsis />
              </IconButton>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem onSelect={onEdit}><Pencil /> Edit</DropdownMenuItem>
              {!row.archived && at > 0 ? <DropdownMenuItem onSelect={() => move(-1)}><ArrowUp /> Up</DropdownMenuItem> : null}
              {!row.archived && at < same.length - 1 ? <DropdownMenuItem onSelect={() => move(1)}><ArrowDown /> Down</DropdownMenuItem> : null}
              <DropdownMenuItem onSelect={() => save.run({ archived: !row.archived })}>
                {row.archived ? <ArchiveRestore /> : <Archive />} {row.archived ? "Go on" : "Pause"}
              </DropdownMenuItem>
              <DropdownMenuItem variant="destructive" onSelect={() => setRemove(true)}><Trash2 /> Delete</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        ) : null}
        <IconButton label="Close the habit" size="lg" onClick={() => void navigate("/habits")}>
          <X />
        </IconButton>
      </Toolbar>
      <Page as="div" padding="md">
        <Stack gap="lg">
          <Stack direction="row" gap="sm" align="center">
            {own ? null : <Avatar size="sm" name={nameOf(row.owner_id)} />}
            <Text variant="muted">
              {own ? "" : `${nameOf(row.owner_id)}. `}
              {showSchedule(row.schedule)}
              {row.target > 1 ? `, ${row.target} times a day` : ""}
              {row.archived ? ". Paused" : ""}
            </Text>
          </Stack>
          <Section
            title="Last 7 days"
            actions={
              own && !row.archived && count(today) ? (
                <Button variant="quiet" size="compact" onClick={() => check.undo(h, today)}>
                  <Undo2 /> One less today
                </Button>
              ) : null
            }
          >
            <Stack direction="row" gap="xs" justify="between" role="group" aria-label="Last 7 days">
              {week.map((d) => (
                <CountButton
                  key={d} size={row.target > 1 ? "lg" : "sm"} label={show.day(d)} top={show.weekday(d)} count={count(d)} target={row.target} color={row.color}
                  // One more; with all of them, it begins again if it is once a day.
                  onAdd={own && !row.archived && d >= row.starts_on ? () => (row.target === 1 && count(d) ? check.undo(h, d) : check.add(h, d)) : undefined}
                />
              ))}
            </Stack>
          </Section>
          <Figures>
            <Figure label="In a row now" value={streakIn(row.schedule, h.streak)} hint={goal ? (h.streak >= goal ? "The goal is reached" : `${goal - h.streak} to go to ${goal}`) : undefined} />
            <Figure label="Longest" value={streakIn(row.schedule, h.best_streak)} />
            <Figure label="In all" value={h.total} hint={h.total === 1 ? "time" : "times"} />
            <Figure label="Since" value={show.shortDay(row.starts_on)} hint={row.starts_on.slice(0, 4)} />
          </Figures>
          <Section title="The year">
            <YearMap label={`${year.done} ${year.done === 1 ? "day" : "days"} done in the last year`} weeks={year.weeks} months={year.months} color={row.color} />
          </Section>
        </Stack>
      </Page>
      {remove ? (
        <AskDialog title={`Delete “${row.name}”?`} submit="Delete" areas={["habits"]} run={() => host.call("tacktick.habit.delete", { id: row.id })} leave={() => void navigate("/habits", { replace: true })} onClose={() => setRemove(false)}>
          All its days are gone, too. This cannot be undone. Pausing keeps them.
        </AskDialog>
      ) : null}
    </>
  );
}
