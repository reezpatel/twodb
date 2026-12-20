import { useEffect, useState } from "react";
import { Badge, Button, FormDialog, InkeepConsoleBoardsScreen, Input, NativeSelect, Text, Textarea } from "@twodb/blocks";
import { toAndroidPinCard } from "../lib/mappers";
import { useApp } from "../state/AppProvider";
import { useBoards, usePins } from "../hooks/useInkeep";
import { api, ApiError } from "../lib/client";
import type { MetadataPreview } from "../lib/types";

interface BoardPageProps {
  boardId?: string;
  adding: boolean;
  onAddingChange: (open: boolean) => void;
}

/** Native adapter for the exact Console pin-list workspace; details owns pin actions. */
export function BoardPage({ boardId, adding, onAddingChange }: BoardPageProps) {
  const { navigate, back } = useApp();
  const [tag, setTag] = useState<string | null>(null);
  const { pins, error, loading, refresh } = usePins(boardId, tag ?? undefined);
  const { boards } = useBoards();
  const { pins: unfilteredPins } = usePins(boardId);
  const tags = [...new Set((unfilteredPins ?? []).flatMap((pin) => pin.tags))].sort().map((name) => ({ tag: name, count: 0 }));

  return (
    <>
      <InkeepConsoleBoardsScreen
        pins={(pins ?? []).map(toAndroidPinCard)}
        boards={boards ?? []}
        selectedBoardId={boardId}
        loading={loading}
        error={error}
        onRetry={() => void refresh()}
        tags={tags}
        activeTag={tag ?? undefined}
        onSelectTag={(next) => setTag(next ?? null)}
        onOpenPin={(pinId) => navigate({ kind: "pin", pinId, ...(boardId ? { boardId } : {}) })}
        onClosePin={back}
        onEditPin={() => {}}
        onDeletePin={() => {}}
        onAddPin={() => onAddingChange(true)}
      />
      <AddPinDialog open={adding} onOpenChange={onAddingChange} boardId={boardId} onSaved={() => void refresh()} />
    </>
  );
}

function AddPinDialog({
  open,
  onOpenChange,
  boardId: initialBoardId,
  onSaved,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  boardId?: string;
  onSaved: () => void;
}) {
  const { toast } = useApp();
  const [url, setUrl] = useState("");
  const [note, setNote] = useState("");
  const [title, setTitle] = useState("");
  const [tags, setTags] = useState("");
  const [preview, setPreview] = useState<MetadataPreview | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [boardId, setBoardId] = useState(initialBoardId ?? "");

  useEffect(() => {
    if (!open) return;
    setBoardId(initialBoardId ?? "");
    setUrl("");
    setNote("");
    setTitle("");
    setTags("");
    setPreview(null);
    setError(null);
  }, [open, initialBoardId]);

  // Live metadata preview (debounced) while typing a URL.
  useEffect(() => {
    if (!open || !/^https?:\/\/\S+$/.test(url.trim())) {
      setPreview(null);
      return;
    }
    const t = window.setTimeout(() => {
      api
        .previewMetadata(url.trim())
        .then(setPreview)
        .catch(() => setPreview(null));
    }, 600);
    return () => window.clearTimeout(t);
  }, [url, open]);

  const submit = async () => {
    const u = url.trim();
    if (!/^https?:\/\/\S+$/.test(u)) {
      setError("Enter a full URL starting with http(s)://");
      return;
    }
    if (!boardId) {
      setError("Choose a board for this pin");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await api.createPin({
        boardId,
        url: u,
        note: note.trim() || undefined,
        title: title.trim() || undefined,
        tags: tags
          .split(",")
          .map((t) => t.trim())
          .filter(Boolean),
      });
      onOpenChange(false);
      toast("Pinned", "success");
      onSaved();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Could not save the pin");
    } finally {
      setBusy(false);
    }
  };

  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title="Add a pin"
      description="Paste a link; Inkeep fetches the title, description and preview image."
      submitLabel="Pin it"
      onSubmit={() => void submit()}
      busy={busy}
      error={error}
      submitDisabled={!url.trim() || !boardId}
    >
      <div className="flex flex-col gap-3">
        {!initialBoardId ? <PinBoardSelect boardId={boardId} onBoardChange={setBoardId} /> : null}
        <label className="flex flex-col gap-1 text-sm">
          <span className="text-ink-muted">URL</span>
          <Input
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            placeholder="https://"
            autoCapitalize="none"
            autoCorrect="off"
            inputMode="url"
            autoFocus
          />
        </label>
        {preview ? (
          <div className="flex items-center gap-3 rounded-md border border-outline p-2">
            {preview.imageDataUri ? (
              <img src={preview.imageDataUri} alt="" className="size-12 rounded-sm object-cover" />
            ) : (
              <div className="size-12 rounded-sm bg-stone" />
            )}
            <div className="min-w-0 text-sm">
              <Text weight="medium" truncate>
                {preview.title ?? u(preview.finalUrl)}
              </Text>
              <Text variant="muted" truncate>
                {preview.siteName ?? preview.finalUrl}
              </Text>
            </div>
          </div>
        ) : null}
        <label className="flex flex-col gap-1 text-sm">
          <span className="text-ink-muted">Title override (optional)</span>
          <Input value={title} onChange={(e) => setTitle(e.target.value)} placeholder={preview?.title ?? "Use the page title"} />
        </label>
        <label className="flex flex-col gap-1 text-sm">
          <span className="text-ink-muted">Note</span>
          <Textarea value={note} onChange={(e) => setNote(e.target.value)} placeholder="Why you saved this" height="sm" />
        </label>
        <label className="flex flex-col gap-1 text-sm">
          <span className="text-ink-muted">Tags (comma separated)</span>
          <Input value={tags} onChange={(e) => setTags(e.target.value)} placeholder="design, reference" />
        </label>
      </div>
    </FormDialog>
  );
}

const u = (s: string) => {
  try {
    return new URL(s).hostname;
  } catch {
    return s;
  }
};

function PinBoardSelect({ boardId, onBoardChange }: { boardId: string; onBoardChange: (id: string) => void }) {
  const { boards, loading } = useBoards();
  return (
    <label className="flex flex-col gap-1 text-sm">
      <span className="text-ink-muted">Board</span>
      <NativeSelect value={boardId} onChange={(event) => onBoardChange(event.target.value)} disabled={loading} aria-label="Board">
        <option value="">Choose a board</option>
        {(boards ?? []).map((board) => (
          <option key={board.id} value={board.id}>
            {board.name}
          </option>
        ))}
      </NativeSelect>
    </label>
  );
}
