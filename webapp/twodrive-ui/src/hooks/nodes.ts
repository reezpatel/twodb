import type { DriveId, NodeId, SortDirection, SortKey } from "../domain.ts";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { useDrive } from "../context.tsx";

/** One current listing for conflict preflight and the destination picker. */
export function useFolder(driveId: DriveId | undefined, parentId: NodeId | null, sort: SortKey, direction: SortDirection) {
  const { host } = useDrive();
  // The API treats a root drive and a descendant folder as mutually exclusive destinations.
  // During navigation `driveId` can still be the previous drive, so the explicit parent wins.
  const at = parentId ? { drive_id: null, parent_id: parentId } : { drive_id: driveId!, parent_id: null };
  const query = useInfiniteQuery({
    queryKey: ["nodes", "folder", driveId, parentId, sort, direction],
    enabled: !!parentId || !!driveId,
    initialPageParam: null as string | null,
    queryFn: ({ pageParam }) => host.call("twodrive.nodes.list", { ...at, sort, descending: direction === "desc", limit: 200, cursor: pageParam }),
    getNextPageParam: (page) => page.next ?? undefined,
  });
  const pages = query.data?.pages ?? [];
  return { ...query, items: pages.flatMap((page) => page.items), next: pages.at(-1)?.next ?? null, loadMore: query.fetchNextPage };
}

export function useNode(nodeId: NodeId | undefined) {
  const { host } = useDrive();
  return useQuery({ queryKey: ["nodes", "node", nodeId], enabled: !!nodeId, queryFn: () => host.call("twodrive.nodes.get", { node_id: nodeId! }) });
}

export function useMembers() {
  const { host } = useDrive();
  return useQuery({ queryKey: ["members", "kernel.members"], queryFn: () => host.call("kernel.members", {}) });
}
