import { useQueryClient } from "@tanstack/react-query";
import { useCallback } from "react";
import type { AttachmentRow, MessageRow } from "../api/engage.ts";
import { queue } from "../lib/queue.ts";
import { useHost } from "../parts/context.tsx";
import { useRead } from "../parts/data.ts";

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

/** Whether the user always wants the pictures of this sender. */
export function useAllowed(address: string) {
  const senders = useRead("settings", "engage.sender.list", {});
  return !!senders.data?.some((s) => s.show_images && s.address.toLowerCase() === address.toLowerCase());
}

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
