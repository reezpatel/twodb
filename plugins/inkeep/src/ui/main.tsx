import type { ConsolePluginContext, ConsolePluginView } from "@twodb/plugin-sdk/browser";
import { createRoot } from "react-dom/client";
import { useSyncExternalStore } from "react";
import { InkeepProvider } from "./state/InkeepProvider";
import { HeaderProvider } from "./shell/HeaderContext";
import { Inkeep } from "./Inkeep";
import "./plugin.css";

/** React microfrontend lifecycle owned by the console's PluginOutlet. */
export const InkeepConsoleView: ConsolePluginView = {
  mount(element: HTMLElement, initial: ConsolePluginContext) {
    let context = initial;
    const listeners = new Set<() => void>();
    const subscribe = (listener: () => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    };
    const getSnapshot = () => context;
    function MountedInkeep() {
      const current = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
      return (
        <InkeepProvider host={current}>
          <HeaderProvider>
            <Inkeep />
          </HeaderProvider>
        </InkeepProvider>
      );
    }
    const root = createRoot(element);
    root.render(<MountedInkeep />);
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

export default InkeepConsoleView;

