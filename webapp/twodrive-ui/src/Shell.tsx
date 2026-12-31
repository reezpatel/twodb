import { HostProvider, ToastProvider, useToasts, type Me } from "@twodb/app-kit";
import { Alert, Breadcrumb, Button, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger, Fab, FilePicker, IconButton, SidebarShell, Text, useLargeViewport, type BreadcrumbItem } from "@twodb/blocks";
import { Activity, Clock3, FolderPlus, FolderUp, HardDrive, LayoutGrid, Plus, Search, Share2, Star, Trash2, Upload, Users, WifiOff } from "lucide-react";
import { useEffect, useRef, useState, type DragEvent, type ReactNode } from "react";
import { Navigate, Route, Routes, useLocation, useNavigate, useSearchParams } from "react-router";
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
import { UploadPreflight } from "./parts/UploadPreflight.tsx";
import { DetailsSidebar } from "./parts/DetailsSidebar.tsx";
import { ActivityTray } from "./parts/ActivityTray.tsx";
import { collectDrop, collectFolderInput } from "./transfers/entries.ts";
import { useNode } from "./hooks/nodes.ts";
import { breadcrumbPath, routeLocation } from "./routing.ts";
import type { Host } from "./host.ts";
import type { DriveInfo } from "./api/twodrive.ts";

export interface TwoDriveProps {
  host: Host;
  me: Me;
  spaces?: unknown[];
  allSpaces?: unknown[];
  above?: ReactNode;
  links?: { id: string; label: string; icon: ReactNode; onSelect: () => void }[];
  ended?: (error: unknown) => void;
}

/** Signed-in TwoDrive website. The same production screens are used by the Tauri app. */
export function TwoDrive({ host, me, above, links }: TwoDriveProps) {
  return <HostProvider host={host}><ToastProvider><TwoDriveProvider host={host} me={me}><Frame above={above} links={links} /></TwoDriveProvider></ToastProvider></HostProvider>;
}

