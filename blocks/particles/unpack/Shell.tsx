import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Badge, Button, Fab, IconButton, Input, MobileBottomNav, SidebarShell, Text, useLargeViewport } from "../../src";
import { Cable, CircuitBoard, Computer, Cpu, Hammer, LayoutDashboard, Package, Paintbrush, Plus, QrCode, ScanLine, Settings, Shapes, Warehouse } from "lucide-react";
import { categories, categoryNames, places } from "./mock";
import { binTitle } from "./Bins";
import { Offline } from "./show";
import { Toasts } from "../parts/toasts";
import unpackLogo from "./logo.png";
export const root = "/unpack";
const AsideContext = createContext<HTMLElement | null>(null);
const NO_BOX = { display: "contents" } as const;
export function Aside({ children }: { children: ReactNode }) {
  const aside = useContext(AsideContext);
  return aside ? createPortal(children, aside) : null;
}
const icons: Record<string, ReactNode> = { electronics: <CircuitBoard />, computer: <Computer />, cables: <Cable />, hardware: <Hammer />, tools: <Hammer />, art: <Paintbrush />, printing: <Shapes />, consumables: <Package />, other: <Cpu /> };
const nav = [{ path: "", label: "Home", icon: <LayoutDashboard /> }, { path: "/items", label: "Items", icon: <Package /> }, { path: "/places", label: "Places", icon: <Warehouse /> }, { path: "/settings", label: "Settings", icon: <Settings /> }];
export function Shell(props: { path: string; state: string | null; children: ReactNode }) {
  return <Toasts><Navigation {...props} /></Toasts>;
}
function Navigation({ path, state, children }: { path: string; state: string | null; children: ReactNode }) {
  const [page = root, search = ""] = path.split("?"); const q = new URLSearchParams(search); const selected = q.get("category");
  const [aside, setAside] = useState<HTMLElement | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const large = useLargeViewport();
  useEffect(() => { if (scrollRef.current) scrollRef.current.scrollTop = 0; }, [page]);
  const go = (next: string) => { window.location.hash = next; };
  const scan = () => go(`${root}?dialog=scan`);
  const inSettings = page.startsWith(`${root}/settings`) || page.startsWith(`${root}/labels`) || page.startsWith(`${root}/activity`);
  const placeMatch = page.match(/^\/unpack\/places\/([^/]+)$/);
  const matchedPlace = placeMatch && placeMatch[1] !== "new" ? places.find((p) => p.id === placeMatch[1]) : undefined;
  const binMatch = page.match(/^\/unpack\/bins\/([^/]+)$/);
  const matchedBinName = binMatch ? binTitle(binMatch[1]!) : undefined;
  const title = page === root ? "Home" : matchedBinName ? matchedBinName : page.includes("/bins/") ? "Bin" : page.includes("/items/") ? "Item details" : matchedPlace ? matchedPlace.name : page.includes("/places/") ? "Place" : page.includes("/labels/print") ? "Print labels" : inSettings ? "Settings" : nav.find((n) => n.path === page.slice(root.length))?.label ?? "Unpack";
  const fab = fabFor(page, root, q);
  return <AsideContext.Provider value={aside}><SidebarShell
    sidebar={{ title: "Unpack", logo: <img src={unpackLogo} alt="" className="size-6 rounded-md object-cover" />, defaultWidth: 236, resizable: false,
      items: nav.map((n) => ({ id: `${root}${n.path}`, label: n.label, icon: n.icon })),
      sections: [{ id: "categories", label: "Categories", items: categories.map((id) => ({ id: `${root}/items?category=${id}`, label: categoryNames[id]!, icon: icons[id] })) }],
      toolbar: <Button width="full" variant="secondary" onClick={scan}><ScanLine /> Scan anything</Button>,
      activeId: selected ? `${root}/items?category=${selected}` : page.startsWith(`${root}/bins`) ? root : inSettings ? `${root}/settings` : page, onSelect: (item) => go(item.id),
    }}
    bottomBar={
      <MobileBottomNav
        label="Unpack navigation"
        variant="docked"
        size="md"
        items={[
          { id: `${root}`, label: "Home", icon: <LayoutDashboard />, active: page === root || page.startsWith(`${root}/bins`), onSelect: () => go(root) },
          { id: `${root}/items`, label: "Items", icon: <Package />, active: page.startsWith(`${root}/items`), onSelect: () => go(`${root}/items`) },
          { id: "scan", label: "Scan", icon: <ScanLine />, action: true, prominent: true, onSelect: scan },
          { id: `${root}/places`, label: "Places", icon: <Warehouse />, active: page.startsWith(`${root}/places`), onSelect: () => go(`${root}/places`) },
          { id: `${root}/settings`, label: "Settings", icon: <Settings />, active: inSettings, onSelect: () => go(`${root}/settings`) },
        ]}
      />
    }
    way={[{ label: "Unpack", href: `#${root}` }, { label: title }]}
    contentScroll="hidden"
    actions={large ? <IconButton label="Scan inventory" onClick={scan}><ScanLine /></IconButton> : undefined}
    aside={<div ref={setAside} style={NO_BOX} />}
  ><div className="relative flex min-h-0 flex-1 flex-col overflow-hidden"><div ref={scrollRef} data-slot="unpack-scroll" className={`min-h-0 flex-1 overflow-y-auto overscroll-y-contain ${fab ? (large ? "pb-24" : "pb-20") : ""}`}><Offline state={state} />{children}</div>{fab ? <Fab label={fab.label} icon={<Plus />} placement="container" position="bottom-right" onClick={() => go(fab.to)}>{fab.label}</Fab> : null}</div></SidebarShell></AsideContext.Provider>;
}
function fabFor(page: string, base: string, q: URLSearchParams): { label: string; to: string } | null {
  const parts = page.slice(base.length).split("/").filter(Boolean);
  const first = parts[0] ?? "", id = parts[1], third = parts[2];
  if (id === "new" || third === "edit" || first === "labels" || first === "activity" || first === "settings" || first === "c") return null;
  if (first === "bins" && id) {
    if (q.get("dialog") === "add-bin-item") return null;
    return { label: "Add item", to: `${base}/bins/${id}?dialog=add-bin-item` };
  }
  if (first === "places" && !id) {
    if (q.get("dialog") === "add-room" || q.get("dialog") === "add-rack") return null;
    return { label: "Add room", to: `${base}/places?dialog=add-room` };
  }
  if (first === "places" && id) {
    const place = places.find((p) => p.id === id);
    if (place?.kind === "room") {
      if (q.get("dialog") === "edit-room" || q.get("dialog") === "add-rack") return null;
      return { label: "Add rack", to: `${base}/places/${id}?dialog=add-rack` };
    }
    if (place?.kind === "rack" && (q.get("dialog") === "edit-rack" || q.get("dialog") === "duplicate-rack")) return null;
    return { label: "Add item", to: `${base}/items/new?loc=${id}` };
  }
  return { label: "Add item", to: `${base}/items/new` };
}
export function Search({ value = "", onChange }: { value?: string; onChange?: (value: string) => void }) { return <Input aria-label="Search inventory" value={value} onChange={(e) => onChange?.(e.target.value)} placeholder="Search names, labels, tags and specs…" />; }
export function PlacePath({ ids }: { ids: string }) { return <Text variant="caption">{ids || "Unplaced"}</Text>; }
export function Label({ code }: { code: string | null }) { return code ? <Badge size="sm" tone="neutral" icon={<QrCode />}>{code}</Badge> : <Badge size="sm" tone="warning">Unlabeled</Badge>; }
