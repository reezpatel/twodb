import { useRef, useState } from "react";
import { messageOf, useToasts } from "@twodb/app-kit";
import { Button, Card, Text } from "@twodb/blocks";
import { Camera, Trash2 } from "lucide-react";
import { useUnpack } from "../context.tsx";
import { asPlacePhoto, preparePhoto } from "../photos.ts";
import { PlacePhoto } from "../common.tsx";
import type { LocationRow } from "../types.ts";

/** A place owns one checked JSON file id. Creating a place uploads only after its row exists. */
export function PlacePhotoEditor({ location, onChange, pending }: { location: LocationRow; onChange?(file: File | null): void; pending?: File | null }) {
  const { data, refresh } = useUnpack(), { toast } = useToasts(), input = useRef<HTMLInputElement>(null), [busy, setBusy] = useState(false);
  const choose = async (file: File | undefined) => {
    if (!file) return;
    if (onChange) { onChange(file); if (input.current) input.current.value = ""; return }
    setBusy(true);
    try {
      const photo = asPlacePhoto(await preparePhoto(file));
      await data.uploadPlacePhoto(location, photo);
      await refresh(); toast("Place photo saved");
    } catch (error) { toast(messageOf(error), { tone: "error" }) }
    finally { setBusy(false); if (input.current) input.current.value = "" }
  };
  return <div className="space-y-2"><input ref={input} type="file" accept="image/jpeg,image/png,image/webp" capture="environment" className="hidden" onChange={(event) => void choose(event.target.files?.[0])} />
    <Card className="aspect-[16/9] overflow-hidden">{pending ? <div className="grid size-full place-items-center typ-body-muted">Photo ready to upload after the place is created.</div> : <PlacePhoto location={location} large />}</Card>
    <div className="flex flex-wrap gap-2"><Button type="button" variant="outline" loading={busy} onClick={() => input.current?.click()}><Camera /> {location.photo || pending ? "Replace photo" : "Add photo"}</Button>
      {location.photo || pending ? <Button type="button" variant="outlineDanger" disabled={busy} onClick={() => { if (onChange) onChange(null); else void (async () => { setBusy(true); try { await data.saveLocation({ ...location, photo: null }); await refresh(); toast("Place photo removed") } catch (error) { toast(messageOf(error), { tone: "error" }) } finally { setBusy(false) } })() }}><Trash2 /> Remove</Button> : null}</div>
    <Text variant="caption">JPEG, PNG or WebP, up to 8 MB. Large images are resized before upload.</Text>
  </div>;
}
