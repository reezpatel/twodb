import * as React from "react";
import { ChevronRight } from "lucide-react";
import { cn } from "./utils";

export interface BreadcrumbItem {
  label: React.ReactNode;
  /** Without one, it is only text. The last one is usually the page itself. */
  href?: string;
  /** Optional actions attached to this breadcrumb item, usually the current page. */
  actions?: React.ReactNode;
  /** Opens it inside the app. A new tab still works with `href`. */
  onOpen?: () => void;
}

/** Where the user is, with links to what is above. */
function Breadcrumb({ items }: { items: BreadcrumbItem[] }) {
  return (
    <nav aria-label="Where you are" data-slot="breadcrumb" className="typ-body min-w-0 ">
      <ol className="flex min-w-0 items-center gap-1">
        {items.map((item, i) => (
          <React.Fragment key={i}>
            {i > 0 ? <ChevronRight aria-hidden className="size-3 shrink-0 typ-hint opacity-60" /> : null}
            {/* What is above gives way first. */}
            <li className={cn("typ-body flex min-w-0 shrink-[20] items-center gap-1 last:shrink last:[&>*:first-child]:typ-body-bold", !item.actions && "truncate")} aria-current={i === items.length - 1 ? "page" : undefined}>
              {item.href ? (
                <a
                  href={item.href}
                  className="min-w-0 truncate rounded-sm outline-none hover:typ-body hover:underline focus-visible:outline-2 focus-visible:outline-ion-deep"
                  onClick={(e) => {
                    if (!item.onOpen || e.metaKey || e.ctrlKey || e.shiftKey) return;
                    e.preventDefault();
                    item.onOpen();
                  }}
                >
                  {item.label}
                </a>
              ) : (
                <span className="typ-body min-w-0 truncate">{item.label}</span>
              )}
              {item.actions ? <span role="presentation" className="flex shrink-0">{item.actions}</span> : null}
            </li>
          </React.Fragment>
        ))}
      </ol>
    </nav>
  );
}

export { Breadcrumb };
