import { Alert, Badge, Button, EmptyState, IconButton, Page, PageHeader, Stack, Text } from "@twodb/blocks";
import { ChevronDown, ChevronRight, Folder, FolderPlus, MapPin, Plus } from "lucide-react";
import { useMemo, useState } from "react";
import { useNavigate } from "react-router";
import { buildLocationTree, locationCounts, type LocationNode } from "../domain.ts";
import { useItemPage, useLocations } from "../hooks.ts";
import { LocationForm } from "../parts/LocationForm.tsx";
import { Problem } from "../parts/Status.tsx";
import type { LocationId } from "../types.ts";

export function LocationsPage() {
  const locations = useLocations(false);
  const items = useItemPage(false);
  const navigate = useNavigate();
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set());
  const [adding, setAdding] = useState(false);
  const [parent, setParent] = useState<LocationId | null | undefined>();
  const tree = useMemo(() => buildLocationTree(locations.data ?? []), [locations.data]);
  const counts = useMemo(() => locationCounts(locations.data ?? [], items.data?.items ?? []), [locations.data, items.data]);

  if (!locations.data && locations.error) return <Problem error={locations.error} retry={() => void locations.refetch()} />;
  const toggle = (id: string) => setExpanded((old) => { const next = new Set(old); if (next.has(id)) next.delete(id); else next.add(id); return next; });
  return (
    <Page width="wide" padding="lg" className="mx-auto max-w-4xl">
      <PageHeader title="Locations" description="Room → shelf → rack → box. Make the tree match your space." actions={<Button onClick={() => setAdding(true)}><Plus /> Add location</Button>} />
      {!locations.data ? <Text variant="muted">Loading locations…</Text> : tree.length ? (
        <Stack gap="md">
          <Alert tone="neutral">Select a location to browse its contents. Counts show direct items and the whole subtree.</Alert>
          <div role="tree" aria-label="Inventory locations" className="grid gap-1">
            {tree.map((node) => <TreeNode key={node.location.id} node={node} expanded={expanded} counts={counts} onToggle={toggle} onOpen={(id) => navigate(`/locations/${id}`)} onAdd={(id) => setParent(id)} />)}
          </div>
        </Stack>
      ) : <EmptyState size="fill" icon={<MapPin />} title="Give everything a place" description="Add a room, cupboard, shelf, box or bag. You can nest locations as your inventory grows." action={<Button onClick={() => setAdding(true)}><FolderPlus /> Add your first location</Button>} />}
      {adding ? <LocationForm onCancel={() => setAdding(false)} onSaved={(id) => { setAdding(false); navigate(`/locations/${id}`); }} /> : null}
      {parent !== undefined ? <LocationForm parent={parent} onCancel={() => setParent(undefined)} onSaved={(id) => { setExpanded((old) => parent ? new Set(old).add(parent) : new Set(old)); setParent(undefined); navigate(`/locations/${id}`); }} /> : null}
    </Page>
  );
}

function TreeNode({ node, expanded, counts, onToggle, onOpen, onAdd }: { node: LocationNode; expanded: Set<string>; counts: Map<LocationId, { direct: number; subtree: number }>; onToggle: (id: string) => void; onOpen: (id: LocationId) => void; onAdd: (id: LocationId) => void }) {
  const location = node.location;
  const open = expanded.has(location.id);
  const count = counts.get(location.id) ?? { direct: 0, subtree: 0 };
  return (
    <div role="treeitem" aria-expanded={node.children.length ? open : undefined} aria-level={node.depth + 1} aria-selected={false} className="min-w-0">
      <div className="group flex min-w-0 items-center gap-1 rounded-lg border border-transparent py-1.5 hover:border-outline hover:bg-elevation-2" style={{ paddingLeft: `${Math.min(node.depth, 10) * 1.25}rem` }}>
        {node.children.length ? <IconButton size="sm" label={`${open ? "Collapse" : "Expand"} ${location.name}`} aria-expanded={open} onClick={() => onToggle(location.id)}>{open ? <ChevronDown /> : <ChevronRight />}</IconButton> : <span className="size-6 shrink-0" />}
        <button type="button" onClick={() => onOpen(location.id)} className="flex min-w-0 flex-1 items-center gap-2 rounded-md px-2 py-1 text-left outline-none focus-visible:outline-2 focus-visible:outline-ion-deep">
          <Folder className="size-4 shrink-0 text-ink-muted" />
          <span className="min-w-0 flex-1 truncate text-sm font-medium text-ink">{location.name}</span>
          <Badge size="sm">{location.kind}</Badge>
          <span className="hidden text-xs text-ink-muted tabular-nums sm:inline">{count.direct} direct · {count.subtree} total</span>
        </button>
        <IconButton size="sm" label={`Add a location inside ${location.name}`} onClick={() => onAdd(location.id)}><Plus /></IconButton>
      </div>
      {open && node.children.length ? <div role="group" className="ml-3 border-l border-outline pl-1">{node.children.map((child) => <TreeNode key={child.location.id} node={child} expanded={expanded} counts={counts} onToggle={onToggle} onOpen={onOpen} onAdd={onAdd} />)}</div> : null}
    </div>
  );
}
