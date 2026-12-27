import * as React from "react";
import { cn } from "./utils";

export interface PageHeaderProps extends Omit<React.ComponentProps<"header">, "title"> {
  title: React.ReactNode;
  description?: React.ReactNode;
  /** Before the title, such as a `Tile`. The buttons then go below if there is no room. */
  media?: React.ReactNode;
  /** After the title, such as a state. */
  badges?: React.ReactNode;
  /** Rendered above the title (e.g. Breadcrumbs). */
  eyebrow?: React.ReactNode;
  /** Right-aligned buttons. */
  actions?: React.ReactNode;
}

/** Page title block with optional eyebrow, description and actions. */
function PageHeader({ title, description, media, badges, eyebrow, actions, className, ...props }: PageHeaderProps) {
  return (
    <header data-slot="page-header" className={cn("mb-4 flex items-start justify-between gap-4", media && "flex-wrap", className)} {...props}>
      <div className={cn("min-w-0 [overflow-wrap:anywhere]", media && "flex-1 basis-64")}>
        {eyebrow}
        <div className={media ? cn("flex items-center gap-3", eyebrow && "mt-3") : "contents"}>
          {media}
          <div className={media ? "min-w-0" : "contents"}>
            {badges ? (
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                <h2 className="typ-heading-4">{title}</h2>
                {badges}
              </div>
            ) : (
              <h2 className="typ-heading-4  ">{title}</h2>
            )}
            {description ? <p className="typ-body">{description}</p> : null}
          </div>
        </div>
      </div>
      {actions ? <div className="flex shrink-0 gap-2">{actions}</div> : null}
    </header>
  );
}

export { PageHeader };
