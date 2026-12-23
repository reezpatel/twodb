import { useState } from "react";
import type { TreeNode } from "../../../shared/model.js";
import type { Garden } from "../../lib/queries.js";

export type DropZone = "before" | "inside" | "after";

/**
 * Sidebar drag-and-drop: drop on an item's middle → nest inside, edges → reorder as sibling.
 * Dragging is bound to one Space section (records never move across Spaces): a drag started in a
 * section is ignored by every other section's rows.
 */
export function useTreeDnd(garden: Garden, siblingsOf: (parentId: string | null) => TreeNode[]) {
  const [dragging, setDragging] = useState<TreeNode | null>(null);
  const [draggingSpace, setDraggingSpace] = useState<string | null>(null);
  const [target, setTarget] = useState<{ id: string; zone: DropZone } | null>(null);

  const zoneFor = (e: React.DragEvent, node: TreeNode): DropZone => {
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const y = (e.clientY - r.top) / r.height;
    if (y < 0.28) return "before";
    if (y > 0.72) return "after";
    return node.kind === "database" && dragging?.kind === "database" ? "after" : "inside";
  };

  const drop = async (node: TreeNode, zone: DropZone) => {
    const src = dragging;
    setDragging(null);
    setDraggingSpace(null);
    setTarget(null);
    if (!src || src.id === node.id) return;
    if (zone === "inside") return garden.patchRecord(src.id, { parentId: node.id });
    const sibs = siblingsOf(node.parentId).filter((s) => s.id !== src.id);
    const i = sibs.findIndex((s) => s.id === node.id);
    const neighbor = zone === "before" ? sibs[i - 1] : sibs[i + 1];
    const position = neighbor ? (node.position + neighbor.position) / 2 : zone === "before" ? node.position - 1 : node.position + 1;
    return garden.patchRecord(src.id, { parentId: node.parentId, position });
  };

  return {
    dragging,
    target,
    /** `spaceId` = the section the row belongs to; rows of other sections never react to this drag. */
    bind: (node: TreeNode, spaceId: string) => ({
      draggable: true,
      onDragStart: (e: React.DragEvent) => {
        e.stopPropagation();
        e.dataTransfer.effectAllowed = "move";
        setDragging(node);
        setDraggingSpace(spaceId);
      },
      onDragEnd: () => (setDragging(null), setDraggingSpace(null), setTarget(null)),
      onDragOver: (e: React.DragEvent) => {
        if (!dragging || dragging.id === node.id || draggingSpace !== spaceId) return;
        e.preventDefault();
        e.stopPropagation();
        const zone = zoneFor(e, node);
        if (target?.id !== node.id || target.zone !== zone) setTarget({ id: node.id, zone });
      },
      onDrop: (e: React.DragEvent) => {
        e.preventDefault();
        e.stopPropagation();
        if (draggingSpace !== spaceId) return;
        void drop(node, zoneFor(e, node));
      },
    }),
  };
}
