import { ChevronLeft, ChevronRight } from "lucide-react";
import { Button } from "./button";

export interface PaginationProps {
  /** The first page is 1. */
  page: number;
  pageSize: number;
  /** Of all pages together. */
  total: number;
  onPageChange: (page: number) => void;
  /** Names it for screen readers if there is more than one. */
  label?: string;
}

/** The first and the last page, the open one and its neighbours. `null` stands for those left out. */
function pageNumbers(page: number, pages: number): (number | null)[] {
  // Always seven places, so that the buttons do not move under the pointer.
  if (pages <= 7) return Array.from({ length: pages }, (_, i) => i + 1);
  if (page <= 4) return [1, 2, 3, 4, 5, null, pages];
  if (page >= pages - 3) return [1, null, pages - 4, pages - 3, pages - 2, pages - 1, pages];
  return [1, null, page - 1, page, page + 1, null, pages];
}

/** Below a list or a table: what is shown, and the way to the other pages. A phone has no numbers. */
function Pagination({ page, pageSize, total, onPageChange, label = "Pages" }: PaginationProps) {
  if (total <= 0) return null;
  const pages = Math.ceil(total / pageSize);
  const now = Math.min(Math.max(page, 1), pages);
  return (
    <nav data-slot="pagination" aria-label={label} className="flex min-w-0 flex-wrap items-center justify-between gap-2">
      <p role="status" className="typ-caption tabular-nums">
        {(now - 1) * pageSize + 1}–{Math.min(now * pageSize, total)} of {total}
      </p>
      {pages > 1 ? (
        <div className="flex items-center gap-1">
          <Button size="iconSm" variant="ghost" aria-label="Previous page" disabled={now === 1} onClick={() => onPageChange(now - 1)}>
            <ChevronLeft />
          </Button>
          <span className="typ-caption px-1 tabular-nums sm:hidden">
            Page {now} of {pages}
          </span>
          <span className="typ-caption hidden items-center gap-1 sm:flex">
            {pageNumbers(now, pages).map((n, i) =>
              n === null ? (
                <span key={`gap-${i}`} aria-hidden className="typ-caption flex size-7 items-center justify-center">
                  …
                </span>
              ) : (
                <Button key={n} size="iconSm" variant={n === now ? "selected" : "ghost"} aria-label={`Page ${n}`} aria-current={n === now ? "page" : undefined} onClick={() => onPageChange(n)}>
                  {n}
                </Button>
              ),
            )}
          </span>
          <Button size="iconSm" variant="ghost" aria-label="Next page" disabled={now === pages} onClick={() => onPageChange(now + 1)}>
            <ChevronRight />
          </Button>
        </div>
      ) : null}
    </nav>
  );
}

export { Pagination };
