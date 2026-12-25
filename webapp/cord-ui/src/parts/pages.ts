import { useInfiniteQuery } from "@tanstack/react-query";
import type { Area, Methods } from "../host.ts";
import { useHost } from "./data.ts";

type Listed = "cord.thread.list" | "cord.message.starred" | "cord.call.list" | "cord.search" | "cord.chat.media";

/** A long list, a page at a time. */
export function usePages<K extends Listed>(area: Area, method: K, params: Omit<Methods[K]["params"], "after" | "count">, enabled = true) {
  const host = useHost();
  return useInfiniteQuery({
    queryKey: [area, method, params],
    enabled,
    initialPageParam: null as string | null,
    queryFn: ({ pageParam }) => host.call(method, { ...params, after: pageParam, count: 40 } as unknown as Methods[K]["params"]),
    getNextPageParam: (last) => (last as { next: string | null }).next ?? undefined,
  });
}
