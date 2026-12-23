import { useEffect, useRef, useState } from "react";
import type { ConsolePluginContext, ConsolePluginModule, ConsolePluginView } from "@twodb/plugin-sdk/browser";

export interface PluginOutletProps extends ConsolePluginContext {
  basePath: string;
  routePath: string;
  assetVersion: string;
  styles?: string;
}

const modules = new Map<string, Promise<ConsolePluginView>>();
const styles = new Map<string, Promise<void>>();

export function pluginAssetUrl(pluginId: string, file: "ui.js" | "ui.css", assetVersion: string): string {
  return `/plugin-assets/${encodeURIComponent(pluginId)}/${file}?v=${encodeURIComponent(assetVersion)}`;
}

function loadModule(url: string): Promise<ConsolePluginView> {
  const existing = modules.get(url);
  if (existing) return existing;
  // The ESM URL is the module identity. Once loaded, changing routes or plugins
  // cannot cause another network import of this exact artifact.
  const pending = import(/* @vite-ignore */ url).then((module: ConsolePluginModule) => {
    const loaded = ("default" in module ? module.default : module) as ConsolePluginView;
    if (!loaded || typeof loaded.mount !== "function") throw new Error("Invalid ConsolePluginView module");
    return loaded;
  });
  modules.set(url, pending);
  void pending.catch(() => modules.delete(url));
  return pending;
}

function loadStyle(url: string, pluginId: string): Promise<void> {
  const existing = styles.get(url);
  if (existing) return existing;
  const link = document.createElement("link");
  link.rel = "stylesheet";
  link.href = url;
  link.dataset.twodbPlugin = pluginId;
  const pending = new Promise<void>((resolve, reject) => {
    link.onload = () => resolve();
    link.onerror = () => reject(new Error("Unable to load plugin styles"));
    document.head.appendChild(link);
  });
  styles.set(url, pending);
  void pending.catch(() => {
    styles.delete(url);
    link.remove();
  });
  return pending;
}

/** Reset browser-session artifacts when the authenticated session ends. */
export function resetPluginArtifacts() {
  modules.clear();
  for (const [url] of styles) document.querySelector<HTMLLinkElement>(`link[href="${CSS.escape(url)}"]`)?.remove();
  styles.clear();
}

/**
 * Dynamic host loader. A mounted view survives navigation and route/context
 * changes update it in place. Identity or artifact changes explicitly remount.
 */
export function PluginOutlet(props: PluginOutletProps) {
  const root = useRef<HTMLDivElement>(null);
  const view = useRef<ConsolePluginView | null>(null);
  const latest = useRef(props);
  latest.current = props;
  view.current?.update?.(props);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const spaceIds = JSON.stringify(props.spaceIds);

  useEffect(() => {
    let disposed = false;
    let cleanup: void | (() => void);
    setLoading(true);
    setError(null);
    const initial = latest.current;
    const version = initial.assetVersion;
    const moduleUrl = pluginAssetUrl(initial.pluginId, "ui.js", version);
    const styleUrl = initial.styles ? pluginAssetUrl(initial.pluginId, "ui.css", version) : undefined;
    void (async () => {
      try {
        const [loaded] = await Promise.all([loadModule(moduleUrl), ...(styleUrl ? [loadStyle(styleUrl, initial.pluginId)] : [])]);
        if (disposed || !root.current) return;
        view.current = loaded;
        cleanup = loaded.mount(root.current, latest.current);
      } catch (cause) {
        if (!disposed) setError(cause instanceof Error ? cause.message : "Unable to load plugin UI");
      } finally {
        if (!disposed) setLoading(false);
      }
    })();
    return () => {
      view.current = null;
      if (typeof cleanup === "function") cleanup();
    };
  }, [props.pluginId, props.workspaceId, spaceIds, props.userId, props.assetVersion]);

  return (
    <section className="plugin-outlet">
      <div ref={root} />
      {loading && <p className="plugin-status">Loading plugin…</p>}
      {error && (
        <p className="plugin-status" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}
