import { HostProvider, messageOf, ToastProvider, useKeys, useToasts, type Me, type Space } from "@twodb/app-kit";
import { Badge, Button, Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, IconButton, Page, SidebarShell, Stack, Text, type SidebarItem } from "@twodb/blocks";
import { useQueryClient } from "@tanstack/react-query";
import { BarChart3, Braces, CloudUpload, GitBranch, Globe2, History, LayoutDashboard, LayoutGrid, Plus, RefreshCw, Settings } from "lucide-react";
import { lazy, Suspense, useCallback, useEffect, useState, type ReactNode } from "react";
import { Navigate, Route, Routes, useLocation, useNavigate, useParams, useSearchParams } from "react-router";
import { PublishProvider, usePublish } from "./context.tsx";
import { useOnline, useRefresh, useSite, useSiteRef } from "./hooks.ts";
import { sitePath as scopedSitePath } from "./presentation.ts";
import { Loading, NotInScope } from "./parts/Status.tsx";
import type { Host } from "./types.ts";
const DashboardPage = lazy(() => import("./pages/DashboardPage.tsx").then((module) => ({ default: module.DashboardPage })));
const DeployPage = lazy(() => import("./pages/DeployPage.tsx").then((module) => ({ default: module.DeployPage })));
const OverviewPage = lazy(() => import("./pages/OverviewPage.tsx").then((module) => ({ default: module.OverviewPage })));
const ReleasesPage = lazy(() => import("./pages/ReleasesPage.tsx").then((module) => ({ default: module.ReleasesPage })));
const ReleaseDetailsPage = lazy(() => import("./pages/ReleaseDetailsPage.tsx").then((module) => ({ default: module.ReleaseDetailsPage })));
const ChannelsPage = lazy(() => import("./pages/ChannelsPage.tsx").then((module) => ({ default: module.ChannelsPage })));
const ConfigPage = lazy(() => import("./pages/ConfigPage.tsx").then((module) => ({ default: module.ConfigPage })));
const DomainsPage = lazy(() => import("./pages/DomainsPage.tsx").then((module) => ({ default: module.DomainsPage })));
const UsagePage = lazy(() => import("./pages/UsagePage.tsx").then((module) => ({ default: module.UsagePage })));
const SettingsPage = lazy(() => import("./pages/SettingsPage.tsx").then((module) => ({ default: module.SettingsPage })));

export interface PublishProps {
  host: Host;
  me: Me;
  spaces: Space[];
  allSpaces?: Space[];
  /** Outside the plugin when it runs as an older standalone website. */
  above?: ReactNode;
  links?: { id: string; label: string; icon: ReactNode; onSelect: () => void }[];
  ended?: (error: unknown) => void;
  base?: string;
}

export function Publish({ host, me, spaces, allSpaces = spaces, ended, base = "" }: PublishProps) {
  return <HostProvider host={host}><ToastProvider><PublishProvider host={host} me={me} spaces={spaces} allSpaces={allSpaces} base={base}><Frame ended={ended} /></PublishProvider></ToastProvider></HostProvider>;
}

const SITE_SECTIONS = [
  { suffix: "", label: "Overview", icon: <LayoutDashboard /> },
  { suffix: "deploy", label: "Deploy", icon: <CloudUpload /> },
  { suffix: "releases", label: "Releases", icon: <History /> },
  { suffix: "channels", label: "Previews", icon: <GitBranch /> },
  { suffix: "config", label: "Configuration", icon: <Braces /> },
  { suffix: "domains", label: "Domains", icon: <Globe2 /> },
  { suffix: "usage", label: "Usage", icon: <BarChart3 /> },
  { suffix: "settings", label: "Settings", icon: <Settings /> },
] as const;

