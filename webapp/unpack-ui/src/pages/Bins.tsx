import { useEffect, useId, useMemo, useState } from "react";
import { messageOf, useToasts } from "@twodb/app-kit";
import {
  Badge, Button, Card, Checkbox, Drawer, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator,
  DropdownMenuTrigger, EmptyState, Field, IconButton, Input, Select, Textarea, Tile,
} from "@twodb/blocks";
import {
  ArrowDownToLine, ArrowLeft, ArrowUpFromLine, Briefcase, MoreVertical, Package, Pencil, Plus, Trash2,
} from "lucide-react";
import { useUnpack } from "../context.tsx";
import { blankBin } from "../data.ts";
import { decimalText, formatQty, millstock, parseDecimalMilli, pathLabel } from "../domain.ts";
import { Confirm, Link, NotFound } from "../common.tsx";
import type { BinItemRow, BinRow, ItemId, ItemRow } from "../types.ts";

export function BinDrawer({
  open,
  onOpenChange,
  bin,
  onSaved,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  bin?: BinRow;
  onSaved?: (saved: BinRow) => void;
}) {
  const { saveBin, me } = useUnpack();
  const { toast } = useToasts();
  const formId = useId();
  const [name, setName] = useState(bin?.name ?? "");
  const [description, setDescription] = useState(bin?.description ?? "");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    setName(bin?.name ?? "");
    setDescription(bin?.description ?? "");
  }, [open, bin?.id, bin?.name, bin?.description]);

  const submit = async () => {
    setSaving(true);
    try {
      const base = bin ? structuredClone(bin) : { ...blankBin(), created_by: me.user };
      base.name = name;
      base.description = description;
      const saved = await saveBin(base);
      toast(bin ? "Bin updated" : "Bin created");
      onOpenChange(false);
      onSaved?.(saved);
    } catch (e) {
      toast(messageOf(e), { tone: "error" });
    } finally {
      setSaving(false);
    }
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
          <Button type="submit" form={formId} loading={saving}>{bin ? "Save changes" : "Create bin"}</Button>
        </div>
      }
    >
      <form id={formId} className="space-y-4 pb-1" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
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

