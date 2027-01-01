import { useState, type ReactNode } from "react";
import { ChevronRight } from "lucide-react";
import { cn } from "../utils";
import { Button } from "../button";
import { IconButton } from "../icon-button";
import type { SidebarAction, SidebarItem, SidebarStatusProps } from "./types";
import { SidebarRow } from "./SidebarRow";

export interface SidebarItemListProps {
  items: SidebarItem[];
  activeId?: string | null;
  onSelect?: (item: SidebarItem) => void;
  depth?: number;
}

/** Recursive item list. Expansion stays uncontrolled unless supplied by the item data. */
function SidebarItemList({ items, activeId, onSelect, depth = 0 }: SidebarItemListProps) {
  return (
    <>
      {items.map((item) => (
        <SidebarTreeItem key={item.id} item={item} activeId={activeId} onSelect={onSelect} depth={depth} />
      ))}
    </>
  );
}

function SidebarTreeItem({
  item,
  activeId,
  onSelect,
  depth,
}: {
  item: SidebarItem;
  activeId?: string | null;
  onSelect?: (item: SidebarItem) => void;
  depth: number;
}) {
  const [expanded, setExpanded] = useState(item.defaultExpanded ?? false);
  const isExpanded = item.expanded ?? expanded;
  const hasChildren = Boolean(item.children?.length);
  const setOpen = (next: boolean) => {
    if (item.expanded === undefined) setExpanded(next);
    item.onExpandedChange?.(next);
  };
  const active = item.active ?? item.id === activeId;

  return (
    <div data-slot="business-sidebar-item">
      <SidebarRow
        id={item.id}
        label={item.label}
        description={item.description}
        icon={item.icon}
        media={item.media}
        leading={item.leading}
        meta={item.meta}
        badge={item.badge}
        trailing={item.trailing}
        shortcut={item.shortcut}
        href={item.href}
        active={active}
        variant={item.variant}
        disabled={item.disabled}
        depth={item.depth ?? depth}
        expanded={isExpanded}
        hasChildren={hasChildren}
        onToggle={hasChildren ? () => setOpen(!isExpanded) : undefined}
        onSelect={() => {
          item.onSelect?.(item);
          onSelect?.(item);
        }}
        onDoubleClick={() => item.onDoubleClick?.(item)}
        actions={item.actions}
        actionsPinned={item.actionsPinned}
        onRename={item.onRename ? (label) => item.onRename?.(label, item) : undefined}
        autoEdit={item.autoEdit}
        onEditEnd={item.onEditEnd}
        onDelete={item.onDelete ? () => item.onDelete?.(item) : undefined}
        drop={item.dropPosition}
        title={typeof item.label === "string" ? item.label : undefined}
        rowProps={item.rowProps}
      />
      {hasChildren ? (
        // Children stay mounted so the 0fr → 1fr grid-row transition can animate height; `inert` keeps them out of tab order while closed.
        <div
          data-slot="business-sidebar-children"
          data-state={isExpanded ? "open" : "closed"}
          inert={!isExpanded}
          className={cn(
            "grid transition-[grid-template-rows,opacity] duration-200 ease-out motion-reduce:transition-none",
            isExpanded ? "grid-rows-[1fr] opacity-100" : "grid-rows-[0fr] opacity-0",
          )}
        >
          <div className="min-h-0 overflow-hidden">
            <SidebarItemList items={item.children ?? []} activeId={activeId} onSelect={onSelect} depth={depth + 1} />
          </div>
        </div>
      ) : null}
    </div>
  );
}

export interface SidebarHeaderProps {
  title: string;
  logo?: ReactNode;
  actions?: SidebarAction[];
}

/** Sidebar brand/title and optional actions. The application shell owns the page banner. */
function SidebarHeader({ title, logo, actions }: SidebarHeaderProps) {
  return (
    <div data-slot="business-sidebar-header" className="flex min-h-8 shrink-0 items-center justify-between gap-2 pb-2">
      <div className="flex min-w-0 flex-1 items-center gap-2">
        {logo ? <span role="presentation" className="shrink-0 [&_img]:size-6 [&_img]:rounded-md">{logo}</span> : null}
        <span className="typ-heading-6 min-w-0 flex-1 truncate leading-5">{title}</span>
      </div>
      <SidebarActions actions={actions} />
    </div>
  );
}

/** Consistent icon action used by headers and collapsible section headings. */
function SidebarActions({ actions, hover = false }: { actions?: SidebarAction[]; hover?: boolean }) {
  if (!actions?.length) return null;
  return (
    <span className={cn("flex shrink-0 items-center gap-1", hover && "opacity-0 transition-opacity focus-within:opacity-100 group-hover/section:opacity-100 pointer-coarse:opacity-100")}>
      {actions.map((action) => (
        <span role="presentation" key={action.id ?? action.label} className="relative inline-flex">
          <Button
            type="button"
            variant="ghost"
            size="iconSm"
            aria-label={action.label}
            title={action.label}
            disabled={action.disabled}
            onClick={action.onClick}
          >
            {action.icon}
          </Button>
          {action.dot ? (
            <span role="presentation" aria-label="Has notifications" className="pointer-events-none absolute right-0.5 top-0.5 size-1.5 rounded-full bg-primary ring-2 ring-card" />
          ) : null}
        </span>
      ))}
    </span>
  );
}

