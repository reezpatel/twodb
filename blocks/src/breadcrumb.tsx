import * as React from "react";
import { ChevronRight } from "lucide-react";

export interface BreadcrumbItem {
  label: React.ReactNode;
  /** Without one, it is only text. The last one is usually the page itself. */
  href?: string;
  /** Opens it inside the app. A new tab still works with `href`. */
  onOpen?: () => void;
}

/** Where the user is, with links to what is above. */
function Breadcrumb({ items }: { items: BreadcrumbItem[] }) {
  return (
    <nav aria-label="Where you are" data-slot="breadcrumb" className="min-w-0 font-sans text-[13px]">
      <ol className="flex min-w-0 items-center gap-1">
        {items.map((item, i) => (
          <React.Fragment key={i}>
            {i > 0 ? <ChevronRight aria-hidden className="size-3 shrink-0 text-ink-muted/60" /> : null}
            {/* What is above gives way first. */}
            <li className="min-w-0 shrink-[20] truncate text-ink-muted last:shrink last:text-ink" aria-current={i === items.length - 1 ? "page" : undefined}>
              {item.href ? (
                <a
                  href={item.href}
                  className="rounded-sm outline-none hover:text-ink hover:underline focus-visible:outline-2 focus-visible:outline-ion-deep"
                  onClick={(e) => {
                    if (!item.onOpen || e.metaKey || e.ctrlKey || e.shiftKey) return;
                    e.preventDefault();
                    item.onOpen();
                  }}
                >
                  {item.label}
                </a>
              ) : (
                item.label
              )}
            </li>
          </React.Fragment>
        ))}
      </ol>
    </nav>
  );
}

export { Breadcrumb };
