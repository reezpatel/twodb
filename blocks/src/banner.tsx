import type * as React from "react";
import { cn } from "./utils";

/** One line over the whole width: something is pinned, or there is no network. */
export function Banner({ icon, children, onOpen, label, actions, tone = "neutral" }: { icon?: React.ReactNode; children: React.ReactNode; /** Pressing it anywhere. */ onOpen?: () => void; label?: string; actions?: React.ReactNode; tone?: "neutral" | "warning" }) {
  const inside = (
    <>
      {icon ? <span aria-hidden className="flex shrink-0 [&_svg]:size-4">{icon}</span> : null}
      <span className="min-w-0 flex-1 truncate text-left">{children}</span>
    </>
  );
  return (
    <div data-slot="banner" role={tone === "warning" ? "status" : undefined} className={cn("flex min-h-9 shrink-0 items-center gap-1 border-b border-outline pr-2 font-sans text-[13px]", tone === "warning" ? "bg-warning text-warning-foreground" : "bg-elevation-3 text-ink")}>
      {onOpen ? (
        <button type="button" aria-label={label} onClick={onOpen} className="flex min-h-9 min-w-0 flex-1 items-center gap-2 px-4 outline-none hover:bg-ink/[0.05] focus-visible:shadow-[inset_0_0_0_2px_var(--ion-deep)]">
          {inside}
        </button>
      ) : (
        <div className="flex min-w-0 flex-1 items-center gap-2 px-4 py-1">{inside}</div>
      )}
      {actions}
    </div>
  );
}
