import { useEffect, useState } from "react";
import {
  Badge, Button, Card, CardContent, Drawer, DropdownMenu, DropdownMenuContent, DropdownMenuItem,
  DropdownMenuSeparator, DropdownMenuTrigger, EmptyState, Field, Grid, IconButton, Input, PageHeader,
  RackBuilder, RackPreview, Row, Rows, Section, Select, Stack, Switch, Text, Textarea,
  createRackSpec, extractRackPartitions, type RackPartitionEntry, type RackSpec,
} from "../../src";
import { ArrowLeft, ArrowRight, ChevronRight, Columns3, DoorOpen, LayoutGrid, MapPinOff, MoreVertical, MoveRight, Pencil, Plus, Printer, Rows3, Server, Trash2, Waypoints } from "lucide-react";
import { items, pathOf, places } from "./mock";
import { ItemList } from "./Inventory";
import { States } from "./show";
import { useToast } from "../parts/toasts";
import type { Place, PlaceKind, ScreenProps } from "./types";
import { root } from "./Shell";

const PLACE_KINDS: { id: PlaceKind; label: string; icon: typeof DoorOpen }[] = [
  { id: "room", label: "Room", icon: DoorOpen },
  { id: "rack", label: "Rack", icon: Server },
  { id: "shelf", label: "Shelf", icon: Columns3 },
  { id: "row", label: "Row", icon: Rows3 },
  { id: "partition", label: "Partition", icon: LayoutGrid },
];

const kindMeta = (kind: string) => PLACE_KINDS.find((k) => k.id === kind) ?? PLACE_KINDS[0]!;

function rackStats(spec: RackSpec) {
  const partitions = extractRackPartitions(spec);
  const rows = spec.columns.reduce((sum, col) => sum + col.rows.length, 0);
  return { shelves: spec.columns.length, rows, partitions: partitions.length };
}

function RackCard({ rack, go, onEdit }: { rack: Place; go: ScreenProps["go"]; onEdit?: () => void }) {
  const stats = rack.rack ? rackStats(rack.rack) : null;
  const openPartition = (partId: string) => {
    const match = places.find((p) => p.rackNode === partId);
    go(`${root}/places/${match ? match.id : rack.id}`);
  };
  return (
    <div className="overflow-hidden rounded-lg border border-outline bg-paper">
      {rack.rack ? (
        <div className="border-b border-outline bg-paper">
          <RackPreview spec={rack.rack} onSelectPartition={openPartition} />
        </div>
      ) : null}
      <div className="flex items-start justify-between gap-3 p-3">
        <button type="button" className="min-w-0 flex-1 text-left" onClick={() => go(`${root}/places/${rack.id}`)}>
          <div className="flex flex-wrap items-center gap-1.5">
            <Server className="size-4 shrink-0 typ-hint" />
            <span className="typ-body-bold truncate">{rack.name}</span>
            {rack.rack ? <Badge size="sm" tone="neutral">{rack.rack.width}×{rack.rack.height}×{rack.rack.depth} cm</Badge> : null}
          </div>
          <p className="typ-caption mt-1">
            {stats ? `${stats.shelves} shelves · ${stats.rows} rows · ${stats.partitions} partitions · ` : ""}
            {rack.total} {rack.total === 1 ? "item" : "items"}
            {rack.code ? ` · ${rack.code}` : ""}
          </p>
        </button>
        <div className="flex shrink-0 items-center gap-1">
          <IconButton size="sm" label={`Edit ${rack.name} layout`} onClick={() => (onEdit ? onEdit() : go(`${root}/places/${rack.id}/edit`))}><Pencil /></IconButton>
          <IconButton size="sm" label={`Open ${rack.name}`} onClick={() => go(`${root}/places/${rack.id}`)}><ArrowRight /></IconButton>
        </div>
      </div>
    </div>
  );
}

