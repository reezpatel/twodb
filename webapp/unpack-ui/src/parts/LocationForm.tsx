import { messageOf, newId, useToasts } from "@twodb/app-kit";
import { Alert, Field, FormDialog, Input, Select, Textarea } from "@twodb/blocks";
import { useState } from "react";
import { checkLocationFields, LOCATION_NOTE_LIMIT } from "../data.ts";
import { canMoveLocation } from "../domain.ts";
import { useLocations, useRefresh } from "../hooks.ts";
import { useUnpack } from "../context.tsx";
import { LocationPicker } from "./ItemForm.tsx";
import type { LocationFields, LocationId, LocationKind, LocationRow } from "../types.ts";

export const LOCATION_KINDS: { value: LocationKind; label: string }[] = [
  { value: "room", label: "Room" }, { value: "shelf", label: "Shelf" }, { value: "rack", label: "Rack" },
  { value: "box", label: "Box" }, { value: "bag", label: "Bag" }, { value: "other", label: "Other" },
];

export function LocationForm({ location, parent, onSaved, onCancel }: { location?: LocationRow; parent?: LocationId | null; onSaved: (id: LocationId) => void; onCancel: () => void }) {
  const { data } = useUnpack();
  const locations = useLocations();
  const refresh = useRefresh();
  const { toast } = useToasts();
  const all = locations.data ?? [];
  const excluded = location ? [location.id] : [];
  const [fields, setFields] = useState<LocationFields>(() => location ? { name: location.name, parent_id: location.parent_id, kind: location.kind, note: location.note } : { name: "", parent_id: parent ?? null, kind: "other", note: "" });
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const set = <K extends keyof LocationFields>(key: K, value: LocationFields[K]) => { setFields((old) => ({ ...old, [key]: value })); setError(""); };

  const save = async () => {
    let checked: LocationFields;
    try {
      checked = checkLocationFields(fields);
      if (location && !canMoveLocation(location.id, checked.parent_id, all)) throw new Error("Choose a parent outside this location’s subtree. Active destinations only.");
    } catch (cause) {
      setError(messageOf(cause));
      return;
    }
    setBusy(true);
    try {
      if (location) {
        await data.updateLocation(location, checked);
        toast("Location saved");
        onSaved(location.id);
      } else {
        const id = newId<"LocationRow">();
        await data.createLocation(id, checked);
        toast("Location added");
        onSaved(id);
      }
      await refresh();
    } catch (cause) {
      setError(`${messageOf(cause)} Your changes are still here.`);
    } finally {
      setBusy(false);
    }
  };

  return (
    <FormDialog open onOpenChange={(open) => !open && onCancel()} title={location ? "Edit location" : parent ? "Add a child location" : "Add a location"} description="Nest rooms, shelves, racks, boxes and bags in the way that matches your space." submitLabel={location ? "Save changes" : "Add location"} busy={busy} submitDisabled={!fields.name.trim()} error={error || undefined} onSubmit={() => void save()}>
      <Field label="Name"><Input value={fields.name} onChange={(e) => set("name", e.target.value)} maxLength={200} autoFocus placeholder="e.g. Hall cupboard" required /></Field>
      <Field label="Kind"><Select value={fields.kind} onValueChange={(kind) => set("kind", kind as LocationKind)} options={LOCATION_KINDS} /></Field>
      <LocationPicker label="Parent location" value={fields.parent_id ?? ""} locations={all} exclude={excluded} onChange={(value) => set("parent_id", (value || null) as LocationId | null)} />
      <Field label="Note"><Textarea value={fields.note} onChange={(e) => set("note", e.target.value)} maxLength={LOCATION_NOTE_LIMIT} height="sm" placeholder="Optional note" /></Field>
      {location?.archived ? <Alert tone="neutral">This location is archived. Saving changes does not restore it.</Alert> : null}
    </FormDialog>
  );
}
