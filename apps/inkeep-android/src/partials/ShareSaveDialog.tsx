import { useEffect, useState } from "react";
import { Button, FormDialog, Input, Textarea } from "@twodb/blocks";
import { api } from "../lib/client";
import { useBoards } from "../hooks/useInkeep";

interface Props {
  /** `text` (note without a URL) or `path` (image file) — null closes the dialog. */
  payload: { text?: string; path?: string; mimeType?: string } | null;
  onOpenChange: (open: boolean) => void;
  onSaved: () => void;
  readBytes: (path: string) => Promise<string>;
}

/** Lets the user pick a board for shared content (text note or image), then saves the pin. */
export function ShareSaveDialog({ payload, onOpenChange, onSaved, readBytes }: Props) {
  const { boards } = useBoards();
  const [boardId, setBoardId] = useState<string>("");
  const [note, setNote] = useState("");
  const [title, setTitle] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (payload) {
      setNote(payload.text ?? "");
      setError(null);
      setTitle("");
    }
  }, [payload]);

  useEffect(() => {
    // Default to the workspace default board, else the first one.
    if (!payload || boardId) return;
    (async () => {
      try {
        const s = await api.getSettings();
        const list = boards ?? (await api.listBoards());
        const pick = list.find((b) => b.id === s.defaultBoardId)?.id ?? list[0]?.id ?? "";
        setBoardId(pick);
      } catch {
        /* leave empty; user picks */
      }
    })();
  }, [payload, boards, boardId]);

  const save = async () => {
    if (!payload || !boardId) {
      setError("Choose a board");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      let pin;
      if (payload.path) {
        pin = await api.createPin({ boardId, mediaBase64: await readBytes(payload.path), mediaContentType: payload.mimeType ?? "image/png", title: title.trim() || undefined, note: note.trim() || undefined });
      } else {
        pin = await api.createPin({ boardId, title: title.trim() || undefined, note: (note.trim() || payload.text || undefined) as string | undefined });
      }
      void pin;
      onSaved();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not save");
    } finally {
      setBusy(false);
    }
  };

  return (
    <FormDialog
      open={payload !== null}
      onOpenChange={onOpenChange}
      title={payload?.path ? "Save image to…" : "Save note to…"}
      description={payload?.path ? "The image is uploaded to your workspace." : "Shared text becomes a note on a pin."}
      submitLabel="Save"
      onSubmit={() => void save()}
      busy={busy}
      error={error}
      submitDisabled={!boardId}
    >
      <div className="flex flex-col gap-3">
        <div className="flex flex-col gap-1 text-sm">
          <span className="text-ink-muted">Board</span>
          <div className="flex max-h-40 flex-col gap-1.5 overflow-y-auto">
            {(boards ?? []).map((b) => (
              <label key={b.id} className="flex cursor-pointer items-center gap-3 rounded-md border border-outline p-2.5 text-sm has-[input:checked]:border-ink">
                <input type="radio" name="shareBoard" className="accent-ink" checked={boardId === b.id} onChange={() => setBoardId(b.id)} />
                <span className="flex-1 truncate text-ink">{b.name}</span>
              </label>
            ))}
          </div>
        </div>
        <label className="flex flex-col gap-1 text-sm">
          <span className="text-ink-muted">Title (optional)</span>
          <Input value={title} onChange={(e) => setTitle(e.target.value)} placeholder={payload?.path ? "Screenshot" : "Note"} />
        </label>
        {payload?.path ? (
          <label className="flex flex-col gap-1 text-sm">
            <span className="text-ink-muted">Note</span>
            <Textarea value={note} onChange={(e) => setNote(e.target.value)} height="sm" />
          </label>
        ) : null}
      </div>
    </FormDialog>
  );
}

