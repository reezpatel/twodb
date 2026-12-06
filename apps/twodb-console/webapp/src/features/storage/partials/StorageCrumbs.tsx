import { ChevronRight, RefreshCw } from "lucide-react";
import type { StorageRoot } from "../../../lib/api";

export interface StorageCrumbsProps {
  bucket: string | null;
  root: StorageRoot;
  crumbs: Array<{ prefix: string; label: string }>;
  loading: boolean;
  truncated: boolean;
  /** Folders + objects on the current page. */
  count: number;
  onRoot: () => void;
  onCrumb: (prefix: string) => void;
  onRefresh: () => void;
}

const crumbClass =
  "max-w-[220px] cursor-pointer truncate rounded-[4px] px-1 py-0.5 text-[12px] font-medium text-ink outline-none hover:bg-paper-grid focus-visible:outline-2 focus-visible:outline-ion-deep";

/** Dumb/presentational — the folder path bar (root › a › b) plus refresh and a page-status note. */
export function StorageCrumbs({ bucket, root, crumbs, loading, truncated, count, onRoot, onCrumb, onRefresh }: StorageCrumbsProps) {
  const rootLabel = root === "bucket" ? (bucket ?? "bucket") : "workspace";
  return (
    <nav aria-label="Location" className="flex items-center gap-0.5 border-b border-outline bg-stone/60 px-3 py-1.5">
      <button type="button" onClick={onRoot} title={root === "bucket" ? `Bucket ${bucket ?? ""}` : "The workspace's root folder"} className={crumbClass}>
        {rootLabel}
      </button>
      {crumbs.map((crumb) => (
        <span key={crumb.prefix} className="flex min-w-0 items-center gap-0.5">
          <ChevronRight size={12} strokeWidth={1.75} aria-hidden className="shrink-0 text-ink-muted/60" />
          <button type="button" onClick={() => onCrumb(crumb.prefix)} title={crumb.prefix} className={crumbClass}>
            {crumb.label}
          </button>
        </span>
      ))}
      <span className="ml-auto flex shrink-0 items-center gap-2 pl-3 text-[11px] text-muted-foreground">
        {truncated ? (
          <span title="More than one page of results — use Load more at the bottom">truncated</span>
        ) : !loading ? (
          <span>
            {count} item{count === 1 ? "" : "s"}
          </span>
        ) : null}
        <button
          type="button"
          onClick={onRefresh}
          aria-label="Refresh"
          className="cursor-pointer rounded-[4px] p-1 text-ink-muted outline-none hover:bg-paper-grid hover:text-ink focus-visible:outline-2 focus-visible:outline-ion-deep"
        >
          <RefreshCw size={13} strokeWidth={1.6} className={loading ? "animate-spin" : undefined} />
        </button>
      </span>
    </nav>
  );
}

