import type { ReactNode } from "react";
import { Loader2, Upload } from "lucide-react";
import { Button } from "@twodb/blocks";

export interface StorageToolbarProps {
  canWrite: boolean;
  busy: boolean;
  uploadInputRef: React.RefObject<HTMLInputElement | null>;
  onUpload: (files: FileList | null) => void;
  /** Right-aligned extra (e.g. the Load more control). */
  children?: ReactNode;
}

/** Dumb/presentational — the row above the table: a hint on the left, Upload (admins) on the right. */
export function StorageToolbar({ canWrite, busy, uploadInputRef, onUpload, children }: StorageToolbarProps) {
  return (
    <div className="flex items-center justify-between gap-3 border-b border-outline px-3 py-2">
      <span className="truncate text-[11px] text-muted-foreground">{canWrite ? "Uploads land in the open folder" : "Browsing read-only"}</span>
      <span className="flex items-center gap-2">
        {children}
        {canWrite ? (
          <>
            <input ref={uploadInputRef} type="file" multiple hidden onChange={(event) => onUpload(event.target.files)} />
            <Button size="sm" variant="secondary" disabled={busy} onClick={() => uploadInputRef.current?.click()} className="gap-1.5">
              {busy ? <Loader2 size={13} className="animate-spin" aria-hidden /> : <Upload size={13} strokeWidth={1.75} aria-hidden />}
              Upload
            </Button>
          </>
        ) : null}
      </span>
    </div>
  );
}

