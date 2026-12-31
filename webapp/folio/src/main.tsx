import { codeOf, type Kernel } from "@twodb/app-kit/lib";
import { forwardedAddress } from "@twodb/folio-ui/hub/routes";
import { CenteredPage, Text } from "@twodb/blocks";
import { rpc } from "@twodb/session";
import { StrictMode, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import "./styles.css";

/** The workspace that the old standalone Folio website used last. */
function last() {
  try { return localStorage.getItem("folio-workspace"); } catch { return null; }
}
/** Old `/folio/<space>/...` links remain useful now that Folio is inside the hub. */
function Forward() {
  const [error, setError] = useState<unknown>();
  useEffect(() => {
    let live = true;
    void (async () => {
      try {
        const account = await rpc("kernel.account", {}) as Kernel.AccountInfo;
        if (!live) return;
        const asked = new URLSearchParams(location.search).get("workspace") ?? last();
        const workspace = account.workspaces.find((w) => w.id === asked) ?? account.workspaces.find((w) => w.is_default) ?? account.workspaces[0];
        if (!workspace) return location.replace("/");
        location.replace(forwardedAddress(location.pathname, location.search, location.hash, workspace.id));
      } catch (e) {
        if (codeOf(e) === "session.ended") location.replace(`/sign-in?back=${encodeURIComponent(location.pathname + location.search + location.hash)}`);
        else if (live) setError(e);
      }
    })();
    return () => { live = false; };
  }, []);
  return <CenteredPage title="Folio"><Text>{error ? "Folio could not be opened. Load the page again." : "Opening Folio in your workspace…"}</Text></CenteredPage>;
}

createRoot(document.getElementById("root")!).render(<StrictMode><Forward /></StrictMode>);
