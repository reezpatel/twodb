import { HostProvider, KeysHelp, messageOf, ToastProvider, useFirstKey, useKeys, useToasts, type Me, type Shortcuts, type Space } from "@twodb/app-kit";
import { Alert, AppShell, AppShellBody, AppShellHeader, AppShellMain, Button, IconButton, Page, Sidebar, Stack, Text, useLargeViewport } from "@twodb/blocks";
import { useQueryClient } from "@tanstack/react-query";
import { Archive, LayoutGrid, Menu, Plus, Workflow } from "lucide-react";
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { Navigate, Route, Routes, useLocation, useNavigate, useParams } from "react-router";
import { BoardScreen } from "./board/BoardScreen.tsx";
import { BoardsPage } from "./BoardsPage.tsx";
import type { BoardInfo } from "./api/layers.ts";
import type { Area, Host } from "./host.ts";
import { hasUnsaved } from "./lib/unsaved.ts";
import { NewBoard } from "./parts/BoardMenu.tsx";
import { LayersProvider } from "./parts/context.tsx";
import { changed, useRead } from "./parts/data.ts";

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
const LISTED = 15;

function Frame({ above, links = [], ended }: Pick<LayersProps, "above" | "links" | "ended">) {
  const large = useLargeViewport();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const { runLast } = useToasts();
  const [menu, setMenu] = useState(false);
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
  const toMenu = large ? null : (
    <IconButton label="Menu" size="lg" onClick={() => setMenu(true)}>
      <Menu />
    </IconButton>
  );
  return (
    <AppShell>
      <AppShellBody>
        <Sidebar
          title="Layers"
          variant="responsive"
          open={menu}
          onOpenChange={setMenu}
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
          footerItems={[place("/archive", "Archive", <Archive />), ...links.map((l) => ({ ...l, active: false }))]}
        />
        <AppShellMain>
          {onBoard || large ? null : (
            <AppShellHeader bordered size="lg">
              {toMenu}
              <Text as="span" variant="heading">
                Layers
              </Text>
            </AppShellHeader>
          )}
          <Routes>
            <Route index element={<BoardsPage key="boards" onNew={() => setAdding(true)} />} />
            <Route path="archive" element={<BoardsPage key="archive" archived onNew={() => setAdding(true)} />} />
            <Route path="b/:board" element={<OneBoard menu={toMenu} ended={ended} />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </AppShellMain>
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
