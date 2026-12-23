import { useQuery } from "@tanstack/react-query";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createContext, useCallback, useContext, useMemo, type ReactNode } from "react";
import type { ConsolePluginContext } from "@twodb/plugin-sdk/browser";
import { createApiClient, type ApiClient, type SpaceInfo } from "./api.js";
import { type AssetUrlFetcher } from "./assets.js";
import { buildHref, normalizeBasePath, parseDrawRoute, useHostRoute, type HostNavigate, type HostRouter } from "./host-router.js";
import { keys } from "./query-keys.js";

export interface KeypadState {
  host: ConsolePluginContext;
  api: ApiClient;
  router: HostRouter;
  /**
   * Spaces shown as top-level sections: every Space of the workspace, or the ones the console has
   * selected (`host.spaceIds`, empty = all). Names come from the console; unknown ones fall back to the id.
   */
  spaces: SpaceInfo[];
  /** Space of the page on screen (`/space/<id>/…`), else the first shown Space. Root creates land here. */
  activeSpaceId: string;
  /** `true` when the console has no Space selection (every Space is in scope). */
  allSpaces: boolean;
  spaceName: (id: string) => string;
  basePath: string;
  /** durable asset id → short-lived presigned URL */
  assetUrl: AssetUrlFetcher;
  /** absolute URL of a plugin-relative path (for plain anchors; cmd/ctrl-click opens a new tab) */
  href: (to: string) => string;
}

/** Exported for tests/stories that need to feed a mock value. */
export const KeypadContext = createContext<KeypadState | null>(null);

export const FALLBACK_SPACE = "default";

/** Spaces in scope for this view, in console order. Selected ids the console no longer knows are kept (named by id). */
export function spacesInScope(all: SpaceInfo[], selected: readonly string[]): SpaceInfo[] {
  if (!selected.length) return all;
  const known = new Set(all.map((s) => s.id));
  return [...all.filter((s) => selected.includes(s.id)), ...selected.filter((id) => !known.has(id)).map((id) => ({ id, name: id }))];
}

/** One QueryClient per mounted plugin view; the console recreates the view on workspace/Space/user changes. */
export function KeypadProvider({ host, search, children }: { host: ConsolePluginContext; search: string; children: ReactNode }) {
  const queryClient = useMemo(() => new QueryClient({ defaultOptions: { queries: { retry: 1, refetchOnWindowFocus: false, staleTime: 15_000 } } }), []);
  return (
    <QueryClientProvider client={queryClient}>
      <KeypadProviderInner host={host} search={search}>
        {children}
      </KeypadProviderInner>
    </QueryClientProvider>
  );
}

function KeypadProviderInner({ host, search, children }: { host: ConsolePluginContext; search: string; children: ReactNode }) {
  const router = useHostRoute(host, search);
  // the client only closes over `host.call` / `host.navigate`; identity changes with the Space (which remounts anyway)
  const api = useMemo(() => createApiClient(host), [host.workspaceId, host.userId, JSON.stringify(host.spaceIds)]); // eslint-disable-line react-hooks/exhaustive-deps
  const selected = host.spaceIds;
  const { data: allSpaces = [] } = useQuery({ queryKey: keys.spaces(), queryFn: () => api.spaces(), staleTime: 60_000 });
  const spaces = useMemo(() => spacesInScope(allSpaces, selected), [allSpaces, selected]);
  const route = parseDrawRoute(router.path);
  const activeSpaceId = route.spaceId ?? spaces[0]?.id ?? selected[0] ?? FALLBACK_SPACE;
  const spaceName = useCallback((id: string) => spaces.find((s) => s.id === id)?.name ?? allSpaces.find((s) => s.id === id)?.name ?? id, [spaces, allSpaces]);
  const basePath = normalizeBasePath(host.basePath);
  const assetUrl = useCallback<AssetUrlFetcher>((id) => host.call<{ url?: string } | string>("assets.url", { id }), [host]);
  const href = useCallback((to: string) => buildHref(basePath, to, ""), [basePath]);
  const value = useMemo<KeypadState>(
    () => ({ host, api, router, spaces, activeSpaceId, allSpaces: selected.length === 0, spaceName, basePath, assetUrl, href }),
    [host, api, router, spaces, activeSpaceId, selected.length, spaceName, basePath, assetUrl, href],
  );
  return <KeypadContext.Provider value={value}>{children}</KeypadContext.Provider>;
}

export function useKeypad(): KeypadState {
  const context = useContext(KeypadContext);
  if (!context) throw new Error("useKeypad must be used inside <KeypadProvider>");
  return context;
}

export const useApi = () => useKeypad().api;
export const useRouter = () => useKeypad().router;
export const useNavigate = (): HostNavigate => useKeypad().router.navigate;
export const useAssetUrlFetcher = () => useKeypad().assetUrl;
