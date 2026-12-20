import { Button } from "../../design-elements/atoms/button/button";
import { Hash } from "lucide-react";
import { FilterChipBar } from "../../ui/filter-chips/filter-chips";
import type { PinCardData } from "../pin-card";
import { PinWorkspace } from "../pin-workspace";
import type { InkeepConsoleBoard, InkeepConsolePinDetail, InkeepConsoleTag } from "./types";

export interface InkeepConsoleTagFilterBarProps {
  tags: InkeepConsoleTag[];
  activeTag?: string;
  onSelect: (tag: string | undefined) => void;
  loading?: boolean;
  error?: string | null;
}

/** Tag filters are data-driven; loading and failures are explicit rather than swallowed. */
function InkeepConsoleTagFilterBar({ tags, activeTag, onSelect, loading, error }: InkeepConsoleTagFilterBarProps) {
  if (loading) return <div className="border-b border-outline px-4 py-3 text-xs text-ink-muted">Loading tags…</div>;
  if (error)
    return (
      <div role="alert" className="border-b border-outline px-4 py-3 text-xs text-destructive">
        {error}
      </div>
    );
  if (tags.length === 0) return null;
  return (
    <FilterChipBar
      options={tags.slice(0, 10).map((tag) => ({ value: tag.tag, label: tag.tag.replace(/^#/, ""), icon: <Hash /> }))}
      value={activeTag}
      onChange={onSelect}
    />
  );
}

export interface InkeepConsoleBoardsScreenProps {
  pins: PinCardData[];
  boards: InkeepConsoleBoard[];
  selectedBoardId?: string | null;
  selectedPin?: InkeepConsolePinDetail | null;
  selectedPinId?: string | null;
  selectedPinLoading?: boolean;
  selectedPinError?: string | null;
  onRetrySelectedPin?: () => void;
  onClosePin?: () => void;
  activeTag?: string;
  tags?: InkeepConsoleTag[];
  tagsLoading?: boolean;
  tagsError?: string | null;
  loading?: boolean;
  error?: string | null;
  onRetry?: () => void;
  onOpenPin: (id: string) => void;
  onEditPin: (id: string) => void;
  onRefreshPin?: (id: string) => void;
  onDeletePin: (id: string) => void;
  onAddPin: () => void;
  onSelectTag: (tag: string | undefined) => void;
}

/** All Pins or an individual board. Selection and filtering are owned by the caller. */
function InkeepConsoleBoardsScreen({
  pins,
  boards,
  selectedBoardId,
  selectedPin,
  selectedPinId = selectedPin?.id ?? null,
  selectedPinLoading,
  selectedPinError,
  onRetrySelectedPin,
  onClosePin = () => {},
  activeTag,
  tags = [],
  tagsLoading,
  tagsError,
  loading,
  error,
  onRetry,
  onOpenPin,
  onEditPin,
  onRefreshPin,
  onDeletePin,
  onAddPin,
  onSelectTag,
}: InkeepConsoleBoardsScreenProps) {
  const selectedBoard = boards.find((board) => board.id === selectedBoardId);
  const hasBoardDestination = selectedBoard !== undefined || boards.length > 0;
  return (
    <PinWorkspace
      pins={pins}
      selectedPin={selectedPin}
      selectedPinId={selectedPinId}
      selectedPinLoading={selectedPinLoading}
      selectedPinError={selectedPinError}
      onRetrySelectedPin={onRetrySelectedPin}
      onClosePin={onClosePin}
      loading={loading}
      error={error}
      onRetry={onRetry}
      filters={<InkeepConsoleTagFilterBar tags={tags} activeTag={activeTag} onSelect={onSelectTag} loading={tagsLoading} error={tagsError} />}
      emptyTitle={
        activeTag
          ? `No pins tagged #${activeTag}.`
          : hasBoardDestination
            ? "Nothing pinned here yet."
            : "Create a board from the sidebar, then pin your first link."
      }
      emptyAction={
        hasBoardDestination ? (
          <Button variant="ghost" size="sm" onClick={activeTag ? () => onSelectTag(undefined) : onAddPin}>
            {activeTag ? "Clear filter" : "Pin your first link →"}
          </Button>
        ) : undefined
      }
      onOpenPin={onOpenPin}
      onEditPin={onEditPin}
      onRefreshPin={onRefreshPin}
      onDeletePin={onDeletePin}
    />
  );
}

export { InkeepConsoleBoardsScreen, InkeepConsoleTagFilterBar };
