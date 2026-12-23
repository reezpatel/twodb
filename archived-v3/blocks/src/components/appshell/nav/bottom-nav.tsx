import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "../../../lib/utils";

const bottomNavVariants = cva("sticky bottom-0 z-40 border-t border-outline pb-[env(safe-area-inset-bottom)]", {
  variants: {
    tone: { paper: "bg-paper/95 backdrop-blur", stone: "bg-stone", elevated: "bg-elevation-2" },
  },
  defaultVariants: { tone: "paper" },
});

export interface BottomNavItem {
  id: string;
  label: string;
  icon: React.ReactNode;
  /** Count or text shown on the icon (e.g. unread). */
  badge?: number | string;
}

export interface BottomNavProps extends Omit<React.ComponentProps<"nav">, "onSelect">, VariantProps<typeof bottomNavVariants> {
  items: BottomNavItem[];
  /** Show the text under each icon. Off = icon-only (the label stays as the accessible name). */
  showLabels?: boolean;
  activeId: string;
  onSelect: (id: string) => void;
}

/** Mobile bottom tab bar: 2–5 destinations, icon over label, the active one in ink. */
function BottomNav({ items, activeId, onSelect, tone, showLabels = true, className, ...props }: BottomNavProps) {
  return (
    <nav data-slot="bottom-nav" aria-label="Primary" className={cn(bottomNavVariants({ tone }), className)} {...props}>
      <div className={cn("mx-auto flex max-w-md items-stretch", showLabels ? "h-16" : "h-14")}>
        {items.map((item) => {
          const active = item.id === activeId;
          return (
            <button
              key={item.id}
              type="button"
              data-active={active}
              aria-current={active ? "page" : undefined}
              aria-label={showLabels ? undefined : item.label}
              title={showLabels ? undefined : item.label}
              onClick={() => onSelect(item.id)}
              className={cn(
                "relative flex flex-1 flex-col items-center justify-center gap-1 font-sans text-xs outline-none transition-colors focus-visible:outline-2 focus-visible:outline-ion-deep",
                active ? "text-ink" : "text-ink-muted active:text-ink",
              )}
            >
              <span className={cn("relative [&_svg]:stroke-[1.5]", showLabels ? "[&_svg]:size-5" : "[&_svg]:size-[18px]")}>
                {item.icon}
                {item.badge ? (
                  <span
                    aria-hidden
                    className="absolute -top-1.5 -right-2.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-destructive px-1 text-[10px] leading-none font-semibold text-destructive-foreground"
                  >
                    {item.badge}
                  </span>
                ) : null}
              </span>
              {showLabels ? <span className={cn("font-normal", active && "font-medium")}>{item.label}</span> : null}
            </button>
          );
        })}
      </div>
    </nav>
  );
}

export { BottomNav, bottomNavVariants };
