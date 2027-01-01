import { useEffect, useMemo, useState } from "react";
import { messageOf, useToasts } from "@twodb/app-kit";
import {
  Badge, Button, Card, Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, Drawer,
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger,
  EmptyState, Field, Grid, IconButton, Input, RackBuilder, RackPreview, Select, Stack, Switch, Text, Textarea,
  extractRackPartitions, type RackPartitionEntry, type RackSpec,
} from "@twodb/blocks";
import { ArrowLeft, ChevronRight, Copy, DoorOpen, FolderPlus, LayoutGrid, MapPinOff, MoreVertical, MoveRight, Pencil, Plus, Printer, QrCode, ScanLine, Search, Server, Trash2, Waypoints } from "lucide-react";
import { useUnpack } from "./context.tsx";
import { blankLocation, prepareLocation } from "./data.ts";
import { buildLocationTree, canMoveLocation, descendantsOf, displayCode, flattenTree, locationCounts, locationPath, pathLabel } from "./domain.ts";
import { kindOf, PLACE_KINDS } from "./catalog.ts";
import { Activity, Confirm, Header, Link, LocationBadge, NotFound, PlacePhoto, QrSvg } from "./common.tsx";
import { PlacePhotoEditor } from "./parts/PlacePhotoEditor.tsx";
import { asPlacePhoto, preparePhoto } from "./photos.ts";
import { ItemsTable } from "./pages/ItemsPage.tsx";
import { defaultRackSpec, duplicateRackName, duplicateRackSpec, nextChildKind, parseRackSpec, syncRackLocations, uniqueRackPrefix } from "./rack.ts";
import type { LocationId, LocationRow } from "./types.ts";
import { useQuery } from "@tanstack/react-query";

export function PlacePicker({ title = "Choose a place", selected, exclude, allowNone = false, onPick, close }: { title?: string; selected?: LocationId | null; exclude?: string; allowNone?: boolean; onPick(id: LocationId | null): void | Promise<void>; close(): void }) {
  const { rows } = useUnpack(), [query, setQuery] = useState(""), [busy, setBusy] = useState(false), { toast } = useToasts();
  const locations = (rows?.locations ?? []).filter((l) => !exclude || !descendantsOf(exclude as LocationId, rows?.locations ?? []).has(l.id));
  const flat = flattenTree(buildLocationTree(locations)).filter(({ location }) => !query || pathLabel(location.id, rows?.locations ?? []).toLowerCase().includes(query.toLowerCase()));
  const choose = async (id: LocationId | null) => { setBusy(true); try { await onPick(id) } catch (e) { toast(messageOf(e), { tone: "error" }) } finally { setBusy(false) } };
  return <Dialog open onOpenChange={(o) => !o && close()}><DialogContent size="md" scroll="body"><DialogHeader><DialogTitle>{title}</DialogTitle></DialogHeader><Input autoFocus value={query} onChange={(e) => setQuery(e.target.value)} startIcon={<Search />} placeholder="Search places…" /><div className="max-h-96 overflow-y-auto"><Stack gap="xs">{allowNone ? <Button variant={selected == null ? "selected" : "ghost"} align="start" disabled={busy} onClick={() => void choose(null)}><MapPinOff /> Unplaced / top level</Button> : null}{flat.map(({ location, depth }) => <Button key={location.id} variant={selected === location.id ? "selected" : "ghost"} align="start" disabled={busy} onClick={() => void choose(location.id)} style={{ paddingLeft: `${12 + depth * 18}px` }}><LocationBadge location={location} /><span className="truncate typ-caption">{locationPath(location.id, rows?.locations ?? []).slice(0, -1).map((l) => l.name).join(" › ")}</span></Button>)}{!flat.length ? <Text variant="muted">No places match.</Text> : null}</Stack></div></DialogContent></Dialog>;
}

function RackCard({ rack, itemTotal, go }: { rack: LocationRow; itemTotal: number; go: (to: string) => void }) {
  const spec = useMemo(() => parseRackSpec(rack.details.rack), [rack.details.rack]);

  return (
    <button
      type="button"
      data-slot="rack-row"
      onClick={() => go(`/locations/${rack.id}`)}
      className="flex w-full items-center gap-3 px-4 py-3 text-left transition-colors hover:bg-elevation-2/70"
    >
      {spec ? (
        <div className="w-16 shrink-0 overflow-hidden rounded-md bg-paper p-1">
          <RackPreview spec={spec} compact />
        </div>
      ) : null}
      <div className="min-w-0 flex-1">
        <span className="typ-body-bold block truncate">{rack.name}</span>
        <p className="typ-caption mt-0.5 tabular-nums">
          {itemTotal} {itemTotal === 1 ? "item" : "items"}
        </p>
      </div>
    </button>
  );
}

function RackDrawer({
  room,
  rack,
  duplicateFrom,
  open,
  onOpenChange,
  onSaved,
}: {
  room?: LocationRow;
  rack?: LocationRow;
  duplicateFrom?: LocationRow;
  open: boolean;
  onOpenChange(open: boolean): void;
  onSaved?(saved: LocationRow): void;
}) {
  const { rows, data, refresh } = useUnpack();
  const { toast } = useToasts();
  const [name, setName] = useState("");
  const [rackSpec, setRackSpec] = useState<RackSpec>(() => defaultRackSpec());
  const [session, setSession] = useState(0);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    const locations = rows?.locations ?? [];
    if (rack) {
      setName(rack.name);
      setRackSpec(parseRackSpec(rack.details.rack) ?? defaultRackSpec(rack.name));
    } else if (duplicateFrom) {
      const siblings = locations.filter((l) => l.parent_id === (room?.id ?? duplicateFrom.parent_id));
      const nextName = duplicateRackName(duplicateFrom.name, siblings);
      const sourceSpec = parseRackSpec(duplicateFrom.details.rack) ?? defaultRackSpec(duplicateFrom.name);
      const nextPrefix = uniqueRackPrefix(sourceSpec.idPrefix ?? duplicateFrom.name, locations);
      setName(nextName);
      setRackSpec(duplicateRackSpec(sourceSpec, nextPrefix));
    } else {
      setName("");
      setRackSpec(defaultRackSpec());
    }
    setSession((n) => n + 1);
    setSaving(false);
  }, [open, rack?.id, duplicateFrom?.id]);

  const submit = async (overrideSpec?: RackSpec) => {
    if (!name.trim()) {
      toast("Enter a rack name before saving.", { tone: "error" });
      return;
    }
    setSaving(true);
    try {
      const parentId = rack ? rack.parent_id : room?.id ?? duplicateFrom?.parent_id ?? null;
      const base: LocationRow = rack
        ? { ...structuredClone(rack), name: name.trim(), kind: "rack", parent_id: parentId, photo: null, details: { ...rack.details, description: "", color: null, code: null } }
        : { ...blankLocation(parentId, "rack"), name: name.trim(), photo: null, details: { description: "", color: null, code: null } };
      const prepared = prepareLocation(base);
      const savedRack = await syncRackLocations(data, prepared, overrideSpec ?? rackSpec, rows?.locations ?? []);
      await refresh();
      toast(rack ? "Rack updated" : duplicateFrom ? "Rack duplicated" : "Rack created");
      onOpenChange(false);
      onSaved?.(savedRack);
    } catch (e) {
      toast(messageOf(e), { tone: "error" });
    } finally {
      setSaving(false);
    }
  };

  const formId = rack ? `unpack-edit-rack-form-${rack.id}` : duplicateFrom ? `unpack-duplicate-rack-form-${duplicateFrom.id}` : "unpack-add-rack-form";
  const drawerTitle = rack ? `Edit ${rack.name}` : duplicateFrom ? "Duplicate rack" : "Add rack";
  const submitLabel = rack ? "Save rack" : duplicateFrom ? "Duplicate rack" : "Create rack";

  return (
    <Drawer
      open={open}
      onOpenChange={onOpenChange}
      title={drawerTitle}
      description={room ? `Inside ${room.name}` : undefined}
      side="right"
      floating
      mobileSheet
      autoFocus={false}
      className="sm:w-[min(46rem,calc(100vw-1.5rem))] max-sm:max-h-[92dvh]"
      footer={
        <div className="flex justify-end gap-2 border-t border-outline pt-3">
          <Button type="button" variant="control" disabled={saving} onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button type="submit" form={formId} loading={saving}>{submitLabel}</Button>
        </div>
      }
    >
      <form
        id={formId}
        className="space-y-4 pb-1"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <Field label="Name">
          <Input
            required
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="e.g. Main parts rack"
          />
        </Field>
        <RackBuilder
          key={`${rack?.id ?? duplicateFrom?.id ?? "new"}-${session}`}
          title={name.trim() || "Rack layout"}
          idPrefix={rackSpec.idPrefix}
          defaultValue={rackSpec}
          saveLabel={submitLabel}
          onChange={({ spec }) => setRackSpec(spec)}
          onSave={({ spec }) => {
            setRackSpec(spec);
            void submit(spec);
          }}
        />
      </form>
    </Drawer>
  );
}

