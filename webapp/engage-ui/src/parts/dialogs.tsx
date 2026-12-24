import { Field, FormDialog, Input, Text } from "@twodb/blocks";
import { useState, type ReactNode } from "react";
import { messageOf, type Area } from "../host.ts";
import { addDays, atTime, dayAt, isDay, timeField } from "../lib/time.ts";
import { useEngage } from "./context.tsx";
import { useAction } from "./data.ts";

/** Asks before something that is hard to undo. */
export function AskDialog({ title, submit, danger = true, areas, children, run, done, onDone, onClose }: { title: string; submit: string; danger?: boolean; areas: Area[]; children: ReactNode; run: () => Promise<unknown>; done?: string; onDone?: () => void; onClose: () => void }) {
  const action = useAction(run, areas, done);
  return (
    <FormDialog
      open
      onOpenChange={onClose}
      title={title}
      submitLabel={submit}
      submitVariant={danger ? "danger" : "primary"}
      busy={action.isPending}
      error={action.error && messageOf(action.error)}
      onSubmit={() =>
        action.mutate(undefined, {
          onSuccess: () => {
            onClose();
            onDone?.();
          },
        })
      }
    >
      <Text as="div" variant="muted">
        {children}
      </Text>
    </FormDialog>
  );
}

/** Asks for one text. */
export function TextDialog({ title, label, submit, start = "", areas, run, onClose }: { title: string; label: string; submit: string; start?: string; areas: Area[]; run: (text: string) => Promise<unknown>; onClose: () => void }) {
  const [text, setText] = useState(start);
  const action = useAction(run, areas);
  return (
    <FormDialog open onOpenChange={onClose} title={title} submitLabel={submit} busy={action.isPending} submitDisabled={!text.trim()} error={action.error && messageOf(action.error)} onSubmit={() => action.mutate(text.trim(), { onSuccess: onClose })}>
      <Field label={label}>
        <Input value={text} onChange={(e) => setText(e.target.value)} maxLength={100} autoFocus />
      </Field>
    </FormDialog>
  );
}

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
