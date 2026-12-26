import { useMutation, useQueryClient } from "@tanstack/react-query";
import { codeOf, messageOf, useToasts } from "@twodb/app-kit";
import { Alert, Badge, Button, FormDialog, IconButton, MediaViewer } from "@twodb/blocks";
import { ArrowDown, ArrowUp, ImagePlus, LoaderCircle, RotateCw, Trash2 } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { PHOTO_LIMIT } from "../data.ts";
import { nextPhotoPosition, sortedPhotos } from "../domain.ts";
import { usePhotos, useRefresh, useRemotePhoto } from "../hooks.ts";
import { ACCEPTED_PHOTOS, asNewPhoto, preparePhotos } from "../photos.ts";
import { useUnpack } from "../context.tsx";
import type { ItemId, ItemPhotoRow, ItemRow, NewPhoto, PhotoState, PhotoView } from "../types.ts";

interface Pending {
  photo: NewPhoto;
  url: string;
  state: PhotoState;
  progress: number;
  error?: string;
  inserted: boolean;
  position: number;
}

export function PhotoManager({ item, compact = false }: { item: ItemRow; compact?: boolean }) {
  const { data } = useUnpack();
  const query = usePhotos(item.id);
  const refresh = useRefresh();
  const { toast } = useToasts();
  const client = useQueryClient();
  const [pending, setPending] = useState<Map<string, Pending>>(new Map());
  const [viewer, setViewer] = useState<string>();
  const [removing, setRemoving] = useState<PhotoView>();
  const [removeBusy, setRemoveBusy] = useState(false);
  const [removeError, setRemoveError] = useState("");
  const [selectionError, setSelectionError] = useState("");
  const picker = useRef<HTMLInputElement>(null);
  const controllers = useRef(new Map<string, AbortController>());
  const mounted = useRef(true);
  const pendingRef = useRef(pending);
  pendingRef.current = pending;
  const serverRef = useRef<ItemPhotoRow[]>([]);
  serverRef.current = query.data ?? [];

  const setOne = useCallback((id: string, change: Partial<Pending>) => {
    if (mounted.current) setPending((all) => {
      const old = all.get(id);
      if (!old) return all;
      const next = new Map(all);
      next.set(id, { ...old, ...change });
      return next;
    });
  }, []);

  const upload = useCallback(async (entry: Pending) => {
    if (controllers.current.has(entry.photo.id)) return;
    const { photo } = entry;
    const stop = new AbortController();
    controllers.current.set(photo.id, stop);
    setOne(photo.id, { state: "uploading", progress: 0, error: undefined });
    try {
      if (!entry.inserted) {
        const current = await data.photos(item.id);
        if (current.length >= PHOTO_LIMIT) throw new Error(`An item can have at most ${PHOTO_LIMIT} photos.`);
        await data.addPhoto(item.id, photo, entry.position);
        setOne(photo.id, { inserted: true });
        serverRef.current = [...serverRef.current.filter((p) => p.id !== photo.id), pendingRow({ ...entry, inserted: true }, item.id)];
        await client.invalidateQueries({ queryKey: ["photos"] });
      }
      const link = await data.uploadLink(item.id, photo);
      if (stop.signal.aborted) return;
      await data.sendFile(link, photo.file, (progress) => setOne(photo.id, { progress }));
      if (stop.signal.aborted) return;
      await data.finishUpload(item.id, photo);
      setOne(photo.id, { state: "ready", progress: 1, inserted: true });
      await client.invalidateQueries({ queryKey: ["photo-file"] });
      toast("Photo added");
    } catch (error) {
      if (codeOf(error) === "cancelled" || stop.signal.aborted) return;
      setOne(photo.id, { state: ["file.no_storage", "file.no_space", "file.too_large"].includes(codeOf(error) ?? "") ? "no_space" : "failed", error: messageOf(error) });
    } finally {
      controllers.current.delete(photo.id);
    }
  }, [client, data, item.id, setOne, toast]);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      controllers.current.forEach((controller) => controller.abort());
      pendingRef.current.forEach((entry) => URL.revokeObjectURL(entry.url));
    };
  }, []);

  const choose = async (files: File[]) => {
    setSelectionError("");
    const existing = (query.data?.length ?? 0) + [...pendingRef.current.values()].filter((p) => !serverRef.current.some((row) => row.id === p.photo.id)).length;
    if (existing + files.length > PHOTO_LIMIT) {
      setSelectionError(`You can add ${Math.max(0, PHOTO_LIMIT - existing)} more ${PHOTO_LIMIT - existing === 1 ? "photo" : "photos"} (up to ${PHOTO_LIMIT} per item).`);
      return;
    }
    const prepared = await preparePhotos(files);
    if (prepared.errors.length) setSelectionError(prepared.errors.join(" "));
    let position = nextPhotoPosition([...serverRef.current, ...[...pendingRef.current.values()].map((p) => pendingRow(p, item.id))]);
    for (const ready of prepared.ready) {
      const photo = asNewPhoto(ready);
      const entry: Pending = { photo, url: URL.createObjectURL(photo.file), state: "waiting", progress: 0, inserted: false, position };
      position += 1024;
      if (!mounted.current) {
        URL.revokeObjectURL(entry.url);
        continue;
      }
      // A zero-delay callback can run before React has committed the state update.
      // Keep the ref and the visible state in step, and use the entry we just prepared.
      const next = new Map(pendingRef.current).set(photo.id, entry);
      pendingRef.current = next;
      setPending(next);
      window.setTimeout(() => {
        if (pendingRef.current.get(photo.id) === entry) void upload(entry);
      }, 0);
    }
  };

  const forgetPending = (id: string) => {
    const entry = pendingRef.current.get(id);
    controllers.current.get(id)?.abort();
    setPending((all) => { const next = new Map(all); next.delete(id); return next; });
    if (entry) URL.revokeObjectURL(entry.url);
    return entry;
  };

  const remove = async (photo: PhotoView) => {
    setRemoveBusy(true);
    setRemoveError("");
    const entry = pendingRef.current.get(photo.id);
    try {
      // If the local row was committed, delete that same row. A pre-insert failure only
      // drops its local bytes and does not issue a server delete for a nonexistent row.
      if (entry?.inserted || !entry) await data.removePhoto(photo);
      forgetPending(photo.id);
      await refresh();
      setRemoving(undefined);
    } catch (error) {
      setRemoveError(`${messageOf(error)} The photo is still here; try again.`);
    } finally {
      setRemoveBusy(false);
    }
  };

  const reorder = useMutation({
    mutationFn: async ({ photo, direction }: { photo: ItemPhotoRow; direction: -1 | 1 }) => {
      const server = query.data ?? [];
      const pendingRows = [...pendingRef.current.values()].filter((p) => !server.some((s) => s.id === p.photo.id)).map((p) => pendingRow(p, item.id));
      if (pendingRows.some((p) => p.id === photo.id)) throw new Error("Wait until this photo’s row is saved before reordering it.");
      const rows = sortedPhotos([...server, ...pendingRows]);
      const from = rows.findIndex((p) => p.id === photo.id);
      const to = from + direction;
      if (from < 0 || to < 0 || to >= rows.length) return;
      const ordered = [...rows];
      const [moved] = ordered.splice(from, 1);
      if (moved) ordered.splice(to, 0, moved);
      await data.reorderPhotos(item.id, ordered.map((p) => p.id), rows);
    },
    onSuccess: refresh,
    onError: (error) => toast(messageOf(error), { tone: "error" }),
  });

  const server = query.data ?? [];
  const localOnly = [...pending.values()].filter((entry) => !server.some((p) => p.id === entry.photo.id));
  const rows: PhotoView[] = sortedPhotos([
    ...server.map((photo): PhotoView => {
      const local = pending.get(photo.id);
      return { ...photo, state: local?.state ?? "ready", progress: local?.progress, error: local?.error, localUrl: local?.url };
    }),
    ...localOnly.map((entry): PhotoView => ({ ...pendingRow(entry, item.id), localUrl: entry.url, state: entry.state, progress: entry.progress, error: entry.error })),
  ]);
  const current = rows.find((p) => p.id === viewer);

  if (query.isPending) return <div className="flex h-48 items-center justify-center rounded-xl bg-elevation-3 text-ink-muted"><LoaderCircle className="animate-spin" /><span className="sr-only">Loading photos</span></div>;
  if (query.isError) return <Alert tone="danger" action={{ label: "Try again", onClick: () => void query.refetch() }}>{messageOf(query.error)}</Alert>;

  return (
    <section aria-label={`Photos of ${item.name}`} className="grid gap-3">
      <div className="flex items-center justify-between gap-3">
        <div><h3 className="text-sm font-semibold text-ink">Photos</h3><p className="text-xs text-ink-muted">The first photo is used in lists · {rows.length}/{PHOTO_LIMIT}</p></div>
        <Button variant="secondary" size="sm" disabled={rows.length >= PHOTO_LIMIT} onClick={() => picker.current?.click()}><ImagePlus /> Add photos</Button>
        <input ref={picker} type="file" accept={ACCEPTED_PHOTOS} multiple className="sr-only" aria-label={`Choose photos for ${item.name}`} onChange={(e) => { void choose([...(e.target.files ?? [])]); e.target.value = ""; }} />
      </div>
      {selectionError ? <Alert tone="danger">{selectionError}</Alert> : null}
      {rows.length ? <div className={compact ? "grid grid-cols-2 gap-2 sm:grid-cols-3" : "grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4"}>{rows.map((photo, index) => <PhotoTile key={photo.id} item={item} photo={photo} index={index} count={rows.length} reordering={reorder.isPending || photo.state === "waiting" || (photo.state === "uploading" && !pending.get(photo.id)?.inserted)} onOpen={() => setViewer(photo.id)} onRemove={() => setRemoving(photo)} onRetry={() => { const entry = pending.get(photo.id); if (entry) void upload(entry); }} onReorder={(direction) => reorder.mutate({ photo, direction })} />)}</div> : <button type="button" onClick={() => picker.current?.click()} className="flex min-h-40 flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-outline bg-elevation-2 text-sm text-ink-muted outline-none hover:bg-elevation-3 focus-visible:outline-2 focus-visible:outline-ion-deep"><ImagePlus className="size-7" /> Add a photo of {item.name}<span className="text-xs">JPEG, PNG or WebP · up to 20 MB each</span></button>}
      {current ? <Viewer item={item} photos={rows} current={current} onClose={() => setViewer(undefined)} onChange={setViewer} /> : null}
      {removing ? <FormDialog open title="Remove this photo?" description="The image will be removed from this item for everyone in the workspace. This cannot be undone." submitLabel="Remove photo" submitVariant="danger" busy={removeBusy} error={removeError || undefined} onOpenChange={(open) => !open && setRemoving(undefined)} onSubmit={() => void remove(removing)}><p className="text-sm text-ink-muted">The item and its other photos stay untouched.</p></FormDialog> : null}
    </section>
  );
}

