import { CenteredPage, Text } from "@twodb/blocks";
import { codeOf, type Kernel } from "@twodb/app-kit/lib";
import { rpc } from "@twodb/session";
import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import "./styles.css";

/** Old standalone addresses remain useful now that Unpack is a hub plugin. */
function LegacyUnpack() {
  const [error, setError] = useState<unknown>();
  useEffect(() => {
    let live = true;
    void (async () => {
      try {
        const account = await rpc("kernel.account", {}) as Kernel.AccountInfo;
        if (!live) return;
        let remembered = null;
        try { remembered = localStorage.getItem("unpack-workspace"); } catch { /* storage may be disabled */ }
        const asked = new URLSearchParams(location.search).get("workspace") ?? remembered;
        const workspace = account.workspaces.find((item) => item.id === asked) ?? account.workspaces.find((item) => item.is_default) ?? account.workspaces[0];
        if (!workspace) { location.replace("/workspaces"); return; }
        const suffix = location.hash.startsWith("#/") ? location.hash.slice(1) : location.pathname.slice("/unpack".length);
        const params = new URLSearchParams(location.search);
        params.delete("workspace");
        location.replace(`/w/${workspace.id}/unpack${suffix === "/" ? "" : suffix}${params.size ? `?${params}` : ""}${location.hash.startsWith("#/") ? "" : location.hash}`);
      } catch (reason) {
        if (codeOf(reason) === "session.ended") location.replace(`/sign-in?back=${encodeURIComponent(`${location.pathname}${location.search}${location.hash}`)}`);
        else if (live) setError(reason);
      }
    })();
    return () => { live = false; };
  }, []);
  return <CenteredPage title="Unpack"><Text>{error ? "Unpack could not be opened. Refresh to try again." : "Opening Unpack in your workspace…"}</Text></CenteredPage>;
}
createRoot(document.getElementById("root")!).render(<LegacyUnpack />);
