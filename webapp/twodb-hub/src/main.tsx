import { MutationCache, QueryCache, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { PluginProvider } from "@twodb/app-kit/hub";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router";
import { codeOf } from "./api/client.ts";
import { App } from "./App.tsx";
import { store } from "./parts/plugins.ts";
import { ToastProvider } from "./parts/toasts.tsx";
import "./styles.css";

/** The session has ended, so sign in and come back. */
function ended(e: unknown) {
  if (codeOf(e) !== "session.ended" || location.pathname === "/sign-in") return;
  location.replace("/sign-in?back=" + encodeURIComponent(location.pathname));
}
const client = new QueryClient({
  queryCache: new QueryCache({ onError: ended }),
  mutationCache: new MutationCache({ onError: ended }),
  defaultOptions: { queries: { retry: (n, e) => n < 2 && codeOf(e) === "offline", staleTime: 5_000 } },
});

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <QueryClientProvider client={client}>
      <BrowserRouter>
        <ToastProvider>
          <PluginProvider pluginStore={store}>
            <App />
          </PluginProvider>
        </ToastProvider>
      </BrowserRouter>
    </QueryClientProvider>
  </StrictMode>,
);
