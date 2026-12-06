import { useCallback, useState } from "react";
import { spacesApi } from "../../../lib/api";
import { errorMessage } from "../../../lib/format";

export interface UseSpaceMutationsResult {
  /** Id of the Space being deleted (only that row's button spins). */
  busyId: string | null;
  /** Dialog-level action in flight ("create" | "rename"). */
  busyAction: "create" | "rename" | null;
  error: string | null;
  create: (name: string) => Promise<boolean>;
  rename: (spaceId: string, name: string) => Promise<boolean>;
  remove: (spaceId: string) => Promise<boolean>;
  clearError: () => void;
}

/** Create / rename / delete. Every mutation reloads through the caller so the table stays the single source of truth. */
export function useSpaceMutations(
  workspaceId: string,
  reload: () => Promise<void>,
  onChanged?: () => void,
): UseSpaceMutationsResult {
  const [busyId, setBusyId] = useState<string | null>(null);
  const [busyAction, setBusyAction] = useState<"create" | "rename" | null>(null);
  const [error, setError] = useState<string | null>(null);

  const run = useCallback(
    async (work: () => Promise<unknown>, message: string) => {
      try {
        await work();
        await reload();
        onChanged?.();
        return true;
      } catch (cause) {
        setError(errorMessage(cause, message));
        return false;
      }
    },
    [reload, onChanged],
  );

  const create = useCallback(
    async (name: string) => {
      setBusyAction("create");
      setError(null);
      const ok = await run(() => spacesApi.create(workspaceId, name), "Unable to create Space");
      setBusyAction(null);
      return ok;
    },
    [run, workspaceId],
  );
  const rename = useCallback(
    async (spaceId: string, name: string) => {
      setBusyAction("rename");
      setError(null);
      const ok = await run(() => spacesApi.rename(workspaceId, spaceId, name), "Unable to rename Space");
      setBusyAction(null);
      return ok;
    },
    [run, workspaceId],
  );
  const remove = useCallback(
    async (spaceId: string) => {
      setBusyId(spaceId);
      setError(null);
      const ok = await run(() => spacesApi.delete(workspaceId, spaceId), "Unable to delete Space");
      setBusyId(null);
      return ok;
    },
    [run, workspaceId],
  );

  return { busyId, busyAction, error, create, rename, remove, clearError: () => setError(null) };
}

