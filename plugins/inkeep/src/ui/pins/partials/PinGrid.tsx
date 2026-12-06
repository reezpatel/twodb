import type { Pin } from "../../lib/inkeep-client";
import { PinCard } from "./PinCard";
import { PinGridEmptyState } from "./PinGridEmptyState";

interface PinGridProps {
  pins: Pin[];
  loading: boolean;
  error: string | null;
  boardSelected: boolean;
  onOpenPin: (pin: Pin) => void;
  onEditPin: (pin: Pin) => void;
  onRefreshPin: (id: string) => Promise<unknown>;
  onDeletePin: (id: string) => Promise<unknown>;
  onAddPin: () => void;
}

/** Dumb partial: masonry layout (CSS columns) over the pin cards. */
export function PinGrid({ pins, loading, error, boardSelected, onOpenPin, onEditPin, onRefreshPin, onDeletePin, onAddPin }: PinGridProps) {
  if (loading && pins.length === 0) {
    return <div className="flex flex-1 items-center justify-center p-10 text-sm text-ink-muted">Loading pins…</div>;
  }
  if (error) {
    return <div className="flex flex-1 items-center justify-center p-10 text-sm text-destructive">{error}</div>;
  }
  if (pins.length === 0) {
    return <PinGridEmptyState reason={boardSelected ? "no-pins" : "no-boards"} onAddPin={onAddPin} />;
  }
  return (
    <div className="flex-1 overflow-y-auto p-5">
      <div className="columns-2 gap-4 sm:columns-3 lg:columns-4 2xl:columns-5">
        {pins.map((pin) => (
          <PinCard key={pin.id} pin={pin} onOpen={onOpenPin} onEdit={onEditPin} onRefresh={onRefreshPin} onDelete={onDeletePin} />
        ))}
      </div>
    </div>
  );
}
