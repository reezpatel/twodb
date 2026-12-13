import * as React from "react";
import { MoreHorizontal } from "lucide-react";
import { Button, type ButtonProps } from "../button/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "../../../ui/dropdown-menu/dropdown-menu";

export interface MenuButtonAction {
  id?: string;
  label: React.ReactNode;
  icon?: React.ReactNode;
  onSelect?: () => void;
  disabled?: boolean;
  /** Destructive actions (delete, remove) are drawn in the danger color. */
  destructive?: boolean;
}

export type MenuButtonItem = MenuButtonAction | { separator: true } | { heading: React.ReactNode };

export interface MenuButtonProps extends Pick<ButtonProps, "variant" | "size" | "disabled" | "loading" | "className"> {
  items: MenuButtonItem[];
  /** Visible label. Without one the trigger is an icon-only button and `aria-label` is required. */
  children?: React.ReactNode;
  /** Icon shown in the trigger. Defaults to the horizontal ellipsis. */
  icon?: React.ReactNode;
  "aria-label"?: string;
  align?: "start" | "center" | "end";
  contentClassName?: string;
}

/** A button that opens a menu of actions. Icon-only by default (a "more" button); pass `children` for a labelled one. */
function MenuButton({ items, children, icon, variant = "ghost", size, align = "end", contentClassName, "aria-label": ariaLabel = "More actions", ...props }: MenuButtonProps) {
  const iconOnly = children === undefined || children === null;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button data-slot="menu-button" variant={variant} size={size ?? (iconOnly ? "iconSm" : "sm")} aria-label={iconOnly ? ariaLabel : undefined} {...props}>
          {iconOnly ? (icon ?? <MoreHorizontal />) : (
            <>
              {icon}
              {children}
            </>
          )}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align={align} className={contentClassName}>
        {items.map((item, i) => {
          if ("separator" in item) return <DropdownMenuSeparator key={`sep-${i}`} />;
          if ("heading" in item) return <DropdownMenuLabel key={`head-${i}`}>{item.heading}</DropdownMenuLabel>;
          return (
            <DropdownMenuItem key={item.id ?? i} variant={item.destructive ? "destructive" : "default"} disabled={item.disabled} onSelect={item.onSelect}>
              {item.icon}
              {item.label}
            </DropdownMenuItem>
          );
        })}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export { MenuButton };
