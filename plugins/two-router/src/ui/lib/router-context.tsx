import type { ConsolePluginContext } from "@twodb/plugin-sdk/browser";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createContext, useContext, useMemo, type ReactNode } from "react";
import { createRouterClient, type RouterClient } from "./router-client.js";
import { useConnections } from "../routes/connections/hooks/useConnections.js";

interface RouterState {
  host: ConsolePluginContext;
  client: RouterClient;
  connections: ReturnType<typeof useConnections>;
  basePath: string;
  navigate: (path: string) => void;
}

/** Exported for tests/stories that need to feed a mock value. */
export const RouterContext = createContext<RouterState | null>(null);

/** One QueryClient per mounted plugin view; the host recreates the view on workspace/Space/user changes. */
export function RouterProvider({ host, children }: { host: ConsolePluginContext; children: ReactNode }) {
  const queryClient = useMemo(() => new QueryClient({ defaultOptions: { queries: { retry: 1, refetchOnWindowFocus: false, staleTime: 15_000 } } }), []);
  return (
    <QueryClientProvider client={queryClient}>
      <RouterProviderInner host={host}>{children}</RouterProviderInner>
    </QueryClientProvider>
  );
}

function RouterProviderInner({ host, children }: { host: ConsolePluginContext; children: ReactNode }) {
  const client = useMemo(() => createRouterClient(host), [host.workspaceId, host.userId, JSON.stringify(host.spaceIds)]); // eslint-disable-line react-hooks/exhaustive-deps
  const connections = useConnections(client, host.workspaceId);
  const basePath = normalizeBasePath(host.basePath);
  const navigate = useMemo(() => (path: string) => host.navigate(joinBasePath(basePath, path)), [host, basePath]);
  return <RouterContext.Provider value={{ host, client, connections, basePath, navigate }}>{children}</RouterContext.Provider>;
}

export function useRouterState(): RouterState {
  const context = useContext(RouterContext);
  if (!context) throw new Error("useRouterState must be used inside <RouterProvider>");
  return context;
}

/** The app-wide connections state (shared so a mutation anywhere refreshes every view). */
export const useSharedConnections = () => useRouterState().connections;
export const useRouterClient = () => useRouterState().client;

export function normalizeBasePath(path: string | undefined): string {
  const value = path?.trim() || "/two-router";
  const withSlash = value.startsWith("/") ? value : `/${value}`;
  return withSlash.length > 1 ? withSlash.replace(/\/+$/, "") : withSlash;
}

/** Accepts a plugin-relative path or an already-prefixed host path. */
export function joinBasePath(basePath: string, path: string): string {
  const normalizedBase = normalizeBasePath(basePath);
  const value = path.startsWith("/") ? path : `/${path}`;
  if (value === normalizedBase || value.startsWith(`${normalizedBase}/`)) return value;
  return `${normalizedBase === "/" ? "" : normalizedBase}${value}` || "/";
}