export function BinsSection() {
  const { rows, go } = useUnpack();
  const [creating, setCreating] = useState(false);
  const bins = useMemo(() => [...(rows?.bins ?? [])].sort((a, b) => b.edited_at - a.edited_at || a.name.localeCompare(b.name)), [rows?.bins]);
  const binItems = rows?.bin_items ?? [];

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
          <div className="flex items-center justify-between gap-3">
            <div className="flex min-w-0 items-center gap-3">
              <Tile name="Bins" icon={<Briefcase />} tone="info" className="rounded-sm" />
              <div className="min-w-0">
                <div className="typ-body-bold">No bins yet</div>
                <div className="typ-caption">Group items into reusable kits to take out and put back together.</div>
              </div>
            </div>
          </div>
        </Card>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2">
          {bins.map((bin) => {
            const entries = binItems.filter((e) => e.bin_id === bin.id);
            const outCount = entries.filter((e) => e.checked_out).length;
            return (
              <Card key={bin.id} data-slot="bin-card" className="rounded-[6px] border-0 p-3 sm:p-4">
                <Link to={`/bins/${bin.id}`} className="flex items-center gap-3 hover:opacity-75">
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
                </Link>
              </Card>
            );
          })}
        </div>
      )}
      <BinDrawer
        open={creating}
        onOpenChange={setCreating}
        onSaved={(saved) => go(`/bins/${saved.id}`)}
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
  binId: BinRow["id"];
  items: ItemRow[];
  existingIds: Set<string>;
  editing?: { entry: BinItemRow; item: ItemRow };
}) {
  const { rows, data, refresh } = useUnpack();
  const { toast } = useToasts();
  const formId = useId();
  const availableItems = useMemo(
    () => items.filter((item) => !existingIds.has(item.id)).sort((a, b) => a.name.localeCompare(b.name)),
    [items, existingIds],
  );
  const [itemId, setItemId] = useState<string>(editing?.item.id ?? availableItems[0]?.id ?? "");
  const [qtyText, setQtyText] = useState<string>(editing ? decimalText(editing.entry.quantity_milli) : "1");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    if (editing) {
      setItemId(editing.item.id);
      setQtyText(decimalText(editing.entry.quantity_milli));
    } else {
      setItemId(availableItems[0]?.id ?? "");
      setQtyText("1");
    }
  }, [open, editing?.item.id, editing?.entry.quantity_milli, availableItems]);

  const selectedItem = editing?.item ?? items.find((i) => i.id === itemId);

  const submit = async () => {
    if (!selectedItem) return;
    setSaving(true);
    try {
      const milli = parseDecimalMilli(qtyText || "0");
      if (milli <= 0) throw new Error("Quantity must be greater than zero.");
      await data.saveBinItem(binId, selectedItem.id, milli);
      await refresh();
      toast(editing ? "Bin quantity updated" : `Added ${selectedItem.name}`);
      onOpenChange(false);
    } catch (e) {
      toast(messageOf(e), { tone: "error" });
    } finally {
      setSaving(false);
    }
  };

  return (
    <Drawer
      open={open}
      onOpenChange={onOpenChange}
      side="right"
      floating
      mobileSheet
      autoFocus={false}
      title={editing ? `Edit quantity` : "Add item to bin"}
      footer={
        <div className="flex justify-end gap-2 border-t border-outline pt-3">
          <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button type="submit" form={formId} loading={saving} disabled={!selectedItem}>
            {editing ? "Save" : "Add to bin"}
          </Button>
        </div>
      }
    >
      {!editing && !availableItems.length ? (
        <EmptyState
          icon={<Package />}
          title="No more items to add"
          description="Every item in your inventory is already in this bin, or your inventory is empty."
        />
      ) : (
        <form id={formId} className="space-y-4 pb-1" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
          {editing ? (
            <div>
              <div className="typ-body-bold">{editing.item.name}</div>
              <div className="typ-caption mt-0.5">
                {pathLabel(editing.item.location_id, rows?.locations ?? [])} · {formatQty(millstock(editing.item))} {editing.item.unit} in stock
              </div>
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
                  label: `${item.name} (${formatQty(millstock(item))} ${item.unit})`,
                }))}
              />
            </Field>
          )}
          {selectedItem ? (
            <Field
              label={`Quantity (${selectedItem.unit})`}
              hint={`In stock: ${formatQty(millstock(selectedItem))} ${selectedItem.unit} · ${pathLabel(selectedItem.location_id, rows?.locations ?? [])}`}
            >
              <Input
                required
                numeric
                inputMode="decimal"
                value={qtyText}
                onChange={(e) => setQtyText(e.target.value)}
                placeholder="1"
              />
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
  bin: BinRow;
  entries: { entry: BinItemRow; item: ItemRow }[];
}) {
  const { rows, data, refresh } = useUnpack();
  const { toast } = useToasts();
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);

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

  const submit = async () => {
    if (!selected.size) return;
    setBusy(true);
    try {
      const ids = entries.filter((e) => selected.has(e.item.id)).map((e) => e.item.id as ItemId);
      await data.putBackBin(bin.id, ids);
      await refresh();
      toast(`Put back ${ids.length} ${ids.length === 1 ? "item" : "items"} to original places`);
      onOpenChange(false);
    } catch (e) {
      toast(messageOf(e), { tone: "error" });
    } finally {
      setBusy(false);
    }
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
          <Button loading={busy} disabled={!selected.size} onClick={() => void submit()}>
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
          {entries.map(({ entry, item }) => {
            const checked = selected.has(item.id);
            const origin = pathLabel(entry.origin_location_id, rows?.locations ?? []);
            return (
              <label key={item.id} className="typ-body flex cursor-pointer items-start gap-3 p-3 hover:bg-elevation-2/60">
                <Checkbox
                  className="mt-0.5"
                  checked={checked}
                  onCheckedChange={() => toggle(item.id)}
                  aria-label={`Put back ${item.name}`}
                />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="typ-body-bold truncate">{item.name}</span>
                    <span className="typ-caption shrink-0 tabular-nums">{formatQty(entry.checked_out_milli)} {item.unit}</span>
                  </div>
                  <div className="typ-caption mt-0.5 truncate">Returns to {origin}</div>
                </div>
              </label>
            );
          })}
        </div>
      </div>
    </Drawer>
  );
}

