import { messageOf, newId, useToasts } from "@twodb/app-kit";
import { Alert, Button, Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, Field, FormDialog, Grid, Input, Select, Textarea } from "@twodb/blocks";
import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router";
import { checkItemFields, CODE_LIMIT, DESCRIPTION_LIMIT, NOTE_LIMIT, UNIT_LIMIT } from "../data.ts";
import { buildLocationTree, flattenTree } from "../domain.ts";
import { useLocations, useRefresh } from "../hooks.ts";
import { useUnpack } from "../context.tsx";
import type { ItemFields, ItemId, ItemRow, LocationRow } from "../types.ts";

export const EMPTY_ITEM: ItemFields = { name: "", description: "", quantity: 1, unit: "piece", location_id: null, code: null, note: "" };

export function LocationPicker({ value, locations, onChange, exclude = [], includeUnlocated = true, label = "Location" }: { value: string; locations: LocationRow[]; onChange: (value: string) => void; exclude?: string[]; includeUnlocated?: boolean; label?: string }) {
  const tree = flattenTree(buildLocationTree(locations.filter((l) => !l.archived && !exclude.includes(l.id))));
  return (
    <Field label={label}>
      <Select
        value={value}
        onValueChange={onChange}
        searchable={tree.length > 8}
        options={[
          ...(includeUnlocated ? [{ value: "", label: "No location · Unlocated" }] : []),
          ...tree.map(({ location, depth }) => ({ value: location.id as string, label: `${"— ".repeat(Math.min(depth, 8))}${location.name}`, text: location.name, description: location.kind })),
        ]}
        placeholder="Choose a location"
      />
    </Field>
  );
}

