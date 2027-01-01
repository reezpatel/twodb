import { useEffect, useState } from "react";
import { Alert, Button, Card, CardContent, EmptyState, Field, FormDialog, Input, PageHeader, Select, Stack, Text } from "../../src";
import { ConfirmDialog } from "../../elements/confirm-dialog";
import { ArrowLeft, Barcode, Camera, CameraOff, Check, MapPin, PackagePlus, ScanLine, Trash2, X } from "lucide-react";
import { items, places } from "./mock";
import type { ScreenProps } from "./types";
import { root } from "./Shell";
import { States } from "./show";

export function ResolvePage({ state, code, go, setDialog }: ScreenProps & { code: string }) {
  const unknown = code === "UNKNOWN" || state === "empty";
  return <States state={state} area="code"><PageHeader title={unknown ? "New code" : "Code found"} description={code} />
    {unknown ? <EmptyState icon={<Barcode />} title="Nothing has this code" description="Use a free printed label to start an item or place, or search the manufacturer barcode." action={<Stack direction="row" wrap><Button onClick={() => go(`${root}/items/new?code=${code}`)}>New item</Button><Button variant="outline" onClick={() => go(`${root}/places/new?code=${code}`)}>New place</Button><Button variant="ghost" onClick={() => go(`${root}/items?q=${code}`)}>Search inventory</Button></Stack>} /> : <Stack gap="md">{items.slice(0, 1).map((item) => <Card key={item.id}><CardContent><Stack direction="row" align="center"><PackagePlus /><div className="flex-1"><Text type="body-bold">{item.name}</Text><Text variant="hint">Manufacturer barcode · {item.quantity} {item.unit}</Text></div><Button onClick={() => go(`${root}/items/${item.id}`)}>Open item</Button></Stack></CardContent></Card>)}<Card><CardContent><Stack direction="row" align="center"><MapPin /><div className="flex-1"><Text type="body-bold">Shelf A</Text><Text variant="hint">Printed place label · 5 items</Text></div><Button variant="outline" onClick={() => go(`${root}/places/shelf-a`)}>Open place</Button></Stack></CardContent></Card><Button variant="outline" className="w-fit" onClick={() => setDialog("scan")}><ScanLine /> Scan another</Button></Stack>}
  </States>;
}
export function Scanner({ state, go, setDialog }: ScreenProps) {
  const denied = state === "denied";
  const [previewHeight, setPreviewHeight] = useState<number>(() => (typeof window === "undefined" ? 360 : Math.round(window.innerHeight * 0.45)));
  useEffect(() => {
    let lastWidth = window.innerWidth;
    const onResize = () => {
      if (window.innerWidth !== lastWidth) {
        lastWidth = window.innerWidth;
        setPreviewHeight(Math.round(window.innerHeight * 0.45));
      }
    };
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);
  const camBtn = "inline-flex size-8 shrink-0 items-center justify-center rounded-full bg-black/45 text-white/90 backdrop-blur-sm transition-colors hover:bg-black/65 [&_svg]:size-4";
  return <div role="dialog" aria-modal="true" aria-label="Inventory scanner" style={{ ["--scan-preview-h" as string]: `${previewHeight}px` }} className="fixed inset-0 z-50 flex flex-col bg-black typ-inverse md:grid md:grid-cols-[1fr_420px]"><div className="relative grid h-[var(--scan-preview-h,45dvh)] max-h-[calc(100%-4.5rem)] shrink-0 place-items-center overflow-hidden bg-stone-950 md:h-full md:max-h-none"><Stack align="center" gap="lg">{denied ? <CameraOff className="size-12" /> : <Camera className="size-12" />}<Text className="typ-inverse">{denied ? "Camera permission was denied" : "Point at a label, barcode or QR code"}</Text><div className="size-56 rounded-xl border-2 border-white/70" />{denied ? <Alert tone="warning" title="Use manual entry below">You can allow camera access in browser settings and try again.</Alert> : null}</Stack><div className="absolute inset-x-0 top-0 z-20 flex items-center gap-1.5 bg-gradient-to-b from-black/75 via-black/40 to-transparent px-4 py-3"><Text className="flex-1 typ-inverse" type="body-bold">Scan anything</Text><button type="button" aria-label="Close scanner" onClick={() => setDialog(null)} className={camBtn}><X /></button></div></div>
    <div className="min-h-0 flex-1 overflow-y-auto bg-paper p-4 typ-body"><Stack gap="lg"><Field label="Manual entry"><Stack direction="row"><Input aria-label="Barcode or label" defaultValue={state === "manual" ? "K7Q-M2X" : ""} placeholder="Enter a code" /><Button aria-label="Resolve code" onClick={() => { setDialog(null); go(`${root}/items/resistors`); }}><ArrowLeft /></Button></Stack></Field>{state === "empty" ? <EmptyState icon={<ScanLine />} title="Ready to scan" description="Scan a label, a place, or a product's own barcode / QR to open its detail page." /> : <Stack gap="sm">{[
      { name: "10 kΩ resistors", text: "840 pcs · SMD box 1", to: `${root}/items/resistors` },
      { name: "Shelf A", text: "Place · open details", to: `${root}/places/shelf-a` },
      { name: "Unknown barcode", text: "5901234123457 · start a new item", to: `${root}/items/new?code=5901234123457` },
    ].map((entry) => <Card key={entry.name}><CardContent><button type="button" className="flex w-full items-center gap-3 text-left" onClick={() => { setDialog(null); go(entry.to); }}><Check className="typ-success" /><div className="flex-1"><Text type="body-bold">{entry.name}</Text><Text variant="hint">{entry.text}</Text></div></button></CardContent></Card>)}</Stack>}<Button variant="ghost" size="sm"><Trash2 /> Clear history</Button></Stack></div>
  </div>;
}

export function Dialogs({ dialog, setDialog, go }: ScreenProps) {
  const close = () => setDialog(null);
  if (dialog === "move" || dialog === "move-place") return <FormDialog open onOpenChange={close} title="Move to another place" description="The place tree excludes this place and its descendants. Offline changes merge by item." submitLabel="Move" onSubmit={close}><Field label="Destination"><Select options={[{ value: "", label: "Unplaced / top level" }, ...places.map((p) => ({ value: p.id, label: p.name }))]} /></Field></FormDialog>;
  if (dialog === "quantity") return <FormDialog open onOpenChange={close} title="Set an exact quantity" description="Saved as a delta so simultaneous offline stock changes are not lost." submitLabel="Set quantity" onSubmit={close}><Field label="Quantity"><Input type="number" min={0} step="0.001" defaultValue={840} /></Field><Field label="Reason"><Input placeholder="Stock count" /></Field></FormDialog>;
  if (dialog === "delete") return <ConfirmDialog open onOpenChange={close} title="Delete this item?" description="Its photos and label assignment are removed in one transaction. Activity retains a tombstone event." confirmLabel="Delete item" tone="danger" onConfirm={() => { close(); go(`${root}/items`); }} />;
  if (dialog === "delete-place") return <ConfirmDialog open onOpenChange={close} title="Delete this non-empty place?" description="Direct items and child places move to its parent. Nothing is left orphaned." confirmLabel="Move contents & delete" tone="danger" onConfirm={close} />;
  if (dialog === "replace-label") return <FormDialog open onOpenChange={close} title="Replace printed label" submitLabel="Assign label" onSubmit={close}><Alert tone="warning" title="Keep codes unique">An assigned code on another item or place is rejected instead of silently moved.</Alert><Field label="Label"><Input defaultValue="K7Q-M2X" /></Field></FormDialog>;
  return null;
}
