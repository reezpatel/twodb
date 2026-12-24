import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { useLargeViewport } from "./use-large-viewport";
import { cn } from "./utils";

const listVariants = cva("flex min-h-0 min-w-0 flex-col", {
  variants: { width: { md: "lg:w-[380px] lg:shrink-0 xl:w-[440px]", sm: "lg:w-[300px] lg:shrink-0" } },
  defaultVariants: { width: "md" },
});

export interface SplitViewProps extends VariantProps<typeof listVariants> {
  list: React.ReactNode;
  /** The opened entry. Without one, a small screen shows the list. */
  detail?: React.ReactNode;
  /** Shown beside the list while nothing is open. */
  empty?: React.ReactNode;
}

/** A list with the opened entry beside it. On small screens one of the two; the list keeps its place. */
export function SplitView({ list, detail, empty, width }: SplitViewProps) {
  const large = useLargeViewport();
  return (
    <div data-slot="split-view" className="flex min-h-0 min-w-0 flex-1">
      <div inert={!large && !!detail} className={cn(listVariants({ width }), !large && "w-full", !large && detail && "hidden", large && "border-r border-outline")}>
        {list}
      </div>
      {large || detail ? <div className="flex min-h-0 min-w-0 flex-1 flex-col">{detail ?? empty}</div> : null}
    </div>
  );
}

/** A line with buttons above a list or an entry. */
export function Toolbar({ children, label, wrap = false }: { children: React.ReactNode; label: string; wrap?: boolean }) {
  return (
    <div role="toolbar" aria-label={label} data-slot="toolbar" className={cn("flex min-h-11 shrink-0 items-center gap-1 border-b border-outline px-2 py-1.5", wrap && "flex-wrap")}>
      {children}
    </div>
  );
}
/** Pushes what follows to the right. */
export function Spacer() {
  return <span aria-hidden className="min-w-0 flex-1" />;
}
