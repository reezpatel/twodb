import { AskDialog, newId, TextDialog, useToasts } from "@twodb/app-kit";
import { Button, Card, Chip, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger, EmptyState, IconButton, Input, Page, PageHeader, Stack, Table, TableBody, TableCell, TableHead, TableHeader, TableRow, Text, useLargeViewport } from "@twodb/blocks";
import type { UseQueryResult } from "@tanstack/react-query";
import { Boxes, Ellipsis, Folder, FolderKanban, FolderPlus, Pencil, Plus, Search, SearchX, Trash2, Upload, Workflow } from "lucide-react";
import { useRef, useState, type ReactNode } from "react";
import { Link, Navigate, useNavigate } from "react-router";
import type { FolderInfo, Overview, Package, WorkflowInfo } from "../api/kinetic.ts";
import { countIn, folderName, projectPath, workflowPath } from "../lib/projects.ts";
import { useAsk } from "../parts/chrome.tsx";
import { useKinetic } from "../parts/context.tsx";
import { useHost, useQuickAction } from "../parts/data.ts";
import { ProjectMenuItems } from "../parts/projects.tsx";
import { Ready, RunChip, WorkflowChip } from "../parts/show.tsx";
import { WorkflowMenu } from "../parts/WorkflowMenu.tsx";

/** Kinetic opens with the first project. */
export function FirstProject({ start }: { start: UseQueryResult<Overview> }) {
  const ask = useAsk();
  if (start.data?.projects.length) return <Navigate to={projectPath(start.data.projects[0]!.id)} replace />;
  if (start.data) return <EmptyState size="fill" icon={<FolderKanban />} title="No project yet" description="A project holds workflows that belong together, and shares them with one space." action={<Button onClick={() => ask("new project")}>New project</Button>} />;
  return (
    <Page as="div" width="wide">
      <Ready of={start}>{() => null}</Ready>
    </Page>
  );
}

