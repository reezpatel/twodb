import { HostProvider, ToastProvider, useToasts, type Me } from "@twodb/app-kit";
import { Alert, AppShell, AppShellBody, AppShellHeader, AppShellMain, Badge, BottomBar, Button, IconButton, Sidebar, Stack, useLargeViewport, type SidebarItem } from "@twodb/blocks";
import { Activity, Clock3, HardDrive, LayoutGrid, Menu, Plus, Search, Share2, Star, Trash2, Users, WifiOff } from "lucide-react";
import { useEffect, useState, type DragEvent, type ReactNode } from "react";
import { Navigate, Route, Routes, useLocation, useNavigate } from "react-router";
import { TwoDriveProvider, useDrive, useActiveTransferWarning, useOnline } from "./context.tsx";
import { DriveDialogs } from "./dialogs/index.tsx";
import { ArchivePage } from "./pages/ArchivePage.tsx";
import { CollectionPage } from "./pages/CollectionPage.tsx";
import { DrivePage } from "./pages/DrivePage.tsx";
import { MountsPage } from "./pages/MountsPage.tsx";
import { OperationsPage } from "./pages/OperationsPage.tsx";
import { SearchPage } from "./pages/SearchPage.tsx";
import { TrashPage } from "./pages/TrashPage.tsx";
import { UsagePage } from "./pages/UsagePage.tsx";
import { UploadControls } from "./parts/UploadControls.tsx";
import { UploadStatus } from "./parts/UploadStatus.tsx";
import { UploadPreflight } from "./parts/UploadPreflight.tsx";
import { collectDrop } from "./transfers/entries.ts";
import type { Host } from "./host.ts";

export interface TwoDriveProps {
  host: Host;
  me: Me;
  spaces?: unknown[];
  allSpaces?: unknown[];
  above?: ReactNode;
  links?: { id: string; label: string; icon: ReactNode; onSelect: () => void }[];
  ended?: (error: unknown) => void;
}

/** Signed-in TwoDrive website. app-kit supplies the router and query provider. */
export function TwoDrive({ host, me, above, links }: TwoDriveProps) {
  return <HostProvider host={host}><ToastProvider><TwoDriveProvider host={host} me={me}><Frame above={above} links={links} /></TwoDriveProvider></ToastProvider></HostProvider>;
}

