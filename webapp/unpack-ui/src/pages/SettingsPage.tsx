import { useState } from "react";
import { messageOf, useToasts } from "@twodb/app-kit";
import { Button, Card, Switch, Text} from "@twodb/blocks";
import { Download, FileUp, Loader2 } from "lucide-react";
import { read, useUnpack, write } from "../context.tsx";
import { Header } from "../common.tsx";
import type { ImportResult } from "../types.ts";

export function SettingsPage() {
  const { data, refresh, host } = useUnpack(), { toast } = useToasts();
  const [csv, setCsv] = useState<{ name: string; text: string } | null>(null), [preview, setPreview] = useState<ImportResult | null>(null), [busy, setBusy] = useState(false), [drag, setDrag] = useState(false);
  const [sound, setSound] = useState(read("unpack.sound") !== "off"), [haptics, setHaptics] = useState(read("unpack.haptics") !== "off");
  const pick = async (file: File | undefined) => {
    if (!file) return; setBusy(true); setPreview(null);
    try { const text = await file.text(); setCsv({ name: file.name, text }); setPreview(await data.importCsv(text, true)) }
    catch (e) { toast(messageOf(e), { tone: "error" }); setCsv(null) } finally { setBusy(false) }
  };
  const run = async () => {
    if (!csv) return; setBusy(true);
    try { const result = await data.importCsv(csv.text, false); await refresh(); toast(`Imported ${result.created} items${result.errors.length ? `, ${result.errors.length} skipped` : ""}`); setCsv(null); setPreview(null) }
    catch (e) { toast(messageOf(e), { tone: "error" }) } finally { setBusy(false) }
  };
  const download = async () => {
    setBusy(true);
    try {
      const text = await data.exportCsv(), name = `unpack-${new Date().toISOString().slice(0, 10)}.csv`, file = new Blob([text], { type: "text/csv;charset=utf-8" });
      if (host.save) toast(`${await host.save(name, file)} saved in your downloads`);
      else { const url = URL.createObjectURL(file), a = document.createElement("a"); a.href = url; a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000); toast("CSV exported") }
    } catch (e) { toast(messageOf(e), { tone: "error" }) } finally { setBusy(false) }
  };
  return <div className="mx-auto w-full max-w-4xl overflow-y-auto p-4 md:p-6"><Header title="Import & export" description="Portable data and scanner preferences. Import is validated before anything is written." /><div className="space-y-6">
    <Card className="p-5"><div className="flex flex-wrap items-start justify-between gap-4"><div><h2 className="typ-base-strong">Export items</h2><p className="max-w-lg typ-body-muted">Every item as RFC 4180 CSV. Locations are paths such as “Room &gt; Shelf &gt; Box”; specs, tags and all sourcing fields round-trip.</p></div><Button variant="outline" loading={busy} onClick={() => void download()}><Download /> Download CSV</Button></div></Card>
    <Card className="p-5"><h2 className="typ-base-strong">Import items</h2><p className="mb-4 typ-body-muted">CSV with a header row. The complete file is checked in one transaction; export files re-import cleanly.</p><label onDragOver={(e) => { e.preventDefault(); setDrag(true) }} onDragLeave={() => setDrag(false)} onDrop={(e) => { e.preventDefault(); setDrag(false); void pick(e.dataTransfer.files[0]) }} className={`flex min-h-36 cursor-pointer flex-col items-center justify-center gap-2 rounded-lg border border-dashed p-6 ${drag ? "border-ion-deep bg-stone" : "border-outline"}`}><FileUp className="size-8 typ-hint" /><span className="typ-body-bold">{csv?.name ?? "Choose a CSV or drop it here"}</span><span className="typ-caption">Nothing is imported until you review the preview.</span><input type="file" accept=".csv,text/csv" className="hidden" onChange={(e) => void pick(e.target.files?.[0])} /></label>
      <details className="mt-3 typ-caption"><summary className="cursor-pointer">Recognised columns</summary><p className="mt-2 leading-relaxed">Name (required), Label, Category, Quantity, Unit, Min stock, Location (“A &gt; B &gt; C”), Tags, Barcodes, Part number, Manufacturer, Supplier, Unit cost, Purchase URL, Datasheet URL, Description, Notes, Specs (“k=v; k=v”).</p></details>
      {busy && !preview ? <div className="mt-3 flex items-center gap-2"><Loader2 className="animate-spin" /> Validating CSV…</div> : null}
      {preview ? <div className="mt-4 space-y-3 rounded-lg border border-outline bg-stone p-4"><div className="typ-body-bold">Ready to import {preview.created} item{preview.created === 1 ? "" : "s"}.</div><div className="typ-caption">Columns: {preview.columns.map((c) => c ?? "—").join(", ")}</div>{preview.errors.length ? <ul className="max-h-40 overflow-y-auto typ-danger">{preview.errors.slice(0, 50).map((e) => <li key={`${e.row}-${e.error}`}>Row {e.row}: {e.error}</li>)}</ul> : null}<div className="flex gap-2"><Button variant="outline" onClick={() => { setCsv(null); setPreview(null) }}>Cancel</Button><Button disabled={busy || !preview.created} loading={busy} onClick={() => void run()}>Import {preview.created} items</Button></div></div> : null}
    </Card>
    <Card className="divide-y divide-outline p-5"><h2 className="mb-4 typ-base-strong">Scanner preferences</h2><div className="flex items-center justify-between gap-4 py-3"><div><Text>Beep on scan</Text><Text variant="hint">Short confirmation when a code is recognised.</Text></div><Switch aria-label="Beep on scan" checked={sound} onCheckedChange={(value) => { setSound(value); write("unpack.sound", value ? "on" : "off") }} /></div><div className="flex items-center justify-between gap-4 py-3"><div><Text>Haptic feedback</Text><Text variant="hint">Vibrate supported phones after a scan.</Text></div><Switch aria-label="Haptic feedback" checked={haptics} onCheckedChange={(value) => { setHaptics(value); write("unpack.haptics", value ? "on" : "off") }} /></div></Card>
  </div></div>;
}
