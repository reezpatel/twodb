import { HostProvider, KeysHelp, messageOf, ToastProvider, useFirstKey, useKeys, useToasts, type Me, type Shortcuts, type Space } from "@twodb/app-kit";
import { Alert, AppShell, AppShellBody, AppShellContent, AppShellHeader, AppShellMain, Breadcrumb, Button, IconButton, Page, Sidebar, Stack, Text, useLargeViewport } from "@twodb/blocks";
import { useQueryClient } from "@tanstack/react-query";
import { Archive, LayoutGrid, PanelLeft, Plus, Settings, Workflow } from "lucide-react";
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { Navigate, Route, Routes, useLocation, useNavigate, useParams } from "react-router";
import { BoardScreen } from "./board/BoardScreen.tsx";
import { BoardsPage } from "./BoardsPage.tsx";
import { SettingsPage } from "./SettingsPage.tsx";
import type { BoardInfo } from "./api/layers.ts";
import type { Area, Host } from "./host.ts";
import { hasUnsaved } from "./lib/unsaved.ts";
import { NewBoard } from "./parts/BoardMenu.tsx";
import { LayersProvider } from "./parts/context.tsx";
import { changed, useHost, useRead } from "./parts/data.ts";

export interface LayersProps {
  /** Must stay the same object while the workspace and the spaces are the same. */
  host: Host;
  me: Me;
  allSpaces: Space[];
  /** Above the menu: choosing the workspace and the spaces. */
  above?: ReactNode;
  /** At the end of the menu, such as the way back to the hub. */
  links?: { id: string; label: string; icon: ReactNode; onSelect: () => void }[];
  /** Every error that is not only about the network: the session may be over. */
  ended?: (e: unknown) => void;
}
/** All of Layers. It needs a router and a `QueryClientProvider` around it. */
export function Layers({ host, ...rest }: LayersProps) {
  return (
    <HostProvider host={host}>
      <ToastProvider>
        <Begin {...rest} host={host} />
      </ToastProvider>
    </HostProvider>
  );
}
function Begin({ host, me, allSpaces, ...rest }: LayersProps) {
  const people = useRead("people", "kernel.members", {});
  const client = useQueryClient();
  useEffect(() => host.onChange((areas: Area[]) => void changed(client, ...areas)), [host, client]);
  if (!people.data)
    return (
      <Page width="narrow">
        {people.error ? (
          <Stack gap="md">
            <Alert tone="danger" icon action={{ label: "Try again", onClick: () => void people.refetch() }}>
              {messageOf(people.error)}
            </Alert>
            {rest.above}
          </Stack>
        ) : (
          <Text variant="muted">Loading…</Text>
        )}
      </Page>
    );
  return (
    <LayersProvider me={me} spaces={allSpaces} people={people.data}>
      <Frame {...rest} />
    </LayersProvider>
  );
}

const SHORTCUTS: Shortcuts = [
  ["Anywhere", [["c", "New board"], ["g b", "Boards"], ["z", "Undo what the last message is about"], ["?", "These keys"]]],
  ["On a board", [["\u2191 \u2193 \u2190 \u2192", "Move the view"], ["+ -", "Larger, smaller"], ["0", "Show all"], ["Tab", "From diagram to diagram"], ["\u2191 \u2193 \u2190 \u2192", "On the title of a diagram: move it"], ["Esc", "Choose nothing"]]],
];
/** In the menu; the others are on the page with all boards. */
const LISTED = 5;

function Frame({ above, links = [], ended }: Pick<LayersProps, "above" | "links" | "ended">) {
  const host = useHost();
  const large = useLargeViewport();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const { runLast } = useToasts();
  // Two of them, so that a narrow window does not forget what was chosen in a wide one.
  const [docked, setDocked] = useState(true);
  const [floating, setMenu] = useState(false);
  const menu = large ? docked : floating;
  const [help, setHelp] = useState(false);
  const [adding, setAdding] = useState(false);
  const boards = useRead("start", "layers.board.list", { archived: false, words: null });
  useEffect(() => {
    const leave = (e: BeforeUnloadEvent) => void (hasUnsaved() && e.preventDefault());
    window.addEventListener("beforeunload", leave);
    return () => window.removeEventListener("beforeunload", leave);
  }, []);
  const go = useCallback((path: string) => (setMenu(false), void navigate(path)), [navigate]);
  const onBoard = pathname.startsWith("/b/");
  useEffect(() => {
    if (!onBoard) document.title = "Layers";
  }, [onBoard]);
  useKeys({ c: () => setAdding(true), "g b": () => go("/"), z: runLast, "?": () => setHelp(true) });
  useFirstKey();

  const place = (path: string, label: string, icon: ReactNode) => ({ id: path, label, icon, active: pathname === path, onSelect: () => go(path) });
  const toMenu = (
    <IconButton label={menu ? "Hide menu" : "Show menu"} aria-expanded={menu} size={large ? "md" : "lg"} onClick={() => (large ? setDocked(!docked) : setMenu(!floating))}>
      <PanelLeft />
    </IconButton>
  );
  /** A page without a panel of its own at the right. */
  const page = (title: string, children: ReactNode) => (
    <AppShellMain>
      <AppShellHeader bordered size="lg">
        {toMenu}
        <Breadcrumb items={[{ label: "Layers", href: host.addressOf(""), onOpen: () => go("/") }, { label: title }]} />
      </AppShellHeader>
      <AppShellContent>{children}</AppShellContent>
    </AppShellMain>
  );
  return (
    <AppShell>
      <AppShellBody>
        <Sidebar
          title="Layers"
          mode={large ? "push" : "overlay"}
          open={menu}
          onOpenChange={large ? setDocked : setMenu}
          resizable={false}
          defaultWidth={232}
          toolbar={
            <Stack gap="sm">
              {above}
              <Button width="full" onClick={() => (setMenu(false), setAdding(true))}>
                <Plus /> New board
              </Button>
            </Stack>
          }
          items={[place("/", "All boards", <LayoutGrid />)]}
          sections={boards.data?.length ? [{ id: "recent", label: "Changed last", items: boards.data.slice(0, LISTED).map((b) => ({ ...place(`/b/${b.id}`, b.name, <Workflow />), badge: b.open_comments || undefined })) }] : []}
          footerItems={[place("/archive", "Archive", <Archive />), place("/settings", "Settings", <Settings />), ...links.map((l) => ({ ...l, active: false }))]}
        />
        <Routes>
          <Route index element={page("Boards", <BoardsPage key="boards" onNew={() => setAdding(true)} />)} />
          <Route path="archive" element={page("Archive", <BoardsPage key="archive" archived onNew={() => setAdding(true)} />)} />
          <Route path="settings" element={page("Settings", <SettingsPage />)} />
          <Route path="b/:board" element={<OneBoard menu={toMenu} ended={ended} />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </AppShellBody>
      {adding ? <NewBoard onClose={() => setAdding(false)} /> : null}
      {help ? <KeysHelp shortcuts={SHORTCUTS} onClose={() => setHelp(false)} /> : null}
    </AppShell>
  );
}
function OneBoard(props: { menu: ReactNode; ended?: (e: unknown) => void }) {
  const id = useParams()["board"]!.toUpperCase();
  return /^[0-9A-Z]{26}$/.test(id) ? <BoardScreen key={id} id={id as BoardInfo["id"]} {...props} /> : <Navigate to="/" replace />;
}
