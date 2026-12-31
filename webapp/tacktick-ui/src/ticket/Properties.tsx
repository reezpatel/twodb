import { newId } from "@twodb/app-kit";
import { Button, Checkbox, ColorDot, IconButton, Grid, KVField, PALETTE, safeLink, MultiSelect, Select, Stack, Tag, Text, type SelectOption } from "@twodb/blocks";
import { ExternalLink, Repeat, X } from "lucide-react";
import { useState } from "react";
import type { BoardSetup, FieldRow, FieldValue, TicketDetails, Values } from "../api/tacktick.ts";
import { showRepeat } from "../lib/repeat.ts";
import { readMinutes, showMinutes } from "../lib/words.ts";
import { nameOf, useChange } from "../parts/change.ts";
import { useTacktick } from "../parts/context.tsx";
import { EditDay, EditText, EditTime } from "../parts/edit.tsx";
import { useOpen } from "../parts/nav.ts";
import { PickTicket } from "../parts/PickTicket.tsx";
import { labelOptions, priorityOptions, sizeOptions, statusOptions, typeOptions, usePeople } from "../parts/show.tsx";
import { RepeatDialog } from "./RepeatDialog.tsx";

const NONE: SelectOption = { value: "", label: "None" };
/** The value is shown as before if it is no longer among those that can be chosen. */
const withNow = (all: SelectOption[], now: string | null, name: () => string) => (now && !all.some((o) => o.value === now) ? [...all, { value: now, label: name() }] : all);

/** Everything about a ticket that is chosen or short. */
export function Properties({ of: d, setup, fixed }: { of: TicketDetails; setup: BoardSetup; fixed: boolean }) {
  const { host, nameOf: person, show } = useTacktick();
  const { change } = useChange();
  const people = usePeople();
  const open = useOpen();
  const [repeat, setRepeat] = useState(false);
  const [pick, setPick] = useState(false);
  const t = d.info;
  const row = t.ticket;
  const task = setup.board.mode !== "todo";
  const set = (v: Partial<Values>) => void change([t], v, { setup });
  const or = (name: keyof Values, value: string | null) => set(value ? { [name]: value } : { clear: [name] });
  const { points, times, sizes } = setup.board;
  const create = async (name: string) => {
    const id = newId<"LabelRow">();
    const color = PALETTE[[...name].reduce((n, c) => n + c.codePointAt(0)!, 0) % PALETTE.length]!.value;
    await host.call("tacktick.board.save_part", { part: { Label: { row: { id, board_id: setup.board.id, name, color } } } });
    return change([t], { add_labels: [id] });
  };
  const labels = setup.labels.filter((l) => t.labels.includes(l.id));
  return (
    <Grid columns={1} gap="md" padding="y" divider="both">
      {task ? (
        <KVField control name="Status" value={<>
          <Select aria-label="Status" size="compact" disabled={fixed} value={row.status_id} onValueChange={(status) => set({ status })} options={statusOptions(setup)} />
        </>} />
      ) : null}
      <KVField control name="Assignee" value={<>
        <Select aria-label="Assignee" size="compact" searchable={people.length > 8} disabled={fixed} value={row.assignee_id ?? ""} onValueChange={(v) => or("assignee", v)} options={withNow([{ value: "", label: "Nobody" }, ...people], row.assignee_id, () => person(row.assignee_id!))} />
      </>} />
      <KVField control name="Priority" value={<>
        <Select aria-label="Priority" size="compact" disabled={fixed} value={row.priority ?? ""} onValueChange={(v) => or("priority", v)} options={[NONE, ...priorityOptions]} />
      </>} />
      {setup.types.length ? (
        <KVField control name="Type" value={<>
          <Select aria-label="Type" size="compact" disabled={fixed} value={row.type_id ?? ""} onValueChange={(v) => or("ticket_type", v)} options={[NONE, ...typeOptions(setup)]} />
        </>} />
      ) : null}
      <KVField control name="Labels" value={<>
        <MultiSelect label="Labels" width="full" disabled={fixed} options={labelOptions(setup)} values={t.labels} onToggle={(id, on) => set(on ? { add_labels: [id] } : { remove_labels: [id] })} onCreate={(name) => void create(name)}>
          <Stack direction="row" gap="xs" grow scroll="hidden">
            {labels.length ? labels.map((l) => <Tag key={l.id} color={l.color}>{l.name}</Tag>) : <Text as="span" variant="muted">None</Text>}
          </Stack>
        </MultiSelect>
      </>} />
      {task ? (
        <KVField control name="Start" value={<>
          <EditDay label="Start" disabled={fixed} value={row.starts_on} onSave={(v) => or("starts_on", v)} />
        </>} />
      ) : null}
      <KVField control name="Due" value={<>
        <EditDay label="Due" disabled={fixed} value={row.due_on} onSave={(v) => or("due_on", v)} />
      </>} />
      {row.due_on ? (
        <KVField control name="Time" value={<>
          <EditTime label="Time" disabled={fixed} value={row.due_time} onSave={(v) => or("due_time", v)} />
        </>} />
      ) : null}
      <KVField control name="Repeats" value={<>
        <Button variant="control" size="compact" width="full" align="start" disabled={fixed} aria-label={`Repeats: ${row.repeats ? showRepeat(row.repeats, show.shortDay) : "never"}`} onClick={() => setRepeat(true)}>
          <Repeat /> <Text as="span" truncate>{row.repeats ? showRepeat(row.repeats, show.shortDay) : "Never"}</Text>
        </Button>
      </>} />
      {task && points ? (
        <KVField control name="Points" value={<>
          <EditText
            label="Points" size="compact" inputMode="decimal" placeholder="None" disabled={fixed} value={row.points === null ? "" : String(row.points)}
            onSave={(v) => {
              if (!v) return set({ clear: ["points"] });
              const n = Number(v.replace(",", "."));
              if (!(n >= 0 && n <= 100_000)) return "A number";
              set({ points: n });
            }}
          />
        </>} />
      ) : null}
      {task && times ? (
        <KVField control name="Estimate" value={<>
          <EditText
            label="Estimate" size="compact" placeholder="Such as 2h 30m" disabled={fixed} value={row.minutes === null ? "" : showMinutes(row.minutes)}
            onSave={(v) => {
              if (!v) return set({ clear: ["minutes"] });
              const n = readMinutes(v);
              if (n === undefined || n > 10_000_000) return "Like 2h 30m";
              set({ minutes: n });
            }}
          />
        </>} />
      ) : null}
      {task && sizes ? (
        <KVField control name="Size" value={<>
          <Select aria-label="Size" size="compact" disabled={fixed} value={row.size ?? ""} onValueChange={(v) => or("size", v)} options={[NONE, ...sizeOptions]} />
        </>} />
      ) : null}
      {setup.fields.map((f) => (
        <KVField control key={f.id} name={f.name} value={<>
          <OwnField
            field={f} setup={setup} disabled={fixed} value={t.fields.find((x) => x.field_id === f.id)?.value ?? null}
            onSave={(value) => set(value ? { fields: [{ field: f.id, value }] } : { clear: [`fields.${f.id}`] })}
          />
        </>} />
      ))}
      {(task || d.parent) && !t.subtickets ? (
        <KVField control name="Part of" value={<>
          {d.parent ? (
            <Stack direction="row" gap="xs" align="center">
              <Button variant="control" size="compact" width="full" align="start" onClick={() => open(nameOf(d.parent!))}>
                <Text as="span" truncate>{`${nameOf(d.parent)} ${d.parent.ticket.title}`}</Text>
              </Button>
              {fixed ? null : (
                <IconButton label="Part of: none" onClick={() => set({ clear: ["parent"] })}>
                  <X />
                </IconButton>
              )}
            </Stack>
          ) : (
            <Button variant="control" size="compact" width="full" align="start" disabled={fixed} onClick={() => setPick(true)}>
              <Text as="span" variant="muted">No other ticket</Text>
            </Button>
          )}
        </>} />
      ) : null}
      {repeat ? <RepeatDialog rule={row.repeats} from={row.repeats_from} due={row.due_on} onClose={() => setRepeat(false)} onSave={(repeats, repeats_from) => set(repeats ? { repeats, repeats_from } : { clear: ["repeats"] })} /> : null}
      {pick ? <PickTicket title="Part of which ticket?" about="This one becomes a sub-ticket of it." board={row.board_id} fits={(x) => x.ticket.id !== row.id && !x.ticket.parent_id} onPick={(x) => set({ parent: x.ticket.id })} onClose={() => setPick(false)} /> : null}
    </Grid>
  );
}

