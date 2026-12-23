import type { ConsolePluginContext, ConsolePluginView } from "@twodb/plugin-sdk/browser";
import { createRoot } from "react-dom/client";
import { useSyncExternalStore } from "react";
import { EngageApp } from "./EngageApp";
import "./plugin.css";

export const EngageConsoleView: ConsolePluginView = {
  mount(element: HTMLElement, initial: ConsolePluginContext) {
    let context = initial;
    const listeners = new Set<() => void>();
    const subscribe = (listener: () => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    };
    const getSnapshot = () => context;
    function RoutedEngageApp() {
      const current = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
      return <EngageApp host={current} />;
    }
    const root = createRoot(element);
    root.render(<RoutedEngageApp />);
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
export default EngageConsoleView;
