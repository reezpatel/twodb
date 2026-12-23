import type { ConsolePluginContext, ConsolePluginView } from "@twodb/plugin-sdk/browser";
import { createRoot } from "react-dom/client";
import { useSyncExternalStore } from "react";
import { useMemo } from "react";
import { createDriveClient } from "./lib/drive-client";
import { DriveProvider } from "./hooks/useDrive";
import { TwoDrive } from "./TwoDrive";
import "./plugin.css";

/** React microfrontend lifecycle owned by the console's PluginOutlet. */
export const TwoDriveConsoleView: ConsolePluginView = {
  mount(element: HTMLElement, initial: ConsolePluginContext) {
    let context = initial;
    const listeners = new Set<() => void>();
    const subscribe = (listener: () => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    };
    const getSnapshot = () => context;
    function HostedTwoDrive() {
      const current = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
      const client = useMemo(() => createDriveClient(current), [current]);
      return (
        <DriveProvider client={client}>
          <TwoDrive />
        </DriveProvider>
      );
    }
    const root = createRoot(element);
    root.render(<HostedTwoDrive />);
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

export default TwoDriveConsoleView;
