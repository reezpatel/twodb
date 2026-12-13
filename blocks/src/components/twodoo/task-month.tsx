import { ChevronLeft, ChevronRight } from "lucide-react";
import { cva } from "class-variance-authority";
import { cn } from "../../lib/utils";
import { Button } from "../design-elements/atoms/button/button";
import { IconButton } from "../ui/icon-button/icon-button";
import type { TaskPriority } from "./task-parts";

export interface MonthCellItem {
  id: string;
  label: string;
  done: boolean;
  priority: TaskPriority;
}
export interface MonthCell {
  key: string;
  dayOfMonth: number;
  outside: boolean;
  today: boolean;
  selected: boolean;
  items: MonthCellItem[];
  /** Overflow count shown as "+N more". */
  more: number;
}

const cellVariants = cva("min-h-20 p-1.5 text-left align-top transition-colors outline-none focus-visible:outline-2 focus-visible:outline-ion-deep", {
  variants: { state: { normal: "bg-paper hover:bg-ion/[0.04]", outside: "bg-paper/40 hover:bg-ion/[0.04]", selected: "bg-ion/10" } },
  defaultVariants: { state: "normal" },
});
const pillVariants = cva("truncate rounded px-1 py-px text-[10px]", {
  variants: {
    tone: { normal: "bg-ink/[0.06] text-ink", done: "text-ink-muted line-through opacity-60", high: "bg-warning/15 text-warning", urgent: "bg-destructive/15 text-destructive" },
  },
  defaultVariants: { tone: "normal" },
});

export interface TaskMonthGridProps {
  title: string;
  weekdays: string[];
  cells: MonthCell[];
  onPrev: () => void;
  onNext: () => void;
  onToday: () => void;
  onSelect: (key: string) => void;
}

/** Month grid of tasks with prev/today/next navigation. */
function TaskMonthGrid({ title, weekdays, cells, onPrev, onNext, onToday, onSelect }: TaskMonthGridProps) {
  return (
    <div data-slot="task-month-grid">
      <header className="mb-4 flex items-center justify-between">
        <h1 className="px-1 text-base font-semibold text-ink">{title}</h1>
        <div className="flex items-center gap-1">
          <IconButton label="Previous month" variant="ghost" onClick={onPrev}>
            <ChevronLeft />
          </IconButton>
          <Button variant="secondary" size="sm" onClick={onToday}>
            Today
          </Button>
          <IconButton label="Next month" variant="ghost" onClick={onNext}>
            <ChevronRight />
          </IconButton>
        </div>
      </header>
      <div className="grid grid-cols-7 gap-px overflow-hidden rounded-xl border border-outline bg-outline">
        {weekdays.map((d) => (
          <div key={d} className="bg-paper/80 px-2 py-1.5 text-center text-[11px] font-semibold tracking-wide text-ink-muted/70 uppercase">
            {d}
          </div>
        ))}
        {cells.map((c) => (
          <button key={c.key} type="button" className={cellVariants({ state: c.selected ? "selected" : c.outside ? "outside" : "normal" })} onClick={() => onSelect(c.key)}>
            <div className={cn("mb-1 inline-grid size-5 place-items-center rounded-full text-[11px] text-ink", c.today && "bg-ion font-semibold text-paper")}>{c.dayOfMonth}</div>
            <div className="flex flex-col gap-0.5">
              {c.items.map((t) => (
                <div key={t.id} className={pillVariants({ tone: t.done ? "done" : t.priority === "urgent" ? "urgent" : t.priority === "high" ? "high" : "normal" })}>
                  {t.label}
                </div>
              ))}
              {c.more > 0 ? <div className="px-1 text-[10px] text-ink-muted">+{c.more} more</div> : null}
            </div>
          </button>
        ))}
      </div>
    </div>
  );
}

export interface DayTaskItem {
  id: string;
  title: string;
  done: boolean;
  priority: TaskPriority;
  time?: string;
}

const dotVariants = cva("size-1.5 shrink-0 rounded-full", {
  variants: { tone: { done: "bg-success", urgent: "bg-destructive", high: "bg-warning", normal: "bg-ink-muted/40" } },
  defaultVariants: { tone: "normal" },
});

/** Selected-day task list shown under the month grid. */
function DayTaskList({ heading, items, emptyLabel, onOpen }: { heading: string; items: DayTaskItem[]; emptyLabel: string; onOpen: (id: string) => void }) {
  return (
    <section data-slot="day-task-list" className="mt-4">
      <h2 className="mb-2 px-1 text-[11px] font-semibold tracking-wider text-ink-muted/60 uppercase">{heading}</h2>
      <div className="flex flex-col rounded-xl border border-outline bg-paper p-1">
        {items.length === 0 ? <div className="px-3 py-6 text-center text-xs text-ink-muted/60">{emptyLabel}</div> : null}
        {items.map((t) => (
          <button key={t.id} type="button" className="flex items-center gap-2.5 rounded-md px-2.5 py-2 text-left transition-colors hover:bg-ink/[0.04]" onClick={() => onOpen(t.id)}>
            <span className={dotVariants({ tone: t.done ? "done" : t.priority === "urgent" ? "urgent" : t.priority === "high" ? "high" : "normal" })} />
            <span className={cn("min-w-0 flex-1 truncate text-sm text-ink", t.done && "text-ink-muted line-through")}>{t.title}</span>
            {t.time ? <span className="font-mono text-[11px] text-ink-muted">{t.time}</span> : null}
          </button>
        ))}
      </div>
    </section>
  );
}

export { TaskMonthGrid, DayTaskList };
