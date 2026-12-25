import { Badge, Button, Text } from "@twodb/blocks";
import { Archive, ImageOff, MapPin, Package, RotateCcw } from "lucide-react";
import type { ReactNode } from "react";
import { pathLabel } from "../domain.ts";
import type { ItemPhotoRow, ItemRow, LocationRow } from "../types.ts";
import { useRemotePhoto } from "../hooks.ts";
import { Quantity } from "./Quantity.tsx";

export function ItemThumb({ photo, size = "md" }: { photo?: ItemPhotoRow; size?: "sm" | "md" | "lg" }) {
  const remote = useRemotePhoto(photo, "small", !!photo?.file);
  const box = size === "lg" ? "size-32 rounded-xl" : size === "sm" ? "size-10 rounded-md" : "size-14 rounded-lg";
  const src = remote.data;
  return (
    <div className={`${box} relative flex shrink-0 items-center justify-center overflow-hidden bg-elevation-3 text-ink-muted`}>
      {src ? <img src={src} alt="" loading="lazy" className="size-full object-cover" /> : <Package aria-hidden className={size === "lg" ? "size-9" : "size-5"} />}
      {remote.error ? <span className="absolute inset-0 flex items-center justify-center bg-paper/75" title="Photo unavailable"><ImageOff className="size-4" /></span> : null}
    </div>
  );
}

export function ItemRowCard({ item, photo, locations, active, busy, onOpen, onQuantity, trailing }: {
  item: ItemRow;
  photo?: ItemPhotoRow;
  locations: LocationRow[];
  active?: boolean;
  busy?: boolean;
  onOpen: () => void;
  onQuantity: (delta: number) => void;
  trailing?: ReactNode;
}) {
  return (
    <article className={`group relative flex min-w-0 items-center gap-3 rounded-xl border px-3 py-3 transition-colors sm:gap-4 ${active ? "border-ink/35 bg-elevation-3" : "border-transparent hover:border-outline hover:bg-elevation-2"}`}>
      <button type="button" onClick={onOpen} className="absolute inset-0 rounded-xl outline-none focus-visible:outline-2 focus-visible:outline-ion-deep" aria-label={`Open ${item.name}`} />
      <div className="pointer-events-none"><ItemThumb photo={photo} /></div>
      <div className="pointer-events-none min-w-0 flex-1">
        <div className="flex min-w-0 items-center gap-2">
          <h3 className="truncate font-sans text-[15px] font-semibold text-ink">{item.name}</h3>
          {item.archived ? <Badge size="sm" icon={<Archive />}>Archived</Badge> : null}
        </div>
        <div className="mt-1 flex min-w-0 items-center gap-1.5 text-xs text-ink-muted">
          <MapPin aria-hidden className="size-3.5 shrink-0" />
          <span className="truncate">{pathLabel(item.location_id, locations)}</span>
          <span aria-hidden>·</span>
          <span className="shrink-0 tabular-nums">{item.quantity} {item.unit}</span>
        </div>
      </div>
      {trailing ?? <div className="relative z-10"><Quantity item={item} busy={busy} onChange={onQuantity} /></div>}
    </article>
  );
}

export function LocationGlyph({ kind }: { kind: string }) {
  return <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-elevation-3 text-ink-muted"><MapPin className="size-4" aria-hidden /><span className="sr-only">{kind}</span></span>;
}

export function DetailsLabel({ children }: { children: ReactNode }) {
  return <Text as="h3" variant="label">{children}</Text>;
}

export function ActionMenuButton({ onClick, archived }: { onClick: () => void; archived: boolean }) {
  return <Button variant="outline" size="sm" onClick={onClick}>{archived ? <RotateCcw /> : <Archive />}{archived ? "Restore" : "Archive"}</Button>;
}
