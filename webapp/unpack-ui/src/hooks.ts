import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useState } from "react";
import { useUnpack } from "./context.tsx";
import type { ItemId, ItemPhotoRow, LocationId } from "./types.ts";

export function useLocations(archived?: boolean) {
  const { data } = useUnpack();
  return useQuery({ queryKey: ["locations", archived ?? "all"], queryFn: () => data.activeLocations(archived) });
}

export function useItemPage(archived: boolean) {
  const { data } = useUnpack();
  // The current snapshot adapter is bounded and does no per-descendant queries.
  // Rendering is separately paginated so large inventories do not draw every row.
  return useQuery({ queryKey: ["items", archived], queryFn: () => data.activeItems({ archived, skip: 0, count: 50_000 }) });
}

export function useItem(id: ItemId | undefined) {
  const { data } = useUnpack();
  return useQuery({ queryKey: ["item", id], queryFn: () => data.item(id!), enabled: !!id });
}

export function useLocation(id: LocationId | undefined) {
  const { data } = useUnpack();
  return useQuery({ queryKey: ["location", id], queryFn: () => data.location(id!), enabled: !!id });
}

export function usePhotos(itemId: ItemId | undefined) {
  const { data } = useUnpack();
  return useQuery({ queryKey: ["photos", itemId], queryFn: () => data.photos(itemId!), enabled: !!itemId });
}

export function useAllPhotos() {
  const { data } = useUnpack();
  return useQuery({ queryKey: ["photos", "all"], queryFn: () => data.allPhotos() });
}

export function useRefresh() {
  const client = useQueryClient();
  return useCallback(async () => {
    await client.invalidateQueries({ predicate: (query) => ["items", "locations", "item", "location", "photos"].includes(query.queryKey[0] as string) });
  }, [client]);
}

export function useOnline() {
  const [online, setOnline] = useState(() => (typeof navigator === "undefined" ? true : navigator.onLine));
  useEffect(() => {
    const yes = () => setOnline(true);
    const no = () => setOnline(false);
    window.addEventListener("online", yes);
    window.addEventListener("offline", no);
    return () => { window.removeEventListener("online", yes); window.removeEventListener("offline", no); };
  }, []);
  return online;
}

/** Short-lived signed links become memory-only object URLs; never persisted. */
export function useRemotePhoto(photo: ItemPhotoRow | undefined, image: "small" | "large", enabled = true) {
  const { host, data } = useUnpack();
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: ["photo-file", photo?.file, image],
    enabled: enabled && !!photo?.file,
    staleTime: 4 * 60_000,
    gcTime: 5 * 60_000,
    retry: 1,
    queryFn: async () => {
      const link = await data.photoLink(photo!, image).catch((error) => image ? data.photoLink(photo!, null) : Promise.reject(error));
      const blob = await host.readFile(link);
      return { url: URL.createObjectURL(blob), blob };
    },
  });
  const url = query.data?.url;
  useEffect(() => {
    if (!query.data) return;
    const current = query.data;
    return () => {
      URL.revokeObjectURL(current.url);
      queryClient.removeQueries({ queryKey: ["photo-file", photo?.file, image], exact: true });
    };
  }, [query.data, queryClient, photo?.file, image]);
  return { ...query, data: url };
}
