import type { ConsolePluginContext } from "@twodb/plugin-sdk/browser";
import { useEffect, useState } from "react";
import { RefreshCw } from "lucide-react";
import { Button } from "@twodb/blocks";
import { RouterProvider, joinBasePath, useRouterState } from "./lib/router-context.js";
import { ShellChrome } from "./routes/shell/partials/ShellChrome.js";
import { AppHeader, type AppHeaderProps } from "./routes/shell/partials/AppHeader.js";
import { useSidebarToggle } from "./routes/shell/hooks/useSidebarToggle.js";
import { useDetailPanel } from "./routes/shell/hooks/useDetailPanel.js";
import { ConnectionDetailSidebar } from "./routes/connections/partials/ConnectionDetailSidebar.js";
import { Dashboard } from "./routes/dashboard/Dashboard.js";

type RouterRoute = { name: "dashboard" } | { name: "connection"; connection: string };

function decodeSegment(segment: string): string {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}

/** The host owns history and the router; this only maps its plugin-relative path. */
export function parseRouterRoute(routePath = "/"): RouterRoute {
  const pathOnly = routePath.split(/[?#]/, 1)[0] || "/";
  const segments = pathOnly.split("/").filter(Boolean);
  if (segments[0] === "connections" && segments[1]) return { name: "connection", connection: decodeSegment(segments[1]) };
  return { name: "dashboard" };
}

export const connectionPath = (name: string) => `/connections/${encodeURIComponent(name)}`;

export function RouterApp({ context }: { context: ConsolePluginContext }) {
  return (
    <RouterProvider host={context}>
      <div className="two-router-plugin">
        <RouterLayout route={parseRouterRoute(context.routePath)} />
      </div>
    </RouterProvider>
  );
}

// Kept separate so provider hooks always execute below the host boundary.
function RouterLayout({ route }: { route: RouterRoute }) {
  const { connections: conn, navigate } = useRouterState();
  const { connections } = conn;
  const [quotaSweep, setQuotaSweep] = useState<null | { ok: number; error: number; skipped: number }>(null);
  const { open: navOpen, toggle: toggleNav, setOpen: setNavOpen, overlay: navOverlay } = useSidebarToggle("two-router.nav-open");
  const { open: detailOpen, setOpen: setDetailOpen, toggle: toggleDetail } = useDetailPanel();

  const activeId = route.name === "connection" ? route.connection : "dashboard";
  const activeConnection = route.name === "connection" ? (connections.find((c) => c.name === route.connection) ?? null) : null;

  // Lazily pull models + usage for the detail sidebar when entering a connection page.
  useEffect(() => {
    if (activeConnection) void conn.loadModels(activeConnection.id);
  }, [activeConnection?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const refreshAllQuotas = async () => {
    setQuotaSweep(null);
    const result = await conn.refreshAllQuotas();
    if (result)
      setQuotaSweep({
        ok: result.results.filter((r) => r.status === "ok").length,
        error: result.results.filter((r) => r.status === "error").length,
        skipped: result.results.filter((r) => r.status === "skipped").length,
      });
  };

  const headerProps: AppHeaderProps = {
    title: activeConnection ? activeConnection.name : route.name === "connection" && !conn.loading ? "Connection not found" : "Dashboard",
    subtitle: "",
    connections,
    spaces: conn.spaces,
    providers: conn.providers,
    activeConnection,
    busy: conn.busy,
    oauthBusy: conn.busy,
    onCreate: (values) => void conn.create(values),
    onEdit: (id, values) =>
      void conn.patch(id, {
        name: values.name,
        spaceIds: values.spaceIds,
        baseUrl: values.baseUrl,
        defaultModel: values.defaultModel ?? null,
        apiKey: values.apiKey,
        config: values.config,
      }),
    onRefreshModels: (id) => void conn.refreshModelsFor(id),
    onRunOauth: conn.runOauth,
    onCompleteOauth: conn.completeOauth,
    actions: (
      <div className="flex items-center gap-2">
        {activeConnection ? (
          <Button size="sm" variant="ghost" className="lg:hidden" aria-label="Toggle connection details" aria-expanded={detailOpen} onClick={toggleDetail}>
            Details
          </Button>
        ) : null}
        {quotaSweep ? (
          <span className="hidden text-[11px] text-ink-muted sm:inline">
            {quotaSweep.ok} ok · {quotaSweep.error} failed · {quotaSweep.skipped} skipped
          </span>
        ) : null}
        <Button size="sm" variant="ghost" disabled={conn.busy} aria-label="Refresh quotas" onClick={() => void refreshAllQuotas()}>
          <RefreshCw className="size-3.5" />
          <span className="hidden sm:inline">Refresh quotas</span>
        </Button>
      </div>
    ),
  };

  return (
    <ShellChrome
      connections={connections}
      activeId={activeId}
      onSelect={(id) => {
        navigate(id === "dashboard" ? "/" : connectionPath(id));
        if (navOverlay) setNavOpen(false);
      }}
      navOpen={navOpen}
      onToggleNav={toggleNav}
      onNavOpenChange={setNavOpen}
      header={<AppHeader {...headerProps} />}
      sidebar={
        activeConnection ? (
          <ConnectionDetailSidebar
            connection={activeConnection}
            providerLabel={conn.providerLabel(activeConnection.provider)}
            spaceName={conn.spaceNames(activeConnection.spaceIds ?? [activeConnection.spaceId])}
            quotas={conn.quotas.filter((q) => q.connectionId === activeConnection.id)}
            usage={conn.usage[activeConnection.id] ?? null}
            models={conn.models[activeConnection.id] ?? null}
            busy={conn.busy}
            testResult={conn.tests[activeConnection.id] ?? null}
            open={detailOpen}
            onOpenChange={setDetailOpen}
            onTest={() => void conn.test(activeConnection.id)}
            onLoadModels={() => void conn.loadModels(activeConnection.id)}
            onRefreshModels={() => void conn.refreshModelsFor(activeConnection.id)}
            onRefreshQuotas={() => void conn.refreshQuotasFor(activeConnection.id)}
            onRemove={() => {
              void conn.remove(activeConnection.id).then(() => navigate("/"));
            }}
            onSetDefault={(modelId) => void conn.patch(activeConnection.id, { defaultModel: modelId })}
          />
        ) : undefined
      }
    >
      {conn.error ? (
        <p role="alert" className="px-4 pt-3 text-[13px] text-destructive sm:px-6">
          {conn.error}
        </p>
      ) : null}
      <Dashboard scope={route.name === "connection" ? route.connection : null} />
    </ShellChrome>
  );
}

export { joinBasePath };
