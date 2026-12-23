import { useCallback, useState } from "react";
import type { SpaceSummary } from "../../../lib/api";
import { useSpacesData } from "./useSpacesData";
import { useSpaceMutations } from "./useSpaceMutations";

export type SpaceDialog = { kind: "create" } | { kind: "rename"; space: SpaceSummary } | null;

/** Holding hook for SpacesPage: composes the list + mutations and owns which dialog / delete confirmation is open. */
export function useSpaces(workspaceId: string, canManage: boolean, onChanged?: () => void) {
  const data = useSpacesData(workspaceId);
  const mutations = useSpaceMutations(workspaceId, data.reload, onChanged);
  const [dialog, setDialog] = useState<SpaceDialog>(null);
  /** Id of the Space whose "Delete?" confirmation is armed (two-click, like key revoke). */
  const [confirmingId, setConfirmingId] = useState<string | null>(null);

  const closeDialog = useCallback(() => setDialog(null), []);
  const cancelConfirm = useCallback(() => setConfirmingId(null), []);

  const submitDialog = useCallback(
    async (name: string) => {
      if (!dialog) return;
      if (dialog.kind === "create") {
        if (await mutations.create(name)) setDialog(null);
      } else if (await mutations.rename(dialog.space.id, name)) setDialog(null);
    },
    [dialog, mutations],
  );

  const confirmRemove = useCallback(
    async (spaceId: string) => {
      if (await mutations.remove(spaceId)) setConfirmingId(null);
    },
    [mutations],
  );

  return {
    ...data,
    busyId: mutations.busyId,
    busyAction: mutations.busyAction,
    error: data.error ?? mutations.error,
    clearError: mutations.clearError,
    dialog,
    openCreate: () => setDialog({ kind: "create" }),
    openRename: (space: SpaceSummary) => setDialog({ kind: "rename", space }),
    closeDialog,
    submitDialog,
    confirmingId,
    startRemove: (spaceId: string) => setConfirmingId(spaceId),
    cancelConfirm,
    confirmRemove,
    canManage,
  };
}

export type SpacesState = ReturnType<typeof useSpaces>;

