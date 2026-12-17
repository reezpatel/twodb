import { cva, type VariantProps } from "class-variance-authority";
import * as React from "react";
import { cn } from "../../../lib/utils";

const toolbarVariants = cva("z-10 flex h-14 shrink-0 items-center gap-2 border-b border-outline bg-paper/95 px-4 backdrop-blur sm:gap-3 sm:px-5", {
  variants: { sticky: { true: "sticky top-0", false: "" } },
  defaultVariants: { sticky: true },
});

export interface PageToolbarProps extends VariantProps<typeof toolbarVariants> {
  title: React.ReactNode;
  subtitle?: React.ReactNode;
  /** Slot before the title (a back button on mobile, an avatar, a sidebar toggle). */
  leading?: React.ReactNode;
  actions?: React.ReactNode;
  className?: string;
}

/** Page title bar (optional leading slot, title + subtitle, actions right). */
function PageToolbar({ title, subtitle, leading, actions, sticky, className }: PageToolbarProps) {
  return (
    <div data-slot="page-toolbar" className={cn(toolbarVariants({ sticky }), className)}>
      {leading}
      <div className="min-w-0 flex-1">
        <h1 className="truncate font-sans text-[15px] leading-tight font-semibold text-ink">{title}</h1>
        {subtitle ? <p className="truncate text-xs leading-tight text-ink-muted">{subtitle}</p> : null}
      </div>
      {actions}
    </div>
  );
}

export { PageToolbar };