function RoomDrawer({ room, open, onOpenChange }: { room?: LocationRow; open: boolean; onOpenChange(open: boolean): void }) {
  const { saveLocation, refresh } = useUnpack();
  const { toast } = useToasts();
  const [name, setName] = useState("");
  const [color, setColor] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    setName(room?.name ?? "");
    setColor(room?.details.color ?? null);
    setSaving(false);
  }, [open, room?.id, room?.name, room?.details.color]);

  const submit = async () => {
    setSaving(true);
    try {
      const next: LocationRow = room
        ? { ...structuredClone(room), name, kind: "room", parent_id: null, photo: null, details: { description: "", color, code: null } }
        : { ...blankLocation(null, "room"), name, photo: null, details: { description: "", color, code: null } };
      await saveLocation(next);
      await refresh();
      toast(room ? "Room updated" : "Room created");
      onOpenChange(false);
    } catch (e) {
      toast(messageOf(e), { tone: "error" });
    } finally {
      setSaving(false);
    }
  };

  const formId = room ? `unpack-edit-room-form-${room.id}` : "unpack-add-room-form";

  return (
    <Drawer
      open={open}
      onOpenChange={onOpenChange}
      title={room ? "Edit room" : "Add room"}
      description="Rooms hold your racks, shelves, rows and partitions."
      side="right"
      floating
      mobileSheet
      autoFocus={false}
      footer={
        <div className="flex justify-end gap-2 border-t border-outline pt-3">
          <Button type="button" variant="control" disabled={saving} onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button type="submit" form={formId} loading={saving}>{room ? "Save room" : "Create room"}</Button>
        </div>
      }
    >
      <form
        id={formId}
        className="space-y-4 pb-1"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <Field label="Name">
          <Input
            required
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="e.g. Workshop, Garage"
          />
        </Field>
        <Field label="Colour">
          <div className="flex gap-2">
            <Input
              type="color"
              value={color ?? "#6b6b6b"}
              onChange={(e) => setColor(e.target.value)}
              className="w-14"
            />
            <Button
              type="button"
              variant="outline"
              onClick={() => setColor(null)}
            >
              Default
            </Button>
          </div>
        </Field>
      </form>
    </Drawer>
  );
}

