import * as React from "react";
import { cn } from "./utils";

export interface PageHeaderProps extends Omit<React.ComponentProps<"header">, "title"> {
  title: React.ReactNode;
  description?: React.ReactNode;
  /** Rendered above the title (e.g. Breadcrumbs). */
  eyebrow?: React.ReactNode;
  /** Right-aligned buttons. */
  actions?: React.ReactNode;
}

/** Page title block with optional eyebrow, description and actions. */
function PageHeader({ title, description, eyebrow, actions, className, ...props }: PageHeaderProps) {
  return (
    <header data-slot="page-header" className={cn("mb-4 flex items-start justify-between gap-4", className)} {...props}>
      <div className="min-w-0 [overflow-wrap:anywhere]">
        {eyebrow}
        <h2 className="font-sans text-xl font-semibold text-ink">{title}</h2>
        {description ? <p className="font-sans text-xs text-ink-muted">{description}</p> : null}
      </div>
      {actions ? <div className="flex shrink-0 gap-2">{actions}</div> : null}
    </header>
  );
}

export { PageHeader };
