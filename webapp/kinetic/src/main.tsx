import { CenteredPage, Text } from "@twodb/blocks";
import { rpc } from "@twodb/session";
import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { codeOf, type Kernel } from "@twodb/app-kit/lib";
import "./styles.css";

/** The one that was open before Kinetic was in the hub. */
function last() {
  try {
    return localStorage.getItem("kinetic-workspace");
  } catch {
    return null;
  }
}
/** Old Kinetic addresses remain useful now that the app is registered inside the hub. */
export function LegacyKinetic() {
  const [error, setError] = useState<unknown>();
  useEffect(() => {
    let live = true;
    const forward = async () => {
      try {
        const account = await rpc("kernel.account", {}) as Kernel.AccountInfo;
        if (!live) return;
        const asked = new URLSearchParams(location.search).get("workspace") ?? last();
        const workspace = account.workspaces.find((item) => item.id === asked) ?? account.workspaces.find((item) => item.is_default) ?? account.workspaces[0];
        if (!workspace) { location.replace("/workspaces"); return; }
        const suffix = location.pathname.slice("/kinetic".length);
        const target = `/w/${workspace.id}/kinetic${suffix === "/" ? "" : suffix}`;
        const params = new URLSearchParams(location.search);
        params.delete("workspace");
        location.replace(`${target}${params.size ? `?${params}` : ""}${location.hash}`);
      } catch (reason) {
        if (codeOf(reason) === "session.ended") {
          location.replace(`/sign-in?back=${encodeURIComponent(`${location.pathname}${location.search}${location.hash}`)}`);
        } else if (live) setError(reason);
      }
    };
    void forward();
    return () => { live = false; };
  }, []);
  return <CenteredPage title="Kinetic"><Text>{error ? "Kinetic could not be opened. Refresh to try again." : "Opening Kinetic in your workspace…"}</Text></CenteredPage>;
}

createRoot(document.getElementById("root")!).render(<LegacyKinetic />);
