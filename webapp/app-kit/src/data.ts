import { useMutation, useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { useCallback } from "react";
import { useAnyHost } from "./context.tsx";
import { messageOf, type Host, type MethodsOf } from "./lib/host.ts";
import { useToasts } from "./toasts.tsx";

/** What was already on the screen stays there until it was read again. */
export async function changed(client: QueryClient, ...areas: string[]) {
  await Promise.all([...areas, "start"].map((a) => client.invalidateQueries({ queryKey: [a] })));
}

/** For dialogs: changes something, then reads these areas again. The error stays in the dialog. */
export function useAction<T = void, R = unknown, A extends string = string>(run: (input: T) => Promise<R>, areas: A[], done?: string | ((result: R, input: T) => void)) {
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
export function useQuickAction<T = void, R = unknown, A extends string = string>(run: (input: T) => Promise<R>, areas: A[], done?: string | ((result: R, input: T) => void)) {
  const { toast } = useToasts();
  const { mutateAsync, isPending } = useAction(run, areas, done);
  const start = useCallback(
    (input: T) =>
      mutateAsync(input).catch((e) => {
        toast(messageOf(e), { tone: "error" });
        throw e;
      }),
    [mutateAsync, toast],
  );
  /** `start` also tells when it is over, and fails if it did not work. */
  return { busy: isPending, start, run: useCallback((input: T) => void start(input).catch(() => {}), [start]) };
}

/**
 * The hooks above with the methods `M` and areas `A` of one app. The first part of a key says when it is read again: an area,
 * `start` for what the menus need, or one of `O`, which is never read again by itself.
 */
export function hooksFor<M extends MethodsOf<M>, A extends string, O extends string = never>() {
  type Key = A | "start" | O;
  return {
    useHost: useAnyHost as () => Host<M, A>,
    /** Reads something and keeps it fresh. */
    useRead<K extends keyof M>(area: Key, method: K, params: M[K]["params"], enabled = true) {
      const host = useAnyHost() as Host<M, A>;
      return useQuery({ queryKey: [area, method, params], queryFn: () => host.call(method, params), enabled });
    },
    changed: changed as (client: QueryClient, ...areas: Key[]) => Promise<void>,
    useAction: useAction as <T = void, R = unknown>(run: (input: T) => Promise<R>, areas: Key[], done?: string | ((result: R, input: T) => void)) => ReturnType<typeof useAction<T, R>>,
    useQuickAction: useQuickAction as <T = void, R = unknown>(run: (input: T) => Promise<R>, areas: Key[], done?: string | ((result: R, input: T) => void)) => ReturnType<typeof useQuickAction<T, R>>,
  };
}
