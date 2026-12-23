import type { PluginSummary as Plugin } from "./plugins/types";
import type { DemoControls } from "./PluginPage";
import { PluginPage } from "./PluginPage";
import { useRef } from "react";
import { pluginRoutePath } from "./plugin-route";

/**
 * Keep each visited plugin alive for this authenticated session. Hidden views
 * retain component/editor state and do not re-import or flash a loader on nav.
 * Workspace/version keys deliberately create a fresh, isolated view.
 */
export function PluginStack({
  plugins,
  active,
  hidden,
  workspaceId,
  spaceIds,
  spaces,
  userId,
  call,
  navigatePlugin,
  demo,
}: {
  plugins: Plugin[];
  active: string;
  hidden: boolean;
  workspaceId: string;
  spaceIds: string[];
  spaces: any[];
  userId: string;
  call: (pluginId: string, method: string, payload: unknown) => Promise<any>;
  navigatePlugin: (plugin: Plugin, path: string) => void;
  demo: DemoControls;
}) {
  const visited = useRef(new Set<string>());
  const routePaths = useRef(new Map<string, string>());
  const activePlugin = plugins.find((plugin) => plugin.id === active && plugin.ui);
  if (activePlugin && !hidden) visited.current.add(activePlugin.id);

  return (
    <div className="plugin-stack" hidden={hidden}>
      {plugins
        .filter((plugin) => plugin.ui && visited.current.has(plugin.id))
        .map((plugin) => {
          const selected = plugin.id === active && !hidden;
          const basePath = plugin.ui!.route.replace(/\/+$/, "");
          if (selected) {
            routePaths.current.set(plugin.id, pluginRoutePath(window.location.pathname, basePath, window.location.search, window.location.hash));
          }
          return (
            <div
              key={`${plugin.id}:${workspaceId}:${userId}:${plugin.assetVersion}`}
              className="plugin-stack-item"
              data-plugin-id={plugin.id}
              hidden={!selected}
            >
              <PluginPage
                plugin={plugin}
                routePath={routePaths.current.get(plugin.id) ?? "/"}
                workspaceId={workspaceId}
                spaceIds={spaceIds}
                spaces={spaces}
                userId={userId}
                call={call}
                navigatePlugin={navigatePlugin}
                demo={demo}
              />
            </div>
          );
        })}
    </div>
  );
}