export function LocationsPage() {
  const { rows, go, query } = useUnpack();
  const active = rows?.locations ?? [];
  const counts = useMemo(() => locationCounts(active, rows?.items ?? []), [active, rows?.items]);
  const unplaced = (rows?.items ?? []).filter((i) => !i.location_id).length;
  const addRoomOpen = query.get("add") === "room";
  const addRackRoomId = query.get("addRack");
  const editRackId = query.get("editRack");
  const addRackRoom = addRackRoomId ? active.find((l) => l.id === addRackRoomId) : undefined;
  const editRack = editRackId ? active.find((l) => l.id === editRackId) : undefined;
  const editRackRoom = editRack?.parent_id ? active.find((l) => l.id === editRack.parent_id) : undefined;

  const byId = useMemo(() => new Set(active.map((l) => l.id)), [active]);
  const topLevel = useMemo(() => active.filter((l) => !l.parent_id || !byId.has(l.parent_id)), [active, byId]);
  const rooms = useMemo(() => topLevel.filter((l) => l.kind === "room").sort((a, b) => a.name.localeCompare(b.name)), [topLevel]);
  const topOther = useMemo(() => topLevel.filter((l) => l.kind !== "room").sort((a, b) => a.name.localeCompare(b.name)), [topLevel]);

  const childrenOf = (id: LocationId) => active.filter((l) => l.parent_id === id).sort((a, b) => a.name.localeCompare(b.name));

  return (
    <div className="mx-auto w-full max-w-6xl p-4 md:p-6">
      {!active.length ? (
        <EmptyState
          filled
          icon={<DoorOpen />}
          title="No rooms yet"
          description="Start with a room, then use the Rack builder to lay out racks, shelves, rows and partitions."
          action={<Button onClick={() => go("/locations?add=room")}><Plus /> Add your first room</Button>}
        />
      ) : (
        <Stack gap="lg">
          {rooms.length ? (
            <div className="grid gap-4 lg:grid-cols-2">
              {rooms.map((room) => {
                const direct = childrenOf(room.id);
                const racks = direct.filter((l) => l.kind === "rack");
                const other = direct.filter((l) => l.kind !== "rack");
                const roomCount = counts.get(room.id);
                return (
                  <Card key={room.id} hatched className="flex flex-col overflow-hidden">
                    <button
                      type="button"
                      className="block w-full px-4 pt-4 pb-2 text-left transition-colors hover:bg-elevation-2/50"
                      onClick={() => go(`/locations/${room.id}`)}
                    >
                      <div className="flex flex-wrap items-center gap-2">
                        <DoorOpen className="size-4 shrink-0" style={{ color: room.details.color ?? undefined }} />
                        <span className="typ-heading-5 truncate">{room.name}</span>
                      </div>
                      <p className="typ-caption mt-1 tabular-nums">
                        {racks.length} {racks.length === 1 ? "rack" : "racks"} · {roomCount?.subtree ?? 0} {(roomCount?.subtree ?? 0) === 1 ? "item" : "items"}
                      </p>
                    </button>

                    <div data-slot="room-racks-header" className="flex items-center justify-between gap-2 px-4 py-1.5">
                      <span className="typ-heading-6">Racks</span>
                      <IconButton size="sm" label={`Add rack to ${room.name}`} onClick={() => go(`/locations?addRack=${encodeURIComponent(room.id)}`)}><Plus /></IconButton>
                    </div>

                    <div className="flex flex-1 flex-col">
                      {racks.length ? (
                        <div className="flex flex-col">
                          {racks.map((rack) => (
                            <RackCard
                              key={rack.id}
                              rack={rack}
                              itemTotal={counts.get(rack.id)?.subtree ?? 0}
                              go={go}
                            />
                          ))}
                        </div>
                      ) : !other.length ? (
                        <div className="px-4 pt-1 pb-4">
                          <span className="typ-caption">No racks in this room yet.</span>
                        </div>
                      ) : null}

                      {other.length ? (
                        <div className="flex flex-col">
                          {other.map((child) => {
                            const Kind = kindOf(child.kind).icon;
                            const count = counts.get(child.id);
                            return (
                              <button
                                key={child.id}
                                type="button"
                                onClick={() => go(`/locations/${child.id}`)}
                                className="flex w-full items-center gap-2 px-4 py-2.5 text-left transition-colors hover:bg-elevation-2/70"
                              >
                                <Kind className="size-4 shrink-0" style={{ color: child.details.color ?? undefined }} />
                                <div className="min-w-0 flex-1">
                                  <span className="typ-body-bold">{child.name}</span>
                                  <span className="ml-2 typ-caption">{kindOf(child.kind).label}{child.details.code ? ` · ${displayCode(child.details.code)}` : ""}</span>
                                </div>
                                <span className="typ-caption tabular-nums">{count?.subtree ?? 0} items</span>
                              </button>
                            );
                          })}
                        </div>
                      ) : null}
                    </div>
                  </Card>
                );
              })}
            </div>
          ) : null}

          {topOther.length ? (
            <div className="space-y-3">
              {rooms.length ? <h2 className="typ-caption-strong uppercase tracking-wider">Other places</h2> : null}
              <div className="grid gap-3 lg:grid-cols-2">
                {topOther.map((loc) =>
                  loc.kind === "rack" ? (
                    <Card key={loc.id}>
                      <RackCard rack={loc} itemTotal={counts.get(loc.id)?.subtree ?? 0} go={go} />
                    </Card>
                  ) : (
                    <Card key={loc.id}>
                      <button
                        type="button"
                        onClick={() => go(`/locations/${loc.id}`)}
                        className="flex w-full items-center gap-3 p-3 text-left transition-colors hover:bg-elevation-2/70"
                      >
                        <LocationBadge location={loc} />
                        <span className="ml-auto typ-caption tabular-nums">{counts.get(loc.id)?.subtree ?? 0} items</span>
                      </button>
                    </Card>
                  ),
                )}
              </div>
            </div>
          ) : null}
        </Stack>
      )}

      {unplaced ? (
        <Link to="/items?unplaced=1" className="mt-4 inline-flex items-center gap-2 typ-body-muted hover:underline">
          <MapPinOff /> {unplaced} unplaced item{unplaced === 1 ? "" : "s"}: give them a home
        </Link>
      ) : null}
      <RoomDrawer open={addRoomOpen} onOpenChange={(open) => { if (!open) go("/locations", true); }} />
      <RackDrawer
        room={editRack ? editRackRoom : addRackRoom}
        rack={editRack}
        open={Boolean(addRackRoom || editRack)}
        onOpenChange={(open) => { if (!open) go("/locations", true); }}
        onSaved={(saved) => { if (!editRack) go(`/locations/${saved.id}`); }}
      />
    </div>
  );
}

function usePutAwayHere() {
  const { data, pick, refresh } = useUnpack();
  const { toast } = useToasts();
  return async (place: LocationRow) => {
    const code = await pick(`Put away into ${place.name}`, "Scan an item label or barcode to move it here.");
    if (!code) return;
    try {
      const found = await data.findCode(code);
      const item = found.items[0];
      if (!item) throw new Error("That code does not belong to an item.");
      if (item.location_id === place.id) {
        toast(`${item.name} is already in ${place.name}`);
        return;
      }
      const before = item.location_id;
      await data.moveItems([item.id], place.id);
      await refresh();
      toast(`Moved ${item.name} into ${place.name}`, {
        action: {
          label: "Undo",
          run: () => {
            void data.moveItems([item.id], before).then(refresh).catch((e) => toast(messageOf(e), { tone: "error" }));
          },
        },
      });
    } catch (e) {
      toast(messageOf(e), { tone: "error" });
    }
  };
}

