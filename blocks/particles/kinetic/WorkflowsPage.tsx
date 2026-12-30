import { Boxes, Copy, Download, Ellipsis, Folder as FolderIcon, FolderKanban, FolderPlus, GitCommitVertical, LayoutTemplate, Pencil, Plus, Search, SearchX, Settings2, Trash2, Upload, Workflow as Flow } from "lucide-react";
import { useState, type ReactNode } from "react";
import { Alert, Button, Card, Chip, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger, EmptyState, IconButton, Input, Page, PageHeader, Skeleton, Stack, Table, TableBody, TableCell, TableHead, TableHeader, TableRow, Text, useLargeViewport } from "../../src";
import { open } from "../particle";
import { useToast } from "../parts/toasts";
import { folders, projects, workflows } from "./mock";
import { pathOf, ProjectMenuItems, root, wayTo } from "./Shell";
import { RunChip, WorkflowChip } from "./show";
import type { Folder, ScreenProps, Workflow } from "./types";

/** Everything that can be done with a workflow as a whole. */
export function WorkflowMenu({ name, large = false, editor = false, id, go }: { /** Without it, the one that is open. */ id?: string; name: string; large?: boolean; /** With what only the editor has. */ editor?: boolean; go: ScreenProps["go"] }) {
  const toast = useToast();
  const of = id ? { item: id } : {};
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <IconButton label={`More about ${name}`} size={large ? "lg" : "md"}>
          <Ellipsis />
        </IconButton>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {editor ? (
          <>
            <DropdownMenuItem onSelect={() => go({ dialog: "versions" })}>
              <GitCommitVertical /> Versions
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => go({ dialog: "rules" })}>
              <Settings2 /> Settings
            </DropdownMenuItem>
            <DropdownMenuSeparator />
          </>
        ) : null}
        <DropdownMenuItem onSelect={() => go({ dialog: "name", ...of })}>
          <Pencil /> Name and place
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => go({ dialog: "template", ...of })}>
          <LayoutTemplate /> Save as template
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => toast("This is a mock, nothing was copied.")}>
          <Copy /> Copy
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => toast("This is a mock, there is no file.")}>
          <Download /> Export
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem variant="destructive" onSelect={() => go({ dialog: "delete", ...of })}>
          <Trash2 /> Delete
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function FolderMenu({ folder: f, go }: { folder: Folder } & Pick<ScreenProps, "go">) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <IconButton label={`More about the folder ${f.name}`}>
          <Ellipsis />
        </IconButton>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem onSelect={() => go({ dialog: "new", item: f.id })}>
          <Plus /> New workflow here
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => go({ dialog: "rename-folder", item: f.id })}>
          <Pencil /> Rename
        </DropdownMenuItem>
        <DropdownMenuItem variant="destructive" onSelect={() => go({ dialog: "delete-folder", item: f.id })}>
          <Trash2 /> Delete folder
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
/** Also what is in folders inside of it. */
const countIn = (folder: string): number => workflows.filter((w) => w.folder === folder).length + folders.filter((f) => f.parent === folder).reduce((n, f) => n + countIn(f.id), 0);
const inside = (folder: string) => {
  const n = countIn(folder);
  return n ? `${n} ${n === 1 ? "workflow" : "workflows"}` : "Empty";
};

