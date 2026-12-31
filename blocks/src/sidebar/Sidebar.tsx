import type { ComponentProps, ReactNode } from "react";
import { SidePanel } from "../panel";
import { cn } from "../utils";
import type { SidebarAction, SidebarItem, SidebarSearchConfig, SidebarSectionData, SidebarStatusProps, SidebarTab } from "./types";
import { SidebarHeader, SidebarItemList, SidebarSection } from "./SidebarSection";
import { SidebarSearch } from "./SidebarSearch";
import { SidebarTabs } from "./SidebarTabs";

export interface SidebarProps extends Omit<ComponentProps<typeof SidePanel>, "title" | "children" | "side" | "onSelect">, SidebarStatusProps {
  title: string;
  /** Optional product logo displayed before the title. */
  logo?: ReactNode;
  actions?: SidebarAction[];
  tabs?: SidebarTab[];
  activeTab?: string;
  onTabChange?: (tab: string) => void;
  iconOnlyTabs?: boolean;
  search?: SidebarSearchConfig;
  /** Optional custom content between tabs/search and the scrolling body. */
  toolbar?: ReactNode;
  sections?: SidebarSectionData[];
  /** A flat item list can be used without defining a section. */
  items?: SidebarItem[];
  activeId?: string | null;
  onSelect?: (item: SidebarItem) => void;
  footerItems?: SidebarItem[];
  footer?: ReactNode;
  /** Compose custom sections/rows instead of, or in addition to, data-driven content. */
  children?: ReactNode;
  contentClassName?: string;
}

/**
 * Consolidated business navigation for plugin shells and list/detail scenes.
 * Domain data and callbacks stay in the plugin; the shared frame, sections and rows live here.
 */
function Sidebar({
  title,
  logo,
  actions,
  tabs,
  activeTab,
  onTabChange,
  iconOnlyTabs,
  search,
  toolbar,
  sections = [],
  items = [],
  activeId,
  onSelect,
  footerItems = [],
  footer,
  children,
  loading,
  loadingContent,
  error,
  empty,
  className,
  contentClassName,
  defaultWidth = 256,
  minWidth = 200,
  maxWidth = 480,
  resizable = true,
  ...panelProps
}: SidebarProps) {
  const hasBody = Boolean(sections.length || items.length || children);
  return (
    <SidePanel
      side="left"
      aria-label={typeof title === "string" ? title : "Navigation"}
      defaultWidth={defaultWidth}
      minWidth={minWidth}
      maxWidth={maxWidth}
      resizable={resizable}
      className={cn("bg-card", className)}
      {...panelProps}
    >
      <div className="flex h-full min-h-0 w-full flex-col p-3">
        {title ? <SidebarHeader title={title} logo={logo} actions={actions} /> : null}
        {tabs?.length && activeTab !== undefined ? (
          <SidebarTabs tabs={tabs} value={activeTab} onChange={onTabChange ?? (() => undefined)} iconOnly={iconOnlyTabs} />
        ) : null}
        {search ? <SidebarSearch {...search} /> : null}
        {toolbar ? <div className="shrink-0 pb-2">{toolbar}</div> : null}
        <div
          data-slot="business-sidebar-content"
          onFocus={(event) => { const target = event.target; target.scrollIntoView({ block: "nearest", inline: "nearest" }); requestAnimationFrame(() => target.scrollIntoView({ block: "nearest", inline: "nearest" })); }}
          className={cn("flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto py-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden", contentClassName)}
        >
          {loading ? <div className="typ-caption px-2.5 py-1 ">{loadingContent ?? "Loading…"}</div> : null}
          {error ? (
            <div role="alert" className="typ-danger px-2.5 py-1 ">
              {error}
            </div>
          ) : null}
          {items.length ? <SidebarItemList items={items} activeId={activeId} onSelect={onSelect} /> : null}
          {sections.map((section) => (
            <SidebarSection
              key={section.id}
              {...section}
              onSelect={section.onSelect ? () => section.onSelect?.(section) : undefined}
              activeId={activeId}
              onSelectItem={onSelect}
            />
          ))}
          {children}
          {!loading && !error && !hasBody ? (empty ?? <div className="typ-caption px-2.5 py-1 ">No items yet</div>) : null}
        </div>
        {footerItems.length || footer ? (
          <div data-slot="business-sidebar-footer" className="mt-auto flex shrink-0 flex-col gap-0.5 border-t border-outline/50 pt-3">
            <SidebarItemList items={footerItems} activeId={activeId} onSelect={onSelect} />
            {footer}
          </div>
        ) : null}
      </div>
    </SidePanel>
  );
}

export { Sidebar };
