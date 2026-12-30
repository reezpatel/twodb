import { useEffect, useState } from "react";
import { useAnyHost } from "@twodb/app-kit";
import { useKeeper } from "../context.tsx";
import type { PinAttachmentRow } from "../types.ts";

/** Decrypts only the selected image/video attachment and keeps its object URL page-local. */
export function usePinAttachmentPreview(attachment: PinAttachmentRow | undefined) {
  const { data } = useKeeper();
  const host = useAnyHost();
  const [url, setUrl] = useState<string>();
  useEffect(() => {
    if (!attachment) { setUrl(undefined); return; }
    let active = true;
    let object: string | undefined;
    setUrl(undefined);
    const load = async () => {
      try {
        const link = await data.pinAttachmentUrl(attachment);
        const blob = await host.readFile(link);
        if (!blob.type.startsWith("image/") && !blob.type.startsWith("video/")) return;
        object = URL.createObjectURL(blob);
        if (active) setUrl(object);
        else URL.revokeObjectURL(object);
      } catch {
        // An unavailable attachment never creates an empty preview surface.
      }
    };
    void load();
    return () => { active = false; if (object) URL.revokeObjectURL(object); };
  }, [data, host, attachment?.id, attachment?.file]);
  return url;
}
