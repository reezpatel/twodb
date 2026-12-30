import { HostProvider, ToastProvider, useAnyHost, useKeys, type AnyHost, type Me } from "@twodb/app-kit";
import { AppShell, AppShellBody, AppShellHeader, AppShellMain, Badge, BottomBar, Button, Fab, IconButton, Sidebar, Spacer, Stack, Text, useLargeViewport } from "@twodb/blocks";
import { useQueryClient } from "@tanstack/react-query";
import { Archive, Bookmark, BookOpenCheck, Globe2, Download, FlaskConical, Home, LayoutList, Menu, Plus, Settings, Upload } from "lucide-react";
import { lazy, Suspense, useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { Navigate, Route, Routes, useLocation, useNavigate, useParams } from "react-router";
import { KeeperProvider, useKeeper } from "./context.tsx";
import { keeperData } from "./data.ts";
import { useStart } from "./hooks.ts";
import { KeeperGlobalSearch } from "./parts/GlobalSearch.tsx";
import { QuickAddDialog } from "./parts/QuickAdd.tsx";
import type { Host, KeeperData } from "./types.ts";
const StartPage = lazy(() => import("./pages/StartPage.tsx").then((m) => ({ default: m.StartPage })));
const BoardsPage = lazy(() => import("./pages/BoardsPage.tsx").then((m) => ({ default: m.BoardsPage })));
const BoardPage = lazy(() => import("./pages/BoardPage.tsx").then((m) => ({ default: m.BoardPage })));
const PinPage = lazy(() => import("./pages/PinPage.tsx").then((m) => ({ default: m.PinPage })));
const MembersDrawer = lazy(() => import("./pages/MembersDrawer.tsx").then((m) => ({ default: m.MembersDrawer })));
const BookmarksPage = lazy(() => import("./pages/BookmarksPage.tsx").then((m) => ({ default: m.BookmarksPage })));
const BookmarkPage = lazy(() => import("./pages/BookmarkPage.tsx").then((m) => ({ default: m.BookmarkPage })));
const DeletedPage = lazy(() => import("./pages/DeletedPage.tsx").then((m) => ({ default: m.DeletedPage })));
const ProfilesPage = lazy(() => import("./pages/ProfilesPage.tsx").then((m) => ({ default: m.ProfilesPage })));
const ImportPage = lazy(() => import("./pages/ImportPage.tsx").then((m) => ({ default: m.ImportPage })));
const ExportPage = lazy(() => import("./pages/ExportPage.tsx").then((m) => ({ default: m.ExportPage })));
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
  const { pathname } = useLocation();
  const client = useQueryClient();
  const host = useAnyHost() as Host;
  const [menu, setMenu] = useState(false);
  const [adding, setAdding] = useState<null | { board?: string; folder?: string | null }>(null);
  const [members, setMembers] = useState<string | null>(null);
  const start = useStart();
  useEffect(() => {
    const quickAdd = () => setAdding({});
    window.addEventListener("keeper:quick-add", quickAdd);
    return () => window.removeEventListener("keeper:quick-add", quickAdd);
  }, []);
  const go = useCallback((path: string) => { setMenu(false); void navigate(path); }, [navigate]);
  useEffect(() => { document.title = `${titleOf(pathname)} · Keeper`; }, [pathname]);
  useEffect(() => host.onChange(() => void client.invalidateQueries({ predicate: ({ queryKey }) => queryKey[0] === "keeper" })), [client, host]);
  useKeys({ c: () => setAdding({}), "g h": () => go("/"), "g b": () => go("/boards"), "g k": () => go("/bookmarks"), "g d": () => go("/deleted"), "g p": () => go("/profiles"), "g s": () => go("/settings") });
  const place = (path: string, label: string, icon: ReactNode, exact = false, badge?: string) => ({ id: path, label, icon, badge, active: exact ? pathname === path : pathname === path || pathname.startsWith(`${path}/`), onSelect: () => go(path) });
  const nav = [place("/", "Start", <Home />, true), place("/boards", "Boards", <LayoutList />), place("/bookmarks", "Bookmarks", <Bookmark />)];
  const issues = start.data?.open_browser_issues;
  const footer = [place("/deleted", "Deleted", <Archive />), place("/profiles", "Chrome sync", <Globe2 />, false, issues ? String(issues) : undefined), place("/settings", "Settings", <Settings />), ...links.map((link) => ({ ...link, active: false }))];
  return (
    <AppShell>
      <AppShellBody>
        <Sidebar title="Keeper" logo={<BookOpenCheck />} variant="responsive" open={menu} onOpenChange={setMenu} resizable={false} toolbar={<Stack gap="sm">{above}<Button width="full" size="lg" onClick={() => { setMenu(false); setAdding({}); }}><Plus /> Quick add</Button></Stack>} items={nav} sections={[{ id: "library-tools", label: "Library", items: [place("/import", "Import", <Upload />), place("/export", "Export", <Download />)] }]} footerItems={footer} />
        <AppShellMain>
          <AppShellHeader bordered size="xl" inset="wide">
            {!large ? <IconButton label="Open navigation" size="lg" onClick={() => setMenu(true)}><Menu /></IconButton> : null}
            <div className="hidden min-w-0 sm:block"><Text as="h1" variant="heading" truncate>{titleOf(pathname)}</Text></div>
            <Spacer />
            <KeeperGlobalSearch />
            <DemoBadge />
            <IconButton label="Quick add" size="lg" onClick={() => setAdding({})}><Plus /></IconButton>
          </AppShellHeader>
          <Stack as="main" grow fill>
            <Suspense fallback={<div className="p-6" role="status"><Text variant="muted">Loading Keeper…</Text></div>}>
              <Routes>
                <Route path="/" element={<StartPage onAdd={() => setAdding({})} />} />
                <Route path="/boards" element={<BoardsPage />} />
                <Route path="/boards/:boardId" element={<BoardPage onMembers={setMembers} />} />
                <Route path="/boards/:boardId/pins/:pinId" element={<PinRoute large={large} onMembers={setMembers} />} />
                <Route path="/bookmarks" element={<BookmarksPage onAdd={(folder) => setAdding({ folder })} />} />
                <Route path="/bookmarks/:bookmarkId" element={<BookmarkPage />} />
                <Route path="/deleted" element={<DeletedPage />} />
                <Route path="/profiles" element={<ProfilesPage />} />
                <Route path="/profiles/:profileId" element={<ProfilesPage />} />
                <Route path="/import" element={<ImportPage />} />
                <Route path="/export" element={<ExportPage />} />
                <Route path="/settings" element={<SettingsPage />} />
                <Route path="*" element={<Navigate to="/" replace />} />
              </Routes>
            </Suspense>
          </Stack>
          {!large ? <BottomBar label="Main places" items={[nav[0]!, nav[1]!, nav[2]!, place("/profiles", "Chrome", <Globe2 />)]} /> : null}
        </AppShellMain>
      </AppShellBody>
      <Fab label="Add to Keeper" icon={<Plus />} onClick={() => setAdding({ board: /^\/boards\/([^/]+)/.exec(pathname)?.[1] })} />
      {members ? <Suspense fallback={null}><MembersDrawer boardId={members as never} onClose={() => setMembers(null)} /></Suspense> : null}
      {adding ? <QuickAddDialog onClose={() => setAdding(null)} initialMode={adding.board ? "pin" : "bookmark"} initialBoard={adding.board} initialFolder={adding.folder} /> : null}
    </AppShell>
  );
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
  return ({ "/": "Keeper", "/boards": "Boards", "/bookmarks": "Bookmarks", "/deleted": "Deleted & archived", "/profiles": "Chrome profiles", "/import": "Import", "/export": "Export", "/settings": "Settings" } as Record<string, string>)[pathname] ?? (pathname.startsWith("/profiles/") ? "Chrome profile" : "Keeper");
}
