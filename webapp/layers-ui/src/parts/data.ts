import { hooksFor, useAnyHost } from "@twodb/app-kit";
import type { Area, Host, Methods } from "../host.ts";

/** `board`, `comments` and `changes` are of the open board, which says itself when to read them again. */
export const { useRead, useAction, useQuickAction, changed } = hooksFor<Methods, Area, "people" | "board" | "comments" | "changes" | "links" | "chat" | "agent" | "preference">();
export const useHost = useAnyHost as () => Host;
