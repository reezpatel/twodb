import { Button, PinGrid as BlocksPinGrid } from "@twodb/blocks";
import { useMemo } from "react";
import { toPinCard } from "../lib/mappers";
import type { Pin } from "../lib/inkeep-client";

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

/** Adapter: maps inkeep pins onto the blocks masonry grid. */
export function PinGrid(p: PinGridProps) {
  const cards = useMemo(() => p.pins.map(toPinCard), [p.pins]);
  const find = (id: string) => p.pins.find((x) => x.id === id);
  return (
    <BlocksPinGrid
      pins={cards}
      loading={p.loading}
      error={p.error}
      emptyTitle={p.boardSelected ? "Nothing pinned here yet." : "Create a board from the sidebar, then pin your first link."}
      emptyAction={
        p.boardSelected ? (
          <Button variant="ghost" size="sm" onClick={p.onAddPin}>
            Pin your first link →
          </Button>
        ) : undefined
      }
      onOpen={(id) => {
        const x = find(id);
        if (x) p.onOpenPin(x);
      }}
      onEdit={(id) => {
        const x = find(id);
        if (x) p.onEditPin(x);
      }}
      onRefresh={(id) => void p.onRefreshPin(id)}
      onDelete={(id) => {
        if (window.confirm("Delete this pin?")) void p.onDeletePin(id);
      }}
    />
  );
}
