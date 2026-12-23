import { InkeepConsoleBoardsScreen } from "@twodb/blocks";
import { useMemo } from "react";
import { toPinCard, toPinDetail } from "../lib/mappers";
import type { Pin } from "../lib/inkeep-client";
import { usePinTags } from "./hooks/usePinTags";
import { useInkeep } from "../state/InkeepProvider";

interface PinGridProps {
  pins: Pin[];
  loading: boolean;
  error: string | null;
  activeTag: string | undefined;
  onSelectTag: (tag: string | undefined) => void;
  onOpenPin: (id: string) => void;
  onClosePin: () => void;
  onEditPin: (id: string) => void;
  onRefreshPin: (id: string) => Promise<unknown>;
  onDeletePin: (id: string) => void;
  onAddPin: () => void;
}

/** Production adapter: RPC state and DTO mapping around the controlled pin workspace. */
export function PinGrid(p: PinGridProps) {
  const tp = useInkeep();
  const tags = usePinTags();
  const cards = useMemo(() => p.pins.map(toPinCard), [p.pins]);
  const selectedPin = useMemo(() => (tp.selectedPin ? { ...toPinDetail(tp.selectedPin), id: tp.selectedPin.id } : null), [tp.selectedPin]);
  return (
    <InkeepConsoleBoardsScreen
      pins={cards}
      boards={tp.boards}
      selectedBoardId={tp.view.kind === "board" ? tp.view.boardId : null}
      selectedPin={selectedPin}
      selectedPinId={tp.selectedPinId}
      selectedPinLoading={tp.selectedPinLoading}
      selectedPinError={tp.selectedPinError}
      onRetrySelectedPin={tp.retrySelectedPin}
      loading={p.loading}
      error={p.error}
      activeTag={p.activeTag}
      tags={tags.tags}
      tagsLoading={tags.loading}
      tagsError={tags.error}
      onOpenPin={p.onOpenPin}
      onClosePin={p.onClosePin}
      onEditPin={p.onEditPin}
      onRefreshPin={(id) => void p.onRefreshPin(id)}
      onDeletePin={p.onDeletePin}
      onAddPin={p.onAddPin}
      onSelectTag={p.onSelectTag}
    />
  );
}
