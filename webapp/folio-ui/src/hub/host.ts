import { rpc } from "@twodb/session";
import type { Member, Space, SpaceId } from "@twodb/app-kit/lib";
import { useQuery } from "@tanstack/react-query";
import { webHost } from "@twodb/app-kit/web";
import { AREAS, type Area, type Host, type Methods } from "../host.ts";

/** A Folio host that can only call one space, even when several are shown as sections. */
export function hubFolioHost(workspace: string, space: Space, base: string): Host {
  const key = `folio-page ${space.id}`;
  return {
    ...webHost<Methods, Area>(workspace, [space.id as SpaceId], AREAS),
    space,
    addressOf: (page) => `${location.origin}${base}/${space.id}/${page}`,
    last: {
      get: () => { try { return localStorage.getItem(key) ?? undefined; } catch { return undefined; } },
      set: (page) => { try { page ? localStorage.setItem(key, page) : localStorage.removeItem(key); } catch { /* Private windows can refuse storage. */ } },
    },
  };
}

export function useSpaces(workspace: string) {
  return useQuery({
    queryKey: ["spaces", workspace],
    queryFn: () => rpc("kernel.spaces", {}, { workspace }) as Promise<Space[]>,
    staleTime: 60_000,
  });
}

export function useMembers(workspace: string) {
  return useQuery({
    queryKey: ["members", workspace],
    queryFn: () => rpc("kernel.members", {}, { workspace }) as Promise<Member[]>,
    staleTime: 60_000,
  });
}

