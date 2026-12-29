import { Alert, Badge, CenteredPage, EmptyState, Spinner, Stack, Text } from "@twodb/blocks";
import { messageOf } from "@twodb/app-kit/lib";
import type { ReactNode } from "react";
import { money } from "../lib/format.ts";

export function Money({ value, kind, signed = false, compact = false }: { value: number; kind?: string; signed?: boolean; compact?: boolean }) {
  const positive = kind === "income" || value > 0 && signed;
  const shown = kind === "expense" ? -Math.abs(value) : value;
  return <Text as="span" type="body-bold" className={`tabular-nums ${positive ? "text-success" : kind === "expense" ? "text-danger" : ""}`}>{signed && shown > 0 ? "+" : ""}{money(shown, compact)}</Text>;
}
export function Loading({ label = "Reading your finances…" }: { label?: string }) {
  return <CenteredPage title="Fincal"><Stack align="center"><Spinner /><Text type="body-muted">{label}</Text></Stack></CenteredPage>;
}
export function Problem({ error, retry }: { error: unknown; retry?: () => void }) {
  return <Alert tone="danger" icon title="Fincal could not read this" action={retry ? { label: "Try again", onClick: retry } : undefined}>{messageOf(error)}</Alert>;
}
export function Nothing({ title, description, action }: { title: string; description: string; action?: ReactNode }) {
  return <EmptyState title={title} description={description} action={action} />;
}
export function SectionTitle({ title, description, action }: { title: string; description?: string; action?: ReactNode }) {
  return <Stack direction="row" align="center" justify="between" gap="md" wrap><Stack gap="xs"><Text as="h2" type="heading-5">{title}</Text>{description ? <Text type="body-muted">{description}</Text> : null}</Stack>{action}</Stack>;
}
export function Owner({ name, household = false }: { name: string; household?: boolean }) {
  return <Badge tone={household ? "info" : "neutral"}>{household ? "Household" : name}</Badge>;
}