function Name({ href, icon, name, about, warns, place }: { href: string; icon: ReactNode; name: string; about: string; warns?: boolean; /** Its folder, where not all are of the same one. */ place?: string }) {
  return (
    <Stack direction="row" gap="md" align="center">
      {icon}
      <Stack grow gap="xs">
        <a href={`#${href}`} onClick={(e) => e.stopPropagation()}>
          <Text as="span" type="body-bold">
            {name}
          </Text>
        </a>
        <Text type={warns ? "warning" : "caption"}>{place ? `In ${place} · ${about}` : about}</Text>
      </Stack>
    </Stack>
  );
}
/** Folders and workflows in one list, the folders first. */
function List({ folders: some, workflows: all, found = false, go }: { folders: Folder[]; workflows: Workflow[]; /** By a search in the whole project. */ found?: boolean } & Pick<ScreenProps, "go">) {
  const large = useLargeViewport();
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
          {some.map((f) => (
            <TableRow key={f.id} onClick={() => open(pathOf(f.project, f.id))}>
              <TableCell wrap colSpan={large ? 4 : 2}>
                <Name href={pathOf(f.project, f.id)} icon={<FolderIcon className="size-4 shrink-0" />} name={f.name} about={inside(f.id)} />
              </TableCell>
              {last(<FolderMenu folder={f} go={go} />)}
            </TableRow>
          ))}
          {all.map((w) => (
            <TableRow key={w.id} onClick={() => open(`${root}/w/${w.id}`)}>
              <TableCell wrap>
                <Name href={`${root}/w/${w.id}`} icon={<Flow className="size-4 shrink-0" />} name={w.name} about={w.why ?? w.description} warns={!!w.why} place={found && w.folder ? wayTo(w.project, w.folder).slice(1).map((c) => c.label).join(" / ") : undefined} />
              </TableCell>
              <TableCell>
                <WorkflowChip is={w.is} />
              </TableCell>
              {large ? (
                <>
                  <TableCell>
                    {w.last ? (
                      <Stack direction="row" gap="sm" align="center">
                        <RunChip state={w.last.state} />
                        {caption(w.last.when)}
                      </Stack>
                    ) : (
                      caption("Never")
                    )}
                  </TableCell>
                  <TableCell>{caption(w.next ?? "–")}</TableCell>
                </>
              ) : null}
              {last(<WorkflowMenu id={w.id} name={w.name} go={go} />)}
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </Card>
  );
}

/** What is in a project, or in one of its folders. */
export function WorkflowsPage({ project: id, folder: at, state, go }: ScreenProps & { project: string; folder?: string }) {
  const [words, setWords] = useState(state === "nothing" ? "invoices" : state === "found" ? "ro" : "");
  const toast = useToast();
  const project = projects.find((p) => p.id === id);
  const folder = folders.find((f) => f.id === at && f.project === id);
  if (state === "no-projects")
    return <EmptyState size="fill" icon={<FolderKanban />} title="No project yet" description="A project holds workflows that belong together, and shares them with one space." action={<Button onClick={() => go({ dialog: "new-project" })}>New project</Button>} />;
  if (!project || (at && !folder) || state === "missing")
    return <EmptyState size="fill" icon={<SearchX />} title={at && project ? "This folder does not exist" : "This project does not exist"} description="Maybe it was deleted, or it belongs to a space that you are not in." action={<Button onClick={() => open(root)}>To the first project</Button>} />;

  const typed = words.trim().toLowerCase();
  const fits = (text: string) => text.toLowerCase().includes(typed);
  const some = folders.filter((f) => f.project === id && (typed ? fits(f.name) : f.parent === at));
  const all = workflows.filter((w) => w.project === id && (typed ? fits(`${w.name} ${w.description}`) : w.folder === at));
  const add = (
    <Button size="sm" onClick={() => go({ dialog: "new" })}>
      <Plus /> New workflow
    </Button>
  );
  return (
    <Page as="div" width="wide">
      <PageHeader
        title={folder?.name ?? project.name}
        badges={
          <Chip readOnly size="sm" icon={<Boxes />}>
            {project.space} space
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
                <DropdownMenuItem onSelect={() => go({ dialog: "folder" })}>
                  <FolderPlus /> New folder
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => toast("This is a mock, it reads no files.")}>
                  <Upload /> Import a file
                </DropdownMenuItem>
                {folder ? null : (
                  <>
                    <DropdownMenuSeparator />
                    <ProjectMenuItems project={id} go={go} />
                  </>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
          </Stack>
        }
      />
      {state === "error" ? (
        <Alert tone="danger" icon action={{ label: "Try again", onClick: () => go({ state: null }) }}>
          The connection was lost.
        </Alert>
      ) : state === "loading" ? (
        <Stack gap="lg" role="status" aria-label="Loading">
          <Skeleton className="h-8" />
          <Skeleton className="h-80" />
        </Stack>
      ) : !typed && !some.length && !all.length ? (
        <EmptyState icon={<Flow />} title={folder ? "This folder is empty" : "No workflow yet"} description="Begin with a template, or put the first steps together yourself." action={add} />
      ) : (
        <Stack gap="lg">
          <Input type="search" aria-label="Find in this project" placeholder={`Find in ${project.name}`} startIcon={<Search />} value={words} onChange={(e) => setWords(e.target.value)} />
          {some.length || all.length ? <List folders={some} workflows={all} found={!!typed} go={go} /> : <EmptyState icon={<Search />} title="Nothing found" description="Search with fewer words, or in another project." />}
        </Stack>
      )}
    </Page>
  );
}
