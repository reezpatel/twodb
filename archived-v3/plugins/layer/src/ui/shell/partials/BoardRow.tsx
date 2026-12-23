import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger, IconButton, Input, SidebarRow } from "@twodb/blocks";
import { MoreHorizontal, Pencil, Trash2 } from "lucide-react";
import type { Board } from "../../../shared/model.js";
import { useBoardRow } from "../hooks/useBoardRow";

export interface BoardRowProps {
  board: Board;
  active: boolean;
  onOpen(b: Board): void;
  onRename(b: Board, name: string): Promise<void> | void;
  onDelete(b: Board): Promise<void> | void;
}

/** One board in the sidebar: click to open, hover menu for rename / delete. */
export function BoardRow(props: BoardRowProps) {
  const r = useBoardRow(props.board, props.onRename);

  if (r.editing) {
    return (
      <Input
        autoFocus
        size="sm"
        value={r.name}
        aria-label="Board name"
        onChange={(e) => r.setName(e.target.value)}
        onBlur={() => void r.commit()}
        onKeyDown={(e) => {
          if (e.key === "Enter") void r.commit();
          if (e.key === "Escape") r.cancel();
        }}
      />
    );
  }

  return (
    <SidebarRow
      label={props.board.name}
      title={props.board.name}
      active={props.active}
      onSelect={() => props.onOpen(props.board)}
      actionsPinned={r.menuOpen}
      actions={
        <DropdownMenu open={r.menuOpen} onOpenChange={r.setMenuOpen}>
          <DropdownMenuTrigger asChild>
            <IconButton label="Board options" size="sm">
              <MoreHorizontal />
            </IconButton>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" onCloseAutoFocus={(e) => e.preventDefault()}>
            <DropdownMenuItem onSelect={() => r.startRename()}>
              <Pencil /> Rename
            </DropdownMenuItem>
            <DropdownMenuItem
              variant="destructive"
              onSelect={() => {
                if (window.confirm(`Delete "${props.board.name}"?`)) void props.onDelete(props.board);
              }}
            >
              <Trash2 /> Delete
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      }
    />
  );
}
