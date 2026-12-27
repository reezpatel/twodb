import { AskDialog, Loaded, messageOf, newId, TextDialog, useToasts } from "@twodb/app-kit";
import { Badge, Button, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger, EmptyState, Field, FormDialog, IconButton, Input, OpenRow, OpenRows, Page, PageHeader, Section, Select, Stack, Textarea } from "@twodb/blocks";
import type { UseQueryResult } from "@tanstack/react-query";
import { Copy, Download, Ellipsis, Folder, FolderPlus, Pencil, Plus, Trash2, Upload, Workflow } from "lucide-react";
import { useRef, useState } from "react";
import { useNavigate } from "react-router";
import type { FolderInfo, Overview, Package, WorkflowInfo } from "../api/kinetic.ts";
import { STATES } from "../lib/words.ts";
import { useKinetic } from "../parts/context.tsx";
import { useAction, useHost, useQuickAction } from "../parts/data.ts";
import { NewWorkflow } from "../parts/NewWorkflow.tsx";

export function WorkflowsPage({ start, onNew }: { start: UseQueryResult<Overview>; onNew: () => void }) {
  const host = useHost();
  const { toast } = useToasts();
  const { spaces } = useKinetic();
  const [words, setWords] = useState("");
  const [dialog, setDialog] = useState<"folder" | { rename: FolderInfo } | { remove: FolderInfo } | { add: string }>();
  const file = useRef<HTMLInputElement>(null);
  const bring = useQuickAction(
    async (f: File) => {
      let p: Package;
      try {
        p = JSON.parse(await f.text()) as Package;
      } catch {
        throw new Error("This is not a file of Kinetic.");
      }
      return host.call("kinetic.import", { package: p, folder: null }, spaces[0]!.id);
    },
    ["start"],
    (r) => toast(r.length === 1 ? "One workflow was imported. Check what it needs, then publish it." : `${r.length} workflows were imported. Check what they need, then publish them.`),
  );
  const close = () => setDialog(undefined);
  return (
    <Page width="wide">
      <Stack gap="lg">
        <PageHeader
          title="Workflows"
          description="They run by themselves: by schedule, by an event, or when something calls."
          actions={
            <>
              <Button onClick={onNew}>
                <Plus /> New workflow
              </Button>
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <IconButton label="More">
                    <Ellipsis />
                  </IconButton>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  <DropdownMenuItem onSelect={() => setDialog("folder")}>
                    <FolderPlus /> New folder
                  </DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => file.current?.click()}>
                    <Upload /> Import a file
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </>
          }
        />
        <input ref={file} type="file" accept=".json,application/json" hidden aria-label="File to import" onChange={(e) => (e.target.files?.[0] && bring.run(e.target.files[0]), (e.target.value = ""))} />
        <Input type="search" aria-label="Find a workflow" placeholder="Find a workflow" value={words} onChange={(e) => setWords(e.target.value)} />
        <Loaded of={start}>
          {(s) => {
            const found = s.workflows.filter((w) => `${w.name} ${w.description}`.toLowerCase().includes(words.trim().toLowerCase()));
            if (words.trim()) return found.length ? <Rows label="Found" all={found} start={s} /> : <EmptyState icon={<Workflow />} title="Nothing found" description="Search with fewer words, or in more spaces." />;
            if (!s.workflows.length && !s.folders.length) return <EmptyState icon={<Workflow />} title="No workflow yet" description="Begin with a template, or put the first steps together yourself." action={<Button onClick={onNew}>New workflow</Button>} />;
            const known = new Set<string>(s.folders.map((f) => f.id));
            return (
              <Stack gap="lg">
                <Rows label="Workflows without a folder" all={found.filter((w) => !w.folder || !known.has(w.folder))} start={s} />
                {s.folders.map((f) => (
                  <Section
                    key={f.id}
                    level={2}
                    title={pathOf(f, s.folders)}
                    actions={
                      <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <IconButton label={`More about the folder ${f.name}`}>
                            <Ellipsis />
                          </IconButton>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end">
                          <DropdownMenuItem onSelect={() => setDialog({ add: f.id })}>
                            <Plus /> New workflow here
                          </DropdownMenuItem>
                          <DropdownMenuItem onSelect={() => setDialog({ rename: f })}>
                            <Pencil /> Rename
                          </DropdownMenuItem>
                          <DropdownMenuItem variant="destructive" onSelect={() => setDialog({ remove: f })}>
                            <Trash2 /> Delete folder
                          </DropdownMenuItem>
                        </DropdownMenuContent>
                      </DropdownMenu>
                    }
                  >
                    {found.some((w) => w.folder === f.id) ? <Rows label={f.name} all={found.filter((w) => w.folder === f.id)} start={s} /> : <EmptyState size="sm" icon={<Folder />} title="Empty" />}
                  </Section>
                ))}
              </Stack>
            );
          }}
        </Loaded>
      </Stack>
      {dialog === "folder" ? <TextDialog title="New folder" label="Name" submit="Create" areas={["start"]} run={(name) => host.call("kinetic.folder.save", { id: newId<"Folder">(), parent: null, name }, spaces[0]!.id)} onClose={close} /> : null}
      {typeof dialog === "object" && "rename" in dialog ? (
        <TextDialog title="Rename folder" label="Name" submit="Save" start={dialog.rename.name} areas={["start"]} run={(name) => host.call("kinetic.folder.save", { id: dialog.rename.id, parent: dialog.rename.parent, name }, dialog.rename.space)} onClose={close} />
      ) : null}
      {typeof dialog === "object" && "remove" in dialog ? (
        <AskDialog title={`Delete "${dialog.remove.name}"?`} submit="Delete folder" areas={["start"]} run={() => host.call("kinetic.folder.delete", { id: dialog.remove.id })} onClose={close}>
          Only the folder is deleted. What is in it goes one level up.
        </AskDialog>
      ) : null}
      {typeof dialog === "object" && "add" in dialog ? <NewWorkflow start={start.data} folder={dialog.add} onClose={close} /> : null}
    </Page>
  );
}
function pathOf(f: FolderInfo, all: FolderInfo[]): string {
  const names = [f.name];
  for (let at = f, n = 0; at.parent && n < 20; n++) {
    const up = all.find((o) => o.id === at.parent);
    if (!up) break;
    names.unshift(up.name);
    at = up;
  }
  return names.join(" / ");
}
function Rows({ label, all, start }: { label: string; all: WorkflowInfo[]; start: Overview }) {
  const { shows } = useKinetic();
  const navigate = useNavigate();
  if (!all.length) return null;
  return (
    <OpenRows label={label}>
      {all.map((w) => (
        <OpenRow
          key={w.id}
          media={<Workflow />}
          title={w.name}
          description={w.paused ?? ([w.description, w.last_run ? `Last run ${shows.short(w.last_run.created)}` : null, w.next_at ? `Next ${shows.full(w.next_at)}` : null].filter(Boolean).join(" \u00b7 ") || "It has not run yet")}
          actions={
            <>
              {w.last_run?.state === "failed" ? (
                <Badge size="sm" tone={STATES.failed.tone}>
                  Failed
                </Badge>
              ) : null}
              <StateBadge w={w} />
              <WorkflowMenu w={w} start={start} />
            </>
          }
          onOpen={() => void navigate(`/w/${w.id}`)}
        />
      ))}
    </OpenRows>
  );
}
export function StateBadge({ w }: { w: WorkflowInfo }) {
  const [tone, label] = w.active ? (["success", "On"] as const) : w.paused ? (["warning", "Switched off"] as const) : w.version ? (["neutral", "Off"] as const) : (["neutral", "Draft"] as const);
  return (
    <Badge size="sm" tone={tone}>
      {label}
    </Badge>
  );
}

