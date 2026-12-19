import { useEffect, useState } from "react";
import { Card, Chip, EmptyState, FormDialog, Input, Textarea, Button, Badge, MediaCarousel, Text } from "@twodb/blocks";
import { useApp } from "../state/AppProvider";
import { usePins, usePinArt, pinSlides } from "../hooks/useInkeep";
import { api, ApiError } from "../lib/client";
import type { MetadataPreview, Pin } from "../lib/types";

interface BoardPageProps {
  boardId: string;
  adding: boolean;
  onAddingChange: (open: boolean) => void;
}

export function BoardPage({ boardId, adding, onAddingChange }: BoardPageProps) {
  const { navigate } = useApp();
  const [tag, setTag] = useState<string | null>(null);
  const { pins, error, loading, refresh } = usePins(boardId, tag ?? undefined);

  return (
    <>
      <TagBar boardId={boardId} active={tag} onChange={setTag} />
      <div className="px-4 pb-28">
        {error ? (
          <EmptyState
            title="Could not load pins"
            description={error}
            action={
              <Button variant="secondary" size="sm" onClick={() => void refresh()}>
                Retry
              </Button>
            }
          />
        ) : loading && !pins ? (
          <div className="grid grid-cols-2 gap-3 pt-2">
            {Array.from({ length: 6 }).map((_, i) => (
              <div key={i} className="aspect-[3/4] animate-pulse rounded-lg bg-stone" />
            ))}
          </div>
        ) : pins && pins.length === 0 ? (
          <EmptyState
            title={tag ? `No pins tagged "${tag}"` : "Nothing pinned yet"}
            description="Share a link from any app, or press your Snap Key to pin a screenshot."
            action={
              <Button size="sm" onClick={() => onAddingChange(true)}>
                Add a pin
              </Button>
            }
          />
        ) : (
          <div className="grid grid-cols-2 gap-3 pt-2">
            {(pins ?? []).map((p) => (
              <PinCard key={p.id} pin={p} onOpen={() => navigate({ kind: "pin", pinId: p.id, boardId })} />
            ))}
          </div>
        )}
      </div>
      <AddPinDialog open={adding} onOpenChange={onAddingChange} boardId={boardId} onSaved={() => void refresh()} />
    </>
  );
}

function TagBar({ boardId, active, onChange }: { boardId: string; active: string | null; onChange: (t: string | null) => void }) {
  const [tags, setTags] = useState<string[]>([]);
  useEffect(() => {
    let alive = true;
    api
      .listPins(boardId)
      .then((pins) => alive && setTags([...new Set(pins.flatMap((p) => p.tags))].sort()))
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [boardId]);
  if (tags.length === 0) return null;
  return (
    <div className="flex gap-2 overflow-x-auto px-4 pb-2 [scrollbar-width:none]">
      <Chip selected={active === null} onClick={() => onChange(null)}>
        All
      </Chip>
      {tags.map((t) => (
        <Chip key={t} selected={active === t} onClick={() => onChange(active === t ? null : t)}>
          {t}
        </Chip>
      ))}
    </div>
  );
}

function PinCard({ pin, onOpen }: { pin: Pin; onOpen: () => void }) {
  const favicon = usePinArt(pin, "favicon");
  const slides = pinSlides(pin);
  return (
    <Card className="cursor-pointer overflow-hidden active:opacity-80" onClick={onOpen}>
      <div className="relative aspect-[3/4] w-full bg-stone">
        {slides.length > 0 ? (
          <MediaCarousel items={slides} size="sm" label={pin.title ?? "Pin"} className="h-full" stopClickPropagation />
        ) : (
          <div className="flex h-full items-center justify-center p-3 text-center text-sm text-ink-muted">{pin.title ?? pin.url ?? "Pin"}</div>
        )}
        {pin.status === "pending" ? (
          <Badge className="absolute left-2 top-2" tone="warning">
            Saving…
          </Badge>
        ) : null}
        {pin.status === "error" ? (
          <Badge className="absolute left-2 top-2" tone="danger">
            Failed
          </Badge>
        ) : null}
      </div>
      <div className="flex items-start gap-2 p-3">
        {favicon ? <img src={favicon} alt="" className="mt-0.5 size-4 shrink-0 rounded-sm" /> : null}
        <div className="min-w-0 flex-1">
          <Text weight="medium" className="line-clamp-2">
            {pin.title ?? pin.url ?? "Untitled"}
          </Text>
          {pin.tags.length ? (
            <div className="mt-1 flex flex-wrap gap-1">
              {pin.tags.slice(0, 3).map((t) => (
                <Badge key={t}>{t}</Badge>
              ))}
            </div>
          ) : null}
        </div>
      </div>
    </Card>
  );
}

function AddPinDialog({ open, onOpenChange, boardId, onSaved }: { open: boolean; onOpenChange: (o: boolean) => void; boardId: string; onSaved: () => void }) {
  const { toast } = useApp();
  const [url, setUrl] = useState("");
  const [note, setNote] = useState("");
  const [title, setTitle] = useState("");
  const [tags, setTags] = useState("");
  const [preview, setPreview] = useState<MetadataPreview | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setUrl("");
    setNote("");
    setTitle("");
    setTags("");
    setPreview(null);
    setError(null);
  }, [open]);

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
      submitDisabled={!url.trim()}
    >
      <div className="flex flex-col gap-3">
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
