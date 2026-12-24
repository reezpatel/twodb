import { messageOf, newId } from "@twodb/app-kit";
import { Button, ColorPicker, Field, FormDialog, Input, Select, Stack } from "@twodb/blocks";
import { useState } from "react";
import type { HabitRow, Schedule } from "../api/tacktick.ts";
import { newHabit } from "../lib/days.ts";
import { DAY_NAMES } from "../lib/repeat.ts";
import { useTacktick } from "../parts/context.tsx";
import { useAction } from "../parts/data.ts";

const HOW = [{ value: "Daily", label: "Every day" }, { value: "Weekdays", label: "On some weekdays" }, { value: "TimesAWeek", label: "So many times a week" }, { value: "Every", label: "Every few days" }, { value: "Monthly", label: "Once a month" }];
const whole = (text: string, most: number, least = 1) => ((n) => (text.trim() && Number.isInteger(n) && n >= least && n <= most ? n : undefined))(Number(text));

export function EditHabit({ of: old, onClose }: { of?: HabitRow; onClose: () => void }) {
  const { host, me, today } = useTacktick();
  const [h, setH] = useState<HabitRow>(() => old ?? newHabit(newId<"HabitRow">(), me.user, today));
  const s = h.schedule;
  const [how, setHow] = useState(s === "Daily" ? "Daily" : Object.keys(s)[0]!);
  const [days, setDays] = useState<number[]>(s !== "Daily" && "Weekdays" in s ? s.Weekdays.days : [1, 2, 3, 4, 5]);
  // Numbers are texts, so a field can be empty while typing.
  const [times, setTimes] = useState(String(s !== "Daily" && "TimesAWeek" in s ? s.TimesAWeek.times : 3));
  const [every, setEvery] = useState(String(s !== "Daily" && "Every" in s ? s.Every.days : 2));
  const [day, setDay] = useState(String(s !== "Daily" && "Monthly" in s ? s.Monthly.day : 1));
  const [target, setTarget] = useState(String(h.target));
  const [goal, setGoal] = useState(h.goal_streak ? String(h.goal_streak) : "");
  const n = { times: whole(times, 7), every: whole(every, 365), day: whole(day, 31), target: whole(target, 1000), goal: goal.trim() ? whole(goal, 100_000) : null };
  const schedule = (): Schedule | undefined => {
    if (how === "Weekdays") return days.length ? { Weekdays: { days: [...days].sort() } } : undefined;
    if (how === "TimesAWeek") return n.times ? { TimesAWeek: { times: n.times } } : undefined;
    if (how === "Every") return n.every ? { Every: { days: n.every } } : undefined;
    if (how === "Monthly") return n.day ? { Monthly: { day: n.day } } : undefined;
    return "Daily";
  };
  const wanted = schedule();
  const ready = !!h.name.trim() && !!wanted && !!n.target && n.goal !== undefined && !!h.starts_on;
  const save = useAction(() => host.call("tacktick.habit.save", { habit: { ...h, schedule: wanted!, target: n.target!, goal_streak: n.goal } }), ["habits"]);
  const number = (label: string, value: string, set: (v: string) => void, ok: boolean, hint?: string) => (
    <Field label={label} hint={hint}>
      <Input inputMode="numeric" span="sm" value={value} aria-invalid={!ok || undefined} onChange={(e) => set(e.target.value)} />
    </Field>
  );
  return (
    <FormDialog open onOpenChange={onClose} title={old ? "Edit habit" : "New habit"} submitLabel={old ? "Save" : "Create"} submitDisabled={!ready} busy={save.isPending} error={save.error && messageOf(save.error)} onSubmit={() => save.mutate(undefined, { onSuccess: onClose })}>
      <Field label="Name">
        <Input value={h.name} onChange={(e) => setH({ ...h, name: e.target.value })} maxLength={100} placeholder="Such as Drink water" autoFocus />
      </Field>
      <Field label="Color">
        <ColorPicker value={h.color} onChange={(color) => setH({ ...h, color })} />
      </Field>
      <Field label="How often">
        <Select value={how} onValueChange={setHow} options={HOW} />
      </Field>
      {how === "Weekdays" ? (
        <Stack direction="row" gap="xs" wrap role="group" aria-label="On">
          {DAY_NAMES.map((name, i) => {
            const on = days.includes(i + 1);
            return (
              <Button key={name} type="button" size="compact" variant={on ? "primary" : "control"} aria-pressed={on} aria-label={name} onClick={() => setDays(on ? days.filter((d) => d !== i + 1) : [...days, i + 1])}>
                {name.slice(0, 2)}
              </Button>
            );
          })}
        </Stack>
      ) : null}
      {how === "TimesAWeek" ? number("Times a week", times, setTimes, !!n.times) : null}
      {how === "Every" ? number("Every so many days", every, setEvery, !!n.every) : null}
      {how === "Monthly" ? number("On day", day, setDay, !!n.day, "In a shorter month, on its last day.") : null}
      {number("Times a day", target, setTarget, !!n.target, "Such as 8 for glasses of water.")}
      {number("Goal: so many in a row", goal, setGoal, n.goal !== undefined, "May be empty.")}
      <Field label="Remind at" hint="By the apps on your Mac and phone.">
        <Input type="time" span="sm" value={h.remind_at ?? ""} onChange={(e) => setH({ ...h, remind_at: e.target.value || null })} />
      </Field>
      <Field label="Begins on">
        <Input type="date" span="sm" required value={h.starts_on} onChange={(e) => setH({ ...h, starts_on: e.target.value })} />
      </Field>
    </FormDialog>
  );
}
