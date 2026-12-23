import { PluginSurface, Toaster } from "@twodb/blocks";
import { dismiss, useToasts } from "./lib/toast";
import { Frame } from "./shell/Frame";
import { Routes } from "./shell/Routes";
import { ScanProvider } from "./scanner/ScanProvider";

/**
 * Scanner provider → responsive frame → hash routes.
 * Sign-in is handled outside, by RequireTwoDbAuth in main.tsx (central TwoDB login).
 */
export function App() {
  const toasts = useToasts();
  return (
    <PluginSurface>
      <ScanProvider>
        <Frame>
          <Routes />
        </Frame>
        <Toaster toasts={toasts} onDismiss={(id) => typeof id === "number" && dismiss(id)} />
      </ScanProvider>
    </PluginSurface>
  );
}
