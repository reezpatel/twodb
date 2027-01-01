import { useEffect, useId, useMemo, useState, useSyncExternalStore } from "react";
import {
  Badge, Button, Card, Checkbox, Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
  Drawer, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger,
  EmptyState, Field, IconButton, Input, Select, Textarea, Tile,
} from "../../src";
import {
  ArrowDownToLine, ArrowLeft, ArrowUpFromLine, Briefcase, MoreVertical, Package, Pencil, Plus, Trash2,
} from "lucide-react";
import { binItems as initialBinItems, bins as initialBins, items as initialItems, pathOf } from "./mock";
import { qty, States } from "./show";
import { useToast } from "../parts/toasts";
import type { Bin, BinItem, Item, ScreenProps } from "./types";
import { root } from "./Shell";

interface BinState {
  bins: Bin[];
  binItems: BinItem[];
  items: Item[];
}

let state: BinState = {
  bins: initialBins.map((b) => ({ ...b })),
  binItems: initialBinItems.map((e) => ({ ...e })),
  items: initialItems.map((i) => ({ ...i })),
};
const listeners = new Set<() => void>();
const notify = () => { for (const fn of listeners) fn(); };
const subscribe = (fn: () => void) => { listeners.add(fn); return () => { listeners.delete(fn); }; };
const useBinStore = () => useSyncExternalStore(subscribe, () => state);

export function binTitle(id: string): string | undefined {
  return state.bins.find((b) => b.id === id)?.name;
}

function placeLabel(placeId: string | null): string {
  return pathOf(placeId).map((p) => p.name).join(" › ") || "Unplaced";
}

function BinDrawer({
  open,
  onOpenChange,
  bin,
  onSaved,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  bin?: Bin;
  onSaved?: (saved: Bin) => void;
}) {
  const toast = useToast();
  const formId = useId();
  const [name, setName] = useState(bin?.name ?? "");
  const [description, setDescription] = useState(bin?.description ?? "");

  useEffect(() => {
    if (!open) return;
    setName(bin?.name ?? "");
    setDescription(bin?.description ?? "");
  }, [open, bin?.id, bin?.name, bin?.description]);

  const submit = () => {
    const clean = name.trim();
    if (!clean) return;
    const saved: Bin = bin
      ? { ...bin, name: clean, description: description.trim() }
      : { id: `bin-${Date.now()}`, name: clean, description: description.trim() };
    state = {
      ...state,
      bins: bin ? state.bins.map((b) => (b.id === bin.id ? saved : b)) : [saved, ...state.bins],
    };
    notify();
    toast(bin ? "Bin updated" : "Bin created", "success");
    onOpenChange(false);
    onSaved?.(saved);
  };

  return (
    <Drawer
      open={open}
      onOpenChange={onOpenChange}
      side="right"
      floating
      mobileSheet
      autoFocus={false}
      title={bin ? `Edit ${bin.name}` : "Create bin"}
      footer={
        <div className="flex justify-end gap-2 border-t border-outline pt-3">
          <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button type="submit" form={formId}>{bin ? "Save changes" : "Create bin"}</Button>
        </div>
      }
    >
      <form id={formId} className="space-y-4 pb-1" onSubmit={(e) => { e.preventDefault(); submit(); }}>
        <Field label="Name">
          <Input required value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Field repair kit" />
        </Field>
        <Field label="Description" hint="Optional note about what this kit is for.">
          <Textarea rows={3} value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Tools and spares for on-site work…" />
        </Field>
      </form>
    </Drawer>
  );
}

