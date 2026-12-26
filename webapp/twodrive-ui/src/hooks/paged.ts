import type { DriveId, NodeId, NodePage, SortDirection, SortKey } from "../domain.ts";
import { useInfiniteQuery } from "@tanstack/react-query";
import { useDrive } from "../context.tsx";
import type { SearchNodes } from "../api/twodrive.ts";

export function usePagedNodes(area: "recent" | "starred" | "shared" | "trash", driveId?: DriveId | null) {
  const { host } = useDrive();
  const query = useInfiniteQuery({
    queryKey: [area, "paged", driveId],
    initialPageParam: null as string | null,
    queryFn: ({ pageParam }) => {
      const params = { cursor: pageParam, limit: 200 };
      if (area === "trash") return host.call("twodrive.trash.list", { ...params, drive_id: driveId });
      const method = area === "recent" ? "twodrive.nodes.recent" : area === "starred" ? "twodrive.nodes.starred" : "twodrive.shared_with_me";
      return host.call(method, params);
    },
    getNextPageParam: (page: NodePage) => page.next ?? undefined,
  });
  const pages = query.data?.pages ?? [];
  return { ...query, items: pages.flatMap((page) => page.items), next: pages.at(-1)?.next ?? null, loadedPages: pages.length, loadMore: query.fetchNextPage };
}

export function usePagedFolder(driveId: DriveId | undefined, parentId: NodeId | null, sort: SortKey, direction: SortDirection) {
  const { host } = useDrive();
  const query = useInfiniteQuery({
    queryKey: ["nodes", "folder-paged", driveId, parentId, sort, direction],
    enabled: !!driveId,
    initialPageParam: null as string | null,
    queryFn: ({ pageParam }) => host.call("twodrive.nodes.list", { drive_id: driveId!, parent_id: parentId, sort, descending: direction === "desc", limit: 200, cursor: pageParam }),
    getNextPageParam: (page: NodePage) => page.next ?? undefined,
  });
  const pages = query.data?.pages ?? [];
  return { ...query, items: pages.flatMap((page) => page.items), next: pages.at(-1)?.next ?? null, loadedPages: pages.length, loadMore: query.fetchNextPage };
}

export function usePagedSearch(params: SearchNodes, enabled: boolean) {
  const { host } = useDrive();
  const query = useInfiniteQuery({
    queryKey: ["nodes", "search-paged", params.query, params.drive_id, params.subtree_id, params.kind],
    enabled,
    initialPageParam: null as string | null,
    queryFn: ({ pageParam }) => host.call("twodrive.nodes.search", { ...params, cursor: pageParam, limit: 200 }),
    getNextPageParam: (page: NodePage) => page.next ?? undefined,
  });
  const pages = query.data?.pages ?? [];
  return { ...query, items: pages.flatMap((page) => page.items), next: pages.at(-1)?.next ?? null, loadedPages: pages.length, loadMore: query.fetchNextPage };
}
