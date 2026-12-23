import { cva, type VariantProps } from "class-variance-authority";
import { CalendarClock, Check, Repeat, Tag as TagIcon } from "lucide-react";
import * as React from "react";
import { cn } from "../../lib/utils";
import { Badge } from "../design-elements/atoms/badge/badge";

export type TaskPriority = "none" | "low" | "medium" | "high" | "urgent";

const flagVariants = cva("grid size-3.5 shrink-0 place-items-center rounded-[3px] border text-[8px] leading-none font-bold", {
  variants: {
    priority: {
      none: "hidden",
      low: "border-ink-muted/50 text-ink-muted/70",
      medium: "border-info text-info",
      high: "border-warning text-warning",
      urgent: "border-destructive text-destructive",
    },
  },
  defaultVariants: { priority: "none" },
});
const FLAG_LABEL: Record<TaskPriority, string> = { none: "", low: "", medium: "‹", high: "!", urgent: "!!" };

/** Tiny priority flag; renders nothing for "none". */
function PriorityFlag({ priority }: { priority: TaskPriority }) {
  if (priority === "none") return null;
  return (
    <span data-slot="priority-flag" title={`Priority: ${priority}`} className={flagVariants({ priority })}>
      {FLAG_LABEL[priority]}
    </span>
  );
}

const checkVariants = cva("grid shrink-0 place-items-center border transition-colors outline-none focus-visible:outline-2 focus-visible:outline-ion-deep", {
  variants: {
    size: { sm: "size-3.5 rounded-[3px] [&_svg]:size-2", md: "size-4 rounded-full [&_svg]:size-2.5", lg: "size-[18px] rounded-full [&_svg]:size-3" },
    checked: { true: "border-ion bg-ion text-paper", false: "border-ink-muted/40 text-transparent hover:border-ion" },
  },
  defaultVariants: { size: "md", checked: false },
});

export interface TaskCheckProps extends Omit<React.ComponentProps<"button">, "onChange">, VariantProps<typeof checkVariants> {
  label: string;
}

/** Round (or square, size=sm) completion toggle. */
function TaskCheck({ label, size, checked, type = "button", ...props }: TaskCheckProps) {
  return (
    <button type={type} role="checkbox" aria-checked={!!checked} aria-label={label} title={label} className={checkVariants({ size, checked })} {...props}>
      <Check strokeWidth={3.5} />
    </button>
  );
}

export interface TaskRowData {
  id: string;
  title: string;
  done: boolean;
  priority: TaskPriority;
  /** Pre-formatted due string. */
  due?: string;
  overdue?: boolean;
  /** Pre-formatted recurrence description. */
  recurrence?: string;
  checklist?: { done: number; total: number };
  tags: string[];
}

const rowVariants = cva("group flex cursor-pointer items-start gap-2.5 rounded-md px-2.5 py-2 transition-colors", {
  variants: { active: { true: "bg-ion/10", false: "hover:bg-ink/[0.04]" } },
  defaultVariants: { active: false },
});

export interface TaskRowProps {
  task: TaskRowData;
  active?: boolean;
  compact?: boolean;
  onOpen: () => void;
  onToggle: () => void;
}

/** One task row — checkbox, priority flag, title, due, tags, recurrence. */
function TaskRow({ task, active, compact, onOpen, onToggle }: TaskRowProps) {
  return (
    <div data-slot="task-row" className={rowVariants({ active })} onClick={onOpen}>
      <span
        className="mt-0.5"
        onClick={(e) => {
          e.stopPropagation();
        }}
      >
        <TaskCheck label={task.done ? "Mark incomplete" : "Complete"} checked={task.done} onClick={onToggle} />
      </span>
      {task.priority !== "none" ? (
        <span className="mt-0.5">
          <PriorityFlag priority={task.priority} />
        </span>
      ) : null}
      <div className="min-w-0 flex-1">
        <div className={cn("truncate text-sm text-ink", task.done && "text-ink-muted line-through")}>{task.title}</div>
        {!compact ? (
          <div className="mt-0.5 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[11px] text-ink-muted">
            {task.due ? (
              <span className={cn("inline-flex items-center gap-1", task.overdue && "font-medium text-destructive")}>
                <CalendarClock className={cn("size-[11px]", !task.overdue && "opacity-70")} />
                {task.due}
              </span>
            ) : null}
            {task.recurrence ? (
              <span className="inline-flex items-center gap-1" title={task.recurrence}>
                <Repeat className="size-[11px] opacity-70" />
                {task.recurrence}
              </span>
            ) : null}
            {task.checklist && task.checklist.total > 0 ? (
              <span className={cn("font-mono", task.checklist.done === task.checklist.total && "text-success")}>
                ✓ {task.checklist.done}/{task.checklist.total}
              </span>
            ) : null}
            {task.tags.map((tag) => (
              <Badge key={tag} icon={<TagIcon />}>
                {tag}
              </Badge>
            ))}
          </div>
        ) : null}
      </div>
    </div>
  );
}

export { PriorityFlag, TaskCheck, TaskRow };
