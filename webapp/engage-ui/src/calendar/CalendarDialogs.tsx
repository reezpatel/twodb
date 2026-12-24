import { Alert, Button, ButtonGroup, ColorPicker, Field, FormDialog, Input, Select, Stack, Text } from "@twodb/blocks";
import { useState } from "react";
import type { CalendarRow } from "../api/engage.ts";
import { messageOf } from "../host.ts";
import { newId } from "../lib/ids.ts";
import { useEngage } from "../parts/context.tsx";
import { useAction, useRead } from "../parts/data.ts";
import { AskDialog } from "../parts/dialogs.tsx";
import { Loaded } from "../parts/Loaded.tsx";
import { Toggle } from "../settings/AccountsPage.tsx";
import { SpaceField, useFirstSpace } from "../settings/connect.tsx";
import type { Mine } from "./data.ts";

/** A new calendar here, or one that is followed by its link. */
export function NewCalendar({ onClose }: { onClose: () => void }) {
  const { host, me, zone } = useEngage();
  const [space, setSpace] = useFirstSpace();
  const [kind, setKind] = useState<"new" | "link">("new");
  const [name, setName] = useState("");
  const [url, setUrl] = useState("");
  const [color, setColor] = useState("#2f8f9d");
  const add = useAction(
    (): Promise<CalendarRow> =>
      kind === "link"
        ? host.call("engage.calendar.add_link", { url: url.trim(), name: name.trim() || null, color }, space)
        : host.call("engage.calendar.save", { calendar: { id: newId(), owner_id: me.user, account_id: null, name: name.trim(), color, time_zone: zone, for_everybody: false, read_only: false, from_link: false, checked_at: null, problem: null } }, space),
    ["calendar"],
    "The calendar was added.",
  );
  return (
    <FormDialog open onOpenChange={onClose} title="Add a calendar" submitLabel="Add" busy={add.isPending} submitDisabled={kind === "link" ? !/^(https?|webcal):\/\/\S+$/i.test(url.trim()) : !name.trim()} error={add.error && messageOf(add.error)} onSubmit={() => add.mutate(undefined, { onSuccess: onClose })}>
      <ButtonGroup width="full" aria-label="Kind">
        <Button type="button" variant="secondary" active={kind === "new"} aria-pressed={kind === "new"} onClick={() => setKind("new")}>
          New
        </Button>
        <Button type="button" variant="secondary" active={kind === "link"} aria-pressed={kind === "link"} onClick={() => setKind("link")}>
          By link
        </Button>
      </ButtonGroup>
      {kind === "link" ? (
        <Field label="Link" hint="It usually ends with .ics. The calendar can only be read, and is kept up to date.">
          <Input type="url" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://" />
        </Field>
      ) : null}
      <Field label="Name" hint={kind === "link" ? "If empty, the one it has." : undefined}>
        <Input value={name} onChange={(e) => setName(e.target.value)} maxLength={100} />
      </Field>
      <Field label="Color">
        <ColorPicker value={color} onChange={setColor} />
      </Field>
      <SpaceField value={space} onChange={setSpace} />
    </FormDialog>
  );
}

const BEFORE = [["", "None"], ["0", "When it starts"], ["5", "5 minutes before"], ["10", "10 minutes before"], ["30", "30 minutes before"], ["60", "1 hour before"], ["1440", "1 day before"]] as const;

/** Name, color and reminders of a calendar, who has it, and deleting it. */
export function EditCalendar({ of: m, onClose }: { of: Mine; onClose: () => void }) {
  const { host, me, start, show } = useEngage();
  const c = m.calendar;
  const own = c.owner_id === me.user;
  const canShare = own && !c.account_id;
  const [name, setName] = useState(c.name);
  const [color, setColor] = useState(m.color);
  const [reminder, setReminder] = useState((m.view?.reminders ?? []).join(","));
  const [everybody, setEverybody] = useState(c.for_everybody);
  const before = start.calendar_views.filter((v) => v.calendar_id === c.id && v.user_id !== me.user).map((v) => v.user_id);
  const [people, setPeople] = useState<string[]>(before);
  const [remove, setRemove] = useState(false);
  const members = useRead("settings", "kernel.members", {}, canShare);
  const others = members.data?.filter((x) => x.user !== me.user && !x.disabled) ?? [];
  const save = useAction(async () => {
    const renamed = own && !c.from_link && !c.account_id && name.trim() !== c.name;
    if (renamed) await host.call("engage.calendar.save", { calendar: { ...c, name: name.trim() } });
    await host.call("engage.calendar.view", { view: { calendar_id: c.id, user_id: me.user, color, shown: m.shown, reminders: reminder ? reminder.split(",").map(Number) : [] } });
    const same = everybody === c.for_everybody && people.length === before.length && people.every((p) => before.includes(p));
    if (canShare && !same) await host.call("engage.calendar.share", { id: c.id, everybody, with: people });
  }, ["calendar"], "Saved.");
  if (remove)
    return (
      <AskDialog title={`Delete “${c.name}”?`} submit="Delete" areas={["calendar"]} onClose={onClose} run={() => host.call("engage.calendar.delete", { id: c.id })} done="The calendar was deleted.">
        {c.from_link ? "It is no longer followed. You can add it again by its link." : "Its events are deleted for everybody who has it. This cannot be undone."}
      </AskDialog>
    );
  const custom = BEFORE.some(([v]) => v === reminder) ? [] : [{ value: reminder, label: "As it was" }];
  return (
    <FormDialog
      open
      onOpenChange={onClose}
      title={c.name}
      submitLabel="Save"
      busy={save.isPending}
      submitDisabled={!name.trim()}
      error={save.error && messageOf(save.error)}
      onSubmit={() => save.mutate(undefined, { onSuccess: onClose })}
      footerStart={
        own && !c.account_id ? (
          <Button type="button" variant="outlineDanger" onClick={() => setRemove(true)}>
            Delete
          </Button>
        ) : undefined
      }
    >
      {c.problem ? <Alert tone="warning">{c.problem}</Alert> : null}
      {c.from_link && c.checked_at ? <Text variant="caption">Read {show.full(c.checked_at)}</Text> : null}
      {own && !c.from_link && !c.account_id ? (
        <Field label="Name">
          <Input value={name} onChange={(e) => setName(e.target.value)} maxLength={100} />
        </Field>
      ) : null}
      <Field label="Color" hint="Only you see it this way.">
        <ColorPicker value={color} onChange={setColor} />
      </Field>
      <Field label="Reminder" hint="For events without their own.">
        <Select value={reminder} onValueChange={setReminder} options={[...custom, ...BEFORE.map(([value, label]) => ({ value, label }))]} />
      </Field>
      {canShare ? (
        <Stack gap="md">
          <Text weight="medium">Who has it</Text>
          <Toggle label="Everybody in the workspace" hint="Also those who join later. They can change its events." on={everybody} onChange={setEverybody} />
          {everybody ? null : (
            <Loaded of={members}>
              {() => others.length ? others.map((x) => <Toggle key={x.user} label={x.name} on={people.includes(x.user)} onChange={(on) => setPeople(on ? [...people, x.user] : people.filter((p) => p !== x.user))} />) : <Text variant="caption">Nobody else is in this workspace.</Text>}
            </Loaded>
          )}
        </Stack>
      ) : null}
    </FormDialog>
  );
}
