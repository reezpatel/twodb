import * as React from "react";
import { Check } from "lucide-react";
import { Checkbox } from "./checkbox";
import { cn } from "./utils";

/** The height of a row in pixels, for `VirtualList`. */
export const TASK_ROW_HEIGHT = 60;
/** The same for `TaskGroup`. */
export const TASK_GROUP_HEIGHT = 40;

export interface TaskRowProps {
  title: string;
  /** Such as `TT-42`. */
  name?: string;
  icon?: React.ReactNode;
  done: boolean;
  /** Without it, it can only be read. */
  onDone?: (done: boolean) => void;
  /** Shows a box for selecting instead. */
  onSelect?: (selected: boolean, range: boolean) => void;
  selected?: boolean;
  /** Before the labels, such as its status. */
  state?: React.ReactNode;
  tags?: React.ReactNode;
  marks?: React.ReactNode;
  /** At the end of the first line, such as when it is due. */
  when?: React.ReactNode;
  /** At the end, such as who does it. */
  end?: React.ReactNode;
  menu?: React.ReactNode;
  /** Open at the side. */
  active?: boolean;
  /** Where the keyboard is. */
  current?: boolean;
  onOpen: () => void;
}

/** One thing to do in a list. Opening it is one button over the whole row. */
export function TaskRow({ title, name, icon, done, onDone, onSelect, selected, state, tags, marks, when, end, menu, active, current, onOpen }: TaskRowProps) {
  const whole = name ? `${name} ${title}` : title;
  return (
    <div
      data-slot="task-row"
      data-current={current || undefined}
      className={cn(
        "relative flex h-full items-center gap-2.5 overflow-hidden border-b border-outline px-3 font-sans transition-colors hover:bg-ink/[0.04]",
        selected && "bg-ion-deep/[0.06]",
        active && "bg-ion-deep/[0.06] shadow-[inset_0_0_0_1px_var(--ion-deep)] hover:bg-ion-deep/[0.06]",
        current && "shadow-[inset_3px_0_0_0_var(--ion-deep)]",
      )}
    >
      <button type="button" aria-label={whole} aria-current={active || undefined} onClick={onOpen} className="absolute inset-0 outline-none focus-visible:shadow-[inset_0_0_0_2px_var(--ion-deep)]" />
      {onSelect ? (
        <span className="relative z-10 flex">
          <Checkbox
            checked={!!selected}
            aria-label={`Select ${whole}`}
            onClick={(e) => {
              e.preventDefault();
              onSelect(!selected, e.shiftKey);
            }}
          />
        </span>
      ) : (
        <DoneButton name={whole} done={done} onDone={onDone} />
      )}
      <span className="pointer-events-none relative flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="flex min-w-0 items-center gap-2">
          <span className={cn("min-w-0 flex-1 truncate text-[13px] leading-5", done ? "text-ink-muted line-through" : "text-ink")}>{title}</span>
          <span className="flex shrink-0 items-center gap-1.5 text-xs text-ink-muted">{when}</span>
        </span>
        {/* What does not fit goes to a second line, which nobody sees, so nothing is cut in half. */}
        <span className="flex h-5 min-w-0 flex-wrap content-start items-center gap-x-2 overflow-hidden text-xs text-ink-muted [&_svg]:size-3.5 [&_svg]:shrink-0">
          {icon}
          {name ? <span className="h-5 shrink-0 leading-5">{name}</span> : null}
          {state ? <span className="h-5 max-w-40 truncate leading-5">{state}</span> : null}
          <span className="contents [&>*]:h-5">{marks}</span>
          {tags ? <span className="flex min-w-0 gap-1 overflow-hidden">{tags}</span> : null}
        </span>
      </span>
      {end ? <span className="pointer-events-none relative flex shrink-0">{end}</span> : null}
      {menu ? <span className="relative z-10 flex shrink-0">{menu}</span> : null}
    </div>
  );
}

/** A round box for whether something is done. */
export function DoneButton({ name, done, onDone, size = "md" }: { name: string; done: boolean; onDone?: (done: boolean) => void; size?: "sm" | "md" }) {
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={done}
      aria-label={`Done: ${name}`}
      disabled={!onDone}
      onClick={() => onDone?.(!done)}
      className={cn(
        "relative z-10 flex shrink-0 items-center justify-center rounded-full border border-ink-muted text-transparent outline-none after:absolute after:-inset-2 hover:text-ink-muted focus-visible:outline-2 focus-visible:outline-ion-deep focus-visible:outline-offset-2 disabled:pointer-events-none aria-checked:border-success aria-checked:bg-success aria-checked:text-success-foreground",
        size === "sm" ? "size-4" : "size-5",
      )}
    >
      <Check aria-hidden className={size === "sm" ? "size-2.5" : "size-3.5"} strokeWidth={3} />
    </button>
  );
}

/** The title of some rows in the same list. */
export function TaskGroup({ title, count, tone = "normal" }: { title: string; count: string; tone?: "normal" | "danger" }) {
  return (
    <div data-slot="task-group" className="flex h-full items-end gap-2 border-b border-outline px-3 pb-1.5 font-sans">
      <h2 className={cn("truncate text-xs font-semibold", tone === "danger" ? "text-destructive" : "text-ink")}>{title}</h2>
      <span className="shrink-0 text-xs text-ink-muted">{count}</span>
    </div>
  );
}

/** A small icon with a number or word, such as how many comments there are. */
export function Mark({ icon, label, tone = "normal", children }: { icon: React.ReactNode; /** For those who cannot see the icon. */ label: string; tone?: "normal" | "danger" | "warning"; children?: React.ReactNode }) {
  return (
    <span data-slot="mark" title={label} className={cn("inline-flex shrink-0 items-center gap-1 text-xs leading-4 [&_svg]:size-3.5", tone === "danger" ? "text-destructive" : tone === "warning" ? "text-warning" : "text-ink-muted")}>
      <span aria-hidden className="flex">
        {icon}
      </span>
      <span className="sr-only">{label} </span>
      {children}
    </span>
  );
}

/** An icon in the color of what it stands for. */
export function ColorIcon({ color, children }: { color: string; children: React.ReactNode }) {
  return (
    <span aria-hidden data-slot="color-icon" className="flex shrink-0 [&_svg]:size-3.5" style={{ color: /^#[0-9a-f]{6}$/i.test(color) ? color : undefined }}>
      {children}
    </span>
  );
}

/** A few rows as a list, without `VirtualList`. */
export function TaskRows({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <ul aria-label={label} data-slot="task-rows" className="overflow-hidden rounded-[10px] border border-outline [&>li:last-child>div]:border-b-0">
      {React.Children.map(children, (row) => (
        <li style={{ height: TASK_ROW_HEIGHT }}>{row}</li>
      ))}
    </ul>
  );
}