function RackDrawer({
  room,
  rack,
  open,
  onOpenChange,
  onSaved,
}: {
  room?: Place;
  rack?: Place;
  open: boolean;
  onOpenChange(open: boolean): void;
  onSaved?(): void;
}) {
  const toast = useToast();
  const [name, setName] = useState("");
  const [rackSpec, setRackSpec] = useState<RackSpec>(() => createRackSpec({ idPrefix: "RK" }));
  const [session, setSession] = useState(0);

  useEffect(() => {
    if (!open) return;
    setName(rack?.name ?? "");
    setRackSpec(rack?.rack ?? createRackSpec({ idPrefix: "RK" }));
    setSession((n) => n + 1);
  }, [open, rack?.id]);

  const submit = () => {
    toast(rack ? "Rack updated" : name.trim() ? `Rack “${name.trim()}” created` : "Rack created");
    onOpenChange(false);
    onSaved?.();
  };

  const formId = rack ? `unpack-particle-edit-rack-form-${rack.id}` : "unpack-particle-add-rack-form";

  return (
    <Drawer
      open={open}
      onOpenChange={onOpenChange}
      title={rack ? `Edit ${rack.name}` : "Add rack"}
      description={room ? `Inside ${room.name}` : undefined}
      side="right"
      floating
      mobileSheet
      autoFocus={false}
      className="sm:w-[min(46rem,calc(100vw-1.5rem))] max-sm:max-h-[92dvh]"
      footer={
        <div className="flex justify-end gap-2 border-t border-outline pt-3">
          <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button type="submit" form={formId}>{rack ? "Save rack" : "Create rack"}</Button>
        </div>
      }
    >
      <form
        id={formId}
        className="space-y-4 pb-1"
        onSubmit={(e) => {
          e.preventDefault();
          submit();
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
          key={`${rack?.id ?? "new"}-${session}`}
          title={name.trim() || "Rack layout"}
          idPrefix={rackSpec.idPrefix ?? "RK"}
          defaultValue={rackSpec}
          saveLabel={rack ? "Save rack" : "Create rack"}
          onChange={({ spec }) => setRackSpec(spec)}
          onSave={({ spec }) => {
            setRackSpec(spec);
            submit();
          }}
        />
      </form>
    </Drawer>
  );
}

function RoomDrawer({ room, open, onOpenChange }: { room?: Place; open: boolean; onOpenChange(open: boolean): void }) {
  const toast = useToast();
  const [name, setName] = useState("");

  useEffect(() => {
    if (!open) return;
    setName(room?.name ?? "");
  }, [open, room?.id, room?.name]);

  const formId = room ? `unpack-particle-edit-room-form-${room.id}` : "unpack-particle-add-room-form";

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
          <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button type="submit" form={formId}>{room ? "Save room" : "Create room"}</Button>
        </div>
      }
    >
      <form
        id={formId}
        onSubmit={(e) => {
          e.preventDefault();
          toast(room ? "Room updated" : name.trim() ? `Room “${name.trim()}” created` : "Room created");
          onOpenChange(false);
        }}
      >
        <Stack gap="md">
          <Field label="Name">
            <Input
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Workshop, Garage"
            />
          </Field>
        </Stack>
      </form>
    </Drawer>
  );
}