export function ItemForm({ item, initialCode, onSaved, onCancel }: { item?: ItemRow; initialCode?: string; onSaved: (id: ItemId) => void; onCancel: () => void }) {
  const { data, me } = useUnpack();
  const locations = useLocations(false);
  const refresh = useRefresh();
  const { toast } = useToasts();
  const originalQuantity = useRef(item?.quantity ?? 1);
  const [fields, setFields] = useState<ItemFields>(() => item ? { name: item.name, description: item.description, quantity: item.quantity, unit: item.unit, location_id: item.location_id, code: item.code, note: item.note } : { ...EMPTY_ITEM, code: initialCode || null });
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [cancelOpen, setCancelOpen] = useState(false);
  const [showOptional, setShowOptional] = useState(!!item || !!initialCode);
  const name = useRef<HTMLInputElement>(null);
  const set = <K extends keyof ItemFields>(key: K, value: ItemFields[K]) => {
    setFields((old) => ({ ...old, [key]: value }));
    setError("");
  };
  const dirty = item ? fields.name !== item.name || fields.description !== item.description || fields.quantity !== originalQuantity.current || fields.unit !== item.unit || fields.location_id !== item.location_id || fields.code !== item.code || fields.note !== item.note : Object.entries(fields).some(([key, value]) => value !== EMPTY_ITEM[key as keyof ItemFields]);

  useEffect(() => {
    if (!dirty) return;
    const before = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", before);
    return () => window.removeEventListener("beforeunload", before);
  }, [dirty]);

  const save = async () => {
    setError("");
    let checked: ItemFields;
    try {
      checked = checkItemFields(fields);
    } catch (cause) {
      setError(messageOf(cause));
      return;
    }
    setBusy(true);
    try {
      if (item) {
        const latest = await data.item(item.id);
        if (!latest) throw new Error("This item is no longer available. Refresh before saving.");
        // Reconcile only fields this editor changed against the latest row. A background
        // edit elsewhere must not be overwritten by stale form defaults.
        const base: ItemFields = { name: item.name, description: item.description, quantity: originalQuantity.current, unit: item.unit, location_id: item.location_id, code: item.code, note: item.note };
        const changed: Partial<Record<"name" | "description" | "unit" | "location_id" | "code" | "note", string | ItemFields["location_id"]>> = {};
        for (const key of ["name", "description", "unit", "location_id", "code", "note"] as const) if (checked[key] !== base[key]) changed[key] = checked[key];
        const next = { name: latest.name, description: latest.description, unit: latest.unit, location_id: latest.location_id, code: latest.code, note: latest.note, ...changed } as { name: string; description: string; unit: string; location_id: ItemFields["location_id"]; code: string | null; note: string };
        await data.updateItem(latest, next);
        const afterFields = { ...latest, ...next };
        const delta = checked.quantity - originalQuantity.current;
        if (delta) {
          try {
            await data.adjustQuantity(afterFields, delta);
          } catch (cause) {
            // Ordinary fields were accepted. Make a retry delta-only and truthful.
            Object.assign(item, afterFields);
            originalQuantity.current = afterFields.quantity;
            setFields((old) => ({ ...old, name: afterFields.name, description: afterFields.description, unit: afterFields.unit, location_id: afterFields.location_id, code: afterFields.code, note: afterFields.note }));
            await refresh();
            throw new Error(`Item details were saved, but the quantity adjustment was not: ${messageOf(cause)}`);
          }
        }
        originalQuantity.current = latest.quantity + delta;
        await refresh();
        toast("Item saved");
        onSaved(item.id);
      } else {
        const id = newId<"ItemRow">();
        await data.createItem(id, checked, me.user);
        await refresh();
        toast("Item added");
        onSaved(id);
      }
    } catch (cause) {
      // No success/navigation until every online write has been accepted.
      setError(`${messageOf(cause)} Your changes are still here; check the connection and try again.`);
    } finally {
      setBusy(false);
    }
  };

  const close = () => dirty ? setCancelOpen(true) : onCancel();
  const quantity = (() => {
    try {
      return Number(fields.quantity);
    } catch {
      return 0;
    }
  })();

  return (
    <>
      <form className="grid gap-5" onSubmit={(e) => { e.preventDefault(); void save(); }}>
        {error ? <Alert tone="danger" title="Not saved" action={{ label: "Try again", onClick: () => void save() }}>{error}</Alert> : null}
        <div className="grid gap-1.5">
          <label htmlFor="item-name" className="text-sm font-medium text-ink">What is it?</label>
          <Input ref={name} id="item-name" value={fields.name} onChange={(e) => set("name", e.target.value)} placeholder="e.g. AA batteries" maxLength={200} autoFocus required size="heading" appearance="bare" />
          <p className="text-xs text-ink-muted">Only a name is required. Add details whenever they’re useful.</p>
        </div>
        {!showOptional ? <Button type="button" variant="dashed" width="full" onClick={() => setShowOptional(true)}>Add quantity, location, code or notes</Button> : (
          <>
            <Grid columns={2} gap="md" className="grid-cols-1 sm:grid-cols-2">
              <Field label="Quantity" hint="An exact correction is saved as an additive adjustment.">
                <Input type="number" min={0} max={Number.MAX_SAFE_INTEGER} step={1} inputMode="numeric" value={fields.quantity} onChange={(e) => set("quantity", e.target.valueAsNumber)} required />
              </Field>
              <Field label="Unit">
                <Input value={fields.unit} onChange={(e) => set("unit", e.target.value)} maxLength={UNIT_LIMIT} placeholder="piece, pair, roll, pack…" required />
              </Field>
            </Grid>
            <LocationPicker value={fields.location_id ?? ""} locations={locations.data ?? []} onChange={(value) => set("location_id", (value || null) as ItemFields["location_id"])} />
            <Field label="Description" hint="What the item is, what it looks like, or what it is for.">
              <Textarea value={fields.description} onChange={(e) => set("description", e.target.value)} maxLength={DESCRIPTION_LIMIT} height="sm" placeholder="Optional description" />
            </Field>
            <Field label="Notes" hint="Practical reminders, kept separately from the description.">
              <Textarea value={fields.note} onChange={(e) => set("note", e.target.value)} maxLength={NOTE_LIMIT} height="sm" placeholder="Optional notes" />
            </Field>
            <Field label="Barcode or QR contents" hint="Stored and shown as inert text. URL-shaped codes are never opened.">
              <Input value={fields.code ?? ""} onChange={(e) => set("code", e.target.value || null)} maxLength={CODE_LIMIT} font="mono" placeholder="Type or paste a code" autoCapitalize="off" spellCheck={false} />
            </Field>
          </>
        )}
        {item?.archived ? <Alert tone="neutral">This item is archived. Saving changes does not restore it.</Alert> : null}
        <div className="sticky bottom-0 -mx-1 flex flex-wrap justify-end gap-2 border-t border-outline bg-paper/95 px-1 py-3 backdrop-blur">
          <Button type="button" variant="ghost" disabled={busy} onClick={close}>Cancel</Button>
          <Button type="submit" loading={busy} disabled={!fields.name.trim() || !Number.isSafeInteger(quantity) || quantity < 0}>{item ? "Save changes" : "Add item"}</Button>
        </div>
      </form>
      {cancelOpen ? <FormDialog open title="Discard unsaved changes?" description="Only the changes in this editor will be discarded." submitLabel="Discard changes" submitVariant="danger" onOpenChange={setCancelOpen} onSubmit={() => { setCancelOpen(false); onCancel(); }}>
        <p className="text-sm text-ink-muted">This cannot be undone.</p>
      </FormDialog> : null}
    </>
  );
}

export function NewItemDialog({ initialCode, onClose }: { initialCode?: string; onClose: () => void }) {
  const navigate = useNavigate();
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent size="lg" scroll="body">
        <DialogHeader>
          <DialogTitle>Add to your inventory</DialogTitle>
          <DialogDescription>Start with a name. Everything else is optional.</DialogDescription>
        </DialogHeader>
        <ItemForm initialCode={initialCode} onCancel={onClose} onSaved={(id) => { onClose(); void navigate(`/items/${id}`); }} />
      </DialogContent>
    </Dialog>
  );
}
