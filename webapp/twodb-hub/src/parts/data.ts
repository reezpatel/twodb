import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useLocation, useOutletContext } from "react-router";
import { call, messageOf, type Calls, type Methods, type WorkspaceId } from "../api/client.ts";
import type { AccountInfo, MeInfo } from "../api/kernel.ts";
import { useToast } from "./toasts.tsx";

/** Reads something and keeps it fresh. */
export function useRead<K extends Calls>(method: K, params: Methods[K]["params"], workspace?: WorkspaceId, enabled = true) {
  return useQuery({ queryKey: [workspace ?? "", method, params], queryFn: () => call(method, params, workspace), enabled });
}

/** For what changes something: afterwards everything on the page is read again. */
export function useAction<T, R = unknown>(run: (input: T) => Promise<R>, done?: string | ((result: R, input: T) => void)) {
  const client = useQueryClient();
  const toast = useToast();
  return useMutation({
    mutationFn: run,
    onSuccess: async (result, input) => {
      if (typeof done === "string") toast(done);
      else done?.(result, input);
      await client.invalidateQueries();
    },
  });
}
/** The same for a button without a dialog, so that a problem is shown somewhere. */
export function useQuickAction<T, R = unknown>(run: (input: T) => Promise<R>, done?: string | ((result: R, input: T) => void)) {
  const toast = useToast();
  const action = useAction(run, done);
  return { busy: action.isPending, run: (input: T) => action.mutate(input, { onError: (e) => toast(messageOf(e), "error") }) };
}

export const useAccount = () => useOutletContext<{ account: AccountInfo }>().account;
/** The open workspace. */
export const useHere = () => useOutletContext<{ account: AccountInfo; me: MeInfo }>();

/** The open workspace. On pages that belong to none, the one that opens first. */
export function useHereId({ workspaces }: AccountInfo): WorkspaceId | undefined {
  const asked = useLocation().pathname.match(/^\/w\/([^/]+)/)?.[1];
  return (workspaces.find((w) => w.id === asked) ?? workspaces.find((w) => w.is_default) ?? workspaces[0])?.id;
}

export const date = (ms: number) => new Date(ms).toLocaleDateString(undefined, { dateStyle: "medium" });
export const time = (ms: number) => new Date(ms).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
export const used = (ms: number | null) => (ms === null ? "Never used" : `Last used ${time(ms)}`);
