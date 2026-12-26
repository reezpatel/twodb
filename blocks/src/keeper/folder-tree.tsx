import { ChevronDown, ChevronRight, Folder, FolderOpen, FolderPlus, Inbox } from "lucide-react";
import * as React from "react";
import { Button } from "../button";
import { Text } from "../text";
import { cn } from "../utils";

export interface KeeperFolderItem {
  id: string;
  name: string;
  parentId: string | null;
  count?: number;
  disabled?: boolean;
}
export interface KeeperFolderNode { folder: KeeperFolderItem; children: KeeperFolderNode[]; count?: number }

export { keeperFolderTree } from "./tree";

export interface KeeperFolderTreeProps {
  nodes: KeeperFolderNode[];
  selected: string | null;
  onSelect: (id: string | null) => void;
  onNewFolder?: (parent: string | null) => void;
  allLabel?: string;
  unsortedLabel?: string;
  allCount?: number;
  unsortedCount?: number;
  label?: string;
}

/** Accessible nested folder navigation. Unsorted (`""`) is distinct from All (`null`). */
export function KeeperFolderTree({ nodes, selected, onSelect, onNewFolder, allLabel = "All bookmarks", unsortedLabel = "Unsorted", allCount, unsortedCount, label = "Bookmark folders" }: KeeperFolderTreeProps) {
  const [expanded, setExpanded] = React.useState<Set<string>>(() => new Set(nodes.map((node) => node.folder.id)));
  const toggle = (id: string) => setExpanded((old) => {
    const next = new Set(old);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });
  const known = new Set<string>();
  const visit = (list: KeeperFolderNode[]) => list.forEach((node) => { known.add(node.folder.id); visit(node.children); });
  visit(nodes);
  React.useEffect(() => {
    if (selected && known.has(selected)) setExpanded((old) => new Set([...old, selected]));
  }, [selected]); // Expansion is additive; folder data can arrive incrementally.
  return (
    <nav aria-label={label} data-slot="keeper-folder-tree" className="flex min-h-0 flex-col gap-1">
      <div className="flex items-center justify-between gap-2 px-1 pb-1">
        <Text variant="label">Library</Text>
        {onNewFolder ? <Button variant="quiet" size="iconSm" aria-label="New top-level folder" onClick={() => onNewFolder(null)}><FolderPlus /></Button> : null}
      </div>
      <ul className="grid gap-0.5">
        <li><TreeButton selected={selected === null} icon={<Inbox />} label={allLabel} count={allCount} onClick={() => onSelect(null)} /></li>
        <li><TreeButton selected={selected === ""} icon={<Folder />} label={unsortedLabel} count={unsortedCount} onClick={() => onSelect("")} /></li>
        {nodes.map((node) => <FolderNode key={node.folder.id} node={node} depth={0} selected={selected} expanded={expanded} onToggle={toggle} onSelect={onSelect} onNewFolder={onNewFolder} />)}
      </ul>
    </nav>
  );
}

function FolderNode({ node, depth, selected, expanded, onToggle, onSelect, onNewFolder }: { node: KeeperFolderNode; depth: number; selected: string | null; expanded: Set<string>; onToggle: (id: string) => void; onSelect: (id: string) => void; onNewFolder?: (parent: string) => void }) {
  const id = node.folder.id;
  const open = expanded.has(id);
  return (
    <li>
      <div className="group flex min-w-0 items-center rounded-md hover:bg-ink/[0.04]" style={{ paddingInlineStart: `${depth * 12}px` }}>
        {node.children.length ? (
          <Button variant="quiet" size="iconSm" className="size-11 sm:size-8" aria-label={`${open ? "Collapse" : "Expand"} ${node.folder.name}`} aria-expanded={open} onClick={() => onToggle(id)}>{open ? <ChevronDown /> : <ChevronRight />}</Button>
        ) : <span className="size-9 shrink-0" aria-hidden />}
        <div className="min-w-0 flex-1"><TreeButton selected={selected === id} disabled={node.folder.disabled} icon={open ? <FolderOpen /> : <Folder />} label={node.folder.name} count={node.count ?? node.folder.count} onClick={() => onSelect(id)} /></div>
        {onNewFolder ? <Button variant="quiet" size="iconSm" className="size-11 sm:size-8 opacity-0 focus:opacity-100 group-hover:opacity-100" aria-label={`New folder inside ${node.folder.name}`} onClick={() => onNewFolder(id)}><FolderPlus /></Button> : null}
      </div>
      {open && node.children.length ? <ul className="grid gap-0.5">{node.children.map((child) => <FolderNode key={child.folder.id} node={child} depth={depth + 1} selected={selected} expanded={expanded} onToggle={onToggle} onSelect={onSelect} onNewFolder={onNewFolder} />)}</ul> : null}
    </li>
  );
}

function TreeButton({ selected, icon, label, count, disabled, onClick }: { selected: boolean; icon: React.ReactNode; label: string; count?: number; disabled?: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      aria-current={selected ? "page" : undefined}
      disabled={disabled}
      onClick={onClick}
      className={cn("flex min-h-11 w-full sm:min-h-9 min-w-0 items-center gap-2 rounded-md px-2 text-left font-sans text-[13px] outline-none transition-colors hover:bg-ink/[0.05] focus-visible:outline-2 focus-visible:outline-ion-deep disabled:opacity-45 [&_svg]:size-4 [&_svg]:shrink-0", selected ? "bg-ink/10 font-medium text-ink" : "text-ink-muted")}
    >
      <span aria-hidden>{icon}</span><span className="min-w-0 flex-1 truncate">{label}</span>{count !== undefined ? <span className="text-xs tabular-nums text-ink-muted">{count}</span> : null}
    </button>
  );
}
