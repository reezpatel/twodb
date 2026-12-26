import type { KeeperFolderItem, KeeperFolderNode } from "./folder-tree";

/** Pure construction stays outside TSX so Node contract tests can import it directly. */
export function keeperFolderTree(folders: KeeperFolderItem[]): KeeperFolderNode[] {
  const nodes = new Map(folders.map((folder) => [folder.id, { folder, children: [] } as KeeperFolderNode]));
  const roots: KeeperFolderNode[] = [];
  const cyclic = (folder: KeeperFolderItem) => {
    const seen = new Set([folder.id]);
    let parent = folder.parentId;
    while (parent) {
      if (seen.has(parent)) return true;
      seen.add(parent);
      parent = folders.find((item) => item.id === parent)?.parentId ?? null;
    }
    return false;
  };
  for (const folder of folders) {
    const node = nodes.get(folder.id)!;
    const parent = folder.parentId && nodes.get(folder.parentId);
    if (parent && !cyclic(folder)) parent.children.push(node);
    else roots.push(node);
  }
  return roots;
}
