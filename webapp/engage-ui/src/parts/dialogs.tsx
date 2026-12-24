import { addDays, atTime, dayAt, isDay, timeField } from "@twodb/app-kit/lib";
import { Field, FormDialog, Input } from "@twodb/blocks";
import { useState } from "react";
import { useEngage } from "./context.tsx";

/** Chooses a day and a time in the future. */
export function WhenDialog({ title, submit, onPick, onClose }: { title: string; submit: string; onPick: (at: number) => void; onClose: () => void }) {
  const { zone } = useEngage();
  const [day, setDay] = useState(() => addDays(dayAt(Date.now(), zone), 1));
  const [time, setTime] = useState("08:00");
  const at = isDay(day) && /^\d\d:\d\d$/.test(time) ? atTime(day, time, zone) : 0;
  const late = at <= Date.now();
  return (
    <FormDialog
      open
      onOpenChange={onClose}
      title={title}
      submitLabel={submit}
      submitDisabled={late}
      onSubmit={() => {
        onPick(at);
        onClose();
      }}
    >
      <Field label="Day">
        <Input type="date" value={day} onChange={(e) => setDay(e.target.value)} />
      </Field>
      <Field label="Time" hint={`In ${zone}`} error={at && late ? "This is in the past." : undefined}>
        <Input type="time" value={time} onChange={(e) => setTime(e.target.value)} />
      </Field>
    </FormDialog>
  );
}

/** Times people often choose, e.g. to be reminded of a mail. */
export function usualTimes(zone: string, now = Date.now()): { label: string; at: number }[] {
  const today = dayAt(now, zone);
  const evening = atTime(today, "18:00", zone);
  const toMonday = (8 - new Date(today + "T00:00:00Z").getUTCDay()) % 7 || 7;
  return [
    ...(evening - now > 3_600_000 ? [{ label: "This evening", at: evening }] : []),
    { label: "Tomorrow morning", at: atTime(addDays(today, 1), "08:00", zone) },
    { label: "Next Monday", at: atTime(addDays(today, toMonday), "08:00", zone) },
  ].map((t) => ({ ...t, label: `${t.label}, ${timeField(t.at, zone)}` }));
}
