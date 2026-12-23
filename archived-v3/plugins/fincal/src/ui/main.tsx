import type { ConsolePluginContext, ConsolePluginView } from "@twodb/plugin-sdk/browser";
import { createRoot } from "react-dom/client";
import { useSyncExternalStore } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { FincalApp } from "./App";
import "./plugin.css";

interface MountState {
  context: ConsolePluginContext;
  /** the host only hands over `routePath`; `?account=` / `?peek=` are read from the URL */
  search: string;
}

/** React microfrontend lifecycle owned by the console's PluginOutlet. */
export const FincalConsoleView: ConsolePluginView = {
  mount(element: HTMLElement, initial: ConsolePluginContext) {
    let state: MountState = { context: initial, search: window.location.search };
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
          <FincalApp context={current.context} search={current.search} />
        </QueryClientProvider>
      );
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

export default FincalConsoleView;
