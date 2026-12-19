import * as React from "react";
import { ChevronRight } from "lucide-react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "../../../../lib/utils";

const breadcrumbVariants = cva("flex min-w-0 items-center gap-1 font-sans", {
  variants: {
    size: {
      sm: "text-xs",
      md: "text-sm",
    },
  },
  defaultVariants: { size: "sm" },
});

export interface BreadcrumbItem {
  label: React.ReactNode;
  onClick?: () => void;
  href?: string;
}

export interface BreadcrumbProps extends VariantProps<typeof breadcrumbVariants> {
  items: BreadcrumbItem[];
  /** Non-interactive first crumb, for example a collection name. */
  root?: React.ReactNode;
  className?: string;
}

/** Compact path navigation with accessible links/buttons and a labelled navigation landmark. */
export function Breadcrumb({ items, root, size, className }: BreadcrumbProps) {
  return (
    <nav aria-label="Breadcrumb" data-slot="breadcrumb" className={cn(breadcrumbVariants({ size }), className)}>
      <ol className="flex min-w-0 items-center gap-1">
        {root ? <li className="shrink-0 text-ink-muted">{root}</li> : null}
        {items.map((item, index) => (
          <React.Fragment key={index}>
            {root || index > 0 ? <ChevronRight aria-hidden className="size-3 shrink-0 text-ink-muted/60" /> : null}
            <li className="min-w-0 truncate last:text-ink">
              {item.href ? (
                <a href={item.href} className="text-ink-muted hover:text-ink hover:underline">
                  {item.label}
                </a>
              ) : item.onClick ? (
                <button
                  type="button"
                  className="text-ink-muted outline-none hover:text-ink hover:underline focus-visible:outline-2 focus-visible:outline-ion-deep"
                  onClick={item.onClick}
                >
                  {item.label}
                </button>
              ) : (
                <span>{item.label}</span>
              )}
            </li>
          </React.Fragment>
        ))}
      </ol>
    </nav>
  );
}

export { breadcrumbVariants };
