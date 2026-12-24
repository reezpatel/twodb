import { messageOf } from "@twodb/app-kit";
import { Alert, Badge, Button, ColorDot, ColorPicker, EmptyState, Field, FormDialog, IconButton, Input, PageHeader, Row, Rows, Select, Stack, Text } from "@twodb/blocks";
import { ArrowDown, ArrowUp, List, Pencil, Plus, Shapes, Trash2 } from "lucide-react";
import { useState } from "react";
import type { BoardSetup } from "../api/tacktick.ts";
import { moved } from "../lib/order.ts";
import { FIELD_KINDS, KIND_NAMES, KINDS } from "../lib/words.ts";
import { useTacktick } from "../parts/context.tsx";
import { useAction, useQuickAction } from "../parts/data.ts";
import { ICONS, typeIcon } from "../parts/show.tsx";
import { newPart, partOf, rowsOf, WORDS, type AnyPart, type Kind } from "./parts.ts";

/** Statuses, labels, types or fields of a board. */
export function PartsPage({ setup, kind }: { setup: BoardSetup; kind: Exclude<Kind, "option"> }) {
  const words = WORDS[kind];
  return (
    <>
      <PageHeader title={words.many} description={words.about} />
      <PartRows setup={setup} kind={kind} />
    </>
  );
}

function PartRows({ setup, kind, field }: { setup: BoardSetup; kind: Kind; field?: string }) {
  const { host } = useTacktick();
  const [edit, setEdit] = useState<AnyPart>();
  const [isNew, setNew] = useState(false);
  const [remove, setRemove] = useState<AnyPart>();
  const [choices, setChoices] = useState<string>();
  const save = useQuickAction((row: AnyPart) => host.call("tacktick.board.save_part", { part: partOf(kind, row) }), ["tickets", "ticket"]);
  const rows = rowsOf(kind, setup, field);
  const fixed = setup.board.archived;
  const words = WORDS[kind];
  const move = (at: number, by: 1 | -1) => {
    const place = moved(rows as { place: string }[], at, by);
    if (place) save.run({ ...rows[at]!, place });
  };
  const media = (r: AnyPart) => (kind === "type" ? typeIcon({ icon: r.icon!, color: r.color! }) : kind === "field" ? null : <ColorDot color={r.color} />);
  const about = (r: AnyPart) => (kind === "status" ? KIND_NAMES[r.kind!] : kind === "field" ? FIELD_KINDS[r.kind!] : undefined);
  const open = setup.fields.find((f) => f.id === choices);
  return (
    <Stack gap="md">
      {rows.length ? (
        <Rows>
          {rows.map((r, at) => (
            <Row
              key={r.id}
              media={media(r)}
              title={r.name}
              badges={about(r) ? <Badge size="sm">{about(r)}</Badge> : undefined}
              actions={
                fixed ? null : (
                  <>
                    {kind === "field" && r.kind === "choice" ? (
                      <Button variant="quiet" size="compact" aria-label={`Choices of ${r.name}`} onClick={() => setChoices(r.id)}>
                        <List /> Choices
                      </Button>
                    ) : null}
                    {kind === "label" ? null : (
                      <>
                        <IconButton label={`Move ${r.name} up`} disabled={!at || save.busy} onClick={() => move(at, -1)}><ArrowUp /></IconButton>
                        <IconButton label={`Move ${r.name} down`} disabled={at === rows.length - 1 || save.busy} onClick={() => move(at, 1)}><ArrowDown /></IconButton>
                      </>
                    )}
                    <IconButton label={`Edit ${r.name}`} onClick={() => (setNew(false), setEdit(r))}><Pencil /></IconButton>
                    <IconButton label={`Delete ${r.name}`} variant="danger" disabled={kind === "status" && rows.length === 1} onClick={() => setRemove(r)}><Trash2 /></IconButton>
                  </>
                )
              }
            />
          ))}
        </Rows>
      ) : (
        <EmptyState size="sm" icon={<Shapes />} title={`No ${words.many.toLowerCase()} yet`} />
      )}
      {fixed ? null : (
        <Stack direction="row">
          <Button variant={kind === "option" ? "secondary" : "primary"} onClick={() => (setNew(true), setEdit(newPart(kind, setup, field)))}>
            <Plus /> New {words.one}
          </Button>
        </Stack>
      )}
      {edit ? <EditPart kind={kind} of={edit} isNew={isNew} onClose={() => setEdit(undefined)} /> : null}
      {remove ? <DeletePart setup={setup} kind={kind} of={remove} onClose={() => setRemove(undefined)} /> : null}
      {open ? (
        <FormDialog open onOpenChange={() => setChoices(undefined)} title={`Choices of ${open.name}`} submitLabel="" hideSubmit cancelLabel="Close" onSubmit={() => {}}>
          <PartRows setup={setup} kind="option" field={open.id} />
        </FormDialog>
      ) : null}
    </Stack>
  );
}

