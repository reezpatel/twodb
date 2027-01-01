import { PanelLeft } from "lucide-react";
import * as React from "react";
import { Breadcrumb, type BreadcrumbItem } from "../src/breadcrumb";
import { IconButton } from "../src/icon-button";
import { AppShell, AppShellBody, AppShellContent, AppShellHeader, AppShellMain } from "../src/shell";
import { BottomBar, type BottomBarItem } from "../src/bottom-bar";
import { Sidebar, type SidebarProps } from "../src/sidebar";
import { useLargeViewport } from "../src/use-large-viewport";

export interface SidebarShellProps {
  /** The menu. Whether it is open is up to the shell. */
  sidebar: Omit<SidebarProps, "open" | "onOpenChange" | "mode" | "variant">;
  /** Where the user is. The page itself comes last. */
  way: BreadcrumbItem[];
  /** At the right of the header. */
  actions?: React.ReactNode;
  /** On a large screen. On a small one the menu is closed at first. */
  defaultOpen?: boolean;
  /** At the right of the page and its header, from the very top to the bottom, such as a `Drawer` with `mode="push"`. */
  aside?: React.ReactNode;
  /** On a small screen, replace the sidebar with this navigation. The desktop sidebar is unchanged. */
  bottomBar?: { label: string; items: BottomBarItem[] } | React.ReactElement;
  /** `hidden` keeps a workspace fixed; its list/detail panes scroll independently. */
  contentScroll?: "auto" | "hidden";
  children: React.ReactNode;
}

/** An app with a menu at the left and a header, whose first button shows and hides the menu. On a small screen the menu is above the page, unless bottomBar replaces it. */
export function SidebarShell({ sidebar, way, actions, defaultOpen = true, aside, bottomBar, contentScroll = "auto", children }: SidebarShellProps) {
  const large = useLargeViewport();
  // Two of them, so that a narrow window does not forget what was chosen in a wide one.
  const [docked, setDocked] = React.useState(defaultOpen);
  const [floating, setFloating] = React.useState(false);
  const [open, setOpen] = large ? [docked, setDocked] : [floating, setFloating];
  return (
    <AppShell>
      <AppShellBody>
        {!large && bottomBar ? null : <Sidebar
          {...sidebar}
          mode={large ? "push" : "overlay"}
          open={open}
          onOpenChange={setOpen}
          onSelect={(item) => {
            // One with others below it may only show them.
            if (!item.children?.length) setFloating(false);
            sidebar.onSelect?.(item);
          }}
        />}
        <AppShellMain>
          <AppShellHeader bordered size="lg">
            {!large && bottomBar ? (
              sidebar.logo ? (
                <span role="presentation" className="shrink-0 [&_img]:size-6 [&_img]:rounded-md [&_svg]:size-5">
                  {sidebar.logo}
                </span>
              ) : (
                <div className="typ-body-bold min-w-0 truncate">
                  <Breadcrumb items={way.slice(0, 1)} />
                </div>
              )
            ) : (
              <IconButton label={open ? "Hide menu" : "Show menu"} aria-expanded={open} size={large ? "md" : "lg"} onClick={() => setOpen(!open)}>
                <PanelLeft />
              </IconButton>
            )}
            <div className="min-w-0 flex-1">
              <Breadcrumb items={way} />
            </div>
            {actions}
          </AppShellHeader>
          <AppShellContent className={contentScroll === "hidden" ? "overflow-hidden" : undefined}>{children}</AppShellContent>
        </AppShellMain>
        {aside}
      </AppShellBody>
      {!large && bottomBar ? (React.isValidElement(bottomBar) ? bottomBar : <BottomBar {...bottomBar} />) : null}
    </AppShell>
  );
}
