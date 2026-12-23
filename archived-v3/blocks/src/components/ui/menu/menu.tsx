import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "../../../lib/utils";
import { Checkbox } from "../form/checkbox";

const menuItemVariants = cva(
  "flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-[13px] outline-none transition-colors hover:bg-stone focus-visible:bg-stone disabled:pointer-events-none disabled:opacity-45",
  {
    variants: {
      tone: { default: "text-ink", muted: "text-ink-muted hover:text-ink", danger: "text-destructive" },
      active: { true: "bg-stone", false: "" },
    },
    defaultVariants: { tone: "default", active: false },
  },
);

export interface MenuItemProps extends Omit<React.ComponentProps<"button">, "children">, VariantProps<typeof menuItemVariants> {
  icon?: React.ReactNode;
  trailing?: React.ReactNode;
  children?: React.ReactNode;
}

/** A full-width row inside a popover menu (icon + label + optional trailing content). */
function MenuItem({ icon, trailing, children, tone, active, className, type = "button", ...props }: MenuItemProps) {
  return (
    <button type={type} data-slot="menu-item" className={cn(menuItemVariants({ tone, active }), className)} {...props}>
      {icon ? <span className={cn("flex size-4 shrink-0 items-center justify-center", tone === "danger" ? "text-destructive" : "text-ink-muted")}>{icon}</span> : null}
      <span className="min-w-0 flex-1 truncate">{children}</span>
      {trailing ? <span className="shrink-0 text-xs text-ink-muted">{trailing}</span> : null}
    </button>
  );
}

function MenuSeparator() {
  return <div role="separator" data-slot="menu-separator" className="my-1 h-px bg-outline" />;
}

function MenuLabel({ children }: { children: React.ReactNode }) {
  return <div data-slot="menu-label" className="px-2 pb-1 pt-2 text-[11.5px] font-semibold text-ink-muted">{children}</div>;
}

/** Menu row with a label and a checkbox at the right. */
function MenuToggle({ children, checked, disabled, onCheckedChange }: { children: React.ReactNode; checked: boolean; disabled?: boolean; onCheckedChange: (checked: boolean) => void }) {
  return (
    <label data-slot="menu-toggle" className="flex items-center justify-between gap-2 px-2 py-1.5 text-[13px] text-ink">
      {children}
      <Checkbox checked={checked} disabled={disabled} onCheckedChange={(c) => onCheckedChange(c === true)} className="size-4" />
    </label>
  );
}

export { MenuToggle, MenuItem, MenuSeparator, MenuLabel, menuItemVariants };