function pendingRow(entry: Pending, itemId: ItemId): ItemPhotoRow {
  return { item_id: itemId, id: entry.photo.id, name: entry.photo.name, kind: entry.photo.kind, size: entry.photo.size, file: entry.photo.fileId, position: entry.position };
}

function PhotoTile({ item, photo, index, count, reordering, onOpen, onRemove, onRetry, onReorder }: {
  item: ItemRow; photo: PhotoView; index: number; count: number; reordering: boolean;
  onOpen: () => void; onRemove: () => void; onRetry: () => void; onReorder: (direction: -1 | 1) => void;
}) {
  const remote = useRemotePhoto(photo, "large", !photo.localUrl && photo.state === "ready");
  const src = photo.localUrl ?? remote.data;
  const busy = photo.state === "uploading" || photo.state === "waiting";
  return (
    <div className="group relative aspect-square overflow-hidden rounded-xl border border-outline bg-elevation-3">
      <button type="button" onClick={onOpen} className="size-full outline-none focus-visible:shadow-[inset_0_0_0_3px_var(--ion-deep)]" aria-label={`Open photo ${index + 1} of ${item.name}`}>{src ? <img src={src} alt={`${item.name}, photo ${index + 1} of ${count}`} className="size-full object-cover" /> : <span className="flex size-full items-center justify-center text-xs text-ink-muted">{remote.isPending ? "Loading photo…" : "Photo unavailable"}</span>}</button>
      {index === 0 ? <Badge size="sm" className="pointer-events-none absolute top-2 left-2 bg-paper/90">Cover</Badge> : null}
      <div className="absolute inset-x-1.5 bottom-1.5 flex items-center justify-between gap-1 rounded-lg bg-paper/95 p-1 opacity-100 shadow-sm backdrop-blur transition-opacity sm:opacity-0 sm:group-focus-within:opacity-100 sm:group-hover:opacity-100">
        <div className="flex"><IconButton size="sm" label={`Move photo ${index + 1} earlier`} disabled={index === 0 || reordering} onClick={() => onReorder(-1)}><ArrowUp /></IconButton><IconButton size="sm" label={`Move photo ${index + 1} later`} disabled={index === count - 1 || reordering} onClick={() => onReorder(1)}><ArrowDown /></IconButton></div>
        <IconButton size="sm" variant="danger" label={`Remove photo ${index + 1}`} onClick={onRemove}><Trash2 /></IconButton>
      </div>
      {busy ? <div className="pointer-events-none absolute inset-x-0 top-0 bg-ink/85 px-2 py-1 text-center text-xs text-paper">{photo.state === "waiting" ? "Preparing…" : `Uploading ${Math.round((photo.progress ?? 0) * 100)}%`}</div> : null}
      {photo.state === "failed" || photo.state === "no_space" || remote.error ? <div className="absolute inset-x-1.5 top-1.5 rounded-lg bg-paper/95 p-2 text-xs text-destructive shadow-sm"><p>{photo.error ?? "The photo could not be loaded."}</p><Button type="button" size="xs" variant="outlineDanger" className="mt-1" onClick={photo.localUrl ? onRetry : () => void remote.refetch()}><RotateCw /> Retry</Button></div> : null}
    </div>
  );
}

