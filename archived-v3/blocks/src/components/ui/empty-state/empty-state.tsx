import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "../../../lib/utils";

const emptyStateVariants = cva("flex flex-col items-center justify-center gap-2 text-center", {
  variants: {
    size: { sm: "p-4", md: "p-8", fill: "h-full p-8" },
  },
  defaultVariants: { size: "md" },
});

export interface EmptyStateProps extends Omit<React.ComponentProps<"div">, "title">, VariantProps<typeof emptyStateVariants> {
  icon?: React.ReactNode;
  title: React.ReactNode;
  description?: React.ReactNode;
  action?: React.ReactNode;
}

/** "Nothing here" placeholder. */
function EmptyState({ icon, title, description, action, size, className, ...props }: EmptyStateProps) {
  return (
    <div data-slot="empty-state" className={cn(emptyStateVariants({ size }), className)} {...props}>
      {icon ? <div className="text-ink-muted/60 [&_svg]:size-7">{icon}</div> : null}
      <div role="heading" aria-level={2} className="font-sans text-sm font-medium text-ink-muted">
        {title}
      </div>
      {description ? <p className="max-w-xs font-sans text-xs text-ink-muted/70">{description}</p> : null}
      {action}
    </div>
  );
}

export { EmptyState, emptyStateVariants };