export function BinPage({ id }: { id: string }) {
  const { rows, query, go, data, refresh } = useUnpack();
  const { toast } = useToasts();
  const bin = rows?.bins.find((b) => b.id === id);
  const [editingBin, setEditingBin] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [editingEntry, setEditingEntry] = useState<{ entry: BinItemRow; item: ItemRow } | undefined>(undefined);
  const [putBackOpen, setPutBackOpen] = useState(false);
  const [takingOut, setTakingOut] = useState(false);
  const [deleting, setDeleting] = useState(false);

  if (rows && !bin) return <NotFound kind="Bin" back="/" />;
  if (!bin) return null;

  const items = rows?.items ?? [];
  const locations = rows?.locations ?? [];
  const addOpen = query.get("add") === "item";
  const closeAdd = () => {
    const next = new URLSearchParams(query);
    next.delete("add");
    go(`/bins/${encodeURIComponent(bin.id)}${next.size ? `?${next}` : ""}`, true);
  };

  const entries = (rows?.bin_items ?? [])
    .filter((e) => e.bin_id === bin.id)
    .map((entry) => ({ entry, item: items.find((i) => i.id === entry.item_id) }))
    .filter((x): x is { entry: BinItemRow; item: ItemRow } => Boolean(x.item))
    .sort((a, b) => Number(b.entry.checked_out) - Number(a.entry.checked_out) || a.item.name.localeCompare(b.item.name));

  const outEntries = entries.filter((e) => e.entry.checked_out);
  const readyEntries = entries.filter((e) => !e.entry.checked_out);
  const existingIds = new Set(entries.map((e) => e.item.id));

  const takeOutAll = async () => {
    setTakingOut(true);
    try {
      const moved = await data.takeOutBin(bin.id, []);
      await refresh();
      toast(`Took out ${moved.length} ${moved.length === 1 ? "item" : "items"}`);
    } catch (e) {
      toast(messageOf(e), { tone: "error" });
    } finally {
      setTakingOut(false);
    }
  };

  const removeEntry = async (item: ItemRow) => {
    try {
      await data.removeBinItem(bin.id, item.id);
      await refresh();
      toast(`Removed ${item.name} from bin`);
    } catch (e) {
      toast(messageOf(e), { tone: "error" });
    }
  };

  const deleteBinNow = async () => {
    setDeleting(true);
    try {
      await data.deleteBin(bin.id);
      await refresh();
      toast("Bin deleted");
      go("/");
    } catch (e) {
      toast(messageOf(e), { tone: "error" });
    } finally {
      setDeleting(false);
      setConfirmDelete(false);
    }
  };

  return (
    <div className="mx-auto w-full max-w-4xl p-4 md:p-6">
      <div className="mb-5 flex items-center gap-3">
        <IconButton label="Back" size="sm" onClick={() => go("/")}><ArrowLeft /></IconButton>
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
          <Button
            loading={takingOut}
            disabled={!readyEntries.length}
            onClick={() => void takeOutAll()}
          >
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
          <IconButton size="sm" label="Add item to bin" onClick={() => go(`/bins/${encodeURIComponent(bin.id)}?add=item`)}>
            <Plus />
          </IconButton>
        </div>
        {!entries.length ? (
          <EmptyState
            icon={<Package />}
            title="This bin is empty"
            description="Add items to this bin so you can take them out and put them back together."
            action={<Button onClick={() => go(`/bins/${encodeURIComponent(bin.id)}?add=item`)}><Plus /> Add item</Button>}
          />
        ) : (
          <Card data-slot="bin-items-list" className="divide-y divide-outline">
            {entries.map(({ entry, item }) => {
              const origin = pathLabel(entry.origin_location_id, locations);
              const current = pathLabel(item.location_id, locations);
              return (
                <div key={item.id} data-slot="bin-item-row" className="flex items-center gap-3 p-3 sm:px-4">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <Link to={`/items/${item.id}`} className="typ-body-bold truncate hover:underline">{item.name}</Link>
                      <Badge size="xs" tone={entry.checked_out ? "warning" : "neutral"}>
                        {entry.checked_out ? "Taken out" : "Ready"}
                      </Badge>
                    </div>
                    <div className="typ-caption mt-0.5 truncate">
                      {entry.checked_out
                        ? `${formatQty(entry.checked_out_milli)} ${item.unit} out · returns to ${origin}`
                        : `${formatQty(entry.quantity_milli)} ${item.unit} · ${current} (${formatQty(millstock(item))} in stock)`}
                    </div>
                  </div>
                  {!entry.checked_out ? (
                    <div className="flex shrink-0 items-center gap-1">
                      <IconButton
                        size="sm"
                        label={`Edit quantity for ${item.name}`}
                        onClick={() => setEditingEntry({ entry, item })}
                      >
                        <Pencil />
                      </IconButton>
                      <IconButton
                        size="sm"
                        label={`Remove ${item.name} from bin`}
                        onClick={() => void removeEntry(item)}
                      >
                        <Trash2 />
                      </IconButton>
                    </div>
                  ) : null}
                </div>
              );
            })}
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
        items={items}
        existingIds={existingIds}
        editing={editingEntry}
      />
      <PutBackDrawer open={putBackOpen} onOpenChange={setPutBackOpen} bin={bin} entries={outEntries} />
      {confirmDelete ? (
        <Confirm
          danger
          title={`Delete ${bin.name}?`}
          text={outEntries.length > 0 ? "Put back all taken-out items before deleting this bin." : "This removes the bin. Your inventory items are untouched."}
          submit="Delete bin"
          busy={deleting}
          onConfirm={() => void deleteBinNow()}
          close={() => setConfirmDelete(false)}
        />
      ) : null}
    </div>
  );
}
