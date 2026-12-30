import { useState } from "react";
import { Ellipsis, ExternalLink, Folder, Pencil, Trash2 } from "lucide-react";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "../../compound/dropdown-menu";
import { Checkbox } from "../checkbox";
import { FormDialog } from "../form-dialog";
import { Select } from "../select";
import { Field } from "../field";
import { IconButton } from "../icon-button";
import { cn } from "../utils";

export interface KeeperMoveSelection {
  bookmarks: string[];
  folders: string[];
}

export const keeperDragType = "application/x-twodb-keeper-items";

function beginDrag(event: React.DragEvent, selection: KeeperMoveSelection) {
  window.dispatchEvent(new CustomEvent("keeper-drag-start", { detail: selection }));
  event.dataTransfer.setData(keeperDragType, JSON.stringify(selection));
  event.dataTransfer.effectAllowed = "move";
}

/** A single-line selectable library row with a URL revealed beside its title. */
export function KeeperBookmarkRow({ title, url, busy = false, selected = false, selection, onOpen, onExternal, onEdit, onDelete, onMove, dragSelection }: {
  title: string;
  url: string;
  busy?: boolean;
  selected?: boolean;
  selection?: { onClick: (event: React.MouseEvent) => void; label: string };
  onOpen: () => void;
  onExternal: () => void;
  onEdit: () => void;
  onDelete: () => void;
  onMove: () => void;
  dragSelection?: KeeperMoveSelection;
}) {
  return <li data-slot="keeper-bookmark-row" aria-busy={busy || undefined} draggable={!!dragSelection} onDragStart={dragSelection ? (event) => beginDrag(event, dragSelection) : undefined} className={cn("group flex h-8 min-w-0 items-center gap-1 px-2 transition-colors hover:bg-elevation-3 focus-within:bg-elevation-3", busy && "opacity-60", selected && "bg-info/[0.06]")}>
    {selection ? <Checkbox size="sm" aria-label={selection.label} checked={selected} onClick={(event) => { event.preventDefault(); selection.onClick(event); }} onCheckedChange={() => {}} /> : null}
    <button type="button" onClick={onOpen} className="typ-body min-w-0 shrink truncate rounded-sm text-left outline-none hover:underline focus-visible:outline-2 focus-visible:outline-ion-deep focus-visible:outline-offset-2">{title}</button>
    <a href={url} target="_blank" rel="noopener noreferrer" aria-label={`Open ${title} in a new tab`} onClick={(event) => { event.preventDefault(); onExternal(); }} className="typ-caption flex min-w-0 flex-1 items-center gap-1 rounded-sm opacity-0 outline-none transition-opacity hover:underline focus-visible:opacity-100 focus-visible:outline-2 focus-visible:outline-ion-deep focus-visible:outline-offset-2 group-hover:opacity-100 group-focus-within:opacity-100">
      <span className="typ-caption min-w-0 truncate">{url}</span><ExternalLink aria-hidden className="size-3 shrink-0" />
    </a>
    <DropdownMenu>
      <DropdownMenuTrigger asChild><IconButton label={`Actions for ${title}`} size="sm"><Ellipsis /></IconButton></DropdownMenuTrigger>
      <DropdownMenuContent align="end" layer="top">
        <DropdownMenuItem onSelect={onEdit}><Pencil /> Edit</DropdownMenuItem>
        <DropdownMenuItem onSelect={onMove}><Folder /> Move to folder</DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem variant="destructive" onSelect={onDelete}><Trash2 /> Delete</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  </li>;
}

/** A nested folder in the library list. Moving it includes its complete subtree. */
export function KeeperFolderRow({ name, selected = false, selection, onOpen, onMove, dragSelection }: {
  name: string;
  selected?: boolean;
  selection?: { onClick: (event: React.MouseEvent) => void; label: string };
  onOpen: () => void;
  onMove: () => void;
  dragSelection?: KeeperMoveSelection;
}) {
  return <li data-slot="keeper-folder-row" draggable={!!dragSelection} onDragStart={dragSelection ? (event) => beginDrag(event, dragSelection) : undefined} className={cn("group flex h-8 min-w-0 items-center gap-2 px-2 transition-colors hover:bg-elevation-3 focus-within:bg-elevation-3", selected && "bg-info/[0.06]")}>
    {selection ? <Checkbox size="sm" aria-label={selection.label} checked={selected} onClick={(event) => { event.preventDefault(); selection.onClick(event); }} onCheckedChange={() => {}} /> : null}
    <button type="button" onClick={onOpen} className="typ-body flex min-w-0 flex-1 items-center gap-2 truncate rounded-sm text-left outline-none hover:underline focus-visible:outline-2 focus-visible:outline-ion-deep focus-visible:outline-offset-2"><Folder aria-hidden className="size-4 shrink-0 text-materials" /><span className="typ-body min-w-0 truncate">{name}</span></button>
    <IconButton label={`Move ${name} to a folder`} size="sm" className="opacity-0 focus-visible:opacity-100 group-hover:opacity-100 group-focus-within:opacity-100" onClick={onMove}><Folder /></IconButton>
    <DropdownMenu>
      <DropdownMenuTrigger asChild><IconButton label={`Actions for ${name}`} size="sm"><Ellipsis /></IconButton></DropdownMenuTrigger>
      <DropdownMenuContent align="end" layer="top"><DropdownMenuItem onSelect={onMove}><Folder /> Move folder and contents</DropdownMenuItem></DropdownMenuContent>
    </DropdownMenu>
  </li>;
}

/** Keyboard-accessible fallback for dragging a mixed selection onto a folder. */
export function KeeperMoveDialog({ title, folders, current = null, error, busy = false, onMove, onClose }: {
  title: string;
  folders: { id: string; name: string; disabled?: boolean }[];
  current?: string | null;
  error?: string;
  busy?: boolean;
  onMove: (destination: string | null) => void;
  onClose: () => void;
}) {
  const [destination, setDestination] = useState(current ?? "");
  return <FormDialog open onOpenChange={(open) => !open && !busy && onClose()} title={title} description="Choose a folder. Moving a folder keeps all nested folders and bookmarks together." submitLabel="Move" busy={busy} error={error} onSubmit={() => onMove(destination || null)}>
    <Field label="Destination folder"><Select aria-label="Destination folder" value={destination} onValueChange={setDestination} options={[{ value: "", label: "Unsorted" }, ...folders.map((folder) => ({ value: folder.id, label: folder.name, disabled: folder.disabled }))]} /></Field>
  </FormDialog>;
}
