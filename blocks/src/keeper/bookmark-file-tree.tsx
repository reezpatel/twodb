import * as React from "react";
import { FileTree, FileTreeFolder } from "../../elements/file-tree";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "../../compound/dropdown-menu";
import { IconButton } from "../icon-button";
import { Text } from "../text";
import { Ellipsis, FolderInput, FolderPlus, Inbox, Trash2 } from "lucide-react";
import { keeperDragType, type KeeperMoveSelection } from "./bookmark-row";

export interface BookmarkFolder { id: string; name: string; parent: string | null }

/** Nested library navigation with drop targets and an accessible folder-move action. */
export function BookmarkFileTree({ folders, selected, onSelect, onNewFolder, onDeleteFolder, onMoveFolder, onDrop, canDrop }: {
  folders: BookmarkFolder[];
  selected: string | null;
  onSelect: (id: string | null) => void;
  onNewFolder: (parent: string | null) => void;
  onDeleteFolder: (folder: BookmarkFolder) => void;
  onMoveFolder: (folder: BookmarkFolder) => void;
  onDrop: (destination: string | null, selection: KeeperMoveSelection) => void;
  canDrop?: (destination: string | null, selection: KeeperMoveSelection) => boolean;
}) {
  const [over, setOver] = React.useState<string | null>(null);
  const dragging = React.useRef<KeeperMoveSelection | null>(null);
  React.useEffect(() => {
    const start = (event: Event) => { dragging.current = (event as CustomEvent<KeeperMoveSelection>).detail; };
    const end = () => { dragging.current = null; setOver(null); };
    window.addEventListener("keeper-drag-start", start); window.addEventListener("dragend", end);
    return () => { window.removeEventListener("keeper-drag-start", start); window.removeEventListener("dragend", end); };
  }, []);
  const ids = folders.map((folder) => folder.id);
  const read = (event: React.DragEvent): KeeperMoveSelection | null => {
    try { const raw = event.dataTransfer.getData(keeperDragType); return raw ? JSON.parse(raw) as KeeperMoveSelection : null; } catch { return null; }
  };
  const drop = (destination: string | null, event: React.DragEvent) => {
    event.preventDefault(); setOver(null);
    const selection = read(event) ?? dragging.current;
    if (selection && canDrop?.(destination, selection) !== false) onDrop(destination, selection);
  };
  const dropProps = (destination: string | null) => ({
    "data-drop-folder": destination ?? "__keeper_root__",
    onDragOver: (event: React.DragEvent) => { const items = read(event) ?? dragging.current; if (event.dataTransfer.types.includes(keeperDragType) && canDrop?.(destination, items ?? { bookmarks: [], folders: [] }) !== false) { event.preventDefault(); event.stopPropagation(); event.dataTransfer.dropEffect = "move"; setOver(destination ?? "__keeper_root__"); } else setOver(null); },
    onDragEnter: (event: React.DragEvent) => { const items = read(event) ?? dragging.current; if (items && canDrop?.(destination, items) !== false) setOver(destination ?? "__keeper_root__"); }, onDragLeave: (event: React.DragEvent) => { if (!(event.currentTarget as HTMLElement).contains(event.relatedTarget as Node | null)) setOver(null); }, onDrop: (event: React.DragEvent) => drop(destination, event),
  });
  const render = (parent: string | null): React.ReactNode => folders.filter((folder) => folder.parent === parent).map((folder) => <FileTreeFolder key={folder.id} value={folder.id} name={folder.name} {...dropProps(folder.id)} dropActive={over === folder.id} draggable onDragStart={(event) => { dragging.current = { bookmarks: [], folders: [folder.id] }; event.dataTransfer.setData(keeperDragType, JSON.stringify({ bookmarks: [], folders: [folder.id] })); event.dataTransfer.effectAllowed = "move"; }} trailing={<DropdownMenu>
    <DropdownMenuTrigger asChild><IconButton size="sm" label={`Actions for ${folder.name}`}><Ellipsis /></IconButton></DropdownMenuTrigger>
    <DropdownMenuContent align="end" layer="top">
      <DropdownMenuItem onSelect={() => onNewFolder(folder.id)}><FolderPlus /> New subfolder</DropdownMenuItem>
      <DropdownMenuItem onSelect={() => onMoveFolder(folder)}><FolderInput /> Move folder</DropdownMenuItem>
      <DropdownMenuSeparator />
      <DropdownMenuItem variant="destructive" onSelect={() => onDeleteFolder(folder)}><Trash2 /> Delete folder</DropdownMenuItem>
    </DropdownMenuContent>
  </DropdownMenu>}>{render(folder.id)}</FileTreeFolder>);
  return <div data-slot="bookmark-file-tree">
    <div className="mb-2 flex items-center justify-between gap-2 px-1"><Text variant="label">Library</Text><IconButton label="New top-level folder" onClick={() => onNewFolder(null)}><FolderPlus /></IconButton></div>
    <FileTree ariaLabel="Bookmark folders" value={selected ?? "__keeper_root__"} onValueChange={(id) => onSelect(id === "__keeper_root__" ? null : id)} defaultExpandedIds={["__keeper_root__", ...ids]}>
      <FileTreeFolder value="__keeper_root__" name="Bookmarks" icon={<Inbox className="size-3.5" />} {...dropProps(null)} dropActive={over === "__keeper_root__"}>
        {render(null)}
      </FileTreeFolder>
    </FileTree>
    {over ? <Text variant="caption" className="sr-only">Drop to move the selection into this folder.</Text> : null}
  </div>;
}
