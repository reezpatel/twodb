import { useEffect, useState } from "react";
import {
  Badge, Button, Card, CardContent, Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, Drawer,
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger,
  EmptyState, Field, Grid, IconButton, Input, PageHeader,
  RackBuilder, RackPreview, Row, Rows, Section, Select, Stack, Switch, Text, Textarea,
  createRackSpec, duplicateRackSpec, extractRackPartitions, type RackPartitionEntry, type RackSpec,
} from "../../src";
import { ArrowLeft, ArrowRight, Columns3, Copy, DoorOpen, LayoutGrid, MapPinOff, MoreVertical, MoveRight, Pencil, Plus, Printer, QrCode, Rows3, Server, Trash2, Waypoints } from "lucide-react";
import { items, pathOf, places } from "./mock";
import { ItemList } from "./Inventory";
import { CodeGraphic } from "./Items";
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

function RackCard({ rack, go }: { rack: Place; go: ScreenProps["go"] }) {
  return (
    <button
      type="button"
      data-slot="rack-row"
      onClick={() => go(`${root}/places/${rack.id}`)}
      className="flex w-full items-center gap-3 px-4 py-3 text-left transition-colors hover:bg-elevation-2/70"
    >
      {rack.rack ? (
        <div className="w-16 shrink-0 overflow-hidden rounded-md bg-paper p-1">
          <RackPreview spec={rack.rack} compact />
        </div>
      ) : null}
      <div className="min-w-0 flex-1">
        <span className="typ-body-bold block truncate">{rack.name}</span>
        <p className="typ-caption mt-0.5">
          {rack.total} {rack.total === 1 ? "item" : "items"}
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
  room?: Place;
  rack?: Place;
  duplicateFrom?: Place;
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
    if (rack) {
      setName(rack.name);
      setRackSpec(rack.rack ?? createRackSpec({ idPrefix: "RK" }));
    } else if (duplicateFrom) {
      const source = duplicateFrom.rack ?? createRackSpec({ idPrefix: "RK" });
      const nextPrefix = `${(source.idPrefix ?? "RK").slice(0, 3)}2`;
      setName(`${duplicateFrom.name} (copy)`);
      setRackSpec(duplicateRackSpec(source, nextPrefix));
    } else {
      setName("");
      setRackSpec(createRackSpec({ idPrefix: "RK" }));
    }
    setSession((n) => n + 1);
  }, [open, rack?.id, duplicateFrom?.id]);

  const submit = () => {
    toast(rack ? "Rack updated" : duplicateFrom ? "Rack duplicated" : name.trim() ? `Rack “${name.trim()}” created` : "Rack created");
    onOpenChange(false);
    onSaved?.();
  };

  const formId = rack ? `unpack-particle-edit-rack-form-${rack.id}` : duplicateFrom ? `unpack-particle-duplicate-rack-form-${duplicateFrom.id}` : "unpack-particle-add-rack-form";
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
          <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button type="submit" form={formId}>{submitLabel}</Button>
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
          key={`${rack?.id ?? duplicateFrom?.id ?? "new"}-${session}`}
          title={name.trim() || "Rack layout"}
          idPrefix={rackSpec.idPrefix ?? "RK"}
          defaultValue={rackSpec}
          saveLabel={submitLabel}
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
                <Card key={room.id} hatched className="flex flex-col overflow-hidden">
                  <button
                    type="button"
                    className="block w-full px-4 pt-4 pb-2 text-left transition-colors hover:bg-elevation-2/50"
                    onClick={() => go(`${root}/places/${room.id}`)}
                  >
                    <div className="flex flex-wrap items-center gap-2">
                      <DoorOpen className="size-4 shrink-0" style={{ color: room.color }} />
                      <span className="typ-heading-5 truncate">{room.name}</span>
                    </div>
                    <p className="typ-caption mt-1">
                      {racks.length} {racks.length === 1 ? "rack" : "racks"} · {room.total} {room.total === 1 ? "item" : "items"}
                    </p>
                  </button>

                  <div data-slot="room-racks-header" className="flex items-center justify-between gap-2 px-4 py-1.5">
                    <span className="typ-heading-6">Racks</span>
                    <IconButton size="sm" label={`Add rack to ${room.name}`} onClick={() => { setEditingRack(undefined); setRackTargetRoom(room); setDialog("add-rack"); }}><Plus /></IconButton>
                  </div>

                  <div className="flex flex-1 flex-col">
                    {racks.length ? (
                      <div className="flex flex-col">
                        {racks.map((rack) => <RackCard key={rack.id} rack={rack} go={go} />)}
                      </div>
                    ) : !other.length ? (
                      <div className="px-4 pt-1 pb-4">
                        <span className="typ-caption">No racks in this room yet.</span>
                      </div>
                    ) : null}

                    {other.length ? (
                      <div className="flex flex-col">
                        {other.map((child) => {
                          const Meta = kindMeta(child.kind);
                          return (
                            <button
                              key={child.id}
                              type="button"
                              onClick={() => go(`${root}/places/${child.id}`)}
                              className="flex w-full items-center gap-2 px-4 py-2.5 text-left transition-colors hover:bg-elevation-2/70"
                            >
                              <Meta.icon className="size-4 shrink-0" />
                              <div className="min-w-0 flex-1">
                                <span className="typ-body-bold">{child.name}</span>
                                <span className="ml-2 typ-caption">{Meta.label}{child.code ? ` · ${child.code}` : ""}</span>
                              </div>
                              <span className="typ-caption">{child.total} items</span>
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

          {topOther.length ? (
            <Section title="Unassigned places">
              <div className="grid gap-3 lg:grid-cols-2">
                {topOther.map((place) =>
                  place.kind === "rack" ? (
                    <Card key={place.id}>
                      <RackCard rack={place} go={go} />
                    </Card>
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
            <Card data-slot="room-racks-list" className="overflow-hidden">
              {racksInside.map((rack) => (
                <button
                  key={rack.id}
                  type="button"
                  onClick={() => go(`${root}/places/${rack.id}`)}
                  className="flex w-full items-center gap-3 border-b border-outline px-4 py-3 text-left last:border-0 hover:bg-stone"
                >
                  {rack.rack ? (
                    <div className="w-16 shrink-0 overflow-hidden rounded-md bg-paper p-1">
                      <RackPreview spec={rack.rack} compact />
                    </div>
                  ) : null}
                  <div className="min-w-0 flex-1">
                    <span className="typ-body-bold block truncate">{rack.name}</span>
                    <p className="typ-caption mt-0.5">
                      {rack.total} {rack.total === 1 ? "item" : "items"}
                    </p>
                  </div>
                </button>
              ))}
            </Card>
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
  const [qrTarget, setQrTarget] = useState<{ id: string; title: string; code: string; row?: Place } | null>(null);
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
              {rack.total} {rack.total === 1 ? "item" : "items"}
            </p>
          </div>
        </div>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <IconButton label="Rack actions"><MoreVertical /></IconButton>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem onSelect={() => setDialog("edit-rack")}><Pencil /> Edit layout</DropdownMenuItem>
            <DropdownMenuItem onSelect={() => setDialog("duplicate-rack")}><Copy /> Duplicate rack</DropdownMenuItem>
            <DropdownMenuItem onSelect={() => setDialog("scan-putaway")}><Waypoints /> Put away here</DropdownMenuItem>
            <DropdownMenuItem onSelect={() => setDialog("move-place")}><MoveRight /> Move rack</DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem variant="destructive" onSelect={() => setDialog("delete-place")}><Trash2 /> Delete rack</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>

      <Stack gap="lg">
        {rack.rack ? (
          <RackPreview
            spec={rack.rack}
            selectedPartId={selectedPart}
            onSelectPartition={(partId) => {
              setSelectedPart(partId);
              document.getElementById(`rack-part-${partId}`)?.scrollIntoView({ behavior: "smooth", block: "nearest" });
            }}
          />
        ) : null}

        <Section title={`Partitions (${specPartitions.length})`}>
          {specPartitions.length ? (
            <div data-slot="rack-partitions-list">
              <Rows>
                {specPartitions.map((entry) => {
                  const row = partitionRowFor(entry.id);
                  const customName = displayNameFor(entry.id);
                  const itemCount = row?.total ?? 0;
                  const qrCode = row?.code ?? entry.id;
                  return (
                    <Row
                      key={entry.id}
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
                      description={`${entry.code} · ${itemCount} ${itemCount === 1 ? "item" : "items"}`}
                      actions={
                        <div className="flex items-center gap-1">
                          <IconButton
                            size="sm"
                            label={`Edit display name for ${entry.id}`}
                            onClick={() => setEditingPart(entry)}
                          >
                            <Pencil />
                          </IconButton>
                          <IconButton
                            size="sm"
                            label={`Show QR code for ${entry.id}`}
                            onClick={() => setQrTarget({ id: entry.id, title: customName ?? entry.id, code: qrCode, row })}
                          >
                            <QrCode />
                          </IconButton>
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

      <Dialog open={Boolean(qrTarget)} onOpenChange={(open) => { if (!open) setQrTarget(null); }}>
        <DialogContent size="sm">
          <DialogHeader>
            <DialogTitle>{qrTarget?.title ?? "Partition QR"}</DialogTitle>
            <DialogDescription>Scan this QR to jump straight to this partition.</DialogDescription>
          </DialogHeader>
          {qrTarget ? (
            <div className="flex flex-col items-center gap-3 py-2">
              <div className="rounded-lg border border-outline bg-white p-3">
                <CodeGraphic value={qrTarget.code} className="size-44 text-black" />
              </div>
              <span className="typ-code">{qrTarget.code}</span>
            </div>
          ) : null}
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                if (!qrTarget) return;
                const target = qrTarget;
                setQrTarget(null);
                toast("Edit this partition to change its QR code.", "info", {
                  label: "Edit",
                  run: () => (target.row ? go(`${root}/places/${target.row.id}/edit`) : setDialog("edit-rack")),
                });
              }}
            >
              Change
            </Button>
            <Button
              type="button"
              onClick={() => {
                if (!qrTarget) return;
                const target = qrTarget;
                setQrTarget(null);
                go(`${root}/labels/print?places=${target.row ? target.row.id : rack.id}`);
              }}
            >
              <Printer /> Print
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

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
        rack={dialog === "edit-rack" ? rack : undefined}
        duplicateFrom={dialog === "duplicate-rack" ? rack : undefined}
        open={dialog === "edit-rack" || dialog === "duplicate-rack"}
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