export function BinsSection({ go }: { go: ScreenProps["go"] }) {
  const { bins, binItems } = useBinStore();
  const [creating, setCreating] = useState(false);

  return (
    <section data-slot="dashboard-bins">
      <div className="mb-3 flex items-center justify-between gap-2">
        <h2 className="typ-base-strong">Bins</h2>
        <Button size="sm" variant="outline" onClick={() => setCreating(true)}>
          <Plus /> Create bin
        </Button>
      </div>
      {!bins.length ? (
        <Card className="p-4">
          <div className="flex items-center gap-3">
            <Tile name="Bins" icon={<Briefcase />} tone="info" className="rounded-sm" />
            <div className="min-w-0">
              <div className="typ-body-bold">No bins yet</div>
              <div className="typ-caption">Group items into reusable kits to take out and put back together.</div>
            </div>
          </div>
        </Card>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2">
          {bins.map((bin) => {
            const entries = binItems.filter((e) => e.binId === bin.id);
            const outCount = entries.filter((e) => e.checkedOut).length;
            return (
              <Card key={bin.id} data-slot="bin-card" className="rounded-[6px] border-0 p-3 sm:p-4">
                <button
                  type="button"
                  onClick={() => go(`${root}/bins/${bin.id}`)}
                  className="flex w-full items-center gap-3 text-left hover:opacity-75"
                >
                  <Tile name={bin.name} icon={<Briefcase />} tone={outCount > 0 ? "warning" : "info"} className="rounded-sm" />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span className="typ-body-bold truncate">{bin.name}</span>
                      {outCount > 0 ? <Badge size="xs" tone="warning">{outCount} out</Badge> : null}
                    </div>
                    <div className="typ-caption mt-0.5 truncate">
                      {entries.length} {entries.length === 1 ? "item" : "items"}
                      {bin.description ? ` · ${bin.description}` : ""}
                    </div>
                  </div>
                </button>
              </Card>
            );
          })}
        </div>
      )}
      <BinDrawer
        open={creating}
        onOpenChange={setCreating}
        onSaved={(saved) => go(`${root}/bins/${saved.id}`)}
      />
    </section>
  );
}

function BinItemDrawer({
  open,
  onOpenChange,
  binId,
  items,
  existingIds,
  editing,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  binId: string;
  items: Item[];
  existingIds: Set<string>;
  editing?: { entry: BinItem; item: Item };
}) {
  const toast = useToast();
  const formId = useId();
  const availableItems = useMemo(
    () => items.filter((item) => !existingIds.has(item.id)).sort((a, b) => a.name.localeCompare(b.name)),
    [items, existingIds],
  );
  const [itemId, setItemId] = useState(editing?.item.id ?? availableItems[0]?.id ?? "");
  const [qtyText, setQtyText] = useState(editing ? String(editing.entry.quantity) : "1");

  useEffect(() => {
    if (!open) return;
    if (editing) {
      setItemId(editing.item.id);
      setQtyText(String(editing.entry.quantity));
    } else {
      setItemId(availableItems[0]?.id ?? "");
      setQtyText("1");
    }
  }, [open, editing?.item.id, editing?.entry.quantity, availableItems]);

  const selectedItem = editing?.item ?? items.find((i) => i.id === itemId);

  const submit = () => {
    if (!selectedItem) return;
    const n = Number(qtyText);
    if (!Number.isFinite(n) || n <= 0) {
      toast("Quantity must be greater than zero.", "error");
      return;
    }
    const nextEntry: BinItem = {
      binId,
      itemId: selectedItem.id,
      quantity: n,
      checkedOut: false,
      checkedOutQty: 0,
      originPlace: null,
    };
    const exists = state.binItems.some((e) => e.binId === binId && e.itemId === selectedItem.id);
    state = {
      ...state,
      binItems: exists
        ? state.binItems.map((e) => (e.binId === binId && e.itemId === selectedItem.id ? nextEntry : e))
        : [...state.binItems, nextEntry],
    };
    notify();
    toast(editing ? "Bin quantity updated" : `Added ${selectedItem.name}`, "success");
    onOpenChange(false);
  };

  return (
    <Drawer
      open={open}
      onOpenChange={onOpenChange}
      side="right"
      floating
      mobileSheet
      autoFocus={false}
      title={editing ? "Edit quantity" : "Add item to bin"}
      footer={
        <div className="flex justify-end gap-2 border-t border-outline pt-3">
          <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button type="submit" form={formId} disabled={!selectedItem}>{editing ? "Save" : "Add to bin"}</Button>
        </div>
      }
    >
      {!editing && !availableItems.length ? (
        <EmptyState
          icon={<Package />}
          title="No more items to add"
          description="Every item in your inventory is already in this bin."
        />
      ) : (
        <form id={formId} className="space-y-4 pb-1" onSubmit={(e) => { e.preventDefault(); submit(); }}>
          {editing ? (
            <div>
              <div className="typ-body-bold">{editing.item.name}</div>
              <div className="typ-caption mt-0.5">{placeLabel(editing.item.place)} · {qty(editing.item.quantity)} {editing.item.unit} in stock</div>
            </div>
          ) : (
            <Field label="Item">
              <Select
                value={itemId}
                onValueChange={setItemId}
                searchable
                aria-label="Choose item"
                options={availableItems.map((item) => ({
                  value: item.id,
                  label: `${item.name} (${qty(item.quantity)} ${item.unit})`,
                }))}
              />
            </Field>
          )}
          {selectedItem ? (
            <Field
              label={`Quantity (${selectedItem.unit})`}
              hint={`In stock: ${qty(selectedItem.quantity)} ${selectedItem.unit} · ${placeLabel(selectedItem.place)}`}
            >
              <Input required numeric inputMode="decimal" value={qtyText} onChange={(e) => setQtyText(e.target.value)} placeholder="1" />
            </Field>
          ) : null}
        </form>
      )}
    </Drawer>
  );
}

