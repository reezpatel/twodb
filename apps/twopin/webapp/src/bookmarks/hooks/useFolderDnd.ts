import { useState } from "react";
import type { BookmarkFolderDto } from "../../lib/twopin-client.js";

export type DropZone = "before" | "inside" | "after";

interface DndState {
  dragging: BookmarkFolderDto | null;
  target: { id: string; zone: DropZone } | null;
}

/**
 * Sidebar folder drag-and-drop: drop on the middle of a row → nest inside it;
 * drop on the top/bottom edge → reorder as a sibling (fractional position).
 * Prevents dropping a folder into its own subtree.
 */
export function useFolderDnd(folders: BookmarkFolderDto[], onMove: (id: string, parentId: string | null, position: number) => Promise<unknown>) {
  const [state, setState] = useState<DndState>({ dragging: null, target: null });

  const isDescendant = (ancestorId: string, id: string): boolean => {
    let cur = folders.find((f) => f.id === id);
    while (cur?.parentId) {
      if (cur.parentId === ancestorId) return true;
      cur = folders.find((f) => f.id === cur!.parentId);
    }
    return false;
  };

  const siblingsOf = (parentId: string | null) =>
    folders
      .filter((f) => (f.parentId ?? null) === parentId)
      .sort((a, b) => a.position - b.position || a.createdAt.localeCompare(b.createdAt));

  const zoneFor = (e: React.DragEvent): DropZone => {
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const y = (e.clientY - r.top) / r.height;
    if (y < 0.28) return "before";
    if (y > 0.72) return "after";
    return "inside";
  };

  const drop = async (node: BookmarkFolderDto, zone: DropZone) => {
    const src = state.dragging;
    setState({ dragging: null, target: null });
    if (!src || src.id === node.id) return;
    if (isDescendant(src.id, node.id)) return; // cycle guard (backend also checks)

    if (zone === "inside") {
      // Nest: append as the last child of the target.
      const kids = siblingsOf(node.id);
      const position = kids.length ? kids[kids.length - 1].position + 1 : 1;
      return onMove(src.id, node.id, position);
    }
    // Reorder as a sibling of the target.
    const sibs = siblingsOf(node.parentId).filter((s) => s.id !== src.id);
    const i = sibs.findIndex((s) => s.id === node.id);
    const before = zone === "before" ? sibs[i - 1] : sibs[i];
    const after = zone === "before" ? sibs[i] : sibs[i + 1];
    const position = before && after ? (before.position + after.position) / 2 : before ? before.position + 1 : after ? after.position - 1 : 1;
    return onMove(src.id, node.parentId, position);
  };

  return {
    /** Current drop indicator for a folder row, or null. */
    stateFor: (id: string): DropZone | null => (state.target?.id === id ? state.target.zone : null),
    isDragging: () => state.dragging !== null,
    bind: (node: BookmarkFolderDto) => ({
      draggable: true,
      onDragStart: (e: React.DragEvent) => {
        e.stopPropagation();
        e.dataTransfer.effectAllowed = "move";
        setState({ dragging: node, target: null });
      },
      onDragEnd: () => setState({ dragging: null, target: null }),
      onDragOver: (e: React.DragEvent) => {
        const { dragging } = state;
        if (!dragging || dragging.id === node.id || isDescendant(dragging.id, node.id)) return;
        e.preventDefault();
        e.stopPropagation();
        const zone = zoneFor(e);
        if (state.target?.id !== node.id || state.target.zone !== zone) setState({ dragging, target: { id: node.id, zone } });
      },
      onDrop: (e: React.DragEvent) => {
        e.preventDefault();
        e.stopPropagation();
        void drop(node, zoneFor(e));
      },
    }),
  };
}

