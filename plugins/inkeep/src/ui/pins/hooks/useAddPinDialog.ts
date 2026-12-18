import { useEffect, useState } from "react";
import type { Board } from "../../lib/inkeep-client";
import { useAddPinPreview } from "./useAddPinPreview";

export interface CreatePinInput {
  boardId: string;
  url?: string | null;
  note?: string;
  title?: string;
  tags?: string[];
}

interface UseAddPinDialogArgs {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  boards: Board[];
  defaultBoardId: string | undefined;
  onCreatePin: (input: CreatePinInput) => Promise<unknown>;
  /** Media path: reserve → presigned PUT → pin. */
  onCreatePinFromFiles: (input: CreatePinInput, files: File[]) => Promise<unknown>;
}

type Mode = "link" | "upload";

/** Holding hook for AddPinDialog: link or media-upload modes + form state. */
export function useAddPinDialog({ open, onOpenChange, boards, defaultBoardId, onCreatePin, onCreatePinFromFiles }: UseAddPinDialogArgs) {
  const [mode, setMode] = useState<Mode>("link");
  const [url, setUrl] = useState("");
  const [note, setNote] = useState("");
  const [title, setTitle] = useState("");
  const [boardId, setBoardId] = useState<string>("");
  const [files, setFiles] = useState<File[]>([]);
  const [tags, setTags] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const preview = useAddPinPreview(url);

  // Reset whenever the dialog opens.
  useEffect(() => {
    if (open) {
      setMode("link");
      setUrl("");
      setNote("");
      setTitle("");
      setFiles([]);
      setTags([]);
      setError(null);
      setBoardId(defaultBoardId ?? boards[0]?.id ?? "");
    }
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  const canSubmit = !!boardId && !busy && (mode === "link" ? !!url.trim() : files.length > 0);

  const submit = async () => {
    if (!canSubmit) return;
    setBusy(true);
    setError(null);
    try {
      if (mode === "upload" && files.length > 0) {
        await onCreatePinFromFiles(
          {
            boardId,
            // Untitled: one file takes its name, several become "N media" (done in the client).
            title: title.trim() || undefined,
            note: note.trim() || undefined,
            tags: tags.length ? tags : undefined,
          },
          files,
        );
      } else {
        await onCreatePin({ boardId, url: url.trim(), note: note.trim() || undefined, tags: tags.length ? tags : undefined });
      }
      onOpenChange(false);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return {
    mode,
    setMode,
    url,
    setUrl,
    note,
    setNote,
    title,
    setTitle,
    boardId,
    setBoardId,
    files,
    setFiles,
    tags,
    setTags,
    busy,
    error,
    canSubmit,
    submit,
    preview,
  };
}
