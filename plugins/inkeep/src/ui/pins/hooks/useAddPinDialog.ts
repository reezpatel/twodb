import { useEffect, useRef, useState } from "react";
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
  /** Media path: reserve → presigned PUT → pin (base64 fallback on hosts that cannot presign). */
  onCreatePinFromFile: (input: CreatePinInput, file: File) => Promise<unknown>;
}

type Mode = "link" | "upload";

/** Holding hook for AddPinDialog: link or media-upload modes + form state. */
export function useAddPinDialog({ open, onOpenChange, boards, defaultBoardId, onCreatePin, onCreatePinFromFile }: UseAddPinDialogArgs) {
  const [mode, setMode] = useState<Mode>("link");
  const [url, setUrl] = useState("");
  const [note, setNote] = useState("");
  const [title, setTitle] = useState("");
  const [boardId, setBoardId] = useState<string>("");
  const [file, setFile] = useState<File | null>(null);
  const [tags, setTags] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const preview = useAddPinPreview(url);

  // Reset whenever the dialog opens.
  useEffect(() => {
    if (open) {
      setMode("link");
      setUrl("");
      setNote("");
      setTitle("");
      setFile(null);
      setTags([]);
      setError(null);
      setBoardId(defaultBoardId ?? boards[0]?.id ?? "");
    }
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  const canSubmit = !!boardId && !busy && (mode === "link" ? !!url.trim() : !!file);

  const submit = async () => {
    if (!canSubmit) return;
    setBusy(true);
    setError(null);
    try {
      if (mode === "upload" && file) {
        await onCreatePinFromFile(
          {
            boardId,
            title: title.trim() || file.name,
            note: note.trim() || undefined,
            tags: tags.length ? tags : undefined,
          },
          file,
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
    file,
    setFile,
    fileRef,
    tags,
    setTags,
    busy,
    error,
    canSubmit,
    submit,
    preview,
  };
}