/** The approved Publish particle's navigation, backed by the real contracts. */
function Frame({ ended }: Pick<PublishProps, "ended">) {
  const { host, spaces, base } = usePublish();
  const client = useQueryClient();
  const refresh = useRefresh();
  const online = useOnline();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const { toast } = useToasts();
  const [sections, setSections] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const go = useCallback((path: string) => { setSections(false); void navigate(base + path); }, [base, navigate]);
  useEffect(() => host.onChange(() => { void client.invalidateQueries({ predicate: ({ queryKey }) => queryKey[0] === "publish" && queryKey[1] !== "kernel.spaces" }); }), [client, host]);
  useKeys({ "g s": () => go("/") });
  const runRefresh = async () => {
    setRefreshing(true);
    try { await refresh(); } catch (error) { ended?.(error); toast(messageOf(error), { tone: "error" }); } finally { setRefreshing(false); }
  };
  const match = pathname.match(/^\/sites\/([^/]+)/);
  const siteId = match?.[1];
  const inSite = !!siteId;
  const suffix = pathname.slice(match?.[0].length ?? 0).replace(/^\//, "");
  const activeSection = SITE_SECTIONS.find((item) => item.suffix === (suffix.startsWith("releases") ? "releases" : suffix)) ?? SITE_SECTIONS[0];
  const currentSearch = new URLSearchParams(useLocation().search);
  const space = currentSearch.get("space") ?? undefined;
  const siteName = useSiteName(siteId, space);
  const navigation: SidebarItem[] = inSite ? SITE_SECTIONS.map((item) => {
    const path = scopedSitePath(pathname, space ?? null, item.suffix);
    const active = item.suffix === activeSection.suffix;
    return { id: path, label: item.label, icon: item.icon, active, onSelect: () => go(path) };
  }) : [];
  useEffect(() => { if (!inSite) document.title = "Websites · Publish · TwoDB"; }, [inSite]);
  const create = () => go("/?create=1");
  const deploy = () => go(scopedSitePath(pathname, space ?? null, "deploy"));
  return <>
    <SidebarShell
      defaultOpen={inSite}
      key={inSite ? "site" : "overview"}
      sidebar={{
        title: "Publish", logo: <Globe2 />, resizable: false, defaultWidth: 224,
        sections: inSite ? [{ id: "site", label: "Website", items: navigation }, { id: "all", items: [{ id: "/", label: "All websites", icon: <LayoutGrid />, onSelect: () => go("/") }] }] : [{ id: "sites", label: "Hosting", items: [{ id: "/", label: "Websites", icon: <LayoutGrid />, active: true }] }],
        activeId: inSite ? undefined : "/", onSelect: (item) => go(item.id),
        footer: <Stack gap="sm" padding="md" divider="top"><Text variant="caption">Static hosting, without the busywork.</Text><Badge size="sm" tone={online ? "success" : "warning"}>{online ? "All systems normal" : "Offline"}</Badge></Stack>,
      }}
      way={[{ label: "Publish", href: base + "/", onOpen: () => go("/") }, ...(inSite ? [{ label: siteName ?? "Website", href: base + pathname, onOpen: () => go(pathname) }, { label: activeSection.label }] : [{ label: "Websites" }])]}
      actions={<>{inSite ? <IconButton className="lg:hidden" label="Choose site section" onClick={() => setSections(true)}><LayoutGrid /></IconButton> : null}<IconButton label={refreshing ? "Refreshing Publish" : "Refresh Publish"} disabled={refreshing} onClick={() => void runRefresh()}><RefreshCw className={refreshing ? "animate-spin" : undefined} /></IconButton>{inSite ? <Button size="sm" onClick={deploy}><CloudUpload /> Deploy</Button> : <Button size="sm" onClick={create} disabled={!spaces.length}><Plus /> New site</Button>}</>}
    >
      <Suspense fallback={<Page width="wide"><Loading label="Loading Publish…" /></Page>}><Routes>
        <Route path="/" element={<OverviewPage />} />
        <Route path="/sites/:site" element={<SiteRoute section="dashboard" />} />
        <Route path="/sites/:site/deploy" element={<SiteRoute section="deploy" />} />
        <Route path="/sites/:site/releases" element={<SiteRoute section="releases" />} />
        <Route path="/sites/:site/releases/:release" element={<SiteRoute section="release" />} />
        <Route path="/sites/:site/channels" element={<SiteRoute section="channels" />} />
        <Route path="/sites/:site/config" element={<SiteRoute section="config" />} />
        <Route path="/sites/:site/domains" element={<SiteRoute section="domains" />} />
        <Route path="/sites/:site/usage" element={<SiteRoute section="usage" />} />
        <Route path="/sites/:site/settings" element={<SiteRoute section="settings" />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes></Suspense>
    </SidebarShell>
    <Dialog open={sections} onOpenChange={setSections}><DialogContent size="sm" scroll="body"><DialogHeader><DialogTitle>Publish sections</DialogTitle><DialogDescription>Choose any section without losing the selected site or space.</DialogDescription></DialogHeader><Stack as="nav" aria-label="All Publish sections" gap="sm">{navigation.map((item) => <Button key={item.id} variant={item.active ? "selected" : "ghost"} align="start" aria-current={item.active ? "page" : undefined} onClick={() => item.onSelect?.(item)}>{item.icon}{item.label}</Button>)}</Stack></DialogContent></Dialog>
  </>;
}


function useSiteName(id: string | undefined, space: string | undefined) {
  const ref = useSiteRef(id as import("./types.ts").SiteId | undefined, space as import("./types.ts").SpaceId | undefined);
  return useSite(ref).data?.site.name;
}

function SiteRoute({ section }: { section: "dashboard" | "deploy" | "releases" | "release" | "channels" | "config" | "domains" | "usage" | "settings" }) {
  const id = useParams().site;
  const [params] = useSearchParams();
  const { spaces } = usePublish();
  const { pathname } = useLocation();
  const requested = params.get("space");
  const space = requested ?? undefined;
  const ref = useSiteRef(id as import("./types.ts").SiteId | undefined, space as import("./types.ts").SpaceId | undefined);
  const inScope = !!space && spaces.some((s) => s.id === space);
  const query = useSite(inScope ? ref : null);
  const sitePath = useCallback((suffix = "") => scopedSitePath(pathname, space ?? null, suffix), [pathname, space]);
  useEffect(() => { document.title = `${query.data?.site.name ?? "Website"} · Publish · TwoDB`; }, [query.data]);
  if (!inScope) return <NotInScope />;
  const props = { siteQuery: query, ref: ref!, sitePath };
  switch (section) {
    case "dashboard": return <DashboardPage {...props} />;
    case "deploy": return <DeployPage {...props} />;
    case "releases": return <ReleasesPage {...props} />;
    case "release": return <ReleaseDetailsPage {...props} />;
    case "channels": return <ChannelsPage {...props} />;
    case "config": return <ConfigPage {...props} />;
    case "domains": return <DomainsPage {...props} />;
    case "usage": return <UsagePage {...props} />;
    case "settings": return <SettingsPage {...props} />;
  }
}
