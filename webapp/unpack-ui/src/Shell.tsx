import { HostProvider, messageOf, ToastProvider, useKeys, useToasts, type Me } from "@twodb/app-kit";
import { AppShell, AppShellBody, AppShellHeader, AppShellMain, Badge, BottomBar, Button, IconButton, Page, Sidebar, Spacer, Stack, Text, useLargeViewport } from "@twodb/blocks";
import { useQueryClient } from "@tanstack/react-query";
import { Archive, Barcode, Boxes, MapPin, Menu, PackageOpen, Plus, RefreshCw, Settings, TriangleAlert } from "lucide-react";
import { useCallback, useEffect, useMemo, useState, lazy, Suspense, type ReactNode } from "react";
import { Navigate, Route, Routes, useLocation, useNavigate, useParams } from "react-router";
import { UnpackProvider, useUnpack } from "./context.tsx";
import { inventoryData } from "./data.ts";
import { useOnline } from "./hooks.ts";
const ArchivedPage = lazy(() => import("./pages/ArchivedPage.tsx").then((m) => ({ default: m.ArchivedPage })));
const EditItemPage = lazy(() => import("./pages/EditItemPage.tsx").then((m) => ({ default: m.EditItemPage })));
const ItemPage = lazy(() => import("./pages/ItemPage.tsx").then((m) => ({ default: m.ItemPage })));
const ItemsPage = lazy(() => import("./pages/ItemsPage.tsx").then((m) => ({ default: m.ItemsPage })));
const LocationPage = lazy(() => import("./pages/LocationPage.tsx").then((m) => ({ default: m.LocationPage })));
const LocationsPage = lazy(() => import("./pages/LocationsPage.tsx").then((m) => ({ default: m.LocationsPage })));
const SettingsPage = lazy(() => import("./pages/SettingsPage.tsx").then((m) => ({ default: m.SettingsPage })));
import { CodeLookup } from "./parts/CodeLookup.tsx";
import { NewItemDialog } from "./parts/ItemForm.tsx";
import { useLocations, useRefresh } from "./hooks.ts";
import { LocationForm } from "./parts/LocationForm.tsx";
import type { Area, Host, LocationId } from "./types.ts";

export interface UnpackProps {
  /** Keep stable while the workspace is stable. */
  host: Host;
  me: Me;
  /** Unpack has no spaces; accepted for the shared app-kit website interface. */
  spaces?: unknown[];
  allSpaces?: unknown[];
  above?: ReactNode;
  links?: { id: string; label: string; icon: ReactNode; onSelect: () => void }[];
  ended?: (error: unknown) => void;
}

/** Requires app-kit's Router and QueryClientProvider, as Tacktick and Cord do. */
export function Unpack({ host, me, above, links, ended }: UnpackProps) {
  const data = useMemo(() => inventoryData(host), [host]);
  return (
    <HostProvider host={host}>
      <ToastProvider>
        <UnpackProvider host={host} data={data} me={me}><Frame above={above} links={links} ended={ended} /></UnpackProvider>
      </ToastProvider>
    </HostProvider>
  );
}