function PutBackDrawer({
  open,
  onOpenChange,
  bin,
  entries,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  bin: Bin;
  entries: { entry: BinItem; item: Item }[];
}) {
  const toast = useToast();
  const [selected, setSelected] = useState<Set<string>>(new Set());

  useEffect(() => {
    if (open) setSelected(new Set(entries.map((e) => e.item.id)));
  }, [open, entries]);

  const toggle = (id: string) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };
  const allSelected = entries.length > 0 && entries.every((e) => selected.has(e.item.id));

  const submit = () => {
    if (!selected.size) return;
    const chosen = entries.filter((e) => selected.has(e.item.id));
    state = {
      ...state,
      items: state.items.map((item) => {
        const match = chosen.find((c) => c.item.id === item.id);
        if (!match) return item;
        return {
          ...item,
          quantity: Math.round((item.quantity + match.entry.checkedOutQty) * 1000) / 1000,
          place: match.entry.originPlace ?? item.place,
        };
      }),
      binItems: state.binItems.map((entry) => {
        if (entry.binId !== bin.id || !selected.has(entry.itemId)) return entry;
        return { ...entry, checkedOut: false, checkedOutQty: 0, originPlace: null };
      }),
    };
    notify();
    toast(`Put back ${chosen.length} ${chosen.length === 1 ? "item" : "items"} to original places`, "success");
    onOpenChange(false);
  };

  return (
    <Drawer
      open={open}
      onOpenChange={onOpenChange}
      side="right"
      floating
      mobileSheet
      autoFocus={false}
      title="Put items back"
      description="Selected items return to their original places with their stock restored."
      footer={
        <div className="flex justify-end gap-2 border-t border-outline pt-3">
          <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button disabled={!selected.size} onClick={submit}>
            <ArrowDownToLine /> Put back ({selected.size})
          </Button>
        </div>
      }
    >
      <div className="space-y-3 pb-1">
        <div className="flex items-center justify-between">
          <span className="typ-caption">{selected.size} of {entries.length} selected</span>
          <Button
            type="button"
            size="xs"
            variant="ghost"
            onClick={() => setSelected(allSelected ? new Set() : new Set(entries.map((e) => e.item.id)))}
          >
            {allSelected ? "Select none" : "Select all"}
          </Button>
        </div>
        <div data-slot="put-back-list" className="divide-y divide-outline overflow-hidden rounded-lg border border-outline bg-card">
          {entries.map(({ entry, item }) => (
            <label key={item.id} className="typ-body flex cursor-pointer items-start gap-3 p-3 hover:bg-elevation-2/60">
              <Checkbox
                className="mt-0.5"
                checked={selected.has(item.id)}
                onCheckedChange={() => toggle(item.id)}
                aria-label={`Put back ${item.name}`}
              />
              <div className="min-w-0 flex-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="typ-body-bold truncate">{item.name}</span>
                  <span className="typ-caption shrink-0 tabular-nums">{qty(entry.checkedOutQty)} {item.unit}</span>
                </div>
                <div className="typ-caption mt-0.5 truncate">Returns to {placeLabel(entry.originPlace)}</div>
              </div>
            </label>
          ))}
        </div>
      </div>
    </Drawer>
  );
}

