import { Suspense, useEffect, useState } from "react";
import { messageOf, useKeys, useToasts } from "@twodb/app-kit";
import { Badge, Button, IconButton, SidebarShell, Stack, Text, type SidebarItem} from "@twodb/blocks";
import { Archive, Boxes, History, LayoutDashboard, MapPin, PackageOpen, Plus, QrCode, RefreshCw, ScanLine, Settings, TriangleAlert } from "lucide-react";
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
  useEffect(() => { const yes = () => setOnline(true), no = () => setOnline(false); window.addEventListener("online", yes); window.addEventListener("offline", no); return () => { window.removeEventListener("online", yes); window.removeEventListener("offline", no) } }, []);
  useEffect(() => { document.title = "Unpack · Inventory" }, []);
  useEffect(() => { if (query.get("scan") === "1") { go("/", true); scan() } }, [query.get("scan"), go, scan]);
  useKeys({ c: () => go("/items/new"), s: () => scan(), "g i": () => go("/items"), "g l": () => go("/locations"), "g a": () => go("/archive"), "g d": () => go("/") });
  const nav: SidebarItem[] = [
    { id: "/", label: "Dashboard", icon: <LayoutDashboard />, active: path === "/" },
    { id: "/items", label: "Items", icon: <PackageOpen />, active: path.startsWith("/items") },
    { id: "/locations", label: "Places", icon: <MapPin />, active: path.startsWith("/locations") || path.startsWith("/places") },
    { id: "/labels", label: "Labels", icon: <QrCode />, active: path.startsWith("/labels") },
    { id: "/activity", label: "Activity", icon: <History />, active: path.startsWith("/activity") },
  ];
  const footer: SidebarItem[] = [
    { id: "/archive", label: "Archived", icon: <Archive /> },
    { id: "/settings", label: "Import & export", icon: <Settings /> },
    ...(links ?? []),
    ...(!links && openAccount ? [{ id: "account", label: "Workspaces and sync", icon: <Settings /> }] : []),
  ];
  const runRefresh = async () => { setRefreshing(true); try { await refresh(); toast("Inventory refreshed") } catch (e) { toast(messageOf(e), { tone: "error" }) } finally { setRefreshing(false) } };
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
  return <SidebarShell sidebar={{ title: "Unpack", logo: <Boxes />, items: nav, onSelect: (item) => item.id.startsWith("/") ? go(item.id) : item.id === "account" ? openAccount?.() : links?.find((l) => l.id === item.id)?.onSelect(), activeId: path.startsWith("/archive") || path.startsWith("/archived") ? "/archive" : path.startsWith("/settings") ? "/settings" : nav.find((n) => n.active)?.id, footerItems: footer, resizable: true, toolbar: <Stack gap="sm">{above}<Button width="full" onClick={() => go("/items/new")}><Plus /> Add item</Button><Button width="full" variant="secondary" onClick={() => scan()}><ScanLine /> Scan anything</Button></Stack> }} way={[{ label: "Unpack", href: href("/"), onOpen: () => go("/") }, { label: titleOf(path, rows) }]} actions={<>{!online && !host.canWorkOffline ? <Badge tone="warning" icon={<TriangleAlert />}>Offline</Badge> : null}<IconButton label="Scan a barcode or QR" onClick={() => scan()}><ScanLine /></IconButton><IconButton label="Refresh inventory" disabled={refreshing} onClick={() => void runRefresh()}><RefreshCw className={refreshing ? "animate-spin" : ""} /></IconButton></>}>
    {offline ? <Text variant="hint">Using this device’s encrypted copy. Changes and photos will sync when the network returns.</Text> : null}
    {notice}
    {error && !rows ? <Problem error={error} retry={retry} /> : !rows ? <Loading /> : <Suspense fallback={<Loading />}>{content}</Suspense>}
  </SidebarShell>;
}
function titleOf(path: string, rows: ReturnType<typeof useUnpack>["rows"]) {
  const parts = path.split("/").filter(Boolean).map(decodeURIComponent), first = parts[0], id = parts[1];
  if (first === "items" && id && id !== "new") return rows?.items.find((i) => i.id === id)?.name ?? (id === "new" ? "New item" : "Item");
  if ((first === "locations" || first === "places") && id && id !== "new") return rows?.locations.find((l) => l.id === id)?.name ?? "Place";
  return ({ items: "Items", locations: "Places", places: "Places", labels: "Labels", activity: "Activity", archive: "Archived", archived: "Archived", settings: "Import & export", c: "Scanned code" } as Record<string, string>)[first ?? ""] ?? "Dashboard";
}


function queryKey(query: URLSearchParams) { return `new:${query.toString()}` }
