import { CircleCheckBig, Ellipsis, FolderKanban, History, KeyRound, Pencil, Plus, Trash2, Workflow } from "lucide-react";
import type { ReactNode } from "react";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger, IconButton, SidebarShell, Stack, Tabs, Text, useLargeViewport, type BreadcrumbItem } from "../../src";
import { open } from "../particle";
import { approvals, folders, projects, runs } from "./mock";
import type { Folder, Project, ScreenProps } from "./types";

export const root = "/kinetic";
export const pathOf = (project: string, folder?: string) => `${root}/p/${project}${folder ? `/f/${folder}` : ""}`;

/** A run is always shown in its workflow. */
export const runPath = (run: string) => `${root}/w/${runs.find((r) => r.id === run)?.workflow}/runs/${run}`;

/** From the project down to this folder. */
export function wayTo(project: string, folder?: string): BreadcrumbItem[] {
  const above: Folder[] = [];
  for (let at = folders.find((f) => f.id === folder); at; at = folders.find((f) => f.id === at?.parent)) above.unshift(at);
  return [{ label: projects.find((p) => p.id === project)?.name ?? "Not found", href: `#${pathOf(project)}` }, ...above.map((f) => ({ label: f.name, href: `#${pathOf(project, f.id)}` }))];
}

export const ProjectMenuItems = ({ project, go }: { project: string } & Pick<ScreenProps, "go">) => (
  <>
    <DropdownMenuItem onSelect={() => go({ dialog: "project", item: project })}>
      <Pencil /> Name and space
    </DropdownMenuItem>
    <DropdownMenuItem variant="destructive" onSelect={() => go({ dialog: "delete-project", item: project })}>
      <Trash2 /> Delete project
    </DropdownMenuItem>
  </>
);
const ProjectMenu = ({ project: p, go }: { project: Project } & Pick<ScreenProps, "go">) => (
  <DropdownMenu>
    <DropdownMenuTrigger asChild>
      <IconButton size="sm" label={`More about the project ${p.name}`}>
        <Ellipsis />
      </IconButton>
    </DropdownMenuTrigger>
    <DropdownMenuContent align="end">
      <DropdownMenuItem onSelect={() => open(`${pathOf(p.id)}?dialog=new`)}>
        <Workflow /> New workflow here
      </DropdownMenuItem>
      <ProjectMenuItems project={p.id} go={go} />
    </DropdownMenuContent>
  </DropdownMenu>
);

export function Shell({ active, way, actions, aside, none = false, go, children }: { active: string; way: BreadcrumbItem[]; actions?: ReactNode; aside?: ReactNode; /** There is no project yet. */ none?: boolean; children: ReactNode } & Pick<ScreenProps, "go">) {
  const large = useLargeViewport();
  return (
    <SidebarShell
      sidebar={{
        title: "Kinetic",
        resizable: false,
        defaultWidth: 248,
        sections: [
          {
            id: "all",
            items: [
              { id: `${root}/runs`, label: "Runs", icon: <History /> },
              { id: `${root}/approvals`, label: "Approvals", icon: <CircleCheckBig />, badge: approvals.length },
              { id: `${root}/credentials`, label: "Credentials", icon: <KeyRound /> },
            ],
          },
          {
            id: "projects",
            label: "Projects",
            actions: [{ label: "New project", icon: <Plus />, onClick: () => go({ dialog: "new-project" }) }],
            actionsPinned: true,
            empty: <Text type="caption">No project yet</Text>,
            items: none ? [] : projects.map((p) => ({ id: pathOf(p.id), label: p.name, icon: <FolderKanban />, actions: <ProjectMenu project={p} go={go} /> })),
          },
        ],
        activeId: active,
        onSelect: (item) => open(item.id),
      }}
      // Beside the buttons of the editor or a run, a phone has only room for the name.
      way={large || !actions ? way : way.slice(-1)}
      actions={actions}
      aside={aside}
    >
      {children}
    </SidebarShell>
  );
}

/** Below the header of a workflow: its two sides, and a word about what is shown. */
export function WorkflowBar({ workflow, active, children }: { workflow: string; active: "editor" | "runs"; children?: ReactNode }) {
  const path = `${root}/w/${workflow}`;
  return (
    <Stack direction="row" gap="md" align="center" inset="bar" divider="bottom">
      {/* The tabs are as wide as their place, which here is only what they need. */}
      <div className="shrink-0">
        <Tabs variant="segment" label="This workflow" value={active} onValueChange={(to) => open(to === "runs" ? `${path}/runs` : path)} items={[{ value: "editor", label: "Editor" }, { value: "runs", label: "Runs" }]} />
      </div>
      <Stack direction="row" gap="sm" align="center" justify="end" grow>
        {children}
      </Stack>
    </Stack>
  );
}
