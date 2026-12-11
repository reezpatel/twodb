import type { ConnectorInstance } from "./toolkit-client.js";

export type StatusTone = "neutral" | "danger" | "success" | "warning";

/** One place for how an instance's status looks (table badge, dot, instance page). */
export function instanceStatus(i: Pick<ConnectorInstance, "enabled" | "healthStatus">): { label: string; tone: StatusTone; dot: "ok" | "warn" | "err" | "idle" } {
  if (!i.enabled) return { label: "disabled", tone: "neutral", dot: "idle" };
  switch (i.healthStatus) {
    case "error":
      return { label: "error", tone: "danger", dot: "err" };
    case "action_required":
      return { label: "action required", tone: "warning", dot: "warn" };
    case "running":
      return { label: "running", tone: "success", dot: "ok" };
    case "stopped":
      return { label: "stopped", tone: "neutral", dot: "idle" };
    case "ok":
      return { label: "connected", tone: "success", dot: "ok" };
    default:
      return { label: "unchecked", tone: "warning", dot: "warn" };
  }
}
