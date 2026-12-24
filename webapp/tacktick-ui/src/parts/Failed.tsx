import type { UseQueryResult } from "@tanstack/react-query";
import { messageOf } from "@twodb/app-kit";
import { Alert, Stack } from "@twodb/blocks";

/** Something could not be read. */
export function Failed({ of }: { of: Pick<UseQueryResult, "error" | "refetch"> }) {
  return (
    <Stack padding="md">
      <Alert tone="danger" icon action={{ label: "Try again", onClick: () => void of.refetch() }}>
        {messageOf(of.error)}
      </Alert>
    </Stack>
  );
}
