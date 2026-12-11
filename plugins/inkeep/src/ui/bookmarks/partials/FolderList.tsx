import { FolderTreePanel, type FolderTreeNode } from "@twodb/blocks";
import { useMemo } from "react";
import type { BookmarkFolder } from "../../lib/inkeep-client";
import type { BookmarkSelection } from "../hooks/useBookmarks";
import { useFolderDnd } from "../hooks/useFolderDnd";

interface FolderListProps {
  folders: BookmarkFolder[];
  loading: boolean;
  selection: BookmarkSelection;
  totalCount: number;
  onSelect: (sel: BookmarkSelection) => void;
  onCreateFolder: (name: string, parentId?: string | null) => Promise<unknown>;
  onRenameFolder: (id: string, name: string) => Promise<unknown>;
  onMoveFolder: (id: string, parentId: string | null, position: number) => Promise<unknown>;
  onDeleteFolder: (id: string) => Promise<unknown>;
}

/** Builds a nested tree (parentId links) ordered by position. Orphans render at root. */
function buildTree(folders: BookmarkFolder[]): FolderTreeNode[] {
  const byParent = new Map<string | null, BookmarkFolder[]>();
  for (const f of folders) {
    const key = f.parentId && folders.some((p) => p.id === f.parentId) ? f.parentId : null;
    byParent.set(key, [...(byParent.get(key) ?? []), f]);
  }
  const sort = (list: BookmarkFolder[]) => [...list].sort((a, b) => a.position - b.position || a.createdAt.localeCompare(b.createdAt));
  const build = (parentId: string | null): FolderTreeNode[] =>
    sort(byParent.get(parentId) ?? []).map((f) => ({ id: f.id, name: f.name, count: f.bookmarkCount, children: build(f.id) }));
  return build(null);
}

/** Adapter: maps inkeep folders + drag state onto the blocks FolderTreePanel. */
export function FolderList(props: FolderListProps) {
  const tree = useMemo(() => buildTree(props.folders), [props.folders]);
  const dnd = useFolderDnd(props.folders, props.onMoveFolder);
  const byId = (id: string) => props.folders.find((f) => f.id === id);

  return (
    <FolderTreePanel
      tree={tree}
      selection={props.selection}
      totalCount={props.totalCount}
      loading={props.loading}
      onSelect={props.onSelect}
      onCreate={(name, parentId) => props.onCreateFolder(name, parentId)}
      onRename={props.onRenameFolder}
      onDelete={(id, name) => {
        if (window.confirm(`Delete folder "${name}" and all its contents?`)) void props.onDeleteFolder(id);
      }}
      dnd={{
        stateFor: dnd.stateFor,
        bind: (id) => {
          const f = byId(id);
          return f ? dnd.bind(f) : {};
        },
      }}
    />
  );
}
