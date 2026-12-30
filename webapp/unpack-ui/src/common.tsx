import { useState } from "react";
import { messageOf, useToasts } from "@twodb/app-kit";
import { Badge, Button, Card, Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, EmptyState, IconButton, Page, PageHeader, Spinner, Text } from "@twodb/blocks";
import { ArrowLeft, Package, QrCode, Star, TriangleAlert} from "lucide-react";
const cn = (...values: (string | false | null | undefined)[]) => values.filter(Boolean).join(" ");
import { useQuery } from "@tanstack/react-query";
import { useUnpack } from "./context.tsx";
import { displayCode, formatQty, lowStock, millstock, pathLabel } from "./domain.ts";
import { qrPath } from "./qr.ts";
import type { ItemPhotoRow, ItemRow, LocationRow } from "./types.ts";
import { CATEGORIES, categoryOf, kindOf } from "./catalog.ts";

export function Link({ to, children, className, onClick, ...rest }: { to: string; children: React.ReactNode; className?: string; onClick?(): void; title?: string }) {
  const { go, href } = useUnpack();
  return <a href={href(to)} className={className} onClick={(e) => { if (!e.metaKey && !e.ctrlKey && !e.shiftKey && e.button === 0) { e.preventDefault(); onClick?.(); go(to) } }} {...rest}>{children}</a>;
}
export function Header({ title, description, actions, back, eyebrow }: { title: React.ReactNode; description?: React.ReactNode; actions?: React.ReactNode; back?: string; eyebrow?: React.ReactNode }) {
  const { go } = useUnpack();
  return <PageHeader title={title} description={description} actions={actions} eyebrow={<div className="mb-1 flex items-center gap-2">{back !== undefined ? <IconButton label="Back" size="sm" onClick={() => back ? go(back) : history.back()}><ArrowLeft /></IconButton> : null}{eyebrow}</div>} />;
}
export function Loading({ label = "Loading inventory…" }: { label?: string }) { return <div className="flex min-h-40 items-center justify-center gap-2 typ-body-muted"><Spinner label={label} /><span>{label}</span></div> }
export function Problem({ error, retry }: { error: unknown; retry(): void }) { return <EmptyState icon={<TriangleAlert />} title="That could not be loaded" description={messageOf(error)} action={<Button onClick={retry}>Try again</Button>} /> }
export function Confirm({ title, text, submit = "Confirm", danger = false, busy, onConfirm, close }: { title: string; text: React.ReactNode; submit?: string; danger?: boolean; busy?: boolean; onConfirm(): void; close(): void }) {
  return <Dialog open onOpenChange={(o) => !o && close()}><DialogContent size="sm"><DialogHeader><DialogTitle>{title}</DialogTitle><DialogDescription asChild><div>{text}</div></DialogDescription></DialogHeader><DialogFooter><Button variant="outline" onClick={close}>Cancel</Button><Button variant={danger ? "danger" : "primary"} loading={busy} onClick={onConfirm}>{submit}</Button></DialogFooter></DialogContent></Dialog>;
}
export function useRun() {
  const { toast } = useToasts();
  return async (run: () => Promise<void>, done?: string) => { try { await run(); if (done) toast(done) } catch (error) { toast(messageOf(error), { tone: "error" }) } };
}
export function QrSvg({ text, className, quiet = 1, level = "M" }: { text: string; className?: string; quiet?: number; level?: "L" | "M" }) {
  let code: ReturnType<typeof qrPath> | null = null, error = "";
  try { code = qrPath(text, level) } catch (e) { error = messageOf(e) }
  if (!code) return <span role="img" aria-label={error} className={cn("grid place-items-center bg-white p-1 text-center text-[8px] text-black", className)}>Code too long</span>;
  const size = code.size + quiet * 2;
  return <svg viewBox={`${-quiet} ${-quiet} ${size} ${size}`} className={className} shapeRendering="crispEdges" role="img" aria-label={`QR code ${text}`}><rect x={-quiet} y={-quiet} width={size} height={size} fill="white" /><path d={code.d} fill="black" /></svg>;
}
export function usePhoto(photo: ItemPhotoRow | undefined, image: "small" | "large" = "small", enabled = true) {
  const { data } = useUnpack();
  return useQuery({ queryKey: ["unpack", "photo-bytes", photo?.file, image], enabled: enabled && !!photo?.file, staleTime: 4 * 60_000, gcTime: 5 * 60_000, retry: 1, queryFn: async () => {
    const link = await data.photoLink(photo!, image).catch((e) => image ? data.photoLink(photo!, null) : Promise.reject(e));
    const blob = await data.readFile(link); return URL.createObjectURL(blob);
  } });
}
export function usePlacePhoto(location: LocationRow | undefined, image: "small" | "large" = "small") {
  const { data } = useUnpack();
  return useQuery({ queryKey: ["unpack", "place-photo-bytes", location?.photo, image], enabled: !!location?.photo, staleTime: 4 * 60_000, gcTime: 5 * 60_000, retry: 1, queryFn: async () => {
    const link = await data.placePhotoLink(location!, image).catch((e) => image ? data.placePhotoLink(location!, null) : Promise.reject(e));
    return URL.createObjectURL(await data.readFile(link));
  } });
}
export function PlacePhoto({ location, large = false }: { location: LocationRow; large?: boolean }) {
  const image = usePlacePhoto(location, large ? "large" : "small"), Icon = kindOf(location.kind).icon;
  if (!location.photo) return <div className="grid size-full place-items-center bg-stone typ-hint"><Icon className={large ? "size-20" : "size-8"} strokeWidth={1.3} /></div>;
  return image.data ? <img src={image.data} alt={location.name} className={cn("size-full bg-stone", large ? "object-contain" : "object-cover")} /> : <div className="grid size-full place-items-center"><Spinner /></div>;
}
export function Thumb({ item, photos, large = false }: { item: ItemRow; photos: ItemPhotoRow[]; large?: boolean }) {
  const photo = photos.find((p) => p.item_id === item.id && p.file);
  const image = usePhoto(photo, large ? "large" : "small");
  const Icon = categoryOf(item.details.category).icon;
  if (!photo) return <div className="grid size-full place-items-center bg-stone typ-hint"><Icon className={large ? "size-20" : "size-8"} strokeWidth={1.3} /></div>;
  return image.data ? <img src={image.data} alt={item.name} className={cn("size-full bg-stone", large ? "object-contain" : "object-cover")} /> : <div className="grid size-full place-items-center"><Spinner /></div>;
}
export function ItemLine({ item, locations, onOpen, trailing }: { item: ItemRow; locations: LocationRow[]; onOpen?(): void; trailing?: React.ReactNode }) {
  return <div className="flex min-w-0 flex-1 items-center gap-3"><button className="min-w-0 flex-1 rounded-sm text-left outline-none hover:underline focus-visible:outline-2" onClick={onOpen}><span className="flex items-center gap-2"><span className="truncate typ-body-bold">{item.name}</span>{item.details.favorite ? <Star className="size-3.5 fill-warning typ-warning" /> : null}{lowStock(item) ? <Badge tone="warning" size="xs">Low</Badge> : null}</span><span className="block truncate typ-caption">{formatQty(millstock(item))} {item.unit} · {pathLabel(item.location_id, locations)}</span></button>{trailing}</div>;
}
export function StockButton({ item, delta, label, disabled }: { item: ItemRow; delta: number; label: string; disabled?: boolean }) {
  const { adjust } = useUnpack(), run = useRun(), [busy, setBusy] = useState(false);
  return <Button variant="control" size="compact" disabled={disabled || (delta < 0 && millstock(item) + delta < 0)} loading={busy} onClick={async () => { setBusy(true); try { await run(() => adjust(item, delta, "stepper").then(() => undefined)) } finally { setBusy(false) } }}>{label}</Button>;
}
export function LabelPreview({ code, title, className }: { code: string; title?: string; className?: string }) {
  return <Card className={cn("flex items-center gap-4 bg-white p-4 text-black", className)}><QrSvg text={code} className="size-24 shrink-0" /><div className="min-w-0"><div className="font-mono text-lg font-bold tracking-widest">{displayCode(code)}</div>{title ? <div className="mt-1 truncate text-sm font-semibold">{title}</div> : null}<div className="mt-1 flex items-center gap-1 text-xs opacity-60"><QrCode className="size-3" /> Unpack label</div></div></Card>;
}
export function Activity({ entries, compact = false }: { entries: import("./types.ts").ActivityRow[]; compact?: boolean }) {
  const { go } = useUnpack();
  if (!entries.length) return <Text variant="muted">No activity yet.</Text>;
  return <ol className="relative ml-2 border-l border-outline pl-5">{entries.map((row) => <li key={row.id} className={cn("relative", compact ? "pb-3" : "pb-5")}><span className="absolute top-1.5 -left-[26px] size-2 rounded-full bg-stone-hatch ring-4 ring-paper" /><button className="rounded-sm text-left hover:underline" onClick={() => row.target_kind === "item" ? go(`/items/${row.target}`) : row.target_kind === "location" ? go(`/locations/${row.target}`) : undefined}><span className="typ-body-bold">{row.action}</span> <span className="typ-body">{row.target_name}</span><div className="typ-caption">{new Date(row.created_at).toLocaleString()} · {row.detail && row.detail !== "{}" ? row.detail : "Inventory updated"}</div></button></li>)}</ol>;
}
export function EmptyItems({ filtered, add }: { filtered: boolean; add(): void }) { return <EmptyState filled icon={<Package />} title={filtered ? "Nothing matches" : "Your inventory is empty"} description={filtered ? "Try fewer words or clear one of the filters. Search covers names, specs, tags, part numbers and labels." : "Add things one by one, scan a pre-printed label to start, or import a CSV under Import & export."} action={!filtered ? <Button onClick={add}>Add your first item</Button> : undefined} /> }
export function LocationBadge({ location }: { location: LocationRow }) { const Kind = kindOf(location.kind).icon; return <Badge tone="neutral" size="sm" icon={<Kind style={{ color: location.details.color ?? undefined }} />}>{location.name}</Badge> }
export function CategoryBadge({ id }: { id: string }) { const cat = categoryOf(id), Icon = cat.icon; return <Badge tone="neutral" size="sm" icon={<Icon style={{ color: cat.color }} />}>{cat.short}</Badge> }
export function NotFound({ kind, back }: { kind: string; back: string }) { return <Page width="narrow"><EmptyState title={`${kind} not found`} description="It may have been deleted, or the address belongs to another workspace." action={<Link to={back}><Button>Back to {kind.toLowerCase()}s</Button></Link>} /></Page> }
export { CATEGORIES };
