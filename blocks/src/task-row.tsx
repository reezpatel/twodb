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
  /** A single title line, without the metadata line. */
  variant?: "task" | "plain";
  /** Such as `TT-42`. */
  name?: string;
  icon?: React.ReactNode;
  done: boolean;
  /** Without it, it can only be read. Set false when status, not completion, drives the task. */
  onDone?: ((done: boolean) => void) | false;
  /** Shows a box for selecting instead. */
  onSelect?: (selected: boolean, range: boolean) => void;
  selected?: boolean;
  /** Replaces the standard round completion control, such as a checklist progress ring. */
  completion?: React.ReactNode;
  /** Inline editor for the title; `title` remains its accessible name. */
  titleContent?: React.ReactNode;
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
export function TaskRow({ title, variant = "task", name, icon, done, onDone, completion, titleContent, onSelect, selected, state, tags, marks, when, end, menu, active, current, onOpen }: TaskRowProps) {
  const whole = name ? `${name} ${title}` : title;
  return (
    <div
      data-slot="task-row"
      data-variant={variant}
      data-current={current || undefined}
      className={cn(
        "typ-body relative flex h-full items-center gap-2.5 overflow-hidden border-b border-outline px-3 transition-colors hover:bg-ink/[0.04]",
        selected && "bg-ion-deep/[0.06]",
        active && "bg-ion-deep/[0.06] shadow-[inset_0_0_0_1px_var(--ion-deep)] hover:bg-ion-deep/[0.06]",
        current && "shadow-[inset_3px_0_0_0_var(--ion-deep)]",
      )}
    >
      <button type="button" aria-label={whole} aria-current={active || undefined} onClick={onOpen} className="absolute inset-0 outline-none focus-visible:shadow-[inset_0_0_0_2px_var(--ion-deep)]" />
      {onSelect ? (
        <span role="presentation" className="relative z-10 flex">
          <Checkbox
            checked={!!selected}
            aria-label={`Select ${whole}`}
            onClick={(e) => {
              e.preventDefault();
              onSelect(!selected, e.shiftKey);
            }}
          />
        </span>
      ) : completion ? (
        <span role="presentation" className="relative z-10 flex shrink-0">{completion}</span>
      ) : onDone === false ? null : (
        <DoneButton name={whole} done={done} onDone={onDone} />
      )}
      <span role="presentation" className={variant === "plain" ? "pointer-events-none relative flex min-w-0 flex-1 items-center gap-2" : "pointer-events-none relative flex min-w-0 flex-1 flex-col gap-0.5"}>
        {variant === "plain" ? <>{icon}{name ? <span className="typ-caption shrink-0">{name}</span> : null}</> : null}
        <span role="presentation" className={cn(variant === "plain" ? "flex min-w-0 flex-1 items-center gap-2" : "flex min-w-0 items-center gap-2", titleContent && "pointer-events-auto relative z-10")}>
          <span className={cn("typ-body min-w-0 flex-1 leading-5", !titleContent && "truncate", done ? "typ-hint line-through" : "typ-body")}>{titleContent ?? title}</span>
          <span className="typ-caption flex shrink-0 items-center gap-1.5 ">{when}</span>
        </span>
        {/* What does not fit goes to a second line, which nobody sees, so nothing is cut in half. */}
        {variant === "task" ? <span className="typ-caption flex h-5 min-w-0 flex-wrap content-start items-center gap-x-2 overflow-hidden [&_svg]:size-3.5 [&_svg]:shrink-0">
          {icon}
          {name ? <span role="presentation" className="h-5 shrink-0 leading-5">{name}</span> : null}
          {state ? <span role="presentation" className="h-5 max-w-40 truncate leading-5">{state}</span> : null}
          <span className="contents [&>*]:h-5">{marks}</span>
          {tags ? <span role="presentation" className="flex min-w-0 gap-1 overflow-hidden">{tags}</span> : null}
        </span> : null}
      </span>
      {end ? <span role="presentation" className={variant === "plain" ? "pointer-events-none relative flex shrink-0 items-center gap-2" : "pointer-events-none relative flex shrink-0"}>{end}</span> : null}
      {menu ? <span role="presentation" className="relative z-10 flex shrink-0">{menu}</span> : null}
    </div>
  );
}

/** A round box for whether something is done. `sm` matches the 16px ContextMeter ring. */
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
        "relative z-10 flex shrink-0 items-center justify-center rounded-full text-transparent outline-none after:absolute after:-inset-2 hover:typ-body-muted focus-visible:outline-2 focus-visible:outline-ion-deep focus-visible:outline-offset-2 disabled:pointer-events-none aria-checked:border-success aria-checked:bg-success aria-checked:typ-inverse",
        size === "sm" ? "size-4 border-[1.5px] border-ink-muted" : "size-5 border border-ink-muted",
      )}
    >
      <Check aria-hidden className={size === "sm" ? "size-2.5" : "size-3.5"} strokeWidth={3} />
    </button>
  );
}

/** The title of some rows in the same list. */
export function TaskGroup({ title, count, tone = "normal" }: { title: string; count: string; tone?: "normal" | "danger" }) {
  return (
    <div data-slot="task-group" className="typ-body flex h-full items-end gap-2 border-b border-outline px-3 pb-1.5 ">
      <h2 className={cn("typ-caption-strong truncate ", tone === "danger" ? "typ-danger" : "typ-body")}>{title}</h2>
      <span className="typ-caption shrink-0 ">{count}</span>
    </div>
  );
}

/** A small icon with a number or word, such as how many comments there are. */
export function Mark({ icon, label, tone = "normal", children }: { icon: React.ReactNode; /** For those who cannot see the icon. */ label: string; tone?: "normal" | "danger" | "warning"; children?: React.ReactNode }) {
  return (
    <span data-slot="mark" title={label} className={cn("inline-flex shrink-0 items-center gap-1 leading-4 [&_svg]:size-3.5", tone === "danger" ? "typ-danger" : tone === "warning" ? "typ-warning" : "typ-hint")}>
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
export function TaskRows({ label, variant = "task", children }: { label: string; variant?: "task" | "plain"; children: React.ReactNode }) {
  return (
    <ul aria-label={label} data-slot="task-rows" data-variant={variant} className={cn("overflow-hidden border-outline", variant === "task" && "rounded-[10px] border [&>li:last-child>div]:border-b-0", variant === "plain" && "border-y")}>
      {React.Children.map(children, (row) => (
        <li style={{ height: variant === "plain" ? 40 : TASK_ROW_HEIGHT }}>{row}</li>
      ))}
    </ul>
  );
}
