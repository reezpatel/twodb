import { HostProvider, messageOf, ToastProvider, useKeys, useToasts, type Me, type Space } from "@twodb/app-kit";
import { AppShell, AppShellBody, AppShellHeader, AppShellMain, Badge, BottomBar, Button, type BottomBarItem, Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, IconButton, Sidebar, Stack, Text, useLargeViewport, type SidebarItem } from "@twodb/blocks";
import { useQueryClient } from "@tanstack/react-query";
import { BarChart3, Braces, CloudUpload, GitBranch, Globe2, History, LayoutDashboard, Menu, MoreHorizontal, Plus, RefreshCw, Settings, TriangleAlert } from "lucide-react";
import { createElement, lazy, Suspense, useCallback, useEffect, useState, type ReactNode } from "react";
import { Navigate, Route, Routes, useLocation, useNavigate, useParams, useSearchParams } from "react-router";
import { PublishProvider, usePublish } from "./context.tsx";
import { useOnline, useRefresh, useSite, useSiteRef } from "./hooks.ts";
import { sitePath as scopedSitePath } from "./presentation.ts";
import { Loading, NotInScope } from "./parts/Status.tsx";
import type { Host } from "./types.ts";

const OverviewPage = lazy(() => import("./pages/OverviewPage.tsx").then((m) => ({ default: m.OverviewPage })));
const DashboardPage = lazy(() => import("./pages/DashboardPage.tsx").then((m) => ({ default: m.DashboardPage })));
const DeployPage = lazy(() => import("./pages/DeployPage.tsx").then((m) => ({ default: m.DeployPage })));
const ReleasesPage = lazy(() => import("./pages/ReleasesPage.tsx").then((m) => ({ default: m.ReleasesPage })));
const ReleaseDetailsPage = lazy(() => import("./pages/ReleaseDetailsPage.tsx").then((m) => ({ default: m.ReleaseDetailsPage })));
const ChannelsPage = lazy(() => import("./pages/ChannelsPage.tsx").then((m) => ({ default: m.ChannelsPage })));
const ConfigPage = lazy(() => import("./pages/ConfigPage.tsx").then((m) => ({ default: m.ConfigPage })));
const DomainsPage = lazy(() => import("./pages/DomainsPage.tsx").then((m) => ({ default: m.DomainsPage })));
const UsagePage = lazy(() => import("./pages/UsagePage.tsx").then((m) => ({ default: m.UsagePage })));
const SettingsPage = lazy(() => import("./pages/SettingsPage.tsx").then((m) => ({ default: m.SettingsPage })));

export interface PublishProps {
  host: Host;
  me: Me;
  spaces: Space[];
  allSpaces?: Space[];
  above?: ReactNode;
  links?: { id: string; label: string; icon: ReactNode; onSelect: () => void }[];
  ended?: (error: unknown) => void;
}

/** Requires app-kit's Router and QueryClientProvider. Key it by workspace + selected spaces. */
export function Publish({ host, me, spaces, allSpaces = spaces, above, links, ended }: PublishProps) {
  return <HostProvider host={host}><ToastProvider><PublishProvider host={host} me={me} spaces={spaces} allSpaces={allSpaces}><Frame above={above} links={links} ended={ended} /></PublishProvider></ToastProvider></HostProvider>;
}

const SITE_SECTIONS = [
  { suffix: "", label: "Dashboard", icon: LayoutDashboard, active: (path: string) => /^\/sites\/[^/]+$/.test(path) },
  { suffix: "deploy", label: "Deploy", icon: CloudUpload, active: (path: string) => path.endsWith("/deploy") },
  { suffix: "releases", label: "Releases", icon: History, active: (path: string) => /\/releases(?:\/|$)/.test(path) },
  { suffix: "channels", label: "Channels & previews", icon: GitBranch, active: (path: string) => path.endsWith("/channels") },
  { suffix: "config", label: "Configuration", icon: Braces, active: (path: string) => path.endsWith("/config") },
  { suffix: "domains", label: "Domains & DNS", icon: Globe2, active: (path: string) => path.endsWith("/domains") },
  { suffix: "usage", label: "Usage & analytics", icon: BarChart3, active: (path: string) => path.endsWith("/usage") },
  { suffix: "settings", label: "Settings", icon: Settings, active: (path: string) => path.endsWith("/settings") },
] as const;

