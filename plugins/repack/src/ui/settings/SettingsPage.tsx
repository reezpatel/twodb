import { useState, type ReactNode } from "react";
import { Download, FileUp } from "lucide-react";
import { Button, FormGroup as Group, FormRow, Switch, cn } from "@twodb/blocks";
import { refreshAll } from "../lib/actions";
import { api, errorMessage } from "../lib/api";
import { toast } from "../lib/toast";
import { Page, PageHeader } from "../ui/Page";

function Row({ label, hint, control, children }: { label: string; hint?: ReactNode; control?: ReactNode; children?: ReactNode }) {
  return (
    <FormRow label={label} hint={hint}>
      <div className="flex items-center gap-4 @lg:justify-end">{control}</div>
      {children}
    </FormRow>
  );
}

type ImportResult = Awaited<ReturnType<typeof api.importCsv>>;

/** Import & export + small preferences. */
export function SettingsPage() {
  const [csv, setCsv] = useState<{ name: string; text: string } | null>(null);
  const [preview, setPreview] = useState<ImportResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [sound, setSound] = useState(localStorage.getItem("twothing.sound") !== "off");

  const pick = async (f: File | undefined) => {
    if (!f) return;
    const text = await f.text();
    setCsv({ name: f.name, text });
    setBusy(true);
    try {
      setPreview(await api.importCsv(text, true));
    } catch (e) {
      toast(errorMessage(e), { tone: "error" });
      setCsv(null);
    } finally {
      setBusy(false);
    }
  };

  const run = async () => {
    if (!csv) return;
    setBusy(true);
    try {
      const res = await api.importCsv(csv.text, false);
      refreshAll();
      toast(`Imported ${res.created} items${res.errors.length ? `, ${res.errors.length} skipped` : ""}`, { tone: "success" });
      setCsv(null);
      setPreview(null);
    } catch (e) {
      toast(errorMessage(e), { tone: "error" });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Page>
      <PageHeader title="Import & export" />
      <div className="mx-auto max-w-3xl space-y-6">
        <Group title="Data">
          <Row
            label="Export items"
            hint="Every item as CSV, opens in any spreadsheet. Locations are written as “Room > Shelf > Box”."
            control={
              <Button
                type="button"
                variant="control"
                size="compact"
                onClick={() => void api.downloadCsv().catch((e) => toast(errorMessage(e), { tone: "error" }))}
              >
                <Download className="size-3.5" /> Download CSV
              </Button>
            }
          />
          <Row
            label="Import items"
            hint="CSV with a header row. The export file re-imports cleanly."
            control={
              <label
                className={cn(
                  "inline-flex h-8 shrink-0 cursor-pointer items-center justify-center gap-1.5 rounded-[6px] border border-ink/20 bg-transparent px-3 text-[12px] font-medium transition hover:bg-stone active:scale-[0.98]",
                )}
              >
                <FileUp className="size-3.5" /> {csv ? csv.name : "Choose CSV…"}
                <input type="file" accept=".csv,text/csv" className="hidden" onChange={(e) => void pick(e.target.files?.[0])} />
              </label>
            }
          >
            <details className="mt-2 text-[12px] font-light text-ink-muted">
              <summary className="cursor-pointer select-none hover:text-ink">Recognised columns</summary>
              <p className="mt-1.5 leading-relaxed">
                <i>Name</i> (required), Label, Category, Quantity, Unit, Min stock, Location (“A &gt; B &gt; C”, created if missing), Tags, Barcodes, Part
                number, Manufacturer, Supplier, Unit cost, Purchase URL, Datasheet URL, Description, Notes, Specs (“k=v; k=v”).
              </p>
            </details>
            {preview && (
              <div className="mt-3 space-y-2 rounded-[6px] border border-outline bg-paper p-3 text-[13px]">
                <div>
                  Ready to import <b>{preview.created}</b> item{preview.created === 1 ? "" : "s"}.
                </div>
                <div className="text-[12px] text-ink-muted">Columns: {preview.columns.map((c) => c ?? "—").join(", ")}</div>
                {preview.errors.length > 0 && (
                  <ul className="max-h-32 overflow-y-auto text-[12px] text-destructive">
                    {preview.errors.slice(0, 50).map((e) => (
                      <li key={e.row}>
                        Row {e.row}: {e.error}
                      </li>
                    ))}
                  </ul>
                )}
                <Button size="compact" disabled={busy || !preview.created} onClick={() => void run()}>
                  Import {preview.created} items
                </Button>
              </div>
            )}
          </Row>
        </Group>

        <Group title="Preferences">
          <Row
            label="Beep on scan"
            hint="Play a short sound when a code is recognised."
            control={
              <Switch
                aria-label="Beep on scan"
                checked={sound}
                onCheckedChange={(v) => {
                  setSound(v);
                  localStorage.setItem("twothing.sound", v ? "on" : "off");
                }}
              />
            }
          />
        </Group>
      </div>
    </Page>
  );
}
