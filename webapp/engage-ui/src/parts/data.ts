import { useMutation, useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { useCallback } from "react";
import { messageOf, type Area, type Methods } from "../host.ts";
import { useHost } from "./context.tsx";
import { useToasts } from "./toasts.tsx";

/**
 * The first part of a key says when it is read again. `server` never by itself: the server wants to know
 * who asks, so a question would appear out of nowhere.
 */
type Key = [Area | "start" | "server", ...unknown[]];

/** Reads something and keeps it fresh. */
export function useRead<K extends keyof Methods>(area: Key[0], method: K, params: Methods[K]["params"], enabled = true) {
  const host = useHost();
  return useQuery({ queryKey: [area, method, params], queryFn: () => host.call(method, params), enabled });
}
/** What was already on the screen stays there until it was read again. */
export async function changed(client: QueryClient, ...areas: Key[0][]) {
  await Promise.all([...areas, "start"].map((a) => client.invalidateQueries({ queryKey: [a] })));
}

/** For dialogs: changes something, then reads these areas again. The error stays in the dialog. */
export function useAction<T = void, R = unknown>(run: (input: T) => Promise<R>, areas: Key[0][], done?: string | ((result: R, input: T) => void)) {
  const client = useQueryClient();
  const { toast } = useToasts();
  return useMutation({
    mutationFn: run,
    onSuccess: async (result, input) => {
      if (typeof done === "string") toast(done);
      else done?.(result, input);
      await changed(client, ...areas);
    },
  });
}
/** The same for a button without a dialog, so a problem is shown somewhere. */
export function useQuickAction<T = void, R = unknown>(run: (input: T) => Promise<R>, areas: Area[], done?: string | ((result: R, input: T) => void)) {
  const { toast } = useToasts();
  const { mutate, isPending } = useAction(run, areas, done);
  const go = useCallback((input: T) => mutate(input, { onError: (e) => toast(messageOf(e), { tone: "error" }) }), [mutate, toast]);
  return { busy: isPending, run: go };
}
