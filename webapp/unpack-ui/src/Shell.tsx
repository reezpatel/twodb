import { Suspense, useEffect, useState } from "react";
import { messageOf, useKeys, useToasts } from "@twodb/app-kit";
import {
  Badge, Button, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger,
  Fab, IconButton, SidebarShell, useLargeViewport, type SidebarItem,
} from "@twodb/blocks";
import { Archive, Boxes, History, LayoutDashboard, MapPin, MoreHorizontal, PackageOpen, Plus, QrCode, RefreshCw, ScanLine, Settings, TriangleAlert } from "lucide-react";
import { useUnpack } from "./context.tsx";
import { DashboardPage } from "./pages/DashboardPage.tsx";
import { ItemsPage } from "./pages/ItemsPage.tsx";
import { ItemPage } from "./pages/ItemPage.tsx";
import { ItemEditor } from "./pages/ItemEditor.tsx";
import { LocationEditor, LocationPage, LocationsPage } from "./Places.tsx";
import { BatchPage, LabelsPage, PrintLabelsPage } from "./pages/Labels.tsx";
import { ActivityPage } from "./pages/ActivityPage.tsx";
import { ArchivedPage } from "./pages/ArchivedPage.tsx";
import { SettingsPage } from "./pages/SettingsPage.tsx";
import { ResolvePage } from "./pages/ResolvePage.tsx";
import { Loading, NotFound, Problem } from "./common.tsx";