function RoomPage({ room }: { room: LocationRow }) {
  const { rows, data, refresh, go, query } = useUnpack();
  const { toast } = useToasts();
  const putAwayHere = usePutAwayHere();
  const [remove, setRemove] = useState(false);
  const editOpen = query.get("edit") === "room";
  const addRackOpen = query.get("add") === "rack";
  const editRackId = query.get("editRack");

  const locations = rows?.locations ?? [];
  const editRack = editRackId ? locations.find((l) => l.id === editRackId) : undefined;
  const items = (rows?.items ?? []).filter((i) => i.location_id === room.id);
  const children = locations.filter((l) => l.parent_id === room.id).sort((a, b) => a.name.localeCompare(b.name));
  const counts = locationCounts(locations, rows?.items ?? []);
  const racksInside = children.filter((l) => l.kind === "rack");
  const otherInside = children.filter((l) => l.kind !== "rack");
  const totalItems = counts.get(room.id)?.subtree ?? 0;

  return (
    <div className="mx-auto w-full max-w-4xl p-4 md:p-6">
      <div className="mb-5 flex items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-2">
          <IconButton label="Back to places" size="sm" onClick={() => go("/locations")}><ArrowLeft /></IconButton>
          <DoorOpen className="size-5 shrink-0" style={{ color: room.details.color ?? undefined }} />
          <div className="min-w-0">
            <h1 className="typ-heading-4 truncate">{room.name}</h1>
            <p className="typ-caption tabular-nums">
              {racksInside.length} {racksInside.length === 1 ? "rack" : "racks"} · {totalItems} {totalItems === 1 ? "item" : "items"}
            </p>
          </div>
        </div>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <IconButton label="Room actions"><MoreVertical /></IconButton>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem onSelect={() => void putAwayHere(room)}><Waypoints /> Put away here</DropdownMenuItem>
            <DropdownMenuItem onSelect={() => go(`/items/new?location=${encodeURIComponent(room.id)}`)}><Plus /> Add item</DropdownMenuItem>
            <DropdownMenuItem onSelect={() => go(`/locations/${room.id}?edit=room`)}><Pencil /> Edit room</DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem variant="destructive" onSelect={() => setRemove(true)}><Trash2 /> Delete room</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>

      <Stack gap="lg">
        <section>
          <h2 className="mb-3 typ-base-strong">Racks ({racksInside.length})</h2>
          {racksInside.length ? (
            <Card data-slot="room-racks-list" className="overflow-hidden">
              {racksInside.map((rack) => {
                const spec = parseRackSpec(rack.details.rack);
                const rackItems = counts.get(rack.id)?.subtree ?? 0;
                return (
                  <button
                    key={rack.id}
                    type="button"
                    onClick={() => go(`/locations/${rack.id}`)}
                    className="flex w-full items-center gap-3 border-b border-outline px-4 py-3 text-left last:border-0 hover:bg-stone"
                  >
                    {spec ? (
                      <div className="w-16 shrink-0 overflow-hidden rounded-md bg-paper p-1">
                        <RackPreview spec={spec} compact />
                      </div>
                    ) : null}
                    <div className="min-w-0 flex-1">
                      <span className="typ-body-bold block truncate">{rack.name}</span>
                      <p className="typ-caption mt-0.5 tabular-nums">
                        {rackItems} {rackItems === 1 ? "item" : "items"}
                      </p>
                    </div>
                  </button>
                );
              })}
            </Card>
          ) : (
            <EmptyState
              filled
              icon={<Server />}
              title="No racks in this room yet"
              description="Use Add rack to open the rack configurator and lay out shelves, rows and partitions."
            />
          )}
        </section>

        {otherInside.length ? (
          <section>
            <h2 className="mb-3 typ-base-strong">Other places</h2>
            <Card className="overflow-hidden">
              {otherInside.map((child) => (
                <Link key={child.id} to={`/locations/${child.id}`} className="flex items-center gap-3 border-b border-outline px-4 py-3 last:border-0 hover:bg-stone">
                  <LocationBadge location={child} />
                  {child.details.rack_node ? <Badge size="sm" tone="neutral">{child.details.rack_node}</Badge> : null}
                  <span className="ml-auto typ-caption tabular-nums">{counts.get(child.id)?.subtree ?? 0} items</span>
                  <ChevronRight />
                </Link>
              ))}
            </Card>
          </section>
        ) : null}

        {items.length ? (
          <section>
            <div className="mb-3 flex flex-wrap items-center gap-2">
              <h2 className="typ-base-strong">Items directly here ({items.length})</h2>
              <div className="ml-auto flex gap-2">
                {children.length ? <Link to={`/items?location=${room.id}`}><Button variant="control" size="compact">Include nested ({totalItems})</Button></Link> : null}
                <Link to={`/labels/print?items=${items.map((i) => i.id).join(",")}`}><Button variant="outline" size="compact"><Printer /> Labels</Button></Link>
              </div>
            </div>
            <ItemsTable items={items} showPlace={false} />
          </section>
        ) : null}
      </Stack>

      <RoomDrawer
        room={room}
        open={editOpen}
        onOpenChange={(open) => { if (!open) go(`/locations/${room.id}`, true); }}
      />
      <RackDrawer
        room={room}
        rack={editRack}
        open={addRackOpen || Boolean(editRack)}
        onOpenChange={(open) => { if (!open) go(`/locations/${room.id}`, true); }}
        onSaved={(saved) => { if (!editRack) go(`/locations/${saved.id}`); }}
      />
      {remove ? (
        <Confirm
          danger
          title={`Delete ${room.name}?`}
          text="If it contains items or racks, they will be rehomed to top level. This cannot be undone."
          submit="Delete and rehome contents"
          onConfirm={async () => {
            try {
              await data.deleteLocation(room.id, true);
              await refresh();
              go("/locations");
            } catch (e) {
              toast(messageOf(e), { tone: "error" });
            }
          }}
          close={() => setRemove(false)}
        />
      ) : null}
    </div>
  );
}

function PartitionDisplayNameDrawer({
  target,
  onOpenChange,
}: {
  target: { entry: RackPartitionEntry; row: LocationRow } | null;
  onOpenChange(open: boolean): void;
}) {
  const { saveLocation, refresh } = useUnpack();
  const { toast } = useToasts();
  const [displayName, setDisplayName] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!target) return;
    const current = target.row.name.trim();
    setDisplayName(current && current !== target.entry.id ? current : "");
    setSaving(false);
  }, [target?.row.id, target?.row.name, target?.entry.id]);

  const submit = async () => {
    if (!target) return;
    setSaving(true);
    try {
      const nextName = displayName.trim() || target.entry.id;
      await saveLocation({ ...target.row, name: nextName });
      await refresh();
      toast("Display name updated");
      onOpenChange(false);
    } catch (e) {
      toast(messageOf(e), { tone: "error" });
    } finally {
      setSaving(false);
    }
  };

  return (
    <Drawer
      open={Boolean(target)}
      onOpenChange={onOpenChange}
      title="Partition display name"
      description={target ? `${target.entry.id} · ${target.entry.code}` : undefined}
      side="right"
      floating
      mobileSheet
      autoFocus={false}
      footer={
        <div className="flex justify-end gap-2 border-t border-outline pt-3">
          <Button type="button" variant="control" disabled={saving} onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button type="submit" form="unpack-partition-display-name-form" loading={saving}>Save</Button>
        </div>
      }
    >
      <form
        id="unpack-partition-display-name-form"
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <Field label="Display name" hint="Leave blank to use the partition ID.">
          <Input
            value={displayName}
            onChange={(e) => setDisplayName(e.target.value)}
            placeholder={target ? `e.g. Resistors (${target.entry.id})` : "e.g. Resistors"}
          />
        </Field>
      </form>
    </Drawer>
  );
}

