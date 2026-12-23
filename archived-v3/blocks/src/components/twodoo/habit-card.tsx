import { Check, Flame, Plus, Trash2, Zap } from "lucide-react";
import { cva } from "class-variance-authority";
import * as React from "react";
import { Button } from "../design-elements/atoms/button/button";
import { IconButton } from "../ui/icon-button/icon-button";
import { Badge } from "../design-elements/atoms/badge/badge";
import { ProgressBar } from "../ui/progress/progress";

export interface HeatCell {
  key: string;
  level: 0 | 1 | 2 | 3;
  future: boolean;
  today: boolean;
  title: string;
}

export interface HabitCardData {
  id: string;
  name: string;
  streak: number;
  bestStreak: number;
  goalStreak?: number | null;
  /** 0–100 progress toward goalStreak. */
  goalPct?: number | null;
  metToday: boolean;
  scheduledToday: boolean;
  totalCheckIns: number;
  /** Heatmap columns (weeks), each 7 cells. */
  weeks: HeatCell[][];
}

const checkVariants = cva("grid size-9 shrink-0 place-items-center rounded-lg border transition-colors outline-none focus-visible:outline-2 focus-visible:outline-ion-deep", {
  variants: {
    met: { true: "border-success bg-success text-success-foreground", false: "border-outline text-ink-muted hover:border-success hover:text-success" },
    scheduled: { true: "", false: "opacity-40" },
  },
  defaultVariants: { met: false, scheduled: true },
});
const cellVariants = cva("size-2.5 rounded-[2px]", {
  variants: {
    level: { 0: "bg-ink/[0.07]", 1: "bg-success/30", 2: "bg-success/60", 3: "bg-success" },
    future: { true: "opacity-25", false: "" },
    today: { true: "ring-1 ring-ion-deep", false: "" },
  },
  defaultVariants: { level: 0, future: false, today: false },
});

export interface HabitCardProps {
  habit: HabitCardData;
  onCheckIn: () => void;
  onCellClick: (cellKey: string) => void;
  onDelete: () => void;
}

/** Habit check-in card: streak badges, goal progress, 13-week heatmap, inline delete confirmation. */
function HabitCard({ habit, onCheckIn, onCellClick, onDelete }: HabitCardProps) {
  const [confirm, setConfirm] = React.useState(false);
  return (
    <div data-slot="habit-card" className="rounded-xl border border-outline bg-paper p-4">
      <div className="flex items-start gap-3">
        <button
          type="button"
          className={checkVariants({ met: habit.metToday, scheduled: habit.scheduledToday })}
          onClick={onCheckIn}
          title={habit.metToday ? "Undo today's check-in" : habit.scheduledToday ? "Check in" : "Not scheduled today (still allowed)"}
        >
          {habit.metToday ? <Check className="size-4" strokeWidth={3} /> : <Plus className="size-4" />}
        </button>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <span className="truncate text-sm font-semibold text-ink">{habit.name}</span>
            <Badge tone="danger" icon={<Flame />}>
              {habit.streak}d
            </Badge>
            {habit.goalStreak ? (
              <span className="text-[11px] text-ink-muted" title={`Goal: ${habit.goalStreak} day streak`}>
                goal {habit.goalStreak}d · {habit.goalPct}%
              </span>
            ) : null}
            <span className="ml-auto flex items-center gap-1 text-[11px] text-ink-muted/70">
              <Zap className="size-2.5" /> best {habit.bestStreak}d
            </span>
            {confirm ? (
              <span className="flex items-center gap-1">
                <Button variant="ghost" size="sm" onClick={onDelete}>
                  delete
                </Button>
                <Button variant="ghost" size="sm" onClick={() => setConfirm(false)}>
                  no
                </Button>
              </span>
            ) : (
              <IconButton label="Delete habit" variant="danger" size="sm" onClick={() => setConfirm(true)}>
                <Trash2 />
              </IconButton>
            )}
          </div>
          {habit.goalStreak != null ? (
            <div className="mt-1.5">
              <ProgressBar value={habit.goalPct ?? 0} />
            </div>
          ) : null}
          <div className="mt-2.5 flex gap-[3px] overflow-x-auto pb-0.5">
            {habit.weeks.map((week, wi) => (
              <div key={wi} className="flex flex-col gap-[3px]">
                {week.map((c) => (
                  <button key={c.key} type="button" title={c.title} className={cellVariants({ level: c.level, future: c.future, today: c.today })} onClick={() => onCellClick(c.key)} />
                ))}
              </div>
            ))}
            <div className="ml-1 flex items-center text-[10px] text-ink-muted/60">{habit.totalCheckIns} total</div>
          </div>
        </div>
      </div>
    </div>
  );
}

export { HabitCard };
