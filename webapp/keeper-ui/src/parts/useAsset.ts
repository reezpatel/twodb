import { useEffect, useState } from "react";
import { useAnyHost } from "@twodb/app-kit";
import { useKeeper } from "../context.tsx";
import type { AssetLink, LinkTarget } from "../types.ts";

/** Signed URL -> credentialed-less byte fetch -> page-local object URL. */
export function useAsset(target: LinkTarget | null, enabled: boolean, kind: "favicon" | "og_image" = "og_image"): { link?: AssetLink; url?: string; loading: boolean; error?: unknown } {
  const { data } = useKeeper();
  const host = useAnyHost();
  const [state, setState] = useState<{ link?: AssetLink; url?: string; loading: boolean; error?: unknown }>({ loading: !!target && enabled });
  useEffect(() => {
    if (!target || !enabled) { setState({ loading: false }); return; }
    let active = true;
    let object: string | undefined;
    setState({ loading: true });
    const load = async () => {
      try {
        const link = await data.asset(target, kind);
        const blob = await host.readFile(link.url);
        object = URL.createObjectURL(blob);
        if (active) setState({ link, url: object, loading: false });
        else URL.revokeObjectURL(object);
      } catch (error) { if (active) setState({ loading: false, error }); }
    };
    void load();
    return () => { active = false; if (object) URL.revokeObjectURL(object); };
  }, [data, host, target && "Bookmark" in target ? "bookmark" : "pin", target && "Bookmark" in target ? target.Bookmark.id : target?.Pin.id, target && "Pin" in target ? target.Pin.board : "", enabled, kind]);
  return state;
}
