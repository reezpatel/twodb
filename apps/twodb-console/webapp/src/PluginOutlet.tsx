import { useEffect, useRef, useState } from "react";
import type { ConsolePluginContext, ConsolePluginView } from "@twodb/plugin-sdk/browser";

export interface PluginOutletProps extends ConsolePluginContext {
  basePath: string;
  routePath: string;
  assetVersion: string;
  styles?: string;
}

/** Dynamic host loader. Route changes update the mounted view; identity/version changes remount it. */
export function PluginOutlet(props: PluginOutletProps) {
  const root = useRef<HTMLDivElement>(null);
  const view = useRef<ConsolePluginView | null>(null);
  const latest = useRef(props);
  latest.current = props;
  if (view.current && (view.current as any).update) (view.current as any).update(props);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let disposed = false;
    let cleanup: void | (() => void);
    let style: HTMLLinkElement | undefined;
    setLoading(true);
    setError(null);
    void (async () => {
      try {
        const initial = latest.current;
        const version = encodeURIComponent(initial.assetVersion);
        if (initial.styles) {
          style = document.createElement("link");
          style.rel = "stylesheet";
          style.href = `/plugin-assets/${encodeURIComponent(initial.pluginId)}/ui.css?v=${version}`;
          style.dataset.twodbPlugin = initial.pluginId;
          document.head.appendChild(style);
          await new Promise<void>((resolve, reject) => {
            style!.onload = () => resolve();
            style!.onerror = () => reject(new Error("Unable to load plugin styles"));
          });
        }
        if (disposed) return;
        const module = await import(/* @vite-ignore */ `/plugin-assets/${encodeURIComponent(initial.pluginId)}/ui.js?v=${version}`);
        if (disposed || !root.current) return;
        const loaded = (module.default ?? module) as ConsolePluginView;
        if (!loaded || typeof loaded.mount !== "function" || !root.current) throw new Error("Invalid ConsolePluginView module");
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
      style?.remove();
    };
  }, [props.pluginId, props.workspaceId, JSON.stringify(props.spaceIds), props.userId, props.assetVersion]);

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
