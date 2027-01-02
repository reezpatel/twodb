import { HostProvider, ToastProvider, useAnyHost, useKeys, type AnyHost, type Me } from "@twodb/app-kit";
import { AppShell, AppShellBody, AppShellHeader, AppShellMain, Badge, Breadcrumb, Fab, IconButton, MobileBottomNav, NavRail, Stack, Text, useLargeViewport, type BreadcrumbItem } from "@twodb/blocks";
import { useQueryClient } from "@tanstack/react-query";
import { Bookmark, FlaskConical, LayoutList, Plus, Settings } from "lucide-react";
import { lazy, Suspense, useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { Navigate, Route, Routes, useLocation, useNavigate, useParams } from "react-router";
import { KeeperProvider, useKeeper } from "./context.tsx";
import { keeperData } from "./data.ts";
import { displayTitle, folderPath } from "./domain.ts";
import { useBoard, useLibrary, useStart } from "./hooks.ts";
import { KeeperGlobalSearch } from "./parts/GlobalSearch.tsx";
import { QuickAddDialog } from "./parts/QuickAdd.tsx";
import type { BoardId, BookmarkId, Host, KeeperData } from "./types.ts";
const BoardsPage = lazy(() => import("./pages/BoardsPage.tsx").then((m) => ({ default: m.BoardsPage })));
const NewBoardDialog = lazy(() => import("./pages/BoardsPage.tsx").then((m) => ({ default: m.NewBoardDialog })));
const BoardPage = lazy(() => import("./pages/BoardPage.tsx").then((m) => ({ default: m.BoardPage })));
const PinPage = lazy(() => import("./pages/PinPage.tsx").then((m) => ({ default: m.PinPage })));
const MembersDrawer = lazy(() => import("./pages/MembersDrawer.tsx").then((m) => ({ default: m.MembersDrawer })));
const BookmarksPage = lazy(() => import("./pages/BookmarksPage.tsx").then((m) => ({ default: m.BookmarksPage })));
const BookmarkPage = lazy(() => import("./pages/BookmarkPage.tsx").then((m) => ({ default: m.BookmarkPage })));
const SettingsPage = lazy(() => import("./pages/SettingsPage.tsx").then((m) => ({ default: m.SettingsPage })));

export interface KeeperProps {
  /** Stable for the current workspace; production uses webHost<Methods, Area>. */
  host: Host;
  me: Me;
  spaces?: unknown[];
  allSpaces?: unknown[];
  above?: ReactNode;
  links?: { id: string; label: string; icon: ReactNode; onSelect: () => void }[];
  ended?: (error: unknown) => void;
  /** Test/development injection only. Must set `demo: true` to label the whole shell. */
  data?: KeeperData;
  demo?: boolean;
}

/** Requires React Router and TanStack QueryClientProvider from app-kit startWebsite. */
export function Keeper({ host, me, above, links, ended, data: supplied, demo = false }: KeeperProps) {
  const data = useMemo(() => supplied ?? keeperData(host), [host, supplied]);
  if (supplied && !demo) throw new Error("Injected KeeperData must set demo=true so the UI is explicitly labelled.");
  return <HostProvider host={host as AnyHost}><ToastProvider><KeeperProvider data={data} me={me} currentUser={me.user} demo={demo}><Frame above={above} links={links} ended={ended} /></KeeperProvider></ToastProvider></HostProvider>;
}

function Frame({ above, links = [] }: Pick<KeeperProps, "above" | "links" | "ended">) {
  const large = useLargeViewport();
  const navigate = useNavigate();
  const { pathname, search } = useLocation();
  const client = useQueryClient();
  const host = useAnyHost() as Host;
  const [adding, setAdding] = useState<null | { board?: string; folder?: string | null }>(null);
  const [creatingBoard, setCreatingBoard] = useState(false);
  const [members, setMembers] = useState<string | null>(null);
  const start = useStart();
  const boardId = /^\/boards\/([^/]+)/.exec(pathname)?.[1] as BoardId | undefined;
  const pinId = /^\/boards\/[^/]+\/pins\/([^/]+)/.exec(pathname)?.[1];
  const bookmarkId = /^\/bookmarks\/([^/]+)/.exec(pathname)?.[1] as BookmarkId | undefined;
  const settingsPart = /^\/settings\/([^/]+)/.exec(pathname)?.[1];
  const board = useBoard(boardId, !!pinId);
  const library = useLibrary(!!bookmarkId);
  useEffect(() => {
    const quickAdd = () => setAdding({});
    window.addEventListener("keeper:quick-add", quickAdd);
    return () => window.removeEventListener("keeper:quick-add", quickAdd);
  }, []);
  const go = useCallback((path: string) => { void navigate(path); }, [navigate]);
  const currentBoard = board.data?.board ?? start.data?.boards.find((item) => item.board.id === boardId)?.board;
  const currentPin = board.data?.items.find((item) => item.id === pinId);
  const currentBookmark = library.data?.bookmarks.find((item) => item.id === bookmarkId);
  const pageTitle = currentPin ? displayTitle(currentPin) : currentBookmark ? displayTitle(currentBookmark) : boardId ? currentBoard?.name ?? (pinId ? "Pin details" : "Board") : titleOf(pathname);
  useEffect(() => { document.title = `${pageTitle} · Keeper`; }, [pageTitle]);
  useEffect(() => host.onChange(() => void client.invalidateQueries({ predicate: ({ queryKey }) => queryKey[0] === "keeper" })), [client, host]);
  useKeys({ c: () => setAdding({}), "g b": () => go("/boards"), "g k": () => go("/bookmarks"), "g d": () => go("/deleted"), "g p": () => go("/profiles"), "g s": () => go("/settings") });
  const link = (label: string, path: string): BreadcrumbItem => ({ label, href: `/keeper${path}`, onOpen: () => go(path) });
  const way: BreadcrumbItem[] = [link("Keeper", "/boards")];
  if (boardId) {
    way.push(link("Boards", "/boards"));
    if (pinId) way.push(link(currentBoard?.name ?? "Board", `/boards/${boardId}`), { label: currentPin ? displayTitle(currentPin) : "Pin details" });
    else way.push({ label: currentBoard?.name ?? "Board" });
  } else if (settingsPart) {
    way.push(link("Settings", "/settings"), { label: titleOf(pathname) });
  } else if (bookmarkId) {
    way.push(link("Bookmarks", "/bookmarks"));
    if (currentBookmark && library.data) for (const folder of folderPath(currentBookmark.folder_id, library.data.folders)) way.push(link(folder.name, `/bookmarks?folder=${folder.id}`));
    way.push({ label: currentBookmark ? displayTitle(currentBookmark) : "Bookmark details" });
  } else way.push({ label: titleOf(pathname) });
  const place = (path: string, label: string, icon: ReactNode, exact = false, badge?: string) => ({ id: path, label, icon, badge, active: exact ? pathname === path : pathname === path || pathname.startsWith(`${path}/`), onSelect: () => go(path) });
  const boardsNav = place("/boards", "Boards", <LayoutList />);
  const bookmarksNav = place("/bookmarks", "Bookmarks", <Bookmark />);
  const settingsNav = place("/settings", "Settings", <Settings />);
  const isBoardsRoot = pathname === "/" || pathname === "/boards";
  const isBookmarksArea = pathname === "/bookmarks" || pathname.startsWith("/bookmarks/");
  const activeFolder = isBookmarksArea ? new URLSearchParams(search).get("folder") : null;
  const fab = isBoardsRoot
    ? { label: "New board", onClick: () => setCreatingBoard(true) }
    : boardId
      ? { label: "Add pin", onClick: () => setAdding({ board: boardId }) }
      : isBookmarksArea
        ? { label: "Add bookmark", onClick: () => setAdding({ folder: activeFolder ?? undefined }) }
        : { label: "Add to Keeper", onClick: () => setAdding({}) };
  const showFab = !settingsPart && pathname !== "/settings" && !(pinId && large) && !members && !creatingBoard && !adding;
  return (
    <AppShell>
      <AppShellBody>
        {large ? <NavRail label="Keeper navigation" items={[boardsNav, bookmarksNav]} bottom={<IconButton label="Settings" size="xxl" shape="circle" active={settingsNav.active} aria-current={settingsNav.active ? "page" : undefined} onClick={settingsNav.onSelect}><Settings /></IconButton>} /> : null}
        <AppShellMain>
          <AppShellHeader bordered size="lg">
            <div className="min-w-0 flex-1"><Breadcrumb items={way} /></div>
            <KeeperGlobalSearch />
            <DemoBadge />
          </AppShellHeader>
          <Stack as="main" grow fill>
            <Suspense fallback={<div className="p-6" role="status"><Text variant="muted">Loading Keeper…</Text></div>}>
              <Routes>
                <Route path="/" element={<Navigate to="/boards" replace />} />
                <Route path="/boards" element={<BoardsPage onCreateBoard={() => setCreatingBoard(true)} />} />
                <Route path="/boards/:boardId" element={<BoardPage onMembers={setMembers} />} />
                <Route path="/boards/:boardId/pins/:pinId" element={<PinRoute large={large} onMembers={setMembers} />} />
                <Route path="/bookmarks" element={<BookmarksPage />} />
                <Route path="/bookmarks/:bookmarkId" element={<BookmarkPage />} />
                <Route path="/deleted" element={<Navigate to="/settings/deleted" replace />} />
                <Route path="/profiles" element={<Navigate to="/settings/chrome" replace />} />
                <Route path="/profiles/:profileId" element={<ProfileSettingsRedirect />} />
                <Route path="/import" element={<Navigate to="/settings/import" replace />} />
                <Route path="/export" element={<Navigate to="/settings/export" replace />} />
                <Route path="/settings" element={<SettingsPage above={above} links={links} />} />
                <Route path="/settings/:part" element={<SettingsPage above={above} links={links} />} />
                <Route path="/settings/:part/:profileId" element={<SettingsPage above={above} links={links} />} />
                <Route path="*" element={<Navigate to="/boards" replace />} />
              </Routes>
            </Suspense>
          </Stack>
          {!large ? <MobileBottomNav
            label="Keeper navigation"
            variant="docked"
            size="md"
            items={[boardsNav, bookmarksNav, settingsNav]}
          /> : null}
        </AppShellMain>
      </AppShellBody>
      {showFab ? <Fab label={fab.label} icon={<Plus />} position={large ? "bottom-right" : "above-bottom-bar"} onClick={fab.onClick}>{fab.label}</Fab> : null}
      {members ? <Suspense fallback={null}><MembersDrawer boardId={members as never} onClose={() => setMembers(null)} /></Suspense> : null}
      {creatingBoard ? <Suspense fallback={null}><NewBoardDialog onClose={() => setCreatingBoard(false)} /></Suspense> : null}
      {adding ? <QuickAddDialog onClose={() => setAdding(null)} initialMode={adding.board ? "pin" : "bookmark"} initialBoard={adding.board} initialFolder={adding.folder} /> : null}
    </AppShell>
  );
}
function ProfileSettingsRedirect() {
  const { profileId } = useParams();
  return <Navigate to={`/settings/chrome/${profileId}`} replace />;
}

function PinRoute({ large, onMembers }: { large: boolean; onMembers: (board: string) => void }) {
  const { boardId, pinId } = useParams();
  const navigate = useNavigate();
  if (!large) return <PinPage />;
  return <BoardPage onMembers={onMembers} aside={<PinPage key={`${boardId}/${pinId}`} boardId={boardId as never} pinId={pinId as never} presentation="drawer" onClose={() => navigate(`/boards/${boardId}`)} />} />;
}

// Context badge is separate so demo mode never depends on fixture contents or a backend error.
function DemoBadge() { const { demo } = useKeeper(); return demo ? <Badge size="sm" tone="warning" icon={<FlaskConical />}>Labelled demo</Badge> : null; }

function titleOf(pathname: string): string {
  if (/^\/boards\/[^/]+\/pins\//.test(pathname)) return "Pin details";
  if (/^\/boards\/[^/]+/.test(pathname)) return "Board";
  if (/^\/bookmarks\/[^/]+/.test(pathname)) return "Bookmark details";
  return ({ "/": "Boards", "/boards": "Boards", "/bookmarks": "Bookmarks", "/settings": "Settings", "/settings/general": "General", "/settings/chrome": "Chrome sync", "/settings/deleted": "Deleted & archived", "/settings/import": "Import", "/settings/export": "Export" } as Record<string, string>)[pathname] ?? (pathname.startsWith("/settings/chrome/") ? "Chrome profile" : "Keeper");
}
