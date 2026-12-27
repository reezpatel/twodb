import { useQuery } from "@tanstack/react-query";
import type { ImageInfo } from "../api/membrain.ts";
import { useMembrain } from "../parts/context.tsx";
import { useHost } from "../parts/data.ts";

/** An image as an address of this page. Each is read once. */
export function useImage(image: ImageInfo, small: boolean, on = true) {
  const host = useHost();
  const { nora } = useMembrain();
  const own = nora.previews.get(image.id);
  const read = useQuery({
    queryKey: ["image", image.id, small],
    enabled: on && !own,
    staleTime: Infinity,
    gcTime: 10 * 60_000,
    queryFn: async () => URL.createObjectURL(await host.readFile(await host.call("membrain.image.link", { id: image.id, small }))),
  });
  return { src: own ?? read.data, failed: !own && read.isError };
}
