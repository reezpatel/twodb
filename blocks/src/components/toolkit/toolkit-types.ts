import type { BadgeTone } from "../design-elements/atoms/badge/badge";

export type ConnectionState = { label: string; tone: BadgeTone; dot: "ok" | "warn" | "err" | "idle" };

export interface ScopeValue {
  all: boolean;
  ids: string[];
}

export const scopeLabel = (s: ScopeValue) => (s.all ? "All spaces" : `${s.ids.length} space${s.ids.length === 1 ? "" : "s"}`);
export const agentsLabel = (ids: string[]) => (ids.length === 0 ? "All agents" : `${ids.length} agent${ids.length === 1 ? "" : "s"}`);
