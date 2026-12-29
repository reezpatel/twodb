import { hooksFor, useAnyHost } from "@twodb/app-kit";
import type { Area, Host, Methods } from "../host.ts";

export const { useRead, useAction, useQuickAction, changed } = hooksFor<Methods, Area, "members" | "transaction" | "holding" | "plans">();
export const useHost = useAnyHost as () => Host;
