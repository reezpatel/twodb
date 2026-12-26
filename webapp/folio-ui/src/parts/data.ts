import { hooksFor, useAnyHost } from "@twodb/app-kit";
import type { Area, Host, Methods } from "../host.ts";

export const { useRead, useAction, useQuickAction, changed } = hooksFor<Methods, Area, "people">();
export const useHost = useAnyHost as () => Host;
/** Where the menu is kept. */
export const START = ["start", "folio.start", {}] as const;
