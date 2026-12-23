import { InkeepConsoleAddBookmarkDialog, type InkeepConsoleBookmarkDraft, type InkeepConsoleCreateBookmarkInput } from "@twodb/blocks";
import { useEffect, useState } from "react";
import type { BookmarkFolder } from "../lib/inkeep-client";
import { toBookmarkFolderTree } from "../lib/mappers";

interface AddBookmarkDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  folders: BookmarkFolder[];
  defaultFolderId: string | null;
  onCreate: (input: InkeepConsoleCreateBookmarkInput) => Promise<unknown>;
}

/** Add-bookmark adapter: server-side metadata behavior is unchanged. */
export function AddBookmarkDialog({ open, onOpenChange, folders, defaultFolderId, onCreate }: AddBookmarkDialogProps) {
  const [value, setValue] = useState<InkeepConsoleBookmarkDraft>({ title: "", url: "", folderId: defaultFolderId });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setValue({ title: "", url: "", folderId: defaultFolderId });
      setError(null);
    }
  }, [open, defaultFolderId]);

  const create = async (input: InkeepConsoleCreateBookmarkInput) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await onCreate(input);
      onOpenChange(false);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy(false);
    }
  };

  return (
    <InkeepConsoleAddBookmarkDialog
      open={open}
      folders={toBookmarkFolderTree(folders)}
      value={value}
      busy={busy}
      error={error}
      onValueChange={setValue}
      onOpenChange={(next) => {
        if (!busy) onOpenChange(next);
      }}
      onCreate={(input) => void create(input)}
    />
  );
}
