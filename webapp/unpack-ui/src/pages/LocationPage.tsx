import { AskDialog, messageOf, useToasts } from "@twodb/app-kit";
import { Alert, Badge, Breadcrumb, Button, Card, EmptyState, FormDialog, Page, Stack, Text } from "@twodb/blocks";
import { Archive, ArrowRight, FolderPlus, MapPin, Pencil, RotateCcw } from "lucide-react";
import { useMemo, useState } from "react";
import { useNavigate, useParams } from "react-router";
import { canArchiveLocation, locationCounts, locationPath, pathLabel, restoreLocationProblem } from "../domain.ts";
import { useItemPage, useLocation, useLocations, useRefresh } from "../hooks.ts";
import { useUnpack } from "../context.tsx";
import { LocationForm } from "../parts/LocationForm.tsx";
import { Problem } from "../parts/Status.tsx";
import { ItemsPage } from "./ItemsPage.tsx";
import type { LocationId } from "../types.ts";

export function LocationPage() {
  const id = useParams().id as LocationId | undefined;
  const location = useLocation(id);
  const locations = useLocations();
  const items = useItemPage(false);
  const { data } = useUnpack();
  const navigate = useNavigate();
  const refresh = useRefresh();
  const { toast } = useToasts();
  const [editing, setEditing] = useState(false);
  const [adding, setAdding] = useState(false);
  const [archive, setArchive] = useState(false);
  const [movingContents, setMovingContents] = useState(false);
  const [destination, setDestination] = useState("");
  const [moveError, setMoveError] = useState("");
  const [moveBusy, setMoveBusy] = useState(false);
  const all = locations.data ?? [];
  const current = location.data;
  const counts = useMemo(() => locationCounts(all, items.data?.items ?? []), [all, items.data]);

  if (!id || location.isPending || locations.isPending) return <Page>Loading location…</Page>;
  if (location.error) return <Problem error={location.error} retry={() => void location.refetch()} />;
  if (!current) return <Page><Alert tone="warning" title="Location not found" action={{ label: "All locations", onClick: () => navigate("/locations") }}>It may have been removed or archived outside your current view.</Alert></Page>;
  const path = locationPath(current.id, all);
  const children = all.filter((l) => l.parent_id === current.id && !l.archived).sort((a, b) => a.name.localeCompare(b.name));
  const count = counts.get(current.id) ?? { direct: 0, subtree: 0 };
  const archiveProblem = canArchiveLocation(current, all, items.data?.items ?? []);
  const restoreProblem = current.archived ? restoreLocationProblem(current, all) : null;

  const moveContents = async () => {
    setMoveError("");
    if (!destination) {
      setMoveError("Choose where these items should go.");
      throw new Error("Choose where these items should go.");
    }
    setMoveBusy(true);
    try {
      const direct = (items.data?.items ?? []).filter((i) => !i.archived && i.location_id === current.id);
      if (destination === "__unlocated__") {
        for (const item of direct) await data.updateItem(item, { name: item.name, description: item.description, unit: item.unit, location_id: null, code: item.code, note: item.note });
      } else {
        for (const item of direct) await data.updateItem(item, { name: item.name, description: item.description, unit: item.unit, location_id: destination as LocationId, code: item.code, note: item.note });
      }
      await refresh();
      setMovingContents(false);
      toast(`${direct.length} ${direct.length === 1 ? "item" : "items"} moved`);
    } catch (error) {
      setMoveError(`${messageOf(error)} No silent archive was performed; retry after checking the destination.`);
      throw error;
    } finally {
      setMoveBusy(false);
    }
  };

  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <Page as="div" width="wide" padding="lg" className="mx-auto max-w-5xl overflow-visible">
        <Stack gap="lg">
          <Breadcrumb items={[{ label: "Locations", href: "/unpack/locations", onOpen: () => navigate("/locations") }, ...path.map((part, index) => ({ label: part.name, href: `/unpack/locations/${part.id}`, onOpen: index === path.length - 1 ? undefined : () => navigate(`/locations/${part.id}`) }))]} />
          <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-start">
            <div><div className="flex items-center gap-2"><h1 className="text-2xl font-semibold tracking-tight text-ink">{current.name}</h1><Badge>{current.kind}</Badge>{current.archived ? <Badge icon={<Archive />}>Archived</Badge> : null}</div><p className="mt-1 text-sm text-ink-muted">{count.direct} direct · {count.subtree} in the whole subtree</p></div>
            <div className="flex flex-wrap gap-2"><Button variant="secondary" onClick={() => setEditing(true)}><Pencil /> Edit / move</Button><Button variant={current.archived ? "secondary" : "outline"} disabled={!!restoreProblem} title={restoreProblem ?? undefined} onClick={() => archiveProblem && !current.archived ? setMovingContents(true) : setArchive(true)}>{current.archived ? <RotateCcw /> : <Archive />}{current.archived ? "Restore" : "Archive"}</Button></div>
          </div>
          {current.note ? <Card className="p-4"><Text variant="label">Note</Text><p className="mt-1 text-sm whitespace-pre-wrap text-ink">{current.note}</p></Card> : null}
          {restoreProblem ? <Alert tone="warning">{restoreProblem} Use Edit / move to choose a new parent.</Alert> : null}
          <section className="grid gap-3">
            <div className="flex items-center justify-between"><h2 className="text-sm font-semibold text-ink">Places inside</h2><Button size="sm" variant="secondary" onClick={() => setAdding(true)}><FolderPlus /> Add child</Button></div>
            {children.length ? <div className="grid gap-2 sm:grid-cols-2">{children.map((child) => <button key={child.id} type="button" onClick={() => navigate(`/locations/${child.id}`)} className="flex items-center gap-3 rounded-xl border border-outline bg-card p-3 text-left outline-none hover:bg-elevation-2 focus-visible:outline-2 focus-visible:outline-ion-deep"><MapPin className="size-5 text-ink-muted" /><span className="min-w-0 flex-1"><span className="block truncate text-sm font-medium text-ink">{child.name}</span><span className="text-xs text-ink-muted">{counts.get(child.id)?.subtree ?? 0} items · {child.kind}</span></span><ArrowRight className="size-4 text-ink-muted" /></button>)}</div> : <p className="text-sm text-ink-muted">No child locations.</p>}
          </section>
          {!current.archived ? <section className="grid gap-3 border-t border-outline pt-5"><h2 className="text-sm font-semibold text-ink">Items here</h2><EmbeddedItems id={current.id} /></section> : <EmptyState icon={<Archive />} title="Archived location" description="Its direct items and children must be empty. Restore it to use it again." />}
        </Stack>
      </Page>
      {editing ? <LocationForm location={current} onCancel={() => setEditing(false)} onSaved={() => { setEditing(false); void refresh(); }} /> : null}
      {adding ? <LocationForm parent={current.id} onCancel={() => setAdding(false)} onSaved={(child) => { setAdding(false); navigate(`/locations/${child}`); }} /> : null}
      {archive ? <AskDialog title={current.archived ? "Restore this location?" : "Archive this location?"} submit={current.archived ? "Restore location" : "Archive location"} danger={!current.archived} areas={["locations", "items"]} run={() => data.archiveLocation(current, !current.archived)} done={current.archived ? "Location restored" : "Location archived"} leave={current.archived ? undefined : () => navigate("/locations")} onClose={() => setArchive(false)}>{current.archived ? "It will be available as a destination again." : "Only an empty location can be archived. Nothing inside it is recursively archived or deleted."}</AskDialog> : null}
      {movingContents ? <FormDialog open title="Move contents before archiving" description={archiveProblem ?? undefined} submitLabel="Move direct items" busy={moveBusy} submitDisabled={!destination || moveBusy} error={moveError || undefined} onOpenChange={(open) => !open && setMovingContents(false)} onSubmit={() => void moveContents()}>
        <label className="grid gap-1 text-sm">Destination<select className="h-9 rounded-sm border border-outline bg-paper px-2 text-ink" value={destination} onChange={(e) => setDestination(e.target.value)} autoFocus><option value="">Choose an active location…</option><option value="__unlocated__">No location · Unlocated</option>{all.filter((l) => !l.archived && l.id !== current.id && !locationPath(l.id, all).some((p) => p.id === current.id)).map((l) => <option key={l.id} value={l.id}>{pathLabel(l.id, all)}</option>)}</select></label>
        <p className="text-xs text-ink-muted">Each item is moved separately. If the server refuses one, nothing is silently archived.</p>
      </FormDialog> : null}
    </div>
  );
}

function EmbeddedItems({ id }: { id: LocationId }) {
  // The nested route keeps the same filter/sort controls and pagination as the main list.
  return <div className="[&_[data-slot=page]]:overflow-visible [&_[data-slot=page]]:p-0"><ItemsPage locationId={id} /></div>;
}
