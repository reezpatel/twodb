import { startWebsite } from "@twodb/app-kit/web";
import { GuestPage, hasUnsaved, Layers } from "@twodb/layers-ui";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { layersHost } from "./host.ts";
import "./styles.css";

// People with a secret link have no account, so nothing here may ask for one.
if (/^\/layers\/shared\/?$/.test(location.pathname))
  createRoot(document.getElementById("root")!).render(
    <StrictMode>
      <QueryClientProvider client={new QueryClient()}>
        <GuestPage />
      </QueryClientProvider>
    </StrictMode>,
  );
else startWebsite({ id: "layers", name: "Layers", host: layersHost, unsaved: hasUnsaved, screen: Layers });

