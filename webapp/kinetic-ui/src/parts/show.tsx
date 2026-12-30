import { messageOf } from "@twodb/app-kit";
import { Alert, Chip, Skeleton, Stack } from "@twodb/blocks";
import type { UseQueryResult } from "@tanstack/react-query";
import type { ReactNode } from "react";
import type { RunState, WorkflowInfo } from "../api/kinetic.ts";
import { STATES } from "../lib/words.ts";

export const RunChip = ({ state }: { state: RunState }) => (
  <Chip readOnly dot size="sm" tone={STATES[state].tone}>
    {STATES[state].label}
  </Chip>
);
export function WorkflowChip({ w }: { w: Pick<WorkflowInfo, "active" | "paused" | "version"> }) {
  const [tone, label] = w.active ? (["success", "On"] as const) : w.paused ? (["warning", "Switched off"] as const) : w.version ? (["neutral", "Off"] as const) : (["neutral", "Draft"] as const);
  return (
    <Chip readOnly dot size="sm" tone={tone}>
      {label}
    </Chip>
  );
}
/** Shows a list once it is there. */
export function Ready<T>({ of, children }: { of: Pick<UseQueryResult<T>, "data" | "error" | "refetch">; children: (data: T) => ReactNode }) {
  if (of.data !== undefined) return <>{children(of.data)}</>;
  if (of.error)
    return (
      <Alert tone="danger" icon action={{ label: "Try again", onClick: () => void of.refetch() }}>
        {messageOf(of.error)}
      </Alert>
    );
  return (
    <Stack gap="md" role="status" aria-label="Loading">
      <Skeleton className="h-8" />
      <Skeleton className="h-80" />
    </Stack>
  );
}
