import { AskDialog, messageOf, useToasts } from "@twodb/app-kit";
import { Alert, Badge, Breadcrumb, Button, CopyField, Page, Stack, Text } from "@twodb/blocks";
import { Archive, ArrowLeft, MapPin, Pencil, RotateCcw } from "lucide-react";
import { useState } from "react";
import { useNavigate, useParams } from "react-router";
import { locationPath, pathLabel, restoreItemProblem } from "../domain.ts";
import { useItem, useLocations, useRefresh } from "../hooks.ts";
import { useUnpack } from "../context.tsx";
import { PhotoManager } from "../parts/Photos.tsx";
import { Quantity } from "../parts/Quantity.tsx";
import { Problem } from "../parts/Status.tsx";
import type { ItemId } from "../types.ts";

export function ItemPage({ id: given, editing = false }: { id?: ItemId; editing?: boolean }) {
  const params = useParams();
  const id = given ?? params.id as ItemId | undefined;
  const item = useItem(id);
  const locations = useLocations();
  const { data } = useUnpack();
  const refresh = useRefresh();
  const navigate = useNavigate();
  const { toast } = useToasts();
  const [archive, setArchive] = useState(false);
  const [busy, setBusy] = useState(false);

  if (item.isPending || locations.isPending) return <Page><Text variant="muted">Opening item…</Text></Page>;
  if (item.error) return <Problem error={item.error} retry={() => void item.refetch()} />;
  if (!item.data) return <Page><Alert tone="warning" title="Item not found" action={{ label: "Back to items", onClick: () => navigate("/") }}>It may have been removed, or you may no longer have access to it.</Alert></Page>;
  const current = item.data;
  const allLocations = locations.data ?? [];
  const path = locationPath(current.location_id, allLocations);
  const locationSummary = pathLabel(current.location_id, allLocations);
  void path;
  const restoreProblem = current.archived ? restoreItemProblem(current, allLocations) : null;

  const quantity = async (delta: number) => {
    setBusy(true);
    try {
      await data.adjustQuantity(current, delta);
      await refresh();
    } catch (error) {
      toast(messageOf(error), { tone: "error" });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Page width="wide" padding="lg" className="mx-auto max-w-5xl">
      <Stack gap="lg">
        <Breadcrumb items={[{ label: "Items", href: "/unpack/", onOpen: () => navigate("/") }, { label: current.name }]} />
        <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-start">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="font-sans text-2xl font-semibold tracking-tight text-ink [overflow-wrap:anywhere]">{current.name}</h1>
              {current.archived ? <Badge icon={<Archive />}>Archived</Badge> : null}
            </div>
            <button type="button" onClick={() => current.location_id && navigate(`/locations/${current.location_id}`)} className="mt-1 flex items-center gap-1.5 rounded-sm text-left text-sm text-ink-muted outline-none hover:text-ink focus-visible:outline-2 focus-visible:outline-ion-deep"><MapPin className="size-4 shrink-0" />{locationSummary}</button>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button variant="secondary" onClick={() => navigate(editing ? `/items/${current.id}` : `/items/${current.id}/edit`)}>{editing ? <ArrowLeft /> : <Pencil />}{editing ? "Back to details" : "Edit item"}</Button>
            <Button variant={current.archived ? "secondary" : "outline"} disabled={!!restoreProblem} title={restoreProblem ?? undefined} onClick={() => setArchive(true)}>{current.archived ? <RotateCcw /> : <Archive />}{current.archived ? "Restore" : "Archive"}</Button>
          </div>
        </div>
        {restoreProblem ? <Alert tone="warning">{restoreProblem} Open the editor to move it first.</Alert> : null}
        {current.quantity < 0 ? <Alert tone="warning" title="This total needs correction">A concurrent offline adjustment produced {current.quantity}. Open the editor and enter the correct total.</Alert> : null}
        <div className="grid gap-6 md:grid-cols-[minmax(0,1.4fr)_minmax(260px,1fr)] md:items-start">
          <PhotoManager item={current} compact={editing} />
          <aside className="grid gap-5 rounded-xl border border-outline bg-elevation-2 p-4 md:sticky md:top-0">
            <div>
              <Text variant="label">Quantity</Text>
              <div className="mt-2 flex flex-wrap items-center gap-2"><Quantity item={current} busy={busy} large onChange={(delta) => void quantity(delta)} /></div>
              <p className="mt-2 text-xs text-ink-muted">Each change is additive, so updates from other devices still count.</p>
            </div>
            <Property label="Unit" value={current.unit} />
            {current.description ? <Property label="Description" value={current.description} /> : null}
            {current.note ? <Property label="Notes" value={current.note} /> : null}
            {current.code ? <div className="grid gap-1.5"><Text variant="label">Barcode / QR contents</Text><CopyField value={current.code} label={`Code for ${current.name}`} /><p className="text-xs text-ink-muted">Inert text — never opened as a link.</p></div> : null}
            <div className="border-t border-outline pt-3 text-xs text-ink-muted">Added {new Date(current.created_at).toLocaleDateString()} · Edited {new Date(current.edited_at).toLocaleString()}</div>
          </aside>
        </div>
      </Stack>
      {archive ? <AskDialog title={current.archived ? "Restore this item?" : "Archive this item?"} submit={current.archived ? "Restore item" : "Archive item"} danger={!current.archived} areas={["items", "photos"]} run={() => data.archiveItem(current, !current.archived)} done={current.archived ? "Item restored" : "Item archived"} leave={current.archived ? undefined : () => navigate("/")} onClose={() => setArchive(false)}>{current.archived ? "It will appear in your active inventory and code matches again." : "Its photos and details stay here. You can restore it from Archived at any time."}</AskDialog> : null}
    </Page>
  );
}

function Property({ label, value }: { label: string; value: string }) {
  return <div className="grid gap-1"><Text variant="label">{label}</Text><p className="text-sm leading-6 whitespace-pre-wrap text-ink [overflow-wrap:anywhere]">{value}</p></div>;
}