export function PlacesPage({ state, dialog, go, setDialog }: ScreenProps) {
  const rooms = places.filter((p) => !p.parent && p.kind === "room");
  const topOther = places.filter((p) => !p.parent && p.kind !== "room");
  const childrenOf = (id: string) => places.filter((p) => p.parent === id);
  const [rackTargetRoom, setRackTargetRoom] = useState<Place | undefined>(undefined);
  const [editingRack, setEditingRack] = useState<Place | undefined>(undefined);

  return (
    <States state={state} area="places">
      {!places.length || state === "empty" ? (
        <EmptyState
          icon={<DoorOpen />}
          title="No rooms yet"
          description="Start with a room, then use the Rack builder to lay out racks, shelves, rows and partitions."
          action={<Button onClick={() => setDialog("add-room")}>Add your first room</Button>}
        />
      ) : (
        <Stack gap="lg">
          <div className="grid gap-4 lg:grid-cols-2">
            {rooms.map((room) => {
              const direct = childrenOf(room.id);
              const racks = direct.filter((p) => p.kind === "rack");
              const other = direct.filter((p) => p.kind !== "rack");
              return (
                <Card key={room.id} hatched className="flex flex-col">
                  <div className="flex items-start justify-between gap-3 border-b border-outline p-4">
                    <button type="button" className="min-w-0 flex-1 text-left" onClick={() => go(`${root}/places/${room.id}`)}>
                      <div className="flex flex-wrap items-center gap-2">
                        <DoorOpen className="size-4 shrink-0" style={{ color: room.color }} />
                        <span className="typ-heading-5 truncate">{room.name}</span>
                      </div>
                      <p className="typ-caption mt-1">
                        {racks.length} {racks.length === 1 ? "rack" : "racks"} · {room.total} {room.total === 1 ? "item" : "items"}
                      </p>
                    </button>
                    <div className="flex shrink-0 items-center gap-1">
                      <Button size="sm" variant="outline" onClick={() => { setEditingRack(undefined); setRackTargetRoom(room); setDialog("add-rack"); }}><Plus /> Rack</Button>
                      <IconButton size="sm" label={`Open ${room.name}`} onClick={() => go(`${root}/places/${room.id}`)}><ArrowRight /></IconButton>
                    </div>
                  </div>

                  <CardContent className="flex flex-1 flex-col gap-3">
                    {racks.length ? (
                      <div className="grid gap-3">
                        {racks.map((rack) => <RackCard key={rack.id} rack={rack} go={go} onEdit={() => { setRackTargetRoom(room); setEditingRack(rack); setDialog("add-rack"); }} />)}
                      </div>
                    ) : !other.length ? (
                      <div className="flex items-center justify-between gap-3 rounded-lg border border-dashed border-outline bg-paper px-3 py-4">
                        <span className="typ-caption">No racks in this room yet.</span>
                        <Button size="sm" variant="outline" onClick={() => { setEditingRack(undefined); setRackTargetRoom(room); setDialog("add-rack"); }}><Server /> Add rack</Button>
                      </div>
                    ) : null}

                    {other.length ? (
                      <Rows>
                        {other.map((child) => {
                          const Meta = kindMeta(child.kind);
                          return (
                            <Row
                              key={child.id}
                              media={<Meta.icon className="size-4" />}
                              title={child.name}
                              badges={<Badge tone="neutral">{Meta.label}</Badge>}
                              description={`${child.total} items${child.code ? ` · ${child.code}` : ""}`}
                              actions={<IconButton label={`Open ${child.name}`} onClick={() => go(`${root}/places/${child.id}`)}><ArrowRight /></IconButton>}
                            />
                          );
                        })}
                      </Rows>
                    ) : null}
                  </CardContent>
                </Card>
              );
            })}
          </div>

          {topOther.length ? (
            <Section title="Unassigned places">
              <div className="grid gap-3 lg:grid-cols-2">
                {topOther.map((place) =>
                  place.kind === "rack" ? (
                    <RackCard key={place.id} rack={place} go={go} />
                  ) : (
                    <Card key={place.id}>
                      <Row
                        media={<LayoutGrid className="size-4" />}
                        title={place.name}
                        badges={<Badge tone="neutral">{kindMeta(place.kind).label}</Badge>}
                        description={`${place.total} items`}
                        actions={<IconButton label={`Open ${place.name}`} onClick={() => go(`${root}/places/${place.id}`)}><ArrowRight /></IconButton>}
                      />
                    </Card>
                  ),
                )}
              </div>
            </Section>
          ) : null}
        </Stack>
      )}

      <Button variant="link" className="mt-4" onClick={() => go(`${root}/items?unplaced=1`)}><MapPinOff /> 1 unplaced item: give it a home</Button>
      <RoomDrawer open={dialog === "add-room"} onOpenChange={(open) => { if (!open) setDialog(null); }} />
      <RackDrawer
        room={rackTargetRoom ?? rooms[0]}
        rack={editingRack}
        open={dialog === "add-rack"}
        onOpenChange={(open) => { if (!open) { setDialog(null); setEditingRack(undefined); } }}
        onSaved={() => { if (!editingRack) go(`${root}/places/rack-a`); }}
      />
    </States>
  );
}

