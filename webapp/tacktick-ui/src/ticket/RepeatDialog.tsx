import { addMonths, weekday } from "@twodb/app-kit";
import { Button, Field, FormDialog, Input, Select, Stack, Text } from "@twodb/blocks";
import { useState } from "react";
import { DAY_NAMES, readRepeat, showRepeat, writeRepeat, type Repeat } from "../lib/repeat.ts";
import { useTacktick } from "../parts/context.tsx";

const whole = (text: string, most: number) => ((n) => (Number.isInteger(n) && n >= 1 && n <= most ? n : undefined))(Number(text));

/** When a ticket comes again. */
export function RepeatDialog({ rule, from, due, onSave, onClose }: { rule: string | null; from: string; due: string | null; onSave: (rule: string | null, from: string) => void; onClose: () => void }) {
  const { today, show } = useTacktick();
  const day = due ?? today;
  const [r, setR] = useState<Repeat>(() => (rule && readRepeat(rule)) || { every: "WEEKLY", interval: 1, days: [(weekday(day) + 6) % 7], ends: { kind: "never" } });
  const [interval, setInterval] = useState(String(r.interval));
  const [count, setCount] = useState(r.ends.kind === "count" ? String(r.ends.count) : "10");
  const [monthDay, setMonthDay] = useState(r.monthDay ? String(r.monthDay) : "");
  const [base, setBase] = useState(from);
  const [n, times, on] = [whole(interval, 999), whole(count, 9999), monthDay ? whole(monthDay, 31) : undefined];
  const wrong = !n || (r.ends.kind === "count" && !times) || (r.every === "MONTHLY" && !!monthDay && !on);
  const next: Repeat = { ...r, interval: n ?? 1, monthDay: r.every === "MONTHLY" ? on : r.every === "YEARLY" ? r.monthDay : undefined, days: r.every === "WEEKLY" ? r.days : [], ends: r.ends.kind === "count" ? { kind: "count", count: times ?? 1 } : r.ends };
  return (
    <FormDialog
      open
      onOpenChange={onClose}
      title="Repeat"
      submitLabel="Save"
      submitDisabled={wrong}
      onSubmit={() => {
        onSave(writeRepeat(next), base);
        onClose();
      }}
      footerStart={
        rule ? (
          <Button
            type="button"
            variant="outlineDanger"
            onClick={() => {
              onSave(null, base);
              onClose();
            }}
          >
            Do not repeat
          </Button>
        ) : undefined
      }
    >
      <Stack direction="row" gap="sm" align="end">
        <Field label="Every">
          <Input inputMode="numeric" span="xs" value={interval} aria-invalid={!n || undefined} onChange={(e) => setInterval(e.target.value)} />
        </Field>
        <Select aria-label="Unit" span="md" value={r.every} onValueChange={(every) => setR({ ...r, every: every as Repeat["every"] })} options={[["DAILY", "day"], ["WEEKLY", "week"], ["MONTHLY", "month"], ["YEARLY", "year"]].map(([value, label]) => ({ value: value!, label: n === 1 ? label : `${label}s` }))} />
      </Stack>
      {r.every === "WEEKLY" ? (
        <Stack direction="row" gap="xs" wrap role="group" aria-label="On">
          {DAY_NAMES.map((name, d) => (
            <Button key={name} type="button" size="compact" variant={r.days.includes(d) ? "primary" : "control"} aria-pressed={r.days.includes(d)} aria-label={name} onClick={() => setR({ ...r, days: r.days.includes(d) ? r.days.filter((x) => x !== d) : [...r.days, d] })}>
              {name.slice(0, 2)}
            </Button>
          ))}
        </Stack>
      ) : null}
      {r.every === "MONTHLY" ? (
        <Field label="On day" hint="Without one, on the day it is due. In a shorter month, on its last day.">
          <Input inputMode="numeric" span="xs" value={monthDay} aria-invalid={(!!monthDay && !on) || undefined} onChange={(e) => setMonthDay(e.target.value)} />
        </Field>
      ) : null}
      <Field label="The next day counts from">
        <Select value={base} onValueChange={setBase} options={[{ value: "due", label: "The day it was due" }, { value: "done", label: "The day it was done" }]} />
      </Field>
      <Field label="Ends">
        <Select
          value={r.ends.kind}
          onValueChange={(kind) => setR({ ...r, ends: kind === "count" ? { kind, count: times ?? 10 } : kind === "until" ? { kind, day: addMonths(day, 3) } : { kind: "never" } })}
          options={[{ value: "never", label: "Never" }, { value: "count", label: "After so many times" }, { value: "until", label: "On a day" }]}
        />
      </Field>
      {r.ends.kind === "count" ? (
        <Field label="Times">
          <Input inputMode="numeric" span="xs" value={count} aria-invalid={!times || undefined} onChange={(e) => setCount(e.target.value)} />
        </Field>
      ) : null}
      {r.ends.kind === "until" ? (
        <Field label="Last day">
          <Input type="date" span="sm" required value={r.ends.day} onChange={(e) => setR({ ...r, ends: { kind: "until", day: e.target.value || today } })} />
        </Field>
      ) : null}
      <Text variant="hint" aria-live="polite">{wrong ? "Something is missing." : showRepeat(writeRepeat(next), show.shortDay)}</Text>
    </FormDialog>
  );
}
