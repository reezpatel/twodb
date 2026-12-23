import { InkeepConsoleEditBookmarkDialog, type InkeepConsoleBookmarkDraft, type InkeepConsoleEditBookmarkPatch } from "@twodb/blocks";
import { useEffect, useState } from "react";
import type { Bookmark, BookmarkFolder } from "../lib/inkeep-client";
import { toBookmarkFolderTree } from "../lib/mappers";

interface EditBookmarkDialogProps {
  bookmark: Bookmark | null;
  folders: BookmarkFolder[];
  onOpenChange: (open: boolean) => void;
  onSave: (id: string, patch: InkeepConsoleEditBookmarkPatch) => Promise<unknown>;
}

/** Edit-bookmark adapter: title, URL, description, and nested-folder selection are controlled. */
export function EditBookmarkDialog({ bookmark, folders, onOpenChange, onSave }: EditBookmarkDialogProps) {
  const [value, setValue] = useState<InkeepConsoleBookmarkDraft>({ title: "", url: "", folderId: null });
  const [description, setDescription] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (bookmark) {
      setValue({ title: bookmark.title ?? "", url: bookmark.url, folderId: bookmark.folderId });
      setDescription(bookmark.description ?? "");
      setError(null);
    }
  }, [bookmark]);

  const save = async (patch: InkeepConsoleEditBookmarkPatch) => {
    if (!bookmark || busy) return;
    setBusy(true);
    setError(null);
    try {
      await onSave(bookmark.id, { ...patch, url: patch.url !== bookmark.url ? patch.url : undefined });
      onOpenChange(false);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy(false);
    }
  };

  return (
    <InkeepConsoleEditBookmarkDialog
      open={bookmark !== null}
      folders={toBookmarkFolderTree(folders)}
      value={value}
      description={description}
      busy={busy}
      error={error}
      onValueChange={setValue}
      onDescriptionChange={setDescription}
      onOpenChange={(next) => {
        if (!busy) onOpenChange(next);
      }}
      onSave={(patch) => void save(patch)}
    />
  );
}
