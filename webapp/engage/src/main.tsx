import { MutationCache, QueryCache, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { codeOf } from "@twodb/engage-ui";
import { codeOf as sessionCode } from "@twodb/session";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router";
import { App, toSignIn } from "./App.tsx";
import "./styles.css";

const code = (e: unknown) => codeOf(e) ?? sessionCode(e);
const ended = (e: unknown) => void (code(e) === "session.ended" && toSignIn());
/** Everything is only in memory; nothing of it is kept in the browser. */
const client = new QueryClient({
  queryCache: new QueryCache({ onError: ended }),
  mutationCache: new MutationCache({ onError: ended }),
  defaultOptions: { queries: { retry: (n, e) => n < 2 && code(e) === "offline", staleTime: 5_000, gcTime: 5 * 60_000, refetchOnWindowFocus: false } },
});

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <QueryClientProvider client={client}>
      <BrowserRouter basename="/engage">
        <App />
      </BrowserRouter>
    </QueryClientProvider>
  </StrictMode>,
);
