import type { ConsolePluginContext, ConsolePluginView } from "@twodb/plugin-sdk/browser";
import { createRoot } from "react-dom/client";
import { useSyncExternalStore } from "react";
import { LayerApp } from "./LayerApp";
import { setPluginId } from "./lib/layer-client";
import "./layer.css";

interface MountState {
  context: ConsolePluginContext;
  /** the host only hands over `routePath`; `?peek=` / other params are read from the URL */
  search: string;
}

/** React microfrontend lifecycle owned by the console's PluginOutlet. */
export const LayerConsoleView: ConsolePluginView = {
  mount(element: HTMLElement, initial: ConsolePluginContext) {
    setPluginId(initial.pluginId);
    let state: MountState = { context: initial, search: window.location.search };
    const listeners = new Set<() => void>();
    const subscribe = (listener: () => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    };
    const getSnapshot = () => state;
    function MountedApp() {
      const current = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
      return <LayerApp host={current.context} search={current.search} />;
    }
    const root = createRoot(element);
    root.render(<MountedApp />);
    this.update = (next) => {
      state = { context: next, search: window.location.search };
      listeners.forEach((listener) => listener());
    };
    return () => {
      root.unmount();
      listeners.clear();
      element.replaceChildren();
    };
  },
};

export default LayerConsoleView;

