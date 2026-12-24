import { Button, ColorDot, ColorPicker, EmptyState, Field, FormDialog, IconButton, Input, PageHeader, Row, Rows, Select } from "@twodb/blocks";
import { ArrowUp, Pencil, Plus, Tag, Trash2 } from "lucide-react";
import { useState } from "react";
import type { LabelRow } from "../api/engage.ts";
import { messageOf } from "../host.ts";
import { newId } from "../lib/ids.ts";
import { tree } from "../lib/threads.ts";
import { useEngage } from "../parts/context.tsx";
import { useAction, useQuickAction } from "../parts/data.ts";
import { AskDialog } from "../parts/dialogs.tsx";

export function LabelsPage() {
  const { host, start } = useEngage();
  const [edit, setEdit] = useState<LabelRow | "new">();
  const [remove, setRemove] = useState<LabelRow>();
  const all = tree(start.labels);
  const above = (l: LabelRow) => all.filter((x) => (x.label.inside ?? null) === (l.inside ?? null)).map((x) => x.label);
  const up = useQuickAction((l: LabelRow) => {
    const same = above(l);
    const i = same.findIndex((x) => x.id === l.id);
    const [before, last] = [same[i - 2], same[i - 1]!];
    return host.call("engage.label.save", { label: { ...l, position: before ? (before.position + last.position) / 2 : last.position - 1 } });
  }, ["mail", "settings"]);
  return (
    <>
      <PageHeader
        title="Labels"
        description="They sort your conversations, like folders. They exist only here."
        actions={
          <Button onClick={() => setEdit("new")}>
            <Plus /> New label
          </Button>
        }
      />
      {all.length ? (
        <Rows>
          {all.map(({ label: l, depth }) => (
            <Row
              key={l.id}
              media={<ColorDot color={l.color} />}
              title={"\u2003".repeat(depth) + l.name}
              actions={
                <>
                  <IconButton label={`Move ${l.name} up`} disabled={up.busy || above(l)[0]?.id === l.id} onClick={() => up.run(l)}>
                    <ArrowUp />
                  </IconButton>
                  <IconButton label={`Edit ${l.name}`} onClick={() => setEdit(l)}>
                    <Pencil />
                  </IconButton>
                  <IconButton label={`Delete ${l.name}`} variant="danger" onClick={() => setRemove(l)}>
                    <Trash2 />
                  </IconButton>
                </>
              }
            />
          ))}
        </Rows>
      ) : (
        <EmptyState icon={<Tag />} title="No labels yet" />
      )}
      {edit ? <EditLabel of={edit === "new" ? undefined : edit} onClose={() => setEdit(undefined)} /> : null}
      {remove ? (
        <AskDialog title={`Delete “${remove.name}”?`} submit="Delete" areas={["mail", "settings"]} onClose={() => setRemove(undefined)} run={() => host.call("engage.label.delete", { id: remove.id })} done="The label was deleted.">
          The conversations stay, without this label.
        </AskDialog>
      ) : null}
    </>
  );
}

function EditLabel({ of: l, onClose }: { of?: LabelRow; onClose: () => void }) {
  const { host, me, start } = useEngage();
  const [name, setName] = useState(l?.name ?? "");
  const [color, setColor] = useState(l?.color ?? "#4f63ad");
  const [inside, setInside] = useState<string>(l?.inside ?? "");
  const all = tree(start.labels);
  // Not inside itself, nor inside one that is in it.
  const within = (id: string | null | undefined): boolean => !!l && !!id && (id === l.id || within(start.labels.find((x) => x.id === id && x.inside !== id)?.inside));
  const last = Math.max(0, ...start.labels.map((x) => x.position));
  const save = useAction(
    () => host.call("engage.label.save", { label: { id: l?.id ?? newId(), owner_id: me.user, name: name.trim(), color, inside: inside || null, position: l?.position ?? last + 1 } }),
    ["mail", "settings"],
  );
  return (
    <FormDialog open onOpenChange={onClose} title={l ? "Edit label" : "New label"} submitLabel={l ? "Save" : "Create"} busy={save.isPending} submitDisabled={!name.trim()} error={save.error && messageOf(save.error)} onSubmit={() => save.mutate(undefined, { onSuccess: onClose })}>
      <Field label="Name">
        <Input value={name} onChange={(e) => setName(e.target.value)} maxLength={60} autoFocus />
      </Field>
      <Field label="Color">
        <ColorPicker value={color} onChange={setColor} />
      </Field>
      <Field label="Inside">
        <Select value={inside} onValueChange={setInside} options={[{ value: "", label: "Nothing" }, ...all.filter((x) => !within(x.label.id)).map((x) => ({ value: x.label.id, label: "\u2003".repeat(x.depth) + x.label.name, text: x.label.name }))]} />
      </Field>
    </FormDialog>
  );
}
