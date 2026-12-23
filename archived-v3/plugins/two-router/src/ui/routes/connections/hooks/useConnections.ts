import { useMutation, useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useState } from "react";
import type {
  ConnectionPatch,
  CreateConnectionInput,
  OauthDone,
  OauthProvider,
  QuotaSnapshot,
  CachedModel,
  RouterClient,
  Space,
  UsageTotals,
} from "../../../lib/router-client.js";
import { useMountedRef } from "../../../lib/use-mounted.js";

export type { Space };

export interface TestResult {
  connectionId: string;
  ok: boolean;
  detail: string;
}

const message = (err: unknown) => (err instanceof Error ? err.message : String(err));
const none: never[] = [];

/** Query keys are workspace-scoped so a workspace switch can never show another workspace's cache. */
export const routerKeys = {
  all: (workspaceId: string) => ["two-router", workspaceId] as const,
  connections: (w: string) => [...routerKeys.all(w), "connections"] as const,
  providers: (w: string) => [...routerKeys.all(w), "providers"] as const,
  spaces: (w: string) => [...routerKeys.all(w), "spaces"] as const,
  quotas: (w: string) => [...routerKeys.all(w), "quotas"] as const,
  models: (w: string, id: string) => [...routerKeys.all(w), "models", id] as const,
  usage: (w: string, id: string) => [...routerKeys.all(w), "usage", id] as const,
};

/**
 * Shared connections state on TanStack Query: caching, dedupe and invalidation replace the old hand-rolled
 * loading/busy/refresh bookkeeping. The returned shape is unchanged so views stay dumb.
 */
