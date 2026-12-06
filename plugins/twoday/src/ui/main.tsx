import type { ConsolePluginContext, ConsolePluginView } from "@twodb/plugin-sdk/browser";
import { createRoot } from "react-dom/client";
import { useSyncExternalStore } from "react";
import { TwoDay } from "./TwoDay";
import "./plugin.css";

/** React microfrontend lifecycle owned by the console's PluginOutlet. */
export const TwoDayConsoleView: ConsolePluginView = {
  mount(element: HTMLElement, initial: ConsolePluginContext) {
    let context = initial;
    const listeners = new Set<() => void>();
    const subscribe = (listener: () => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    };
    const getSnapshot = () => context;
    function RoutedTwoDayApp() {
      const current = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
      return <TwoDay host={current} />;
    }
    const root = createRoot(element);
    root.render(<RoutedTwoDayApp />);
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

export default TwoDayConsoleView;