function RackPage({ rack }: { rack: LocationRow }) {
  const { rows, data, refresh, go, saveLocation, newLabel, query } = useUnpack();
  const { toast } = useToasts();
  const putAwayHere = usePutAwayHere();
  const [move, setMove] = useState(false);
  const [remove, setRemove] = useState(false);
  const [selectedPart, setSelectedPart] = useState<string | null>(null);
  const [editingPart, setEditingPart] = useState<{ entry: RackPartitionEntry; row: LocationRow } | null>(null);
  const [qrTarget, setQrTarget] = useState<{ id: string; title: string; code: string | null; row?: LocationRow } | null>(null);
  const [printingQr, setPrintingQr] = useState(false);
  const editRackOpen = query.get("edit") === "rack";
  const duplicateRackOpen = query.get("duplicate") === "rack";

  const openPartitionQr = async (target: { id: string; title: string; row?: LocationRow }) => {
    const existingCode = target.row?.details.code ?? null;
    if (existingCode || !target.row) {
      setQrTarget({ ...target, code: existingCode ?? target.id });
      return;
    }
    setQrTarget({ ...target, code: null });
    try {
      const code = await newLabel("Place label");
      const saved = await saveLocation({ ...target.row, details: { ...target.row.details, code } });
      setQrTarget((current) => (current?.id === target.id ? { ...target, row: saved, code } : current));
    } catch (e) {
      toast(messageOf(e), { tone: "error" });
      setQrTarget((current) => (current?.id === target.id ? { ...target, code: target.id } : current));
    }
  };

  const locations = rows?.locations ?? [];
  const items = (rows?.items ?? []).filter((i) => i.location_id === rack.id);
  const counts = locationCounts(locations, rows?.items ?? []);
  const parentRoom = rack.parent_id ? locations.find((l) => l.id === rack.parent_id) : undefined;
  const rackSpec = useMemo(() => parseRackSpec(rack.details.rack), [rack.details.rack]);
  const subtree = useMemo(() => descendantsOf(rack.id, locations), [rack.id, locations]);
  const specPartitions = useMemo(() => (rackSpec ? extractRackPartitions(rackSpec) : []), [rackSpec]);

  const partitionByNode = useMemo(() => {
    const map = new Map<string, LocationRow>();
    for (const loc of locations) {
      if (!subtree.has(loc.id) || loc.id === rack.id) continue;
      if (loc.details.rack_node) map.set(loc.details.rack_node, loc);
    }
    return map;
  }, [locations, subtree, rack.id]);

  const fallbackPartitions = useMemo(
    () =>
      specPartitions.length
        ? []
        : locations
            .filter((loc) => subtree.has(loc.id) && loc.id !== rack.id && loc.kind === "partition")
            .sort((a, b) => a.name.localeCompare(b.name)),
    [specPartitions.length, locations, subtree, rack.id],
  );

  const totalItems = counts.get(rack.id)?.subtree ?? 0;
  const partitionCount = specPartitions.length || fallbackPartitions.length;

  return (
    <div className="mx-auto w-full max-w-4xl p-4 md:p-6">
      <div className="mb-5 flex items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-2">
          <IconButton label={parentRoom ? `Back to ${parentRoom.name}` : "Back to places"} size="sm" onClick={() => go(parentRoom ? `/locations/${parentRoom.id}` : "/locations")}>
            <ArrowLeft />
          </IconButton>
          <Server className="size-5 shrink-0" />
          <div className="min-w-0">
            <h1 className="typ-heading-4 truncate">{rack.name}</h1>
            <p className="typ-caption tabular-nums">
              {parentRoom ? `${parentRoom.name} · ` : ""}
              {totalItems} {totalItems === 1 ? "item" : "items"}
            </p>
          </div>
        </div>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <IconButton label="Rack actions"><MoreVertical /></IconButton>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem onSelect={() => go(`/locations/${rack.id}?edit=rack`)}><Pencil /> Edit layout</DropdownMenuItem>
            <DropdownMenuItem onSelect={() => go(`/locations/${rack.id}?duplicate=rack`)}><Copy /> Duplicate rack</DropdownMenuItem>
            <DropdownMenuItem onSelect={() => void putAwayHere(rack)}><Waypoints /> Put away here</DropdownMenuItem>
            <DropdownMenuItem onSelect={() => setMove(true)}><MoveRight /> Move rack</DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem variant="destructive" onSelect={() => setRemove(true)}><Trash2 /> Delete rack</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>

      <Stack gap="lg">
        {rackSpec ? (
          <RackPreview
            spec={rackSpec}
            selectedPartId={selectedPart}
            onSelectPartition={(partId) => {
              setSelectedPart(partId);
              document.getElementById(`rack-part-${partId}`)?.scrollIntoView({ behavior: "smooth", block: "nearest" });
            }}
          />
        ) : null}

        <section>
          <h2 className="mb-3 typ-base-strong">Partitions ({partitionCount})</h2>
          {specPartitions.length ? (
            <Card data-slot="rack-partitions-list" className="overflow-hidden">
              {specPartitions.map((entry) => {
                const row = partitionByNode.get(entry.id);
                const customName = row && row.name.trim() && row.name.trim() !== entry.id ? row.name.trim() : null;
                const itemCount = row ? counts.get(row.id)?.subtree ?? 0 : 0;
                const active = selectedPart === entry.id;
                return (
                  <div
                    key={entry.id}
                    id={`rack-part-${entry.id}`}
                    className={`flex items-center gap-3 border-b border-outline px-4 py-3 last:border-0 ${active ? "bg-stone" : "hover:bg-stone"}`}
                  >
                    <button
                      type="button"
                      className="min-w-0 flex-1 text-left"
                      onClick={() => {
                        setSelectedPart(entry.id);
                        if (row) go(`/locations/${row.id}`);
                      }}
                    >
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="typ-body-bold truncate">{customName ?? entry.id}</span>
                        {customName ? <Badge size="sm" tone="neutral">{entry.id}</Badge> : null}
                        {entry.isDrawer ? <Badge size="sm" tone="neutral">Drawer</Badge> : null}
                      </div>
                      <p className="typ-caption mt-0.5 tabular-nums">
                        {entry.code} · {itemCount} {itemCount === 1 ? "item" : "items"}
                      </p>
                    </button>
                    <div className="flex shrink-0 items-center gap-1">
                      {row ? (
                        <IconButton
                          size="sm"
                          label={`Edit display name for ${entry.id}`}
                          onClick={() => setEditingPart({ entry, row })}
                        >
                          <Pencil />
                        </IconButton>
                      ) : null}
                      <IconButton
                        size="sm"
                        label={`Show QR code for ${entry.id}`}
                        onClick={() => void openPartitionQr({ id: entry.id, title: customName ?? entry.id, row })}
                      >
                        <QrCode />
                      </IconButton>
                    </div>
                  </div>
                );
              })}
            </Card>
          ) : fallbackPartitions.length ? (
            <Card data-slot="rack-partitions-list" className="overflow-hidden">
              {fallbackPartitions.map((part) => (
                <div key={part.id} className="flex items-center gap-3 border-b border-outline px-4 py-3 last:border-0 hover:bg-stone">
                  <button type="button" className="min-w-0 flex-1 text-left" onClick={() => go(`/locations/${part.id}`)}>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="typ-body-bold truncate">{part.name}</span>
                      {part.details.rack_node && part.details.rack_node !== part.name ? (
                        <Badge size="sm" tone="neutral">{part.details.rack_node}</Badge>
                      ) : null}
                    </div>
                    <p className="typ-caption mt-0.5 tabular-nums">
                      {counts.get(part.id)?.subtree ?? 0} {(counts.get(part.id)?.subtree ?? 0) === 1 ? "item" : "items"}
                    </p>
                  </button>
                  <IconButton
                    size="sm"
                    label={`Show QR code for ${part.name}`}
                    onClick={() => void openPartitionQr({ id: part.details.rack_node ?? part.id, title: part.name, row: part })}
                  >
                    <QrCode />
                  </IconButton>
                </div>
              ))}
            </Card>
          ) : (
            <EmptyState
              filled
              icon={<LayoutGrid />}
              title="No partitions configured"
              description="Open the rack layout editor to generate shelves, rows and partitions."
              action={<Button variant="outline" onClick={() => go(`/locations/${rack.id}?edit=rack`)}><Pencil /> Edit layout</Button>}
            />
          )}
        </section>

        {items.length ? (
          <section>
            <h2 className="mb-3 typ-base-strong">Items directly on rack ({items.length})</h2>
            <ItemsTable items={items} showPlace={false} />
          </section>
        ) : null}
      </Stack>

      <Dialog open={Boolean(qrTarget)} onOpenChange={(open) => { if (!open) setQrTarget(null); }}>
        <DialogContent size="sm">
          <DialogHeader>
            <DialogTitle>{qrTarget?.title ?? "Partition QR"}</DialogTitle>
            <DialogDescription>Scan this QR to jump straight to this partition.</DialogDescription>
          </DialogHeader>
          {qrTarget ? (
            <div className="flex flex-col items-center gap-3 py-2">
              {qrTarget.code ? (
                <>
                  <div className="rounded-lg border border-outline bg-white p-3">
                    <QrSvg text={qrTarget.code} className="size-44" />
                  </div>
                  <span className="typ-code">{displayCode(qrTarget.code)}</span>
                </>
              ) : (
                <div className="grid size-44 place-items-center rounded-lg border border-outline bg-stone">
                  <Text variant="caption">Generating QR…</Text>
                </div>
              )}
            </div>
          ) : null}
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              disabled={!qrTarget?.code}
              onClick={() => {
                if (!qrTarget) return;
                const target = qrTarget;
                setQrTarget(null);
                toast("Edit this partition to change its QR code.", {
                  tone: "info",
                  action: {
                    label: "Edit",
                    undoes: false,
                    run: () => go(target.row ? `/locations/${target.row.id}/edit` : `/locations/${rack.id}?edit=rack`),
                  },
                });
              }}
            >
              Change
            </Button>
            <Button
              type="button"
              loading={printingQr}
              disabled={!qrTarget?.code}
              onClick={async () => {
                if (!qrTarget?.code) return;
                const target = qrTarget;
                setPrintingQr(true);
                try {
                  if (target.row && !target.row.details.code) {
                    const code = await newLabel("Place label");
                    await saveLocation({ ...target.row, details: { ...target.row.details, code } });
                  }
                  setQrTarget(null);
                  go(`/labels/print?places=${encodeURIComponent(target.row ? target.row.id : rack.id)}`);
                } catch (e) {
                  toast(messageOf(e), { tone: "error" });
                } finally {
                  setPrintingQr(false);
                }
              }}
            >
              <Printer /> Print
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <PartitionDisplayNameDrawer
        target={editingPart}
        onOpenChange={(open) => { if (!open) setEditingPart(null); }}
      />
      <RackDrawer
        room={parentRoom}
        rack={editRackOpen ? rack : undefined}
        duplicateFrom={duplicateRackOpen ? rack : undefined}
        open={editRackOpen || duplicateRackOpen}
        onOpenChange={(open) => { if (!open) go(`/locations/${rack.id}`, true); }}
        onSaved={(saved) => { if (duplicateRackOpen) go(`/locations/${saved.id}`); }}
      />
      {move ? (
        <PlacePicker
          title={`Move ${rack.name} into…`}
          allowNone
          exclude={rack.id}
          selected={rack.parent_id}
          onPick={async (parent) => {
            if (!canMoveLocation(rack.id, parent, locations)) throw new Error("A place cannot be moved into itself or its descendants.");
            await saveLocation({ ...rack, parent_id: parent });
            setMove(false);
            toast("Rack moved");
          }}
          close={() => setMove(false)}
        />
      ) : null}
      {remove ? (
        <Confirm
          danger
          title={`Delete ${rack.name}?`}
          text="If it contains items or partitions, they will be rehomed to this rack's room (or top level). This cannot be undone."
          submit="Delete and rehome contents"
          onConfirm={async () => {
            try {
              await data.deleteLocation(rack.id, true);
              await refresh();
              go(parentRoom ? `/locations/${parentRoom.id}` : "/locations");
            } catch (e) {
              toast(messageOf(e), { tone: "error" });
            }
          }}
          close={() => setRemove(false)}
        />
      ) : null}
    </div>
  );
}

