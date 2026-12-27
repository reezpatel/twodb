import { hooksFor, useAnyHost } from "@twodb/app-kit";
import type { Area, Host, Methods } from "../host.ts";

/** `workflow` is of the open editor, `run` of the open run: both say themselves when to read again. `catalog` never changes. */
export const { useRead, useAction, useQuickAction, changed } = hooksFor<Methods, Area, "people" | "workflow" | "run" | "catalog" | "value">();
export const useHost = useAnyHost as () => Host;
