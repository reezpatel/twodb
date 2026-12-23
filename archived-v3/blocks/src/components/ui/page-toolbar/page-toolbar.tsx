import { cva, type VariantProps } from "class-variance-authority";
import * as React from "react";
import { cn } from "../../../lib/utils";

const toolbarVariants = cva("z-10 flex shrink-0 items-center gap-2 bg-paper/95 px-4 backdrop-blur sm:gap-3 sm:px-5", {
  variants: {
    sticky: { true: "sticky top-0", false: "" },
    size: { md: "h-14", sm: "h-10" },
    bordered: { true: "border-b border-outline", false: "" },
  },
  defaultVariants: { sticky: true, size: "md", bordered: true },
});

export interface PageToolbarProps extends VariantProps<typeof toolbarVariants> {
  title: React.ReactNode;
  /** Typography for the header content. */
  titleSize?: "default" | "mobile";
  subtitle?: React.ReactNode;
  /** Slot before the title (a back button on mobile, an avatar, a sidebar toggle). */
  leading?: React.ReactNode;
  actions?: React.ReactNode;
  className?: string;
}

/** Page title bar (optional leading slot, title + subtitle, actions right). */
function PageToolbar({ title, titleSize = "default", subtitle, leading, actions, sticky, size, bordered, className }: PageToolbarProps) {
  return (
    <div data-slot="page-toolbar" className={cn(toolbarVariants({ sticky, size, bordered }), className)}>
      {leading}
      <div className="min-w-0 flex-1">
        <h1 className={cn("truncate font-sans leading-tight font-semibold text-ink", titleSize === "mobile" ? "text-[15px] lg:text-sm" : "text-[15px]")}>
          {title}
        </h1>
        {subtitle ? <p className="truncate text-xs leading-tight text-ink-muted">{subtitle}</p> : null}
      </div>
      {actions}
    </div>
  );
}

export { PageToolbar };
