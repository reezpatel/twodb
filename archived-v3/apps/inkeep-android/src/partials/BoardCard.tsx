import { Ellipsis, Pin } from "lucide-react";
import { Card, CardContent, MenuButton, Text } from "@twodb/blocks";
import type { Board } from "../lib/types";

interface Props {
  board: Board;
  onOpen: () => void;
  onRename: () => void;
  onDelete: () => Promise<void>;
}

/** Presentational board tile: tap to open, "…" menu for rename/delete (mobile-friendly). */
export function BoardCard({ board, onOpen, onRename, onDelete }: Props) {
  return (
    <Card className="group relative cursor-pointer overflow-hidden transition-colors active:bg-stone" onClick={onOpen}>
      <CardContent className="flex aspect-[4/3] flex-col justify-between p-4">
        <div className="min-h-0">
          <Text as="div" variant="base" weight="semibold" className="line-clamp-2">
            {board.name}
          </Text>
          {board.description ? (
            <Text variant="muted" className="mt-1 line-clamp-2">
              {board.description}
            </Text>
          ) : null}
        </div>
        <div className="flex items-center gap-1.5 text-sm text-ink-muted">
          <Pin className="size-3.5" />
          <span>{board.pinCount}</span>
        </div>
      </CardContent>
      <div className="absolute right-1.5 top-1.5" onClick={(e) => e.stopPropagation()}>
        <MenuButton
          variant="ghost"
          icon={<Ellipsis />}
          aria-label={`Actions for ${board.name}`}
          items={[{ label: "Rename", onSelect: onRename }, { separator: true }, { label: "Delete board", destructive: true, onSelect: () => void onDelete() }]}
        />
      </div>
    </Card>
  );
}
