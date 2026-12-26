import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";
import { usePublish } from "./context.tsx";
import { rangeOf } from "./presentation.ts";
import type { ReleaseStatus, SiteId, SiteRef, SpaceId } from "./types.ts";

export function useSiteRef(site: SiteId | undefined, space: SpaceId | undefined): SiteRef | null {
  return useMemo(() => site && space ? { site, space } : null, [site, space]);
}

export function useSite(ref: SiteRef | null) {
  const { client } = usePublish();
  return useQuery({ queryKey: ["publish", "site", ref?.site, ref?.space], queryFn: () => client.sites.get(ref!), enabled: !!ref, refetchInterval: (query) => query.state.data?.pending_operations.length ? 3_000 : false });
}

export function useReleases(ref: SiteRef | null, status?: ReleaseStatus, cursor?: string) {
  const { client } = usePublish();
  return useQuery({ queryKey: ["publish", "releases", ref?.site, ref?.space, status ?? "all", cursor ?? "first"], queryFn: () => client.releases.list(ref!, status, cursor), enabled: !!ref });
}

export function useRelease(ref: SiteRef | null, release: string | undefined, cursor?: string) {
  const { client } = usePublish();
  return useQuery({ queryKey: ["publish", "release", ref?.site, ref?.space, release, cursor ?? "first"], queryFn: () => client.releases.get(ref!, release!, cursor), enabled: !!ref && !!release, refetchInterval: (query) => query.state.data?.release.status === "preparing" && !cursor ? 2_000 : false });
}

export function useChannels(ref: SiteRef | null) {
  const { client } = usePublish();
  return useQuery({ queryKey: ["publish", "channels", ref?.site, ref?.space], queryFn: () => client.channels.list(ref!), enabled: !!ref });
}

export function useConfig(ref: SiteRef | null) {
  const { client } = usePublish();
  return useQuery({ queryKey: ["publish", "config", ref?.site, ref?.space], queryFn: () => client.config.get(ref!), enabled: !!ref });
}

export function useDomains(ref: SiteRef | null) {
  const { client } = usePublish();
  return useQuery({ queryKey: ["publish", "domains", ref?.site, ref?.space], queryFn: () => client.domains.list(ref!), enabled: !!ref });
}

export function useDeploySessions(ref: SiteRef | null) {
  const { client } = usePublish();
  return useQuery({ queryKey: ["publish", "deploy-sessions", ref?.site, ref?.space], queryFn: () => client.deploy.list(ref!), enabled: !!ref });
}

export function useUsage(ref: SiteRef | null, range: string) {
  const { client } = usePublish();
  const selected = rangeOf(range);
  const usage = useQuery({ queryKey: ["publish", "usage", ref?.site, ref?.space], queryFn: () => client.usage.get(ref!), enabled: !!ref });
  const analytics = useQuery({ queryKey: ["publish", "analytics", ref?.site, ref?.space, range], queryFn: () => client.usage.analytics(ref!, selected.from, selected.to), enabled: !!ref });
  return { usage, analytics, selected };
}

export function useSettings() {
  const { client } = usePublish();
  return useQuery({ queryKey: ["publish", "settings"], queryFn: () => client.settings.get(), staleTime: 60_000 });
}

export function useRefresh() {
  const query = useQueryClient();
  return async () => {
    await query.invalidateQueries({ predicate: ({ queryKey }) => queryKey[0] === "publish" });
    // Invalidation alone marks matching queries stale; explicitly refetch active
    // screens so the refresh control always waits for fresh visible data.
    await query.refetchQueries({ predicate: ({ queryKey }) => queryKey[0] === "publish", type: "active" });
  };
}

export function useOnline() {
  const [online, setOnline] = useState(() => typeof navigator === "undefined" || navigator.onLine);
  useEffect(() => {
    const yes = () => setOnline(true);
    const no = () => setOnline(false);
    window.addEventListener("online", yes);
    window.addEventListener("offline", no);
    return () => { window.removeEventListener("online", yes); window.removeEventListener("offline", no); };
  }, []);
  return online;
}
