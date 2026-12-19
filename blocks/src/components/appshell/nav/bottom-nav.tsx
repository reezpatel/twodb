import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "../../../lib/utils";

const bottomNavVariants = cva("sticky bottom-0 z-40 border-t border-outline pb-[env(safe-area-inset-bottom)]", {
  variants: {
    tone: { paper: "bg-paper/95 backdrop-blur", stone: "bg-stone" },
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
  activeId: string;
  onSelect: (id: string) => void;
}

/** Mobile bottom tab bar: 2–5 destinations, icon over label, the active one in ink. */
function BottomNav({ items, activeId, onSelect, tone, className, ...props }: BottomNavProps) {
  return (
    <nav data-slot="bottom-nav" aria-label="Primary" className={cn(bottomNavVariants({ tone }), className)} {...props}>
      <div className="mx-auto flex h-16 max-w-md items-stretch">
        {items.map((item) => {
          const active = item.id === activeId;
          return (
            <button
              key={item.id}
              type="button"
              data-active={active}
              aria-current={active ? "page" : undefined}
              onClick={() => onSelect(item.id)}
              className={cn(
                "relative flex flex-1 flex-col items-center justify-center gap-1 font-sans text-xs outline-none transition-colors focus-visible:outline-2 focus-visible:outline-ion-deep",
                active ? "text-ink" : "text-ink-muted active:text-ink",
              )}
            >
              <span className="relative [&_svg]:size-5">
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
              <span className={cn("font-medium", active && "font-semibold")}>{item.label}</span>
            </button>
          );
        })}
      </div>
    </nav>
  );
}

export { BottomNav, bottomNavVariants };
