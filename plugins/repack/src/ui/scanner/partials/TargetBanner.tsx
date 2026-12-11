import { IconButton } from "@twodb/blocks";
import { MapPin, X } from "lucide-react";
import { pathText } from "../../lib/format";
import type { Target } from "../hooks/useScanSession";

export function TargetBanner({ target, onClear }: { target: Target | null; onClear: () => void }) {
  if (!target)
    return (
      <div className="flex items-center gap-2 rounded-lg border border-dashed border-warning/50 bg-warning/5 px-3 py-2.5 text-sm text-warning">
        <MapPin className="size-4 text-warning" />
        <span>
          <b>Scan a box or place label</b> first, then scan the things that go in it.
        </span>
      </div>
    );
  return (
    <div className="flex items-center gap-2 rounded-lg border border-success/40 bg-success/10 px-3 py-2.5 text-sm">
      <MapPin className="size-4 shrink-0 text-success" />
      <div className="min-w-0 flex-1">
        <div className="text-[11px] font-semibold uppercase tracking-wider text-success">Putting away into</div>
        <div className="truncate font-semibold">{pathText(target.path) || target.name}</div>
      </div>
      <IconButton label="Clear target" size="md" onClick={onClear}>
        <X className="size-4" />
      </IconButton>
    </div>
  );
}