export interface SidebarSectionProps extends SidebarStatusProps {
  id?: string;
  label?: ReactNode;
  icon?: ReactNode;
  active?: boolean;
  href?: string;
  badge?: ReactNode;
  actions?: SidebarAction[];
  actionsPinned?: boolean;
  /** Custom section action content, such as a PopoverMenu trigger. */
  actionContent?: ReactNode;
  collapsible?: boolean;
  defaultExpanded?: boolean;
  expanded?: boolean;
  onExpandedChange?: (expanded: boolean) => void;
  /** Expand on primary selection instead of toggling it closed. */
  expandOnSelect?: boolean;
  onSelect?: () => void;
  items?: SidebarItem[];
  activeId?: string | null;
  onSelectItem?: (item: SidebarItem) => void;
  children?: ReactNode;
}

/** Labelled, optionally selectable/collapsible section shared by trees, resources, and simple navigation. */
function SidebarSection({
  id,
  label,
  icon,
  active,
  href,
  badge,
  actions,
  actionsPinned = false,
  actionContent,
  collapsible = false,
  defaultExpanded = true,
  expanded,
  onExpandedChange,
  expandOnSelect = false,
  onSelect,
  items = [],
  activeId,
  onSelectItem,
  children,
  loading,
  loadingContent,
  error,
  empty,
}: SidebarSectionProps) {
  const [uncontrolledExpanded, setUncontrolledExpanded] = useState(defaultExpanded);
  const isExpanded = expanded ?? uncontrolledExpanded;
  const labelId = `business-sidebar-section-${id ?? String(label ?? "items")}`.replace(/[^a-zA-Z0-9_-]/g, "-");
  const toggle = () => {
    const next = !isExpanded;
    if (expanded === undefined) setUncontrolledExpanded(next);
    onExpandedChange?.(next);
  };
  const select = () => {
    if (expandOnSelect && !isExpanded) {
      if (expanded === undefined) setUncontrolledExpanded(true);
      onExpandedChange?.(true);
    }
    onSelect?.();
  };
  const hasItems = Boolean(children || items.length);

  return (
    <section aria-labelledby={label ? labelId : undefined} data-slot="business-sidebar-section" data-active={active || undefined} className="group/section flex flex-col gap-0.5">
      {label ? (
        <div className="flex min-h-7 items-center gap-0.5 pr-1">
          {collapsible ? (
            <IconButton
              label={isExpanded ? `Collapse ${typeof label === "string" ? label : "section"}` : `Expand ${typeof label === "string" ? label : "section"}`}
              size="sm"
              className="size-5 [&_svg]:stroke-1"
              onClick={toggle}
              aria-expanded={isExpanded}
              aria-controls={`${labelId}-content`}
            >
              <ChevronRight className={cn("transition-transform", isExpanded && "rotate-90")} />
            </IconButton>
          ) : null}
          {href ? (
            <a
              id={labelId}
              href={href}
              onClick={select}
              className="typ-caption-strong flex min-w-0 flex-1 items-center gap-1.5 rounded px-1.5 py-1 [&_svg]:stroke-1 uppercase tracking-wider outline-none focus-visible:outline-2 focus-visible:outline-ion-deep"
            >
              {icon}
              <span role="presentation" className="typ-caption-strong truncate">{label}</span>
            </a>
          ) : onSelect ? (
            <button
              id={labelId}
              type="button"
              onClick={select}
              className="typ-caption-strong flex min-w-0 flex-1 items-center gap-1.5 rounded px-1.5 py-1 [&_svg]:stroke-1 text-left uppercase tracking-wider outline-none focus-visible:outline-2 focus-visible:outline-ion-deep"
            >
              {icon}
              <span role="presentation" className="typ-caption-strong truncate">{label}</span>
            </button>
          ) : (
            <h2
              id={labelId}
              className={cn("typ-caption-strong min-w-0 flex-1 truncate px-1.5 uppercase tracking-wider ", !collapsible && "pl-2.5")}
            >
              {label}
            </h2>
          )}
          {badge !== undefined ? <span className="typ-caption  ">{badge}</span> : null}
          <SidebarActions actions={actions} hover={!actionsPinned} />
          {actionContent ? (
            <span role="presentation" className="opacity-0 transition-opacity focus-within:opacity-100 group-hover/section:opacity-100 pointer-coarse:opacity-100">{actionContent}</span>
          ) : null}
        </div>
      ) : null}
      {isExpanded ? (
        <div id={`${labelId}-content`} className="flex flex-col gap-0.5">
          {loading ? <SidebarHint>{loadingContent ?? "Loading…"}</SidebarHint> : null}
          {error ? (
            <div role="alert" className="typ-danger px-2.5 py-1 ">
              {error}
            </div>
          ) : null}
          <SidebarItemList items={items} activeId={activeId} onSelect={onSelectItem} />
          {children}
          {!loading && !error && !hasItems ? <SidebarHint>{empty ?? "No items yet"}</SidebarHint> : null}
        </div>
      ) : null}
    </section>
  );
}

/** Small neutral hint used for empty groups and lightweight status text. */
function SidebarHint({ children }: { children: ReactNode }) {
  return (
    <div data-slot="business-sidebar-hint" className="typ-caption px-2.5 py-1 ">
      {children}
    </div>
  );
}

export { SidebarActions, SidebarHeader, SidebarHint, SidebarItemList, SidebarSection };
