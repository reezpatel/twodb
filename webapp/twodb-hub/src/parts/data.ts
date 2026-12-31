import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createContext, useContext, useState } from "react";
import { call, messageOf, type Calls, type Methods, type WorkspaceId } from "../api/client.ts";
import type { AccountInfo, MeInfo } from "../api/kernel.ts";
import { useToast } from "./toasts.tsx";

/**
 * Who is signed in, with their workspaces; which workspace is open, where the hub has one; and who they are in it,
 * where that is known.
 */
export const AccountContext = createContext<{ account: AccountInfo; here?: WorkspaceId; me?: MeInfo } | undefined>(undefined);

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

export const useAccount = () => {
  const here = useContext(AccountContext);
  if (!here) throw new Error("useAccount outside the hub");
  return here.account;
};
/** The signed-in user and the open workspace. */
export const useHere = (): { account: AccountInfo; me: MeInfo } => {
  const here = useContext(AccountContext);
  if (!here?.me) throw new Error("useHere outside a workspace");
  return { account: here.account, me: here.me };
};
/** The workspace chosen in the menu of the user icon, for the pages of the hub: kept here and for the next visit. */
export function useChosenWorkspace(user: string, workspaces: AccountInfo["workspaces"]) {
  const key = `${CHOSEN}:${user}`;
  const [chosen, setChosen] = useState<WorkspaceId | undefined>(() => workspaces.find((w) => w.id === localStorage.getItem(key))?.id);
  const choose = (id: WorkspaceId) => {
    localStorage.setItem(key, id);
    setChosen(id);
  };
  return [chosen, choose] as const;
}

/** Where the workspace chosen in the menu is kept, for the next visit: per account, since another person may use this browser. */
const CHOSEN = "twodb-workspace";

/**
 * The open workspace: the one in the context, set by the ribbon from the address (`/w/<id>/…`) or the menu;
 * else the one that opens first.
 */
export function useHereId(account: AccountInfo): WorkspaceId | undefined {
  const here = useContext(AccountContext)?.here;
  return here ?? account.workspaces.find((w) => w.is_default)?.id ?? account.workspaces[0]?.id;
}

export const date = (ms: number) => new Date(ms).toLocaleDateString(undefined, { dateStyle: "medium" });
export const time = (ms: number) => new Date(ms).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
export const used = (ms: number | null) => (ms === null ? "Never used" : `Last used ${time(ms)}`);
