import { LayoutDashboard, PanelLeft, PanelLeftClose, Plug } from "lucide-react";
import { AppShell, AppShellBody, AppShellContent, AppShellHeader, AppShellMain, Button, Sidebar, type SidebarSectionData } from "@twodb/blocks";
import type { ReactNode } from "react";
import type { Connection } from "../../../lib/router-client.js";

export interface ShellChromeProps {
  connections: Connection[];
  activeId: string;
  onSelect: (id: string) => void;
  navOpen: boolean;
  onToggleNav: () => void;
  /** Overlay sheet visibility changes (backdrop click / Escape below lg). */
  onNavOpenChange: (open: boolean) => void;
  header: ReactNode;
  /** Optional right-docked panel (connection detail) beside AppShellMain. */
  sidebar?: ReactNode;
  children: ReactNode;
}

/** Dumb chrome — nav (Dashboard + one entry per connection) and the shared header. The console owns
 * identity, workspace switching, sign-out and install, so none of that lives here. */
export function ShellChrome(props: ShellChromeProps) {
  const sections: SidebarSectionData[] = [
    { id: "overview", label: "Overview", items: [{ id: "dashboard", label: "Dashboard", icon: <LayoutDashboard /> }] },
    { id: "connections", label: "Connections", items: props.connections.map((c) => ({ id: c.name, label: c.name, icon: <Plug /> })) },
  ];

  return (
    <AppShell height="viewport" frame="card">
      <AppShellBody>
        <Sidebar
          title="TwoRouter"
          variant="responsive"
          open={props.navOpen}
          onOpenChange={props.onNavOpenChange}
          defaultWidth={240}
          minWidth={200}
          maxWidth={360}
          sections={sections}
          activeId={props.activeId}
          onSelect={(item) => props.onSelect(item.id)}
        />
        <AppShellMain>
          <AppShellHeader className="h-14 gap-2 border-b border-outline px-4 sm:gap-3 sm:px-6">
            <Button type="button" variant="ghost" size="iconSm" onClick={props.onToggleNav} aria-label={props.navOpen ? "Hide navigation" : "Show navigation"}>
              {props.navOpen ? <PanelLeftClose aria-hidden /> : <PanelLeft aria-hidden />}
            </Button>
            <div className="flex min-w-0 flex-1 items-center gap-2 sm:gap-3">{props.header}</div>
          </AppShellHeader>
          <AppShellContent>{props.children}</AppShellContent>
        </AppShellMain>
        {props.sidebar}
      </AppShellBody>
    </AppShell>
  );
}
