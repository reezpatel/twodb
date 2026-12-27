import type * as React from "react";
import { cn } from "./utils";

export interface BottomBarItem {
  id: string;
  label: string;
  icon: React.ReactNode;
  /** How many are new. */
  badge?: string;
  active?: boolean;
  onSelect: () => void;
}
/** The main places of an app on a phone. */
export function BottomBar({ label, items }: { label: string; items: BottomBarItem[] }) {
  return (
    <nav aria-label={label} data-slot="bottom-bar" className="typ-body flex shrink-0 border-t border-outline bg-card pb-[env(safe-area-inset-bottom)] ">
      {items.map((i) => (
        <button
          key={i.id}
          type="button"
          aria-current={i.active ? "page" : undefined}
          aria-label={i.badge ? `${i.label}, ${i.badge} new` : i.label}
          onClick={i.onSelect}
          className={cn("typ-caption relative flex h-14 min-w-0 flex-1 flex-col items-center justify-center gap-0.5 outline-none focus-visible:shadow-[inset_0_0_0_2px_var(--ion-deep)] [&_svg]:size-5", i.active ? "typ-body-bold  " : "typ-hint")}
        >
          <span className={cn("flex h-7 w-12 items-center justify-center rounded-full", i.active && "bg-ink/10")}>{i.icon}</span>
          <span role="presentation" className="truncate leading-4">{i.label}</span>
          {i.badge ? <span className="typ-inverse absolute top-1 left-[calc(50%+6px)] min-w-4 rounded-full bg-destructive px-1 text-center leading-4 ">{i.badge}</span> : null}
        </button>
      ))}
    </nav>
  );
}
