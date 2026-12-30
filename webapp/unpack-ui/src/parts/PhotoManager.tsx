import { useRef, useState } from "react";
import { messageOf, useToasts } from "@twodb/app-kit";
import { Badge, Card, IconButton, Progress, Spinner} from "@twodb/blocks";
import { ArrowLeft, ArrowRight, Camera, FileImage, Star, Trash2, X} from "lucide-react";
import { useUnpack } from "../context.tsx";
import { nextPhotoPosition, sortedPhotos } from "../domain.ts";
import { asNewPhoto, preparePhotos } from "../photos.ts";
import { PHOTO_LIMIT } from "../data.ts";
import { usePhoto } from "../common.tsx";
import type { ItemPhotoRow, ItemRow} from "../types.ts";

interface Upload { id: string; progress: number; error?: string }
/** Ordered metadata → signed upload link → bytes → finish. Every mutation remains in InventoryData. */
export function PhotoManager({ item, pendingFiles, onPending }: { item: ItemRow; pendingFiles?: File[]; onPending?(files: File[]): void }) {
  const { rows, data, refresh } = useUnpack(), { toast } = useToasts(), input = useRef<HTMLInputElement>(null);
  const photos = sortedPhotos((rows?.photos ?? []).filter((p) => p.item_id === item.id));
  const [uploads, setUploads] = useState<Record<string, Upload>>({}), [busy, setBusy] = useState(false);
  const pending = useRef(Promise.resolve());
  const add = async (files: File[]) => {
    if (!files.length) return;
    if (onPending) { onPending([...(pendingFiles ?? []), ...files]); if (input.current) input.current.value = ""; return }
    const remaining = PHOTO_LIMIT - photos.length;
    const { ready, errors } = await preparePhotos(files.slice(0, remaining));
    [...errors, ...(files.length > remaining ? [`At most ${PHOTO_LIMIT} photos per item.`] : [])].forEach((e) => toast(e, { tone: "error" }));
    for (const prepared of ready) {
      const photo = asNewPhoto(prepared);
      pending.current = pending.current.then(async () => {
        setUploads((u) => ({ ...u, [photo.id]: { id: photo.id, progress: 0 } }));
        try {
          const row: ItemPhotoRow = { id: photo.id, item_id: item.id, name: photo.name, kind: photo.kind, size: photo.size, file: photo.fileId, position: nextPhotoPosition(photos) };
          await data.attachPhoto(row);
          const link = await data.uploadLink(item.id, photo);
          await data.sendFile(link, photo.file, (progress) => setUploads((u) => ({ ...u, [photo.id]: { id: photo.id, progress } })));
          await data.finishUpload(item.id, photo); await refresh();
          setUploads((u) => { const next = { ...u }; delete next[photo.id]; return next });
        } catch (error) {
          const message = messageOf(error); toast(message, { tone: "error" }); setUploads((u) => { const next = { ...u }; delete next[photo.id]; return next });
          await data.removePhoto(item.id, photo.id).catch(() => undefined); await refresh();
        }
      });
    }
    await pending.current;
    if (input.current) input.current.value = "";
  };
  const remove = async (photo: ItemPhotoRow) => { setBusy(true); try { await data.removePhoto(item.id, photo.id); await refresh(); toast("Photo removed") } catch (e) { toast(messageOf(e), { tone: "error" }) } finally { setBusy(false) } };
  const order = async (next: ItemPhotoRow[]) => { setBusy(true); try { await data.orderPhotos(item.id, next.map((p) => p.id)); await refresh() } catch (e) { toast(messageOf(e), { tone: "error" }) } finally { setBusy(false) } };
  if (onPending) return <div className="space-y-3"><input ref={input} type="file" accept="image/jpeg,image/png,image/webp" multiple className="hidden" onChange={(e) => void add([...(e.target.files ?? [])])} /><div className="grid grid-cols-2 gap-3 sm:grid-cols-4">{(pendingFiles ?? []).map((file, i) => <Card key={`${file.name}-${file.lastModified}-${i}`} className="relative aspect-square p-3"><div className="flex size-full flex-col items-center justify-center text-center"><FileImage className="size-8 typ-hint" /><span className="mt-2 truncate typ-caption">{file.name}</span></div><IconButton label={`Remove ${file.name}`} variant="danger" size="sm" className="absolute right-1 top-1" onClick={() => onPending((pendingFiles ?? []).filter((_, n) => n !== i))}><X /></IconButton></Card>)}{!(pendingFiles?.length) || pendingFiles.length < PHOTO_LIMIT ? <button type="button" onClick={() => input.current?.click()} className="grid aspect-square place-items-center rounded-[10px] border border-dashed border-outline bg-paper hover:bg-stone"><div className="flex flex-col items-center gap-2"><Camera /><span className="typ-body-bold">Add photos</span><span className="typ-caption">Prepared after save · JPEG, PNG, WebP</span></div></button> : null}</div></div>;
  return <div className="space-y-3"><input ref={input} type="file" accept="image/jpeg,image/png,image/webp" multiple className="hidden" onChange={(e) => void add([...(e.target.files ?? [])])} />
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">{photos.map((photo, index) => <PhotoTile key={photo.id} photo={photo} cover={index === 0} busy={busy} remove={() => void remove(photo)} first={() => void order([photo, ...photos.filter((p) => p.id !== photo.id)])} left={() => void order([...photos.slice(0, index - 1), photo, photos[index - 1]!, ...photos.slice(index + 1)])} right={() => void order([...photos.slice(0, index), photos[index + 1]!, photo, ...photos.slice(index + 2)])} firstEdge={index === 0} lastEdge={index === photos.length - 1} />)}
      {Object.values(uploads).map((u) => <Card key={u.id} className="aspect-square"><div className="flex size-full flex-col items-center justify-center gap-3 p-3"><Spinner /><Progress label="Uploading photo" value={u.progress * 100} /><span className="typ-caption text-center">{u.error ?? "Uploading photo…"}</span></div></Card>)}
      {photos.length + Object.keys(uploads).length < PHOTO_LIMIT ? <button type="button" onClick={() => input.current?.click()} className="grid aspect-square place-items-center rounded-[10px] border border-dashed border-outline bg-paper hover:bg-stone"><div className="flex flex-col items-center gap-2"><Camera /><span className="typ-body-bold">Add photos</span><span className="typ-caption">JPEG, PNG or WebP · max 8 MB</span></div></button> : null}
    </div><p className="typ-caption">The first photo is the cover. Reorder with the arrows; originals can be opened from the gallery.</p>
  </div>;
}
function PhotoTile({ photo, cover, first, left, right, remove, firstEdge, lastEdge, busy }: { photo: ItemPhotoRow; cover: boolean; first(): void; left(): void; right(): void; remove(): void; firstEdge: boolean; lastEdge: boolean; busy: boolean }) {
  const { data } = useUnpack(), image = usePhoto(photo), [opening, setOpening] = useState(false);
  return <Card className="group relative aspect-square"><button className="size-full" title={`Open ${photo.name}`} onClick={async () => { setOpening(true); try { data.openFile(await data.photoLink(photo, null)) } finally { setOpening(false) } }}>{image.data ? <img src={image.data} alt={photo.name} className="size-full object-cover" /> : <div className="grid size-full place-items-center"><FileImage className="size-8 typ-hint" /></div>}</button>{cover ? <Badge tone="solid" size="xs" className="absolute left-1 top-1">Cover</Badge> : null}<div className="absolute inset-x-1 bottom-1 flex justify-center gap-0.5 rounded-sm bg-paper/90 p-0.5 opacity-100 sm:opacity-0 sm:group-hover:opacity-100"><IconButton label="Move earlier" size="sm" disabled={firstEdge || busy} onClick={left}><ArrowLeft /></IconButton><IconButton label="Make cover" size="sm" disabled={firstEdge || busy} onClick={first}><Star /></IconButton><IconButton label="Move later" size="sm" disabled={lastEdge || busy} onClick={right}><ArrowRight /></IconButton><IconButton label="Delete photo" variant="danger" size="sm" disabled={busy || opening} onClick={remove}><Trash2 /></IconButton></div></Card>;
}
