import * as React from "react";
import { PanelLeftClose, PanelLeftOpen } from "lucide-react";
import { IconButton } from "../../ui/icon-button/icon-button";

export interface NavSidebarToggleProps extends Omit<React.ComponentProps<"button">, "onClick"> {
  open: boolean;
  onToggle: () => void;
}

/** Small icon button for a header/toolbar that opens or collapses a NavSidebar. */
function NavSidebarToggle({ open, onToggle, className, ...props }: NavSidebarToggleProps) {
  const defaultLabel = open ? "Collapse sidebar" : "Expand sidebar";
  const label = props["aria-label"] ?? defaultLabel;
  return (
    <IconButton
      type="button"
      size="md"
      label={label}
      data-slot="nav-sidebar-toggle"
      onClick={onToggle}
      {...props}
      className={className}
    >
      {open ? <PanelLeftClose className="size-[18px]" strokeWidth={1.5} /> : <PanelLeftOpen className="size-[18px]" strokeWidth={1.5} />}
    </IconButton>
  );
}

export { NavSidebarToggle };