function RoomPage({ state, room, dialog, go, setDialog }: ScreenProps & { room: Place }) {
  const [editingRack, setEditingRack] = useState<Place | undefined>(undefined);
  const inside = places.filter((p) => p.parent === room.id);
  const direct = items.filter((i) => i.place === room.id);
  const racksInside = inside.filter((p) => p.kind === "rack");
  const otherInside = inside.filter((p) => p.kind !== "rack");

  return (
    <States state={state} area="room">
      <div className="mb-5 flex items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-2">
          <IconButton label="Back to places" size="sm" onClick={() => go(`${root}/places`)}><ArrowLeft /></IconButton>
          <DoorOpen className="size-5 shrink-0" style={{ color: room.color }} />
          <div className="min-w-0">
            <h1 className="typ-heading-4 truncate">{room.name}</h1>
            <p className="typ-caption">
              {racksInside.length} {racksInside.length === 1 ? "rack" : "racks"} · {room.total} {room.total === 1 ? "item" : "items"}
            </p>
          </div>
        </div>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <IconButton label="Room actions"><MoreVertical /></IconButton>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem onSelect={() => setDialog("scan-putaway")}><Waypoints /> Put away here</DropdownMenuItem>
            <DropdownMenuItem onSelect={() => go(`${root}/items/new?loc=${room.id}`)}><Plus /> Add item</DropdownMenuItem>
            <DropdownMenuItem onSelect={() => setDialog("edit-room")}><Pencil /> Edit room</DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem variant="destructive" onSelect={() => setDialog("delete-place")}><Trash2 /> Delete room</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>

      <Stack gap="lg">
        <Section title={`Racks (${racksInside.length})`}>
          {racksInside.length ? (
            <div data-slot="room-racks-list">
              <Rows>
                {racksInside.map((rack) => {
                  const stats = rack.rack ? rackStats(rack.rack) : null;
                  return (
                    <Row
                      key={rack.id}
                      media={<Server className="size-4" />}
                      title={<button type="button" className="text-left hover:underline" onClick={() => go(`${root}/places/${rack.id}`)}>{rack.name}</button>}
                      badges={rack.rack ? <Badge size="sm" tone="neutral">{rack.rack.width}×{rack.rack.height}×{rack.rack.depth} cm</Badge> : undefined}
                      description={`${stats ? `${stats.shelves} shelves · ${stats.rows} rows · ${stats.partitions} partitions · ` : ""}${rack.total} ${rack.total === 1 ? "item" : "items"}${rack.code ? ` · ${rack.code}` : ""}`}
                      actions={
                        <div className="flex items-center gap-1">
                          <IconButton size="sm" label={`Edit ${rack.name} layout`} onClick={() => { setEditingRack(rack); setDialog("add-rack"); }}><Pencil /></IconButton>
                          <IconButton size="sm" label={`Open ${rack.name}`} onClick={() => go(`${root}/places/${rack.id}`)}><ChevronRight /></IconButton>
                        </div>
                      }
                    />
                  );
                })}
              </Rows>
            </div>
          ) : (
            <EmptyState
              icon={<Server />}
              title="No racks in this room yet"
              description="Use Add rack to open the rack configurator and lay out shelves, rows and partitions."
            />
          )}
        </Section>

        {otherInside.length ? (
          <Section title="Other places">
            <Rows>
              {otherInside.map((p) => {
                const ChildMeta = kindMeta(p.kind);
                return (
                  <Row
                    key={p.id}
                    media={<ChildMeta.icon className="size-4" />}
                    title={p.name}
                    description={`${p.total} items · ${ChildMeta.label}${p.rackNode ? ` · ${p.rackNode}` : ""}`}
                    actions={<IconButton label={`Open ${p.name}`} onClick={() => go(`${root}/places/${p.id}`)}><ArrowRight /></IconButton>}
                  />
                );
              })}
            </Rows>
          </Section>
        ) : null}

        {direct.length ? (
          <Section title="Items directly here"><ItemList rows={direct} go={go} /></Section>
        ) : null}
      </Stack>

      <RoomDrawer room={room} open={dialog === "edit-room"} onOpenChange={(open) => { if (!open) setDialog(null); }} />
      <RackDrawer
        room={room}
        rack={editingRack}
        open={dialog === "add-rack"}
        onOpenChange={(open) => { if (!open) { setDialog(null); setEditingRack(undefined); } }}
        onSaved={() => { if (!editingRack) go(`${root}/places/rack-a`); }}
      />
    </States>
  );
}

