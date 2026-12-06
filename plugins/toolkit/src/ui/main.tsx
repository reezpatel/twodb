import type { ConsolePluginContext, ConsolePluginView } from "@twodb/plugin-sdk/browser";
import { createRoot } from "react-dom/client";
import { useSyncExternalStore } from "react";
import { ToolkitApp } from "./ToolkitApp.js";
import "./plugin.css";

/** React microfrontend lifecycle owned by the console's PluginOutlet. */
export const ToolkitConsoleView: ConsolePluginView = {
  mount(element: HTMLElement, initial: ConsolePluginContext) {
    let context = initial;
    const listeners = new Set<() => void>();
    const subscribe = (listener: () => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    };
    const getSnapshot = () => context;
    function RoutedToolkitApp() {
      const current = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
      return <ToolkitApp context={current} />;
    }
    const root = createRoot(element);
    root.render(<RoutedToolkitApp />);
    this.update = (next) => {
      context = next;
      listeners.forEach((listener) => listener());
    };
    return () => {
      root.unmount();
      listeners.clear();
      element.replaceChildren();
    };
  },
};

export default ToolkitConsoleView;

