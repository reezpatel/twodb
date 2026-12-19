import * as React from "react";
import { ChevronDown, MoreHorizontal } from "lucide-react";
import { Button, type ButtonProps } from "../button/button";
import { ButtonGroup } from "../button-group/button-group";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "../../../ui/dropdown-menu/dropdown-menu";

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
  /** In split mode, a separate chevron attached to the right edge opens the menu. */
  trigger?: "single" | "split";
  /** Show a chevron after the label on a single trigger. */
  dropdownIcon?: boolean;
  /** Icon for the separate right-hand trigger. Defaults to a chevron. */
  menuIcon?: React.ReactNode;
  /** Optional action for the left side of a split trigger. The right side always opens the menu. */
  onAction?: () => void;
  "aria-label"?: string;
  align?: "start" | "center" | "end";
  contentClassName?: string;
  /** Optional rich dropdown content. Replaces the item list, useful for switches or grouped controls. */
  menuContent?: React.ReactNode;
  /** Optional rich dropdown content rendered above the item list. */
  menuHeader?: React.ReactNode;
  /** Optional rich dropdown content rendered below the item list. */
  menuFooter?: React.ReactNode;
  /** Control the dropdown to keep it open in documentation or compose it with other UI. */
  open?: boolean;
  defaultOpen?: boolean;
  onOpenChange?: (open: boolean) => void;
}

/** A button that opens a menu of actions. Icon-only by default (a "more" button); pass `children` for a labelled one. */
function MenuButton({
  items,
  children,
  icon,
  trigger = "single",
  dropdownIcon = false,
  menuIcon = <ChevronDown />,
  onAction,
  variant = "ghost",
  size,
  align = "end",
  contentClassName,
  open,
  defaultOpen,
  onOpenChange,
  menuContent,
  menuHeader,
  menuFooter,
  "aria-label": ariaLabel = "More actions",
  ...props
}: MenuButtonProps) {
  const iconOnly = children === undefined || children === null;
  const resolvedSize = size ?? (iconOnly ? "iconSm" : "sm");
  const menuSize = size ?? "sm";
  const iconSize = menuSize === "xs" || menuSize === "sm" ? "iconSm" : menuSize === "iconSm" ? "iconSm" : "iconMd";
  return (
    <DropdownMenu open={open} defaultOpen={defaultOpen} onOpenChange={onOpenChange}>
      {trigger === "split" ? (
        <ButtonGroup className={props.className}>
          <Button data-slot="menu-button" variant={variant} size={resolvedSize} disabled={props.disabled} loading={props.loading} onClick={onAction}>
            {icon}
            {children}
          </Button>
          <DropdownMenuTrigger asChild>
            <Button data-slot="menu-button-dropdown" variant={variant} size={iconSize} disabled={props.disabled} aria-label={ariaLabel}>
              {menuIcon}
            </Button>
          </DropdownMenuTrigger>
        </ButtonGroup>
      ) : (
        <DropdownMenuTrigger asChild>
          <Button data-slot="menu-button" variant={variant} size={resolvedSize} aria-label={iconOnly ? ariaLabel : undefined} {...props}>
            {iconOnly ? (
              (icon ?? <MoreHorizontal />)
            ) : (
              <>
                {icon}
                {children}
                {dropdownIcon ? <ChevronDown aria-hidden className="ms-1" /> : null}
              </>
            )}
          </Button>
        </DropdownMenuTrigger>
      )}
      <DropdownMenuContent align={align} className={contentClassName}>
        {menuContent ?? (
          <>
            {menuHeader}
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
            {menuFooter}
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export { MenuButton };
