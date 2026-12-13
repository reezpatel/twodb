import { Download, LogOut, PanelLeft, PanelLeftClose, Plug, Server, TerminalSquare, Wrench } from "lucide-react";
import type { ReactNode } from "react";
import { AppShell, AppShellBody, AppShellContent, AppShellHeader, AppShellMain, Button, Sidebar, type SidebarSectionData } from "@twodb/blocks";
import type { ConnectorInstance, McpServer } from "../lib/toolkit-client.js";

export interface ShellChromeProps {
  instances: ConnectorInstance[];
  mcpServers: McpServer[];
  activeId: string;
  onSelect: (id: string) => void;
  userName: string;
  onSignOut?: () => void;
  canInstall?: boolean;
  onInstall?: () => void;
  navOpen: boolean;
  onNavOpenChange: (open: boolean) => void;
  onToggleNav: () => void;
  /** Page title + actions, rendered in the header row. */
  header: ReactNode;
  children: ReactNode;
}

/** Dumb chrome — responsive nav (docked on lg+, sheet below) + the shared app header. Overview pages, one entry per
 * connector instance and per MCP server; Install + Sign out live in the footer. */
export function ShellChrome(props: ShellChromeProps) {
  const sections: SidebarSectionData[] = [
    {
      id: "overview",
      label: "Overview",
      items: [
        { id: "connectors", label: "Connectors", icon: <Plug /> },
        { id: "mcp", label: "MCP servers", icon: <Server /> },
        { id: "twodb", label: "TwoDB tools", icon: <TerminalSquare /> },
      ],
    },
    ...(props.instances.length > 0
      ? [{ id: "instances", label: "Instances", items: props.instances.map((i) => ({ id: `instance:${i.id}`, label: i.name, icon: <Plug /> })) }]
      : []),
    ...(props.mcpServers.length > 0
      ? [{ id: "mcp-instances", label: "MCP", items: props.mcpServers.map((s) => ({ id: `mcp:${s.id}`, label: s.name, icon: <Wrench /> })) }]
      : []),
  ];

  return (
    <AppShell height="viewport">
      <AppShellBody>
        <Sidebar
          title={props.userName || "Toolkit"}
          variant="responsive"
          open={props.navOpen}
          onOpenChange={props.onNavOpenChange}
          sections={sections}
          footerItems={[
            ...(props.canInstall ? [{ id: "install", label: "Install app", icon: <Download /> }] : []),
            ...(props.onSignOut ? [{ id: "logout", label: "Sign out", icon: <LogOut /> }] : []),
          ]}
          activeId={props.activeId}
          onSelect={(item) => {
            if (item.id === "logout") return props.onSignOut?.();
            if (item.id === "install") return props.onInstall?.();
            props.onSelect(item.id);
          }}
        />
        <AppShellMain>
          <AppShellHeader size="lg" inset="wide" bordered>
            <Button type="button" variant="ghost" size="iconSm" onClick={props.onToggleNav} aria-label={props.navOpen ? "Hide navigation" : "Show navigation"}>
              {props.navOpen ? <PanelLeftClose aria-hidden /> : <PanelLeft aria-hidden />}
            </Button>
            {props.header}
          </AppShellHeader>
          <AppShellContent>{props.children}</AppShellContent>
        </AppShellMain>
      </AppShellBody>
    </AppShell>
  );
}
