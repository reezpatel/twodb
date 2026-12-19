import { useState } from "react";
import type { InkeepConsoleDeleteTarget } from "@twodb/blocks";
import { useInkeep } from "../state/InkeepProvider";
import { usePageHeader } from "../shell/usePageHeader";
import { PinGrid } from "../pins/PinGrid";
import { AddPinDialog } from "../pins/AddPinDialog";
import { EditPinDialog } from "../pins/EditPinDialog";
import { DeleteConfirmation } from "../DeleteConfirmation";

/** Desktop list/inspector or mobile pin page; the selected ID comes from the host URL. */
export function BoardsPage() {
  const tp = useInkeep();
  const [addPinOpen, setAddPinOpen] = useState(false);
  const [editingPinId, setEditingPinId] = useState<string | null>(null);
  const editingPin = editingPinId === tp.selectedPinId ? tp.selectedPin : (tp.pins.find((pin) => pin.id === editingPinId) ?? null);
  const [deleteTarget, setDeleteTarget] = useState<InkeepConsoleDeleteTarget | null>(null);

  usePageHeader({
    title: tp.selectedBoard?.name ?? "All pins",
    subtitle: tp.selectedBoard ? undefined : `${tp.pins.length} pin${tp.pins.length === 1 ? "" : "s"}`,
    actionLabel: "Add pin",
    onAction: () => setAddPinOpen(true),
  });

  return (
    <div className="flex h-full min-h-0 flex-col">
      <PinGrid
        pins={tp.pins}
        loading={tp.pinsLoading}
        error={tp.pinsError}
        activeTag={tp.activeTag}
        onSelectTag={tp.setActiveTag}
        onOpenPin={tp.openPin}
        onClosePin={tp.closePin}
        onEditPin={setEditingPinId}
        onRefreshPin={tp.refreshPin}
        onDeletePin={(id) => {
          const pin = tp.selectedPinId === id ? tp.selectedPin : tp.pins.find((candidate) => candidate.id === id);
          if (pin) setDeleteTarget({ kind: "pin", id, name: pin.title ?? pin.url ?? "Untitled pin" });
        }}
        onAddPin={() => setAddPinOpen(true)}
      />
      <AddPinDialog
        open={addPinOpen}
        onOpenChange={setAddPinOpen}
        boards={tp.boards}
        defaultBoardId={tp.selectedBoard?.id}
        onCreatePin={tp.createPin}
        onCreatePinFromFiles={tp.createPinFromFiles}
      />
      <EditPinDialog pin={editingPin} boards={tp.boards} onOpenChange={(open) => !open && setEditingPinId(null)} onSave={tp.updatePin} />
      <DeleteConfirmation
        target={deleteTarget}
        onOpenChange={(open) => {
          if (!open) setDeleteTarget(null);
        }}
        onDeletePin={tp.deletePin}
      />
    </div>
  );
}
