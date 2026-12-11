import * as React from "react";
import { Download, Link2, Pencil, Trash2, RotateCcw } from "lucide-react";
import { cn } from "../../lib/utils";
import { formatFileSize, relativeTime } from "../../lib/format";
import { Checkbox } from "../ui/form/checkbox";
import { IconButton } from "../ui/icon-button/icon-button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "../ui/table/table";
import { FileGlyph } from "./file-glyph";
import type { DriveEntry } from "./drive-types";

export interface DriveFileListProps {
  entries: DriveEntry[];
  selectedIds: Set<string>;
  onToggle: (id: string) => void;
  /** `files` shows download/rename/share/delete; `trash` shows original path + restore/purge. */
  mode?: "files" | "trash";
  onOpen?: (entry: DriveEntry) => void;
  onDownload?: (entry: DriveEntry) => void;
  onRename?: (entry: DriveEntry) => void;
  onShare?: (entry: DriveEntry) => void;
  onDelete?: (entry: DriveEntry) => void;
  onRestore?: (entry: DriveEntry) => void;
  emptyText?: React.ReactNode;
  loading?: boolean;
  footer?: React.ReactNode;
  className?: string;
}

/** Selectable table of drive entries. */
function DriveFileList({ entries, selectedIds, onToggle, mode = "files", onOpen, onDownload, onRename, onShare, onDelete, onRestore, emptyText, loading, footer, className }: DriveFileListProps) {
  const trash = mode === "trash";
  const cols = trash ? 6 : 5;
  return (
    <div data-slot="drive-file-list" className={cn("overflow-hidden rounded-xl border border-outline bg-card", className)}>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead className="w-8" />
            <TableHead>Name</TableHead>
            {trash ? <TableHead>Original path</TableHead> : null}
            <TableHead className="w-24">Size</TableHead>
            <TableHead className="w-36">{trash ? "Trashed" : "Modified"}</TableHead>
            <TableHead className="w-40" />
          </TableRow>
        </TableHeader>
        <TableBody>
          {entries.map((entry) => (
            <TableRow
              key={entry.id}
              data-state={selectedIds.has(entry.id) ? "selected" : undefined}
              className="cursor-pointer"
              onClick={() => (entry.type === "folder" && onOpen ? onOpen(entry) : onToggle(entry.id))}
            >
              <TableCell onClick={(e) => e.stopPropagation()}>
                <Checkbox checked={selectedIds.has(entry.id)} onCheckedChange={() => onToggle(entry.id)} aria-label={`Select ${entry.name}`} />
              </TableCell>
              <TableCell className="max-w-0">
                <span className="flex items-center gap-2">
                  {trash ? null : <FileGlyph entry={entry} />}
                  <span className="truncate">{entry.name}</span>
                </span>
              </TableCell>
              {trash ? <TableCell className="text-xs text-ink-muted">{entry.originalPath ?? entry.path}</TableCell> : null}
              <TableCell className="text-xs text-ink-muted">{entry.type === "file" ? formatFileSize(entry.size) : "—"}</TableCell>
              <TableCell className="text-xs text-ink-muted">{relativeTime(entry.updatedAt)}</TableCell>
              <TableCell onClick={(e) => e.stopPropagation()}>
                <span className="flex items-center justify-end gap-1">
                  {trash ? (
                    <>
                      {onRestore ? <IconButton label="Restore" onClick={() => onRestore(entry)}><RotateCcw /></IconButton> : null}
                      {onDelete ? <IconButton label="Delete forever" variant="danger" onClick={() => onDelete(entry)}><Trash2 /></IconButton> : null}
                    </>
                  ) : (
                    <>
                      {entry.type === "file" && onDownload ? <IconButton label="Download" onClick={() => onDownload(entry)}><Download /></IconButton> : null}
                      {onRename ? <IconButton label="Rename" onClick={() => onRename(entry)}><Pencil /></IconButton> : null}
                      {onShare ? <IconButton label="Share link" onClick={() => onShare(entry)}><Link2 /></IconButton> : null}
                      {onDelete ? <IconButton label="Delete" variant="danger" onClick={() => onDelete(entry)}><Trash2 /></IconButton> : null}
                    </>
                  )}
                </span>
              </TableCell>
            </TableRow>
          ))}
          {entries.length === 0 && !loading ? (
            <TableRow>
              <TableCell colSpan={cols} className="p-8 text-center text-sm text-ink-muted">
                {emptyText ?? "Nothing here."}
              </TableCell>
            </TableRow>
          ) : null}
        </TableBody>
      </Table>
      {footer ? <div className="flex items-center justify-between border-t border-outline px-3 py-1.5 text-xs text-ink-muted">{footer}</div> : null}
    </div>
  );
}

export { DriveFileList };
