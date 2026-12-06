import { useEffect, useState } from "react";
import { NavSidebar, NavSidebarToggle } from "@twodb/blocks";
import { KeyRound, Package } from "lucide-react";
import { ApiKeysPage } from "./ApiKeysPage";
import { PluginInfoPage } from "./PluginInfoPage";
import type { PluginSummary, RpcInvoker } from "./types";

export function PluginSettings({
  plugins,
  plugin,
  source,
  installing,
  restarting,
  reinstalling,
  lifecycleAction,
  busy,
  call,
  onSourceChange,
  onInstall,
  onRestart,
  onReinstall,
  onLifecycle,
  onSelect,
  section,
  workspaceId,
  spaces,
  canManageKeys,
  onSection,
  workspaces,
  user,
  spacesReady,
  onWorkspaceChange,
}: {
  plugins: PluginSummary[];
  plugin?: PluginSummary;
  source: string;
  installing: boolean;
  restarting: boolean;
  reinstalling: boolean;
  lifecycleAction: "start" | "stop" | null;
  busy: boolean;
  call: RpcInvoker;
  onSourceChange: (source: string) => void;
  onInstall: () => Promise<boolean>;
  onRestart: (plugin: PluginSummary) => Promise<void>;
  onReinstall: (plugin: PluginSummary) => Promise<void>;
  onLifecycle: (plugin: PluginSummary, action: "start" | "stop") => Promise<void>;
  onSelect: (plugin: PluginSummary) => void;
  /** "api-keys" shows the workspace API keys page instead of a plugin. */
  section?: string;
  workspaceId: string;
  spaces: Array<{ id: string; name: string }>;
  canManageKeys: boolean;
  onSection: (section: string) => void;
  workspaces: Array<{ workspace_id: string; name: string }>;
  user: { id: string; name: string };
  spacesReady: boolean;
  onWorkspaceChange: (workspaceId: string) => void;
}) {
  const [sidebarOpen, setSidebarOpen] = useState(() => window.matchMedia("(min-width: 1024px)").matches);
  useEffect(() => {
    const media = window.matchMedia("(min-width: 1024px)");
    const update = () => setSidebarOpen(media.matches);
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, []);
  return (
    <div className="settings-layout">
      <NavSidebar
        variant="responsive"
        open={sidebarOpen}
        onOpenChange={setSidebarOpen}
        defaultWidth={232}
        minWidth={200}
        maxWidth={300}
        resizable={false}
        className="settings-sidebar"
        activeId={section === "api-keys" ? "__api-keys" : plugin?.id}
        groups={[
          { heading: "Workspace", items: [{ id: "__api-keys", title: "API keys", icon: KeyRound }] },
          {
            heading: "Plugins",
            items: plugins.map((item) => ({
              id: item.id,
              title: item.name,
              icon: Package,
              badge: item.status !== "active" ? "!" : undefined,
            })),
          },
        ]}
        onSelect={(id) => {
          if (id === "__api-keys") {
            onSection("api-keys");
            setSidebarOpen(false);
            return;
          }
          const selected = plugins.find((item) => item.id === id);
          if (selected) onSelect(selected);
          setSidebarOpen(false);
        }}
      />
      <section className="settings-content" aria-label="Plugin settings">
        <div className="settings-mobile-nav">
          <NavSidebarToggle open={sidebarOpen} onToggle={() => setSidebarOpen((current) => !current)} />
          <span>Settings</span>
          <span aria-hidden>/</span>
          <strong>{plugin?.name ?? "Plugins"}</strong>
        </div>
        {section === "api-keys" ? (
          <ApiKeysPage workspaceId={workspaceId} spaces={spaces} plugins={plugins} canManage={canManageKeys} />
        ) : plugin ? (
          <PluginInfoPage
            key={plugin.id}
            plugin={plugin}
            user={user}
            workspaces={workspaces}
            workspaceId={workspaceId}
            spaces={spaces}
            spacesReady={spacesReady}
            source={source}
            installing={installing}
            restarting={restarting}
            reinstalling={reinstalling}
            lifecycleAction={lifecycleAction}
            busy={busy}
            call={call}
            onSourceChange={onSourceChange}
            onInstall={onInstall}
            onRestart={onRestart}
            onReinstall={onReinstall}
            onLifecycle={onLifecycle}
            onWorkspaceChange={onWorkspaceChange}
          />
        ) : (
          <div className="plugin-info-state settings-empty">
            <Package size={22} />
            <h1>{plugins.length ? "Plugin not found" : "No plugins installed"}</h1>
            <p>{plugins.length ? "Select a plugin from the sidebar." : "Install a plugin to inspect its RPC surface."}</p>
          </div>
        )}
      </section>
    </div>
  );
}