/** Everything that can be done with a workflow as a whole. */
export function WorkflowMenu({ w, start, onGone }: { w: WorkflowInfo; start?: Overview; onGone?: () => void }) {
  const host = useHost();
  const navigate = useNavigate();
  const [open, setOpen] = useState<"change" | "delete" | "template">();
  const copy = useQuickAction(async () => {
    const to = newId<"Workflow">();
    await host.call("kinetic.workflow.copy", { id: w.id, to }, w.space);
    void navigate(`/w/${to}`);
  }, ["start"]);
  const send = useQuickAction(async () => {
    const link = URL.createObjectURL(new Blob([JSON.stringify(await host.call("kinetic.export", { workflows: [w.id] }), null, 2)], { type: "application/json" }));
    Object.assign(document.createElement("a"), { href: link, download: `${w.name.replace(/[^\p{L}\p{N} _-]/gu, "") || "workflow"}.kinetic.json` }).click();
    setTimeout(() => URL.revokeObjectURL(link), 10_000);
  }, []);
  const close = () => setOpen(undefined);
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <IconButton label={`More about ${w.name}`}>
            <Ellipsis />
          </IconButton>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem onSelect={() => setOpen("change")}>
            <Pencil /> Name and place
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => copy.run()}>
            <Copy /> Copy
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => send.run()}>
            <Download /> Export
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => setOpen("template")}>
            <Workflow /> Save as template
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem variant="destructive" onSelect={() => setOpen("delete")}>
            <Trash2 /> Delete
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      {open === "change" ? <ChangeDialog w={w} folders={start?.folders ?? []} onClose={close} /> : null}
      {open === "template" ? (
        <TextDialog title="Save as template" label="Name of the template" submit="Save" start={w.name} areas={["start"]} run={(name) => host.call("kinetic.template.save", { id: newId<"Template">(), from: w.id, name, description: w.description })} onClose={close} />
      ) : null}
      {open === "delete" ? (
        <AskDialog title={`Delete "${w.name}"?`} submit="Delete" areas={["start", "runs", "approvals"]} run={() => host.call("kinetic.workflow.delete", { id: w.id })} done="The workflow was deleted." leave={onGone} onClose={close}>
          All its versions and runs are deleted too, and runs that have begun are stopped. This cannot be undone.
        </AskDialog>
      ) : null}
    </>
  );
}
function ChangeDialog({ w, folders, onClose }: { w: WorkflowInfo; folders: FolderInfo[]; onClose: () => void }) {
  const host = useHost();
  const { spaces } = useKinetic();
  const [name, setName] = useState(w.name);
  const [description, setDescription] = useState(w.description);
  const [space, setSpace] = useState<string>(w.space);
  const [folder, setFolder] = useState<string>(w.folder ?? "none");
  const save = useAction(() => host.call("kinetic.workflow.change", { id: w.id, name: name.trim(), description: description.trim(), space: space as never, folder: (folder === "none" ? null : folder) as never }), ["start", "workflow"]);
  return (
    <FormDialog open onOpenChange={onClose} title="Name and place" submitLabel="Save" busy={save.isPending} submitDisabled={!name.trim()} error={save.error && messageOf(save.error)} onSubmit={() => save.mutate(undefined, { onSuccess: onClose })}>
      <Field label="Name">
        <Input value={name} onChange={(e) => setName(e.target.value)} maxLength={100} autoFocus />
      </Field>
      <Field label="Description">
        <Textarea rows={2} value={description} onChange={(e) => setDescription(e.target.value)} maxLength={2000} />
      </Field>
      {spaces.length > 1 ? (
        <Field label="Space">
          <Select value={space} onValueChange={(s) => (setSpace(s), setFolder("none"))} options={spaces.map((s) => ({ value: s.id as string, label: s.name }))} />
        </Field>
      ) : null}
      <Field label="Folder">
        <Select value={folder} onValueChange={setFolder} options={[{ value: "none", label: "None" }, ...folders.filter((f) => f.space === space).map((f) => ({ value: f.id as string, label: pathOf(f, folders) }))]} />
      </Field>
    </FormDialog>
  );
}