function PartitionDisplayNameDrawer({
  target,
  currentName,
  onSave,
  onOpenChange,
}: {
  target: RackPartitionEntry | null;
  currentName: string;
  onSave(partId: string, nextName: string): void;
  onOpenChange(open: boolean): void;
}) {
  const [displayName, setDisplayName] = useState("");

  useEffect(() => {
    if (!target) return;
    setDisplayName(currentName && currentName !== target.id ? currentName : "");
  }, [target?.id, currentName]);

  return (
    <Drawer
      open={Boolean(target)}
      onOpenChange={onOpenChange}
      title="Partition display name"
      description={target ? `${target.id} · ${target.code}` : undefined}
      side="right"
      floating
      mobileSheet
      autoFocus={false}
      footer={
        <div className="flex justify-end gap-2 border-t border-outline pt-3">
          <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button type="submit" form="unpack-particle-partition-display-name-form">Save</Button>
        </div>
      }
    >
      <form
        id="unpack-particle-partition-display-name-form"
        onSubmit={(e) => {
          e.preventDefault();
          if (target) onSave(target.id, displayName.trim());
          onOpenChange(false);
        }}
      >
        <Field label="Display name" hint="Leave blank to use the partition ID.">
          <Input
            value={displayName}
            onChange={(e) => setDisplayName(e.target.value)}
            placeholder={target ? `e.g. Resistors (${target.id})` : "e.g. Resistors"}
          />
        </Field>
      </form>
    </Drawer>
  );
}