function Frame({ above, links = [], ended }: Pick<UnpackProps, "above" | "links" | "ended">) {
  const { host } = useHost();
  const client = useQueryClient();
  const large = useLargeViewport();
  const online = useOnline();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const { toast } = useToasts();
  const [menu, setMenu] = useState(false);
  const [adding, setAdding] = useState(false);
  const [code, setCode] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const go = useCallback((path: string) => { setMenu(false); void navigate(path); }, [navigate]);

  useEffect(() => host.onChange((areas: Area[]) => {
    if (!areas.length) return;
    const keys = new Set<string>();
    if (areas.includes("items")) ["items", "item"].forEach((k) => keys.add(k));
    if (areas.includes("locations")) ["locations", "location"].forEach((k) => keys.add(k));
    if (areas.includes("photos")) ["photos", "photo-file"].forEach((k) => keys.add(k));
    void client.invalidateQueries({ predicate: (query) => keys.has(query.queryKey[0] as string) });
  }), [client, host]);

  useEffect(() => { document.title = "Unpack · Inventory"; }, []);
  useKeys({ c: () => setAdding(true), b: () => setCode(true), "g i": () => go("/"), "g l": () => go("/locations"), "g a": () => go("/archived"), "g s": () => go("/settings") });

  const refresh = async () => {
    setRefreshing(true);
    try {
      await client.invalidateQueries();
    } catch (error) {
      ended?.(error);
      toast(messageOf(error), { tone: "error" });
    } finally {
      setRefreshing(false);
    }
  };

  const place = (path: string, label: string, icon: ReactNode, exact = false) => ({ id: path, label, icon, active: exact ? pathname === path : pathname === path || pathname.startsWith(`${path}/`), onSelect: () => go(path) });
  const nav = [place("/", "Items", <PackageOpen />, true), place("/locations", "Locations", <MapPin />), place("/archived", "Archived", <Archive />)];
  return (
    <AppShell>
      <AppShellBody>
        <Sidebar
          title="Unpack"
          logo={<Boxes />}
          variant="responsive"
          open={menu}
          onOpenChange={setMenu}
          resizable={false}
          toolbar={<Stack gap="sm">{above}<Button width="full" onClick={() => { setMenu(false); setAdding(true); }}><Plus /> Add item</Button><Button width="full" variant="secondary" onClick={() => { setMenu(false); setCode(true); }}><Barcode /> Find a code</Button></Stack>}
          items={nav}
          footerItems={[place("/settings", "Help & settings", <Settings />), ...links.map((link) => ({ ...link, active: false }))]}
        />
        <AppShellMain>
          <AppShellHeader bordered size="xl" inset="wide">
            {!large ? <IconButton label="Open navigation" size="lg" onClick={() => setMenu(true)}><Menu /></IconButton> : null}
            <div className="hidden min-w-0 sm:block"><Text as="h1" variant="heading" truncate>{titleOf(pathname)}</Text></div>
            <Spacer />
            {!online ? <Badge tone="warning" size="sm" icon={<TriangleAlert />}>Offline</Badge> : null}
            <IconButton label="Find a barcode or QR code" size="lg" onClick={() => setCode(true)}><Barcode /></IconButton>
            <IconButton label="Refresh inventory" size="lg" disabled={refreshing} onClick={() => void refresh()}><RefreshCw className={refreshing ? "animate-spin" : undefined} /></IconButton>
            {large ? <Button onClick={() => setAdding(true)}><Plus /> Add item</Button> : <IconButton label="Add item" size="lg" onClick={() => setAdding(true)}><Plus /></IconButton>}
          </AppShellHeader>
          <Stack as="main" grow fill>
            <Suspense fallback={<Page padding="lg"><Text variant="muted">Loading Unpack…</Text></Page>}>
            <Routes>
              <Route path="/" element={<ItemsPage onAdd={() => setAdding(true)} />} />
              <Route path="/items/:id" element={<ItemPage />} />
              <Route path="/items/:id/edit" element={<EditItemPage />} />
              <Route path="/locations" element={<LocationsPage />} />
              <Route path="/locations/:id" element={<LocationPage />} />
              <Route path="/locations/:id/edit" element={<EditLocationRoute />} />
              <Route path="/archived" element={<ArchivedPage />} />
              <Route path="/settings" element={<SettingsPage />} />
              <Route path="*" element={<Navigate to="/" replace />} />
            </Routes>
            </Suspense>
          </Stack>
          {!large ? <BottomBar label="Main places" items={[nav[0]!, nav[1]!, nav[2]!]} /> : null}
        </AppShellMain>
      </AppShellBody>
      {adding ? <NewItemDialog onClose={() => setAdding(false)} /> : null}
      {code ? <CodeLookup onClose={() => setCode(false)} /> : null}
    </AppShell>
  );
}

function EditLocationRoute() {
  const id = useParams().id;
  return <LocationEditor key={id} />;
}

function LocationEditor() {
  const id = useParams().id as LocationId | undefined;
  const navigate = useNavigate();
  const location = useLocations().data?.find((row) => row.id === id);
  const refresh = useRefresh();
  if (!id) return <Navigate to="/locations" replace />;
  if (!location) return <Page padding="lg"><Text variant="muted">Loading location editor…</Text><Button className="mt-3" onClick={() => navigate(`/locations/${id}`)}>Back to location</Button></Page>;
  return <LocationForm location={location} onCancel={() => navigate(`/locations/${id}`)} onSaved={() => { void refresh(); void navigate(`/locations/${id}`); }} />;
}

function titleOf(pathname: string): string {
  if (pathname.startsWith("/items/")) return pathname.endsWith("/edit") ? "Edit item" : "Item details";
  if (pathname.startsWith("/locations/")) return "Location";
  return ({ "/": "Inventory", "/locations": "Locations", "/archived": "Archived", "/settings": "Help & settings" } as Record<string, string>)[pathname] ?? "Unpack";
}

function useHost(): { host: Host } {
  return useUnpack();
}
