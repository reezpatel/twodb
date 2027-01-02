import { useQuery, useQueryClient, type QueryClient, type UseQueryResult } from "@tanstack/react-query";
import { useCallback, useEffect, useState } from "react";
import { useKeeper } from "./context.tsx";
import type { BoardId, BookmarkId } from "./types.ts";

export function useStart() {
  const { data } = useKeeper();
  return useQuery({ queryKey: ["keeper", "start"], queryFn: () => data.start() });
}
export function useGlobalSearch() {
  const { data } = useKeeper();
  return useQuery({ queryKey: ["keeper", "global-search"], queryFn: () => data.globalSearch() });
}
export function useBoard(id: BoardId | undefined, enabled = true) {
  const { data } = useKeeper();
  return useQuery({ queryKey: ["keeper", "board", id], queryFn: () => data.board(id!), enabled: !!id && enabled });
}
export function useLibrary(enabled = true) {
  const { data } = useKeeper();
  return useQuery({ queryKey: ["keeper", "library"], queryFn: () => data.library(), enabled });
}
export function useBookmark(id: BookmarkId | undefined) {
  const { data } = useKeeper();
  return useQuery({ queryKey: ["keeper", "bookmark", id], queryFn: () => data.bookmark(id!), enabled: !!id });
}
export function useDeleted() {
  const { data } = useKeeper();
  return useQuery({ queryKey: ["keeper", "deleted"], queryFn: () => data.deleted() });
}
export function useProfiles() {
  const { data } = useKeeper();
  return useQuery({ queryKey: ["keeper", "profiles"], queryFn: () => data.profiles() });
}
export function usePeople() {
  const { data } = useKeeper();
  return useQuery({ queryKey: ["keeper", "people"], queryFn: () => data.workspaceMembers() });
}

/** Invalidate only after the adapter acknowledged the operation. */
export function useRefresh() {
  const client = useQueryClient();
  return useCallback(() => refreshKeeper(client), [client]);
}
export async function refreshKeeper(client: QueryClient) {
  await client.invalidateQueries({ predicate: ({ queryKey }) => queryKey[0] === "keeper" });
}

export function useOnline(): boolean {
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

export function firstFailure(...queries: UseQueryResult<unknown>[]): UseQueryResult<unknown> | undefined {
  return queries.find((query) => !!query.error && !query.data);
}
