import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useSyncExternalStore } from "react";
import type { AttachmentRow, MessageRow } from "../api/engage.ts";
import { queue } from "../lib/queue.ts";
import { useHost } from "../parts/context.tsx";

const inTurn = queue(6);

export async function asData(file: Blob, kind: string): Promise<string> {
  const text = await new Promise<string>((ok, no) => {
    const r = new FileReader();
    r.onload = () => ok(r.result as string);
    r.onerror = () => no(r.error);
    r.readAsDataURL(file);
  });
  return `data:${kind};base64,${text.slice(text.indexOf(",") + 1)}`;
}

/**
 * The senders whose pictures the user allowed since Engage was opened. No method tells which ones were
 * allowed earlier, so after opening it again the user is asked again.
 */
const allowed = new Set<string>();
const watching = new Set<() => void>();
export function allowPictures(address: string) {
  allowed.add(address.toLowerCase());
  for (const w of watching) w();
}
const watch = (f: () => void) => {
  watching.add(f);
  return () => void watching.delete(f);
};
export const useAllowed = (address: string) => useSyncExternalStore(watch, () => allowed.has(address.toLowerCase()));

/** Gives the frame of a mail its pictures: those in the mail always, those from the internet if allowed. */
export function usePictures(m: MessageRow, files: AttachmentRow[], internet: boolean) {
  const host = useHost();
  const client = useQueryClient();
  return useCallback(
    async (address: string): Promise<string | undefined> => {
      const inside = /^cid:/i.test(address);
      if (!inside && (!internet || !/^https?:\/\//i.test(address))) return;
      const id = inside ? address.slice(4).replace(/^<|>$/g, "") : "";
      const file = inside ? files.find((f) => f.content_id?.replace(/^<|>$/g, "") === id) : undefined;
      if (inside && !file) return;
      return client.fetchQuery({
        // Not below "mail": a picture does not change.
        queryKey: ["picture", m.id, address],
        staleTime: Infinity,
        retry: false,
        queryFn: () =>
          inTurn(async () => {
            if (!file) {
              const p = await host.call("engage.message.image", { message: m.id, url: address });
              return `data:${p.kind};base64,${p.data}`;
            }
            const link = await host.call("engage.attachment.open", { message: m.id, id: file.id, image: "large" });
            return asData(await host.readFile(link), file.kind);
          }),
      });
    },
    [host, client, m.id, files, internet],
  );
}
