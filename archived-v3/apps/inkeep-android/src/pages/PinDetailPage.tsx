import { useCallback, useEffect, useState } from "react";
import { Button, EmptyState, FormDialog, InkeepConsoleDeleteConfirmation, Input, MobilePinDetailScreen, Textarea, Text } from "@twodb/blocks";
import { openUrl } from "@tauri-apps/plugin-opener";
import { invoke } from "@tauri-apps/api/core";
import { api, ApiError } from "../lib/client";
import type { Pin } from "../lib/types";
import { useApp } from "../state/AppProvider";
import { pinSlides } from "../hooks/useInkeep";

export function PinDetailPage({ pinId, onTitleChange }: { pinId: string; onTitleChange?: (title: string) => void }) {
  const { toast, back, replace, resolvePinBoard, bumpData } = useApp();
  const [pin, setPin] = useState<Pin | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [title, setTitle] = useState("");
  const [note, setNote] = useState("");
  const [tags, setTags] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const next = await api.getPin(pinId);
      setPin(next);
      if (!editing) {
        setTitle(next.title ?? "");
        setNote(next.note ?? "");
        setTags(next.tags.join(", "));
      }
      resolvePinBoard(next.boardId);
      onTitleChange?.(next.title ?? next.url ?? "Untitled pin");
    } catch (cause) {
      setPin(null);
      setError(cause instanceof Error ? cause.message : "Could not load this pin");
    } finally {
      setLoading(false);
    }
  }, [pinId, resolvePinBoard, editing, onTitleChange]);

  useEffect(() => {
    void load();
  }, [load]);

  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      setPin(
        await api.updatePin(pinId, {
          title: title.trim() || null,
          note: note.trim() || null,
          tags: tags
            .split(",")
            .map((tag) => tag.trim())
            .filter(Boolean),
        }),
      );
      setEditing(false);
      bumpData();
      toast("Pin updated", "success");
    } catch (cause) {
      setError(cause instanceof ApiError ? cause.message : "Could not save");
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    setBusy(true);
    try {
      await api.deletePin(pinId);
      setDeleting(false);
      bumpData();
      toast("Pin deleted", "info");
      if (pin) replace({ kind: "board", boardId: pin.boardId });
      else back();
    } catch (cause) {
      toast(cause instanceof Error ? cause.message : "Could not delete", "error");
    } finally {
      setBusy(false);
    }
  };

  const refresh = async () => {
    try {
      setPin(await api.refreshPin(pinId));
      bumpData();
      toast("Metadata refreshed", "success");
    } catch {
      toast("Could not refresh this pin", "error");
    }
  };

  const openLink = async (url: string) => {
    try {
      await openUrl(url);
    } catch {
      toast("No browser could open that link", "error");
    }
  };

  return (
    <>
      {loading && !pin ? (
        <Text variant="muted" role="status" className="p-8 text-center">
          Loading pin details…
        </Text>
      ) : pin ? (
        <MobilePinDetailScreen
          pin={{
            id: pin.id,
            title: pin.title ?? pin.url ?? "Untitled pin",
            description: pin.description,
            note: pin.note,
            assets: pinSlides(pin),
            faviconSrc: pin.faviconUrl,
            url: pin.finalUrl ?? pin.url,
            site: pin.siteName,
            status: pin.status,
            tags: pin.tags,
            error: pin.fetchError,
            addedAt: new Date(pin.createdAt).toLocaleDateString(),
          }}
          onBack={back}
          onEdit={() => setEditing(true)}
          onRefresh={pin.url ? () => void refresh() : undefined}
          onDelete={() => setDeleting(true)}
          onOpenUrl={(url) => void openLink(url)}
        />
      ) : (
        <EmptyState
          title="Pin unavailable"
          description={error ?? "This pin could not be found. It may have been deleted."}
          action={
            <div className="flex gap-2">
              <Button variant="secondary" size="sm" onClick={() => void load()}>
                Try again
              </Button>
              <Button variant="ghost" size="sm" onClick={back}>
                Back to pins
              </Button>
            </div>
          }
        />
      )}
      <FormDialog
        open={editing}
        onOpenChange={setEditing}
        title="Edit pin"
        description={pin?.url ?? "Media pin"}
        submitLabel="Save"
        busy={busy}
        error={error}
        onSubmit={() => void save()}
      >
        <div className="flex flex-col gap-3">
          <label className="flex flex-col gap-1 text-sm">
            <span className="text-ink-muted">Title</span>
            <Input value={title} onChange={(event) => setTitle(event.target.value)} placeholder="Use the page title" />
          </label>
          <label className="flex flex-col gap-1 text-sm">
            <span className="text-ink-muted">Note</span>
            <Textarea value={note} onChange={(event) => setNote(event.target.value)} height="sm" />
          </label>
          <label className="flex flex-col gap-1 text-sm">
            <span className="text-ink-muted">Tags</span>
            <Input value={tags} onChange={(event) => setTags(event.target.value)} placeholder="comma, separated" />
          </label>
        </div>
      </FormDialog>
      <InkeepConsoleDeleteConfirmation
        target={deleting && pin ? { kind: "pin", id: pin.id, name: pin.title ?? pin.url ?? "Untitled pin" } : null}
        busy={busy}
        onOpenChange={setDeleting}
        onConfirm={() => void remove()}
      />
    </>
  );
}

// Capture toast actions use this native event; the shell turns it into a pin route.
export const openPin = (pinId: string) => invoke("plugin:event|emit", { event: "inkeep://open-pin", payload: pinId });