function Viewer({ item, photos, current, onClose, onChange }: { item: ItemRow; photos: PhotoView[]; current: PhotoView; onClose: () => void; onChange: (id: string) => void }) {
  const { data } = useUnpack();
  const { toast } = useToasts();
  const remote = useRemotePhoto(current, "large", !current.localUrl && current.state === "ready");
  const index = photos.findIndex((p) => p.id === current.id);
  const go = (direction: -1 | 1) => {
    const next = photos[(index + direction + photos.length) % photos.length];
    if (next) onChange(next.id);
  };
  const save = async () => {
    try { data.openFile(await data.photoLink(current, null)); }
    catch (error) { toast(messageOf(error), { tone: "error" }); }
  };
  return <MediaViewer item={{ id: current.id, name: `${item.name}, photo ${index + 1}`, kind: "picture", src: current.localUrl ?? remote.data, failed: !!remote.error && !current.localUrl }} title={item.name} description={`Photo ${index + 1} of ${photos.length}${current.state !== "ready" ? ` · ${current.state}` : ""}`} onClose={onClose} onBefore={photos.length > 1 ? () => go(-1) : undefined} onAfter={photos.length > 1 ? () => go(1) : undefined} onSave={current.file && current.state === "ready" ? () => void save() : undefined} />;
}
