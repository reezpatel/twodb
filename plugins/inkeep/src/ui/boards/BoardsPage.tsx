import { useState } from "react";
import type { Pin } from "../lib/inkeep-client";
import { useInkeep } from "../state/InkeepProvider";
import { usePageHeader } from "../shell/usePageHeader";
import { PinGrid } from "../pins/PinGrid";
import { TagFilterBar } from "../pins/TagFilterBar";
import { AddPinDialog } from "../pins/AddPinDialog";
import { EditPinDialog } from "../pins/EditPinDialog";
import { PinDetailDialog } from "../pins/PinDetailDialog";
import { CreateBoardDialog } from "./CreateBoardDialog";

/** Boards page: masonry pin grid for the selected board (or all pins). */
export function BoardsPage() {
  const tp = useInkeep();
  const [addPinOpen, setAddPinOpen] = useState(false);
  const [editingPin, setEditingPin] = useState<Pin | null>(null);
  const [viewingPin, setViewingPin] = useState<Pin | null>(null);

  usePageHeader({
    title: tp.selectedBoard ? tp.selectedBoard.name : "All pins",
    subtitle: tp.selectedBoard?.description ?? `${tp.pins.length} pin${tp.pins.length === 1 ? "" : "s"}`,
    actionLabel: "Add pin",
    onAction: () => setAddPinOpen(true),
  });

  return (
    <div className="flex h-full min-h-0 flex-col">
      <TagFilterBar activeTag={tp.activeTag} onSelect={tp.setActiveTag} />
      <PinGrid
        pins={tp.pins}
        loading={tp.pinsLoading}
        error={tp.pinsError}
        boardSelected={tp.selectedBoard !== undefined || tp.boards.length > 0}
        onOpenPin={setViewingPin}
        onEditPin={setEditingPin}
        onRefreshPin={tp.refreshPin}
        onDeletePin={tp.deletePin}
        onAddPin={() => setAddPinOpen(true)}
      />
      <PinDetailDialog pin={viewingPin} onOpenChange={(open) => !open && setViewingPin(null)} />
      <AddPinDialog open={addPinOpen} onOpenChange={setAddPinOpen} boards={tp.boards} defaultBoardId={tp.selectedBoard?.id} onCreatePin={tp.createPin} onCreatePinFromFiles={tp.createPinFromFiles} />
      <EditPinDialog pin={editingPin} boards={tp.boards} onOpenChange={(open) => !open && setEditingPin(null)} onSave={tp.updatePin} />
      <CreateBoardDialog />
    </div>
  );
}

