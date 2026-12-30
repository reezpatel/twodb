import { AskDialog, messageOf, newId, TextDialog } from "@twodb/app-kit";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger, Field, FormDialog, IconButton, Input, Textarea } from "@twodb/blocks";
import { Copy, Download, Ellipsis, GitCommitVertical, LayoutTemplate, Pencil, Settings2, Trash2 } from "lucide-react";
import { useState } from "react";
import { useNavigate } from "react-router";
import type { Overview, WorkflowInfo } from "../api/kinetic.ts";
import { projectPath, workflowPath } from "../lib/projects.ts";
import { useAction, useHost, useQuickAction, useRead } from "./data.ts";
import { WorkflowPlace, type PlaceValue } from "./projects.tsx";

export type EditorDialog = "versions" | "rules";
/** Everything that can be done with a workflow as a whole. */
export function WorkflowMenu({ w, open = false, large = false, onEditor }: { w: WorkflowInfo; /** It is the one that is open, so its page has to go with it. */ open?: boolean; large?: boolean; /** What only the editor can show. */ onEditor?: (dialog: EditorDialog) => void }) {
  const host = useHost();
  const navigate = useNavigate();
  const start = useRead("start", "kinetic.start", {});
  const [asked, setAsked] = useState<"change" | "delete" | "template">();
  const copy = useQuickAction(async () => {
    const to = newId<"Workflow">();
    await host.call("kinetic.workflow.copy", { id: w.id, to });
    void navigate(workflowPath(to));
  }, ["start"]);
  const send = useQuickAction(async () => {
    const link = URL.createObjectURL(new Blob([JSON.stringify(await host.call("kinetic.export", { workflows: [w.id] }), null, 2)], { type: "application/json" }));
    Object.assign(document.createElement("a"), { href: link, download: `${w.name.replace(/[^\p{L}\p{N} _-]/gu, "") || "workflow"}.kinetic.json` }).click();
    setTimeout(() => URL.revokeObjectURL(link), 10_000);
  }, []);
  const close = () => setAsked(undefined);
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <IconButton label={`More about ${w.name}`} size={large ? "lg" : "md"}>
            <Ellipsis />
          </IconButton>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          {onEditor ? (
            <>
              <DropdownMenuItem onSelect={() => onEditor("versions")}>
                <GitCommitVertical /> Versions
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => onEditor("rules")}>
                <Settings2 /> Settings
              </DropdownMenuItem>
              <DropdownMenuSeparator />
            </>
          ) : null}
          <DropdownMenuItem onSelect={() => setAsked("change")}>
            <Pencil /> Name and place
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => setAsked("template")}>
            <LayoutTemplate /> Save as template
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => copy.run()}>
            <Copy /> Copy
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => send.run()}>
            <Download /> Export
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem variant="destructive" onSelect={() => setAsked("delete")}>
            <Trash2 /> Delete
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      {asked === "change" && start.data ? <ChangeDialog w={w} start={start.data} onClose={close} /> : null}
      {asked === "template" ? (
        <TextDialog title="Save as template" label="Name of the template" submit="Save" start={w.name} areas={["start"]} run={(name) => host.call("kinetic.template.save", { id: newId<"Template">(), from: w.id, name, description: w.description })} onClose={close} />
      ) : null}
      {asked === "delete" ? (
        <AskDialog title={`Delete “${w.name}”?`} submit="Delete" areas={["start", "runs", "approvals"]} run={() => host.call("kinetic.workflow.delete", { id: w.id })} done="The workflow was deleted." leave={open ? () => void navigate(projectPath(w.project, w.folder)) : undefined} onClose={close}>
          All its versions and runs are deleted too, and runs that have begun are stopped. This cannot be undone.
        </AskDialog>
      ) : null}
    </>
  );
}
function ChangeDialog({ w, start, onClose }: { w: WorkflowInfo; start: Overview; onClose: () => void }) {
  const host = useHost();
  const [name, setName] = useState(w.name);
  const [description, setDescription] = useState(w.description);
  const [place, setPlace] = useState<PlaceValue>({ project: w.project, folder: w.folder });
  const save = useAction(() => host.call("kinetic.workflow.change", { id: w.id, name: name.trim(), description: description.trim(), project: place.project as never, folder: place.folder as never }), ["start", "workflow"]);
  return (
    <FormDialog open onOpenChange={onClose} title="Name and place" submitLabel="Save" busy={save.isPending} submitDisabled={!name.trim()} error={save.error && messageOf(save.error)} onSubmit={() => save.mutate(undefined, { onSuccess: onClose })}>
      <Field label="Name">
        <Input value={name} onChange={(e) => setName(e.target.value)} maxLength={100} autoFocus />
      </Field>
      <Field label="Description">
        <Textarea rows={2} value={description} onChange={(e) => setDescription(e.target.value)} maxLength={2000} />
      </Field>
      <WorkflowPlace start={start} value={place} onChange={setPlace} />
    </FormDialog>
  );
}
