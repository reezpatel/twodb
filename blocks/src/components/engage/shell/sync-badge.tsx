import React from "react";
import { CloudOff, Pause, RefreshCw, TriangleAlert, Check } from "lucide-react";
import { Badge } from "../../design-elements/atoms/badge/badge";
import type { SyncState } from "../engage-types";

const META: Record<SyncState, { label: string; tone: "success" | "info" | "danger" | "neutral" | "warning"; icon: React.ReactNode }> = {
  synced: { label: "Synced", tone: "success", icon: <Check /> },
  syncing: { label: "Syncing", tone: "info", icon: <RefreshCw className="animate-spin" /> },
  error: { label: "Needs attention", tone: "danger", icon: <TriangleAlert /> },
  paused: { label: "Paused", tone: "neutral", icon: <Pause /> },
  offline: { label: "Offline", tone: "warning", icon: <CloudOff /> },
};

export interface SyncBadgeProps {
  state: SyncState;
  size?: "sm" | "md";
}

/** Account or device sync state as a compact badge. */
export function SyncBadge({ state, size = "sm" }: SyncBadgeProps) {
  const m = META[state];
  return (
    <Badge tone={m.tone} size={size} icon={m.icon}>
      {m.label}
    </Badge>
  );
}
