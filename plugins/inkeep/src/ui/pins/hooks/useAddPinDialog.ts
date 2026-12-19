import { useEffect, useState } from "react";
import type { InkeepConsoleCreatePinInput } from "@twodb/blocks";
import type { Board } from "../../lib/inkeep-client";
import { useAddPinPreview } from "./useAddPinPreview";

export type CreatePinInput = Omit<InkeepConsoleCreatePinInput, "files">;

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

  const submit = async (input: InkeepConsoleCreatePinInput) => {
    if (!canSubmit) return;
    setBusy(true);
    setError(null);
    try {
      if (mode === "upload" && input.files && input.files.length > 0) {
        await onCreatePinFromFiles(
          {
            boardId: input.boardId,
            // Untitled: one file takes its name, several become "N media" (done in the client).
            title: input.title,
            note: input.note,
            tags: input.tags,
          },
          input.files,
        );
      } else {
        await onCreatePin({ boardId: input.boardId, url: input.url, note: input.note, tags: input.tags });
      }
      onOpenChange(false);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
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
