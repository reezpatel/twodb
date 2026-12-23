import * as React from "react";
import { Popover, PopoverAnchor, PopoverContent, PopoverTrigger, type PopoverContentProps } from "./popover";

export interface PopoverMenuProps extends Pick<PopoverContentProps, "size" | "padding" | "align" | "side" | "sideOffset"> {
  /** Element that toggles the popover (rendered asChild). */
  trigger?: React.ReactNode;
  /** Element the popover is positioned against without toggling. */
  anchor?: React.ReactNode;
  children: React.ReactNode;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  modal?: boolean;
}

/** One-shot popover: trigger/anchor + content, without focus stealing on open. */
function PopoverMenu({ trigger, anchor, children, open, onOpenChange, modal, size = "auto", padding = "none", align, side, sideOffset }: PopoverMenuProps) {
  return (
    <Popover open={open} onOpenChange={onOpenChange} modal={modal}>
      {trigger ? <PopoverTrigger asChild>{trigger}</PopoverTrigger> : null}
      {anchor ? <PopoverAnchor asChild>{anchor}</PopoverAnchor> : null}
      <PopoverContent size={size} padding={padding} align={align} side={side} sideOffset={sideOffset} collisionPadding={10} onOpenAutoFocus={(e) => e.preventDefault()}>
        {children}
      </PopoverContent>
    </Popover>
  );
}

export { PopoverMenu };
