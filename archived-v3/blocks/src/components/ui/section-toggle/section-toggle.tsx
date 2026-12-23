import * as React from "react";
import { ChevronRight } from "lucide-react";
import { cn } from "../../../lib/utils";

export interface SectionToggleProps extends Omit<React.ComponentProps<"button">, "children"> {
  label: string;
  collapsed?: boolean;
}

/** Small-caps collapsible section heading for sidebar lists. */
function SectionToggle({ label, collapsed, className, type = "button", ...props }: SectionToggleProps) {
  return (
    <button
      type={type}
      aria-expanded={!collapsed}
      data-slot="section-toggle"
      className={cn("group/title flex min-w-0 items-center gap-1 px-2.5 pb-1 text-left outline-none focus-visible:outline-2 focus-visible:outline-ion-deep", className)}
      {...props}
    >
      <span className="min-w-0 truncate font-sans text-[11px] font-semibold tracking-wider text-ink-muted/60 uppercase transition-colors group-hover/title:text-ink-muted">{label}</span>
      <ChevronRight
        className={cn("size-3 shrink-0 text-ink-muted/40 opacity-0 transition-all group-hover/title:opacity-100", collapsed ? "" : "rotate-90")}
        strokeWidth={2}
      />
    </button>
  );
}

export { SectionToggle };