export function useConnections(client: RouterClient, workspaceId: string) {
  const mounted = useMountedRef();
  const queryClient = useQueryClient();
  const [error, setError] = useState<string | null>(null);
  const [tests, setTests] = useState<Record<string, TestResult>>({});
  /** Connections whose model list + usage the UI asked for (lazy, per detail page). */
  const [wanted, setWanted] = useState<string[]>([]);

  const connectionsQ = useQuery({ queryKey: routerKeys.connections(workspaceId), queryFn: () => client.listConnections() });
  const providersQ = useQuery({ queryKey: routerKeys.providers(workspaceId), queryFn: () => client.listProviders(), staleTime: Infinity });
  const spacesQ = useQuery({ queryKey: routerKeys.spaces(workspaceId), queryFn: () => client.listSpaces().catch(() => [] as Space[]), staleTime: 5 * 60_000 });
  const quotasQ = useQuery({ queryKey: routerKeys.quotas(workspaceId), queryFn: async () => (await client.listQuotas()).quotas });

  const modelQueries = useQueries({
    queries: wanted.map((id) => ({ queryKey: routerKeys.models(workspaceId, id), queryFn: async () => (await client.listModels(id)).models })),
  });
  const usageQueries = useQueries({
    queries: wanted.map((id) => ({ queryKey: routerKeys.usage(workspaceId, id), queryFn: () => client.usageTotals(id) })),
  });
  const models: Record<string, CachedModel[]> = {};
  const usage: Record<string, UsageTotals> = {};
  wanted.forEach((id, index) => {
    const m = modelQueries[index]?.data;
    const u = usageQueries[index]?.data;
    if (m) models[id] = m;
    if (u) usage[id] = u;
  });

  const connections = connectionsQ.data ?? none;
  const providers = providersQ.data ?? none;
  const spaces = spacesQ.data ?? none;
  const quotas: QuotaSnapshot[] = quotasQ.data ?? none;

  const invalidate = (...keys: ReadonlyArray<readonly unknown[]>) => Promise.all(keys.map((queryKey) => queryClient.invalidateQueries({ queryKey })));
  const useRun = <V, R>(fn: (v: V) => Promise<R>, onSuccess?: (result: R, v: V) => unknown) =>
    useMutation({
      mutationFn: fn,
      onMutate: () => setError(null),
      onSuccess: async (result, v) => {
        await onSuccess?.(result, v);
      },
      onError: (err) => mounted.current && setError(message(err)),
    });

  const createM = useRun(
    (input: CreateConnectionInput) => client.createConnection(input),
    () => invalidate(routerKeys.connections(workspaceId), routerKeys.quotas(workspaceId)),
  );
  const patchM = useRun(
    (v: { id: string; patch: ConnectionPatch }) => client.patchConnection(v.id, v.patch),
    () => invalidate(routerKeys.connections(workspaceId)),
  );
  const removeM = useRun(
    (id: string) => client.deleteConnection(id),
    async (_r, id) => {
      setWanted((w) => w.filter((x) => x !== id));
      await invalidate(routerKeys.connections(workspaceId), routerKeys.quotas(workspaceId));
    },
  );
  const refreshModelsM = useRun(
    (id: string) => client.refreshModels(id),
    (_r, id) => invalidate(routerKeys.models(workspaceId, id)),
  );
  const refreshQuotasM = useRun(
    (id: string) => client.refreshQuotas(id),
    (r) => queryClient.setQueryData(routerKeys.quotas(workspaceId), r.quotas),
  );
  const refreshAllM = useRun(
    () => client.refreshAllQuotas(),
    (r) => queryClient.setQueryData(routerKeys.quotas(workspaceId), r.quotas),
  );
  const testM = useMutation({
    mutationFn: (id: string) => client.testConnection(id),
    onMutate: () => setError(null),
    onSuccess: (r, id) =>
      setTests((t) => ({ ...t, [id]: { connectionId: id, ok: true, detail: `ok via ${r.via}${r.modelCount ? ` (${r.modelCount} models)` : ""}` } })),
    onError: (err, id) => setTests((t) => ({ ...t, [id]: { connectionId: id, ok: false, detail: message(err) } })),
  });

  const busy = [createM, patchM, removeM, refreshModelsM, refreshQuotasM, refreshAllM, testM].some((m) => m.isPending);

  const spaceName = useCallback((id: string) => spaces.find((s) => s.id === id)?.name ?? id, [spaces]);
  const spaceNames = useCallback((ids: string[]) => ids.map(spaceName).join(", "), [spaceName]);
  const providerLabel = useCallback((id: string) => providers.find((p) => p.id === id)?.label ?? id, [providers]);

  /** Starts tracking models + usage for a connection (or refetches them when already tracked). */
  const loadModels = useCallback(
    async (id: string) => {
      setWanted((w) => (w.includes(id) ? w : [...w, id]));
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: routerKeys.models(workspaceId, id) }),
        queryClient.invalidateQueries({ queryKey: routerKeys.usage(workspaceId, id) }),
      ]);
    },
    [queryClient, workspaceId],
  );

  /**
   * Runs an OAuth flow: opens the provider's authorize URL, polls until the callback delivers tokens, then
   * resolves with them so the caller can save them on the connection form. Null if abandoned.
   */
  const runOauth = useCallback(
    async (provider: OauthProvider) => {
      const { url, state } = await client.oauthStart(provider);
      window.open(url, "_blank");
      for (let i = 0; i < 60; i++) {
        await new Promise((r) => setTimeout(r, 3000));
        if (!mounted.current) return null;
        const result = await client.oauthPoll(provider, state);
        if (result.status === "done") return result as OauthDone;
        if (result.status === "error") throw new Error(String(result.error ?? "OAuth failed"));
      }
      return null;
    },
    [client, mounted],
  );

  /** Manual fallback: finish the flow from a pasted callback URL. */
  const completeOauth = useCallback(
    async (provider: OauthProvider, input: string) => {
      const result = await client.oauthComplete(provider, input);
      if (result.status === "done") return result as OauthDone;
      if (result.status === "error") throw new Error(String(result.error ?? "OAuth failed"));
      throw new Error(result.status === "unknown" ? "Sign-in expired or unknown — start it again" : "Couldn't read that callback URL");
    },
    [client, mounted],
  );

  return {
    connections,
    providers,
    spaces,
    loading: connectionsQ.isPending,
    busy,
    error: error ?? (connectionsQ.error ? message(connectionsQ.error) : null),
    tests,
    models,
    quotas,
    usage,
    spaceName,
    spaceNames,
    providerLabel,
    create: (input: CreateConnectionInput) =>
      createM.mutateAsync(input).then(
        () => undefined,
        () => undefined,
      ),
    patch: (id: string, patch: ConnectionPatch) =>
      patchM.mutateAsync({ id, patch }).then(
        () => undefined,
        () => undefined,
      ),
    remove: (id: string) =>
      removeM.mutateAsync(id).then(
        () => undefined,
        () => undefined,
      ),
    test: (id: string) =>
      testM.mutateAsync(id).then(
        () => undefined,
        () => undefined,
      ),
    loadModels,
    refreshModelsFor: (id: string) =>
      refreshModelsM.mutateAsync(id).then(
        () => undefined,
        () => undefined,
      ),
    refreshQuotasFor: (id: string) =>
      refreshQuotasM.mutateAsync(id).then(
        () => undefined,
        () => undefined,
      ),
    refreshAllQuotas: () => refreshAllM.mutateAsync().catch(() => null),
    runOauth,
    completeOauth,
    refresh: () => invalidate(routerKeys.all(workspaceId)).then(() => undefined),
  };
}
