import { AskDialog, messageOf, newId } from "@twodb/app-kit";
import { Alert, DropdownMenuItem, Field, FormDialog, Input, Select } from "@twodb/blocks";
import { Pencil, Trash2 } from "lucide-react";
import { useState } from "react";
import type { Overview, ProjectInfo } from "../api/kinetic.ts";
import { folderName } from "../lib/projects.ts";
import { useAsk } from "./chrome.tsx";
import { useKinetic } from "./context.tsx";
import { useAction, useHost } from "./data.ts";

export function ProjectMenuItems({ project }: { project: ProjectInfo }) {
  const ask = useAsk();
  return (
    <>
      <DropdownMenuItem onSelect={() => ask({ change: project })}>
        <Pencil /> Name and space
      </DropdownMenuItem>
      <DropdownMenuItem variant="destructive" onSelect={() => ask({ remove: project })}>
        <Trash2 /> Delete project
      </DropdownMenuItem>
    </>
  );
}

export function ProjectDialog({ project: p, onDone, onClose }: { project?: ProjectInfo; onDone?: (id: string) => void; onClose: () => void }) {
  const host = useHost();
  const { spaces, selected } = useKinetic();
  // A new one in a space that is not selected could not be seen.
  const offered = p ? spaces : selected;
  const [id] = useState(() => p?.id ?? newId<"Project">());
  const [name, setName] = useState(p?.name ?? "");
  const [space, setSpace] = useState<string>(p?.space ?? (offered.length === 1 ? offered[0]!.id : ""));
  const save = useAction(() => host.call("kinetic.project.save", { id, name: name.trim(), space: space as never }), ["runs", "approvals"]);
  const spaceName = (s: string) => spaces.find((x) => x.id === s)?.name ?? "its space";
  return (
    <FormDialog open onOpenChange={onClose} title={p ? "Name and space" : "New project"} submitLabel={p ? "Save" : "Create"} busy={save.isPending} submitDisabled={!name.trim() || !space} error={save.error && messageOf(save.error)} onSubmit={() => save.mutate(undefined, { onSuccess: () => (onClose(), onDone?.(id)) })}>
      <Field label="Name">
        <Input autoFocus value={name} maxLength={100} onChange={(e) => setName(e.target.value)} />
      </Field>
      <Field label="Space" hint="The project, all its workflows and their runs are shown in this space.">
        <Select value={space} placeholder="Choose a space" onValueChange={setSpace} options={offered.map((s) => ({ value: s.id as string, label: s.name }))} />
      </Field>
      {p && space !== p.space ? (
        <Alert tone="warning" icon>
          Everything in it moves from {spaceName(p.space)} to {spaceName(space)}. Its workflows then only hear of what happens there.
        </Alert>
      ) : null}
    </FormDialog>
  );
}
export function DeleteProject({ project: p, leave, onClose }: { project: ProjectInfo; leave?: () => void; onClose: () => void }) {
  const host = useHost();
  const { spaces } = useKinetic();
  return (
    <AskDialog title={`Delete “${p.name}”?`} submit="Delete project" areas={["start", "runs", "approvals"]} run={() => host.call("kinetic.project.delete", { id: p.id })} done="The project was deleted." leave={leave} onClose={onClose}>
      All its folders and workflows are deleted too, with their versions and runs. The {spaces.find((s) => s.id === p.space)?.name} space itself stays. This cannot be undone.
    </AskDialog>
  );
}

export interface PlaceValue {
  project: string;
  folder: string | null;
}
/** Where a workflow is. The space follows from the project. */
export function WorkflowPlace({ start, value, onChange }: { start: Pick<Overview, "projects" | "folders">; value: PlaceValue; onChange: (value: PlaceValue) => void }) {
  const { spaces } = useKinetic();
  const space = spaces.find((s) => s.id === start.projects.find((p) => p.id === value.project)?.space)?.name;
  return (
    <>
      <Field label="Project" hint={space && `The workflow and its runs are shown in the ${space} space.`}>
        <Select value={value.project} placeholder="Choose a project" onValueChange={(project) => onChange({ project, folder: null })} options={start.projects.map((p) => ({ value: p.id as string, label: p.name }))} />
      </Field>
      <Field label="Folder">
        <Select value={value.folder ?? "none"} onValueChange={(f) => onChange({ ...value, folder: f === "none" ? null : f })} options={[{ value: "none", label: "None" }, ...start.folders.filter((f) => f.project === value.project).map((f) => ({ value: f.id as string, label: folderName(start.folders, f.id) }))]} />
      </Field>
    </>
  );
}
