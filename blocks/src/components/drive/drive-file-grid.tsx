import * as React from "react";
import { Folder } from "lucide-react";
import { cn } from "../../lib/utils";
import { formatFileSize } from "../../lib/format";
import { FileGlyph } from "./file-glyph";
import type { DriveEntry } from "./drive-types";

export interface DriveFileGridProps {
  entries: DriveEntry[];
  selectedIds: Set<string>;
  onToggle: (id: string) => void;
  onOpen: (entry: DriveEntry) => void;
  /** Return a preview node for an entry (e.g. an image thumbnail); fall back to the glyph when undefined. */
  renderPreview?: (entry: DriveEntry) => React.ReactNode | undefined;
  loading?: boolean;
  emptyText?: React.ReactNode;
  className?: string;
}

/** Tile view of drive entries. */
function DriveFileGrid({ entries, selectedIds, onToggle, onOpen, renderPreview, loading, emptyText, className }: DriveFileGridProps) {
  return (
    <div data-slot="drive-file-grid" className={cn("grid grid-cols-[repeat(auto-fill,minmax(160px,1fr))] gap-3", className)}>
      {entries.map((entry) => {
        const preview = renderPreview?.(entry);
        return (
          <button
            key={entry.id}
            type="button"
            data-selected={selectedIds.has(entry.id)}
            onClick={() => (entry.type === "folder" ? onOpen(entry) : onToggle(entry.id))}
            className="flex flex-col items-center gap-2 rounded-xl border border-outline bg-card p-4 text-center outline-none transition-colors hover:bg-stone focus-visible:outline-2 focus-visible:outline-ion-deep data-[selected=true]:bg-stone data-[selected=true]:border-ink"
          >
            {entry.type === "folder" ? <Folder aria-hidden className="size-8 text-ion" /> : (preview ?? <FileGlyph entry={entry} size="lg" />)}
            <span className="w-full truncate text-xs font-medium text-ink">{entry.name}</span>
            <span className="text-[10px] text-ink-muted">{entry.type === "file" ? formatFileSize(entry.size) : "folder"}</span>
          </button>
        );
      })}
      {entries.length === 0 && !loading ? <p className="col-span-full p-8 text-center text-sm text-ink-muted">{emptyText ?? "Nothing here yet."}</p> : null}
    </div>
  );
}

export { DriveFileGrid };
