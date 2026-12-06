import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createContext, useCallback, useContext, useMemo, type ReactNode } from "react";
import type { ConsolePluginContext } from "@twodb/plugin-sdk/browser";
import { createApiClient, type ApiClient } from "./api.js";
import { type AssetUrlFetcher } from "./assets.js";
import { buildHref, normalizeBasePath, useHostRoute, type HostNavigate, type HostRouter } from "./host-router.js";

export interface TwoDrawState {
  host: ConsolePluginContext;
  api: ApiClient;
  router: HostRouter;
  /** Space the console has selected (plugins never pick a Space themselves). */
  spaceId: string;
  basePath: string;
  /** durable asset id → short-lived presigned URL */
  assetUrl: AssetUrlFetcher;
  /** absolute URL of a plugin-relative path (for plain anchors; cmd/ctrl-click opens a new tab) */
  href: (to: string) => string;
}

/** Exported for tests/stories that need to feed a mock value. */
export const TwoDrawContext = createContext<TwoDrawState | null>(null);

export const FALLBACK_SPACE = "default";

export function activeSpaceId(host: Pick<ConsolePluginContext, "spaceIds">): string {
  return host.spaceIds[0] ?? FALLBACK_SPACE;
}

/** One QueryClient per mounted plugin view; the console recreates the view on workspace/Space/user changes. */
export function TwoDrawProvider({ host, search, children }: { host: ConsolePluginContext; search: string; children: ReactNode }) {
  const queryClient = useMemo(() => new QueryClient({ defaultOptions: { queries: { retry: 1, refetchOnWindowFocus: false, staleTime: 15_000 } } }), []);
  return (
    <QueryClientProvider client={queryClient}>
      <TwoDrawProviderInner host={host} search={search}>
        {children}
      </TwoDrawProviderInner>
    </QueryClientProvider>
  );
}

function TwoDrawProviderInner({ host, search, children }: { host: ConsolePluginContext; search: string; children: ReactNode }) {
  const router = useHostRoute(host, search);
  // the client only closes over `host.call` / `host.navigate`; identity changes with the Space (which remounts anyway)
  const api = useMemo(() => createApiClient(host), [host.workspaceId, host.userId, JSON.stringify(host.spaceIds)]); // eslint-disable-line react-hooks/exhaustive-deps
  const spaceId = activeSpaceId(host);
  const basePath = normalizeBasePath(host.basePath);
  const assetUrl = useCallback<AssetUrlFetcher>((id) => host.call<{ url?: string } | string>("assets.url", { id }), [host]);
  const href = useCallback((to: string) => buildHref(basePath, to, ""), [basePath]);
  const value = useMemo<TwoDrawState>(() => ({ host, api, router, spaceId, basePath, assetUrl, href }), [host, api, router, spaceId, basePath, assetUrl, href]);
  return <TwoDrawContext.Provider value={value}>{children}</TwoDrawContext.Provider>;
}

export function useTwoDraw(): TwoDrawState {
  const context = useContext(TwoDrawContext);
  if (!context) throw new Error("useTwoDraw must be used inside <TwoDrawProvider>");
  return context;
}

export const useApi = () => useTwoDraw().api;
export const useRouter = () => useTwoDraw().router;
export const useNavigate = (): HostNavigate => useTwoDraw().router.navigate;
export const useAssetUrlFetcher = () => useTwoDraw().assetUrl;
