import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { ChevronRight } from "lucide-react";
import { cn } from "../../../lib/utils";

const listItemVariants = cva("rounded-lg border border-outline bg-paper", {
  variants: { density: { compact: "px-3 py-2", regular: "px-4 py-3" } },
  defaultVariants: { density: "regular" },
});

/** Stack of bordered rows. */
function ItemList({ className, ...props }: React.ComponentProps<"ul">) {
  return <ul data-slot="item-list" className={cn("flex flex-col gap-2", className)} {...props} />;
}

function ListItem({ density, className, ...props }: React.ComponentProps<"li"> & VariantProps<typeof listItemVariants>) {
  return <li data-slot="list-item" className={cn(listItemVariants({ density }), className)} {...props} />;
}

export interface ExpandableItemProps {
  icon?: React.ReactNode;
  title: React.ReactNode;
  description?: React.ReactNode;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  children: React.ReactNode;
}

/** ListItem whose header toggles a body. */
function ExpandableItem({ icon, title, description, open, onOpenChange, children }: ExpandableItemProps) {
  return (
    <li data-slot="expandable-item" className="rounded-lg border border-outline bg-paper">
      <button type="button" aria-expanded={open} className="flex w-full items-center gap-3 px-4 py-3 text-left outline-none focus-visible:outline-2 focus-visible:outline-ion-deep" onClick={() => onOpenChange(!open)}>
        {icon ? <span className="shrink-0 text-ink-muted [&_svg]:size-4">{icon}</span> : null}
        <div className="min-w-0 flex-1">
          <p className="font-mono text-[13px] font-semibold text-ink">{title}</p>
          {description ? <p className="text-[12px] text-ink-muted">{description}</p> : null}
        </div>
        <ChevronRight className={cn("size-4 shrink-0 text-ink-muted transition-transform", open && "rotate-90")} />
      </button>
      {open ? <div className="border-t border-outline px-4 py-3">{children}</div> : null}
    </li>
  );
}

export { ItemList, ListItem, ExpandableItem, listItemVariants };
