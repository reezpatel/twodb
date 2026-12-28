import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "./utils";

const emptyStateVariants = cva("flex w-full min-w-0 flex-col items-center justify-center gap-3 text-center text-balance", {
  variants: {
    size: { sm: "p-4", md: "p-8", fill: "h-full p-8" },
    surface: { plain: "", filled: "rounded-lg bg-elevation-3" },
  },
  defaultVariants: { size: "md", surface: "plain" },
});

export interface EmptyStateProps extends Omit<React.ComponentProps<"div">, "title">, VariantProps<typeof emptyStateVariants> {
  /** A compact single icon. Use media for a layered illustration. */
  icon?: React.ReactNode;
  /** Custom illustration, shown above the heading. */
  media?: React.ReactNode;
  title: React.ReactNode;
  description?: React.ReactNode;
  action?: React.ReactNode;
  secondaryAction?: React.ReactNode;
  /** Filled, spacious presentation for a first-use or feature empty state. */
  filled?: boolean;
}

/** A helpful placeholder, from a quiet missing row to an illustrated first-use scene. */
function EmptyState({ icon, media, title, description, action, secondaryAction, size, filled = false, surface, className, ...props }: EmptyStateProps) {
  return <div data-slot="empty-state" className={cn(emptyStateVariants({ size, surface: filled ? "filled" : surface }), filled && size === undefined && "md:p-12", className)} {...props}>
    {media ? <div aria-hidden data-slot="empty-state-media" className="mb-1 flex shrink-0 items-center justify-center">{media}</div> : icon ? <div aria-hidden className="typ-hint mb-1 flex size-10 items-center justify-center rounded-lg bg-elevation-3 [&_svg]:size-5">{icon}</div> : null}
    <div className="flex max-w-sm flex-col items-center gap-2">
      <div role="heading" aria-level={2} className={cn(filled ? "typ-heading-5" : "typ-body-bold")}>{title}</div>
      {description ? <p className={cn("typ-body-muted max-w-sm", !filled && "typ-caption")}>{description}</p> : null}
    </div>
    {action || secondaryAction ? <div className="mt-1 flex flex-wrap items-center justify-center gap-2">{action}{secondaryAction}</div> : null}
  </div>;
}

export { EmptyState, emptyStateVariants };

