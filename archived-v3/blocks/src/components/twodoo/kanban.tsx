import { Check, Columns3, List } from "lucide-react";
import * as React from "react";
import { cva } from "class-variance-authority";
import { cn } from "../../lib/utils";
import { ProgressBar } from "../ui/progress/progress";
import { SegmentedControl } from "../ui/segmented-control/segmented-control";
import type { TaskPriority } from "./task-parts";

export interface KanbanCardData {
  id: string;
  title: string;
  done: boolean;
  priority: TaskPriority;
  checklist?: { done: number; total: number };
}
export interface KanbanColumnData {
  key: string;
  label: string;
  cards: KanbanCardData[];
}

const columnVariants = cva("flex min-h-0 flex-col rounded-xl border bg-paper/60", {
  variants: { over: { true: "border-ion-deep/60 bg-ion/5", false: "border-outline" } },
  defaultVariants: { over: false },
});
const cardVariants = cva("cursor-grab rounded-lg border border-outline bg-paper p-2.5 shadow-sm transition-opacity hover:border-ion-deep/40", {
  variants: { dragging: { true: "opacity-40", false: "" } },
  defaultVariants: { dragging: false },
});
const dotVariants = cva("mt-0.5 size-2 shrink-0 rounded-full", {
  variants: { priority: { none: "bg-ink-muted/30", low: "bg-ink-muted/30", medium: "bg-ink-muted/30", high: "bg-warning", urgent: "bg-destructive" } },
  defaultVariants: { priority: "none" },
});

export interface KanbanBoardProps {
  title: string;
  columns: KanbanColumnData[];
  onOpenCard: (id: string) => void;
  /** Called when a card is dropped on a different column. */
  onMoveCard: (cardId: string, toColumn: string) => void;
  onSwitchToList: () => void;
}

/** Drag-and-drop board with a List/Board switch in the header. */
function KanbanBoard({ title, columns, onOpenCard, onMoveCard, onSwitchToList }: KanbanBoardProps) {
  const [dragId, setDragId] = React.useState<string | null>(null);
  const [over, setOver] = React.useState<string | null>(null);
  return (
    <div data-slot="kanban-board" className="flex h-full min-w-0 flex-1 flex-col px-6 py-5">
      <header className="mb-4 flex items-center justify-between px-1">
        <h1 className="text-base font-semibold text-ink">{title}</h1>
        <SegmentedControl
          value="board"
          onChange={(v) => {
            if (v === "list") onSwitchToList();
          }}
          options={[
            { value: "list", label: "List", icon: <List className="size-3" /> },
            { value: "board", label: "Board", icon: <Columns3 className="size-3" /> },
          ]}
        />
      </header>
      <div className="grid min-h-0 flex-1 grid-cols-3 gap-3">
        {columns.map((col) => (
          <div
            key={col.key}
            className={columnVariants({ over: over === col.key })}
            onDragOver={(e) => {
              e.preventDefault();
              setOver(col.key);
            }}
            onDragLeave={() => setOver(null)}
            onDrop={() => {
              const id = dragId;
              setDragId(null);
              setOver(null);
              if (id) onMoveCard(id, col.key);
            }}
          >
            <div className="flex items-center justify-between px-3 py-2.5">
              <span className="text-xs font-semibold tracking-wide text-ink-muted/70 uppercase">{col.label}</span>
              <span className="font-mono text-[11px] text-ink-muted">{col.cards.length}</span>
            </div>
            <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto px-2 pb-2">
              {col.cards.map((card) => (
                <div
                  key={card.id}
                  draggable
                  className={cardVariants({ dragging: dragId === card.id })}
                  onDragStart={() => setDragId(card.id)}
                  onDragEnd={() => {
                    setDragId(null);
                    setOver(null);
                  }}
                  onClick={() => onOpenCard(card.id)}
                >
                  <div className="flex items-start gap-2">
                    <span className={dotVariants({ priority: card.priority })} />
                    <span className={cn("min-w-0 flex-1 text-[13px] leading-snug text-ink", card.done && "text-ink-muted line-through")}>{card.title}</span>
                    {card.done ? <Check className="size-3 shrink-0 text-success" /> : null}
                  </div>
                  {card.checklist && card.checklist.total > 0 ? (
                    <div className="mt-1.5 flex items-center gap-1.5 text-[10px] text-ink-muted">
                      <ProgressBar size="xs" value={(card.checklist.done / card.checklist.total) * 100} />
                      {card.checklist.done}/{card.checklist.total}
                    </div>
                  ) : null}
                </div>
              ))}
              {col.cards.length === 0 ? <div className="grid flex-1 place-items-center text-[11px] text-ink-muted/50">—</div> : null}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

export { KanbanBoard };
