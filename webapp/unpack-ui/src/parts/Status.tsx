import { EmptyState, Stack, Text } from "@twodb/blocks";
import { PackageOpen, RotateCw } from "lucide-react";
import { Button } from "@twodb/blocks";
import type { ReactNode } from "react";

export function Loading({ children = "Opening your inventory…" }: { children?: ReactNode }) {
  return (
    <Stack direction="row" align="center" justify="center" gap="sm" padding="lg" role="status">
      <PackageOpen aria-hidden className="size-5 animate-pulse text-ink-muted" />
      <Text variant="muted">{children}</Text>
    </Stack>
  );
}

export function Problem({ error, retry }: { error: unknown; retry?: () => void }) {
  const text = error instanceof Error ? error.message : "Something went wrong.";
  return <EmptyState icon={<PackageOpen />} title="We couldn’t load this" description={text} action={retry ? <Button variant="secondary" onClick={retry}><RotateCw /> Try again</Button> : undefined} />;
}
