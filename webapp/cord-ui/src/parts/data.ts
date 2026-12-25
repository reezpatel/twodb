import { hooksFor, useAnyHost } from "@twodb/app-kit";
import type { Area, Host, Methods } from "../host.ts";

export const { useRead, useAction, useQuickAction, changed } = hooksFor<Methods, Area>();
export const useHost = useAnyHost as () => Host;
