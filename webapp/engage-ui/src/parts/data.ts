import { hooksFor, useAnyHost } from "@twodb/app-kit";
import type { Area, Host, Methods } from "../host.ts";

/** `server` is never read again by itself: the server wants to know who asks, so a question would appear out of nowhere. */
export const { useRead, useAction, useQuickAction, changed } = hooksFor<Methods, Area, "server">();
export const useHost = useAnyHost as () => Host;
