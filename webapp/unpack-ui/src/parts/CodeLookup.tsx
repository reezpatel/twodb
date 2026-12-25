import { Button, Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, Field, Input } from "@twodb/blocks";
import { Barcode, PackageSearch, Plus, Search, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useNavigate, useSearchParams } from "react-router";
import { normalizeCode } from "../data.ts";
import { archivedCodeMatches, codeMatches, pathLabel } from "../domain.ts";
import { useItemPage, useLocations } from "../hooks.ts";
import { ItemThumb } from "../parts/ItemCard.tsx";
import { NewItemDialog } from "../parts/ItemForm.tsx";
import type { ItemRow } from "../types.ts";

/** Manual-only by design: web v1 never asks for camera permission or contacts a lookup service. */
export function CodeLookup({ onClose }: { onClose: () => void }) {
  const active = useItemPage(false);
  const archived = useItemPage(true);
  const locations = useLocations();
  const [params] = useSearchParams();
  const [code, setCode] = useState(() => params.get("code") ?? "");
  const [submitted, setSubmitted] = useState("");
  const [error, setError] = useState("");
  const [adding, setAdding] = useState(false);
  const navigate = useNavigate();
  const input = useRef<HTMLInputElement>(null);
  const matches = submitted ? codeMatches(active.data?.items ?? [], submitted) : [];
  const archivedMatches = submitted ? archivedCodeMatches(archived.data?.items ?? [], submitted) : [];

  const find = () => {
    try {
      const normalized = normalizeCode(code);
      if (!normalized) throw new Error("Type or paste a barcode or QR value first.");
      setCode(normalized);
      setSubmitted(normalized);
      setError("");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "That code is not valid.");
      setSubmitted("");
    }
  };

  useEffect(() => input.current?.focus(), []);
  return (
    <>
      <Dialog open onOpenChange={(open) => !open && onClose()}>
        <DialogContent size="lg" scroll="body">
          <DialogHeader><DialogTitle>Find by barcode or QR</DialogTitle><DialogDescription>Type or paste the exact contents. Codes stay inert text — even if they look like a URL.</DialogDescription></DialogHeader>
          <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); find(); }}>
            <Field label="Code"><Input ref={input} value={code} onChange={(e) => { setCode(e.target.value); setError(""); }} font="mono" size="lg" startIcon={<Barcode />} placeholder="e.g. 0012345678905" maxLength={4096} autoCapitalize="off" spellCheck={false} /></Field>
            <Button type="submit" size="lg" className="self-end" disabled={active.isPending}><Search /> Find</Button>
          </form>
          {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
          {submitted ? (
            <section aria-live="polite" aria-label="Code matches" className="grid gap-3">
              <div className="flex items-center justify-between gap-2"><h3 className="text-sm font-semibold text-ink">{matches.length ? `${matches.length} exact ${matches.length === 1 ? "match" : "matches"}` : "No active item with this code"}</h3><Button size="xs" variant="link" onClick={() => { setSubmitted(""); input.current?.focus(); }}>Change code</Button></div>
              {matches.length ? <div className="grid gap-2">{matches.map((item) => <CodeMatch key={item.id} item={item} locations={locations.data ?? []} onOpen={() => { onClose(); navigate(`/items/${item.id}`); }} />)}</div> : (
                <div className="rounded-xl border border-dashed border-outline bg-elevation-2 p-5 text-center">
                  <PackageSearch className="mx-auto mb-2 size-8 text-ink-muted" />
                  <p className="text-sm text-ink">Nothing is created just by looking up a code.</p>
                  <p className="mt-1 text-xs text-ink-muted">Add a name on the next screen to create an item with this code.</p>
                  <Button className="mt-4" onClick={() => setAdding(true)}><Plus /> New item with this code</Button>
                </div>
              )}
              {!matches.length && archivedMatches.length ? <div className="rounded-lg bg-elevation-3 p-3 text-sm text-ink-muted"><p>{archivedMatches.length} archived {archivedMatches.length === 1 ? "item has" : "items have"} this code. They were not restored automatically.</p><Button size="sm" variant="link" onClick={() => { onClose(); navigate(`/archived?q=${encodeURIComponent(submitted)}&type=items`); }}>View in Archived</Button></div> : null}
              <p className="text-xs text-ink-muted">No product lookup or external request is made. Duplicate codes are allowed; choose the right item above.</p>
            </section>
          ) : <div className="rounded-lg bg-elevation-2 p-3 text-xs leading-5 text-ink-muted">Camera scanning is available in the Android app. On the web, use the scanner’s keyboard output or paste a QR value.</div>}
          <DialogFooter><Button variant="ghost" onClick={onClose}><X /> Close</Button></DialogFooter>
        </DialogContent>
      </Dialog>
      {adding ? <NewItemDialog initialCode={submitted} onClose={() => { setAdding(false); onClose(); }} /> : null}
    </>
  );
}

function CodeMatch({ item, locations, onOpen }: { item: ItemRow; locations: import("../types.ts").LocationRow[]; onOpen: () => void }) {
  return <button type="button" onClick={onOpen} className="flex items-center gap-3 rounded-xl border border-outline p-3 text-left outline-none hover:bg-elevation-2 focus-visible:outline-2 focus-visible:outline-ion-deep"><ItemThumb size="sm" /><span className="min-w-0 flex-1"><span className="block truncate text-sm font-medium text-ink">{item.name}</span><span className="block truncate text-xs text-ink-muted">{item.quantity} {item.unit} · {pathLabel(item.location_id, locations)}</span></span><Search className="size-4 text-ink-muted" /></button>;
}
