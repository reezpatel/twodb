import { hooksFor, messageOf, useAnyHost, useToasts } from "@twodb/app-kit";
import { useQuery, type QueryClient, type QueryKey } from "@tanstack/react-query";
import { useCallback } from "react";
import type { Area, Host, Methods } from "../host.ts";

const hooks = hooksFor<Methods, Area | string, "people">();
export const useHost = useAnyHost as () => Host;
/** A query belongs to the selected space, never to another one with the same method and params. */
export const scoped = (space: string, key: QueryKey): QueryKey => ["folio-space", space, ...key];
export const startKey = (space: string) => scoped(space, ["start", "folio.start", {}] as const);
/** `changed` needs a non-null prefix, so the space and area share the key's first part. */
const actionKey = (space: string, area: string) => `${space}/${area}`;
export async function changedInSpace(client: QueryClient, space: string, ...areas: (Area | "people" | "start")[]) {
  await hooks.changed(client, ...areas.map((area) => actionKey(space, area)));
}

export function useRead<K extends keyof Methods>(area: Area | "people", method: K, params: Methods[K]["params"], enabled = true) {
  const host = useHost();
  return useQuery({ queryKey: scoped(host.space.id, [area, method, params]), queryFn: () => host.call(method, params), enabled });
}

/** A button action reads back only its own space. */
export function useQuickAction<T = void, R = unknown>(run: (input: T) => Promise<R>, areas: (Area | "people" | "start")[], done?: string | ((result: R, input: T) => void)) {
  const host = useHost();
  const { toast } = useToasts();
  const { mutateAsync, isPending } = hooks.useAction(run, areas.map((area) => actionKey(host.space.id, area)), done);
  const start = useCallback((input: T) => mutateAsync(input).catch((e) => {
    toast(messageOf(e), { tone: "error" });
    throw e;
  }), [mutateAsync, toast]);
  return { busy: isPending, start, run: useCallback((input: T) => void start(input).catch(() => {}), [start]) };
}