function EditPart({ kind, of, isNew, onClose }: { kind: Kind; of: AnyPart; isNew: boolean; onClose: () => void }) {
  const { host } = useTacktick();
  const [r, setR] = useState(of);
  const save = useAction(() => host.call("tacktick.board.save_part", { part: partOf(kind, { ...r, name: r.name.trim() }) }), ["tickets", "ticket"]);
  const { one } = WORDS[kind];
  return (
    <FormDialog open onOpenChange={onClose} title={`${isNew ? "New" : "Edit"} ${one}`} submitLabel={isNew ? "Create" : "Save"} submitDisabled={!r.name.trim()} busy={save.isPending} error={save.error && messageOf(save.error)} onSubmit={() => save.mutate(undefined, { onSuccess: onClose })}>
      <Field label="Name">
        <Input value={r.name} onChange={(e) => setR({ ...r, name: e.target.value })} maxLength={100} autoFocus />
      </Field>
      {kind === "status" ? (
        <Field label="Means" hint="Tickets that are done or cancelled are closed.">
          <Select value={r.kind} onValueChange={(k) => setR({ ...r, kind: k })} options={KINDS.map((k) => ({ value: k, label: KIND_NAMES[k] }))} />
        </Field>
      ) : null}
      {kind === "field" ? (
        <Field label="Kind" hint={isNew ? "It never changes." : undefined}>
          <Select disabled={!isNew} value={r.kind} onValueChange={(k) => setR({ ...r, kind: k })} options={Object.entries(FIELD_KINDS).map(([value, label]) => ({ value, label }))} />
        </Field>
      ) : null}
      {kind === "type" ? (
        <Field label="Icon">
          <Select value={r.icon} onValueChange={(icon) => setR({ ...r, icon })} options={Object.entries(ICONS).map(([value, i]) => ({ value, label: i.name, icon: i.icon }))} />
        </Field>
      ) : null}
      {r.color !== undefined ? (
        <Field label="Color">
          <ColorPicker value={r.color} onChange={(color) => setR({ ...r, color })} />
        </Field>
      ) : null}
    </FormDialog>
  );
}

const GONE: Record<Exclude<Kind, "status">, string> = { label: "The tickets stay, without this label.", type: "The tickets stay, without a type.", field: "What tickets say in this field is gone. This cannot be undone.", option: "Tickets with this choice then have none." };
function DeletePart({ setup, kind, of: r, onClose }: { setup: BoardSetup; kind: Kind; of: AnyPart; onClose: () => void }) {
  const { host } = useTacktick();
  const others = setup.statuses.filter((s) => s.id !== r.id);
  const [instead, setInstead] = useState<string>(others.find((s) => s.kind === r.kind)?.id ?? others[0]?.id ?? "");
  const remove = useAction(() => host.call("tacktick.board.delete_part", { board: setup.board.id, kind, id: r.id, instead: kind === "status" ? instead : null }), ["tickets", "ticket"]);
  return (
    <FormDialog open onOpenChange={onClose} title={`Delete “${r.name}”?`} submitLabel="Delete" submitVariant="danger" busy={remove.isPending} error={remove.error && messageOf(remove.error)} onSubmit={() => remove.mutate(undefined, { onSuccess: onClose })}>
      {kind === "status" ? (
        <>
          <Field label="Its tickets get">
            <Select value={instead} onValueChange={setInstead} options={others.map((s) => ({ value: s.id, label: s.name, icon: <ColorDot color={s.color} /> }))} />
          </Field>
          {others.find((s) => s.id === instead)?.kind.match(/done|cancelled/) && !r.kind!.match(/done|cancelled/) ? <Alert tone="warning">This closes them.</Alert> : null}
        </>
      ) : (
        <Text variant="muted">{GONE[kind]}</Text>
      )}
    </FormDialog>
  );
}
