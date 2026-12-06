import { useCallback, useMemo, useState } from "react";
import type { TreeNode } from "../../../shared/model.js";
import { useGarden, useTree, type Garden } from "../../lib/queries.js";
import { useKeypad, useNavigate } from "../../lib/keypad-context.js";
import { useTreeDnd, type DropZone } from "./useTreeDnd.js";

const EXPANDED_KEY = "garden.expanded";

export interface SidebarCtx {
  /** The section's Space: root creates land here and drops never leave it. */
  spaceId: string;
  childrenOf: (id: string | null) => TreeNode[];
  garden: Garden;
  dnd: { target: { id: string; zone: DropZone } | null; bind: (n: TreeNode, spaceId: string) => Record<string, unknown> };
  expanded: Set<string>;
  toggle: (id: string, open?: boolean) => void;
}

export interface SpaceSection {
  spaceId: string;
  name: string;
  loading: boolean;
  error: boolean;
  roots: TreeNode[];
  favorites: TreeNode[];
  defaultDatabaseId: string | undefined;
  ctx: SidebarCtx;
  rootDrop: { onDragOver: (e: React.DragEvent) => void; onDrop: (e: React.DragEvent) => void };
}

/**
 * Holding hook for the sidebar: one section per Space (Space is a top-level entity), expansion state,
 * drag-and-drop (inside a Space — records never move across Spaces) and new doc.
 */
export function useSidebar() {
  const { spaces } = useKeypad();
  const tree = useTree(spaces.map((s) => s.id));
  const garden = useGarden();
  const navigate = useNavigate();
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set(JSON.parse(localStorage.getItem(EXPANDED_KEY) ?? "[]") as string[]));

  const trees = tree.data?.spaces ?? [];
  // Tree nodes of every Space share one parent index: ids are UUIDs, so a parent id is never ambiguous across Spaces.
  const byParent = useMemo(() => {
    const m = new Map<string | null, TreeNode[]>();
    for (const n of trees.flatMap((t) => t.nodes)) m.set(n.parentId, [...(m.get(n.parentId) ?? []), n]);
    return m;
  }, [trees]);
  const childrenOf = useCallback((id: string | null) => byParent.get(id) ?? [], [byParent]);
  const dnd = useTreeDnd(garden, childrenOf);

  const toggle = useCallback((id: string, open?: boolean) => {
    setExpanded((s) => {
      const n = new Set(s);
      if (open ?? !n.has(id)) n.add(id);
      else n.delete(id);
      localStorage.setItem(EXPANDED_KEY, JSON.stringify([...n]));
      return n;
    });
  }, []);

  const shared = { childrenOf, garden, dnd, expanded, toggle };
  const sections: SpaceSection[] = spaces.map((space) => {
    const t = trees.find((x) => x.spaceId === space.id);
    return {
      spaceId: space.id,
      name: space.name,
      loading: !t && tree.isLoading,
      error: !!tree.error,
      roots: t ? t.nodes.filter((n) => n.parentId === null) : [],
      favorites: t?.favorites ?? [],
      defaultDatabaseId: t?.defaultDatabaseId,
      ctx: { ...shared, spaceId: space.id },
      rootDrop: {
        onDragOver: (e: React.DragEvent) => dnd.dragging && e.preventDefault(),
        onDrop: (e: React.DragEvent) => {
          e.preventDefault();
          if (dnd.dragging) void garden.patchRecord(dnd.dragging.id, { parentId: null });
        },
      },
    };
  });

  return {
    sections,
    async newDoc(spaceId: string, parentId: string | null = null) {
      const p = await garden.createPage({ parentId, spaceId });
      navigate(`/${p.id}`);
    },
    async newDatabase(spaceId: string) {
      const d = await garden.createDatabase({ spaceId });
      navigate(`/${d.database.id}`);
    },
  };
}
