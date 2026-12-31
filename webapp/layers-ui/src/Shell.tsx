import { HostProvider, KeysHelp, messageOf, useFirstKey, useKeys, useToasts, type Me, type Shortcuts, type Space } from "@twodb/app-kit";
import { Alert, Page, SidebarShell, Text, useLargeViewport, type BreadcrumbItem } from "@twodb/blocks";
import { useQueryClient } from "@tanstack/react-query";
import { Archive, LayoutGrid, Plus, Settings, Workflow } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { Navigate, Route, Routes, useLocation, useParams } from "react-router";
import { BoardScreen } from "./board/BoardScreen.tsx";
import { BoardsPage } from "./BoardsPage.tsx";
import { SettingsPage } from "./SettingsPage.tsx";
import type { BoardInfo } from "./api/layers.ts";
import type { Area, Host } from "./host.ts";
import { hasUnsaved } from "./lib/unsaved.ts";
import { NewBoard } from "./parts/BoardMenu.tsx";
import { ChromeContext } from "./parts/chrome.tsx";
import { LayersProvider } from "./parts/context.tsx";
import { changed, useHost, useRead } from "./parts/data.ts";
import { BaseProvider, useBase, useNavigate } from "./parts/nav.tsx";

export interface LayersProps {
  /** Must stay the same object while the workspace and the spaces are the same. */
  host: Host;
  me: Me;
  /** All of the workspace. */
  spaces: Space[];
  /** What all addresses begin with. The route around it has to end with `/*`. */
  base: string;
}
/** All of Layers. It needs a router, a `QueryClientProvider` and a `ToastProvider` around it. */
export function Layers({ host, base, ...rest }: LayersProps) {
  return (
    <HostProvider host={host}>
      <BaseProvider value={base}>
        <Begin {...rest} host={host} />
      </BaseProvider>
    </HostProvider>
  );
}
function Begin({ host, me, spaces }: Omit<LayersProps, "base">) {
  const people = useRead("people", "kernel.members", {});
  const client = useQueryClient();
  useEffect(() => host.onChange((areas: Area[]) => void changed(client, ...areas)), [host, client]);
  if (!people.data)
    return (
      <Page width="narrow">
        {people.error ? (
          <Alert tone="danger" icon action={{ label: "Try again", onClick: () => void people.refetch() }}>
            {messageOf(people.error)}
          </Alert>
        ) : (
          <Text variant="muted">Loading…</Text>
        )}
      </Page>
    );
  return (
    <LayersProvider me={me} spaces={spaces} people={people.data}>
      <Frame />
    </LayersProvider>
  );
}

const SHORTCUTS: Shortcuts = [
  ["Anywhere", [["c", "New board"], ["g b", "Boards"], ["z", "Undo what the last message is about"], ["?", "These keys"]]],
  ["On a board", [["\u2191 \u2193 \u2190 \u2192", "Move the view"], ["+ -", "Larger, smaller"], ["0", "Show all"], ["Tab", "From diagram to diagram"], ["\u2191 \u2193 \u2190 \u2192", "On the title of a diagram: move it"], ["Esc", "Choose nothing"]]],
];
/** In the menu; the others are on the page with all boards. */
const LISTED = 5;

/** It takes part in the layout of what is around it, as if it were not there. */
const NO_BOX = { display: "contents" };

function Frame() {
  const host = useHost();
  const base = useBase();
  const large = useLargeViewport();
  const navigate = useNavigate();
  const path = useLocation().pathname.slice(base.length).replace(/\/$/, "") || "/";
  const { runLast } = useToasts();
  const [help, setHelp] = useState(false);
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState("");
  const [actions, setActions] = useState<HTMLElement | null>(null);
  const [aside, setAside] = useState<HTMLElement | null>(null);
  const boards = useRead("start", "layers.board.list", { archived: false, words: null });
  useEffect(() => {
    const leave = (e: BeforeUnloadEvent) => void (hasUnsaved() && e.preventDefault());
    window.addEventListener("beforeunload", leave);
    return () => window.removeEventListener("beforeunload", leave);
  }, []);
  const go = useCallback((to: string) => navigate(to), [navigate]);
  const onBoard = path.startsWith("/b/");
  useEffect(() => {
    if (!onBoard) document.title = "Layers";
  }, [onBoard]);
  // The hub and other apps have their own.
  useEffect(() => () => void (document.title = "TwoDB"), []);
  useKeys({ c: () => setAdding(true), "g b": () => go("/"), z: runLast, "?": () => setHelp(true) });
  useFirstKey();

  const title = onBoard ? name || "Board" : path === "/archive" ? "Archive" : path === "/settings" ? "Settings" : "Boards";
  const home: BreadcrumbItem = { label: "Layers", href: host.addressOf(""), onOpen: () => go("/") };
  return (
    <ChromeContext.Provider value={{ actions, aside, setName }}>
      <SidebarShell
        sidebar={{
          title: "Layers",
          resizable: false,
          defaultWidth: 232,
          actions: [{ label: "New board", icon: <Plus />, onClick: () => setAdding(true) }],
          items: [{ id: "/", label: "All boards", icon: <LayoutGrid /> }],
          sections: boards.data?.length ? [{ id: "recent", label: "Changed last", items: boards.data.slice(0, LISTED).map((b) => ({ id: `/b/${b.id}`, label: b.name, icon: <Workflow />, badge: b.open_comments || undefined })) }] : [],
          footerItems: [
            { id: "/archive", label: "Archive", icon: <Archive /> },
            { id: "/settings", label: "Settings", icon: <Settings /> },
          ],
          activeId: path,
          onSelect: (item) => go(item.id),
        }}
        // A long name would squeeze what is before it to nothing.
        way={onBoard && (!large || title.length > 50) ? [{ label: title }] : [home, { label: title }]}
        actions={<div ref={setActions} style={NO_BOX} />}
        aside={<div ref={setAside} style={NO_BOX} />}
        contentScroll={onBoard ? "hidden" : "auto"}
      >
        <Routes>
          <Route index element={<BoardsPage key="boards" onNew={() => setAdding(true)} />} />
          <Route path="archive" element={<BoardsPage key="archive" archived onNew={() => setAdding(true)} />} />
          <Route path="settings" element={<SettingsPage />} />
          <Route path="b/:board" element={<OneBoard />} />
          <Route path="*" element={<Navigate to={base} replace />} />
        </Routes>
      </SidebarShell>
      {adding ? <NewBoard onClose={() => setAdding(false)} /> : null}
      {help ? <KeysHelp shortcuts={SHORTCUTS} onClose={() => setHelp(false)} /> : null}
    </ChromeContext.Provider>
  );
}
function OneBoard() {
  const base = useBase();
  const id = useParams()["board"]!.toUpperCase();
  return /^[0-9A-Z]{26}$/.test(id) ? <BoardScreen key={id} id={id as BoardInfo["id"]} /> : <Navigate to={base} replace />;
}
