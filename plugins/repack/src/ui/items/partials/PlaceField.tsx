import { Button } from "@twodb/blocks";
import { ChevronsUpDown, MapPinOff, ScanLine, X } from "lucide-react";
import { kindOf } from "../../lib/catalog";
import type { Place } from "../../lib/types";

export function PlaceField({
  place,
  onOpen,
  onScan,
  onClear,
  placeholder = "Choose where it lives",
  size = "lg",
}: {
  place?: Place;
  onOpen: () => void;
  onScan: () => void;
  onClear: () => void;
  placeholder?: string;
  size?: "compact" | "lg";
}) {
  const Icon = place ? kindOf(place.kind).icon : MapPinOff;
  const compact = size === "compact";
  return (
    <div className="flex gap-2">
      <Button type="button" variant="control" size={size} align="start" onClick={onOpen} className="min-w-0 flex-1">
        <Icon className={compact ? "size-3.5 shrink-0 text-ink-muted" : "size-4 shrink-0 text-ink-muted"} />
        {place ? (
          <span className="min-w-0 flex-1 truncate">
            <span className="text-ink-muted">{place.path.slice(0, -1).map((c) => c.name + " › ")}</span>
            <span className={compact ? undefined : "font-semibold"}>{place.name}</span>
          </span>
        ) : (
          <span className="flex-1 text-ink-muted">{placeholder}</span>
        )}
        {place ? (
          <X
            className={compact ? "size-3.5 shrink-0 text-ink-muted hover:text-ink" : "size-4 shrink-0 text-ink-muted hover:text-ink"}
            onClick={(e) => {
              e.stopPropagation();
              onClear();
            }}
          />
        ) : (
          <ChevronsUpDown className={compact ? "size-3.5 shrink-0 text-ink-muted" : "size-4 shrink-0 text-ink-muted"} />
        )}
      </Button>
      <Button type="button" variant="control" size={size} onClick={onScan} title="Scan the box label">
        <ScanLine className={compact ? "size-3.5" : "size-4"} /> {compact ? "Scan" : <span className="hidden sm:inline">Box</span>}
      </Button>
    </div>
  );
}