export function LocationPage({ id }: { id: string }) {
  const { rows, data, refresh, go, saveLocation, newLabel } = useUnpack(), location = rows?.locations.find((l) => l.id === id), { toast } = useToasts();
  const putAwayHere = usePutAwayHere();
  const [move, setMove] = useState(false), [remove, setRemove] = useState(false);
  const activity = useQuery({ queryKey: ["unpack", "activity", "location", id], queryFn: () => data.activity({ target_kind: "location", target: id, count: 60 }), enabled: !!location && location.kind !== "room" && location.kind !== "rack" });
  if (rows && !location) return <NotFound kind="Place" back="/locations" />;
  if (!location) return null;
  if (location.kind === "room") return <RoomPage room={location} />;
  if (location.kind === "rack") return <RackPage rack={location} />;
  const locations = rows?.locations ?? [], items = (rows?.items ?? []).filter((i) => i.location_id === id), children = locations.filter((l) => l.parent_id === id), counts = locationCounts(locations, rows?.items ?? []), path = locationPath(id, locations);
  const Kind = kindOf(location.kind).icon;
  const racksInside = children.filter((l) => l.kind === "rack");
  const otherInside = children.filter((l) => l.kind !== "rack");

  return (
    <div className="mx-auto w-full max-w-7xl p-4 md:p-6">
      <Header
        back="/locations"
        eyebrow={<div className="flex flex-wrap items-center gap-1">{path.slice(0, -1).map((p) => <Link key={p.id} to={`/locations/${p.id}`} className="typ-caption hover:underline">{p.name} ›</Link>)}</div>}
        title={<span className="inline-flex items-center gap-2"><Kind style={{ color: location.details.color ?? undefined }} />{location.name}</span>}
        description={`${items.length} items here · ${counts.get(id)?.subtree ?? 0} including nested · ${children.length} places inside`}
        actions={
          <>
            <Button variant="control" onClick={() => void putAwayHere(location)}><Waypoints /> Put away here</Button>
            <IconButton label="Edit place" onClick={() => go(`/locations/${id}/edit`)}><Pencil /></IconButton>
          </>
        }
      />
      <Grid columns="main-side">
        <div className="min-w-0 space-y-8">
          {location.photo ? <Card className="max-h-96 overflow-hidden"><PlacePhoto location={location} large /></Card> : null}
          <div>{location.details.description ? <Text>{location.details.description}</Text> : null}{location.note ? <Text variant="muted">{location.note}</Text> : null}</div>

          {racksInside.length ? (
            <section>
              <h2 className="mb-3 typ-base-strong">Racks</h2>
              <div className="grid gap-3 md:grid-cols-2">
                {racksInside.map((rack) => (
                  <Card key={rack.id}>
                    <RackCard rack={rack} itemTotal={counts.get(rack.id)?.subtree ?? 0} go={go} />
                  </Card>
                ))}
              </div>
            </section>
          ) : null}

          {otherInside.length ? (
            <section>
              <h2 className="mb-3 typ-base-strong">Inside</h2>
              <Card>
                {otherInside.map((child) => (
                  <Link key={child.id} to={`/locations/${child.id}`} className="flex items-center gap-3 border-b border-outline p-3 last:border-0 hover:bg-stone">
                    <LocationBadge location={child} />
                    {child.details.rack_node ? <Badge size="sm" tone="neutral">{child.details.rack_node}</Badge> : null}
                    <span className="ml-auto typ-caption">{counts.get(child.id)?.subtree ?? 0} items</span>
                    <ChevronRight />
                  </Link>
                ))}
              </Card>
            </section>
          ) : null}

          <section>
            <div className="mb-3 flex flex-wrap items-center gap-2">
              <h2 className="typ-base-strong">Items here ({items.length})</h2>
              <div className="ml-auto flex gap-2">
                {children.length ? <Link to={`/items?location=${id}`}><Button variant="control" size="compact">Include nested ({counts.get(id)?.subtree ?? 0})</Button></Link> : null}
                {items.length ? <Link to={`/labels/print?items=${items.map((i) => i.id).join(",")}`}><Button variant="outline" size="compact"><Printer /> Labels</Button></Link> : null}
              </div>
            </div>
            {items.length ? <ItemsTable items={items} showPlace={false} /> : <Card><div className="p-6 text-center typ-body-muted">{location.name} is empty. Scan things into it with “Put away here”, or add an item.</div></Card>}
          </section>

          <section><h2 className="mb-3 typ-base-strong">History</h2><Activity entries={activity.data ?? []} compact /></section>
        </div>

        <div className="space-y-4">
          <Card className="space-y-3 p-4">
            <h2 className="typ-base-strong">Place label</h2>
            {location.details.code ? (
              <>
                <QrSvg text={location.details.code} className="mx-auto size-36" />
                <div className="text-center typ-body-bold">{displayCode(location.details.code)}</div>
                <Link to={`/labels/print?places=${id}`}><Button width="full" variant="outline"><Printer /> Print label</Button></Link>
              </>
            ) : (
              <Button width="full" onClick={async () => { try { const code = await newLabel("Place label"); await saveLocation({ ...location, details: { ...location.details, code } }); toast("Place label generated") } catch (e) { toast(messageOf(e), { tone: "error" }) } }}>Generate label</Button>
            )}
          </Card>
          <Card className="space-y-2 p-4">
            <Button variant="outline" width="full" onClick={() => go(`/locations/${id}/edit`)}><Pencil /> Edit details</Button>
            <Button variant="outline" width="full" onClick={() => setMove(true)}><MoveRight /> Move place</Button>
            <Button variant="outline" width="full" onClick={() => go(`/locations/new?parent=${id}&kind=${nextChildKind(location.kind)}`)}><FolderPlus /> Place inside</Button>
            <Button variant="outlineDanger" width="full" onClick={() => setRemove(true)}><Trash2 /> Delete</Button>
          </Card>
        </div>
      </Grid>
      {move ? <PlacePicker title={`Move ${location.name} into…`} allowNone exclude={id} selected={location.parent_id} onPick={async (parent) => { if (!canMoveLocation(location.id, parent, locations)) throw new Error("A place cannot be moved into itself or its descendants."); await saveLocation({ ...location, parent_id: parent }); setMove(false); toast("Place moved") }} close={() => setMove(false)} /> : null}
      {remove ? <Confirm danger title={`Delete ${location.name}?`} text="If it contains items or child places, they will be rehomed to this place's parent (or top level). This cannot be undone." submit="Delete and rehome contents" onConfirm={async () => { try { await data.deleteLocation(id, true); await refresh(); go("/locations") } catch (e) { toast(messageOf(e), { tone: "error" }) } }} close={() => setRemove(false)} /> : null}
    </div>
  );
}