function Frame({ above, links = [] }: Pick<TwoDriveProps, "above" | "links">) {
  const { drives, start, destination, drive, setDialog } = useDrive();
  const large = useLargeViewport();
  const online = useOnline();
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const { toast } = useToasts();
  const [menu, setMenu] = useState(false);
  const [search, setSearch] = useState("");
  const [dropping, setDropping] = useState(false);
  const [dropped, setDropped] = useState<{ files: File[]; emptyFolders: string[] } | null>(null);
  useActiveTransferWarning();
  useEffect(() => { document.title = "TwoDrive · TwoDB"; }, []);
  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (target?.matches("input, textarea, select, [contenteditable=true]") || document.querySelector("[role=dialog][data-state=open], [role=menu][data-state=open]")) return;
      if (event.key === "/" || ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k")) {
        event.preventDefault();
        document.querySelector<HTMLInputElement>(".td-header-search input")?.focus();
      }
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, []);
  const go = (path: string) => { setMenu(false); void navigate(path); };
  const current = (path: string) => pathname === path || path !== "/" && pathname.startsWith(`${path}/`);
  const item = (id: string, label: string, icon: ReactNode, path: string, extra?: Partial<SidebarItem>): SidebarItem => ({ id, label, icon, active: current(path), onSelect: () => go(path), ...extra });
  const shared = drives.filter((candidate) => candidate.kind === "shared");
  const mounts = drives.filter((candidate) => candidate.kind === "mount");
  const nav: SidebarItem[] = [
    item("my", "My Files", <HardDrive />, `/d/${start.my_files.id}`),
    item("shared-me", "Shared with me", <Share2 />, "/shared"),
    item("recent", "Recent", <Clock3 />, "/recent"),
    item("starred", "Starred", <Star />, "/starred"),
  ];
  const currentDrive = drive(destination.driveId);
  const drop = async (event: DragEvent) => {
    event.preventDefault(); setDropping(false);
    if (!currentDrive || currentDrive.read_only || currentDrive.role === "view" || !event.dataTransfer.types.includes("Files")) return;
    try {
      const collected = await collectDrop(event.dataTransfer);
      if (!collected.files.length && !collected.emptyFolders.length) return toast("This drop has no readable files or folders.", { tone: "info" });
      setDropped(collected);
    } catch (error) { toast(error instanceof Error ? error.message : "This folder could not be read.", { tone: "error" }); }
  };
  const submitSearch = (event: React.FormEvent) => { event.preventDefault(); if (search.trim()) go(`/search?q=${encodeURIComponent(search.trim())}`); };
  return <AppShell>
    {!online ? <Alert tone="warning" layout="banner" icon={<WifiOff />}>You are offline. Browsing may show previously loaded data, but uploads and changes are not queued.</Alert> : null}
    <AppShellBody onDragOver={(event) => { if (event.dataTransfer.types.includes("Files") && currentDrive && !currentDrive.read_only) { event.preventDefault(); setDropping(true); } }} onDragLeave={(event) => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDropping(false); }} onDrop={(event) => void drop(event)}>
      <Sidebar title="TwoDrive" logo={<div className="td-logo">D</div>} variant="responsive" open={menu} onOpenChange={setMenu} resizable={false} defaultWidth={260} minWidth={230} maxWidth={300}
        toolbar={<Stack gap="sm">{above}<Button width="full" size="lg" onClick={() => { setMenu(false); setDialog({ kind: "new-drive" }); }}><Plus />New shared drive</Button></Stack>}
        items={nav}
        sections={[{ id: "shared-drives", label: "Shared drives", items: shared.map((candidate) => item(candidate.id, candidate.name, <Users />, `/d/${candidate.id}`, { trailing: candidate.state !== "active" ? <Badge size="sm">{candidate.state}</Badge> : undefined })), empty: <span className="px-2 text-xs text-ink-muted">No shared drives yet</span> }, { id: "mount-drives", label: "Mounts", items: mounts.map((candidate) => item(candidate.id, candidate.name, <HardDrive />, `/d/${candidate.id}`, { badge: candidate.read_only ? "RO" : "RW" })), empty: <span className="px-2 text-xs text-ink-muted">No mounted drives</span> }]}
        footerItems={[item("activity", "Activity", <Activity />, "/operations"), item("trash", "Trash", <Trash2 />, "/trash"), item("usage", "Storage use", <LayoutGrid />, "/usage"), item("mounts", "Mount administration", <HardDrive />, "/mounts"), ...links.map((link) => ({ ...link, active: false }))]} />
      <AppShellMain>
        <AppShellHeader bordered size="xl" inset="wide" weight="normal">
          {!large ? <IconButton label="Open navigation" size="xl" onClick={() => setMenu(true)}><Menu /></IconButton> : null}
          <form className="td-header-search" role="search" onSubmit={submitSearch}><Search aria-hidden /><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search files and folders" aria-label="Search files and folders" /><kbd>/</kbd></form>
          <span className="flex-1" />
          <IconButton label="Search all drives" size="xl" onClick={() => go("/search")}><Search /></IconButton>
          <UploadControls drive={currentDrive} iconOnly={!large} />
        </AppShellHeader>
        <Stack as="main" grow fill>
          <Routes>
            <Route path="/" element={<Navigate to={`/d/${start.my_files.id}`} replace />} />
            <Route path="/d/:driveId" element={<DrivePage root />} />
            <Route path="/f/:nodeId" element={<DrivePage />} />
            <Route path="/search" element={<SearchPage />} />
            <Route path="/shared" element={<CollectionPage area="shared" />} />
            <Route path="/recent" element={<CollectionPage area="recent" />} />
            <Route path="/starred" element={<CollectionPage area="starred" />} />
            <Route path="/trash" element={<TrashPage />} />
            <Route path="/usage" element={<UsagePage />} />
            <Route path="/mounts" element={<MountsPage />} />
            <Route path="/operations" element={<OperationsPage />} />
            <Route path="/archive/:archiveId" element={<ArchivePage />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </Stack>
        {!large ? <BottomBar label="Main places" items={[{ id: "files", label: "Files", icon: <HardDrive />, active: pathname.startsWith("/d/") || pathname.startsWith("/f/"), onSelect: () => go(`/d/${start.my_files.id}`) }, { id: "shared", label: "Shared", icon: <Share2 />, active: pathname === "/shared", onSelect: () => go("/shared") }, { id: "search", label: "Search", icon: <Search />, active: pathname === "/search", onSelect: () => go("/search") }, { id: "activity", label: "Activity", icon: <Activity />, active: pathname === "/operations", onSelect: () => go("/operations") }]} /> : null}
      </AppShellMain>
      <UploadStatus />
      {dropping ? <div className="td-drop-overlay" role="status"><HardDrive /><strong>Drop to upload</strong><span>Folder structure is preserved. Existing files are never silently replaced.</span></div> : null}
    </AppShellBody>
    <DriveDialogs />
    {dropped ? <UploadPreflight files={dropped.files} emptyFolders={dropped.emptyFolders} destination={{ ...destination, drive: currentDrive }} maxBytes={start.max_file_bytes} onClose={() => setDropped(null)} /> : null}
  </AppShell>;
}