export function BinPage({ state: screenState, query, go, id }: ScreenProps & { id: string }) {
  const store = useBinStore();
  const toast = useToast();
  const bin = store.bins.find((b) => b.id === id);
  const [editingBin, setEditingBin] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [editingEntry, setEditingEntry] = useState<{ entry: BinItem; item: Item } | undefined>(undefined);
  const [putBackOpen, setPutBackOpen] = useState(false);

  if (screenState === "not-found" || !bin) return <States state="not-found" area="Bin">{null}</States>;

  const addOpen = query.get("dialog") === "add-bin-item";
  const closeAdd = () => go(`${root}/bins/${bin.id}`);

  const entries = store.binItems
    .filter((e) => e.binId === bin.id)
    .map((entry) => ({ entry, item: store.items.find((i) => i.id === entry.itemId) }))
    .filter((x): x is { entry: BinItem; item: Item } => Boolean(x.item))
    .sort((a, b) => Number(b.entry.checkedOut) - Number(a.entry.checkedOut) || a.item.name.localeCompare(b.item.name));

  const outEntries = entries.filter((e) => e.entry.checkedOut);
  const readyEntries = entries.filter((e) => !e.entry.checkedOut);
  const existingIds = new Set(entries.map((e) => e.item.id));

  const takeOutAll = () => {
    if (!readyEntries.length) return;
    for (const { entry, item } of readyEntries) {
      if (item.quantity < entry.quantity) {
        toast(`Not enough stock for ${item.name}`, "error");
        return;
      }
    }
    const readyMap = new Map(readyEntries.map((r) => [r.item.id, r]));
    state = {
      ...state,
      items: state.items.map((item) => {
        const match = readyMap.get(item.id);
        if (!match) return item;
        const nextQty = Math.round((item.quantity - match.entry.quantity) * 1000) / 1000;
        return { ...item, quantity: nextQty, place: nextQty === 0 ? null : item.place };
      }),
      binItems: state.binItems.map((entry) => {
        const match = entry.binId === bin.id ? readyMap.get(entry.itemId) : undefined;
        if (!match) return entry;
        return { ...entry, checkedOut: true, checkedOutQty: entry.quantity, originPlace: match.item.place };
      }),
    };
    notify();
    toast(`Took out ${readyEntries.length} ${readyEntries.length === 1 ? "item" : "items"}`, "success");
  };

  const removeEntry = (item: Item) => {
    state = { ...state, binItems: state.binItems.filter((e) => !(e.binId === bin.id && e.itemId === item.id)) };
    notify();
    toast(`Removed ${item.name} from bin`);
  };

  const deleteBinNow = () => {
    if (outEntries.length > 0) {
      toast("Put back all taken-out items before deleting this bin.", "error");
      setConfirmDelete(false);
      return;
    }
    state = {
      ...state,
      bins: state.bins.filter((b) => b.id !== bin.id),
      binItems: state.binItems.filter((e) => e.binId !== bin.id),
    };
    notify();
    toast("Bin deleted");
    setConfirmDelete(false);
    go(root);
  };

  return (
    <States state={screenState} area="bin">
      <div className="mx-auto w-full max-w-4xl p-4 md:p-6">
        <div className="mb-5 flex items-center gap-3">
          <IconButton label="Back" size="sm" onClick={() => go(root)}><ArrowLeft /></IconButton>
          <div className="min-w-0 flex-1">
            <h1 className="typ-heading-3 truncate">{bin.name}</h1>
            <div className="typ-caption mt-0.5 truncate">
              {entries.length} {entries.length === 1 ? "item" : "items"}
              {outEntries.length > 0 ? ` · ${outEntries.length} taken out` : ""}
              {bin.description ? ` · ${bin.description}` : ""}
            </div>
          </div>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <IconButton label="Bin actions"><MoreVertical /></IconButton>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem onSelect={() => setEditingBin(true)}><Pencil /> Edit bin</DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem variant="destructive" onSelect={() => setConfirmDelete(true)}><Trash2 /> Delete bin</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>

        {entries.length > 0 ? (
          <div data-slot="bin-actions" className="mb-6 flex flex-wrap gap-2">
            <Button disabled={!readyEntries.length} onClick={takeOutAll}>
              <ArrowUpFromLine /> {outEntries.length > 0 && readyEntries.length > 0 ? `Take out remaining (${readyEntries.length})` : "Take out"}
            </Button>
            {outEntries.length > 0 ? (
              <Button variant="outline" onClick={() => setPutBackOpen(true)}>
                <ArrowDownToLine /> Put back ({outEntries.length})
              </Button>
            ) : null}
          </div>
        ) : null}

        <section>
          <div className="mb-3 flex items-center justify-between gap-2">
            <h2 className="typ-heading-6">Items</h2>
            <IconButton size="sm" label="Add item to bin" onClick={() => go(`${root}/bins/${bin.id}?dialog=add-bin-item`)}>
              <Plus />
            </IconButton>
          </div>
          {!entries.length ? (
            <EmptyState
              icon={<Package />}
              title="This bin is empty"
              description="Add items to this bin so you can take them out and put them back together."
              action={<Button onClick={() => go(`${root}/bins/${bin.id}?dialog=add-bin-item`)}><Plus /> Add item</Button>}
            />
          ) : (
            <Card data-slot="bin-items-list" className="divide-y divide-outline">
              {entries.map(({ entry, item }) => (
                <div key={item.id} data-slot="bin-item-row" className="flex items-center gap-3 p-3 sm:px-4">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <button type="button" onClick={() => go(`${root}/items/${item.id}`)} className="typ-body-bold truncate text-left hover:underline">
                        {item.name}
                      </button>
                      <Badge size="xs" tone={entry.checkedOut ? "warning" : "neutral"}>
                        {entry.checkedOut ? "Taken out" : "Ready"}
                      </Badge>
                    </div>
                    <div className="typ-caption mt-0.5 truncate">
                      {entry.checkedOut
                        ? `${qty(entry.checkedOutQty)} ${item.unit} out · returns to ${placeLabel(entry.originPlace)}`
                        : `${qty(entry.quantity)} ${item.unit} · ${placeLabel(item.place)} (${qty(item.quantity)} in stock)`}
                    </div>
                  </div>
                  {!entry.checkedOut ? (
                    <div className="flex shrink-0 items-center gap-1">
                      <IconButton size="sm" label={`Edit quantity for ${item.name}`} onClick={() => setEditingEntry({ entry, item })}>
                        <Pencil />
                      </IconButton>
                      <IconButton size="sm" label={`Remove ${item.name} from bin`} onClick={() => removeEntry(item)}>
                        <Trash2 />
                      </IconButton>
                    </div>
                  ) : null}
                </div>
              ))}
            </Card>
          )}
        </section>

        <BinDrawer open={editingBin} onOpenChange={setEditingBin} bin={bin} />
        <BinItemDrawer
          open={addOpen || Boolean(editingEntry)}
          onOpenChange={(next) => {
            if (!next) {
              if (addOpen) closeAdd();
              setEditingEntry(undefined);
            }
          }}
          binId={bin.id}
          items={store.items}
          existingIds={existingIds}
          editing={editingEntry}
        />
        <PutBackDrawer open={putBackOpen} onOpenChange={setPutBackOpen} bin={bin} entries={outEntries} />
        <Dialog open={confirmDelete} onOpenChange={setConfirmDelete}>
          <DialogContent size="sm">
            <DialogHeader>
              <DialogTitle>Delete {bin.name}?</DialogTitle>
              <DialogDescription>
                {outEntries.length > 0 ? "Put back all taken-out items before deleting this bin." : "This removes the bin. Your inventory items are untouched."}
              </DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <Button variant="outline" onClick={() => setConfirmDelete(false)}>Cancel</Button>
              <Button variant="danger" onClick={deleteBinNow}>Delete bin</Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </div>
    </States>
  );
}
