import { Connected } from "@twodb/engage-ui";
import { useAccount } from "./data.ts";

/** Where Google returns. The signed-in session, not an already loaded Engage workspace, finishes it. */
export function EngageConnected() {
  return <Connected workspaces={useAccount().workspaces.map((w) => w.id)} />;
}

