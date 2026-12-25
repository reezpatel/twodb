import type * as React from "react";
import type { BottomBarItem } from "./bottom-bar";
import { cn } from "./utils";

/** The main places of an app at the left of a wide window. On a phone, use `BottomBar` with the same items. */
export function NavRail({ label, items, top, bottom }: { label: string; items: BottomBarItem[]; top?: React.ReactNode; bottom?: React.ReactNode }) {
  return (
    <nav aria-label={label} data-slot="nav-rail" className="flex w-[68px] shrink-0 flex-col items-center gap-1 border-r border-outline bg-card py-3 font-sans">
      {top}
      {items.map((i) => (
        <button
          key={i.id}
          type="button"
          aria-current={i.active ? "page" : undefined}
          aria-label={i.badge ? `${i.label}, ${i.badge} new` : i.label}
          onClick={i.onSelect}
          className={cn("relative flex w-15 flex-col items-center gap-0.5 rounded-md py-1.5 text-[11px] leading-4 outline-none hover:bg-ink/[0.05] focus-visible:outline-2 focus-visible:outline-ion-deep [&_svg]:size-5", i.active ? "bg-ink/10 font-medium text-ink" : "text-ink-muted")}
        >
          {i.icon}
          {i.label}
          {i.badge ? <span className="absolute top-0.5 left-[calc(50%+4px)] min-w-4 rounded-full bg-info px-1 text-center text-[10px] leading-4 text-info-foreground">{i.badge}</span> : null}
        </button>
      ))}
      <span className="flex-1" />
      {bottom}
    </nav>
  );
}
