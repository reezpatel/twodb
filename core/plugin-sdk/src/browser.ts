import { PluginManifest } from "@twodb/plugin-protocol";

/** Browser microfrontend contract. The console shell owns navigation and host APIs. */
export interface ConsolePluginContext {
  pluginId: string;
  workspaceId: string;
  spaceIds: string[];
  userId: string;
  /** Host-owned plugin base route and current path relative to it. */
  basePath?: string;
  routePath?: string;
  call<T = unknown>(method: string, payload?: unknown): Promise<T>;
  /** Navigate inside this plugin's base route. External URLs are not accepted. */
  navigate(path: string): void;
}

export interface ConsolePluginView {
  mount(element: HTMLElement, context: ConsolePluginContext): void | (() => void);
  /** Optional in-place update for host route changes without reloading the module or losing UI state. */
  update?(context: ConsolePluginContext): void;
}

export type ConsolePluginModule = { default: ConsolePluginView } | ConsolePluginView;

export function isTrustedInternal(manifest: PluginManifest): boolean {
  return manifest.trust === "internal" && manifest.permissions.mode === "allow-all-internal";
}
