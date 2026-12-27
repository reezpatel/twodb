import { useId, useState, type ReactNode } from "react";
import { ChevronRight, MoreHorizontal, Pencil, Trash2 } from "lucide-react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "../utils";
import { Button } from "../button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "../../compound/dropdown-menu";
import { IconButton } from "../icon-button";
import { Input } from "../input";
import type { SidebarItem, SidebarItemVariant } from "./types";

const sidebarRowVariants = cva("group/row relative flex min-w-0 items-start rounded-sm transition-colors", {
  variants: {
    variant: {
      compact: "min-h-8",
      detailed: "min-h-12",
      status: "min-h-9",
    },
    active: {
      true: "bg-stone typ-body",
      false: "typ-hint hover:bg-paper-grid hover:typ-body",
    },
    drop: {
      none: "",
      before: "before:absolute before:inset-x-1 before:top-0 before:h-0.5 before:rounded-full before:bg-ion-deep",
      inside: "bg-ion/20 ring-[0.5px] ring-inset ring-ion-deep",
      after: "after:absolute after:inset-x-1 after:bottom-0 after:h-0.5 after:rounded-full after:bg-ion-deep",
    },
    disabled: {
      true: "pointer-events-none opacity-45",
      false: "",
    },
  },
  defaultVariants: { variant: "compact", active: false, drop: "none", disabled: false },
});

const trailingVariants = cva("ml-auto flex min-w-0 shrink items-center justify-end gap-1 self-center", {
  variants: {
    variant: {
      compact: "min-h-7",
      detailed: "min-h-9",
      status: "min-h-7",
    },
  },
  defaultVariants: { variant: "compact" },
});

export interface SidebarRowProps extends VariantProps<typeof sidebarRowVariants> {
  id?: string;
  label: ReactNode;
  description?: ReactNode;
  icon?: ReactNode;
  media?: ReactNode;
  leading?: ReactNode;
  meta?: ReactNode;
  badge?: ReactNode;
  trailing?: ReactNode;
  shortcut?: string;
  href?: string;
  active?: boolean;
  depth?: number;
  expanded?: boolean;
  hasChildren?: boolean;
  onToggle?: () => void;
  /** `newTab`: with Ctrl, Cmd or Shift. */
  onSelect?: (newTab: boolean) => void;
  onDoubleClick?: () => void;
  actions?: ReactNode;
  actionsPinned?: boolean;
  onRename?: (label: string) => void;
  /** Mount with the inline rename editor already open (e.g. a freshly created row). */
  autoEdit?: boolean;
  /** Fires when the inline editor closes, whether committed or cancelled. */
  onEditEnd?: () => void;
  onDelete?: () => void;
  renameLabel?: string;
  itemLabel?: string;
  title?: string;
  className?: string;
  rowProps?: SidebarItem["rowProps"];
}

function disclosure(expanded: boolean, hasChildren: boolean, onToggle: (() => void) | undefined, label: string) {
  if (!hasChildren) return <span aria-hidden className="size-5 shrink-0 self-center" />;
  return (
    <IconButton
      label={expanded ? `Collapse ${label}` : `Expand ${label}`}
      size="sm"
      className="size-5 shrink-0 self-center"
      onClick={(event) => {
        event.stopPropagation();
        onToggle?.();
      }}
    >
      <ChevronRight className={cn("transition-transform", expanded && "rotate-90")} />
    </IconButton>
  );
}

/**
 * Shared plugin navigation row: compact links, rich two-line resources, or status rows.
 * Disclosure and primary selection are intentionally independent so a parent can open and expand.
 */