export function LocationEditor({ id }: { id?: string }) {
  const { rows, query, go, saveLocation, pick, newLabel, data, refresh } = useUnpack();
  const original = id ? rows?.locations.find((l) => l.id === id) : undefined;
  const parentParam = query.get("parent");
  const parentPlace = parentParam ? rows?.locations.find((l) => l.id === parentParam) : undefined;
  const requestedKind = query.get("kind");
  const initialKind = original?.kind ?? (requestedKind && PLACE_KINDS.some((k) => k.id === requestedKind) ? requestedKind : nextChildKind(parentPlace?.kind));
  const [draft, setDraft] = useState<LocationRow>(() =>
    original
      ? structuredClone(original)
      : { ...blankLocation(parentParam, initialKind), photo: null, details: { description: "", color: null, code: query.get("code") } },
  );
  const [rackSpec, setRackSpec] = useState<RackSpec>(() => parseRackSpec(original?.details.rack) ?? defaultRackSpec(original?.name ?? ""));
  const [auto, setAuto] = useState(!id && !draft.details.code), [saving, setSaving] = useState(false), [parent, setParent] = useState(false), [pendingPhoto, setPendingPhoto] = useState<File | null>(null), { toast } = useToasts();

  const save = async (another = false, overrideSpec?: RackSpec) => {
    setSaving(true);
    try {
      const next = structuredClone(draft);
      if (next.kind === "room") {
        next.parent_id = null;
        next.photo = null;
        next.details = { description: "", color: next.details.color ?? null, code: null };
      } else if (next.kind === "rack") {
        next.photo = null;
        next.details = { ...next.details, description: "", color: null, code: null };
      } else if (auto && !next.details.code) {
        next.details.code = await newLabel("Place label");
      }
      if (id && !canMoveLocation(next.id, next.parent_id, rows?.locations ?? [])) throw new Error("Choose a parent outside this place's subtree.");
      if (next.kind === "rack") {
        const prepared = prepareLocation(next);
        const savedRack = await syncRackLocations(data, prepared, overrideSpec ?? rackSpec, rows?.locations ?? []);
        await refresh();
        toast(id ? "Rack updated" : "Rack created");
        go(`/locations/${savedRack.id}`);
        return;
      }
      await saveLocation(next);
      if (!id && pendingPhoto) {
        await data.uploadPlacePhoto(next, asPlacePhoto(await preparePhoto(pendingPhoto)));
        setPendingPhoto(null);
      }
      await refresh();
      toast("Place saved");
      if (another) {
        setDraft({ ...blankLocation(next.parent_id, next.kind), photo: null, details: { description: "", color: null, code: null } });
        setAuto(true);
        go(`/locations/new?parent=${next.parent_id ?? ""}&kind=${next.kind}`, true);
      } else {
        go(`/locations/${next.id}`);
      }
    } catch (e) {
      toast(messageOf(e), { tone: "error" });
    } finally {
      setSaving(false);
    }
  };

  const scanParent = async () => {
    const code = await pick("Scan the parent place's label", "Where does this place sit?");
    if (!code) return;
    try {
      const found = await data.findCode(code), place = found.locations.find((l) => l.id !== id);
      if (!place || (id && !canMoveLocation(id as LocationId, place.id, rows?.locations ?? []))) throw new Error("That is not an available parent place.");
      setDraft((old) => ({ ...old, parent_id: place.id }));
    } catch (e) {
      toast(messageOf(e), { tone: "error" });
    }
  };

  if (rows && id && !original) return <NotFound kind="Place" back="/locations" />;
  if (id && !original) return null;

  const isRack = draft.kind === "rack";
  const isRoom = draft.kind === "room";
  const rackParent = draft.parent_id ? rows?.locations.find((l) => l.id === draft.parent_id) : parentPlace;
  const kindOptions = PLACE_KINDS.some((k) => k.id === draft.kind)
    ? PLACE_KINDS
    : [...PLACE_KINDS, kindOf(draft.kind)];

  return (
    <form className={`mx-auto w-full ${isRack ? "max-w-5xl" : "max-w-3xl"} p-4 md:p-6`} onSubmit={(e) => { e.preventDefault(); void save() }}>
      <Header
        back={id ? `/locations/${id}` : rackParent ? `/locations/${rackParent.id}` : "/locations"}
        title={id ? `Edit ${original?.name ?? "place"}` : isRack ? "Add rack" : isRoom ? "New room" : `New ${kindOf(draft.kind).label.toLowerCase()}`}
        description={isRack && rackParent ? `Inside ${rackParent.name}` : undefined}
      />
      <div className="space-y-5">
        <Field label="Name">
          <Input
            required
            value={draft.name}
            onChange={(e) => setDraft({ ...draft, name: e.target.value })}
            placeholder={isRoom ? "e.g. Workshop, Garage" : isRack ? "e.g. Main parts rack" : "e.g. Shelf 1, Row 2"}
          />
        </Field>
        {isRoom ? (
          <Field label="Colour">
            <div className="flex gap-2">
              <Input type="color" value={draft.details.color ?? "#6b6b6b"} onChange={(e) => setDraft({ ...draft, details: { ...draft.details, color: e.target.value } })} className="w-14" />
              <Button type="button" variant="outline" onClick={() => setDraft({ ...draft, details: { ...draft.details, color: null } })}>Default</Button>
            </div>
          </Field>
        ) : isRack ? null : (
          <>
            <Grid columns="up-to-2">
              <Field label="Kind">
                <Select
                  value={draft.kind}
                  onValueChange={(kind) => setDraft({ ...draft, kind })}
                  options={kindOptions.map((k) => ({ value: k.id, label: k.label, icon: <k.icon /> }))}
                />
              </Field>
              <Field label="Colour">
                <div className="flex gap-2">
                  <Input type="color" value={draft.details.color ?? "#6b6b6b"} onChange={(e) => setDraft({ ...draft, details: { ...draft.details, color: e.target.value } })} className="w-14" />
                  <Button type="button" variant="outline" onClick={() => setDraft({ ...draft, details: { ...draft.details, color: null } })}>Default</Button>
                </div>
              </Field>
            </Grid>
            <Field label="Inside" hint="Moving a place moves its entire subtree; cycles are refused.">
              <div className="flex gap-2">
                <Select
                  value={draft.parent_id ?? ""}
                  onValueChange={(v) => setDraft({ ...draft, parent_id: (v as LocationId | null) || null })}
                  options={[{ value: "", label: "Top level" }, ...(rows?.locations ?? []).filter((l) => !id || canMoveLocation(id, l.id, rows?.locations ?? [])).map((l) => ({ value: l.id, label: pathLabel(l.id, rows?.locations ?? []) }))]}
                  searchable
                />
                <Button type="button" variant="control" onClick={() => setParent(true)}>Browse</Button>
                <IconButton type="button" label="Scan parent place" onClick={() => void scanParent()}><ScanLine /></IconButton>
              </div>
            </Field>
          </>
        )}

        {isRack ? (
          <RackBuilder
            title={draft.name.trim() || "Rack layout"}
            idPrefix={rackSpec.idPrefix}
            defaultValue={rackSpec}
            saveLabel={id ? "Save rack" : "Create rack"}
            onChange={({ spec }) => setRackSpec(spec)}
            onSave={({ spec }) => {
              setRackSpec(spec);
              if (draft.name.trim()) void save(false, spec);
              else toast("Enter a rack name above before saving.", { tone: "error" });
            }}
          />
        ) : null}

        {!isRoom && !isRack ? (
          <>
            <Field label="Photo"><PlacePhotoEditor location={draft} pending={pendingPhoto} onChange={id ? undefined : setPendingPhoto} /></Field>
            <Field label="Description"><Textarea value={draft.details.description} onChange={(e) => setDraft({ ...draft, details: { ...draft.details, description: e.target.value } })} placeholder="What goes here?" /></Field>
            <div className="flex items-center justify-between gap-3">
              <div><Text>Generate place label on save</Text><Text variant="hint">Uses the next collision-free code.</Text></div>
              <Switch checked={auto} onCheckedChange={setAuto} />
            </div>
            <Field label="Label code">
              <div className="flex gap-2">
                <Input value={draft.details.code ?? ""} onChange={(e) => { setDraft({ ...draft, details: { ...draft.details, code: e.target.value || null } }); setAuto(false) }} placeholder={auto ? "Generated on save" : "Scan or type"} />
                <Button type="button" variant="outline" onClick={async () => { const code = await pick("Scan place label"); if (code) { setDraft({ ...draft, details: { ...draft.details, code } }); setAuto(false) } }}><ScanLine /> Scan</Button>
              </div>
            </Field>
          </>
        ) : null}
        <div className="flex justify-end gap-2 border-t border-outline pt-4">
          <Button type="button" variant="control" onClick={() => go(id ? `/locations/${id}` : rackParent ? `/locations/${rackParent.id}` : "/locations")}>Cancel</Button>
          <Button type="submit" loading={saving}>{id ? "Save changes" : isRack ? "Create rack" : `Create ${kindOf(draft.kind).label.toLowerCase()}`}</Button>
          {!id && !isRack ? <Button type="button" variant="outline" disabled={saving} onClick={() => void save(true)}>Save & add another</Button> : null}
        </div>
      </div>
      {parent ? <PlacePicker allowNone exclude={id} selected={draft.parent_id} onPick={(p) => { setDraft({ ...draft, parent_id: p }); setParent(false) }} close={() => setParent(false)} /> : null}
    </form>
  );
}