function Frame({ above, links = [] }: Pick<TwoDriveProps, "above" | "links">) {
  const { drives, start, drive, setDialog } = useDrive();
  const online = useOnline();
  const large = useLargeViewport();
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const [query, setQuery] = useSearchParams();
  const { toast } = useToasts();
  const [search, setSearch] = useState("");
  const [dropping, setDropping] = useState(false);
  const [dropped, setDropped] = useState<{ files: File[]; emptyFolders: string[] } | null>(null);
  const folderInput = useRef<HTMLInputElement | null>(null);
  useActiveTransferWarning();
  useEffect(() => { document.title = "TwoDrive · TwoDB"; }, []);
  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (target?.matches("input, textarea, select, [contenteditable=true]") || document.querySelector("[role=dialog][data-state=open], [role=menu][data-state=open]")) return;
      if (event.key === "/" || ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k")) { event.preventDefault(); document.querySelector<HTMLInputElement>(".td-header-search input")?.focus(); }
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, []);
  const go = (path: string) => void navigate(path);
  const current = (path: string) => pathname === path || path !== "/" && pathname.startsWith(`${path}/`);
  const item = (id: string, label: string, icon: ReactNode, path: string) => ({ id, label, icon, active: current(path), onSelect: () => go(path) });
  const location = routeLocation(pathname, start.my_files.id);
  const folder = useNode(location.folderId);
  const currentDrive = drive(location.driveId ?? folder.data?.node.drive_id);
  const canEdit = !!currentDrive && !currentDrive.read_only && currentDrive.role !== "view" && currentDrive.state !== "removed";
  const drop = async (event: DragEvent) => {
    event.preventDefault(); setDropping(false);
    if (!canEdit || !event.dataTransfer.types.includes("Files")) return;
    try {
      const collected = await collectDrop(event.dataTransfer);
      if (!collected.files.length && !collected.emptyFolders.length) return toast("This drop has no readable files or folders.", { tone: "info" });
      setDropped(collected);
    } catch (error) { toast(error instanceof Error ? error.message : "This folder could not be read.", { tone: "error" }); }
  };
  const submitSearch = (event: React.FormEvent) => { event.preventDefault(); if (search.trim()) go(`/search?q=${encodeURIComponent(search.trim())}`); };
  const personal = `/d/${start.my_files.id}`;
  const way: BreadcrumbItem[] = [{ label: "TwoDrive", href: personal, onOpen: () => go(personal) }, ...breadcrumbPath(pathname, folder.data, currentDrive)];
  const sections = [
    { id: "files", label: "Files", items: [item("my", "My Files", <HardDrive />, personal), item("shared", "Shared with me", <Share2 />, "/shared"), item("recent", "Recent", <Clock3 />, "/recent"), item("starred", "Starred", <Star />, "/starred")] },
    { id: "shared", label: "Shared drives", items: drives.filter((candidate) => candidate.kind === "shared").map((candidate) => item(candidate.id, candidate.name, <Users />, `/d/${candidate.id}`)) },
    { id: "mounts", label: "Server & NAS", items: drives.filter((candidate) => candidate.kind === "mount").map((candidate) => item(candidate.id, candidate.name, <HardDrive />, `/d/${candidate.id}`)) },
  ];
  return <div className="relative flex h-dvh min-h-0 flex-col" onDragOver={(event) => { if (event.dataTransfer.types.includes("Files") && canEdit) { event.preventDefault(); setDropping(true); } }} onDragLeave={(event) => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDropping(false); }} onDrop={(event) => void drop(event)}>
    {!online ? <Alert tone="warning" layout="banner" icon={<WifiOff />}>You are offline. Browsing may show previously loaded data, but uploads and changes are not queued.</Alert> : null}
    <SidebarShell
      sidebar={{
        title: "TwoDrive", resizable: true, defaultWidth: 280, minWidth: 240, maxWidth: 360, resizeLabel: "Resize TwoDrive navigation",
        toolbar: above ? <>{above}</> : undefined,
        sections,
        activeId: currentDrive ? `/d/${currentDrive.id}` : pathname,
        footerItems: [item("activity", "Activity", <Activity />, "/operations"), item("trash", "Trash", <Trash2 />, "/trash"), item("usage", "Storage use", <LayoutGrid />, "/usage"), item("mounts", "Mount administration", <HardDrive />, "/mounts"), ...links.map((link) => ({ ...link, active: false }))],
      }}
      way={way}
      bottomBar={{ label: "Main places", items: [
        { id: "files", label: "Files", icon: <HardDrive />, active: !!currentDrive, onSelect: () => go(personal) },
        { id: "shared", label: "Shared", icon: <Share2 />, active: current("/shared"), onSelect: () => go("/shared") },
        { id: "activity", label: "Activity", icon: <Activity />, active: current("/operations") || current("/archive"), onSelect: () => go("/operations") },
        { id: "search", label: "Search", icon: <Search />, active: current("/search"), onSelect: () => go("/search") },
      ] }}
      aside={<DetailsSidebar nodeId={query.get("details")} onClose={() => { const next = new URLSearchParams(query); next.delete("details"); setQuery(next, { replace: true }); }} />}
      actions={<><form className="td-header-search" role="search" onSubmit={submitSearch}><Search aria-hidden /><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search files" aria-label="Search files and folders" /><kbd>/</kbd></form><IconButton label="Search all drives" onClick={() => go("/search")}><Search /></IconButton></>}
    >
      <div className={`relative flex min-h-0 flex-1 flex-col ${large ? "pb-24" : "pb-28"}`}>
      <Routes>
        <Route path="/" element={<Navigate to={personal} replace />} />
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
      {canEdit ? <DropdownMenu><DropdownMenuTrigger asChild><Fab label="Create or upload" icon={<Plus />} placement="container" position={large ? "bottom-right" : "above-bottom-bar"} /></DropdownMenuTrigger><DropdownMenuContent align="end" side="top"><DropdownMenuItem onSelect={() => setDialog({ kind: "new-folder" })}><FolderPlus />New folder</DropdownMenuItem><FilePicker onFiles={(files) => setDropped({ files, emptyFolders: [] })}>{(open) => <DropdownMenuItem onSelect={open}><Upload />Upload files</DropdownMenuItem>}</FilePicker><DropdownMenuItem onSelect={() => folderInput.current?.click()}><FolderUp />Upload folder</DropdownMenuItem><DropdownMenuItem onSelect={() => setDialog({ kind: "new-drive" })}><Users />New shared drive</DropdownMenuItem></DropdownMenuContent></DropdownMenu> : null}
      </div>
    </SidebarShell>
    <input type="file" hidden aria-label="Choose a folder to upload" onChange={(event) => { if (!event.currentTarget.files) return; const collected = collectFolderInput(event.currentTarget); setDropped(collected); event.currentTarget.value = ""; }} ref={(input) => { folderInput.current = input; if (input) { input.webkitdirectory = true; input.setAttribute("directory", ""); } }} />
    <ActivityTray />
    {dropping ? <div className="td-drop-overlay" role="status"><HardDrive /><strong>Drop to upload</strong><span>Folder structure is preserved. Existing files are never silently replaced.</span></div> : null}
    <DriveDialogs />
    {dropped && currentDrive ? <UploadPreflight files={dropped.files} emptyFolders={dropped.emptyFolders} destination={{ driveId: currentDrive.id, parentId: location.folderId ?? null, drive: currentDrive }} maxBytes={start.max_file_bytes} onClose={() => setDropped(null)} /> : null}
  </div>;
}

export function DriveBadge({ drive }: { drive: DriveInfo }) { return <Text type="caption">{drive.name}</Text>; }
export function Path({ items }: { items: BreadcrumbItem[] }) { return <Breadcrumb items={items} />; }
export function CreateButton({ onClick }: { onClick(): void }) { return <Button onClick={onClick}>Create</Button>; }