type Dialog = "folder" | { rename: FolderInfo } | { remove: FolderInfo };
/** What is in a project, or in one of its folders. */
export function ProjectPage({ start, project: id, folder: at }: { start: UseQueryResult<Overview>; project: string; folder?: string }) {
  const host = useHost();
  const navigate = useNavigate();
  const ask = useAsk();
  const { toast } = useToasts();
  const { spaces } = useKinetic();
  const [words, setWords] = useState("");
  const [dialog, setDialog] = useState<Dialog>();
  const file = useRef<HTMLInputElement>(null);
  const bring = useQuickAction(
    async (f: File) => {
      let p: Package;
      try {
        p = JSON.parse(await f.text()) as Package;
      } catch {
        throw new Error("This is not a file of Kinetic.");
      }
      return host.call("kinetic.import", { package: p, project: id as never, folder: (at ?? null) as never });
    },
    ["start"],
    (r) => toast(r.length === 1 ? "One workflow was imported. Check what it needs, then publish it." : `${r.length} workflows were imported. Check what they need, then publish them.`),
  );
  const s = start.data;
  if (!s)
    return (
      <Page as="div" width="wide">
        <Ready of={start}>{() => null}</Ready>
      </Page>
    );
  const project = s.projects.find((p) => p.id === id);
  const folder = s.folders.find((f) => f.id === at && f.project === id);
  if (!project || (at && !folder))
    return (
      <EmptyState
        size="fill"
        icon={<SearchX />}
        title={project ? "This folder does not exist" : "This project does not exist"}
        description={project ? "Maybe it was deleted." : "Maybe it was deleted, or it is in a space that is not selected."}
        action={<Button onClick={() => void navigate(project ? projectPath(id) : "/")}>{project ? "To the project" : "To the first project"}</Button>}
      />
    );

  const typed = words.trim().toLowerCase();
  const fits = (text: string) => text.toLowerCase().includes(typed);
  // What is in a folder that is gone is at the top.
  const known = (f: string | null) => (s.folders.some((o) => o.id === f) ? f : null);
  const folders = s.folders.filter((f) => f.project === id && (typed ? fits(f.name) : known(f.parent) === (at ?? null)));
  const workflows = s.workflows.filter((w) => w.project === id && (typed ? fits(`${w.name} ${w.description}`) : known(w.folder) === (at ?? null)));
  const close = () => setDialog(undefined);
  const add = (
    <Button size="sm" onClick={() => ask({ add: { project: id, folder: at } })}>
      <Plus /> New workflow
    </Button>
  );
  return (
    <Page as="div" width="wide">
      <PageHeader
        title={folder?.name ?? project.name}
        badges={
          <Chip readOnly size="sm" icon={<Boxes />}>
            {spaces.find((x) => x.id === project.space)?.name} space
          </Chip>
        }
        actions={
          <Stack direction="row" gap="xs" align="center">
            {add}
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
                {folder ? null : (
                  <>
                    <DropdownMenuSeparator />
                    <ProjectMenuItems project={project} />
                  </>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
          </Stack>
        }
      />
      <input ref={file} type="file" accept=".json,application/json" hidden aria-label="File to import" onChange={(e) => (e.target.files?.[0] && bring.run(e.target.files[0]), (e.target.value = ""))} />
      {!typed && !folders.length && !workflows.length ? (
        <EmptyState icon={<Workflow />} title={folder ? "This folder is empty" : "No workflow yet"} description="Begin with a template, or put the first steps together yourself." />
      ) : (
        <Stack gap="lg">
          <Input type="search" aria-label="Find in this project" placeholder={`Find in ${project.name}`} startIcon={<Search />} value={words} onChange={(e) => setWords(e.target.value)} />
          {folders.length || workflows.length ? <List start={s} folders={folders} workflows={workflows} found={!!typed} onAsk={setDialog} /> : <EmptyState icon={<SearchX />} title="Nothing found" description={`No workflow or folder in ${project.name} has these words.`} />}
        </Stack>
      )}
      {dialog === "folder" ? <TextDialog title="New folder" label="Name" submit="Create" areas={["start"]} run={(name) => host.call("kinetic.folder.save", { id: newId<"Folder">(), project: project.id, parent: folder?.id ?? null, name })} onClose={close} /> : null}
      {typeof dialog === "object" && "rename" in dialog ? <TextDialog title="Rename folder" label="Name" submit="Save" start={dialog.rename.name} areas={["start"]} run={(name) => host.call("kinetic.folder.save", { ...dialog.rename, name })} onClose={close} /> : null}
      {typeof dialog === "object" && "remove" in dialog ? (
        <AskDialog title={`Delete “${dialog.remove.name}”?`} submit="Delete folder" areas={["start"]} run={() => host.call("kinetic.folder.delete", { id: dialog.remove.id })} onClose={close}>
          Only the folder is deleted. What is in it goes one level up.
        </AskDialog>
      ) : null}
    </Page>
  );
}

function FolderMenu({ folder: f, onAsk }: { folder: FolderInfo; onAsk: (dialog: Dialog) => void }) {
  const ask = useAsk();
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <IconButton label={`More about the folder ${f.name}`}>
          <Ellipsis />
        </IconButton>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem onSelect={() => ask({ add: { project: f.project, folder: f.id } })}>
          <Plus /> New workflow here
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => onAsk({ rename: f })}>
          <Pencil /> Rename
        </DropdownMenuItem>
        <DropdownMenuItem variant="destructive" onSelect={() => onAsk({ remove: f })}>
          <Trash2 /> Delete folder
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
function Name({ to, icon, name, about, warns, place }: { to: string; icon: ReactNode; name: string; about: string; warns?: boolean; /** Its folder, where not all are of the same one. */ place?: string }) {
  return (
    <Stack direction="row" gap="md" align="center">
      {icon}
      <Stack grow gap="xs">
        <Link to={to} onClick={(e) => e.stopPropagation()}>
          <Text as="span" type="body-bold">
            {name}
          </Text>
        </Link>
        <Text type={warns ? "warning" : "caption"}>{[place && `In ${place}`, about].filter(Boolean).join(" \u00b7 ")}</Text>
      </Stack>
    </Stack>
  );
}
/** Folders and workflows in one list, the folders first. */
function List({ start, folders, workflows, found, onAsk }: { start: Overview; folders: FolderInfo[]; workflows: WorkflowInfo[]; /** By a search in the whole project. */ found: boolean; onAsk: (dialog: Dialog) => void }) {
  const large = useLargeViewport();
  const navigate = useNavigate();
  const { shows } = useKinetic();
  // What is chosen in the menu must not open the row too.
  const last = (menu: ReactNode) => (
    <TableCell align="end" onClick={(e) => e.stopPropagation()}>
      {menu}
    </TableCell>
  );
  const caption = (text: string) => (
    <Text as="span" type="caption">
      {text}
    </Text>
  );
  const holds = (folder: string) => {
    const n = countIn(start, folder);
    return n ? `${n} ${n === 1 ? "workflow" : "workflows"}` : "Empty";
  };
  return (
    <Card>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Name</TableHead>
            <TableHead>State</TableHead>
            {large ? (
              <>
                <TableHead>Last run</TableHead>
                <TableHead>Next</TableHead>
              </>
            ) : null}
            <TableHead align="end">
              <span className="sr-only">More</span>
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {folders.map((f) => (
            <TableRow key={f.id} onClick={() => void navigate(projectPath(f.project, f.id))}>
              <TableCell wrap colSpan={large ? 4 : 2}>
                <Name to={projectPath(f.project, f.id)} icon={<Folder className="size-4 shrink-0" />} name={f.name} about={holds(f.id)} place={(found && folderName(start.folders, f.parent)) || undefined} />
              </TableCell>
              {last(<FolderMenu folder={f} onAsk={onAsk} />)}
            </TableRow>
          ))}
          {workflows.map((w) => (
            <TableRow key={w.id} onClick={() => void navigate(workflowPath(w.id))}>
              <TableCell wrap>
                <Name to={workflowPath(w.id)} icon={<Workflow className="size-4 shrink-0" />} name={w.name} about={w.paused ?? w.description} warns={!!w.paused} place={(found && folderName(start.folders, w.folder)) || undefined} />
              </TableCell>
              <TableCell>
                <WorkflowChip w={w} />
              </TableCell>
              {large ? (
                <>
                  <TableCell>
                    {w.last_run ? (
                      <Stack direction="row" gap="sm" align="center">
                        <RunChip state={w.last_run.state} />
                        {caption(shows.short(w.last_run.created))}
                      </Stack>
                    ) : (
                      caption("Never")
                    )}
                  </TableCell>
                  <TableCell>{caption(w.next_at ? shows.full(w.next_at) : "\u2013")}</TableCell>
                </>
              ) : null}
              {last(<WorkflowMenu w={w} />)}
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </Card>
  );
}