function RackPage({ state, dialog, rack, go, setDialog }: ScreenProps & { rack: Place }) {
  const toast = useToast();
  const [selectedPart, setSelectedPart] = useState<string | null>(null);
  const [editingPart, setEditingPart] = useState<RackPartitionEntry | null>(null);
  const [customNames, setCustomNames] = useState<Record<string, string>>({});

  const parentRoom = rack.parent ? places.find((p) => p.id === rack.parent) : undefined;
  const specPartitions = rack.rack ? extractRackPartitions(rack.rack) : [];
  const direct = items.filter((i) => i.place === rack.id);

  const partitionRowFor = (partId: string) => places.find((p) => p.rackNode === partId);
  const displayNameFor = (partId: string) => {
    if (partId in customNames) return customNames[partId] || null;
    const row = partitionRowFor(partId);
    if (row && row.name.trim() && row.name.trim() !== partId) return row.name.trim();
    return null;
  };

  return (
    <States state={state} area="rack">
      <div className="mb-5 flex items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-2">
          <IconButton label={parentRoom ? `Back to ${parentRoom.name}` : "Back to places"} size="sm" onClick={() => go(parentRoom ? `${root}/places/${parentRoom.id}` : `${root}/places`)}>
            <ArrowLeft />
          </IconButton>
          <Server className="size-5 shrink-0" />
          <div className="min-w-0">
            <h1 className="typ-heading-4 truncate">{rack.name}</h1>
            <p className="typ-caption">
              {parentRoom ? `${parentRoom.name} · ` : ""}
              {rack.rack ? `${rack.rack.width}×${rack.rack.height}×${rack.rack.depth} cm · ` : ""}
              {specPartitions.length} {specPartitions.length === 1 ? "partition" : "partitions"} · {rack.total} {rack.total === 1 ? "item" : "items"}
            </p>
          </div>
        </div>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <IconButton label="Rack actions"><MoreVertical /></IconButton>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem onSelect={() => setDialog("edit-rack")}><Pencil /> Edit rack layout</DropdownMenuItem>
            <DropdownMenuItem onSelect={() => setDialog("scan-putaway")}><Waypoints /> Put away here</DropdownMenuItem>
            <DropdownMenuItem onSelect={() => setDialog("move-place")}><MoveRight /> Move rack</DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem variant="destructive" onSelect={() => setDialog("delete-place")}><Trash2 /> Delete rack</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>

      <Stack gap="lg">
        {rack.rack ? (
          <Card hatched>
            <div className="flex items-center justify-between gap-2 border-b border-outline px-4 py-3">
              <div>
                <Text variant="body-bold">Rack layout</Text>
                <Text variant="caption">Tap a partition slot to highlight it below</Text>
              </div>
              <Button size="sm" variant="outline" onClick={() => setDialog("edit-rack")}><Pencil /> Edit layout</Button>
            </div>
            <RackPreview
              spec={rack.rack}
              selectedPartId={selectedPart}
              onSelectPartition={(partId) => {
                setSelectedPart(partId);
                document.getElementById(`rack-part-${partId}`)?.scrollIntoView({ behavior: "smooth", block: "nearest" });
              }}
            />
          </Card>
        ) : null}

        <Section title={`Partitions (${specPartitions.length})`}>
          {specPartitions.length ? (
            <div data-slot="rack-partitions-list">
              <Rows>
                {specPartitions.map((entry) => {
                  const row = partitionRowFor(entry.id);
                  const customName = displayNameFor(entry.id);
                  const itemCount = row?.total ?? 0;
                  return (
                    <Row
                      key={entry.id}
                      media={<LayoutGrid className="size-4" />}
                      title={
                        <button
                          type="button"
                          id={`rack-part-${entry.id}`}
                          className="text-left hover:underline"
                          onClick={() => {
                            setSelectedPart(entry.id);
                            if (row) go(`${root}/places/${row.id}`);
                          }}
                        >
                          {customName ?? entry.id}
                        </button>
                      }
                      badges={
                        <>
                          {customName ? <Badge size="sm" tone="neutral">{entry.id}</Badge> : null}
                          {entry.isDrawer ? <Badge size="sm" tone="neutral">Drawer</Badge> : null}
                        </>
                      }
                      description={`${entry.code} · ${entry.widthCm}×${entry.heightCm}×${entry.depthCm} cm · ${itemCount} ${itemCount === 1 ? "item" : "items"}`}
                      actions={
                        <div className="flex items-center gap-1">
                          <IconButton
                            size="sm"
                            label={`Edit display name for ${entry.id}`}
                            onClick={() => setEditingPart(entry)}
                          >
                            <Pencil />
                          </IconButton>
                          {row ? (
                            <IconButton size="sm" label={`Open ${customName ?? entry.id}`} onClick={() => go(`${root}/places/${row.id}`)}>
                              <ChevronRight />
                            </IconButton>
                          ) : null}
                        </div>
                      }
                    />
                  );
                })}
              </Rows>
            </div>
          ) : (
            <EmptyState
              icon={<LayoutGrid />}
              title="No partitions configured"
              description="Open the rack layout editor to generate shelves, rows and partitions."
            />
          )}
        </Section>

        {direct.length ? (
          <Section title="Items directly on rack"><ItemList rows={direct} go={go} /></Section>
        ) : null}
      </Stack>

      <PartitionDisplayNameDrawer
        target={editingPart}
        currentName={editingPart ? displayNameFor(editingPart.id) ?? "" : ""}
        onSave={(partId, nextName) => {
          setCustomNames((prev) => ({ ...prev, [partId]: nextName }));
          toast("Display name updated");
        }}
        onOpenChange={(open) => { if (!open) setEditingPart(null); }}
      />
      <RackDrawer
        room={parentRoom}
        rack={rack}
        open={dialog === "edit-rack"}
        onOpenChange={(open) => { if (!open) setDialog(null); }}
      />
    </States>
  );
}

