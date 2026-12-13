import { Button } from "../../design-elements/atoms/button/button";
import { ButtonGroup } from "../../design-elements/atoms/button-group/button-group";
import type { SidebarTab } from "./types";

export interface SidebarTabsProps {
  tabs: SidebarTab[];
  value: string;
  onChange: (value: string) => void;
  iconOnly?: boolean;
  label?: string;
}

/** Optional view switcher built from the shared ButtonGroup and Button atoms. */
function SidebarTabs({ tabs, value, onChange, iconOnly = false, label = "Sidebar views" }: SidebarTabsProps) {
  return (
    <div data-slot="business-sidebar-tabs" className="mb-2 flex shrink-0">
      <ButtonGroup size="sm" aria-label={label}>
        {tabs.map((tab) => {
          const active = tab.value === value;
          const accessibleLabel = tab.title ?? (typeof tab.label === "string" ? tab.label : undefined);
          return (
            <Button
              key={tab.value}
              type="button"
              variant="secondary"
              active={active}
              size={iconOnly ? "iconSm" : "sm"}
              aria-label={iconOnly ? accessibleLabel : undefined}
              aria-pressed={active}
              title={accessibleLabel}
              onClick={() => onChange(tab.value)}
            >
              <span className="relative inline-flex shrink-0 items-center [&_svg]:[stroke-width:1.2]">
                {tab.icon}
                {tab.badge !== undefined && iconOnly ? (
                  <span className="absolute -right-2 -top-2 grid min-w-3.5 place-items-center rounded-full bg-primary px-0.5 text-[9px] leading-3.5 text-primary-foreground">
                    {tab.badge}
                  </span>
                ) : null}
              </span>
              {!iconOnly ? tab.label : null}
              {!iconOnly && tab.badge !== undefined ? <span className="text-[10px] text-ink-muted">{tab.badge}</span> : null}
            </Button>
          );
        })}
      </ButtonGroup>
    </div>
  );
}

export { SidebarTabs };
