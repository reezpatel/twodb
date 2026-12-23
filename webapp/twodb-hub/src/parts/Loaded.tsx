import type { UseQueryResult } from "@tanstack/react-query";
import { Alert, Text } from "@twodb/blocks";
import type { ReactNode } from "react";
import { messageOf } from "../api/client.ts";

/** Shows data once it is there. */
export function Loaded<T>({ of, children }: { of: UseQueryResult<T>; children: (data: T) => ReactNode }) {
  if (of.data !== undefined) return <>{children(of.data)}</>;
  if (of.error)
    return (
      <Alert tone="danger" icon action={{ label: "Try again", onClick: () => void of.refetch() }}>
        {messageOf(of.error)}
      </Alert>
    );
  return <Text variant="muted">Loading…</Text>;
}
