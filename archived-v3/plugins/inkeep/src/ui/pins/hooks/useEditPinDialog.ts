import { useEffect, useState } from "react";
import type { InkeepConsoleEditPinPatch } from "@twodb/blocks";
import type { Pin } from "../../lib/inkeep-client";

interface UseEditPinDialogArgs {
  pin: Pin | null;
  onOpenChange: (open: boolean) => void;
  onSave: (id: string, patch: InkeepConsoleEditPinPatch) => Promise<unknown>;
}

/** Holding hook for EditPinDialog: form state seeded from the pin. */
export function useEditPinDialog({ pin, onOpenChange, onSave }: UseEditPinDialogArgs) {
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [note, setNote] = useState("");
  const [boardId, setBoardId] = useState("");
  const [tags, setTags] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (pin) {
      setTitle(pin.title ?? "");
      setDescription(pin.description ?? "");
      setNote(pin.note ?? "");
      setBoardId(pin.boardId);
      setTags(pin.tags ?? []);
      setError(null);
    }
  }, [pin?.id]);

  const save = async (patch: InkeepConsoleEditPinPatch) => {
    if (!pin || busy) return;
    setBusy(true);
    setError(null);
    try {
      // The shared form reports its selected board; the RPC adapter retains the
      // existing omission of an unchanged board while saving every other field.
      await onSave(pin.id, { ...patch, boardId: patch.boardId !== pin.boardId ? patch.boardId : undefined });
      onOpenChange(false);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy(false);
    }
  };

  return { title, setTitle, description, setDescription, note, setNote, boardId, setBoardId, tags, setTags, busy, error, save };
}
