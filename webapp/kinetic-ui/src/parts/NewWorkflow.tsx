import { messageOf, newId } from "@twodb/app-kit";
import { Field, FormDialog, Input, Select } from "@twodb/blocks";
import { useState } from "react";
import { useNavigate } from "react-router";
import type { Overview } from "../api/kinetic.ts";
import { workflowPath } from "../lib/projects.ts";
import { useAction, useHost, useRead } from "./data.ts";
import { WorkflowPlace, type PlaceValue } from "./projects.tsx";

export function NewWorkflow({ start, project, folder = null, onClose }: { start: Overview; project?: string; folder?: string | null; onClose: () => void }) {
  const host = useHost();
  const navigate = useNavigate();
  const [id] = useState(() => newId<"Workflow">());
  const [name, setName] = useState("");
  const [place, setPlace] = useState<PlaceValue>({ project: project ?? start.projects[0]!.id, folder });
  const [template, setTemplate] = useState("none");
  const templates = useRead("start", "kinetic.template.list", {});
  const add = useAction(() => host.call("kinetic.workflow.create", { id, name: name.trim(), project: place.project as never, folder: place.folder as never, template: (template === "none" ? null : template) as never }), ["start"], () => (onClose(), void navigate(workflowPath(id))));
  const chosen = templates.data?.find((t) => t.id === template);
  return (
    <FormDialog open onOpenChange={onClose} title="New workflow" submitLabel="Create" busy={add.isPending} submitDisabled={!name.trim()} error={add.error && messageOf(add.error)} onSubmit={() => add.mutate()}>
      <Field label="Name">
        <Input value={name} onChange={(e) => setName(e.target.value)} maxLength={100} autoFocus />
      </Field>
      <WorkflowPlace start={start} value={place} onChange={setPlace} />
      <Field label="Begin with" hint={chosen?.description}>
        <Select value={template} onValueChange={setTemplate} options={[{ value: "none", label: "Nothing" }, ...(templates.data ?? []).map((t) => ({ value: t.id as string, label: t.name }))]} />
      </Field>
    </FormDialog>
  );
}
