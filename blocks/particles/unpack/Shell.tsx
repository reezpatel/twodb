import { Badge, Button, IconButton, Input, SidebarShell, Text } from "../../src";
import { Archive, Cable, CircuitBoard, Computer, Cpu, Hammer, History, LayoutDashboard, Package, Paintbrush, Plus, QrCode, ScanLine, Settings2, Shapes, Warehouse } from "lucide-react";
import type { ReactNode } from "react";
import { categories, categoryNames } from "./mock";
import { Offline } from "./show";
import { Toasts } from "../parts/toasts";
export const root = "/unpack";
const icons: Record<string, ReactNode> = { electronics: <CircuitBoard />, computer: <Computer />, cables: <Cable />, hardware: <Hammer />, tools: <Hammer />, art: <Paintbrush />, printing: <Shapes />, consumables: <Package />, other: <Cpu /> };
const nav = [{ path: "", label: "Home", icon: <LayoutDashboard /> }, { path: "/items", label: "Items", icon: <Package /> }, { path: "/places", label: "Places", icon: <Warehouse /> }, { path: "/labels", label: "Labels", icon: <QrCode /> }, { path: "/activity", label: "Activity", icon: <History /> }];
export function Shell({ path, state, children }: { path: string; state: string | null; children: ReactNode }) {
  const [page = root, search = ""] = path.split("?"); const q = new URLSearchParams(search); const selected = q.get("category");
  const go = (next: string) => { window.location.hash = next; };
  const title = page === root ? "Home" : page.includes("/items/") ? "Item details" : page.includes("/places/") ? "Place" : page.includes("/labels/") ? "Print labels" : nav.find((n) => n.path === page.slice(root.length))?.label ?? (page.includes("archived") ? "Archive" : page.includes("settings") ? "Import & export" : "Unpack");
  return <Toasts><SidebarShell
    sidebar={{ title: "Unpack", logo: <Package />, defaultWidth: 236, resizable: false,
      actions: [{ label: "Add item", icon: <Plus />, onClick: () => go(`${root}/items/new`) }],
      items: nav.map((n) => ({ id: `${root}${n.path}`, label: n.label, icon: n.icon })),
      sections: [{ id: "categories", label: "Categories", items: categories.map((id) => ({ id: `${root}/items?category=${id}`, label: categoryNames[id]!, icon: icons[id] })) }],
      footerItems: [{ id: `${root}/archived`, label: "Archive", icon: <Archive /> }, { id: `${root}/settings`, label: "Import & export", icon: <Settings2 /> }],
      activeId: selected ? `${root}/items?category=${selected}` : page, onSelect: (item) => go(item.id),
    }}
    way={[{ label: "Unpack", href: `#${root}` }, { label: title }]}
    actions={<><IconButton label="Scan inventory" onClick={() => go(`${page}?dialog=scan`)}><ScanLine /></IconButton><Button size="sm" onClick={() => go(`${root}/items/new`)}><Plus /> Add item</Button></>}
  ><Offline state={state} />{children}</SidebarShell></Toasts>;
}
export function Search({ value = "", onChange }: { value?: string; onChange?: (value: string) => void }) { return <Input aria-label="Search inventory" value={value} onChange={(e) => onChange?.(e.target.value)} placeholder="Search names, labels, tags and specs…" />; }
export function PlacePath({ ids }: { ids: string }) { return <Text variant="caption">{ids || "Unplaced"}</Text>; }
export function Label({ code }: { code: string | null }) { return code ? <Badge size="sm" tone="neutral" icon={<QrCode />}>{code}</Badge> : <Badge size="sm" tone="warning">Unlabeled</Badge>; }
