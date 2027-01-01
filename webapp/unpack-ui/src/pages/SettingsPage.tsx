import { useState, type ReactNode } from "react";
import { messageOf, useToasts } from "@twodb/app-kit";
import { Button, Card, OpenRow, OpenRows, PaneHead, Stack, Switch, Text, useLargeViewport } from "@twodb/blocks";
import { ArrowLeftRight, Download, FileUp, History, Loader2, MonitorCheck, QrCode, RefreshCw, ScanLine } from "lucide-react";
import { read, useUnpack, write } from "../context.tsx";
import { ActivityPage } from "./ActivityPage.tsx";
import { LabelsPage } from "./Labels.tsx";
import type { ImportResult } from "../types.ts";

export type SettingsPartId = "labels" | "activity" | "data" | "scanner";

const PARTS: { id: SettingsPartId; label: string; about: string; icon: ReactNode }[] = [
  { id: "labels", label: "Generate QR & labels", about: "Generate QR batches and print sticker sheets or rolls", icon: <QrCode /> },
  { id: "activity", label: "Activity", about: "Additions, moves, stock changes and label history", icon: <History /> },
  { id: "data", label: "Import & export", about: "Export CSV backups or import spreadsheets", icon: <ArrowLeftRight /> },
  { id: "scanner", label: "Scanner", about: "Confirmation beep and haptic feedback", icon: <ScanLine /> },
];

export function SettingsPage({ part }: { part?: string }) {
  const { go, refresh, above, links, openAccount, offline } = useUnpack();
  const { toast } = useToasts();
  const large = useLargeViewport();
  const [refreshing, setRefreshing] = useState(false);

  const selected = PARTS.find((p) => p.id === part)?.id;
  const activePart = selected ?? (large ? "labels" : undefined);

  const runSync = async () => {
    if (refreshing) return;
    setRefreshing(true);
    try {
      await refresh();
      toast("Inventory synced");
    } catch (e) {
      toast(messageOf(e), { tone: "error" });
    } finally {
      setRefreshing(false);
    }
  };

  const list = (
    <div data-slot="settings-list" className={large ? "flex w-72 shrink-0 flex-col border-r border-outline" : "flex flex-1 flex-col"}>
      {large ? <PaneHead level={1} title="Settings" /> : null}
      <Stack grow>
        <OpenRows label="Settings">
          {PARTS.map((entry) => (
            <OpenRow
              key={entry.id}
              media={entry.icon}
              title={entry.label}
              description={entry.about}
              active={entry.id === activePart}
              onOpen={() => go(`/settings/${entry.id}`)}
            />
          ))}
          <OpenRow
            media={<RefreshCw className={refreshing ? "animate-spin" : ""} />}
            title={refreshing ? "Syncing…" : "Sync now"}
            description={offline ? "Offline — changes will sync when reconnected" : "Sync inventory and photos with your workspace"}
            onOpen={() => void runSync()}
          />
          {(links ?? []).map((link) => (
            <OpenRow
              key={link.id}
              media={link.icon}
              title={link.label}
              description="Switch workspace, manage sync and account"
              onOpen={link.onSelect}
            />
          ))}
          {!links && openAccount ? (
            <OpenRow
              media={<MonitorCheck />}
              title="Workspaces & sync"
              description="Switch workspace, manage sync and account"
              onOpen={openAccount}
            />
          ) : null}
        </OpenRows>
        {above ? <div className="p-4">{above}</div> : null}
      </Stack>
    </div>
  );

  const detail = activePart ? <SettingsDetail part={activePart} onBack={() => go("/settings")} /> : null;

  if (large) {
    return (
      <div className="flex min-h-full w-full">
        {list}
        <div className="min-w-0 flex-1">{detail}</div>
      </div>
    );
  }
  return selected ? detail : list;
}

function SettingsDetail({ part, onBack }: { part: SettingsPartId; onBack: () => void }) {
  const entry = PARTS.find((p) => p.id === part)!;
  return (
    <div className="flex min-h-full flex-col">
      <PaneHead title={entry.label} onBack={onBack} />
      {part === "labels" ? <LabelsPage embedded /> : null}
      {part === "activity" ? <ActivityPage embedded /> : null}
      {part === "data" ? <ImportExportSection /> : null}
      {part === "scanner" ? <ScannerSection /> : null}
    </div>
  );
}

