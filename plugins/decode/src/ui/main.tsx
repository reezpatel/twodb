import type { ConsolePluginContext, ConsolePluginView } from "@twodb/plugin-sdk/browser";
import { createRoot } from "react-dom/client";
import { useSyncExternalStore } from "react";
import { App } from "./App.js";
import { bindHost } from "./lib/host.js";
import "./plugin.css";

/** React microfrontend lifecycle owned by the console's PluginOutlet. */
export const DecodeConsoleView: ConsolePluginView = {
  mount(element: HTMLElement, initial: ConsolePluginContext) {
    let context = initial;
    bindHost(context);
    const listeners = new Set<() => void>();
    const subscribe = (listener: () => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    };
    const getSnapshot = () => context;
    function RoutedDecodeApp() {
      const current = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
      return <App context={current} />;
    }
    const root = createRoot(element);
    root.render(<RoutedDecodeApp />);
    this.update = (next) => {
      context = next;
      bindHost(next);
      listeners.forEach((listener) => listener());
    };
    return () => {
      root.unmount();
      listeners.clear();
      element.replaceChildren();
    };
  },
};

export default DecodeConsoleView;