function Frame({ above, links = [], ended }: Pick<PublishProps, "above" | "links" | "ended">) {
  const { host } = usePublish();
  const client = useQueryClient();
  const refresh = useRefresh();
  const large = useLargeViewport();
  const online = useOnline();
  const navigate = useNavigate();
  const { pathname, search } = useLocation();
  const { toast } = useToasts();
  const [menu, setMenu] = useState(false);
  const [sections, setSections] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const space = new URLSearchParams(search).get("space");
  const go = useCallback((path: string) => { setMenu(false); setSections(false); void navigate(path); }, [navigate]);
  useEffect(() => host.onChange(() => { void client.invalidateQueries({ predicate: ({ queryKey }) => queryKey[0] === "publish" }); }), [client, host]);
  useEffect(() => { document.title = pathname === "/" ? "Publish · Static websites" : `${titleOf(pathname)} · Publish`; }, [pathname]);
  useEffect(() => { if (large) setSections(false); }, [large]);
  useKeys({ "g s": () => go("/"), "g d": () => pathname.startsWith("/sites/") ? go(scopedSitePath(pathname, space)) : undefined });
  const runRefresh = async () => {
    setRefreshing(true);
    try { await refresh(); } catch (error) { ended?.(error); toast(messageOf(error), { tone: "error" }); } finally { setRefreshing(false); }
  };
  const site = pathname.startsWith("/sites/");
  const place = (path: string, label: string, icon: ReactNode, exact = false): SidebarItem & BottomBarItem => ({ id: path, label, icon, active: exact ? pathname === new URL(path, "https://publish.local").pathname : pathname === path.split("?")[0] || pathname.startsWith(`${path.split("?")[0]}/`), onSelect: () => go(path) });
  const overview = place("/", "Sites", <LayoutDashboard />, true);
  const active = place("/?status=active", "Active", <Globe2 />);
  const attention = place("/?health=failed", "Attention", <TriangleAlert />);
  active.active = pathname === "/" && new URLSearchParams(search).get("status") === "active";
  attention.active = pathname === "/" && new URLSearchParams(search).get("health") === "failed";
  const navigation = site ? siteNavigation(pathname, space, go) : [];
  const mobile: BottomBarItem[] = site ? [
    ...navigation.slice(0, 3).map((item) => ({ id: `mobile-${item.id}`, label: String(item.label), icon: item.icon, active: item.active, onSelect: () => item.onSelect?.(item) })),
    { id: "more-site-sections", label: "More", icon: <MoreHorizontal />, active: navigation.slice(3).some((item) => item.active), onSelect: () => setSections(true) },
  ] : [overview, active, attention];
  const activeSection = SITE_SECTIONS.find((item) => item.active(pathname));
  return <AppShell><AppShellBody>
    <Sidebar title="Publish" logo={<Globe2 />} variant="responsive" open={menu} onOpenChange={setMenu} resizable={false} toolbar={<Stack gap="md">{above}<Button width="full" onClick={() => go("/")}><Plus /> New or manage sites</Button><Text variant="hint">Static hosting · online workspace</Text></Stack>} items={[overview, ...navigation]} footerItems={[...links.map((link) => ({ ...link, active: false }))]} />
    <AppShellMain>
      <a href="#publish-content" className="sr-only z-50 bg-paper p-3 text-ink focus:not-sr-only focus:absolute">Skip to content</a>
      <AppShellHeader bordered size="xl" inset="wide">{!large ? <IconButton label="Open navigation" size="lg" onClick={() => setMenu(true)}><Menu /></IconButton> : null}<Stack gap="xs" grow><Text as="h1" variant="heading" truncate>{titleOf(pathname)}</Text><Text variant="hint" className="hidden sm:block">{site ? "One site · one explicit space scope" : "Across your selected spaces"}</Text></Stack>{!online ? <Badge tone="warning" size="sm" icon={<TriangleAlert />}>Offline</Badge> : <Badge tone="success" size="sm" className="hidden sm:inline-flex">Online</Badge>}<IconButton label={refreshing ? "Refreshing Publish" : "Refresh Publish"} size="lg" disabled={refreshing} onClick={() => void runRefresh()}><RefreshCw className={refreshing ? "animate-spin" : undefined} /></IconButton></AppShellHeader>
      <Stack as="main" id="publish-content" tabIndex={-1} grow fill aria-label="Publish content"><Suspense fallback={<Loading label="Loading Publish…" />}><Routes>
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
      </Routes></Suspense></Stack>
      {!large ? <BottomBar label={site ? "Site sections" : "Main places"} items={mobile} /> : null}
    </AppShellMain>
  </AppShellBody>
  <Dialog open={sections} onOpenChange={setSections}><DialogContent size="sm" scroll="body"><DialogHeader><DialogTitle>Site sections</DialogTitle><DialogDescription>{activeSection ? `Currently viewing ${activeSection.label}. ` : ""}Choose any section without losing this site’s space.</DialogDescription></DialogHeader><Stack as="nav" aria-label="All site sections" gap="sm">{navigation.map((item) => <Button key={item.id} variant={item.active ? "selected" : "ghost"} align="start" aria-current={item.active ? "page" : undefined} onClick={() => item.onSelect?.(item)}>{item.icon}{item.label}</Button>)}</Stack></DialogContent></Dialog>
  </AppShell>;
}

function siteNavigation(pathname: string, space: string | null, go: (path: string) => void): SidebarItem[] {
  return SITE_SECTIONS.map(({ suffix, label, icon, active: isActive }) => {
    const path = scopedSitePath(pathname, space, suffix);
    const active = isActive(pathname);
    return { id: path, label, icon: createElement(icon), active, onSelect: () => go(path) };
  });
}

function SiteRoute({ section }: { section: "dashboard" | "deploy" | "releases" | "release" | "channels" | "config" | "domains" | "usage" | "settings" }) {
  const id = useParams().site;
  const [params] = useSearchParams();
  const { spaces } = usePublish();
  const { pathname } = useLocation();
  const requested = params.get("space");
  // The overview always supplies the explicit space. A bare opaque id is not enough to make an unscoped request.
  const space = requested ?? undefined;
  const ref = useSiteRef(id as import("./types.ts").SiteId | undefined, space as import("./types.ts").SpaceId | undefined);
  const inScope = !!space && spaces.some((s) => s.id === space);
  const query = useSite(inScope ? ref : null);
  const sitePath = useCallback((suffix = "") => scopedSitePath(pathname, space, suffix), [pathname, space]);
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

function titleOf(pathname: string): string {
  if (pathname === "/") return "Websites";
  if (pathname.endsWith("/deploy")) return "Deploy build";
  if (/\/releases\/[^/]+$/.test(pathname)) return "Release details";
  if (pathname.endsWith("/releases")) return "Releases";
  if (pathname.endsWith("/channels")) return "Channels & previews";
  if (pathname.endsWith("/config")) return "Configuration";
  if (pathname.endsWith("/domains")) return "Domains & DNS";
  if (pathname.endsWith("/usage")) return "Usage & analytics";
  if (pathname.endsWith("/settings")) return "Site settings";
  return "Site dashboard";
}
