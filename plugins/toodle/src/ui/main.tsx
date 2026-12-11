import type { ConsolePluginContext, ConsolePluginView } from "@twodb/plugin-sdk/browser";
import { createRoot } from "react-dom/client";
import { useSyncExternalStore } from "react";
import { PluginSurface } from "@twodb/blocks";
import { ToodleClient } from "./lib/chat-client";
import { ChatProvider } from "./lib/chat-context";
import { Chat } from "./routes/chat/Chat";
import "./plugin.css";

/** React microfrontend lifecycle owned by the console's PluginOutlet. */
export const ToodleConsoleView: ConsolePluginView = {
  mount(element: HTMLElement, initial: ConsolePluginContext) {
    let context = initial;
    const listeners = new Set<() => void>();
    const subscribe = (listener: () => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    };
    const getSnapshot = () => context;
    function RoutedToodleApp() {
      const current = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
      const client = new ToodleClient(current);
      return (
        <PluginSurface>
          <ChatProvider client={client} myUserId={current.userId} myUserName="you">
            <Chat />
          </ChatProvider>
        </PluginSurface>
      );
    }
    const root = createRoot(element);
    root.render(<RoutedToodleApp />);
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

export default ToodleConsoleView;
