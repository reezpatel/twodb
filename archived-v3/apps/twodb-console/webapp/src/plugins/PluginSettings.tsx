import { useEffect, useState, type ReactNode } from "react";
import { Button, Sidebar, type SidebarSectionData } from "@twodb/blocks";
import { BookOpen, Boxes, HardDrive, KeyRound, Package, PackagePlus, PanelLeft, PanelLeftClose, Settings2 } from "lucide-react";
import { ApiKeysPage } from "./ApiKeysPage";
import { PluginInstallPage } from "./PluginInstallPage";
import { PluginInfoPage } from "./PluginInfoPage";
import { GeneralSettings } from "./GeneralSettings";
import type { PluginSummary, RpcInvoker } from "./types";

export function PluginSettings({
  plugins,
  plugin,
  source,
  installing,
  restarting,
  reinstalling,
  removing,
  lifecycleAction,
  busy,
  call,
  onSourceChange,
  onInstall,
  onRestart,
  onReinstall,
  onRemove,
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
  pwa,
  onInstallApp,
  onApplyUpdate,
  onPackagesChanged,
  canAdmin,
  builtin,
  builtinContent,
  onBuiltin,
}: {
  plugins: PluginSummary[];
  plugin?: PluginSummary;
  source: string;
  installing: boolean;
  restarting: boolean;
  reinstalling: boolean;
  removing: boolean;
  lifecycleAction: "start" | "stop" | null;
  busy: boolean;
  call: RpcInvoker;
  onSourceChange: (source: string) => void;
  onInstall: () => Promise<boolean>;
  onRestart: (plugin: PluginSummary) => Promise<void>;
  onReinstall: (plugin: PluginSummary) => Promise<void>;
  onRemove: (plugin: PluginSummary) => Promise<void>;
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
  pwa: { online: boolean; installed: boolean; canInstall: boolean; updateAvailable: boolean; applyingUpdate: boolean };
  onInstallApp: () => Promise<"accepted" | "dismissed" | "unavailable">;
  onApplyUpdate: () => void;
  onPackagesChanged: () => Promise<void>;
  /** Plugin administration (install/restart/…) is limited to owners and admins. */
  canAdmin: boolean;
  /** Console pages hosted inside settings: Spaces, Storage and API documentation. */
  builtin?: "spaces" | "storage" | "openapi" | null;
  builtinContent?: ReactNode;
  onBuiltin: (page: "spaces" | "storage" | "openapi") => void;
}) {
  const [sidebarOpen, setSidebarOpen] = useState(() => window.matchMedia("(min-width: 1024px)").matches);
  /** The sidebar only closes after a pick when it is an overlay (narrow screens); on desktop it is docked. */
  const closeIfOverlay = () => {
    if (!window.matchMedia("(min-width: 1024px)").matches) setSidebarOpen(false);
  };
  const builtinTitle = builtin === "spaces" ? "Spaces" : builtin === "storage" ? "Storage" : builtin === "openapi" ? "API documentation" : "";
  useEffect(() => {
    const media = window.matchMedia("(min-width: 1024px)");
    const update = () => setSidebarOpen(media.matches);
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, []);
  return (
    <div className="settings-layout">
      <Sidebar
        title="Settings"
        variant="responsive"
        open={sidebarOpen}
        onOpenChange={setSidebarOpen}
        defaultWidth={232}
        minWidth={200}
        maxWidth={300}
        resizable={false}
        className="settings-sidebar"
        activeId={
          builtin
            ? `__${builtin}`
            : section === "general"
              ? "__general"
              : section === "api-keys"
                ? "__api-keys"
                : section === "install"
                  ? "__install"
                  : plugin?.id
        }
        sections={
          [
            {
              id: "workspace",
              label: "Workspace",
              items: [
                { id: "__general", label: "General", icon: <Settings2 /> },
                { id: "__api-keys", label: "API keys", icon: <KeyRound /> },
                { id: "__spaces", label: "Spaces", icon: <Boxes /> },
                { id: "__storage", label: "Storage", icon: <HardDrive /> },
                { id: "__openapi", label: "API documentation", icon: <BookOpen /> },
                ...(canAdmin ? [{ id: "__install", label: "Add app", icon: <PackagePlus /> }] : []),
              ],
            },
            ...(canAdmin
              ? [
                  {
                    id: "plugins",
                    label: "Plugins",
                    items: plugins.map((item) => ({
                      id: item.id,
                      label: item.name,
                      icon: <Package />,
                      badge: item.status !== "active" ? "!" : undefined,
                    })),
                  },
                ]
              : []),
          ] satisfies SidebarSectionData[]
        }
        onSelect={({ id }) => {
          if (id === "__general") onSection("general");
          else if (id === "__api-keys") onSection("api-keys");
          else if (id === "__install") onSection("install");
          else if (id === "__spaces" || id === "__storage" || id === "__openapi") onBuiltin(id.slice(2) as "spaces" | "storage" | "openapi");
          else {
            const selected = plugins.find((item) => item.id === id);
            if (selected) onSelect(selected);
          }
          closeIfOverlay();
        }}
      />
      <section className="settings-content" aria-label="Plugin settings">
        <div className="settings-mobile-nav">
          <Button
            variant="ghost"
            size="iconSm"
            aria-label={sidebarOpen ? "Hide navigation" : "Show navigation"}
            onClick={() => setSidebarOpen((current) => !current)}
          >
            {sidebarOpen ? <PanelLeftClose /> : <PanelLeft />}
          </Button>
          <span>Settings</span>
          <span aria-hidden>/</span>
          <strong>
            {builtinTitle ||
              (section === "general" ? "General" : section === "api-keys" ? "API keys" : section === "install" ? "Add app" : (plugin?.name ?? "Plugins"))}
          </strong>
        </div>
        {builtin ? (
          builtinContent
        ) : section === "general" ? (
          <GeneralSettings {...pwa} onInstall={onInstallApp} onApplyUpdate={onApplyUpdate} canAdmin={canAdmin} onPackagesChanged={onPackagesChanged} />
        ) : section === "api-keys" ? (
          <ApiKeysPage workspaceId={workspaceId} spaces={spaces} plugins={plugins} canManage={canManageKeys} />
        ) : section === "install" ? (
          <PluginInstallPage source={source} installing={installing} onSourceChange={onSourceChange} onInstall={onInstall} />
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
            removing={removing}
            lifecycleAction={lifecycleAction}
            busy={busy}
            call={call}
            onSourceChange={onSourceChange}
            onInstall={onInstall}
            onRestart={onRestart}
            onReinstall={onReinstall}
            onRemove={onRemove}
            onLifecycle={onLifecycle}
            onWorkspaceChange={onWorkspaceChange}
          />
        ) : (
          <div className="plugin-info-state settings-empty">
            <Package size={22} />
            <h1>Plugin settings</h1>
            <p>Select General or a plugin from the sidebar.</p>
          </div>
        )}
      </section>
    </div>
  );
}
