import { Alert, Badge, Button, Card, CardContent, EmptyState, Page, safeLink, Stack, Text } from "@twodb/blocks";
import { messageOf } from "@twodb/app-kit";
import { AlertCircle, Globe2, LoaderCircle, RefreshCw } from "lucide-react";
import type { ReactNode } from "react";
import type { DomainStatus, ReleaseSource, ReleaseStatus, SiteStatus } from "../types.ts";

export function Loading({ label = "Loading Publish…" }: { label?: string }) {
  return <Page as="div" width="narrow" padding="lg"><EmptyState size="fill" role="status" aria-live="polite" icon={<LoaderCircle className="animate-spin" aria-hidden />} title={label} description="Fetching the latest checked state from your workspace." /></Page>;
}

/** Consistent in-page loading keeps the page heading and navigation in place. */
export function LoadingBlock({ label }: { label: string }) {
  return <Card><CardContent><EmptyState size="sm" role="status" aria-live="polite" icon={<LoaderCircle className="animate-spin" aria-hidden />} title={label} /></CardContent></Card>;
}

export function Problem({ error, retry, title = "We couldn’t load this view" }: { error: unknown; retry?: () => void; title?: string }) {
  return <Page as="div" width="narrow" padding="lg"><Stack gap="lg"><Alert tone="danger" icon title={title}>{messageOf(error)}</Alert>{retry ? <Button variant="secondary" align="start" onClick={retry}><RefreshCw /> Try again</Button> : null}</Stack></Page>;
}

export function NotInScope() {
  return <Page as="div" width="narrow" padding="lg"><EmptyState size="fill" icon={<Globe2 />} title="Select this site’s space" description="This link names a site outside the current space selection. Select its space in the workspace controls, then open the link again. Publish never makes an unscoped site request." /></Page>;
}

export function StatusBadge({ status }: { status: SiteStatus | ReleaseStatus | DomainStatus | "live" | "empty" }) {
  const tone = ["active", "ready", "live"].includes(status) ? "success" : ["failed", "deleting"].includes(status) ? "danger" : ["preparing", "pending", "verifying", "disabled"].includes(status) ? "warning" : "neutral";
  const label = status === "ready" ? "Ready" : status === "preparing" ? "Preparing" : status === "active" ? "Active" : status === "disabled" ? "Disabled" : status === "failed" ? "Failed" : status === "pending" ? "DNS pending" : status === "verifying" ? "Checking DNS" : status === "deleting" ? "Deleting" : status === "live" ? "Live" : status === "removing" ? "Removing" : status === "empty" ? "Not published" : status;
  return <Badge tone={tone} size="sm">{label}</Badge>;
}

export function SourceBadge({ source }: { source: ReleaseSource }) {
  return <Badge size="sm" tone="neutral">{source === "folder" ? "Folder" : source === "zip" ? "ZIP" : source === "config" ? "Config" : "API"}</Badge>;
}

export function KeyValue({ label, children }: { label: string; children: ReactNode }) {
  return <Stack gap="xs"><Text variant="hint">{label}</Text><Text wrap="anywhere">{children}</Text></Stack>;
}

export function ExternalLink({ href, children, label }: { href: string; children: ReactNode; label?: string }) {
  const safe = safeLink(href);
  if (!safe) return <Text wrap="anywhere">{children}</Text>;
  return <a href={safe} target="_blank" rel="noopener noreferrer" aria-label={label} className="inline-flex min-w-0 max-w-full items-center gap-1.5 rounded-sm text-ink underline decoration-outline underline-offset-4 outline-none [overflow-wrap:anywhere] hover:decoration-ink focus-visible:outline-2 focus-visible:outline-ion-deep">{children}</a>;
}

export function InlineError({ error }: { error: unknown }) {
  return error ? <Alert tone="danger" icon={<AlertCircle />}>{messageOf(error)}</Alert> : null;
}