function ImportExportSection() {
  const { data, refresh, host } = useUnpack(), { toast } = useToasts();
  const [csv, setCsv] = useState<{ name: string; text: string } | null>(null), [preview, setPreview] = useState<ImportResult | null>(null), [busy, setBusy] = useState(false), [drag, setDrag] = useState(false);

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

  return (
    <div className="mx-auto w-full max-w-4xl space-y-6 p-4 md:p-6">
      <Card className="p-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h2 className="typ-base-strong">Export items</h2>
            <p className="max-w-lg typ-body-muted">Every item as RFC 4180 CSV. Locations are paths such as “Room &gt; Shelf &gt; Box”; specs, tags and all sourcing fields round-trip.</p>
          </div>
          <Button variant="outline" loading={busy} onClick={() => void download()}><Download /> Download CSV</Button>
        </div>
      </Card>
      <Card className="p-5">
        <h2 className="typ-base-strong">Import items</h2>
        <p className="mb-4 typ-body-muted">CSV with a header row. The complete file is checked in one transaction; export files re-import cleanly.</p>
        <label
          onDragOver={(e) => { e.preventDefault(); setDrag(true) }}
          onDragLeave={() => setDrag(false)}
          onDrop={(e) => { e.preventDefault(); setDrag(false); void pick(e.dataTransfer.files[0]) }}
          className={`flex min-h-36 cursor-pointer flex-col items-center justify-center gap-2 rounded-lg border border-dashed p-6 ${drag ? "border-ion-deep bg-stone" : "border-outline"}`}
        >
          <FileUp className="size-8 typ-hint" />
          <span className="typ-body-bold">{csv?.name ?? "Choose a CSV or drop it here"}</span>
          <span className="typ-caption">Nothing is imported until you review the preview.</span>
          <input type="file" accept=".csv,text/csv" className="hidden" onChange={(e) => void pick(e.target.files?.[0])} />
        </label>
        <details className="mt-3 typ-caption">
          <summary className="cursor-pointer">Recognised columns</summary>
          <p className="mt-2 leading-relaxed">Name (required), Label, Category, Quantity, Unit, Min stock, Location (“A &gt; B &gt; C”), Tags, Barcodes, Part number, Manufacturer, Supplier, Unit cost, Purchase URL, Datasheet URL, Description, Notes, Specs (“k=v; k=v”).</p>
        </details>
        {busy && !preview ? <div className="mt-3 flex items-center gap-2"><Loader2 className="animate-spin" /> Validating CSV…</div> : null}
        {preview ? (
          <div className="mt-4 space-y-3 rounded-lg border border-outline bg-stone p-4">
            <div className="typ-body-bold">Ready to import {preview.created} item{preview.created === 1 ? "" : "s"}.</div>
            <div className="typ-caption">Columns: {preview.columns.map((c) => c ?? "—").join(", ")}</div>
            {preview.errors.length ? <ul className="max-h-40 overflow-y-auto typ-danger">{preview.errors.slice(0, 50).map((e) => <li key={`${e.row}-${e.error}`}>Row {e.row}: {e.error}</li>)}</ul> : null}
            <div className="flex gap-2">
              <Button variant="outline" onClick={() => { setCsv(null); setPreview(null) }}>Cancel</Button>
              <Button disabled={busy || !preview.created} loading={busy} onClick={() => void run()}>Import {preview.created} items</Button>
            </div>
          </div>
        ) : null}
      </Card>
    </div>
  );
}

function ScannerSection() {
  const [sound, setSound] = useState(read("unpack.sound") !== "off");
  const [haptics, setHaptics] = useState(read("unpack.haptics") !== "off");
  return (
    <div className="mx-auto w-full max-w-4xl p-4 md:p-6">
      <Card className="divide-y divide-outline p-5">
        <div className="flex items-center justify-between gap-4 pb-3">
          <div><Text>Beep on scan</Text><Text variant="hint">Short confirmation when a code is recognised.</Text></div>
          <Switch aria-label="Beep on scan" checked={sound} onCheckedChange={(value) => { setSound(value); write("unpack.sound", value ? "on" : "off") }} />
        </div>
        <div className="flex items-center justify-between gap-4 pt-3">
          <div><Text>Haptic feedback</Text><Text variant="hint">Vibrate supported phones after a scan.</Text></div>
          <Switch aria-label="Haptic feedback" checked={haptics} onCheckedChange={(value) => { setHaptics(value); write("unpack.haptics", value ? "on" : "off") }} />
        </div>
      </Card>
    </div>
  );
}
