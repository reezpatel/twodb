import * as React from "react";
import { Slot } from "radix-ui";
import { cn } from "../src/utils";

export type TaskCardPriorityLevel = "none" | "low" | "medium" | "high" | "urgent";

/** A composable task surface. Drag behavior belongs to TaskBoard or the caller. */
export function TaskCard({ className, asChild = false, ...props }: React.ComponentProps<"article"> & { asChild?: boolean }) {
  const Comp = asChild ? Slot.Root : "article";
  return <Comp data-slot="task-card" className={cn(
    "group/task-card relative flex w-full min-w-0 flex-col gap-3 rounded-xl border border-outline/70 bg-elevation-2 p-4 text-left shadow-[inset_0_1px_0_var(--elevation-2)] outline-none transition-[translate,scale,rotate,box-shadow,border-color] duration-200 motion-reduce:transition-none",
    "hover:-translate-y-0.5 hover:border-outline hover:shadow-lg focus-visible:outline-2 focus-visible:outline-ion-deep focus-visible:outline-offset-2 motion-reduce:hover:translate-y-0",
    "data-[dragging=true]:rotate-1 data-[dragging=true]:scale-[1.02] data-[dragging=true]:cursor-grabbing data-[dragging=true]:shadow-2xl motion-reduce:data-[dragging=true]:rotate-0 motion-reduce:data-[dragging=true]:scale-100",
    "data-[state=done]:[&_[data-slot=task-card-title]]:line-through data-[state=done]:[&_[data-slot=task-card-title]]:opacity-55",
    className,
  )} {...props} />;
}

export function TaskCardHeader({ className, ...props }: React.ComponentProps<"div">) {
  return <div data-slot="task-card-header" className={cn("flex min-w-0 items-center gap-2 leading-none", className)} {...props} />;
}

/** A ticket key, for example `WEB-128`. */
export function TaskCardId({ className, ...props }: React.ComponentProps<"span">) {
  return <span data-slot="task-card-id" className={cn("typ-tag shrink-0 tabular-nums", className)} {...props} />;
}

/** Three activity bars, with a single alert mark for urgent work. */
export function TaskCardPriority({ className, level = "none", "aria-label": ariaLabel, ...props }: React.ComponentProps<"span"> & { level?: TaskCardPriorityLevel }) {
  return <span role="img" data-slot="task-card-priority" data-level={level} aria-label={ariaLabel ?? `Priority: ${level}`} className={cn("group/task-card-priority relative inline-flex size-4 shrink-0 items-end justify-center gap-0.5 typ-hint", level === "high" && "typ-warning", level === "urgent" && "typ-danger", className)} {...props}>
    <span aria-hidden className={cn("h-1.5 w-[3px] rounded-[1px] bg-current/25", ["low", "medium", "high"].includes(level) && "bg-current", level === "urgent" && "hidden")} />
    <span aria-hidden className={cn("h-2.5 w-[3px] rounded-[1px] bg-current/25", ["medium", "high"].includes(level) && "bg-current", level === "urgent" && "hidden")} />
    <span aria-hidden className={cn("h-3.5 w-[3px] rounded-[1px] bg-current/25", level === "high" && "bg-current", level === "urgent" && "hidden")} />
    {level === "urgent" ? <span aria-hidden className="absolute inset-0 flex items-center justify-center rounded-[4px] bg-destructive typ-hint-inverse">!</span> : null}
  </span>;
}

export function TaskCardAction({ className, ...props }: React.ComponentProps<"div">) {
  return <div data-slot="task-card-action" className={cn("ml-auto -my-1 -mr-1 flex shrink-0 items-center gap-1", className)} {...props} />;
}

export function TaskCardContent({ className, ...props }: React.ComponentProps<"div">) {
  return <div data-slot="task-card-content" className={cn("flex min-w-0 flex-col gap-1", className)} {...props} />;
}

export function TaskCardTitle({ className, ...props }: React.ComponentProps<"h3">) {
  return <h3 data-slot="task-card-title" className={cn("typ-body-bold text-pretty [overflow-wrap:anywhere]", className)} {...props} />;
}

export function TaskCardDescription({ className, ...props }: React.ComponentProps<"p">) {
  return <p data-slot="task-card-description" className={cn("typ-body-muted line-clamp-2 text-pretty", className)} {...props} />;
}

export function TaskCardTags({ className, ...props }: React.ComponentProps<"div">) {
  return <div data-slot="task-card-tags" className={cn("flex flex-wrap items-center gap-1.5", className)} {...props} />;
}

export function TaskCardFooter({ className, ...props }: React.ComponentProps<"div">) {
  return <div data-slot="task-card-footer" className={cn("typ-caption flex min-w-0 items-center gap-3 py-0.5 [&_svg:not([class*='size-'])]:size-3.5", className)} {...props} />;
}

/** An icon and a figure: a due date, comment count, or attachment count. */
export function TaskCardMeta({ className, ...props }: React.ComponentProps<"span">) {
  return <span data-slot="task-card-meta" className={cn("typ-caption inline-flex min-w-0 items-center gap-1 tabular-nums [&_svg]:shrink-0", className)} {...props} />;
}

