import { useToasts } from "@twodb/app-kit";
import type { Connection } from "../api/tworouter.ts";
import { useHost, useQuickAction } from "../host.ts";

/** Tries a connection and says how it went. */
export function useTest(c: Connection) {
  const host = useHost();
  const { toast } = useToasts();
  return useQuickAction(
    () => host.call("tworouter.connections.test", { id: c.id }),
    ["connections", "usage"],
    (r) => void (r.state === "works" ? toast("It works.") : toast(r.problem ?? "It does not work.", { tone: "error" })),
  );
}