export function PlacePage({ state, dialog, query, id, go, setDialog }: ScreenProps & { id: string }) {
  const place = places.find((p) => p.id === id);
  if (state === "not-found" || !place) return <States state="not-found" area="Place">{null}</States>;
  if (place.kind === "room") return <RoomPage state={state} dialog={dialog} query={query} room={place} go={go} setDialog={setDialog} />;
  if (place.kind === "rack") return <RackPage state={state} dialog={dialog} query={query} rack={place} go={go} setDialog={setDialog} />;
  const inside = places.filter((p) => p.parent === place.id);
  const direct = items.filter((i) => i.place === place.id);
  const Meta = kindMeta(place.kind);
  const racksInside = inside.filter((p) => p.kind === "rack");
  const otherInside = inside.filter((p) => p.kind !== "rack");

  return (
    <States state={state} area="place">
      <Stack gap="lg">
        <PageHeader
          eyebrow={<Button variant="link" size="sm" onClick={() => go(`${root}/places`)}>Places</Button>}
          title={place.name}
          description={place.description}
          badges={<Badge tone="neutral">{Meta.label}</Badge>}
          actions={<Button variant="outline" onClick={() => setDialog("scan-putaway")}><Waypoints /> Put away here</Button>}
        />

        <Grid columns="auto-lg" gap="md">
          <Card><CardContent><Text variant="caption">Items here</Text><Text variant="heading">{place.items}</Text></CardContent></Card>
          <Card><CardContent><Text variant="caption">Including nested</Text><Text variant="heading">{place.total}</Text></CardContent></Card>
          <Card><CardContent><Text variant="caption">Places inside</Text><Text variant="heading">{inside.length}</Text></CardContent></Card>
          <Card><CardContent><Text variant="caption">Label</Text><Text>{place.code ?? "None"}</Text></CardContent></Card>
        </Grid>

        <Stack direction="row" wrap gap="sm">
          <Button variant="outline" size="sm" onClick={() => go(`${root}/places/${place.id}/edit`)}><Pencil /> Edit</Button>
          <Button variant="outline" size="sm" onClick={() => setDialog("move-place")}><MoveRight /> Move</Button>
          <Button variant="outline" size="sm" onClick={() => go(`${root}/places/new?parent=${place.id}`)}><Plus /> Place inside</Button>
          <Button variant="outline" size="sm" onClick={() => go(`${root}/labels/print?places=${place.id}`)}><Printer /> Print label</Button>
        </Stack>

        {racksInside.length ? (
          <Section title="Racks">
            <div className="grid gap-3 lg:grid-cols-2">
              {racksInside.map((rack) => <RackCard key={rack.id} rack={rack} go={go} />)}
            </div>
          </Section>
        ) : null}

        {otherInside.length ? (
          <Section title="Places inside">
            <Rows>
              {otherInside.map((p) => {
                const ChildMeta = kindMeta(p.kind);
                return (
                  <Row
                    key={p.id}
                    media={<ChildMeta.icon className="size-4" />}
                    title={p.name}
                    description={`${p.total} items · ${ChildMeta.label}${p.rackNode ? ` · ${p.rackNode}` : ""}`}
                    actions={<IconButton label={`Open ${p.name}`} onClick={() => go(`${root}/places/${p.id}`)}><ArrowRight /></IconButton>}
                  />
                );
              })}
            </Rows>
          </Section>
        ) : null}

        <Section title="Items here" description="Direct contents; nested places remain separate"><ItemList rows={direct} go={go} /></Section>
      </Stack>
    </States>
  );
}

