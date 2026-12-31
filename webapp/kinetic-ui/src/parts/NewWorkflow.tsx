import { messageOf, newId } from "@twodb/app-kit";
import { Field, FormDialog, Input, Select } from "@twodb/blocks";
import { useState } from "react";
import type { Overview } from "../api/kinetic.ts";
import { folderName, workflowPath } from "../lib/projects.ts";
import { useAction, useHost, useRead } from "./data.ts";
import { useNavigate } from "./nav.tsx";

/** It is made where the user is: in `folder` of `project`. Only a page without a project, such as Runs, has to ask for one. */
export function NewWorkflow({ start, project: here, folder: at, onClose }: { start: Overview; project?: string; folder?: string | null; onClose: () => void }) {
  const host = useHost();
  const navigate = useNavigate();
  const [id] = useState(() => newId<"Workflow">());
  const [name, setName] = useState("");
  const [project, setProject] = useState<string>(here ?? start.projects[0]!.id);
  // One that was deleted meanwhile is the top of the project.
  const folder = start.folders.find((f) => f.id === at && f.project === here)?.id ?? null;
  const place = [start.projects.find((p) => p.id === here)?.name, folderName(start.folders, folder)].filter(Boolean).join(" / ");
  const [template, setTemplate] = useState("none");
  const templates = useRead("start", "kinetic.template.list", {});
  const add = useAction(() => host.call("kinetic.workflow.create", { id, name: name.trim(), project: project as never, folder, template: (template === "none" ? null : template) as never }), ["start"], () => (onClose(), void navigate(workflowPath(id))));
  const chosen = templates.data?.find((t) => t.id === template);
  return (
    <FormDialog open onOpenChange={onClose} title="New workflow" description={here && `In ${place}`} submitLabel="Create" busy={add.isPending} submitDisabled={!name.trim()} error={add.error && messageOf(add.error)} onSubmit={() => add.mutate()}>
      <Field label="Name">
        <Input value={name} onChange={(e) => setName(e.target.value)} maxLength={100} autoFocus />
      </Field>
      {here ? null : (
        <Field label="Project">
          <Select value={project} onValueChange={setProject} options={start.projects.map((p) => ({ value: p.id as string, label: p.name }))} />
        </Field>
      )}
      <Field label="Begin with" hint={chosen?.description}>
        <Select value={template} onValueChange={setTemplate} options={[{ value: "none", label: "Nothing" }, ...(templates.data ?? []).map((t) => ({ value: t.id as string, label: t.name }))]} />
      </Field>
    </FormDialog>
  );
}
