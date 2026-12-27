import { List } from "lucide-react";
import { EmptyState } from "../src/empty-state";
import { KeeperLinkRow, type KeeperLinkRowProps } from "../src/keeper/link-row";

export interface PinListItem extends Pick<KeeperLinkRowProps, "title" | "url" | "note" | "kind" | "tags" | "badges" | "faviconUrl"> {
  id: string;
}

export interface PinsListProps {
  label: string;
  pins: PinListItem[];
  onOpen: (pin: PinListItem) => void;
  /** Keep ordering in the caller so it can be persisted or undone. */
  onMove?: (pin: PinListItem, direction: -1 | 1) => void;
  onExternal?: (pin: PinListItem) => void;
  selectedId?: string;
  busyId?: string;
  empty?: React.ReactNode;
}

/** An ordered, accessible list of link and note pins. */
export function PinsList({ label, pins, onOpen, onMove, onExternal, selectedId, busyId, empty }: PinsListProps) {
  if (!pins.length) {
    return <>{empty ?? <EmptyState icon={<List />} title="No pins yet" description="Links and notes added to this collection will appear here." />}</>;
  }
  return (
    <ul aria-label={label} data-slot="pins-list" className="divide-y divide-outline overflow-hidden rounded-[10px] border border-outline bg-card">
      {pins.map((pin, index) => (
        <KeeperLinkRow
          key={pin.id}
          {...pin}
          position={index}
          count={pins.length}
          selected={selectedId === pin.id}
          busy={busyId === pin.id}
          onOpen={() => onOpen(pin)}
          onExternal={pin.url && onExternal ? () => onExternal(pin) : undefined}
          onMove={onMove ? (direction) => onMove(pin, direction) : undefined}
        />
      ))}
    </ul>
  );
}

