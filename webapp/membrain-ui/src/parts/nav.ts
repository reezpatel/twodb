import { useCallback } from "react";
import { useNavigate, useSearchParams } from "react-router";
import type { Reference } from "../api/membrain.ts";

/** What is open beside Nora. It is in the address, so the way back works on a phone, too. */
export type Beside = { kind: "thinking" | "niri" | "surface"; id: string };
const KINDS = ["thinking", "niri", "surface"];

export function useBeside(): [Beside | undefined, (b?: Beside) => void] {
  const [query, set] = useSearchParams();
  const [kind = "", id = ""] = (query.get("show") ?? "").split(".");
  const good = KINDS.includes(kind) && (/^[0-9A-Z]{26}$/.test(id) || (kind === "thinking" && id === "now"));
  const open = useCallback((b?: Beside) => set((q) => (b ? q.set("show", `${b.kind}.${b.id}`) : q.delete("show"), q)), [set]);
  return [good ? ({ kind, id } as Beside) : undefined, open];
}
/** Opens a Niri or a surface on its own page. A person has none here. */
export function useOpen() {
  const navigate = useNavigate();
  return useCallback((r: Pick<Reference, "kind" | "id">) => r.kind !== "person" && void navigate(r.kind === "niri" ? `/niris/${r.id}` : `/glance/${r.id}`), [navigate]);
}
