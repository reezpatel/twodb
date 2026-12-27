import { hooksFor, useAnyHost, type Host as AnyHost, type Kernel, type Shared } from "@twodb/app-kit";
import type { Methods as TwoRouter } from "./api/tworouter.ts";

export type Methods = TwoRouter & Shared & Pick<Kernel.Methods, "kernel.api_keys">;
/** What is read again if something may have changed. */
export type Area = "connections" | "models" | "quotas" | "usage";
export type Host = AnyHost<Methods, Area>;

/** `people` hardly ever change. */
export const { useRead, useAction, useQuickAction } = hooksFor<Methods, Area, "people">();
export const useHost = useAnyHost as () => Host;