/** A field that the board added. */
function OwnField({ field: f, setup, value: v, disabled, onSave }: { field: FieldRow; setup: BoardSetup; value: FieldValue | null; disabled: boolean; onSave: (value: FieldValue | null) => void }) {
  const text = (value: string, make: (text: string) => FieldValue | string, more: { inputMode?: "decimal" | "url"; placeholder?: string } = {}) => (
    <EditText
      label={f.name} size="compact" disabled={disabled} value={value} {...more}
      onSave={(t) => {
        const next = t ? make(t) : null;
        if (typeof next === "string") return next;
        onSave(next);
      }}
    />
  );
  switch (f.kind) {
    case "number":
      return text(v && "Number" in v ? String(v.Number.number) : "", (t) => ((number) => (Number.isFinite(number) ? { Number: { number } } : "A number"))(Number(t.replace(",", "."))), { inputMode: "decimal" });
    case "day":
      return <EditDay label={f.name} disabled={disabled} value={v && "Day" in v ? v.Day.day : null} onSave={(day) => onSave(day ? { Day: { day } } : null)} />;
    case "choice": {
      const options = setup.options.filter((o) => o.field_id === f.id);
      return <Select aria-label={f.name} size="compact" disabled={disabled} value={v && "Choice" in v ? v.Choice.option : ""} onValueChange={(id) => onSave(id ? { Choice: { option: id } } : null)} options={[NONE, ...options.map((o) => ({ value: o.id, label: o.name, icon: <ColorDot color={o.color} /> }))]} />;
    }
    case "checkbox":
      return (
        <Stack direction="row">
          <Checkbox aria-label={f.name} disabled={disabled} checked={!!v && "Checkbox" in v && v.Checkbox.on} onCheckedChange={(on) => onSave({ Checkbox: { on: on === true } })} />
        </Stack>
      );
    case "link": {
      const url = v && "Link" in v ? v.Link.url : "";
      return (
        <Stack direction="row" gap="xs" align="center">
          {text(url, (t) => (/^https?:\/\/[^\s/]\S*$/i.test(t) ? { Link: { url: t } } : "https://…"), { inputMode: "url", placeholder: "https://" })}
          {url ? <OpenLink url={url} name={f.name} /> : null}
        </Stack>
      );
    }
    default:
      return text(v && "Text" in v ? v.Text.text : "", (t) => ({ Text: { text: t } }));
  }
}
function OpenLink({ url, name }: { url: string; name: string }) {
  const { host } = useTacktick();
  const safe = safeLink(url);
  return safe ? (
    <IconButton label={`Open ${name}`} onClick={() => host.openPage(safe)}>
      <ExternalLink />
    </IconButton>
  ) : null;
}
