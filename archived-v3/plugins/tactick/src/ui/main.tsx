import type { ConsolePluginContext, ConsolePluginView } from "@twodb/plugin-sdk/browser";
import { createRoot } from "react-dom/client";
import { useSyncExternalStore } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { App } from "./App";
import "./plugin.css";

interface MountState {
  context: ConsolePluginContext;
}

/** React microfrontend lifecycle owned by the console's PluginOutlet. */
export const TactickConsoleView: ConsolePluginView = {
  mount(element: HTMLElement, initial: ConsolePluginContext) {
    let state: MountState = { context: initial };
    const listeners = new Set<() => void>();
    const subscribe = (listener: () => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    };
    const getSnapshot = () => state;
    const queryClient = new QueryClient({ defaultOptions: { queries: { staleTime: 15_000, refetchOnWindowFocus: true, retry: 1 } } });
    function MountedApp() {
      const current = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
      return (
        <QueryClientProvider client={queryClient}>
          <App context={current.context} />
        </QueryClientProvider>
      );
    }
    const root = createRoot(element);
    root.render(<MountedApp />);
    this.update = (next) => {
      state = { context: next };
      listeners.forEach((listener) => listener());
    };
    return () => {
      root.unmount();
      listeners.clear();
      element.replaceChildren();
    };
  },
};

export default TactickConsoleView;
