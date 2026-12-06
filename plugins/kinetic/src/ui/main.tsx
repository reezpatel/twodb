import type { ConsolePluginContext, ConsolePluginView } from "@twodb/plugin-sdk/browser";
import { createRoot } from "react-dom/client";
import { useSyncExternalStore } from "react";
import { KineticProvider } from "./lib/kinetic-context";
import { KineticApp } from "./KineticApp";

/** React microfrontend lifecycle owned by the console's PluginOutlet. */
export const KineticConsoleView: ConsolePluginView = {
  mount(element: HTMLElement, initial: ConsolePluginContext) {
    let context = initial;
    const listeners = new Set<() => void>();
    const subscribe = (listener: () => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    };
    const getSnapshot = () => context;
    function RoutedKineticApp() {
      const current = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
      return (
        <KineticProvider host={current}>
          <div className="kinetic-plugin">
            <KineticApp />
          </div>
        </KineticProvider>
      );
    }
    const root = createRoot(element);
    root.render(<RoutedKineticApp />);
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

export default KineticConsoleView;
