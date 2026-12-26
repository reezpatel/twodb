import { Button, Card, CardContent, CardHeader, CardTitle, Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, Grid, Page, PageHeader, Stack, Text } from "@twodb/blocks";
import { Copy, ExternalLink as ExternalIcon, Globe2, LoaderCircle } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { usePublish } from "../context.tsx";
import { ExternalLink } from "./Status.tsx";

export function OpenLive({ href, children = "Open live" }: { href?: string; children?: ReactNode }) {
  const { host } = usePublish();
  return <Button variant="secondary" disabled={!href} title={href ? undefined : "No release is live yet"} onClick={() => href && host.openPage(href)}><ExternalIcon /> {children}</Button>;
}

export function CopyButton({ value, label = "Copy" }: { value: string; label?: string }) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(false), 1800);
    return () => window.clearTimeout(timer);
  }, [copied]);
  return <Button variant="secondary" size="sm" aria-label={copied ? `${label} copied` : label} aria-live="polite" onClick={async () => { try { await navigator.clipboard.writeText(value); setCopied(true); } catch { /* The adjacent address remains selectable. */ } }}><Copy /> {copied ? "Copied" : label}</Button>;
}

export function PublicAddress({ href, hostname }: { href: string; hostname: string }) {
  return <Stack direction="row" gap="sm" align="center" wrap><Globe2 aria-hidden /><ExternalLink href={href} label={`Open ${hostname} in a new tab`}><Text wrap="anywhere">{hostname}</Text></ExternalLink><CopyButton value={href} label="Copy URL" /></Stack>;
}

export function ConfirmDialog({ open, onOpenChange, title, description, confirmLabel = "Confirm", danger = false, busy = false, confirmDisabled = false, onConfirm, children }: { open: boolean; onOpenChange: (open: boolean) => void; title: string; description: string; confirmLabel?: string; danger?: boolean; busy?: boolean; confirmDisabled?: boolean; onConfirm: () => void; children?: ReactNode }) {
  return <Dialog open={open} onOpenChange={(next) => { if (!busy) onOpenChange(next); }}><DialogContent size="md" scroll="body"><DialogHeader><DialogTitle>{title}</DialogTitle><DialogDescription>{description}</DialogDescription></DialogHeader><Stack gap="md">{children}</Stack><DialogFooter><Button variant="ghost" disabled={busy} onClick={() => onOpenChange(false)}>Cancel</Button><Button variant={danger ? "danger" : "primary"} disabled={busy || confirmDisabled} onClick={onConfirm}>{busy ? <LoaderCircle className="animate-spin" /> : null}{confirmLabel}</Button></DialogFooter></DialogContent></Dialog>;
}

export function Metric({ label, value, hint, icon }: { label: string; value: ReactNode; hint?: ReactNode; icon?: ReactNode }) {
  return <Card><CardHeader><Stack direction="row" justify="between" align="center" gap="sm"><Text variant="hint">{label}</Text>{icon ? <Text variant="muted" aria-hidden>{icon}</Text> : null}</Stack></CardHeader><CardContent><Stack gap="xs"><Text as="div" variant="heading" wrap="anywhere">{value}</Text>{hint ? <Text as="div" variant="hint">{hint}</Text> : null}</Stack></CardContent></Card>;
}

/** Responsive metric grid: four across only when every card has useful width. */
export function MetricGrid({ children }: { children: ReactNode }) {
  return <Grid columns={2} gap="md" className="md:grid-cols-4">{children}</Grid>;
}

/** Two-column form layouts collapse before their labels and controls become cramped. */
export function FormGrid({ children, columns = 2 }: { children: ReactNode; columns?: 2 | 3 }) {
  return <Grid columns={1} gap="md" className={columns === 3 ? "sm:grid-cols-2 xl:grid-cols-3" : "sm:grid-cols-2"}>{children}</Grid>;
}

/** One screen heading and action row on desktop; readable stacked actions on a phone. */
export function PublishPageHeader(props: React.ComponentProps<typeof PageHeader>) {
  return <PageHeader {...props} className="mb-6 flex-col items-stretch sm:flex-row sm:items-start" />;
}

/** The outer Stack in Shell owns the single main landmark. */
export function PublishPage({ children, label }: { children: ReactNode; label: string }) {
  return <Page as="div" width="wide" padding="md" className="sm:p-6" aria-label={label}><Stack gap="xl">{children}</Stack></Page>;
}

export function EmptyCard({ title, children }: { title: string; children: ReactNode }) {
  return <Card><CardHeader><CardTitle>{title}</CardTitle></CardHeader><CardContent>{children}</CardContent></Card>;
}
