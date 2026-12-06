import type { ConnectorInstance } from "./toolkit-client.js";

export type StatusTone = "neutral" | "danger" | "success" | "warning";

/** One place for how an instance's status looks (table badge, dot, instance page). */
export function instanceStatus(i: Pick<ConnectorInstance, "enabled" | "healthStatus">): { label: string; tone: StatusTone; dot: string } {
  if (!i.enabled) return { label: "disabled", tone: "neutral", dot: "bg-stone-400" };
  switch (i.healthStatus) {
    case "error":
      return { label: "error", tone: "danger", dot: "bg-destructive" };
    case "action_required":
      return { label: "action required", tone: "warning", dot: "bg-warning" };
    case "running":
      return { label: "running", tone: "success", dot: "bg-emerald-500" };
    case "stopped":
      return { label: "stopped", tone: "neutral", dot: "bg-stone-400" };
    case "ok":
      return { label: "connected", tone: "success", dot: "bg-emerald-500" };
    default:
      return { label: "unchecked", tone: "warning", dot: "bg-warning" };
  }
}
