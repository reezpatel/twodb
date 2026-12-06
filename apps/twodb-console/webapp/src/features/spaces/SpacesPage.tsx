import * as React from "react";
import { useRef } from "react";
import { useSpaces } from "./hooks/useSpaces";
import { EmptySpaces } from "./partials/EmptySpaces";
import { SpaceFormDialog } from "./partials/SpaceFormDialog";
import { SpacesHeader } from "./partials/SpacesHeader";
import { SpacesTable } from "./partials/SpacesTable";
import { FeatureError, FeatureLoading } from "../../components/FeatureStates";

export interface SpacesPageProps {
  workspaceId: string;
  canManage: boolean;
  /** Called after a create/rename/delete so the shell's Space pickers refresh too. */
  onChanged?: () => void;
}

/** Calls only its holding hook and renders partials. The copy feedback is pure UI state and lives here. */
export function SpacesPage({ workspaceId, canManage, onChanged }: SpacesPageProps) {
  const s = useSpaces(workspaceId, canManage, onChanged);
  const [copiedId, setCopiedId] = React.useState<string | null>(null);
  const copyTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const copyId = async (space: { id: string }) => {
    try {
      await navigator.clipboard?.writeText(space.id);
    } catch {
      /* clipboard may be blocked; the id is still visible and selectable */
    }
    setCopiedId(space.id);
    if (copyTimer.current) clearTimeout(copyTimer.current);
    copyTimer.current = setTimeout(() => setCopiedId(null), 1500);
  };
  React.useEffect(
    () => () => {
      if (copyTimer.current) clearTimeout(copyTimer.current);
    },
    [],
  );

  const dialogBusy = s.dialog ? s.busyAction === (s.dialog.kind === "create" ? "create" : "rename") : false;

  return (
    <div className="flex w-full flex-col gap-5">
      <SpacesHeader count={s.spaces.length} canManage={s.canManage} onCreate={s.openCreate} />
      {s.error ? <FeatureError message={s.error} onDismiss={s.clearError} /> : null}
      {s.loading && s.spaces.length === 0 ? (
        <FeatureLoading label="Loading Spaces…" />
      ) : s.spaces.length === 0 ? (
        <EmptySpaces />
      ) : (
        <div className="overflow-hidden rounded-[10px] border border-outline bg-card">
          <SpacesTable
            spaces={s.spaces}
            canManage={s.canManage}
            copiedId={copiedId}
            confirmingId={s.confirmingId}
            busyId={s.busyId}
            onCopyId={(space) => void copyId(space)}
            onRename={s.openRename}
            onStartRemove={(space) => s.startRemove(space.id)}
            onCancelRemove={s.cancelConfirm}
            onConfirmRemove={(space) => void s.confirmRemove(space.id)}
          />
        </div>
      )}
      {s.dialog ? <SpaceFormDialog dialog={s.dialog} busy={dialogBusy} error={s.error} onSubmit={s.submitDialog} onClose={s.closeDialog} /> : null}
    </div>
  );
}

