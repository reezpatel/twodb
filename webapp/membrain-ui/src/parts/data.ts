import { hooksFor, useAnyHost } from "@twodb/app-kit";
import type { Area, Host, Methods } from "../host.ts";

/** `image`, `turn` and `lists` are never read again by themselves. */
export const { useRead, useAction, useQuickAction, changed } = hooksFor<Methods, Area, "image" | "turn" | "lists">();
export const useHost = useAnyHost as () => Host;
