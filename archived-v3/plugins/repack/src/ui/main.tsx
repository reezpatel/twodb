import type { ConsolePluginContext, ConsolePluginView } from "@twodb/plugin-sdk/browser";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { bindHost } from "./lib/api";
import "./plugin.css";

/**
 * React microfrontend lifecycle owned by the console's PluginOutlet. The UI keeps its own hash routes
 * (`/repack#/items/…`) so printed QR deep links (`…/repack#/c/K7QM2X`) open straight onto the scanned code.
 */
const RepackConsoleView: ConsolePluginView = {
  mount(element: HTMLElement, initial: ConsolePluginContext) {
    bindHost(initial);
    const host = document.createElement("div");
    host.className = "repack-plugin";
    element.replaceChildren(host);
    const root = createRoot(host);
    root.render(<App />);
    return () => {
      root.unmount();
      element.replaceChildren();
    };
  },
  update(context) {
    bindHost(context);
  },
};

export default RepackConsoleView;
