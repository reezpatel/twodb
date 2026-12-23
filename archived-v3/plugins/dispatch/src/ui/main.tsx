import type { ConsolePluginContext, ConsolePluginView } from "@twodb/plugin-sdk/browser";
import { createRoot } from "react-dom/client";
import { useSyncExternalStore } from "react";
import { DispatchApp } from "./DispatchApp.js";
import "./plugin.css";

/** React microfrontend lifecycle owned by the console's PluginOutlet. */
export const DispatchConsoleView: ConsolePluginView = {
  mount(element: HTMLElement, initial: ConsolePluginContext) {
    let context = initial;
    const listeners = new Set<() => void>();
    const subscribe = (listener: () => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    };
    const getSnapshot = () => context;
    function RoutedDispatchApp() {
      const current = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
      return <DispatchApp context={current} />;
    }
    const root = createRoot(element);
    root.render(<RoutedDispatchApp />);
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

export default DispatchConsoleView;
