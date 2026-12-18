import { useEffect, useState } from "react";
import { Button, Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, Input, Textarea, MenuButton } from "@twodb/blocks";
import { ExternalLink, RefreshCw, Trash2 } from "lucide-react";
import { openUrl } from "@tauri-apps/plugin-opener";
import { invoke } from "@tauri-apps/api/core";
import { api, ApiError } from "../lib/client";
import type { Pin } from "../lib/types";
import { useApp } from "../state/AppProvider";
import { usePinArt } from "../hooks/useInkeep";

interface Props {
  pin: Pin | null;
  onClose: () => void;
  /** Called after any mutation so the list can refetch. */
  onChanged: () => void;
}

export function PinDetailDialog({ pin, onClose, onChanged }: Props) {
  const { toast } = useApp();
  const [editing, setEditing] = useState(false);
  const [title, setTitle] = useState("");
  const [note, setNote] = useState("");
  const [tags, setTags] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (pin) {
      setTitle(pin.title ?? "");
      setNote(pin.note ?? "");
      setTags(pin.tags.join(", "));
      setEditing(false);
      setError(null);
    }
  }, [pin?.id]);

  const hero = usePinArt(pin ?? dummy, pin?.hasMedia ? "media" : "image");
  const favicon = usePinArt(pin ?? dummy, "favicon");

  if (!pin) return null;

  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      await api.updatePin(pin.id, {
        title: title.trim() || null,
        note: note.trim() || null,
        tags: tags.split(",").map((t) => t.trim()).filter(Boolean),
      });
      setEditing(false);
      toast("Pin updated", "success");
      onChanged();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Could not save");
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    try {
      await api.deletePin(pin.id);
      toast("Pin deleted", "info");
      onClose();
      onChanged();
    } catch (e) {
      toast(e instanceof Error ? e.message : "Could not delete", "error");
    }
  };

  const refresh = async () => {
    try {
      await api.refreshPin(pin.id);
      toast("Metadata refreshed", "success");
      onChanged();
    } catch {
      toast("Could not refresh this pin", "error");
    }
  };

  const openLink = async () => {
    const target = pin.finalUrl ?? pin.url;
    if (!target) return;
    try {
      await openUrl(target);
    } catch {
      toast("No browser could open that link", "error");
    }
  };

  return (
    <Dialog open={pin !== null} onOpenChange={(o) => !o && onClose()}>
      <DialogContent size="md" scroll="body">
        <DialogHeader>
          <DialogTitle className="line-clamp-2 pr-8">{editing ? "Edit pin" : (pin.title ?? pin.url ?? "Pin")}</DialogTitle>
          <DialogDescription className="flex items-center gap-2">
            {favicon ? <img src={favicon} alt="" className="size-4 rounded-sm" /> : null}
            {pin.siteName ?? hostname(pin.finalUrl ?? pin.url)}
          </DialogDescription>
        </DialogHeader>

        {!editing ? (
          <div className="flex flex-col gap-4">
            {hero ? (
              pin.hasMedia && (pin.mediaContentType?.startsWith("video/") ?? false) ? (
                <video src={hero} controls className="max-h-[50vh] w-full rounded-md" />
              ) : (
                <img src={hero} alt="" className="max-h-[50vh] w-full rounded-md object-contain" />
              )
            ) : null}
            {pin.description ? <p className="text-sm leading-relaxed text-ink">{pin.description}</p> : null}
            {pin.note ? (
              <div className="rounded-md border border-outline p-3 text-sm">
                <div className="mb-1 text-xs uppercase tracking-wide text-ink-muted">Note</div>
                <p className="whitespace-pre-wrap text-ink">{pin.note}</p>
              </div>
            ) : null}
            {pin.tags.length ? (
              <div className="flex flex-wrap gap-1.5">
                {pin.tags.map((t) => (
                  <span key={t} className="rounded-full border border-stone-hatch px-2.5 py-0.5 text-xs text-ink-muted">{t}</span>
                ))}
              </div>
            ) : null}
            {pin.status === "error" ? <p className="text-sm text-destructive">Metadata fetch failed: {pin.fetchError ?? "unknown error"}</p> : null}
          </div>
        ) : (
          <div className="flex flex-col gap-3">
            <label className="flex flex-col gap-1 text-sm">
              <span className="text-ink-muted">Title</span>
              <Input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Use the page title" />
            </label>
            <label className="flex flex-col gap-1 text-sm">
              <span className="text-ink-muted">Note</span>
              <Textarea value={note} onChange={(e) => setNote(e.target.value)} height="sm" />
            </label>
            <label className="flex flex-col gap-1 text-sm">
              <span className="text-ink-muted">Tags</span>
              <Input value={tags} onChange={(e) => setTags(e.target.value)} placeholder="comma, separated" />
            </label>
            {error ? <p className="text-sm text-destructive">{error}</p> : null}
          </div>
        )}

        <DialogFooter className="gap-2 sm:justify-between">
          <div className="flex items-center gap-1">
            <MenuButton
              variant="ghost"
              icon={<Trash2 />}
              aria-label="More pin actions"
              items={[
                { label: "Refresh metadata", icon: <RefreshCw />, onSelect: () => void refresh() },
                { separator: true },
                { label: "Delete pin", icon: <Trash2 />, destructive: true, onSelect: () => void remove() },
              ]}
            />
          </div>
          <div className="flex items-center gap-2">
            {pin.url ? (
              <Button variant="secondary" size="sm" onClick={() => void openLink()}>
                <ExternalLink /> Open
              </Button>
            ) : null}
            {editing ? (
              <>
                <Button variant="ghost" size="sm" onClick={() => setEditing(false)}>Cancel</Button>
                <Button size="sm" onClick={() => void save()} loading={busy}>Save</Button>
              </>
            ) : (
              <Button size="sm" onClick={() => setEditing(true)}>Edit</Button>
            )}
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

const dummy: Pin = {
  id: "",
  boardId: "",
  url: null,
  finalUrl: null,
  title: null,
  description: null,
  note: null,
  siteName: null,
  status: "ok",
  fetchError: null,
  fetchedAt: null,
  hasImage: false,
  hasFavicon: false,
  hasMedia: false,
  mediaContentType: null,
  mediaUrl: null,
  imageUrl: null,
  faviconUrl: null,
  heroKind: null,
  heroContentType: null,
  tags: [],
  createdBy: null,
  createdAt: "",
};

const hostname = (s: string | null) => {
  if (!s) return "";
  try {
    return new URL(s).hostname;
  } catch {
    return s;
  }
};

// Re-exported for the capture flow's "open the pin I just made" toast action (kept here so all pin
// navigation lives in one place).
export const openPin = (pinId: string) => invoke("plugin:event|emit", { event: "inkeep://open-pin", payload: pinId });

