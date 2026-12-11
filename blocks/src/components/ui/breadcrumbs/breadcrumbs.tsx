import * as React from "react";
import { cn } from "../../../lib/utils";

export interface Crumb {
  label: React.ReactNode;
  onClick?: () => void;
}

export interface BreadcrumbsProps {
  items: Crumb[];
  /** Fixed first element, rendered non-interactive (e.g. "Files"). */
  root?: React.ReactNode;
  className?: string;
}

/** Path trail; every item with `onClick` renders as a link-button. */
function Breadcrumbs({ items, root, className }: BreadcrumbsProps) {
  return (
    <nav aria-label="Breadcrumb" data-slot="breadcrumbs" className={cn("flex items-center gap-1 truncate font-sans text-xs text-ink-muted", className)}>
      {root ? <span>{root}</span> : null}
      {items.map((c, i) => (
        <span key={i} className="flex items-center gap-1">
          {root || i > 0 ? <span className="text-ink-muted/50">/</span> : null}
          {c.onClick ? (
            <button type="button" className="text-ion-deep hover:underline" onClick={c.onClick}>
              {c.label}
            </button>
          ) : (
            <span>{c.label}</span>
          )}
        </span>
      ))}
    </nav>
  );
}

export { Breadcrumbs };
