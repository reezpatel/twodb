import { messageOf } from "@twodb/app-kit";
import { Alert, Button, Card, CardContent, EmptyState, Page, Stack, Text } from "@twodb/blocks";
import { CloudOff, RefreshCw, SearchX } from "lucide-react";
import type { ReactNode } from "react";

export function QueryState({ pending, error, retry, label = "Loading Keeper…", children }: { pending: boolean; error?: unknown; retry?: () => void; label?: string; children: ReactNode }) {
  if (error) return <Alert tone="danger" icon title="Keeper could not load this data" action={retry ? { label: "Try again", onClick: retry } : undefined}>{messageOf(error)}</Alert>;
  if (pending) return <Stack gap="sm" role="status" aria-label={label}><Text variant="muted">{label}</Text><div className="grid gap-2">{[0, 1, 2].map((n) => <div key={n} className="h-16 animate-pulse rounded-[10px] bg-elevation-3" />)}</div></Stack>;
  return children;
}

export function ProblemPage({ error, retry }: { error: unknown; retry: () => void }) {
  return <Page width="narrow"><PageBody><Alert tone="danger" icon title="This view is unavailable" action={{ label: "Try again", onClick: retry }}>{messageOf(error)}</Alert></PageBody></Page>;
}
function PageBody({ children }: { children: ReactNode }) { return <Stack gap="md">{children}</Stack>; }

export function NoResults({ filtered = false, clear, title, description }: { filtered?: boolean; clear?: () => void; title?: string; description?: string }) {
  return <Card><CardContent><EmptyState icon={filtered ? <SearchX /> : <CloudOff />} title={title ?? (filtered ? "Nothing matches these filters" : "Nothing here yet")} description={description ?? (filtered ? "Try fewer words or clear a folder, tag, or source filter." : "Use Quick add to save your first link.")} action={filtered && clear ? <Button variant="secondary" onClick={clear}>Clear filters</Button> : undefined} /></CardContent></Card>;
}

export function RefreshButton({ refreshing, onClick }: { refreshing: boolean; onClick: () => void }) {
  return <Button variant="outline" size="sm" loading={refreshing} onClick={onClick}><RefreshCw /> Refresh</Button>;
}
