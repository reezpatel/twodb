import { Input, Select } from "@twodb/blocks";
import { MapPin, Search, X } from "lucide-react";
import type { ItemSort, LocationRow } from "../types.ts";
import { buildLocationTree, flattenTree } from "../domain.ts";

export interface FilterValues {
  text: string;
  location: string;
  subtree: boolean;
  unlocated: boolean;
  sort: ItemSort;
}

export function SearchBox({ value, onChange, inputRef, archived = false }: { value: string; onChange: (value: string) => void; inputRef?: React.Ref<HTMLInputElement>; archived?: boolean }) {
  return (
    <Input
      ref={inputRef}
      type="search"
      value={value}
      onChange={(e) => onChange(e.target.value)}
      startIcon={<Search />}
      endIcon={value ? <button type="button" aria-label="Clear search" onClick={() => onChange("")} className="rounded-sm p-1 hover:bg-stone"><X /></button> : undefined}
      placeholder={archived ? "Search archived items…" : "Search items, notes or codes…"}
      aria-label="Search inventory"
      size="lg"
      appearance="soft"
      autoComplete="off"
    />
  );
}

export function LocationOptions({ locations, current, moving = false }: { locations: LocationRow[]; current?: string; moving?: boolean }) {
  const tree = flattenTree(buildLocationTree(locations.filter((l) => !l.archived)));
  return [
    { value: "__all__", label: "All locations", icon: <MapPin /> },
    { value: "__none__", label: "Unlocated only" },
    ...tree.map(({ location, depth }) => ({ value: location.id as string, label: `${"　".repeat(Math.min(depth, 12))}${location.name}`, text: location.name, disabled: moving && location.id === current })),
  ];
}

export function FilterBar({ value, locations, onChange, showLocation = true }: { value: FilterValues; locations: LocationRow[]; onChange: (next: Partial<FilterValues>) => void; showLocation?: boolean }) {
  return (
    <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
      {showLocation ? (
        <Select
          aria-label="Filter by location"
          value={value.unlocated ? "__none__" : value.location || "__all__"}
          onValueChange={(location) => onChange({ location: location === "__all__" || location === "__none__" ? "" : location, unlocated: location === "__none__" })}
          options={LocationOptions({ locations })}
          searchable={locations.length > 8}
          span="auto"
          size="lg"
        />
      ) : null}
      <Select
        aria-label="Sort items"
        value={value.sort}
        onValueChange={(sort) => onChange({ sort: sort as ItemSort })}
        options={[{ value: "name", label: "Name · A–Z" }, { value: "edited", label: "Recently edited" }, { value: "quantity", label: "Quantity · high first" }]}
        span="auto"
        size="lg"
      />
    </div>
  );
}
