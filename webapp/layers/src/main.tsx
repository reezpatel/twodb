import { codeOf, type Kernel } from "@twodb/app-kit/lib";
import { CenteredPage, Text } from "@twodb/blocks";
import { GuestPage } from "@twodb/layers-ui";
import { rpc } from "@twodb/session";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { StrictMode, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import "./styles.css";

/** The one that was open before Layers was in the hub. */
function last() {
  try {
    return localStorage.getItem("layers-workspace");
  } catch {
    return null;
  }
}
/** Old addresses of Layers remain useful now that it is inside the hub. */
function Forward() {
  const [error, setError] = useState<unknown>();
  useEffect(() => {
    let live = true;
    void (async () => {
      try {
        const account = (await rpc("kernel.account", {})) as Kernel.AccountInfo;
        if (!live) return;
        const params = new URLSearchParams(location.search);
        const asked = params.get("workspace") ?? last();
        const workspace = account.workspaces.find((w) => w.id === asked) ?? account.workspaces.find((w) => w.is_default) ?? account.workspaces[0];
        if (!workspace) return location.replace("/workspaces");
        params.delete("workspace");
        const rest = location.pathname.slice("/layers".length).replace(/\/$/, "");
        location.replace(`/w/${workspace.id}/layers${rest}${params.size ? `?${params}` : ""}${location.hash}`);
      } catch (e) {
        if (codeOf(e) === "session.ended") location.replace(`/sign-in?back=${encodeURIComponent(location.pathname + location.search + location.hash)}`);
        else if (live) setError(e);
      }
    })();
    return () => void (live = false);
  }, []);
  return (
    <CenteredPage title="Layers">
      <Text>{error ? "Layers could not be opened. Load the page again." : "Opening Layers in your workspace…"}</Text>
    </CenteredPage>
  );
}

// People with a secret link have no account, so nothing there may ask for one.
createRoot(document.getElementById("root")!).render(
  <StrictMode>
    {/^\/layers\/shared\/?$/.test(location.pathname) ? (
      <QueryClientProvider client={new QueryClient()}>
        <GuestPage />
      </QueryClientProvider>
    ) : (
      <Forward />
    )}
  </StrictMode>,
);
