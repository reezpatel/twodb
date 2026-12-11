import { cva, type VariantProps } from "class-variance-authority";
import * as React from "react";
import { cn } from "../../../lib/utils";

/** Fixed-width left rail with a small-caps heading (+ optional action) and scrolling body. */
function SidebarPanel({ heading, action, children, className }: { heading?: string; action?: React.ReactNode; children: React.ReactNode; className?: string }) {
  return (
    <aside data-slot="sidebar-panel" className={cn("flex w-60 shrink-0 flex-col overflow-y-auto border-r border-outline bg-card p-3", className)}>
      {heading ? (
        <div className="mb-2 flex items-center justify-between pr-1">
          <span className="px-2.5 font-sans text-[11px] font-semibold tracking-wider text-ink-muted/60 uppercase">{heading}</span>
          {action}
        </div>
      ) : null}
      {children}
    </aside>
  );
}

const rowVariants = cva("group flex w-full items-center justify-between gap-2 rounded-[8px] py-[7px] pr-2 text-left transition-colors", {
  variants: {
    active: { true: "bg-stone text-ink", false: "text-ink-muted hover:bg-paper-grid hover:text-ink" },
    depth: { 0: "pl-2.5", 1: "pl-[26px]", 2: "pl-[42px]", 3: "pl-[58px]", 4: "pl-[74px]" },
    drop: { none: "", inside: "bg-stone/60 ring-1 ring-ion-deep" },
  },
  defaultVariants: { active: false, depth: 0, drop: "none" },
});

export interface SidebarRowProps extends Omit<React.ComponentProps<"div">, "onClick" | "onDoubleClick">, VariantProps<typeof rowVariants> {
  icon?: React.ReactNode;
  /** Rendered before the icon (e.g. a collapse chevron). */
  leading?: React.ReactNode;
  label: string;
  /** Count shown at right; replaced by `actions` on hover. */
  badge?: number | string;
  /** Hover-revealed controls at right. */
  actions?: React.ReactNode;
  onClick?: () => void;
  onDoubleClick?: () => void;
}

/** Nav row for lists/trees: icon, label, count, hover actions, optional nesting depth and drop highlight. */
function SidebarRow({ icon, leading, label, badge, actions, active, depth, drop, onClick, onDoubleClick, className, ...props }: SidebarRowProps) {
  const d = Math.min(4, Math.max(0, depth ?? 0)) as 0 | 1 | 2 | 3 | 4;
  return (
    <div data-slot="sidebar-row" data-active={!!active} className={cn(rowVariants({ active, depth: d, drop }), className)} {...props}>
      <button type="button" className="flex min-w-0 flex-1 items-center gap-2.5 text-left outline-none focus-visible:outline-2 focus-visible:outline-ion-deep" onClick={onClick} onDoubleClick={onDoubleClick}>
        {leading}
        {icon ? <span className="shrink-0 text-ink-muted [&_svg]:size-4">{icon}</span> : null}
        <span className={cn("truncate text-[13px] leading-none", active ? "font-normal text-ink" : "font-light")}>{label}</span>
      </button>
      <span className="flex shrink-0 items-center gap-0.5">
        {badge !== undefined && badge !== "" ? <span className={cn("text-[11px] text-ink-muted", actions && "group-hover:hidden")}>{badge}</span> : null}
        {actions ? <span className="hidden items-center gap-0.5 group-hover:flex">{actions}</span> : null}
      </span>
    </div>
  );
}

export { SidebarPanel, SidebarRow, rowVariants as sidebarRowVariants };