export function PlaceEditor({ state, id, query, go }: ScreenProps & { id?: string }) {
  const existing = id ? places.find((p) => p.id === id) : undefined;
  const parentId = query.get("parent") ?? existing?.parent ?? "";
  const parentPlace = places.find((p) => p.id === parentId);
  const initialKind: PlaceKind = existing?.kind
    ?? (query.get("kind") as PlaceKind | null)
    ?? (parentPlace?.kind === "room" ? "rack" : parentPlace?.kind === "rack" ? "shelf" : parentPlace?.kind === "shelf" ? "row" : parentPlace?.kind === "row" ? "partition" : "room");
  const [kind, setKind] = useState<PlaceKind>(PLACE_KINDS.some((k) => k.id === initialKind) ? initialKind : "room");
  const [rackSpec, setRackSpec] = useState<RackSpec>(() => existing?.rack ?? createRackSpec({ idPrefix: "RK" }));

  return (
    <States state={state} area="place editor">
      <PageHeader
        title={id ? `Edit ${existing?.name ?? "place"}` : kind === "rack" ? "Add rack" : kind === "room" ? "New room" : `New ${kindMeta(kind).label.toLowerCase()}`}
        description={kind === "rack" ? (parentPlace ? `Inside ${parentPlace.name}` : "Design shelves, rows and partitions visually with the Rack builder.") : "Rooms hold racks; racks generate shelves, rows and partitions."}
      />
      <form onSubmit={(e) => { e.preventDefault(); go(id ? `${root}/places/${id}` : kind === "rack" ? `${root}/places/rack-a` : `${root}/places/workshop`); }}>
        <Stack gap="md">
          <Card>
            <CardContent>
              <Stack gap="md">
                <Field label="Name"><Input defaultValue={id ? existing?.name ?? "" : ""} placeholder={kind === "room" ? "e.g. Workshop, Garage" : kind === "rack" ? "e.g. Main parts rack" : "e.g. Shelf 1, Row 2"} /></Field>
                {kind !== "room" && kind !== "rack" ? (
                  <>
                    <Field label="Kind">
                      <Select
                        value={kind}
                        onValueChange={(next) => setKind(next as PlaceKind)}
                        options={PLACE_KINDS.map((k) => ({ value: k.id, label: k.label, icon: <k.icon /> }))}
                      />
                    </Field>
                    <Field label="Inside" hint="Moving is cycle-safe">
                      <Select
                        defaultValue={parentId}
                        options={[{ value: "", label: "Top level" }, ...places.filter((p) => p.id !== id).map((p) => ({ value: p.id, label: pathOf(p.id).map((x) => x.name).join(" › ") }))]}
                      />
                    </Field>
                    <Field label="Description"><Textarea defaultValue={id ? existing?.description ?? "" : ""} rows={2} /></Field>
                    <label className="typ-body flex items-center justify-between"><span>Generate a label</span><Switch defaultChecked={!id} /></label>
                    <Field label="Printed label"><Input defaultValue={existing?.code ?? ""} /></Field>
                  </>
                ) : null}
              </Stack>
            </CardContent>
          </Card>

          {kind === "rack" ? (
            <RackBuilder
              title="Rack layout"
              idPrefix={rackSpec.idPrefix ?? "RK"}
              defaultValue={rackSpec}
              saveLabel={id ? "Save rack" : "Create rack"}
              onChange={({ spec }) => setRackSpec(spec)}
              onSave={({ spec }) => {
                setRackSpec(spec);
                go(id ? `${root}/places/${id}` : `${root}/places/rack-a`);
              }}
            />
          ) : null}

          <Stack direction="row" wrap>
            <Button type="submit">{id ? "Save place" : kind === "rack" ? "Create rack" : `Create ${kindMeta(kind).label.toLowerCase()}`}</Button>
            {!id && kind !== "rack" ? <Button type="button" variant="outline">Save & add another</Button> : null}
            <Button type="button" variant="ghost" onClick={() => go(id ? `${root}/places/${id}` : `${root}/places`)}>Cancel</Button>
            {id ? <Button type="button" variant="danger" onClick={() => go(`${root}/places/${id}?dialog=delete`)}><Trash2 /> Delete</Button> : null}
          </Stack>
        </Stack>
      </form>
    </States>
  );
}
