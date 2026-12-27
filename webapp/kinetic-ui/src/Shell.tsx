import { HostProvider, KeysHelp, messageOf, ToastProvider, useFirstKey, useKeys, useToasts, type Me, type Shortcuts, type Space } from "@twodb/app-kit";
import { Alert, AppShell, AppShellBody, AppShellHeader, AppShellMain, Button, IconButton, Page, Sidebar, Stack, Text, useLargeViewport } from "@twodb/blocks";
import { useQueryClient } from "@tanstack/react-query";
import { CircleCheckBig, History, KeyRound, Menu, Plus, Workflow } from "lucide-react";
import { lazy, Suspense, useCallback, useEffect, useState, type ReactNode } from "react";
import { Navigate, Route, Routes, useLocation, useNavigate, useParams } from "react-router";
import type { Area, Host } from "./host.ts";
import { hasUnsaved } from "./lib/unsaved.ts";
import { ApprovalsPage } from "./pages/ApprovalsPage.tsx";
import { CredentialsPage } from "./pages/CredentialsPage.tsx";
import { RunsPage } from "./pages/RunsPage.tsx";
import { WorkflowsPage } from "./pages/WorkflowsPage.tsx";
import { KineticProvider } from "./parts/context.tsx";
import { changed, useRead } from "./parts/data.ts";
import { useFreshLists } from "./parts/live.ts";
import { NewWorkflow } from "./parts/NewWorkflow.tsx";

// The canvas is large, and not needed for approvals on a phone.
const Editor = lazy(() => import("./editor/EditorScreen.tsx"));
const RunScreen = lazy(() => import("./run/RunScreen.tsx"));

export interface KineticProps {
  /** Must stay the same object while the workspace and the spaces are the same. */
  host: Host;
  me: Me;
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
function Begin({ host, me, allSpaces, ...rest }: KineticProps) {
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
          <Text variant="muted">Loading…</Text>
        )}
      </Page>
    );
  return (
    <KineticProvider me={me} spaces={allSpaces} people={people.data} catalog={catalog.data}>
      <Frame {...rest} host={host} />
    </KineticProvider>
  );
}

const SHORTCUTS: Shortcuts = [
  ["Anywhere", [["c", "New workflow"], ["g w", "Workflows"], ["g r", "Runs"], ["g a", "Approvals"], ["?", "These keys"]]],
  ["In the editor", [["a", "Add a step"], ["Ctrl Z", "Undo"], ["Ctrl Shift Z", "Do it again"], ["Ctrl Enter", "Run the draft"], ["Ctrl C", "Copy the selected steps"], ["Ctrl V", "Paste them, also in another workflow"], ["Del", "Delete the selected step"], ["Esc", "Close the settings"]]],
];

function Frame({ host, above, links = [] }: Omit<KineticProps, "me" | "allSpaces">) {
  const large = useLargeViewport();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const { runLast } = useToasts();
  const [menu, setMenu] = useState(false);
  const [help, setHelp] = useState(false);
  const [adding, setAdding] = useState(false);
  const start = useRead("start", "kinetic.start", {});
  const open = useRead("approvals", "kinetic.approval.list", { open: true, before: null });
  useFreshLists();
  useEffect(() => {
    const leave = (e: BeforeUnloadEvent) => void (hasUnsaved() && e.preventDefault());
    window.addEventListener("beforeunload", leave);
    return () => window.removeEventListener("beforeunload", leave);
  }, []);
  const go = useCallback((path: string) => (setMenu(false), void navigate(path)), [navigate]);
  useEffect(() => host.onOpen?.(go), [host, go]);
  // Tells the server the address of this browser again, which may be a new one.
  useEffect(() => void host.push?.state().catch(() => {}), [host]);
  const full = /^\/(w|runs)\/./.test(pathname);
  useEffect(() => {
    if (!full) document.title = "Kinetic";
  }, [full]);
  useKeys({ c: () => setAdding(true), "g w": () => go("/"), "g r": () => go("/runs"), "g a": () => go("/approvals"), z: runLast, "?": () => setHelp(true) });
  useFirstKey();

  const place = (path: string, label: string, icon: ReactNode, badge?: number) => ({ id: path, label, icon, badge: badge || undefined, active: path === "/" ? pathname === "/" || pathname.startsWith("/w/") : pathname.startsWith(path), onSelect: () => go(path) });
  const toMenu = large ? null : (
    <IconButton label="Menu" size="lg" onClick={() => setMenu(true)}>
      <Menu />
    </IconButton>
  );
  return (
    <AppShell>
      <AppShellBody>
        <Sidebar
          title="Kinetic"
          variant="responsive"
          open={menu}
          onOpenChange={setMenu}
          resizable={false}
          defaultWidth={232}
          toolbar={
            <Stack gap="sm">
              {above}
              <Button width="full" onClick={() => (setMenu(false), setAdding(true))}>
                <Plus /> New workflow
              </Button>
            </Stack>
          }
          items={[place("/", "Workflows", <Workflow />), place("/runs", "Runs", <History />), place("/approvals", "Approvals", <CircleCheckBig />, open.data?.length), place("/credentials", "Credentials", <KeyRound />)]}
          footerItems={links.map((l) => ({ ...l, active: false }))}
        />
        <AppShellMain>
          {full || large ? null : (
            <AppShellHeader bordered size="lg">
              {toMenu}
              <Text as="span" variant="heading">
                Kinetic
              </Text>
            </AppShellHeader>
          )}
          <Suspense
            fallback={
              <Page>
                <Text variant="muted">Loading…</Text>
              </Page>
            }
          >
            <Routes>
              <Route index element={<WorkflowsPage start={start} onNew={() => setAdding(true)} />} />
              <Route path="w/:id" element={<OfId>{(id) => <Editor key={id} id={id as never} menu={toMenu} />}</OfId>} />
              <Route path="runs" element={<RunsPage start={start} />} />
              <Route path="runs/:id" element={<OfId>{(id) => <RunScreen key={id} id={id as never} menu={toMenu} />}</OfId>} />
              <Route path="approvals" element={<ApprovalsPage />} />
              <Route path="approvals/:id" element={<ApprovalsPage />} />
              <Route path="credentials" element={<CredentialsPage start={start} />} />
              <Route path="*" element={<Navigate to="/" replace />} />
            </Routes>
          </Suspense>
        </AppShellMain>
      </AppShellBody>
      {adding ? <NewWorkflow start={start.data} onClose={() => setAdding(false)} /> : null}
      {help ? <KeysHelp shortcuts={SHORTCUTS} onClose={() => setHelp(false)} /> : null}
    </AppShell>
  );
}
function OfId({ children }: { children: (id: string) => ReactNode }) {
  const id = useParams()["id"]!.toUpperCase();
  return /^[0-9A-Z]{26}$/.test(id) ? children(id) : <Navigate to="/" replace />;
}
