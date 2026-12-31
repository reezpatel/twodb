import { Activity, Clock3, FolderPlus, HardDrive, LayoutGrid, Plus, Search, Server, Share2, Star, Trash2, Upload, Users, WifiOff } from "lucide-react";
import { useState, type FormEvent, type ReactNode } from "react";
import { Alert, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger, Fab, IconButton, Page, SidebarShell, Text, useLargeViewport, type BreadcrumbItem } from "../../src";
import { Toasts } from "../parts/toasts";
import { open } from "../particle";
import { drives } from "./mock";
import type { ScreenProps } from "./types";
import { DetailsSidebar } from "./Details";
import { ActivityTray } from "./ActivityTray";

interface ShellProps extends ScreenProps {
  children: ReactNode;
}

/** TwoDrive owns this navigation. The hub ribbon and workspace picker stay outside the particle. */
export function Shell(props: ShellProps) {
  return <Toasts><Frame {...props} /></Toasts>;
}

function Frame(props: ShellProps) {
  const { path, children } = props;
  const large = useLargeViewport();
  const [search, setSearch] = useState("");
  const [dragging, setDragging] = useState(false);
  const [page = "/twodrive/d/personal"] = path.split("?");
  const offline = path.includes("state=offline");
  const submit = (event: FormEvent) => { event.preventDefault(); if (search.trim()) open(`/twodrive/search?q=${encodeURIComponent(search.trim())}`); };
  const go = (next: string) => { setDragging(false); open(next); };
  const dialog = (name: string) => open(`${path}${path.includes("?") ? "&" : "?"}dialog=${name}`);
  const match = page.match(/^\/twodrive\/d\/([^/]+)(?:\/f\/([^/]+))?/);
  const drive = drives.find((item) => item.id === match?.[1]);
  const folder = props.fixture.nodes.find((node) => node.id === match?.[2] && node.drive === drive?.id && node.kind === "folder");
  const primary = [
    { id: "/twodrive/d/personal", label: "My Files", icon: <HardDrive /> },
    { id: "/twodrive/shared", label: "Shared with me", icon: <Share2 /> },
    { id: "/twodrive/recent", label: "Recent", icon: <Clock3 /> },
    { id: "/twodrive/starred", label: "Starred", icon: <Star /> },
  ];
  const active = drive ? `/twodrive/d/${drive.id}` : page;
  const currentName = page === "/twodrive" || page === "/twodrive/" ? "My Files" : page === "/twodrive/shared" ? "Shared with me" : page === "/twodrive/recent" ? "Recent" : page === "/twodrive/starred" ? "Starred" : page === "/twodrive/search" ? "Search" : page === "/twodrive/trash" ? "Trash" : page === "/twodrive/activity" ? "Activity" : page.startsWith("/twodrive/archives/") ? "Archive" : page === "/twodrive/storage" ? "Storage use" : page === "/twodrive/mounts" ? "Mount administration" : "Unknown screen";
  const ancestors = [];
  for (let at = folder; at; at = props.fixture.nodes.find((node) => node.id === at?.parent)) ancestors.unshift(at);
  const way: BreadcrumbItem[] = [
    { label: "TwoDrive", href: "#/twodrive/d/personal" },
    ...(drive ? [{ label: drive.name, href: folder ? `#/twodrive/d/${drive.id}` : undefined }] : []),
    ...ancestors.map((node, index) => ({ label: node.name, href: index < ancestors.length - 1 ? `#/twodrive/d/${node.drive}/f/${node.id}` : undefined })),
    ...(!drive ? [{ label: currentName }] : []),
  ];
  return <div className="relative flex h-dvh min-h-0 flex-col" onDragOver={(event) => { if (event.dataTransfer.types.includes("Files") && !drive?.readOnly) { event.preventDefault(); setDragging(true); } }} onDragLeave={(event) => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragging(false); }} onDrop={(event) => { event.preventDefault(); setDragging(false); if (!drive?.readOnly) dialog("upload"); }}>
    {offline ? <Alert layout="banner" tone="warning" icon={<WifiOff />}>You are offline. This preview keeps browsing available, but changes are not queued.</Alert> : null}
    <SidebarShell sidebar={{
      title: "TwoDrive", resizable: true, defaultWidth: 280, minWidth: 240, maxWidth: 360, resizeLabel: "Resize TwoDrive navigation",
      sections: [
        { id: "files", label: "Files", items: primary },
        { id: "shared", label: "Shared drives", items: drives.filter((item) => item.kind === "shared").map((item) => ({ id: `/twodrive/d/${item.id}`, label: item.name, icon: <Users /> })) },
        { id: "mounts", label: "Server & NAS", items: drives.filter((item) => item.kind === "mount").map((item) => ({ id: `/twodrive/d/${item.id}`, label: item.name, icon: <Server /> })) },
      ],
      activeId: active,
      onSelect: (item) => go(item.id),
      footerItems: [
        { id: "/twodrive/activity", label: "Activity", icon: <Activity /> },
        { id: "/twodrive/trash", label: "Trash", icon: <Trash2 /> },
        { id: "/twodrive/storage", label: "Storage use", icon: <LayoutGrid /> },
        { id: "/twodrive/mounts", label: "Mount administration", icon: <Server /> },
      ],
    }} way={way} bottomBar={{ label: "Main places", items: [
      { id: "files", label: "Files", icon: <HardDrive />, active: !!drive, onSelect: () => go("/twodrive/d/personal") },
      { id: "shared", label: "Shared", icon: <Share2 />, active: page === "/twodrive/shared", onSelect: () => go("/twodrive/shared") },
      { id: "activity", label: "Activity", icon: <Activity />, active: page === "/twodrive/activity" || page.startsWith("/twodrive/archives/"), onSelect: () => go("/twodrive/activity") },
      { id: "search", label: "Search", icon: <Search />, active: page === "/twodrive/search", onSelect: () => go("/twodrive/search") },
    ] }} aside={<DetailsSidebar {...props} />} actions={<>
      <form role="search" className="relative hidden w-52 md:block lg:w-72" onSubmit={submit}><Search className="pointer-events-none absolute top-2.5 left-3 size-4 typ-caption" /><input aria-label="Search files" className="typ-body h-9 w-full rounded-md border border-outline bg-elevation-3 pr-12 pl-9 outline-none placeholder:typ-caption focus:border-ion-deep focus:bg-paper" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search files" /><kbd className="typ-micro absolute top-2 right-2 rounded border border-outline px-1.5 py-0.5">⌘ K</kbd></form>
      <IconButton className="md:hidden" label="Search files" onClick={() => go("/twodrive/search")}><Search /></IconButton>
    </>}>
      <div className={`relative flex min-h-0 flex-1 flex-col ${large ? "pb-24" : "pb-28"}`}>
      {children}
      {!drive?.readOnly && drive?.access !== "view" ? <DropdownMenu><DropdownMenuTrigger asChild><Fab label="Create or upload" icon={<Plus />} placement="container" position={large ? "bottom-right" : "above-bottom-bar"} /></DropdownMenuTrigger><DropdownMenuContent align="end" side="top"><DropdownMenuItem onSelect={() => dialog("new-folder")}><FolderPlus />New folder</DropdownMenuItem><DropdownMenuItem onSelect={() => dialog("upload")}><Upload />Upload files</DropdownMenuItem><DropdownMenuItem onSelect={() => dialog("upload-folder")}><FolderPlus />Upload folder</DropdownMenuItem><DropdownMenuItem onSelect={() => dialog("new-drive")}><Users />New shared drive</DropdownMenuItem></DropdownMenuContent></DropdownMenu> : null}
      </div>
    </SidebarShell>
    <ActivityTray initialOpen={path.includes("transfers=open")} />
    {dragging ? <div className="pointer-events-none absolute inset-3 z-40 grid place-content-center rounded-xl border-2 border-dashed border-ion-deep bg-paper/95 text-center"><Upload className="mx-auto mb-3 size-10 text-ion-deep" /><Text type="heading-3">Drop files to upload</Text><Text type="body-muted" className="mt-2">Folders keep their structure. You will review every conflict first.</Text></div> : null}
  </div>;
}

export function MainPage({ children }: { children: ReactNode }) {
  return <Page as="div" width="wide" className="p-4 sm:p-6 lg:p-8">{children}</Page>;
}