function SidebarRow({
  id,
  label,
  description,
  icon,
  media,
  leading,
  meta,
  badge,
  trailing,
  shortcut,
  href,
  active = false,
  variant = "compact",
  depth = 0,
  drop = "none",
  disabled = false,
  expanded = false,
  hasChildren = false,
  onToggle,
  onSelect,
  onDoubleClick,
  actions,
  actionsPinned = false,
  onRename,
  autoEdit = false,
  onEditEnd,
  onDelete,
  renameLabel = "Rename",
  itemLabel,
  title,
  className,
  rowProps,
}: SidebarRowProps) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [editingState, setEditingState] = useState(autoEdit);
  const editing = editingState;
  const setEditing = (next: boolean) => {
    setEditingState(next);
    if (!next) onEditEnd?.();
  };
  const [draft, setDraft] = useState(typeof label === "string" ? label : "");
  const accessibleLabel = itemLabel ?? (typeof label === "string" ? label : "sidebar item");
  const inputId = useId();
  const currentVariant: SidebarItemVariant = variant ?? "compact";
  const hasBuiltInMenu = Boolean(onRename || onDelete);
  const visibleActions = actionsPinned || menuOpen;

  const commitRename = () => {
    const next = draft.trim();
    setEditing(false);
    if (next && next !== label) onRename?.(next);
    else setDraft(typeof label === "string" ? label : "");
  };

  const select = (e: { ctrlKey: boolean; metaKey: boolean; shiftKey: boolean }) => {
    if (!disabled) onSelect?.(e.ctrlKey || e.metaKey || e.shiftKey);
  };

  const primaryContent = (
    <>
      {media ? (
        <span role="presentation" className="flex shrink-0 self-center" data-slot="sidebar-row-media">
          {media}
        </span>
      ) : null}
      {!media && icon ? (
        <span
          className={cn("flex shrink-0 self-center typ-hint [&_svg]:size-4 [&_svg]:stroke-1", currentVariant === "detailed" && "mt-0.5 self-start")}
          data-slot="sidebar-row-icon"
        >
          {icon}
        </span>
      ) : null}
      <span role="presentation" className="flex min-w-0 flex-1 flex-col justify-center gap-0.5">
        <span role="presentation" className="flex min-w-0 items-center gap-1.5">
          <span className="typ-body truncate leading-4">{label}</span>
          {meta ? (
            <span role="presentation" className="flex min-w-0 shrink flex-wrap items-center justify-end gap-1" data-slot="sidebar-row-meta">
              {meta}
            </span>
          ) : null}
        </span>
        {description ? <span className="typ-caption truncate leading-4 ">{description}</span> : null}
      </span>
    </>
  );

  const primaryProps = {
    "aria-current": active ? ("page" as const) : undefined,
    "aria-label": accessibleLabel,
    "data-row-open": "",
    className: cn(
      "flex min-w-0 flex-1 items-center gap-2 rounded-sm px-1.5 text-left outline-none focus-visible:outline-2 focus-visible:outline-ion-deep",
      currentVariant === "compact" ? "min-h-8 py-1" : currentVariant === "detailed" ? "min-h-12 py-2" : "min-h-9 py-1.5",
    ),
    title,
    onDoubleClick,
  };

  if (editing) {
    return (
      <div className={cn(sidebarRowVariants({ variant, active, drop, disabled }), "p-1", className)} style={{ paddingLeft: `${depth * 14 + 4}px` }}>
        <label htmlFor={inputId} className="sr-only">
          {renameLabel} {accessibleLabel}
        </label>
        <Input
          id={inputId}
          autoFocus
          onFocus={(event) => event.currentTarget.select()}
          size="sm"
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          onBlur={commitRename}
          onKeyDown={(event) => {
            if (event.key === "Enter") commitRename();
            if (event.key === "Escape") {
              event.preventDefault();
              setDraft(typeof label === "string" ? label : "");
              setEditing(false);
            }
          }}
        />
      </div>
    );
  }

  return (
    <div
      id={id}
      data-slot="business-sidebar-row"
      data-active={active || undefined}
      data-variant={currentVariant}
      {...rowProps}
      className={cn(
        sidebarRowVariants({ variant: variant ?? "compact", active: active ?? false, drop: drop ?? "none", disabled: disabled ?? false }),
        rowProps?.className,
        className,
      )}
    >
      <div className="flex min-w-0 flex-1 items-center" style={{ paddingLeft: `${depth * 14}px` }}>
        {leading ? <span role="presentation" className="flex shrink-0 self-center">{leading}</span> : null}
        {hasChildren || onToggle ? disclosure(expanded, hasChildren, onToggle, accessibleLabel) : null}
        {href ? (
          <a {...primaryProps} href={href} aria-disabled={disabled || undefined} onClick={select}>
            {primaryContent}
          </a>
        ) : (
          <Button
            {...primaryProps}
            type="button"
            variant="ghost"
            size="compact"
            align="start"
            disabled={disabled ?? false}
            onClick={select}
            className={cn(
              primaryProps.className,
              "typ-body h-auto min-w-0 flex-1 border-transparent bg-transparent hover:bg-transparent active:translate-y-0",
            )}
          >
            {primaryContent}
          </Button>
        )}
      </div>
      <span className={cn(trailingVariants({ variant: currentVariant }), "pr-2")}>
        {shortcut ? (
          <kbd className="typ-code hidden rounded border border-outline bg-paper px-1 py-0.5 group-hover/row:inline-flex">
            {shortcut}
          </kbd>
        ) : null}
        {badge !== undefined && badge !== null ? (
          <span
            className={cn(
              "typ-caption min-w-4 text-center leading-4 ",
              (actions || hasBuiltInMenu) && (visibleActions ? "hidden" : "group-hover/row:hidden group-focus-within/row:hidden"),
            )}
          >
            {badge}
          </span>
        ) : null}
        {trailing ? <span role="presentation" className="flex shrink-0 items-center">{trailing}</span> : null}
        {actions ? (
          <span
            className={cn("items-center gap-0.5", visibleActions ? "flex" : "hidden group-hover/row:flex group-focus-within/row:flex")}
            data-slot="sidebar-row-actions"
          >
            {actions}
          </span>
        ) : null}
        {hasBuiltInMenu ? (
          <span className={cn("items-center", visibleActions ? "flex" : "hidden group-hover/row:flex group-focus-within/row:flex")}>
            <DropdownMenu open={menuOpen} onOpenChange={setMenuOpen}>
              <DropdownMenuTrigger asChild>
                <IconButton label={`${accessibleLabel} options`} size="sm" active={menuOpen}>
                  <MoreHorizontal />
                </IconButton>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-44" onCloseAutoFocus={(event) => event.preventDefault()}>
                {onRename ? (
                  <DropdownMenuItem
                    onSelect={() => {
                      setDraft(typeof label === "string" ? label : "");
                      setEditing(true);
                    }}
                  >
                    <Pencil /> {renameLabel}
                  </DropdownMenuItem>
                ) : null}
                {onDelete ? (
                  <DropdownMenuItem variant="destructive" onSelect={onDelete}>
                    <Trash2 /> Delete
                  </DropdownMenuItem>
                ) : null}
              </DropdownMenuContent>
            </DropdownMenu>
          </span>
        ) : null}
      </span>
    </div>
  );
}

export { SidebarRow, sidebarRowVariants };
