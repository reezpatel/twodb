import { HostProvider, KeysHelp, messageOf, ToastProvider, useFirstKey, useKeys, useToasts, type Me, type Shortcuts, type Space } from "@twodb/app-kit";
import { Alert, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger, IconButton, Page, SidebarShell, Stack, Text, useLargeViewport, type BreadcrumbItem } from "@twodb/blocks";
import { useQueryClient } from "@tanstack/react-query";
import { CircleCheckBig, Ellipsis, FolderKanban, History, KeyRound, Plus, Workflow } from "lucide-react";
import { lazy, Suspense, useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { Navigate, Route, Routes, useHref, useLocation, useNavigate, useParams } from "react-router";
import type { Overview, ProjectInfo } from "./api/kinetic.ts";
import type { Area, Host } from "./host.ts";
import { foldersTo, projectPath } from "./lib/projects.ts";
import { hasUnsaved } from "./lib/unsaved.ts";
import { ApprovalsPage } from "./pages/ApprovalsPage.tsx";
import { CredentialsPage } from "./pages/CredentialsPage.tsx";
import { FirstProject, ProjectPage } from "./pages/ProjectPage.tsx";
import { FindRun, RunsPage } from "./pages/RunsPage.tsx";
import { ChromeContext, useAsk, type FrameDialog } from "./parts/chrome.tsx";
import { KineticProvider } from "./parts/context.tsx";
import { changed, useRead } from "./parts/data.ts";
import { useFreshLists } from "./parts/live.ts";
import { NewWorkflow } from "./parts/NewWorkflow.tsx";
import { DeleteProject, ProjectDialog, ProjectMenuItems } from "./parts/projects.tsx";

// The canvas is large, and not needed for approvals on a phone.
const Editor = lazy(() => import("./editor/EditorScreen.tsx"));
const RunScreen = lazy(() => import("./run/RunScreen.tsx"));

export interface KineticProps {
  /** Must stay the same object while the workspace and the spaces are the same. */
  host: Host;
  me: Me;
  /** Those that are selected. */
  spaces: Space[];
  allSpaces: Space[];
  /** Above the menu: choosing the workspace and the spaces. */
  above?: ReactNode;
  /** At the end of the menu, such as the way back to the hub. */
  links?: { id: string; label: string; icon: ReactNode; onSelect: () => void }[];
}
/** All of Kinetic. It needs a router and a `QueryClientProvider` around it. */
export function Kinetic({ host, ...rest }: KineticProps) {
  return (
    <HostProvider host={host}>
      <ToastProvider>
        <Begin {...rest} host={host} />
      </ToastProvider>
    </HostProvider>
  );
}
function Begin({ host, me, spaces, allSpaces, ...rest }: KineticProps) {
  const people = useRead("people", "kernel.members", {});
  const catalog = useRead("catalog", "kinetic.catalog", {});
  const client = useQueryClient();
  useEffect(() => host.onChange((areas: Area[]) => void changed(client, ...areas)), [host, client]);
  const failed = people.error ?? catalog.error;
  if (!people.data || !catalog.data)
    return (
      <Page width="narrow">
        {failed ? (
          <Stack gap="md">
            <Alert tone="danger" icon action={{ label: "Try again", onClick: () => (void people.refetch(), void catalog.refetch()) }}>
              {messageOf(failed)}
            </Alert>
            {rest.above}
          </Stack>
        ) : (
          <Text type="body-muted">Loading…</Text>
        )}
      </Page>
    );
  return (
    <KineticProvider me={me} spaces={allSpaces} selected={spaces} people={people.data} catalog={catalog.data}>
      <Frame {...rest} host={host} />
    </KineticProvider>
  );
}

const SHORTCUTS: Shortcuts = [
  ["Anywhere", [["c", "New workflow"], ["g p", "Projects"], ["g r", "Runs"], ["g a", "Approvals"], ["?", "These keys"]]],
  ["In the editor", [["a", "Add a step"], ["Ctrl Z", "Undo"], ["Ctrl Shift Z", "Do it again"], ["Ctrl Enter", "Run the draft"], ["Ctrl C", "Copy the selected steps"], ["Ctrl V", "Paste them, also in another workflow"], ["Del", "Delete the selected step"], ["Esc", "Close the settings"]]],
];
const PAGES: Record<string, string> = { runs: "Runs", approvals: "Approvals", credentials: "Credentials" };
/** It takes part in the layout of what is around it, as if it were not there. */
const NO_BOX = { display: "contents" };

/** Which project, folder and workflow the address is about. */
function placeOf(pathname: string, start: Overview | undefined) {
  const [, page = "", id = "", part, inside] = pathname.split("/");
  const workflow = page === "w" ? id.toUpperCase() : undefined;
  const info = start?.workflows.find((w) => w.id === workflow);
  const folder = page === "p" ? (part === "f" ? inside?.toUpperCase() : undefined) : info?.folder;
  return { page, workflow, info, folder, project: start?.projects.find((p) => p.id === (page === "p" ? id.toUpperCase() : info?.project)) };
}

function Frame({ host, above, links = [] }: Pick<KineticProps, "host" | "above" | "links">) {
  const large = useLargeViewport();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const base = useHref("/").replace(/\/$/, "");
  const { runLast } = useToasts();
  const [help, setHelp] = useState(false);
  const [dialog, setDialog] = useState<FrameDialog>();
  const [name, setName] = useState<string>();
  const [actions, setActions] = useState<HTMLElement | null>(null);
  const [aside, setAside] = useState<HTMLElement | null>(null);
  const start = useRead("start", "kinetic.start", {});
  useFreshLists();
  useEffect(() => {
    const leave = (e: BeforeUnloadEvent) => void (hasUnsaved() && e.preventDefault());
    window.addEventListener("beforeunload", leave);
    return () => window.removeEventListener("beforeunload", leave);
  }, []);
  const go = useCallback((path: string) => void navigate(path), [navigate]);
  useEffect(() => host.onOpen?.(go), [host, go]);
  // Tells the server the address of this browser again, which may be a new one.
  useEffect(() => void host.push?.state().catch(() => {}), [host]);

  const { page, workflow, info, folder, project } = placeOf(pathname, start.data);
  useEffect(() => setName(undefined), [workflow]);
  const here = { project: project?.id, folder };
  const add = () => setDialog(start.data?.projects.length ? { add: here } : "new project");
  useKeys({ c: () => (start.data ? add() : false), "g p": () => go("/"), "g r": () => go("/runs"), "g a": () => go("/approvals"), z: runLast, "?": () => setHelp(true) });
  useFirstKey();

  const link = (label: string, path: string): BreadcrumbItem => ({ label, href: base + path, onOpen: () => go(path) });
  const way: BreadcrumbItem[] = PAGES[page]
    ? [{ label: PAGES[page] }]
    : [...(project ? [link(project.name, projectPath(project.id)), ...foldersTo(start.data!.folders, folder).map((f) => link(f.name, projectPath(project.id, f.id)))] : []), ...(workflow ? [{ label: info?.name ?? name ?? "Workflow" }] : project ? [] : [{ label: "Projects" }])];
  const title = String(way.at(-1)!.label);
  useEffect(() => void (document.title = `${title} \u00b7 Kinetic`), [title]);

  const chrome = useMemo(() => ({ actions, aside, setName, ask: setDialog }), [actions, aside]);
  const close = () => setDialog(undefined);
  return (
    <ChromeContext value={chrome}>
      <SidebarShell
        sidebar={{
          title: "Kinetic",
          resizable: false,
          defaultWidth: 248,
          toolbar: above,
          sections: [
            {
              id: "all",
              items: [
                { id: "/runs", label: "Runs", icon: <History /> },
                { id: "/approvals", label: "Approvals", icon: <CircleCheckBig />, badge: start.data?.approvals || undefined },
                { id: "/credentials", label: "Credentials", icon: <KeyRound /> },
              ],
            },
            {
              id: "projects",
              label: "Projects",
              actions: [{ label: "New project", icon: <Plus />, onClick: () => setDialog("new project") }],
              actionsPinned: true,
              empty: start.data ? <Text type="caption">No project yet</Text> : undefined,
              items: (start.data?.projects ?? []).map((p) => ({ id: projectPath(p.id), label: p.name, icon: <FolderKanban />, actions: <ProjectMenu project={p} /> })),
            },
          ],
          footerItems: links.map((l) => ({ id: `link:${l.id}`, label: l.label, icon: l.icon })),
          activeId: PAGES[page] ? `/${page}` : project ? projectPath(project.id) : null,
          onSelect: (item) => (item.id.startsWith("link:") ? links.find((l) => `link:${l.id}` === item.id)?.onSelect() : go(item.id)),
        }}
        // Beside the buttons of a workflow, a phone has only room for its name.
        way={large || !workflow ? way : way.slice(-1)}
        actions={<div ref={setActions} style={NO_BOX} />}
        aside={<div ref={setAside} style={NO_BOX} />}
      >
        <Suspense
          fallback={
            <Page as="div">
              <Text type="body-muted">Loading…</Text>
            </Page>
          }
        >
          <Routes>
            <Route index element={<FirstProject start={start} />} />
            <Route path="p/:id" element={<OfId>{(id) => <ProjectPage key={id} start={start} project={id} />}</OfId>} />
            <Route path="p/:id/f/:inside" element={<OfId>{(id, inside) => <ProjectPage key={inside} start={start} project={id} folder={inside} />}</OfId>} />
            <Route path="w/:id" element={<OfId>{(id) => <Editor key={id} id={id} />}</OfId>} />
            <Route path="w/:id/runs/:inside?" element={<OfId>{(id, inside) => <RunScreen key={id} workflow={id} run={inside} />}</OfId>} />
            <Route path="runs" element={<RunsPage start={start} />} />
            {/* What notices and other runs link to, where only the run is known. */}
            <Route path="runs/:id" element={<OfId>{(id) => <FindRun id={id} />}</OfId>} />
            <Route path="approvals" element={<ApprovalsPage />} />
            <Route path="approvals/:id" element={<ApprovalsPage />} />
            <Route path="credentials" element={<CredentialsPage start={start} />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </Suspense>
      </SidebarShell>
      {typeof dialog === "object" && "add" in dialog && start.data?.projects.length ? <NewWorkflow start={start.data} {...dialog.add} onClose={close} /> : null}
      {dialog === "new project" ? <ProjectDialog onDone={(id) => go(projectPath(id))} onClose={close} /> : null}
      {typeof dialog === "object" && "change" in dialog ? <ProjectDialog project={dialog.change} onClose={close} /> : null}
      {typeof dialog === "object" && "remove" in dialog ? <DeleteProject project={dialog.remove} leave={dialog.remove.id === project?.id ? () => go("/") : undefined} onClose={close} /> : null}
      {help ? <KeysHelp shortcuts={SHORTCUTS} onClose={() => setHelp(false)} /> : null}
    </ChromeContext>
  );
}
function ProjectMenu({ project: p }: { project: ProjectInfo }) {
  const ask = useAsk();
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <IconButton size="sm" label={`More about the project ${p.name}`}>
          <Ellipsis />
        </IconButton>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem onSelect={() => ask({ add: { project: p.id } })}>
          <Workflow /> New workflow here
        </DropdownMenuItem>
        <ProjectMenuItems project={p} />
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
const good = (id: string | undefined) => (id && /^[0-9A-Z]{26}$/i.test(id) ? id.toUpperCase() : undefined);
function OfId({ children }: { children: (id: string, inside?: string) => ReactNode }) {
  const { id, inside } = useParams();
  return good(id) && (!inside || good(inside)) ? children(good(id)!, good(inside)) : <Navigate to="/" replace />;
}
