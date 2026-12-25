import { messageOf } from "@twodb/app-kit";
import { Alert, Button, Stack, Text } from "@twodb/blocks";
import type { ReactNode } from "react";

interface Query {
  data?: { pages: unknown[] };
  error: unknown;
  hasNextPage: boolean;
  isFetchingNextPage: boolean;
  refetch: () => unknown;
  fetchNextPage: () => unknown;
}
/** What a long list shows around its entries: loading, an error, nothing, more. */
export function Listing({ of, empty, isEmpty, children }: { of: Query; empty: ReactNode; isEmpty: boolean; children: ReactNode }) {
  if (!of.data)
    return (
      <Stack padding="md">
        {of.error ? (
          <Alert tone="danger" icon action={{ label: "Try again", onClick: () => void of.refetch() }}>
            {messageOf(of.error)}
          </Alert>
        ) : (
          <Text variant="muted">Loading…</Text>
        )}
      </Stack>
    );
  if (isEmpty && !of.hasNextPage) return <>{empty}</>;
  return (
    <>
      {children}
      {of.hasNextPage ? (
        <Stack align="center" padding="md">
          <Button variant="secondary" loading={of.isFetchingNextPage} onClick={() => void of.fetchNextPage()}>
            Show more
          </Button>
        </Stack>
      ) : null}
    </>
  );
}
