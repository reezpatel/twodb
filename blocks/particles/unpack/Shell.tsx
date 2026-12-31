import { Badge, Button, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger, Fab, IconButton, Input, SidebarShell, Text, useLargeViewport } from "../../src";
import { Archive, Cable, CircuitBoard, Computer, Cpu, Hammer, History, LayoutDashboard, MoreHorizontal, Package, Paintbrush, Plus, QrCode, RefreshCw, ScanLine, Settings2, Shapes, Warehouse } from "lucide-react";
import type { ReactNode } from "react";
import { categories, categoryNames } from "./mock";
import { Offline } from "./show";
import { Toasts, useToast } from "../parts/toasts";
export const root = "/unpack";
const icons: Record<string, ReactNode> = { electronics: <CircuitBoard />, computer: <Computer />, cables: <Cable />, hardware: <Hammer />, tools: <Hammer />, art: <Paintbrush />, printing: <Shapes />, consumables: <Package />, other: <Cpu /> };
const nav = [{ path: "", label: "Home", icon: <LayoutDashboard /> }, { path: "/items", label: "Items", icon: <Package /> }, { path: "/places", label: "Places", icon: <Warehouse /> }, { path: "/labels", label: "Labels", icon: <QrCode /> }];
export function Shell(props: { path: string; state: string | null; children: ReactNode }) {
  return <Toasts><Navigation {...props} /></Toasts>;
}
function Navigation({ path, state, children }: { path: string; state: string | null; children: ReactNode }) {
  const [page = root, search = ""] = path.split("?"); const q = new URLSearchParams(search); const selected = q.get("category");
  const large = useLargeViewport(), toast = useToast();
  const go = (next: string) => { window.location.hash = next; };
  const scan = () => go(`${root}?dialog=scan`);
  const title = page === root ? "Home" : page.includes("/items/") ? "Item details" : page.includes("/places/") ? "Place" : page.includes("/labels/") ? "Print labels" : nav.find((n) => n.path === page.slice(root.length))?.label ?? (page.includes("archived") ? "Archive" : page.includes("settings") ? "Import & export" : "Unpack");
  return <SidebarShell
    sidebar={{ title: "Unpack", logo: <Package />, defaultWidth: 236, resizable: false,
      items: nav.map((n) => ({ id: `${root}${n.path}`, label: n.label, icon: n.icon })),
      sections: [{ id: "categories", label: "Categories", items: categories.map((id) => ({ id: `${root}/items?category=${id}`, label: categoryNames[id]!, icon: icons[id] })) }],
      toolbar: <Button width="full" variant="secondary" onClick={scan}><ScanLine /> Scan anything</Button>,
      activeId: selected ? `${root}/items?category=${selected}` : page, onSelect: (item) => go(item.id),
    }}
    bottomBar={{ label: "Unpack navigation", items: [
      { id: `${root}`, label: "Home", icon: <LayoutDashboard />, active: page === root, onSelect: () => go(root) },
      { id: `${root}/items`, label: "Items", icon: <Package />, active: page.startsWith(`${root}/items`), onSelect: () => go(`${root}/items`) },
      { id: "scan", label: "Scan", icon: <ScanLine />, onSelect: scan },
      { id: `${root}/places`, label: "Places", icon: <Warehouse />, active: page.startsWith(`${root}/places`), onSelect: () => go(`${root}/places`) },
      { id: `${root}/labels`, label: "Labels", icon: <QrCode />, active: page.startsWith(`${root}/labels`), onSelect: () => go(`${root}/labels`) },
    ] }}
    way={[{ label: "Unpack", href: `#${root}` }, { label: title }]}
    actions={<>
      {large ? <IconButton label="Scan inventory" onClick={scan}><ScanLine /></IconButton> : null}
      <DropdownMenu><DropdownMenuTrigger asChild><IconButton label="Unpack menu"><MoreHorizontal /></IconButton></DropdownMenuTrigger><DropdownMenuContent align="end">
        <DropdownMenuItem onSelect={() => go(`${root}/activity`)}><History /> Activity</DropdownMenuItem>
        <DropdownMenuItem onSelect={() => go(`${root}/archived`)}><Archive /> Archived</DropdownMenuItem>
        <DropdownMenuItem onSelect={() => go(`${root}/settings`)}><Settings2 /> Import & export</DropdownMenuItem>
        <DropdownMenuItem onSelect={() => toast("Inventory synced")}><RefreshCw /> Sync</DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={() => toast("Workspace selection belongs to the hub", "info")}><Package /> TwoDB</DropdownMenuItem>
      </DropdownMenuContent></DropdownMenu>
    </>}
  ><Offline state={state} /><div className={`relative flex min-h-0 flex-1 flex-col ${large ? "pb-24" : "pb-28"}`}>{children}<Fab label="Add item" icon={<Plus />} placement="container" position={large ? "bottom-right" : "above-bottom-bar"} onClick={() => go(`${root}/items/new`)} /></div></SidebarShell>;
}
export function Search({ value = "", onChange }: { value?: string; onChange?: (value: string) => void }) { return <Input aria-label="Search inventory" value={value} onChange={(e) => onChange?.(e.target.value)} placeholder="Search names, labels, tags and specs…" />; }
export function PlacePath({ ids }: { ids: string }) { return <Text variant="caption">{ids || "Unplaced"}</Text>; }
export function Label({ code }: { code: string | null }) { return code ? <Badge size="sm" tone="neutral" icon={<QrCode />}>{code}</Badge> : <Badge size="sm" tone="warning">Unlabeled</Badge>; }
