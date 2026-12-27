import { messageOf, newId } from "@twodb/app-kit";
import { Field, FormDialog, Input, Select } from "@twodb/blocks";
import { useState } from "react";
import { useNavigate } from "react-router";
import type { Overview } from "../api/kinetic.ts";
import { useAnySpace } from "./space.ts";
import { useAction, useHost, useRead } from "./data.ts";

export function NewWorkflow({ start, folder, onClose }: { start?: Overview; folder?: string; onClose: () => void }) {
  const host = useHost();
  const navigate = useNavigate();
  const { space, setSpace, options } = useAnySpace(start?.folders.find((f) => f.id === folder)?.space);
  const [id] = useState(() => newId<"Workflow">());
  const [name, setName] = useState("");
  const [template, setTemplate] = useState("none");
  const templates = useRead("start", "kinetic.template.list", {});
  const add = useAction(() => host.call("kinetic.workflow.create", { id, name: name.trim(), folder: (folder ?? null) as never, template: (template === "none" ? null : template) as never }, space), ["start"], () => (onClose(), void navigate(`/w/${id}`)));
  const chosen = templates.data?.find((t) => t.id === template);
  return (
    <FormDialog open onOpenChange={onClose} title="New workflow" submitLabel="Create" busy={add.isPending} submitDisabled={!name.trim()} error={add.error && messageOf(add.error)} onSubmit={() => add.mutate()}>
      <Field label="Name">
        <Input value={name} onChange={(e) => setName(e.target.value)} maxLength={100} autoFocus />
      </Field>
      {options.length > 1 && !folder ? (
        <Field label="Space" hint="Whoever is in this space sees the workflow and its runs.">
          <Select value={space} onValueChange={(s) => setSpace(s as typeof space)} options={options} />
        </Field>
      ) : null}
      <Field label="Begin with" hint={chosen?.description}>
        <Select value={template} onValueChange={setTemplate} options={[{ value: "none", label: "Nothing" }, ...(templates.data ?? []).map((t) => ({ value: t.id as string, label: t.name }))]} />
      </Field>
    </FormDialog>
  );
}
