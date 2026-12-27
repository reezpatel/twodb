import { ArrowUpRight, CircleCheck, CircleDashed, CircleX, CloudUpload, FileArchive, Folder, Globe, Settings2, Terminal } from "lucide-react";
import type { ReactNode } from "react";
import { Badge, Button, EmptyState, Skeleton, Stack, Tile } from "../../src";
import { OutsideLink } from "../parts/toasts";
import type { ReleaseState, SiteState, Source } from "./types";

export const bytes = (value: number) => value >= 1_000_000_000 ? `${(value / 1_000_000_000).toFixed(1)} GB` : value >= 1_000_000 ? `${(value / 1_000_000).toFixed(1)} MB` : value >= 1_000 ? `${Math.round(value / 1_000)} KB` : `${value} B`;
export const count = (value: number) => new Intl.NumberFormat("en", { notation: value > 99_999 ? "compact" : "standard", maximumFractionDigits: 1 }).format(value);

export function StateBadge({ state }: { state: SiteState | ReleaseState | "live" | "preview" | "active" | "pending" | "failed" | "expired" }) {
  const danger = state === "failed";
  const warning = state === "preparing" || state === "pending";
  const success = state === "ready" || state === "active" || state === "live";
  const icon = danger ? <CircleX /> : warning ? <CircleDashed /> : success ? <CircleCheck /> : undefined;
  return <Badge tone={danger ? "danger" : warning ? "warning" : success ? "success" : "neutral"} size="sm" icon={icon}>{state === "active" ? "Active" : state === "ready" ? "Ready" : state === "preparing" ? "Preparing" : state === "failed" ? "Failed" : state === "live" ? "Live" : state === "preview" ? "Preview" : state === "disabled" ? "Disabled" : state === "expired" ? "Expired" : "Pending"}</Badge>;
}

export function SourceBadge({ source }: { source: Source }) {
  const icon = source === "folder" ? <Folder /> : source === "zip" ? <FileArchive /> : source === "api" ? <Terminal /> : <Settings2 />;
  return <Badge size="sm" icon={icon}>{source === "folder" ? "Folder" : source === "zip" ? "ZIP" : source === "api" ? "API" : "Configuration"}</Badge>;
}

export function SiteIcon({ name }: { name: string }) {
  return <Tile name={name} icon={<Globe />} size="lg" />;
}

export function PublicLink({ host, children = host }: { host: string; children?: ReactNode }) {
  return <Button asChild variant="link" size="sm"><OutsideLink>{children}<ArrowUpRight /></OutsideLink></Button>;
}

export function LoadingScreen() {
  return <Stack gap="xl" role="status" aria-label="Loading Publish"><Stack gap="sm"><Skeleton className="h-8 w-56" /><Skeleton className="h-4 w-80 max-w-full" /></Stack><div className="grid grid-cols-2 gap-px overflow-hidden rounded-[10px] border border-outline bg-outline md:grid-cols-4">{[1, 2, 3, 4].map((item) => <Skeleton key={item} className="h-24 rounded-none" />)}</div><Skeleton className="h-64" /></Stack>;
}

export function Missing({ what = "site" }: { what?: string }) {
  return <EmptyState icon={<CloudUpload />} title={`This ${what} is not here`} description="It may have been removed, or this design preview has no mock data for it." action={<Button asChild variant="secondary"><a href="#/publish">All websites</a></Button>} />;
}