export function Shell() {
  const { path, go, href, rows, error, retry, refresh, scan, query, above, notice, links, offline, openAccount, host } = useUnpack();
  const { toast } = useToasts(), [refreshing, setRefreshing] = useState(false), [online, setOnline] = useState(navigator.onLine);
  const large = useLargeViewport();
  useEffect(() => { const yes = () => setOnline(true), no = () => setOnline(false); window.addEventListener("online", yes); window.addEventListener("offline", no); return () => { window.removeEventListener("online", yes); window.removeEventListener("offline", no) } }, []);
  useEffect(() => { document.title = "Unpack · Inventory" }, []);
  useEffect(() => { if (query.get("scan") === "1") { go("/", true); scan() } }, [query.get("scan"), go, scan]);
  useKeys({ c: () => go("/items/new"), s: () => scan(), "g i": () => go("/items"), "g l": () => go("/locations"), "g a": () => go("/archive"), "g d": () => go("/") });
  const nav: SidebarItem[] = [
    { id: "/", label: "Home", icon: <LayoutDashboard />, active: path === "/" },
    { id: "/items", label: "Items", icon: <PackageOpen />, active: path.startsWith("/items") },
    { id: "/locations", label: "Places", icon: <MapPin />, active: path.startsWith("/locations") || path.startsWith("/places") },
    { id: "/labels", label: "Labels", icon: <QrCode />, active: path.startsWith("/labels") },
  ];
  const runRefresh = async () => { setRefreshing(true); try { await refresh(); toast("Inventory synced") } catch (e) { toast(messageOf(e), { tone: "error" }) } finally { setRefreshing(false) } };
  let content: React.ReactNode;
  const parts = path.replace(/\/+$/, "").split("/").filter(Boolean).map(decodeURIComponent);
  const first = parts[0] ?? "", id = parts[1], third = parts[2];
  if (!first) content = <DashboardPage />;
  else if (first === "items" && !id) content = <ItemsPage />;
  else if (first === "items" && id === "new") content = <ItemEditor key={queryKey(query)} />;
  else if (first === "items" && id && third === "edit") content = <ItemEditor key={id} id={id} />;
  else if (first === "items" && id) content = <ItemPage id={id} />;
  else if ((first === "locations" || first === "places") && !id) content = <LocationsPage />;
  else if ((first === "locations" || first === "places") && id === "new") content = <LocationEditor />;
  else if ((first === "locations" || first === "places") && id && third === "edit") content = <LocationEditor key={id} id={id} />;
  else if ((first === "locations" || first === "places") && id) content = <LocationPage id={id} />;
  else if (first === "labels" && id === "print") content = <PrintLabelsPage />;
  else if (first === "labels" && id === "batch" && third) content = <BatchPage id={third} />;
  else if (first === "labels") content = <LabelsPage />;
  else if (first === "activity") content = <ActivityPage />;
  else if (first === "archive" || first === "archived") content = <ArchivedPage />;
  else if (first === "settings" || first === "import-export") content = <SettingsPage />;
  else if (first === "c" && id) content = <ResolvePage code={id} />;
  else content = <NotFound kind="Page" back="/" />;
  return <SidebarShell
    sidebar={{
      title: "Unpack", logo: <Boxes />, items: nav, onSelect: (item) => go(item.id), activeId: nav.find((n) => n.active)?.id,
      resizable: true, toolbar: <Button width="full" variant="secondary" onClick={() => scan()}><ScanLine /> Scan anything</Button>,
    }}
    bottomBar={{
      label: "Unpack navigation",
      items: [
        { id: "/", label: "Home", icon: <LayoutDashboard />, active: path === "/", onSelect: () => go("/") },
        { id: "/items", label: "Items", icon: <PackageOpen />, active: path.startsWith("/items"), onSelect: () => go("/items") },
        { id: "scan", label: "Scan", icon: <ScanLine />, onSelect: () => scan() },
        { id: "/locations", label: "Places", icon: <MapPin />, active: path.startsWith("/locations") || path.startsWith("/places"), onSelect: () => go("/locations") },
        { id: "/labels", label: "Labels", icon: <QrCode />, active: path.startsWith("/labels"), onSelect: () => go("/labels") },
      ],
    }}
    way={[{ label: "Unpack", href: href("/"), onOpen: () => go("/") }, { label: titleOf(path, rows) }]}
    actions={<>
      {!online && !host.canWorkOffline ? <Badge tone="warning" icon={<TriangleAlert />}>Offline</Badge> : null}
      {large ? <IconButton label="Scan a barcode or QR" onClick={() => scan()}><ScanLine /></IconButton> : null}
      <DropdownMenu>
        <DropdownMenuTrigger asChild><IconButton label="Unpack menu"><MoreHorizontal /></IconButton></DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem onSelect={() => go("/activity")}><History /> Activity</DropdownMenuItem>
          <DropdownMenuItem onSelect={() => go("/archive")}><Archive /> Archived</DropdownMenuItem>
          <DropdownMenuItem onSelect={() => go("/settings")}><Settings /> Import & export</DropdownMenuItem>
          <DropdownMenuItem disabled={refreshing} onSelect={() => void runRefresh()}><RefreshCw className={refreshing ? "animate-spin" : ""} /> {refreshing ? "Syncing…" : "Sync"}</DropdownMenuItem>
          {links?.length || openAccount ? <DropdownMenuSeparator /> : null}
          {(links ?? []).map((link) => <DropdownMenuItem key={link.id} onSelect={link.onSelect}>{link.icon} {link.label}</DropdownMenuItem>)}
          {!links && openAccount ? <DropdownMenuItem onSelect={openAccount}><Settings /> Workspaces and sync</DropdownMenuItem> : null}
        </DropdownMenuContent>
      </DropdownMenu>
    </>}
  >
    <div className={`relative flex min-h-0 flex-1 flex-col ${large ? "pb-24" : "pb-28"}`}>
      {above}
      {offline ? <div className="typ-hint px-4 py-2">Using this device’s encrypted copy. Changes and photos will sync when the network returns.</div> : null}
      {notice}
      {error && !rows ? <Problem error={error} retry={retry} /> : !rows ? <Loading /> : <Suspense fallback={<Loading />}>{content}</Suspense>}
      <Fab label="Add item" icon={<Plus />} placement="container" position={large ? "bottom-right" : "above-bottom-bar"} onClick={() => go("/items/new")} />
    </div>
  </SidebarShell>;
}
function titleOf(path: string, rows: ReturnType<typeof useUnpack>["rows"]) {
  const parts = path.split("/").filter(Boolean).map(decodeURIComponent), first = parts[0], id = parts[1];
  if (first === "items" && id && id !== "new") return rows?.items.find((i) => i.id === id)?.name ?? (id === "new" ? "New item" : "Item");
  if ((first === "locations" || first === "places") && id && id !== "new") return rows?.locations.find((l) => l.id === id)?.name ?? "Place";
  return ({ items: "Items", locations: "Places", places: "Places", labels: "Labels", activity: "Activity", archive: "Archived", archived: "Archived", settings: "Import & export", c: "Scanned code" } as Record<string, string>)[first ?? ""] ?? "Dashboard";
}

function queryKey(query: URLSearchParams) { return `new:${query.toString()}` }
